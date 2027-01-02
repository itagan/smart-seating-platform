package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonPointer;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.seating.venue.model.VenueFeatureRules;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneValidator;
import com.seating.venue.seating.SeatingContracts.Assignment;
import com.seating.venue.seating.SeatingContracts.Person;
import com.seating.venue.seating.SeatingRuleContracts.PlanRuleSetState;
import com.seating.venue.seating.SeatingRuleContracts.RuleSetV1;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** 组合创建以来源活动为幂等范围，提交时重新生成原预览并校验全部映射。 */
@Service
class EventTemplateCreation {
    record Input(String commandId, String eventName, EventTemplateLibrary.Selection selection, String previewId,
                 String sceneId, List<Person> people, List<VenueSceneDocument.SpaceFeature> zones, RuleSetV1 ruleSet) { }

    private final SeatingService seating;
    private final SeatingRepository plans;
    private final SeatingRuleRepository rules;
    private final EventTemplateLibrary library;
    private final EventTemplateRepository repository;

    EventTemplateCreation(SeatingService seating, SeatingRepository plans, SeatingRuleRepository rules,
                          EventTemplateLibrary library, EventTemplateRepository repository) {
        this.seating = seating;
        this.plans = plans;
        this.rules = rules;
        this.library = library;
        this.repository = repository;
    }

    /** 回执在全部写入成功后记录。任何异常均回滚，重试仍需有来源活动编辑权限。 */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode create(String event, String actor, String key, String body) throws JsonProcessingException {
        seating.lockEventForWrite(event, actor);
        Input input = SeatingJson.request(body, Input.class);
        SeatingService.requireKey(key, input.commandId());
        String hash = SeatingRuleDefinition.requestHash(input);
        var replay = repository.creation(event, actor, key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().requestHash())) {
                throw invalid("创建命令已用于其他配置，请重新预览");
            }
            return SeatingJson.tree(replay.get().json());
        }
        validateRoster(input);
        var preview = library.instantiate(event, actor, input.selection(), input.previewId());
        VenueSceneDocument document = withZones(preview.document(), input);
        validateMapping(event, actor, preview.template(), input.ruleSet());
        JsonNode result = persist(actor, key, input, document);
        repository.recordCreation(event, actor, input, hash, result);
        return result;
    }

    /**
     * 内置模板以有编辑权限的活动限定创建范围。预览只生成候选，名单及草稿均不落库。
     */
    @Transactional(readOnly = true)
    public BuiltinEventTemplate.Preview previewBuiltin(String event, String actor, String body)
            throws JsonProcessingException {
        seating.authorize(event, actor, false);
        var settings = SeatingJson.request(body, BuiltinEventTemplate.Settings.class);
        return BuiltinEventTemplate.generate(event, actor, settings, UUID.randomUUID().toString());
    }

    /**
     * 与个人模板共用活动写锁、人员校验和建场事务。独立回执避免向个人模板库写入虚构的来源，
     * 请求摘要覆盖布局参数及完整候选，重放时先校验权限和原请求。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode createBuiltin(String event, String actor, String key, String body) throws JsonProcessingException {
        seating.lockEventForWrite(event, actor);
        var command = SeatingJson.request(body, BuiltinEventTemplate.Command.class);
        Input input = command.candidate();
        if (input == null) {
            throw invalid("请重新预览内置模板");
        }
        SeatingService.requireKey(key, input.commandId());
        String hash = SeatingRuleDefinition.requestHash(command);
        var replay = repository.builtinReceipt(event, actor, key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().requestHash())) {
                throw invalid("创建命令已用于其他配置，请重新预览");
            }
            return SeatingJson.tree(replay.get().json());
        }
        var result = persistBuiltin(event, actor, key, command);
        repository.recordBuiltin(event, actor, key, hash, command.settings(), result);
        return result;
    }

    /** 空白快速开建请求：无需来源活动与人员名单即可建立空白会场。 */
    record BlankEventRequest(String commandId, String eventName, String roomName,
                             Double width, Double depth, Double height) { }

    /**
     * 快速创建空白活动（0 桌椅、0 人员、空白初始方案与空规则集）。
     * 仅允许拥有任意可编辑活动成员身份的编辑者或具备首场资格的新账号调用，
     * 只读账号或无权限账号直接拒绝。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode createBlank(String actor, String key, String body) throws JsonProcessingException {
        if (actor == null || actor.isBlank()) {
            throw new SeatingFailure(401, "UNAUTHENTICATED", "请提供有效服务端凭据", null);
        }
        if (!repository.hasEditableMembership(actor) && !canStart(actor)) {
            throw new SeatingFailure(403, "FORBIDDEN", "当前账户无权创建空白活动", null);
        }
        BlankEventRequest input = SeatingJson.request(body, BlankEventRequest.class);
        SeatingService.requireKey(key, input.commandId());
        if (!text(input.eventName(), 120)) {
            throw invalid("活动名称须包含 1 到 120 个字符");
        }
        String eventName = input.eventName().strip();
        String roomName = input.roomName() == null || input.roomName().isBlank()
                ? (eventName.length() > 110 ? eventName.substring(0, 110) : eventName) + " · 主会场"
                : input.roomName().strip();
        if (roomName.length() > 120) {
            throw invalid("会场名称不能超过 120 个字符");
        }
        double width = input.width() == null ? 30.0 : input.width();
        double depth = input.depth() == null ? 20.0 : input.depth();
        double height = input.height() == null ? 6.0 : input.height();
        if (!Double.isFinite(width) || width < 6.0 || width > 400.0
                || !Double.isFinite(depth) || depth < 6.0 || depth > 400.0
                || !Double.isFinite(height) || height < 2.5 || height > 60.0) {
            throw invalid("会场尺寸须在 宽/深 6–400 米、层高 2.5–60 米范围内");
        }
        String target = UUID.randomUUID().toString();
        String draft = "draft-" + UUID.randomUUID().toString().substring(0, 12);
        String plan = "plan-" + UUID.randomUUID().toString().substring(0, 12);
        VenueSceneDocument.Room room = new VenueSceneDocument.Room(
                "room-" + UUID.randomUUID().toString().substring(0, 8),
                roomName, width, depth, height,
                new VenueSceneDocument.Source(VenueSceneDocument.SourceKind.USER_UNVERIFIED, "空白会场初始尺寸"));
        VenueSceneDocument document = VenueSceneDocument.empty(draft, room);
        VenueSceneValidator.validate(document);
        String json = new VenueSceneCodec().write(document);
        Instant now = Instant.now();
        repository.createBlankEvent(target, actor, eventName, draft, json);
        plans.createPlan(target, new SeatingContracts.CreatePlan(plan, key, draft, "初始排座"),
                new SeatingRepository.Draft(1, json), now);
        rules.save(new PlanRuleSetState(target, plan, 1, new RuleSetV1(1, List.of()), actor, now.toString()));
        return SeatingJson.tree(SeatingJson.write(Map.of(
                "eventId", target, "draftId", draft, "planId", plan, "name", eventName)));
    }

    /** 资格状态仅供引导，预览与创建都重新鉴权。 */
    @Transactional(readOnly = true)
    public boolean canStart(String actor) {
        return repository.firstGrant(actor, false).filter(grant -> grant.eventId() == null).isPresent()
                && !repository.hasMembership(actor);
    }

    @Transactional(readOnly = true)
    public BuiltinEventTemplate.Preview previewFirst(String actor, String body) throws JsonProcessingException {
        if (!canStart(actor)) {
            throw noGrant();
        }
        var settings = SeatingJson.request(body, BuiltinEventTemplate.Settings.class);
        return BuiltinEventTemplate.generate("", actor, settings, UUID.randomUUID().toString());
    }

    /**
     * 首场以授权行代替来源活动写锁。同一账号多窗口竞争，只有一个命令能消费资格。
     * 重放先复核新活动编辑权限，避免撤权后仍从回执读到活动信息。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode createFirst(String actor, String key, String body) throws JsonProcessingException {
        var grant = repository.firstGrant(actor, true).orElseThrow(EventTemplateCreation::noGrant);
        var command = SeatingJson.request(body, BuiltinEventTemplate.Command.class);
        if (command.candidate() == null) {
            throw invalid("请重新预览首场布局");
        }
        SeatingService.requireKey(key, command.candidate().commandId());
        String hash = SeatingRuleDefinition.requestHash(command);
        if (grant.eventId() != null) {
            seating.authorize(grant.eventId(), actor, true);
            if (!grant.commandId().equals(key)) {
                throw new SeatingFailure(409, "FIRST_EVENT_EXISTS", "首场已经创建，请重新登录查看活动", null);
            }
            if (!hash.equals(grant.hash())) {
                throw invalid("创建命令已用于其他配置，请重新预览");
            }
            return SeatingJson.tree(grant.receipt());
        }
        if (repository.hasMembership(actor)) {
            throw noGrant();
        }
        // 空串只用于首场候选的身份摘要，活动路径参数不可能为空，不会与活动内预览混用。
        var result = persistBuiltin("", actor, key, command);
        repository.issueFirst(actor, key, hash, command.settings(), result);
        return result;
    }

    private static SeatingFailure noGrant() {
        return new SeatingFailure(403, "FIRST_EVENT_DENIED", "当前账号没有可用的首场创建权限，请重新检查", null);
    }

    private JsonNode persistBuiltin(String event, String actor, String key, BuiltinEventTemplate.Command command)
            throws JsonProcessingException {
        Input input = command.candidate();
        validateRoster(input);
        var preview = BuiltinEventTemplate.generate(event, actor, command.settings(), input.previewId());
        if (!preview.template().equals(input.selection()) || !preview.rules().equals(input.ruleSet())) {
            throw invalid("场景或规则与内置模板不一致，请重新预览");
        }
        return persist(actor, key, input, withZones(preview.document(), input));
    }

    /** 持久化仅接收服务端恢复并验证的场馆，创建空座次方案，外层事务最后追加来源回执。 */
    private JsonNode persist(String actor, String key, Input input, VenueSceneDocument document)
            throws JsonProcessingException {
        validateRules(input, document);

        String target = UUID.randomUUID().toString();
        String plan = UUID.randomUUID().toString();
        String draft = document.sceneId();
        String json = new VenueSceneCodec().write(document);
        Instant now = Instant.now();
        repository.createEvent(target, actor, input, draft, json);
        plans.createPlan(target, new SeatingContracts.CreatePlan(plan, key, draft, "初始排座"),
                new SeatingRepository.Draft(1, json), now);
        rules.save(new PlanRuleSetState(target, plan, 1, input.ruleSet(), actor, now.toString()));
        return SeatingJson.tree(SeatingJson.write(Map.of("eventId", target, "draftId", draft,
                "planId", plan, "name", input.eventName().strip())));
    }

    /** 名单数据库按外部编号和人员身份分别唯一，提前给出有行号的业务错误。 */
    private static void validateRoster(Input input) {
        if (input.selection() == null || !text(input.previewId(), 64) || !text(input.eventName(), 120)
                || input.people() == null || input.people().isEmpty() || input.zones() == null
                || input.ruleSet() == null || input.ruleSet().rules() == null) {
            throw invalid("请核对活动名称、名单和模板版本");
        }
        Set<String> ids = new HashSet<>();
        Set<String> numbers = new HashSet<>();
        Set<String> columns = null;
        int row = 0;
        for (Person person : input.people()) {
            row++;
            if (person == null || !text(person.personId(), 64) || !text(person.externalId(), 64)
                    || !text(person.name(), 120) || !fits(person.department(), 120) || !fits(person.title(), 120)
                    || !fits(person.vipLevel(), 32) || !fits(person.status(), 32)
                    || !ids.add(person.personId().strip()) || !numbers.add(person.externalId().strip())) {
                throw invalid("请核对名单第 " + row + " 行的编号、姓名、字段长度和重复项");
            }
            if (columns == null) {
                columns = person.customFields().keySet();
            }
            PersonFields.validateRow(person.customFields(), columns, row);
        }
    }

    private static boolean text(String value, int limit) {
        return fits(value, limit) && !value.isBlank();
    }

    private static boolean fits(String value, int limit) {
        return value != null && value.length() <= limit;
    }

    /** 接收候选新增的分区，拒绝越界、重复名称和伪造测绘来源。 */
    private static VenueSceneDocument withZones(VenueSceneDocument scene, Input input) {
        if (!scene.sceneId().equals(input.sceneId())) {
            throw invalid("场馆候选已变化，请重新预览");
        }
        var features = new ArrayList<>(scene.features());
        Set<String> names = new HashSet<>();
        features.forEach(feature -> names.add(feature.name()));
        for (var zone : input.zones()) {
            if (zone == null || zone.kind() != VenueSceneDocument.FeatureKind.ZONE || zone.source() == null
                    || zone.source().kind() != VenueSceneDocument.SourceKind.USER_UNVERIFIED
                    || !text(zone.name(), 80) || !names.add(zone.name().strip())) {
                throw invalid("请核对候选分区的名称与来源");
            }
            features.add(zone);
        }
        var document = new VenueSceneDocument(scene.schemaVersion(), scene.sceneId(), scene.coordinateSystem(),
                scene.origin(), scene.room(), scene.entities(), features);
        try {
            VenueSceneValidator.validate(document);
            VenueFeatureRules.validateLayout(document);
        } catch (IllegalArgumentException ex) {
            throw invalid(ex.getMessage());
        }
        return document;
    }

    /** 只替换保存时列出的引用。条件可以换字段和值，比较运算符、规则顺序和强度必须与来源一致。 */
    private void validateMapping(String event, String actor, EventTemplateLibrary.Version version, RuleSetV1 mapped) {
        JsonNode source = repository.originalRules(event, actor, version);
        if (source.size() != mapped.rules().size()) {
            throw invalid("规则数量与来源不一致");
        }
        for (int i = 0; i < source.size(); i++) {
            JsonNode expected = source.get(i);
            JsonNode actual = mapped.rules().get(i);
            if (actual == null) {
                throw invalid("规则不能为空");
            }
            for (JsonNode slot : version.bindings()) {
                if (!slot.path("ruleId").asText().equals(expected.path("id").asText())) {
                    continue;
                }
                String path = slot.path("path").asText();
                if ("CONDITION".equals(slot.path("kind").asText())) {
                    replace(expected, actual, path + "/field");
                    replace(expected, actual, path + "/value");
                } else {
                    replace(expected, actual, path);
                }
            }
            if (!expected.equals(actual)) {
                throw invalid("规则与来源版本不一致，请重新预览");
            }
        }
    }

    private static void replace(JsonNode expected, JsonNode actual, String path) {
        JsonPointer pointer = JsonPointer.compile(path);
        JsonNode value = actual.at(pointer);
        if (!value.isTextual() || value.asText().isBlank()) {
            throw invalid("请补齐规则映射 " + path);
        }
        JsonNode parent = expected.at(pointer.head());
        if (parent instanceof ArrayNode array) {
            array.set(pointer.last().getMatchingIndex(), value);
        } else if (parent instanceof ObjectNode object) {
            object.set(pointer.last().getMatchingProperty(), value);
        }
    }

    /** 仅为诊断投影硬固定席，正式方案仍从零分配开始。 */
    private static void validateRules(Input input, VenueSceneDocument document) {
        var definition = new SeatingRuleDefinition(document, input.people());
        definition.validate(input.ruleSet());
        if (input.people().size() > definition.seats.size()) {
            throw invalid("本场名单人数超过可用席位");
        }
        List<Assignment> fixed = input.ruleSet().rules().stream()
                .filter(rule -> rule.path("enabled").asBoolean(true) && "FIXED_SEAT".equals(rule.path("type").asText())
                        && !"SOFT".equals(rule.path("strength").asText()))
                .map(rule -> new Assignment(rule.at("/params/seatId").asText(),
                        rule.at("/params/personId").asText(), false)).toList();
        var result = new SeatingRuleDiagnostics(definition, fixed, List.of()).inspect(input.ruleSet());
        for (var issue : result.issues()) {
            if ("ERROR".equals(issue.severity())) {
                throw invalid(issue.ruleName() + "：" + issue.message() + "。" + issue.suggestion());
            }
        }
    }

    private static SeatingFailure invalid(String message) {
        return SeatingFailure.invalid("INVALID_EVENT_CANDIDATE", message);
    }
}
