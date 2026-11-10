package com.seating.venue.draft;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.seating.venue.draft.VenueDraftRepository.DraftRow;
import com.seating.venue.draft.VenueTemplateContracts.SavePreview;
import com.seating.venue.draft.VenueTemplateContracts.SaveTemplate;
import com.seating.venue.draft.VenueTemplateContracts.Summary;
import com.seating.venue.draft.VenueTemplateContracts.VersionDetail;
import com.seating.venue.draft.VenueTemplateContracts.VersionSummary;
import com.seating.venue.draft.VenueTemplateRepository.VersionRow;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.model.VenueTemplateSnapshot.Captured;
import com.seating.venue.model.VenueTemplateSnapshot.Kind;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 保存以确认修订和模板最新版本双重校验。模板事务单独编号，
 * 不改写来源草稿、撤销游标或已从模板生成的物品。
 */
@Service
class VenueTemplateService {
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
    void recordApplication(String eventId, String draftId, String commandId, AppliedSource source) {
        templates.recordApplication(eventId, draftId, commandId, source.templateId(), source.version(),
                source.entityId(), write(source.keys()));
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
        int nextVersion = 1;
        SourceKeys previous = SourceKeys.empty();
        if (request.templateId() == null) {
            if (templates.hasName(eventId, request.kind(), name, lock)) {
                throw rejected(422, "TEMPLATE_NAME_EXISTS", "已有同名同类模板，请改名或保存新版", draft.revision());
            }
        } else {
            VenueDraftService.validateId(request.templateId(), "INVALID_TEMPLATE_ID");
            Summary header = templates.find(eventId, request.templateId(), lock)
                    .orElseThrow(() -> rejected(404, "TEMPLATE_NOT_FOUND", "模板不存在", null));
            if (header.kind() != request.kind() || !header.name().equals(name)) {
                throw rejected(422, "TEMPLATE_KIND_MISMATCH", "保存新版须使用同类型的既有模板名称", draft.revision());
            }
            if (header.latestVersion() != request.expectedLatestVersion()) {
                throw rejected(409, "TEMPLATE_VERSION_CONFLICT", "模板已有新版，请刷新后重新预览", draft.revision());
            }
            nextVersion = Math.addExact(header.latestVersion(), 1);
            VersionRow prior = requireVersion(eventId, header.templateId(), header.latestVersion(), lock);
            previous = templates.instanceKeys(eventId, draftId, header.templateId(), request.entityId())
                    .map(json -> read(json, SourceKeys.class)).orElseGet(SourceKeys::empty);
            if (prior.sourceDraftId().equals(draftId)) {
                previous = previous.withPrevious(read(prior.sourceKeys(), SourceKeys.class));
            }
        }
        AtomicInteger ephemeral = new AtomicInteger();
        VenueSceneDocument document = readScene(draft.document());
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

    record AppliedSource(String templateId, int version, String entityId, SourceKeys keys) { }
}
