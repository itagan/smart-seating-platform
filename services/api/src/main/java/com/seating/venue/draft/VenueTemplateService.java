package com.seating.venue.draft;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.seating.venue.draft.VenueDraftRepository.DraftRow;
import com.seating.venue.draft.VenueTemplateContracts.SavePreview;
import com.seating.venue.draft.VenueTemplateContracts.SaveTemplate;
import com.seating.venue.draft.VenueTemplateContracts.Summary;
import com.seating.venue.draft.VenueTemplateContracts.VersionDetail;
import com.seating.venue.draft.VenueTemplateContracts.VersionSummary;
import com.seating.venue.draft.VenueTemplateContracts.Instance;
import com.seating.venue.draft.VenueTemplateContracts.ReconcileTemplate;
import com.seating.venue.draft.VenueTemplateRepository.VersionRow;
import com.seating.venue.draft.VenueTemplateRepository.ApplicationRow;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueTemplateBinding;
import com.seating.venue.model.VenueTemplateBinding.Field;
import com.seating.venue.model.VenueTemplateChanges;
import com.seating.venue.model.VenueTemplateReconciler;
import com.seating.venue.model.VenueTemplateReconciler.Identities;
import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.model.VenueTemplateSnapshot.Captured;
import com.seating.venue.model.VenueTemplateSnapshot.Kind;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.fasterxml.jackson.core.type.TypeReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 保存以确认修订和模板最新版本双重校验。模板事务单独编号，
 * 不改写来源草稿、撤销游标或已从模板生成的物品。
 */
@Service
public class VenueTemplateService {
    private final VenueDraftRepository drafts;
    private final VenueTemplateRepository templates;
    private final ObjectMapper mapper;
    private final VenueSceneCodec codec = new VenueSceneCodec();

    VenueTemplateService(VenueDraftRepository drafts, VenueTemplateRepository templates, ObjectMapper mapper) {
        this.drafts = drafts;
        this.templates = templates;
        this.mapper = mapper;
    }

    @Transactional(readOnly = true)
    public List<Summary> list(String eventId, String actor) {
        VenueDraftService.authorize(drafts, eventId, actor, false);
        return templates.list(eventId);
    }

    @Transactional(readOnly = true)
    public VersionDetail version(String eventId, String templateId, int version, String actor) {
        VenueDraftService.authorize(drafts, eventId, actor, false);
        VersionRow row = requireVersion(eventId, templateId, version, false);
        VenueTemplateSnapshot snapshot = read(row.snapshot(), VenueTemplateSnapshot.class);
        return new VersionDetail(summary(row.templateId(), row.name(), row.version(), row.sourceRevision(), snapshot), snapshot);
    }

    @Transactional(readOnly = true)
    public SavePreview preview(String eventId, String draftId, String actor, SaveTemplate request) {
        VenueDraftService.authorize(drafts, eventId, actor, true);
        VenueDraftService.validateId(request.commandId(), "INVALID_COMMAND_ID");
        SavePlan plan = plan(eventId, draftId, request, false);
        VenueTemplateSnapshot snapshot = plan.captured().snapshot();
        return new SavePreview(plan.name(), plan.version(), plan.sourceRevision(),
                snapshot.objects().size(), snapshot.seatCount(), snapshot.features().size());
    }

    @Transactional
    public VersionSummary save(String eventId, String draftId, String actor, String key, SaveTemplate request) {
        VenueDraftService.authorize(drafts, eventId, actor, true);
        VenueDraftService.validateCommandKey(key, request.commandId());
        if (!drafts.lockEvent(eventId)) {
            throw rejected(404, "EVENT_NOT_FOUND", "活动不存在", null);
        }
        // 先查回原回执。草稿变更或新增模板版本都不应让一次成功保存失去幂等性。
        String hash = VenueDraftService.hash(mapper, actor, "SaveVenueTemplate", List.of(draftId, request));
        VersionRow replay = templates.receipt(eventId, request.commandId(), true).orElse(null);
        if (replay != null) {
            if (!replay.requestHash().equals(hash)) {
                throw rejected(409, "IDEMPOTENCY_KEY_REUSED", "此命令身份已用于另一请求", null);
            }
            return summary(replay.templateId(), replay.name(), replay.version(), replay.sourceRevision(),
                    read(replay.snapshot(), VenueTemplateSnapshot.class));
        }
        SavePlan plan = plan(eventId, draftId, request, true);
        String templateId = request.templateId();
        if (templateId == null) {
            templateId = VenueDraftService.newId();
            templates.create(eventId, new Summary(templateId, request.kind(), plan.name(), 1));
        }
        VenueTemplateSnapshot snapshot = plan.captured().snapshot();
        templates.append(eventId, templateId, plan.version(), write(snapshot), write(plan.captured().sourceKeys()),
                draftId, plan.sourceRevision(), request.commandId(), hash, actor);
        return summary(templateId, plan.name(), plan.version(), plan.sourceRevision(), snapshot);
    }

    /** 供已通过活动权限校验的草稿命令读取固定版本，不回退到最新版本。 */
    VenueTemplateSnapshot snapshot(String eventId, String templateId, Integer version, Kind kind) {
        VersionRow row = requireVersion(eventId, templateId, version, false);
        if (row.kind() != kind) {
            throw rejected(422, "TEMPLATE_KIND_MISMATCH", "该模板不适用于此操作", null);
        }
        return read(row.snapshot(), VenueTemplateSnapshot.class);
    }

    /** 与草稿命令使用同一事务；创建或放置失败时，来源关系也不会写入。 */
    void recordApplication(String eventId, String draftId, String commandId, VenueTemplateBinding binding, boolean initial) {
        recordApplication(eventId, draftId, commandId, binding, initial, false);
    }

    void recordApplication(String eventId, String draftId, String commandId, VenueTemplateBinding binding, boolean initial, boolean before) {
        templates.recordApplication(eventId, draftId, commandId, binding.templateId(), binding.version(),
                binding.targetEntityId(), write(binding.keys()), write(binding.anchorIds()), initial, before);
    }

    /** 旧草稿按原确认快照恢复来源与仍可观察到的覆盖；不重写旧命令回执。 */
    VenueSceneDocument restoreBindings(String eventId, String draftId, VenueSceneDocument document) {
        if (document.templateBindings() != null) return document;
        List<VenueTemplateBinding> bindings = new ArrayList<>();
        for (ApplicationRow row : templates.legacyApplications(eventId, draftId)) {
            if (row.entityId() != null && document.entities().stream().noneMatch(entity -> entity.entityId().equals(row.entityId()))) continue;
            VenueSceneDocument original = readScene(row.legacyDocument());
            Set<Field> roomFields = Set.of();
            if (row.entityId() == null) {
                VenueTemplateSnapshot fixed = snapshot(eventId, row.templateId(), row.version(), Kind.ROOM);
                if (!original.room().name().equals(fixed.room().name())) roomFields = Set.of(Field.ROOM_NAME);
            }
            VenueTemplateBinding initial = VenueTemplateBinding.initial(row.templateId(), row.version(), row.entityId(),
                    read(row.keys(), SourceKeys.class), original, roomFields);
            bindings.add(VenueTemplateChanges.trackLegacy(initial, original, document));
        }
        return bindings.isEmpty() ? document : document.withBindings(bindings);
    }

    private List<Identities> reservations(String eventId, String draftId, VenueTemplateBinding binding) {
        return templates.applications(eventId, draftId, binding.templateId(), binding.targetEntityId()).stream()
                .map(row -> {
                    SourceKeys keys = read(row.keys(), SourceKeys.class);
                    Map<String, String> anchors = row.anchorIds() == null
                            ? VenueTemplateBinding.anchorIds(readScene(row.legacyDocument()), keys)
                            : readAnchors(row.anchorIds());
                    return new Identities(keys, anchors);
                }).toList();
    }

    List<Instance> instances(String eventId, VenueSceneDocument document) {
        if (document.templateBindings() == null) return List.of();
        return document.templateBindings().stream().map(binding -> {
            Summary header = header(eventId, binding.templateId(), false);
            String entityId = binding.targetEntityId();
            String entityName = entityId == null ? document.room().name() : document.entities().stream()
                    .filter(entity -> entity.entityId().equals(entityId)).findFirst().orElseThrow().name();
            int count = binding.roomOverrides().size() + binding.overrides().values().stream().mapToInt(Set::size).sum();
            return new Instance(binding.templateId(), header.name(), header.kind(), entityId, entityName,
                    binding.version(), header.latestVersion(), count);
        }).toList();
    }

    /** 目标版本与最新号均在确认事务内核对；恢复只依赖原来固定的版本。 */
    Reconciliation reconcile(String eventId, String draftId, VenueSceneDocument document, ReconcileTemplate request,
                             long revision, boolean commit) {
        boolean reset = "ResetTemplate".equals(request.type());
        if (!reset && !"UpgradeTemplate".equals(request.type()) || request.sourceVersion() == null
                || request.targetVersion() == null || request.sourceVersion() < 1) {
            throw rejected(422, "INVALID_TEMPLATE_VERSION", "请选择固定来源及目标版本", revision);
        }
        if (request.entityId() != null) VenueDraftService.validateId(request.entityId(), "INVALID_ENTITY_ID");
        List<VenueTemplateBinding> bindings = document.templateBindings() == null ? List.of() : document.templateBindings();
        VenueTemplateBinding binding = bindings.stream().filter(item -> Objects.equals(item.targetEntityId(), request.entityId()))
                .findFirst().orElseThrow(() -> rejected(422, "TEMPLATE_INSTANCE_NOT_FOUND", "当前草稿中没有这个模板来源", revision));
        if (binding.version() != request.sourceVersion()) {
            throw rejected(409, "TEMPLATE_SOURCE_CONFLICT", "实例固定版本已变化，请重新预览", revision);
        }
        Summary header = header(eventId, binding.templateId(), commit);
        if (reset) {
            if (!request.targetVersion().equals(request.sourceVersion()) || request.expectedLatestVersion() != null) {
                throw rejected(422, "INVALID_TEMPLATE_VERSION", "恢复只能使用实例当前固定版本", revision);
            }
        } else {
            if (request.expectedLatestVersion() == null || request.expectedLatestVersion() != header.latestVersion()) {
                throw rejected(409, "TEMPLATE_VERSION_CONFLICT", "模板版本已变化，请刷新后重新预览", revision);
            }
            if (request.targetVersion() <= binding.version() || request.targetVersion() > header.latestVersion()) {
                throw rejected(422, "INVALID_TEMPLATE_VERSION", "请选择同一模板的较新固定版本", revision);
            }
        }
        VersionRow fixedRow = requireVersion(eventId, binding.templateId(), binding.version(), commit);
        VersionRow targetRow = reset ? fixedRow : requireVersion(eventId, binding.templateId(), request.targetVersion(), commit);
        VenueTemplateSnapshot fixed = read(fixedRow.snapshot(), VenueTemplateSnapshot.class);
        VenueTemplateSnapshot target = reset ? fixed : read(targetRow.snapshot(), VenueTemplateSnapshot.class);
        SourceKeys adoption = binding.roomBinding() && !reset && targetRow.sourceDraftId().equals(draftId)
                ? read(targetRow.sourceKeys(), SourceKeys.class) : SourceKeys.empty();
        AtomicInteger ephemeral = new AtomicInteger();
        try {
            VenueTemplateReconciler.Plan plan = VenueTemplateReconciler.plan(document, binding, fixed, target,
                    request.targetVersion(), reset, adoption, reservations(eventId, draftId, binding),
                    commit ? VenueDraftService::newId : () -> "preview-template-" + ephemeral.incrementAndGet());
            if (reset && plan.document().equals(document)) {
                throw rejected(422, "NO_CHANGE", "没有需要恢复的本地覆盖", revision);
            }
            return new Reconciliation(binding, fixed, plan);
        } catch (VenueTemplateReconciler.Rejected invalid) {
            throw rejected(422, invalid.code(), invalid.getMessage(), revision);
        }
    }

    private SavePlan plan(String eventId, String draftId, SaveTemplate request, boolean lock) {
        VenueDraftService.validateId(draftId, "INVALID_DRAFT_ID");
        if (request.kind() == null || request.baseRevision() == null || request.baseRevision() < 1
                || (request.kind() == Kind.TABLE) != (request.entityId() != null)
                || (request.templateId() == null) != (request.expectedLatestVersion() == null)) {
            throw rejected(422, "INVALID_TEMPLATE", "请核对模板类型、来源和版本", null);
        }
        if (request.entityId() != null) VenueDraftService.validateId(request.entityId(), "INVALID_ENTITY_ID");
        DraftRow draft = VenueDraftService.currentDraft(drafts, eventId, draftId, lock);
        if (draft.revision() != request.baseRevision()) {
            throw rejected(409, "REVISION_CONFLICT", "草稿已变化，请加载最新修订后重新预览", draft.revision());
        }
        String name = requiredName(request.name());
        VenueSceneDocument document = restoreBindings(eventId, draftId, readScene(draft.document()));
        int nextVersion = 1;
        SourceKeys previous = SourceKeys.empty();
        if (request.templateId() == null) {
            if (templates.hasName(eventId, request.kind(), name, lock)) {
                throw rejected(422, "TEMPLATE_NAME_EXISTS", "已有同名同类模板，请改名或保存新版", draft.revision());
            }
        } else {
            VenueDraftService.validateId(request.templateId(), "INVALID_TEMPLATE_ID");
            Summary header = header(eventId, request.templateId(), lock);
            if (header.kind() != request.kind() || !header.name().equals(name)) {
                throw rejected(422, "TEMPLATE_KIND_MISMATCH", "保存新版须使用同类型的既有模板名称", draft.revision());
            }
            if (header.latestVersion() != request.expectedLatestVersion()) {
                throw rejected(409, "TEMPLATE_VERSION_CONFLICT", "模板已有新版，请刷新后重新预览", draft.revision());
            }
            nextVersion = Math.addExact(header.latestVersion(), 1);
            if (document.templateBindings() != null) {
                previous = document.templateBindings().stream()
                        .filter(binding -> binding.templateId().equals(header.templateId())
                                && Objects.equals(binding.targetEntityId(), request.entityId()))
                        .map(VenueTemplateBinding::keys).findFirst().orElseGet(SourceKeys::empty);
            }
            SourceKeys historical = SourceKeys.empty();
            for (String savedKeys : templates.sourceKeys(eventId, header.templateId(), draftId, lock)) {
                // 先前不存在于最新版本、但由撤销恢复的源身份也沿用最初局部键。
                historical = read(savedKeys, SourceKeys.class).withPrevious(historical);
            }
            previous = previous.withPrevious(historical);
        }
        AtomicInteger ephemeral = new AtomicInteger();
        try {
            Captured captured = VenueTemplateSnapshot.capture(document, request.kind(), request.entityId(), previous,
                    lock ? VenueDraftService::newId : () -> "preview-" + ephemeral.incrementAndGet());
            return new SavePlan(name, nextVersion, draft.revision(), captured);
        } catch (IllegalArgumentException error) {
            throw rejected(422, "INVALID_TEMPLATE_SOURCE", error.getMessage(), draft.revision());
        }
    }

    static String requiredName(String value) {
        String name = value == null ? "" : value.strip();
        if (name.isEmpty() || name.codePointCount(0, name.length()) > 80) {
            throw rejected(422, "INVALID_TEMPLATE_NAME", "名称须为 1–80 字", null);
        }
        return name;
    }

    private VersionRow requireVersion(String eventId, String templateId, Integer version, boolean lock) {
        VenueDraftService.validateId(templateId, "INVALID_TEMPLATE_ID");
        if (version == null || version < 1) {
            throw rejected(422, "INVALID_TEMPLATE_VERSION", "请选择固定模板版本", null);
        }
        return templates.findVersion(eventId, templateId, version, lock)
                .orElseThrow(() -> rejected(404, "TEMPLATE_NOT_FOUND", "模板版本不存在", null));
    }

    private Summary header(String eventId, String templateId, boolean lock) {
        return templates.find(eventId, templateId, lock)
                .orElseThrow(() -> rejected(404, "TEMPLATE_NOT_FOUND", "模板不存在", null));
    }

    private static VersionSummary summary(String templateId, String name, int version, long revision,
                                          VenueTemplateSnapshot snapshot) {
        return new VersionSummary(templateId, snapshot.kind(), name, version, revision,
                snapshot.objects().size(), snapshot.seatCount(), snapshot.features().size());
    }

    private <T> T read(String json, Class<T> type) {
        try {
            return mapper.readValue(json, type);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("无法读取已保存模板", error);
        }
    }

    private Map<String, String> readAnchors(String json) {
        try {
            return mapper.readValue(json, new TypeReference<Map<String, String>>() { });
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("无法读取席位身份分配记录", error);
        }
    }

    private String write(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("无法序列化模板快照", error);
        }
    }

    private VenueSceneDocument readScene(String json) {
        try {
            return codec.read(json);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("无法读取模板来源草稿", error);
        }
    }

    private static VenueDraftFailure rejected(int status, String code, String message, Long revision) {
        return new VenueDraftFailure(status, code, message, revision);
    }

    private record SavePlan(String name, int version, long sourceRevision, Captured captured) { }

    record Reconciliation(VenueTemplateBinding binding, VenueTemplateSnapshot fixed, VenueTemplateReconciler.Plan plan) { }
}
