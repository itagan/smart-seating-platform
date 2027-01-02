package com.seating.venue.draft;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.seating.venue.draft.VenueDraftContracts.CommandResult;
import com.seating.venue.draft.VenueDraftContracts.BatchObjects;
import com.seating.venue.draft.VenueDraftContracts.BatchPreview;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.ConfigureTable;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.DeleteObject;
import com.seating.venue.draft.VenueDraftContracts.DraftState;
import com.seating.venue.draft.VenueDraftContracts.DraftSummary;
import com.seating.venue.draft.VenueDraftContracts.EventSummary;
import com.seating.venue.draft.VenueDraftContracts.GenerateMeetingLayout;
import com.seating.venue.draft.VenueDraftContracts.HistoryAction;
import com.seating.venue.draft.VenueDraftContracts.MeetingOptions;
import com.seating.venue.draft.VenueDraftContracts.PlaceObject;
import com.seating.venue.draft.VenueDraftContracts.TransformObject;
import com.seating.venue.draft.VenueDraftContracts.TablePreview;
import com.seating.venue.draft.VenueTemplateContracts.CreateFromTemplate;
import com.seating.venue.draft.VenueTemplateContracts.Instance;
import com.seating.venue.draft.VenueTemplateContracts.InstancePreview;
import com.seating.venue.draft.VenueTemplateContracts.PlaceTableTemplate;
import com.seating.venue.draft.VenueTemplateContracts.ReconcileTemplate;
import com.seating.venue.draft.VenueTemplateContracts.SavePreview;
import com.seating.venue.draft.VenueTemplateContracts.SaveTemplate;
import com.seating.venue.draft.VenueTemplateContracts.Summary;
import com.seating.venue.draft.VenueTemplateContracts.VersionDetail;
import com.seating.venue.draft.VenueTemplateContracts.VersionSummary;
import com.seating.venue.draft.VenueFeatureContracts.EditFeature;
import com.seating.venue.draft.VenueFeatureContracts.DeleteFeature;
import com.seating.venue.draft.VenueFeatureContracts.FeaturePreview;
import com.seating.venue.draft.VenueFeatureContracts.RoomPreview;
import com.seating.venue.model.VenuePlacementCatalog;
import org.springframework.dao.DataAccessException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping(value = "/api/v2/events", produces = MediaType.APPLICATION_JSON_VALUE)
class VenueDraftController {
    private final VenueDraftService service;
    private final VenueTemplateService templates;
    private final VenueSpaceReportService spaceReports;
    private final VenueReviewService reviews;
    // Use a v2-only parser so strict input checks cannot change the legacy fixture API.
    private final ObjectMapper input = JsonMapper.builder()
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
            .enable(DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    VenueDraftController(VenueDraftService service, VenueTemplateService templates, VenueSpaceReportService spaceReports,
                         VenueReviewService reviews) {
        this.service = service;
        this.templates = templates;
        this.spaceReports = spaceReports;
        this.reviews = reviews;
    }

    /** 仅接收评审名称/基线意图；使用同一严格解析器，拒绝客户端注入几何或发布状态。 */
    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/review-versions", consumes = MediaType.APPLICATION_JSON_VALUE)
    VenueReviewContracts.Reply createReview(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @RequestBody String body) throws JsonProcessingException {
        VenueReviewContracts.Create request = input.readValue(body, VenueReviewContracts.Create.class);
        requireBody(request);
        return reviews.create(eventId, draftId, actor.getName(), key, request);
    }

    @GetMapping("/{eventId}/scene-drafts/{draftId}/review-versions")
    VenueReviewContracts.Page reviewVersions(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
            @RequestParam(required = false) String beforeVersion, @RequestParam(defaultValue = "20") String limit) {
        // 查询参数本身是文本；显式解析，坏数字也走本接口稳定的错误契约。
        try {
            return reviews.list(eventId, draftId, actor.getName(),
                    beforeVersion == null ? null : Long.valueOf(beforeVersion), Integer.parseInt(limit));
        } catch (NumberFormatException invalid) {
            throw new VenueDraftFailure(422, "INVALID_REVIEW_PAGE", "评审列表分页参数无效", null);
        }
    }

    @GetMapping("/{eventId}/scene-drafts/{draftId}/review-versions/{reviewId}")
    VenueReviewContracts.Reply reviewVersion(@PathVariable String eventId, @PathVariable String draftId,
                                            @PathVariable String reviewId, Principal actor) {
        return reviews.load(eventId, draftId, actor.getName(), reviewId);
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/space-reports", consumes = MediaType.APPLICATION_JSON_VALUE)
    VenueSpaceReportContracts.Reply runSpaceReport(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String key, @RequestBody String body) throws JsonProcessingException {
        VenueSpaceReportContracts.Run request = input.readValue(body, VenueSpaceReportContracts.Run.class);
        requireBody(request);
        return spaceReports.run(eventId, draftId, actor.getName(), key, request);
    }

    @GetMapping("/{eventId}/scene-drafts/{draftId}/space-reports/latest")
    VenueSpaceReportContracts.Reply latestSpaceReport(@PathVariable String eventId, @PathVariable String draftId, Principal actor) {
        return spaceReports.load(eventId, draftId, actor.getName(), null);
    }

    @GetMapping("/{eventId}/scene-drafts/{draftId}/space-reports/{reportId}")
    VenueSpaceReportContracts.Reply spaceReport(@PathVariable String eventId, @PathVariable String draftId,
                                               @PathVariable String reportId, Principal actor) {
        return spaceReports.load(eventId, draftId, actor.getName(), reportId);
    }

    @GetMapping
    List<EventSummary> events(Principal actor) {
        return service.events(actor.getName());
    }

    @GetMapping("/{eventId}/scene-drafts")
    List<DraftSummary> drafts(@PathVariable String eventId, Principal actor) {
        return service.drafts(eventId, actor.getName());
    }

    @GetMapping("/{eventId}/object-presets")
    List<VenuePlacementCatalog.Preset> presets(@PathVariable String eventId, Principal actor) {
        return service.presets(eventId, actor.getName());
    }

    @GetMapping("/{eventId}/scene-drafts/{draftId}")
    DraftState load(@PathVariable String eventId, @PathVariable String draftId, Principal actor) {
        return service.load(eventId, draftId, actor.getName());
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/space-feature-preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    FeaturePreview previewFeature(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                                   @RequestBody String body) throws JsonProcessingException {
        JsonNode command = input.readTree(body);
        if (command == null || !command.isObject() || !command.path("type").isTextual()) {
            throw new VenueDraftFailure(422, "INVALID_JSON", "请提供空间要素命令", null);
        }
        if ("DeleteSpaceFeature".equals(command.path("type").textValue())) {
            return service.previewFeature(eventId, draftId, actor.getName(), input.treeToValue(command, DeleteFeature.class));
        }
        if ("CreateSpaceFeature".equals(command.path("type").textValue())
                || "UpdateSpaceFeature".equals(command.path("type").textValue())) {
            return service.previewFeature(eventId, draftId, actor.getName(), input.treeToValue(command, EditFeature.class));
        }
        throw new VenueDraftFailure(422, "INVALID_COMMAND", "不支持此空间要素操作", null);
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/room-preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    RoomPreview previewRoom(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                             @RequestBody String body) throws JsonProcessingException {
        ConfigureRoom command = input.readValue(body, ConfigureRoom.class);
        requireBody(command);
        return service.previewRoom(eventId, draftId, actor.getName(), command);
    }

    @GetMapping("/{eventId}/scene-drafts/{draftId}/template-instances")
    List<Instance> templateInstances(@PathVariable String eventId, @PathVariable String draftId, Principal actor) {
        return service.templateInstances(eventId, draftId, actor.getName());
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/template-instance-preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    InstancePreview previewTemplateInstance(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                                             @RequestBody String body) throws JsonProcessingException {
        ReconcileTemplate command = input.readValue(body, ReconcileTemplate.class);
        requireBody(command);
        return service.previewTemplateInstance(eventId, draftId, actor.getName(), command);
    }

    @PostMapping(value = "/{eventId}/scene-drafts", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<CommandResult> create(@PathVariable String eventId, Principal actor,
                                         @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                         @RequestBody String body) throws JsonProcessingException {
        CreateDraft command = input.readValue(body, CreateDraft.class);
        requireBody(command);
        return ResponseEntity.status(201).body(service.create(eventId, actor.getName(), key, command));
    }

    @GetMapping("/{eventId}/venue-templates")
    List<Summary> templateList(@PathVariable String eventId, Principal actor) {
        return templates.list(eventId, actor.getName());
    }

    @GetMapping("/{eventId}/venue-templates/{templateId}/versions/{version}")
    VersionDetail templateVersion(@PathVariable String eventId, @PathVariable String templateId,
                                  @PathVariable int version, Principal actor) {
        return templates.version(eventId, templateId, version, actor.getName());
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/template-save-preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    SavePreview previewTemplateSave(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                                    @RequestBody String body) throws JsonProcessingException {
        SaveTemplate command = input.readValue(body, SaveTemplate.class);
        requireBody(command);
        return templates.preview(eventId, draftId, actor.getName(), command);
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/template-versions", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<VersionSummary> saveTemplate(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                                                @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                                @RequestBody String body) throws JsonProcessingException {
        SaveTemplate command = input.readValue(body, SaveTemplate.class);
        requireBody(command);
        return ResponseEntity.status(201).body(templates.save(eventId, draftId, actor.getName(), key, command));
    }

    @PostMapping(value = "/{eventId}/scene-drafts/from-template", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<CommandResult> createFromTemplate(@PathVariable String eventId, Principal actor,
                                                    @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                                    @RequestBody String body) throws JsonProcessingException {
        CreateFromTemplate command = input.readValue(body, CreateFromTemplate.class);
        requireBody(command);
        return ResponseEntity.status(201).body(service.createFromTemplate(eventId, actor.getName(), key, command));
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/commands", consumes = MediaType.APPLICATION_JSON_VALUE)
    CommandResult command(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                          @RequestHeader(value = "Idempotency-Key", required = false) String key,
                          @RequestBody String body) throws JsonProcessingException {
        JsonNode command = input.readTree(body);
        if (command == null || !command.isObject() || !command.path("type").isTextual()) {
            throw new VenueDraftFailure(422, "INVALID_JSON", "请求字段、类型或结构不受支持", null);
        }
        // Select a concrete DTO explicitly, without accepting polymorphic types supplied by the client.
        switch (command.path("type").textValue()) {
            case "CreateSpaceFeature":
            case "UpdateSpaceFeature":
                return service.apply(eventId, draftId, actor.getName(), key, input.treeToValue(command, EditFeature.class));
            case "DeleteSpaceFeature":
                return service.apply(eventId, draftId, actor.getName(), key, input.treeToValue(command, DeleteFeature.class));
            case "ConfigureRoom":
                return service.apply(eventId, draftId, actor.getName(), key, input.treeToValue(command, ConfigureRoom.class));
            case "PlaceObject":
                return service.apply(eventId, draftId, actor.getName(), key, input.treeToValue(command, PlaceObject.class));
            case "PlaceTableTemplate":
                return service.apply(eventId, draftId, actor.getName(), key, input.treeToValue(command, PlaceTableTemplate.class));
            case "UpgradeTemplate":
            case "ResetTemplate":
                return service.apply(eventId, draftId, actor.getName(), key, input.treeToValue(command, ReconcileTemplate.class));
            case "TransformObject":
                return service.apply(eventId, draftId, actor.getName(), key,
                        input.treeToValue(command, TransformObject.class));
            case "ConfigureTable":
                return service.apply(eventId, draftId, actor.getName(), key,
                        input.treeToValue(command, ConfigureTable.class));
            case "DeleteObject":
                return service.apply(eventId, draftId, actor.getName(), key,
                        input.treeToValue(command, DeleteObject.class));
            case "BatchObjects":
                return service.apply(eventId, draftId, actor.getName(), key,
                        readBatch(command));
            case "GenerateMeetingLayout":
                return service.apply(eventId, draftId, actor.getName(), key,
                        input.treeToValue(command, GenerateMeetingLayout.class));
            case "UndoDraft":
            case "RedoDraft":
                return service.apply(eventId, draftId, actor.getName(), key,
                        input.treeToValue(command, HistoryAction.class));
            case "RestoreDraftHistory":
                return service.apply(eventId, draftId, actor.getName(), key,
                        input.treeToValue(command, VenueHistoryContracts.Restore.class));
            default:
                throw new VenueDraftFailure(422, "INVALID_COMMAND", "不支持此命令", null);
        }
    }

    /**
     * 历史列表只读且必须携带当前确认修订；不接受客户端提供的几何或权限事实。
     * 分页标记按字符串传输，避免浏览器将数据库长整型位置舍入。
     */
    @GetMapping("/{eventId}/scene-drafts/{draftId}/history")
    VenueHistoryContracts.Page history(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
            @RequestParam String revision, @RequestParam(defaultValue = "UNDO") String direction,
            @RequestParam(required = false) String boundary, @RequestParam(defaultValue = "20") String limit) {
        try {
            return service.historyPage(eventId, draftId, actor.getName(), Long.parseLong(revision),
                    VenueHistoryContracts.Direction.valueOf(direction), boundary == null ? null : Long.valueOf(boundary),
                    Integer.parseInt(limit));
        } catch (IllegalArgumentException invalid) {
            throw new VenueDraftFailure(422, "INVALID_HISTORY_PAGE", "历史分页参数无效", null);
        }
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/meeting-options", consumes = MediaType.APPLICATION_JSON_VALUE)
    MeetingOptions previewMeeting(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                                  @RequestBody String body) throws JsonProcessingException {
        GenerateMeetingLayout command = input.readValue(body, GenerateMeetingLayout.class);
        requireBody(command);
        return service.previewMeeting(eventId, draftId, actor.getName(), command);
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/batch-preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    BatchPreview previewBatch(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                              @RequestBody String body) throws JsonProcessingException {
        BatchObjects command = readBatch(input.readTree(body));
        requireBody(command);
        return service.previewBatch(eventId, draftId, actor.getName(), command);
    }

    /**
     * 旧批量请求没有sourceRevision、prefix与start；仅为新增可选字段补NULL。
     * 继续使用严格解析器校验其他必填字段、未知字段与数值类型，不能整体放宽DTO解析。
     * DTO序列化时省略NULL，保证旧命令的幂等请求摘要保持不变。
     */
    private BatchObjects readBatch(JsonNode command) throws JsonProcessingException {
        if (command != null && command.isObject()) {
            JsonNode batchNode = command.get("batch");
            boolean missingSource = !command.has("sourceRevision");
            boolean missingPrefix = batchNode != null && batchNode.isObject() && !batchNode.has("prefix");
            boolean missingStart = batchNode != null && batchNode.isObject() && !batchNode.has("start");
            boolean missingOrder = batchNode != null && batchNode.isObject() && !batchNode.has("numberingOrder");
            if (missingSource || missingPrefix || missingStart || missingOrder) {
                /*
                 * 深拷贝只用于解析兼容，不修改调用方持有的请求树。
                 */
                com.fasterxml.jackson.databind.node.ObjectNode compatible = command.deepCopy();
                if (missingSource) compatible.putNull("sourceRevision");
                if (missingPrefix || missingStart || missingOrder) {
                    com.fasterxml.jackson.databind.node.ObjectNode compatibleBatch =
                            (com.fasterxml.jackson.databind.node.ObjectNode) compatible.get("batch");
                    if (missingPrefix) compatibleBatch.putNull("prefix");
                    if (missingStart) compatibleBatch.putNull("start");
                    if (missingOrder) compatibleBatch.putNull("numberingOrder");
                }
                return input.treeToValue(compatible, BatchObjects.class);
            }
        }
        return input.treeToValue(command, BatchObjects.class);
    }

    @PostMapping(value = "/{eventId}/scene-drafts/{draftId}/table-preview", consumes = MediaType.APPLICATION_JSON_VALUE)
    TablePreview previewTable(@PathVariable String eventId, @PathVariable String draftId, Principal actor,
                              @RequestBody String body) throws JsonProcessingException {
        ConfigureTable command = input.readValue(body, ConfigureTable.class);
        requireBody(command);
        return service.previewTable(eventId, draftId, actor.getName(), command);
    }

    @GetMapping("/{eventId}/scene-drafts/{draftId}/commands/{commandId}")
    CommandResult result(@PathVariable String eventId, @PathVariable String draftId,
                         @PathVariable String commandId, Principal actor) {
        return service.result(eventId, draftId, actor.getName(), commandId);
    }

    @ExceptionHandler(VenueDraftFailure.class)
    ResponseEntity<ApiError> rejected(VenueDraftFailure error) {
        return ResponseEntity.status(error.status()).body(
                error(error.code(), error.getMessage(), error.currentRevision(), false));
    }

    @ExceptionHandler(JsonProcessingException.class)
    ResponseEntity<ApiError> invalidJson() {
        return ResponseEntity.unprocessableEntity()
                .body(error("INVALID_JSON", "请求字段、类型或结构不受支持", null, false));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<ApiError> unavailable() {
        return ResponseEntity.status(503)
                .body(error("DATABASE_UNAVAILABLE", "保存结果待确认，请先查回命令", null, true));
    }

    private static void requireBody(Object body) {
        if (body == null) {
            throw new VenueDraftFailure(422, "INVALID_JSON", "请求体不能为空", null);
        }
    }

    private static ApiError error(String code, String message, Long revision, boolean retryable) {
        return new ApiError(code, message, revision, retryable, UUID.randomUUID().toString());
    }

    record ApiError(String code, String message, Long currentRevision, boolean retryable, String traceId) { }
}
