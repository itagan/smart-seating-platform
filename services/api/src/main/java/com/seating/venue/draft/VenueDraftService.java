package com.seating.venue.draft;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.seating.venue.draft.VenueDraftContracts.CommandResult;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.DraftCommand;
import com.seating.venue.draft.VenueDraftContracts.DraftState;
import com.seating.venue.draft.VenueDraftContracts.DraftSummary;
import com.seating.venue.draft.VenueDraftContracts.EventSummary;
import com.seating.venue.draft.VenueDraftContracts.PlaceObject;
import com.seating.venue.draft.VenueDraftContracts.RoomInput;
import com.seating.venue.draft.VenueDraftContracts.TransformObject;
import com.seating.venue.draft.VenueDraftRepository.DraftRow;
import com.seating.venue.draft.VenueDraftRepository.RecordedCommand;
import com.seating.venue.model.VenuePlacementCatalog;
import com.seating.venue.model.VenuePlacementCatalog.Preset;
import com.seating.venue.model.VenueFootprint;
import com.seating.venue.model.VenueFootprint.SeatPoint;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneValidator;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Application use cases for v2 room drafts and object commands. Authorization uses stored
 * membership, not client capabilities. Each mutation owns the draft and ledger
 * writes in a single transaction; rendering and network calls stay outside it.
 */
@Service
class VenueDraftService {
    private static final Pattern SAFE_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,63}");
    private static final int MAX_PLACED_OBJECTS = 200;

    private final VenueDraftRepository repository;
    private final ObjectMapper mapper;
    private final VenueSceneCodec codec = new VenueSceneCodec();

    VenueDraftService(VenueDraftRepository repository, ObjectMapper mapper) {
        this.repository = repository;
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
        return new DraftState(draftId, row.revision(), readDocument(row.document()));
    }

    @Transactional(readOnly = true)
    public CommandResult result(String eventId, String draftId, String actor, String commandId) {
        authorize(eventId, actor, false);
        currentDraft(eventId, draftId, false);
        return repository.findCommand(eventId, draftId, commandId, false)
                .map(record -> readResult(record.result()))
                .orElseThrow(() -> failure(404, "COMMAND_NOT_FOUND", "尚未查到已接纳的命令", null));
    }

    /**
     * There is no draft row to lock before creation. Lock the event after the
     * membership read so concurrent create/replay requests agree on one result.
     */
    @Transactional
    public CommandResult create(String eventId, String actor, String key, CreateDraft request) {
        authorize(eventId, actor, true);
        validateId(request.draftId(), "INVALID_DRAFT_ID");
        validateCommandKey(key, request.commandId());
        if (!repository.lockEvent(eventId)) {
            throw failure(404, "EVENT_NOT_FOUND", "活动不存在", null);
        }

        String requestHash = hash(actor, "CreateDraft", request);
        DraftRow existing = repository.find(eventId, request.draftId(), true).orElse(null);
        if (existing != null) {
            if (existing.documentVersion() == VenueSceneDocument.CURRENT_VERSION) {
                RecordedCommand prior = repository.findCommand(eventId, request.draftId(), request.commandId(), true)
                        .orElse(null);
                if (prior != null) {
                    return replay(prior, requestHash, existing.revision());
                }
            }
            throw failure(409, "DRAFT_ALREADY_EXISTS", "草稿已存在，请重新打开", null);
        }

        VenueSceneDocument document;
        try {
            document = VenueSceneDocument.empty(newId(), room(newId(), request.room()));
        } catch (IllegalArgumentException e) {
            throw failure(422, "INVALID_ROOM", "请核对房间名称、尺寸和来源", null);
        }
        String after = writeDocument(document);
        repository.insert(eventId, request.draftId(), after);
        return record(eventId, request.draftId(), actor, request.commandId(), requestHash, 1, document, "null", after);
    }

    /**
     * Lock the draft first, then check replay before the revision gate. A replay
     * returns its original result even when a later command has advanced the draft.
     */
    @Transactional
    public CommandResult apply(String eventId, String draftId, String actor, String key, DraftCommand request) {
        authorize(eventId, actor, true);
        validateCommandKey(key, request.commandId());
        DraftRow row = currentDraft(eventId, draftId, true);
        String requestHash = hash(actor, request.type(), request);
        RecordedCommand prior = repository.findCommand(eventId, draftId, request.commandId(), true).orElse(null);
        if (prior != null) {
            return replay(prior, requestHash, row.revision());
        }
        if (request.baseRevision() == null || request.baseRevision() < 1) {
            throw failure(422, "INVALID_COMMAND", "基础修订无效", row.revision());
        }
        if (request.baseRevision() != row.revision()) {
            throw failure(409, "REVISION_CONFLICT", "草稿已变化，请重新加载后预览", row.revision());
        }

        VenueSceneDocument before = readDocument(row.document());
        long revision = Math.addExact(row.revision(), 1L);
        VenueSceneDocument after;
        if (request instanceof ConfigureRoom) {
            after = configure(before, (ConfigureRoom) request, row.revision());
        } else if (request instanceof PlaceObject) {
            after = place(before, (PlaceObject) request, row.revision(), revision);
        } else if (request instanceof TransformObject) {
            after = transform(before, (TransformObject) request, row.revision());
        } else {
            throw failure(422, "INVALID_COMMAND", "不支持此命令", row.revision());
        }
        String encoded = writeDocument(after);
        repository.update(eventId, draftId, revision, encoded);
        return record(eventId, draftId, actor, request.commandId(), requestHash, revision, after, row.document(), encoded);
    }

    private VenueSceneDocument configure(VenueSceneDocument before, ConfigureRoom request, long currentRevision) {
        if (!before.entities().isEmpty() || !before.features().isEmpty()) {
            throw failure(422, "ROOM_NOT_EMPTY", "当前版本仅可调整空房间", currentRevision);
        }
        VenueSceneDocument after;
        try {
            after = new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                    before.origin(), room(before.room().roomId(), request.room()), before.entities(), before.features());
            VenueSceneValidator.validate(after);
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
        if (before.entities().size() >= MAX_PLACED_OBJECTS) {
            throw failure(422, "OBJECT_LIMIT", "此草稿已达到 200 件物品", currentRevision);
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
        entities.add(new VenueSceneDocument.Entity(entityId, preset.kind(), preset.name() + " " + entityId.substring(0, 6),
                command.x(), command.z(), 0, preset.width(), preset.depth(), preset.height(),
                preset.templateVersionId(), null, false, anchors));
        VenueSceneDocument after = new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                before.origin(), before.room(), entities, before.features());
        VenueSceneValidator.validate(after);
        return after;
    }

    /** Under the draft lock, patch only the chosen object and retain its exact seat/anchor facts. */
    private VenueSceneDocument transform(VenueSceneDocument before, TransformObject input, long revision) {
        validateId(input.entityId(), "INVALID_ENTITY_ID");
        VenueSceneDocument.Entity current = before.entities().stream()
                .filter(entity -> entity.entityId().equals(input.entityId())).findFirst()
                .orElseThrow(() -> failure(422, "OBJECT_NOT_FOUND", "物品已不在草稿中", revision));
        if (current.locked()) {
            throw failure(422, "OBJECT_LOCKED", "物品已锁定，不能调整", revision);
        }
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
                current.templateVersionId(), current.assetVersionId(), current.locked(), current.anchors());
        List<VenueSceneDocument.Entity> entities = new ArrayList<>(before.entities());
        entities.set(entities.indexOf(current), updated);
        return new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                before.origin(), before.room(), entities, before.features());
    }

    private void authorize(String eventId, String actor, boolean write) {
        Boolean canEdit = repository.memberAccess(eventId, actor, write).orElse(null);
        if (canEdit == null || write && !canEdit) {
            throw failure(403, "FORBIDDEN", "当前账户无此活动权限", null);
        }
    }

    private DraftRow currentDraft(String eventId, String draftId, boolean lock) {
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

    private static void validateCommandKey(String key, String commandId) {
        validateId(commandId, "INVALID_COMMAND_ID");
        if (!commandId.equals(key)) {
            throw failure(422, "INVALID_IDEMPOTENCY_KEY", "幂等键须与命令身份一致", null);
        }
    }

    private static void validateId(String id, String code) {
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
                                 String before, String after) {
        CommandResult result = new CommandResult(commandId, new DraftState(draftId, revision, document));
        repository.record(eventId, draftId, commandId, actor, requestHash, before, after, encode(result));
        return result;
    }

    /** Bind idempotency to both actor and action, not just the generated command ID. */
    private String hash(String actor, String action, Object request) {
        try {
            String input = encode(List.of(actor, action, request));
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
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

    private String writeDocument(VenueSceneDocument document) {
        try {
            return codec.write(document);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot encode venue document", e);
        }
    }

    private CommandResult readResult(String result) {
        try {
            return mapper.readValue(result, CommandResult.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Invalid persisted venue result", e);
        }
    }

    private static String newId() {
        return UUID.randomUUID().toString();
    }

    private static VenueDraftFailure failure(int status, String code, String message, Long revision) {
        return new VenueDraftFailure(status, code, message, revision);
    }
}
