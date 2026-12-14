package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

import static com.seating.venue.seating.SeatingContracts.Person;
import static com.seating.venue.seating.SeatingFailure.invalid;
import static com.seating.venue.seating.SeatingRuleContracts.RuleSetV1;

/**
 * 规则 DSL 的版本、结构和引用校验。空间身份取自方案冻结场景，人员身份取自活动人员名册。
 */
final class SeatingRuleDefinition {
    private static final Set<String> TYPES = Set.of("FIXED_SEAT", "RESTRICT_DOMAIN", "VIP_FRONT_TABLES",
            "CLUSTER_BY_DEPARTMENT", "AVOID_PAIRS", "RESERVED_SEAT_POLICY");

    private final Set<String> customColumns;
    final Map<String, Person> people = new LinkedHashMap<>();
    final Map<String, Entity> entities = new LinkedHashMap<>();
    final Map<String, SeatLocation> seats = new LinkedHashMap<>();
    final Map<String, SpaceFeature> zones = new LinkedHashMap<>();

    /**
     * 以稳定身份建立索引。保留场景和人员顺序，使干跑定位的输出顺序稳定。
     */
    SeatingRuleDefinition(VenueSceneDocument document, List<Person> roster) {
        customColumns = roster.isEmpty() ? Set.of() : roster.get(0).customFields().keySet();
        roster.forEach(person -> people.put(person.personId(), person));
        for (Entity entity : document.entities()) {
            entities.put(entity.entityId(), entity);
            entity.anchors().forEach(anchor -> seats.put(anchor.seatId(), new SeatLocation(entity, anchor)));
        }
        document.features().stream().filter(feature -> feature.kind() == FeatureKind.ZONE)
                .forEach(zone -> zones.put(zone.featureId(), zone));
    }

    /**
     * 保存和干跑使用相同的输入校验；禁用的规则也须保有合法引用。
     */
    void validate(RuleSetV1 ruleSet) {
        if (ruleSet == null || ruleSet.schemaVersion() != 1 || ruleSet.rules() == null) {
            throw invalid("INVALID_RULE_SET", "规则集须为 schemaVersion 1，且包含规则数组");
        }
        for (JsonNode rule : ruleSet.rules()) {
            if (rule == null || !rule.isObject()) {
                throw invalid("INVALID_RULE", "规则须为 JSON 对象");
            }
            String type = rule.path("type").asText();
            if (!rule.path("type").isTextual() || !TYPES.contains(type)) {
                throw invalid("INVALID_RULE_TYPE", "规则类型不受支持");
            }
            if (rule.has("enabled") && !rule.path("enabled").isBoolean()) {
                throw invalid("INVALID_RULE", "enabled 须为布尔值");
            }
            if (rule.has("strength") && !Set.of("HARD", "SOFT").contains(rule.path("strength").asText())) {
                throw invalid("INVALID_RULE", "strength 须为 HARD 或 SOFT");
            }
            JsonNode params = rule.path("params");
            if (!params.isObject()) {
                throw invalid("INVALID_RULE", "规则 params 须为 JSON 对象");
            }
            validateParams(type, params);
            if (rule.has("selector") || "RESTRICT_DOMAIN".equals(type) || "RESERVED_SEAT_POLICY".equals(type)) {
                validateSelector(rule.path("selector"));
            }
            validateReferences(rule);
        }
    }

    /**
     * 检查各规则的必要参数，使错误输入在进入诊断前被拒绝。
     */
    private static void validateParams(String type, JsonNode params) {
        switch (type) {
            case "FIXED_SEAT" -> {
                requiredText(params, "personId");
                requiredText(params, "seatId");
            }
            case "RESTRICT_DOMAIN" -> {
                requiredArray(params, "allowedZoneIds");
                requiredArray(params, "allowedEntityIds");
            }
            case "VIP_FRONT_TABLES" -> {
                JsonNode count = params.path("frontTableCount");
                if (!count.isIntegralNumber() || !count.canConvertToInt() || count.intValue() < 0) {
                    throw invalid("INVALID_RULE", "frontTableCount 须为非负整数");
                }
            }
            case "CLUSTER_BY_DEPARTMENT" -> {
                if (params.has("department")) {
                    requiredText(params, "department");
                }
                if (params.has("strictSameTable") && !params.path("strictSameTable").isBoolean()) {
                    throw invalid("INVALID_RULE", "strictSameTable 须为布尔值");
                }
            }
            case "AVOID_PAIRS" -> {
                requiredText(params, "deptA");
                requiredText(params, "deptB");
            }
            case "RESERVED_SEAT_POLICY" -> {
                requiredArray(params, "tableEntityIds");
                if (!params.path("requireVip").isBoolean()) {
                    throw invalid("INVALID_RULE", "requireVip 须为布尔值");
                }
            }
            default -> throw invalid("INVALID_RULE_TYPE", "规则类型不受支持");
        }
    }

    /**
     * 检查选择器分支及所需参数，人员引用由统一的身份校验处理。
     */
    private void validateSelector(JsonNode selector) {
        switch (requiredText(selector, "kind")) {
            case "ALL", "VIP" -> { }
            case "MATCH" -> {
                if (!Set.of("ALL", "ANY").contains(requiredText(selector, "matchMode"))) {
                    throw invalid("INVALID_RULE", "组合匹配模式无效");
                }
                requiredArray(selector, "conditions");
                for (JsonNode condition : selector.path("conditions")) {
                    String field = requiredText(condition, "field");
                    if (!PersonFields.accepts(field, customColumns)) {
                        throw invalid("INVALID_RULE", "本场名单未登记条件字段：" + field);
                    }
                    if (field.startsWith("custom:") && condition.path("value").asText().isBlank()) {
                        throw invalid("INVALID_RULE", "请填写自定义字段的条件值：" + field);
                    }
                    if (!Set.of("EQUALS", "NOT_EQUALS", "CONTAINS").contains(requiredText(condition, "op"))
                            || !condition.path("value").isTextual()) {
                        throw invalid("INVALID_RULE", "组合条件的字段、操作符或值无效");
                    }
                }
            }
            case "PERSON" -> requiredText(selector, "personId");
            case "DEPARTMENT" -> requiredText(selector, "department");
            default -> throw invalid("INVALID_RULE", "人员选择器类型不受支持");
        }
    }

    /**
     * 遍历规则对象中的身份字段，包括选择器与列表参数。
     */
    private void validateReferences(JsonNode node) {
        if (node.isArray()) {
            node.forEach(this::validateReferences);
        } else if (node.isObject()) {
            node.fields().forEachRemaining(field -> {
                String name = field.getKey();
                JsonNode value = field.getValue();
                switch (name) {
                    case "personId" -> requireReference(value, people, name);
                    case "entityId" -> requireReference(value, entities, name);
                    case "seatId" -> requireReference(value, seats, name);
                    case "zoneId" -> requireReference(value, zones, name);
                    case "personIds" -> validateReferenceList(name, value, people);
                    case "allowedEntityIds", "tableEntityIds", "entityIds" ->
                            validateReferenceList(name, value, entities);
                    case "seatIds" -> validateReferenceList(name, value, seats);
                    case "allowedZoneIds", "zoneIds" -> validateReferenceList(name, value, zones);
                    default -> validateReferences(value);
                }
            });
        }
    }

    /**
     * 要求列表的每一项均是当前活动或当前方案中的有效身份。
     */
    private static void validateReferenceList(String field, JsonNode value, Map<String, ?> index) {
        if (!value.isArray()) {
            throw invalid("INVALID_RULE", field + " 须为数组");
        }
        value.forEach(reference -> requireReference(reference, index, field));
    }

    /**
     * 按稳定身份精确匹配，避免将席号或其他活动中的同类对象当作引用目标。
     */
    private static void requireReference(JsonNode value, Map<String, ?> index, String field) {
        if (!value.isTextual() || !index.containsKey(value.textValue())) {
            throw invalid("INVALID_RULE_REFERENCE", "规则引用了不存在的 " + field + "：" + value.asText());
        }
    }

    /**
     * 检查必填文本字段。
     */
    private static String requiredText(JsonNode parent, String field) {
        JsonNode value = parent.path(field);
        if (!value.isTextual() || value.textValue().isBlank()) {
            throw invalid("INVALID_RULE", field + " 须为非空文本");
        }
        return value.textValue();
    }

    /**
     * 检查必填数组字段，允许用户提交空的候选域。
     */
    private static void requiredArray(JsonNode parent, String field) {
        if (!parent.path(field).isArray()) {
            throw invalid("INVALID_RULE", field + " 须为数组");
        }
    }

    /**
     * 按 DSL 选择器匹配当前名册中的人员。
     */
    static boolean matches(Person person, JsonNode selector) {
        return switch (selector.path("kind").asText()) {
            case "ALL" -> true;
            case "MATCH" -> matchesConditions(person, selector);
            case "VIP" -> isVip(person);
            case "DEPARTMENT" -> selector.path("department").asText().equals(person.department());
            case "PERSON" -> selector.path("personId").asText().equals(person.personId());
            default -> false;
        };
    }

    /**
     * 空条件组不命中；空条件值和缺失人员字段沿用表单预览语义。
     */
    private static boolean matchesConditions(Person person, JsonNode selector) {
        boolean all = "ALL".equals(selector.path("matchMode").asText());
        for (JsonNode condition : selector.path("conditions")) {
            String field = condition.path("field").asText();
            String raw = PersonFields.read(person, field);
            if (raw == null && field.startsWith("custom:")) {
                if (all) {
                    return false;
                }
                continue;
            }
            String value = raw == null ? "" : raw.toLowerCase(Locale.ROOT);
            String target = condition.path("value").asText().strip().toLowerCase(Locale.ROOT);
            boolean match = target.isEmpty() || switch (condition.path("op").asText()) {
                case "EQUALS" -> value.equals(target);
                case "NOT_EQUALS" -> !value.equals(target);
                default -> value.contains(target);
            };
            if (match != all) {
                return match;
            }
        }
        return all && !selector.path("conditions").isEmpty();
    }

    /**
     * 与排座工作台使用相同的 VIP 等级识别口径。
     */
    static boolean isVip(Person person) {
        String level = person.vipLevel() == null ? "" : person.vipLevel().strip().toUpperCase(Locale.ROOT);
        return !level.isEmpty() && !"NONE".equals(level) && !"NORMAL".equals(level) && !"STANDARD".equals(level)
                && !"普通".equals(level) && !"一般".equals(level) && !"无".equals(level);
    }

    /**
     * 提取经过校验的稳定身份列表。
     */
    static List<String> ids(JsonNode array) {
        List<String> ids = new ArrayList<>();
        array.forEach(item -> ids.add(item.textValue()));
        return ids;
    }

    /**
     * 计算规范化请求摘要。对象字段顺序及空白不影响幂等，规则与参数数组仍按顺序比较。
     */
    static String requestHash(Object input) {
        return SeatingJson.hash(canonical(SeatingJson.tree(SeatingJson.write(input))));
    }

    /**
     * 递归排序任意参数对象的属性，保留原始标量和数组顺序。
     */
    private static JsonNode canonical(JsonNode node) {
        if (node.isObject()) {
            Map<String, JsonNode> fields = new TreeMap<>();
            node.fields().forEachRemaining(entry -> fields.put(entry.getKey(), canonical(entry.getValue())));
            return JsonNodeFactory.instance.objectNode().setAll(fields);
        }
        if (node.isArray()) {
            var array = JsonNodeFactory.instance.arrayNode();
            node.forEach(value -> array.add(canonical(value)));
            return array;
        }
        return node;
    }

    /**
     * 场景中席位及其所属实体。
     */
    record SeatLocation(Entity entity, SeatAnchor anchor) { }
}
