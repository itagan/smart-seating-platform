package com.seating.venue.draft;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.seating.venue.draft.VenueDraftContracts.CommandResult;
import com.seating.venue.draft.VenueDraftContracts.BatchObjects;
import com.seating.venue.draft.VenueDraftContracts.BatchPreview;
import com.seating.venue.draft.VenueDraftContracts.BatchGhost;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.ConfigureTable;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.DeleteObject;
import com.seating.venue.draft.VenueDraftContracts.DraftCommand;
import com.seating.venue.draft.VenueDraftContracts.DraftState;
import com.seating.venue.draft.VenueDraftContracts.DraftSummary;
import com.seating.venue.draft.VenueDraftContracts.EventSummary;
import com.seating.venue.draft.VenueDraftContracts.GenerateMeetingLayout;
import com.seating.venue.draft.VenueDraftContracts.HistoryAction;
import com.seating.venue.draft.VenueDraftContracts.HistoryStatus;
import com.seating.venue.draft.VenueHistoryContracts.Direction;
import com.seating.venue.draft.VenueHistoryContracts.Restore;
import com.seating.venue.draft.VenueDraftContracts.MeetingOptions;
import com.seating.venue.draft.VenueDraftContracts.PlaceObject;
import com.seating.venue.draft.VenueDraftContracts.RoomInput;
import com.seating.venue.draft.VenueDraftContracts.TransformObject;
import com.seating.venue.draft.VenueDraftContracts.TablePreview;
import com.seating.venue.draft.VenueDraftRepository.DraftRow;
import com.seating.venue.draft.VenueDraftRepository.RecordedCommand;
import com.seating.venue.draft.VenueTemplateContracts.CreateFromTemplate;
import com.seating.venue.draft.VenueTemplateContracts.PlaceTableTemplate;
import com.seating.venue.draft.VenueTemplateContracts.Instance;
import com.seating.venue.draft.VenueTemplateContracts.InstancePreview;
import com.seating.venue.draft.VenueTemplateContracts.ReconcileTemplate;
import com.seating.venue.draft.VenueTemplateService.Reconciliation;
import com.seating.venue.model.VenuePlacementCatalog;
import com.seating.venue.model.VenuePlacementCatalog.Preset;
import com.seating.venue.model.VenueFootprint;
import com.seating.venue.model.VenueFootprint.SeatPoint;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneValidator;
import com.seating.venue.model.VenueTableLayout;
import com.seating.venue.model.VenueBatchLayout;
import com.seating.venue.model.VenueMeetingLayout;
import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.model.VenueTemplateBinding;
import com.seating.venue.model.VenueTemplateBinding.Field;
import com.seating.venue.model.VenueTemplateChanges;
import com.seating.venue.model.VenueFeatureRules;
import com.seating.venue.draft.VenueFeatureContracts.EditFeature;
import com.seating.venue.draft.VenueFeatureContracts.DeleteFeature;
import com.seating.venue.draft.VenueFeatureContracts.FeaturePreview;
import com.seating.venue.draft.VenueFeatureContracts.RoomPreview;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * 会场 v2 的草稿和物品用例。权限取自服务端活动成员，不能相信客户端能力开关。
 * 每次修改在同一事务中写入草稿、来源状态、回执和审计；渲染与网络请求不进入事务。
 */
@Service
class VenueDraftService {
    private static final Pattern SAFE_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,63}");

    private final VenueDraftRepository repository;
    private final VenueHistoryRepository history;
    private final VenueTemplateService templates;
    private final ObjectMapper mapper;
    private final VenueSceneCodec codec = new VenueSceneCodec();

    VenueDraftService(VenueDraftRepository repository, VenueHistoryRepository history, VenueTemplateService templates, ObjectMapper mapper) {
        this.repository = repository;
        this.history = history;
        this.templates = templates;
        this.mapper = mapper;
    }

    @Transactional(readOnly = true)
    public List<EventSummary> events(String actor) {
        return repository.eventsFor(actor);
    }

    @Transactional(readOnly = true)
    public List<DraftSummary> drafts(String eventId, String actor) {
        authorize(eventId, actor, false);
        return repository.draftsFor(eventId);
    }

    @Transactional(readOnly = true)
    public List<Preset> presets(String eventId, String actor) {
        authorize(eventId, actor, false);
        return VenuePlacementCatalog.presets();
    }

    @Transactional(readOnly = true)
    public DraftState load(String eventId, String draftId, String actor) {
        authorize(eventId, actor, false);
        DraftRow row = currentDraft(eventId, draftId, false);
        return new DraftState(draftId, row.revision(), readBound(eventId, draftId, row.document()),
                history.status(eventId, draftId, row.historyCursor()));
    }

    @Transactional(readOnly = true)
    public List<Instance> templateInstances(String eventId, String draftId, String actor) {
        authorize(eventId, actor, false);
        DraftRow row = currentDraft(eventId, draftId, false);
        return templates.instances(eventId, readBound(eventId, draftId, row.document()));
    }

    @Transactional(readOnly = true)
    public InstancePreview previewTemplateInstance(String eventId, String draftId, String actor, ReconcileTemplate request) {
        authorize(eventId, actor, true);
        validateId(request.commandId(), "INVALID_COMMAND_ID");
        DraftRow row = currentDraft(eventId, draftId, false);
        requireRevision(request, row);
        VenueSceneDocument document = readBound(eventId, draftId, row.document());
        Reconciliation planned = templates.reconcile(eventId, draftId, document, request, row.revision(), false);
        return VenueTemplateDiff.preview(row.revision(), document, planned.binding(), planned.fixed(), planned.plan());
    }

    @Transactional(readOnly = true)
    public FeaturePreview previewFeature(String eventId, String draftId, String actor, DraftCommand request) {
        authorize(eventId, actor, true);
        validateId(request.commandId(), "INVALID_COMMAND_ID");
        DraftRow row = currentDraft(eventId, draftId, false);
        requireRevision(request, row);
        return VenueFeatureEditing.plan(readBound(eventId, draftId, row.document()), request, row.revision(), false,
                () -> { throw new IllegalStateException("预览不得分配要素身份"); }).preview();
    }

    @Transactional(readOnly = true)
    public RoomPreview previewRoom(String eventId, String draftId, String actor, ConfigureRoom request) {
        authorize(eventId, actor, true);
        if (!"ConfigureRoom".equals(request.type())) throw failure(422, "INVALID_COMMAND", "只支持房间调整预览", null);
        validateId(request.commandId(), "INVALID_COMMAND_ID");
        DraftRow row = currentDraft(eventId, draftId, false);
        requireRevision(request, row);
        VenueSceneDocument planned = configure(readBound(eventId, draftId, row.document()), request, row.revision());
        return new RoomPreview(row.revision(), planned.room(), planned.entities().size(),
                planned.entities().stream().mapToInt(entity -> entity.anchors().size()).sum(), planned.features().size());
    }

    @Transactional(readOnly = true)
    public CommandResult result(String eventId, String draftId, String actor, String commandId) {
        authorize(eventId, actor, false);
        currentDraft(eventId, draftId, false);
        return repository.findCommand(eventId, draftId, commandId, false)
                .map(record -> readResult(record.result()))
                .orElseThrow(() -> failure(404, "COMMAND_NOT_FOUND", "尚未查到已接纳的命令", null));
    }

    /** 建房前还没有草稿行可锁；成员校验后锁活动，使并发创建和重放得到同一结果。 */
    @Transactional
    public CommandResult create(String eventId, String actor, String key, CreateDraft request) {
        return createDraft(eventId, request.draftId(), actor, key, request.commandId(),
                hash(mapper, actor, "CreateDraft", request), () -> {
                    try {
                        return new Created(VenueSceneDocument.empty(newId(), room(newId(), request.room())), null);
                    } catch (IllegalArgumentException error) {
                        throw failure(422, "INVALID_ROOM", "请核对房间名称、尺寸和来源", null);
                    }
                });
    }

    @Transactional
    public CommandResult createFromTemplate(String eventId, String actor, String key, CreateFromTemplate request) {
        return createDraft(eventId, request.draftId(), actor, key, request.commandId(),
                hash(mapper, actor, "CreateFromTemplate", request), () -> {
                    VenueTemplateSnapshot snapshot = templates.snapshot(eventId, request.templateId(), request.version(),
                            VenueTemplateSnapshot.Kind.ROOM);
                    VenueSceneDocument document;
                    try {
                        document = snapshot.instantiateRoom(VenueDraftService::newId, VenueTemplateService.requiredName(request.roomName()));
                    } catch (VenueFeatureRules.Rejected invalid) {
                        throw failure(422, invalid.code(), invalid.getMessage(), null);
                    }
                    Set<Field> overrides = snapshot.room().name().equals(document.room().name()) ? Set.of() : Set.of(Field.ROOM_NAME);
                    VenueTemplateBinding source = VenueTemplateBinding.initial(request.templateId(), request.version(), null,
                            snapshot.roomInstanceKeys(document), document, overrides);
                    return new Created(document.withBindings(List.of(source)), source);
                });
    }

    /** 普通建房和固定模板建房共享权限、幂等和首次写入事务。 */
    private CommandResult createDraft(String eventId, String draftId, String actor, String key, String commandId,
                                      String requestHash, Supplier<Created> createDocument) {
        authorize(eventId, actor, true);
        validateId(draftId, "INVALID_DRAFT_ID");
        validateCommandKey(key, commandId);
        if (!repository.lockEvent(eventId)) {
            throw failure(404, "EVENT_NOT_FOUND", "活动不存在", null);
        }

        DraftRow existing = repository.find(eventId, draftId, true).orElse(null);
        if (existing != null) {
            if (existing.documentVersion() == VenueSceneDocument.CURRENT_VERSION) {
                RecordedCommand prior = repository.findCommand(eventId, draftId, commandId, true)
                        .orElse(null);
                if (prior != null) {
                    return replay(prior, requestHash, existing.revision());
                }
            }
            throw failure(409, "DRAFT_ALREADY_EXISTS", "草稿已存在，请重新打开", null);
        }

        Created created = createDocument.get();
        String after = writeDocument(created.document());
        repository.insert(eventId, draftId, after);
        if (created.source() != null) templates.recordApplication(eventId, draftId, commandId, created.source(), true);
        return record(eventId, draftId, actor, commandId, requestHash, 1,
                created.document(), new HistoryStatus(null, null), "null");
    }

    /** 先锁草稿，再查幂等回执，最后校验修订；后续编辑不得改变原命令的重放结果。 */
    @Transactional
    public CommandResult apply(String eventId, String draftId, String actor, String key, DraftCommand request) {
        authorize(eventId, actor, true);
        validateCommandKey(key, request.commandId());
        DraftRow row = currentDraft(eventId, draftId, true);
        String requestHash = hash(mapper, actor, request.type(), request);
        RecordedCommand prior = repository.findCommand(eventId, draftId, request.commandId(), true).orElse(null);
        if (prior != null) {
            return replay(prior, requestHash, row.revision());
        }
        requireRevision(request, row);

        VenueSceneDocument before = readBound(eventId, draftId, row.document());
        long revision = Math.addExact(row.revision(), 1L);
        VenueSceneDocument after;
        long cursor;
        if (request instanceof Restore) {
            Restore action = (Restore) request;
            HistoryRestore restored = restoreHistory(eventId, draftId, row, before, action);
            after = restored.document();
            cursor = restored.cursor();
        } else if (request instanceof HistoryAction) {
            HistoryAction action = (HistoryAction) request;
            boolean undo = "UndoDraft".equals(action.type());
            cursor = row.historyCursor() + (undo ? -1 : 1);
            after = historyTarget(eventId, draftId, row, before, action, undo);
        } else {
            Edit edit = edit(eventId, draftId, before, request, row.revision(), revision);
            after = edit.document();
            if (after.templateBindings() == null) after = VenueTemplateChanges.track(before, after);
            cursor = Math.addExact(row.historyCursor(), 1L);
            history.append(eventId, draftId, cursor, request.commandId(), edit.label());
            if (edit.source() != null) {
                boolean initial = request instanceof PlaceTableTemplate;
                if (initial) {
                    List<VenueTemplateBinding> bindings = new ArrayList<>(after.templateBindings() == null ? List.of() : after.templateBindings());
                    bindings.add(edit.source());
                    after = after.withBindings(bindings);
                }
                templates.recordApplication(eventId, draftId, request.commandId(), edit.source(), initial);
            }
            if (edit.previousSource() != null) {
                templates.recordApplication(eventId, draftId, request.commandId(), edit.previousSource(), false, true);
            }
        }
        String encoded = writeDocument(after);
        repository.update(eventId, draftId, revision, encoded, cursor);
        return record(eventId, draftId, actor, request.commandId(), requestHash, revision, after,
                history.status(eventId, draftId, cursor), row.document());
    }

    private Edit edit(String eventId, String draftId, VenueSceneDocument before, DraftCommand request, long currentRevision, long nextRevision) {
        if (request instanceof ConfigureRoom) {
            return new Edit(configure(before, (ConfigureRoom) request, currentRevision), "调整房间");
        } else if (request instanceof EditFeature || request instanceof DeleteFeature) {
            VenueFeatureEditing.Plan plan = VenueFeatureEditing.plan(before, request, currentRevision, true, VenueDraftService::newId);
            return new Edit(plan.document(), plan.label());
        } else if (request instanceof PlaceObject) {
            return new Edit(place(before, (PlaceObject) request, currentRevision, nextRevision), "放置物品");
        } else if (request instanceof PlaceTableTemplate) {
            return placeTableTemplate(eventId, before, (PlaceTableTemplate) request, currentRevision);
        } else if (request instanceof TransformObject) {
            return new Edit(transform(before, (TransformObject) request, currentRevision), "调整物品位姿");
        } else if (request instanceof ConfigureTable) {
            return new Edit(configureTable(before, (ConfigureTable) request, currentRevision), "配置桌型与席位");
        } else if (request instanceof DeleteObject) {
            return new Edit(deleteObject(before, (DeleteObject) request, currentRevision), "删除物品");
        } else if (request instanceof BatchObjects) {
            /*
             * 复制来源从同一草稿的可信确认修订读取，目标仍是当前已加锁草稿。
             */
            BatchObjects batch = (BatchObjects) request;
            VenueSceneDocument source = copySource(eventId, draftId, before, batch, currentRevision);
            VenueBatchLayout.Plan plan = batchPlan(before, source, batch, currentRevision);
            VenueSceneDocument geometry = plan.apply(before, VenueDraftService::newId);
            return new Edit(VenueTemplateChanges.trackBatch(before, geometry, plan, source), batchLabel(plan.mode()));
        } else if (request instanceof ReconcileTemplate) {
            Reconciliation operation = templates.reconcile(eventId, draftId, before, (ReconcileTemplate) request, currentRevision, true);
            return new Edit(operation.plan().document(), "ResetTemplate".equals(request.type()) ? "恢复固定模板" : "升级模板版本",
                    operation.plan().binding(), operation.binding());
        } else if (request instanceof GenerateMeetingLayout) {
            GenerateMeetingLayout meeting = (GenerateMeetingLayout) request;
            VenueMeetingLayout.Proposal proposal;
            try {
                proposal = VenueMeetingLayout.proposal(before, meeting.layout(), meeting.density());
            } catch (IllegalArgumentException invalid) {
                throw failure(422, "INVALID_MEETING_LAYOUT", invalid.getMessage(), currentRevision);
            }
            if (!proposal.canGenerate()) {
                throw failure(422, "MEETING_LAYOUT_BLOCKED", proposal.risks().get(0), currentRevision);
            }
            return new Edit(proposal.apply(before, VenueDraftService::newId), "生成会议布局");
        } else {
            throw failure(422, "INVALID_COMMAND", "不支持此命令", currentRevision);
        }
    }

    private record Edit(VenueSceneDocument document, String label, VenueTemplateBinding source, VenueTemplateBinding previousSource) {
        private Edit(VenueSceneDocument document, String label) {
            this(document, label, null, null);
        }

        private Edit(VenueSceneDocument document, String label, VenueTemplateBinding source) {
            this(document, label, source, null);
        }
    }

    private record Created(VenueSceneDocument document, VenueTemplateBinding source) { }

    private Edit placeTableTemplate(String eventId, VenueSceneDocument before, PlaceTableTemplate request, long revision) {
        if (before.entities().size() >= VenueBatchLayout.MAX_OBJECTS) {
            throw failure(422, "OBJECT_LIMIT_REACHED", "草稿已达到当前 " + VenueBatchLayout.MAX_OBJECTS + " 件物品上限", revision);
        }
        VenueTemplateSnapshot snapshot = templates.snapshot(eventId, request.templateId(), request.version(),
                VenueTemplateSnapshot.Kind.TABLE);
        VenueTemplateSnapshot.ObjectSpec spec = snapshot.objects().get(0);
        if (request.x() == null || request.z() == null || !VenueFootprint.fits(before.room(), spec.width(), spec.depth(),
                spec.height(), spec.slots().stream().map(slot -> new SeatPoint(slot.x(), slot.z())).toList(),
                request.x(), request.z(), spec.rotationY())) {
            throw failure(422, "PLACEMENT_OUT_OF_ROOM", "桌组或席位超出房间，请调整位置", revision);
        }
        VenueSceneDocument.Entity entity = spec.instantiate(VenueDraftService::newId, request.x(), request.z());
        List<VenueSceneDocument.Entity> entities = new ArrayList<>(before.entities());
        entities.add(entity);
        VenueSceneDocument document = new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                before.origin(), before.room(), entities, before.features());
        VenueTemplateBinding source = VenueTemplateBinding.initial(request.templateId(), request.version(), entity.entityId(),
                snapshot.tableInstanceKeys(entity), document, Set.of());
        return new Edit(document, "放置桌型模板", source);
    }

    /** 比选不分配 ID，也不写审计或撤销记录。确认时在锁定修订后重新计算。 */
    @Transactional(readOnly = true)
    public MeetingOptions previewMeeting(String eventId, String draftId, String actor, GenerateMeetingLayout request) {
        authorize(eventId, actor, true);
        if (!"GenerateMeetingLayout".equals(request.type()) || request.density() != null) {
            throw failure(422, "INVALID_COMMAND", "比选时无需指定密度", null);
        }
        validateId(request.commandId(), "INVALID_COMMAND_ID");
        DraftRow row = currentDraft(eventId, draftId, false);
        requireRevision(request, row);
        try {
            return new MeetingOptions(row.revision(), VenueMeetingLayout.proposals(readDocument(row.document()), request.layout()));
        } catch (IllegalArgumentException invalid) {
            throw failure(422, "INVALID_MEETING_LAYOUT", invalid.getMessage(), row.revision());
        }
    }

    @Transactional(readOnly = true)
    public BatchPreview previewBatch(String eventId, String draftId, String actor, BatchObjects request) {
        authorize(eventId, actor, true);
        if (!"BatchObjects".equals(request.type())) {
            throw failure(422, "INVALID_COMMAND", "只支持批量物品预览", null);
        }
        validateId(request.commandId(), "INVALID_COMMAND_ID");
        DraftRow row = currentDraft(eventId, draftId, false);
        requireRevision(request, row);
        /*
         * 预览不分配身份、不写回执；来源修订只读且与当前目标修订分开校验。
         */
        VenueSceneDocument before = readBound(eventId, draftId, row.document());
        VenueSceneDocument source = copySource(eventId, draftId, before, request, row.revision());
        VenueBatchLayout.Plan plan = batchPlan(before, source, request, row.revision());
        List<String> names = new ArrayList<>();
        List<BatchGhost> ghosts = plan.items().stream().map(item -> {
            names.add(item.name());
            return new BatchGhost(item.source().entityId(), item.x(), item.z(), item.yaw(), item.copy());
        }).toList();
        plan.removed().forEach(entity -> names.add(entity.name()));
        return new BatchPreview(row.revision(), batchLabel(plan.mode()), names.size(), plan.objectDelta(), plan.seatDelta(),
                names, ghosts, plan.removed().stream().map(VenueSceneDocument.Entity::entityId).toList(),
                request.sourceRevision() == null ? null : plan.items().stream().map(VenueBatchLayout.Item::source).distinct().toList());
    }

    /**
     * 不允许跨活动/草稿引用历史，也不从客户端接收旧文档。
     * 来源缺失明确失败，不退回最新同ID物品，以免覆盖用户复制时的内容。
     */
    private VenueSceneDocument copySource(String eventId, String draftId, VenueSceneDocument current,
                                          BatchObjects request, long revision) {
        /*
         * NULL保留旧批量契约；只允许COPY使用正数且不超前的确认修订。
         */
        Long sourceRevision = request.sourceRevision();
        if (sourceRevision == null) {
            return current;
        }
        if (request.batch() == null || request.batch().mode() != VenueBatchLayout.Mode.COPY
                || sourceRevision < 1 || sourceRevision > revision) {
            throw failure(422, "INVALID_CLIPBOARD_SOURCE", "复制来源修订无效，历史快照仅支持复制", revision);
        }
        if (sourceRevision == revision) {
            return current;
        }
        return repository.revisionDocument(eventId, draftId, sourceRevision).map(this::readDocument)
                .orElseThrow(() -> failure(410, "CLIPBOARD_SOURCE_UNAVAILABLE", "复制来源快照已不可用，请重新复制", revision));
    }

    /**
     * 规划统一使用当前目标容量/房间与可信来源；异常保留既有可恢复业务错误码。
     */
    private static VenueBatchLayout.Plan batchPlan(VenueSceneDocument document, VenueSceneDocument source,
                                                  BatchObjects request, long revision) {
        try {
            return request.sourceRevision() == null ? VenueBatchLayout.plan(document, request.batch())
                    : VenueBatchLayout.copySnapshot(document, source, request.batch());
        } catch (VenueBatchLayout.Rejected rejected) {
            throw failure(422, rejected.code(), rejected.getMessage(), revision);
        }
    }

    private static String batchLabel(VenueBatchLayout.Mode mode) {
        return switch (mode) {
            case MOVE -> "批量变换";
            case COPY -> "复制物品";
            case ARRAY -> "生成阵列";
            case ARC_ARRAY -> "圆弧阵列";
            case ALIGN -> "对齐物品";
            case DISTRIBUTE -> "等距分布";
            case DELETE -> "批量删除";
            case LOCK -> "锁定物品";
            case UNLOCK -> "解锁物品";
            case NUMBERING -> "连续编号";
        };
    }

    private VenueSceneDocument deleteObject(VenueSceneDocument before, DeleteObject request, long revision) {
        VenueSceneDocument.Entity entity = editableEntity(before, request.entityId(), revision);
        protectLockedSeats(entity, null, revision);
        return replaceEntity(before, entity, null);
    }

    /** 只恢复相邻服务端快照，并比对几何、保护和来源状态，避免旧历史覆盖当前状态。 */
    private VenueSceneDocument historyTarget(String eventId, String draftId, DraftRow row, VenueSceneDocument current,
                                             HistoryAction action, boolean undo) {
        validateId(action.targetCommandId(), "INVALID_TARGET_ID");
        long position = undo ? row.historyCursor() : row.historyCursor() + 1;
        VenueHistoryRepository.Entry entry = history.entry(eventId, draftId, position)
                .filter(item -> item.commandId().equals(action.targetCommandId()))
                .orElseThrow(() -> failure(422, "HISTORY_STEP_UNAVAILABLE", "该历史步骤已不可用，请重新打开草稿", row.revision()));
        VenueSceneDocument expected = readBound(eventId, draftId, undo ? entry.after() : entry.before());
        VenueSceneDocument target = readBound(eventId, draftId, undo ? entry.before() : entry.after());
        validateHistoryTransition(current, expected, target, row.revision());
        return target;
    }

    /**
     * 检查点列表与业务修订绑定，读取时不改变草稿、历史游标或审计。
     * 双方向可分别分页；两页只有在同一确认修订下才能组合展示。
     */
    @Transactional(readOnly = true)
    public VenueHistoryContracts.Page historyPage(String eventId, String draftId, String actor, long revision,
                                                  Direction direction, Long boundary, int limit) {
        authorize(eventId, actor, false);
        DraftRow row = currentDraft(eventId, draftId, false);
        if (direction == null || revision < 1 || limit < 1 || limit > 50) {
            throw failure(422, "INVALID_HISTORY_PAGE", "历史分页参数无效", row.revision());
        }
        if (revision != row.revision()) {
            throw failure(409, "REVISION_CONFLICT", "草稿已变化，请重新加载后查看历史", row.revision());
        }
        long edge = boundary == null ? direction == Direction.UNDO ? row.historyCursor() + 1 : row.historyCursor() : boundary;
        if (edge < 0 || (direction == Direction.UNDO && (edge < 1 || edge > row.historyCursor() + 1))
                || (direction == Direction.REDO && edge < row.historyCursor())) {
            throw failure(422, "INVALID_HISTORY_PAGE", "历史分页边界无效", row.revision());
        }
        List<VenueHistoryRepository.Row> rows = history.page(eventId, draftId, row.historyCursor(), direction, edge, limit + 1);
        boolean more = rows.size() > limit;
        List<VenueHistoryRepository.Row> page = more ? rows.subList(0, limit) : rows;
        List<VenueHistoryContracts.Checkpoint> items = page.stream().map(item -> new VenueHistoryContracts.Checkpoint(
                item.commandId(), item.label(), direction == Direction.UNDO ? row.historyCursor() - item.position() + 1
                : item.position() - row.historyCursor())).toList();
        return new VenueHistoryContracts.Page(row.revision(), direction, items,
                more ? Long.toString(page.get(page.size() - 1).position()) : null);
    }

    /**
     * 多级回退只消费服务端历史链，一次事务校验整条路径后才更新草稿与游标。
     * 原型会话逐条提交的语义不搬到真实服务：中间保护失败时不留下部分回退。
     */
    private HistoryRestore restoreHistory(String eventId, String draftId, DraftRow row, VenueSceneDocument current, Restore action) {
        if (!"RestoreDraftHistory".equals(action.type()) || action.direction() == null) {
            throw failure(422, "INVALID_HISTORY_TARGET", "请指定有效的历史方向", row.revision());
        }
        validateId(action.targetCommandId(), "INVALID_TARGET_ID");
        long target = history.position(eventId, draftId, action.targetCommandId())
                .orElseThrow(() -> failure(422, "HISTORY_STEP_UNAVAILABLE", "该检查点已不可用，请重新读取历史", row.revision()));
        boolean undo = action.direction() == Direction.UNDO;
        if (target < 1 || (undo ? target > row.historyCursor() : target <= row.historyCursor())) {
            throw failure(422, "HISTORY_STEP_UNAVAILABLE", "该检查点不在当前历史方向上", row.revision());
        }
        /*
         * 游标属于已锁定草稿。分块只限制读取内存，不限制用户可回退的历史长度；
         * 每条记录必须连续且与上一状态相等，缺审计或中间链断裂都不能跳过。
         */
        long position = undo ? row.historyCursor() : row.historyCursor() + 1;
        VenueSceneDocument planned = current;
        VenueHistorySnapshotReader snapshots = new VenueHistorySnapshotReader(this::readDocument,
                document -> templates.restoreBindings(eventId, draftId, document));
        while (undo ? position >= target : position <= target) {
            List<VenueHistoryRepository.PositionedEntry> entries = history.entries(eventId, draftId, position, target, action.direction());
            if (entries.isEmpty()) {
                throw failure(422, "HISTORY_STEP_UNAVAILABLE", "历史快照不完整，未执行任何回退", row.revision());
            }
            for (VenueHistoryRepository.PositionedEntry entry : entries) {
                if (entry.position() != position) {
                    throw failure(422, "HISTORY_STEP_UNAVAILABLE", "历史链存在缺口，未执行任何回退", row.revision());
                }
                VenueSceneDocument expected = snapshots.expected(undo ? entry.after() : entry.before());
                VenueSceneDocument next = snapshots.target(undo ? entry.before() : entry.after());
                validateHistoryTransition(planned, expected, next, row.revision());
                planned = next;
                position += undo ? -1 : 1;
            }
        }
        return new HistoryRestore(planned, undo ? target - 1 : target);
    }

    /**
     * 单步与多级回退共用相同的链一致性及锁定保护，不允许直接跳到终点绕过中间步骤。
     * 未来接入分配写入时，还须在同一事务核对待移除席位的引用；布局快照不承载分配。
     */
    private void validateHistoryTransition(VenueSceneDocument current, VenueSceneDocument expected,
                                           VenueSceneDocument target, long revision) {
        if (!current.equals(expected)) {
            throw failure(422, "HISTORY_DIVERGED", "当前布局或保护状态已变化，无法回退此步骤", revision);
        }
        /*
         * 仅索引本步目标快照。仍按当前文档顺序校验，保留首个阻断物品的报错顺序。
         */
        Map<String, Entity> targets = new HashMap<>();
        for (Entity entity : target.entities()) {
            targets.put(entity.entityId(), entity);
        }
        for (Entity entity : current.entities()) {
            Entity next = targets.get(entity.entityId());
            if (entity.locked() && !entity.equals(next)) {
                throw failure(422, "OBJECT_LOCKED", "物品已锁定，不能回退：" + entity.name(), revision);
            }
            protectLockedSeats(entity, next, revision);
        }
    }

    /**
     * 仅为当前事务暂存恢复计划；不是额外的持久状态或公开快照。
     */
    private record HistoryRestore(VenueSceneDocument document, long cursor) { }

    /**
     * 锁定席位必须在同一物品中以原 seatId 保持锁定。按原席位顺序列出阻断编号，
     * 只有当前物品含锁定席位时才索引目标锁定身份。
     */
    private static void protectLockedSeats(Entity current, Entity next, long revision) {
        List<SeatAnchor> locked = current.anchors().stream().filter(SeatAnchor::locked).toList();
        if (locked.isEmpty()) {
            return;
        }
        Set<String> retained = next == null ? Set.of() : next.anchors().stream()
                .filter(SeatAnchor::locked).map(SeatAnchor::seatId).collect(Collectors.toSet());
        List<String> blocked = locked.stream().filter(seat -> !retained.contains(seat.seatId()))
                .map(SeatAnchor::code).toList();
        if (!blocked.isEmpty()) {
            throw failure(422, "LOCKED_SEAT_REMOVAL", "不能移除锁定席位：" + String.join("、", blocked), revision);
        }
    }

    /** Computes the same restrictions as commit against the visible revision, without writes or ID allocation. */
    @Transactional(readOnly = true)
    public TablePreview previewTable(String eventId, String draftId, String actor, ConfigureTable request) {
        authorize(eventId, actor, true);
        if (!"ConfigureTable".equals(request.type())) {
            throw failure(422, "INVALID_COMMAND", "只支持桌型配置预览", null);
        }
        validateId(request.commandId(), "INVALID_COMMAND_ID");
        DraftRow row = currentDraft(eventId, draftId, false);
        requireRevision(request, row);
        VenueSceneDocument document = readDocument(row.document());
        VenueTableLayout.Plan plan = tablePlan(document, editableEntity(document, request.entityId(), row.revision()),
                request, row.revision());
        return new TablePreview(row.revision(), plan.width(), plan.depth(), plan.slots(),
                plan.slots().size() - plan.added(), plan.added(), plan.removed().size());
    }

    private static void requireRevision(DraftCommand request, DraftRow row) {
        if (request.baseRevision() == null || request.baseRevision() < 1) {
            throw failure(422, "INVALID_COMMAND", "基础修订无效", row.revision());
        }
        if (request.baseRevision() != row.revision()) {
            throw failure(409, "REVISION_CONFLICT", "草稿已变化，请重新加载后预览", row.revision());
        }
    }

    private VenueSceneDocument configureTable(VenueSceneDocument before, ConfigureTable input, long revision) {
        VenueSceneDocument.Entity current = editableEntity(before, input.entityId(), revision);
        VenueTableLayout.Plan plan = tablePlan(before, current, input, revision);
        return replaceEntity(before, current, new VenueSceneDocument.Entity(current.entityId(), current.kind(),
                current.name(), current.x(), current.z(), current.rotationY(), plan.width(), plan.depth(), current.height(),
                current.templateVersionId(), current.assetVersionId(), current.locked(), plan.anchors(VenueDraftService::newId),
                current.kind().isEquipment() ? null : new VenueSceneDocument.SeatNumbering(input.table().numberPrefix(), input.table().numberStart())));
    }

    private VenueTableLayout.Plan tablePlan(VenueSceneDocument document, VenueSceneDocument.Entity current,
                                             ConfigureTable input, long revision) {
        if (!VenueTableLayout.supports(current.kind())) {
            throw failure(422, "TABLE_NOT_CONFIGURABLE", "当前物品类型不支持调整尺寸与席位", revision);
        }
        VenueTableLayout.Plan plan;
        try {
            plan = VenueTableLayout.plan(current, input.table());
        } catch (IllegalArgumentException e) {
            throw failure(422, "INVALID_TABLE_CONFIGURATION", "参数超出桌型范围，或原桌位无法安全映射", revision);
        }
        List<String> locked = plan.removed().stream().filter(VenueSceneDocument.SeatAnchor::locked)
                .map(seat -> seat.code() + "（" + seat.slot() + "）").toList();
        if (!locked.isEmpty()) {
            throw failure(422, "LOCKED_SEAT_REMOVAL", "不能移除锁定席位：" + String.join("、", locked), revision);
        }
        if (!plan.changed(current) && (current.numbering() == null || current.numbering().equals(
                new VenueSceneDocument.SeatNumbering(input.table().numberPrefix(), input.table().numberStart())))) {
            throw failure(422, "NO_CHANGE", "桌型与席位没有变化", revision);
        }
        if (!VenueFootprint.fits(document.room(), plan.width(), plan.depth(), current.height(),
                plan.slots().stream().map(slot -> new SeatPoint(slot.x(), slot.z())).toList(),
                current.x(), current.z(), current.rotationY())) {
            throw failure(422, "PLACEMENT_OUT_OF_ROOM", "调整后桌体或席位超出房间", revision);
        }
        return plan;
    }

    private VenueSceneDocument configure(VenueSceneDocument before, ConfigureRoom request, long currentRevision) {
        VenueSceneDocument after;
        try {
            after = new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                    before.origin(), room(before.room().roomId(), request.room()), before.entities(), before.features());
            VenueSceneValidator.validate(after);
            VenueFeatureRules.validateLayout(after);
        } catch (VenueFeatureRules.Rejected invalid) {
            throw failure(422, invalid.code(), invalid.getMessage(), currentRevision);
        } catch (IllegalArgumentException e) {
            throw failure(422, "INVALID_ROOM", "请核对房间名称、尺寸和来源", currentRevision);
        }
        if (before.room().equals(after.room())) {
            throw failure(422, "NO_CHANGE", "房间参数没有变化", currentRevision);
        }
        return after;
    }

    /** Validate the immutable preset and position before minting any persisted identities. */
    private VenueSceneDocument place(VenueSceneDocument before, PlaceObject command, long currentRevision, long nextRevision) {
        if (before.entities().size() >= VenueBatchLayout.MAX_OBJECTS) {
            throw failure(422, "OBJECT_LIMIT", "此草稿已达到 " + VenueBatchLayout.MAX_OBJECTS + " 件物品", currentRevision);
        }
        Preset preset = VenuePlacementCatalog.find(command.templateVersionId())
                .orElseThrow(() -> failure(422, "PRESET_NOT_FOUND", "所选物品预设已不可用", currentRevision));
        if (command.x() == null || command.z() == null
                || !VenueFootprint.fits(before.room(), preset.width(), preset.depth(), preset.height(),
                preset.slots().stream().map(slot -> new SeatPoint(slot.x(), slot.z())).toList(),
                command.x(), command.z(), 0)) {
            throw failure(422, "PLACEMENT_OUT_OF_ROOM", "物品或座位超出房间，请调整放置位置", currentRevision);
        }

        String entityId = newId();
        List<VenueSceneDocument.SeatAnchor> anchors = new ArrayList<>(preset.slots().size());
        for (VenuePlacementCatalog.Slot slot : preset.slots()) {
            // The initial display code may later change; it must never be a business identity.
            anchors.add(new VenueSceneDocument.SeatAnchor(newId(), newId(), slot.slot(),
                    "R" + nextRevision + "-" + slot.code(), slot.x(), slot.z(), false));
        }
        List<VenueSceneDocument.Entity> entities = new ArrayList<>(before.entities());
        String displayName = nextEntityName(before.entities(), preset.name());
        entities.add(new VenueSceneDocument.Entity(entityId, preset.kind(), displayName,
                command.x(), command.z(), 0, preset.width(), preset.depth(), preset.height(),
                preset.templateVersionId(), null, false, anchors, null));
        VenueSceneDocument after = new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                before.origin(), before.room(), entities, before.features());
        VenueSceneValidator.validate(after);
        return after;
    }

    /** 为手动放置的新对象分配可读递增名称（如「签到台 1」），避免暴露随机 UUID 前缀。 */
    private static String nextEntityName(List<VenueSceneDocument.Entity> existing, String baseName) {
        java.util.Set<String> used = new java.util.HashSet<>();
        for (VenueSceneDocument.Entity item : existing) {
            used.add(item.name());
        }
        int seq = 1;
        while (used.contains(baseName + " " + seq)) {
            seq++;
        }
        return baseName + " " + seq;
    }

    /** Under the draft lock, patch only the chosen object and retain its exact seat/anchor facts. */
    private VenueSceneDocument transform(VenueSceneDocument before, TransformObject input, long revision) {
        VenueSceneDocument.Entity current = editableEntity(before, input.entityId(), revision);
        if (input.name() == null || input.name().isBlank() || input.name().codePointCount(0, input.name().length()) > 80
                || input.x() == null || input.z() == null || input.rotationY() == null
                || !Double.isFinite(input.rotationY()) || Math.abs(input.rotationY()) > Math.PI) {
            throw failure(422, "INVALID_OBJECT_POSE", "请核对物品名称、坐标和朝向", revision);
        }
        if (current.name().equals(input.name()) && current.x() == input.x() && current.z() == input.z()
                && current.rotationY() == input.rotationY()) {
            throw failure(422, "NO_CHANGE", "物品属性没有变化", revision);
        }
        if (!VenueFootprint.fits(before.room(), current.width(), current.depth(), current.height(),
                current.anchors().stream().map(anchor -> new SeatPoint(anchor.x(), anchor.z())).toList(),
                input.x(), input.z(), input.rotationY())) {
            throw failure(422, "PLACEMENT_OUT_OF_ROOM", "物品或座位超出房间，请调整位置或朝向", revision);
        }
        VenueSceneDocument.Entity updated = new VenueSceneDocument.Entity(current.entityId(), current.kind(),
                input.name(), input.x(), input.z(), input.rotationY(), current.width(), current.depth(), current.height(),
                current.templateVersionId(), current.assetVersionId(), current.locked(), current.anchors(), current.numbering());
        return replaceEntity(before, current, updated);
    }

    private static VenueSceneDocument.Entity editableEntity(VenueSceneDocument document, String id, long revision) {
        validateId(id, "INVALID_ENTITY_ID");
        VenueSceneDocument.Entity current = document.entities().stream()
                .filter(entity -> entity.entityId().equals(id)).findFirst()
                .orElseThrow(() -> failure(422, "OBJECT_NOT_FOUND", "物品已不在草稿中", revision));
        if (current.locked()) {
            throw failure(422, "OBJECT_LOCKED", "物品已锁定，不能调整", revision);
        }
        return current;
    }

    private static VenueSceneDocument replaceEntity(VenueSceneDocument before, VenueSceneDocument.Entity current,
                                                     VenueSceneDocument.Entity updated) {
        List<VenueSceneDocument.Entity> entities = new ArrayList<>(before.entities());
        int index = entities.indexOf(current);
        if (updated == null) {
            entities.remove(index);
        } else {
            entities.set(index, updated);
        }
        return new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                before.origin(), before.room(), entities, before.features());
    }

    private void authorize(String eventId, String actor, boolean write) {
        authorize(repository, eventId, actor, write);
    }

    static void authorize(VenueDraftRepository repository, String eventId, String actor, boolean write) {
        Boolean canEdit = repository.memberAccess(eventId, actor, write).orElse(null);
        if (canEdit == null || write && !canEdit) {
            throw failure(403, "FORBIDDEN", "当前账户无此活动权限", null);
        }
    }

    private DraftRow currentDraft(String eventId, String draftId, boolean lock) {
        return currentDraft(repository, eventId, draftId, lock);
    }

    static DraftRow currentDraft(VenueDraftRepository repository, String eventId, String draftId, boolean lock) {
        return repository.find(eventId, draftId, lock)
                .filter(row -> row.documentVersion() == VenueSceneDocument.CURRENT_VERSION)
                .orElseThrow(() -> failure(404, "DRAFT_NOT_FOUND", "草稿不存在", null));
    }

    private static VenueSceneDocument.Room room(String roomId, RoomInput input) {
        if (input == null || input.width() == null || input.depth() == null || input.height() == null
                || input.source() == null || input.source().kind() == VenueSceneDocument.SourceKind.SURVEYED) {
            throw new IllegalArgumentException("Missing room fields or unsupported source");
        }
        return new VenueSceneDocument.Room(roomId, input.name(), input.width(), input.depth(), input.height(), input.source());
    }

    static void validateCommandKey(String key, String commandId) {
        validateId(commandId, "INVALID_COMMAND_ID");
        if (!commandId.equals(key)) {
            throw failure(422, "INVALID_IDEMPOTENCY_KEY", "幂等键须与命令身份一致", null);
        }
    }

    static void validateId(String id, String code) {
        if (id == null || !SAFE_ID.matcher(id).matches()) {
            throw failure(422, code, "身份格式不受支持", null);
        }
    }

    private CommandResult replay(RecordedCommand prior, String hash, long revision) {
        if (!prior.requestHash().equals(hash)) {
            throw failure(409, "IDEMPOTENCY_KEY_REUSED", "此命令身份已用于另一请求", revision);
        }
        return readResult(prior.result());
    }

    private CommandResult record(String eventId, String draftId, String actor, String commandId,
                                 String requestHash, long revision, VenueSceneDocument document,
                                 HistoryStatus status, String before) {
        CommandResult result = new CommandResult(commandId, new DraftState(draftId, revision, document, status));
        repository.record(eventId, draftId, commandId, actor, requestHash, revision, before, encode(result));
        return result;
    }

    /** Bind idempotency to both actor and action, not just the generated command ID. */
    static String hash(ObjectMapper mapper, String actor, String action, Object request) {
        try {
            String input = mapper.writeValueAsString(List.of(actor, action, request));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException | JsonProcessingException error) {
            throw new IllegalStateException("无法计算命令请求摘要", error);
        }
    }

    private String encode(Object object) {
        try {
            return mapper.writeValueAsString(object);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot encode venue draft result", e);
        }
    }

    private VenueSceneDocument readDocument(String document) {
        try {
            return codec.read(document);
        } catch (JsonProcessingException | IllegalArgumentException e) {
            throw new IllegalStateException("Invalid persisted venue document", e);
        }
    }

    private VenueSceneDocument readBound(String eventId, String draftId, String document) {
        return templates.restoreBindings(eventId, draftId, readDocument(document));
    }

    private String writeDocument(VenueSceneDocument document) {
        try {
            return codec.write(document);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot encode venue document", e);
        }
    }

    private CommandResult readResult(String result) {
        try {
            JsonNode tree = mapper.readTree(result);
            JsonNode state = tree.path("state");
            VenueSceneCodec.restoreOptionalFields(state.path("document"));
            if (state instanceof ObjectNode && !state.has("history")) {
                ((ObjectNode) state).putNull("history");
            }
            return mapper.treeToValue(tree, CommandResult.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Invalid persisted venue result", e);
        }
    }

    static String newId() {
        return UUID.randomUUID().toString();
    }

    private static VenueDraftFailure failure(int status, String code, String message, Long revision) {
        return new VenueDraftFailure(status, code, message, revision);
    }
}
