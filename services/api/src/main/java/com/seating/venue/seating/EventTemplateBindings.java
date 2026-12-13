package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.List;

/**
 * 将已校验的个人规则拆成新活动需要确认的参数。路径相对于固定版本中的单条规则。
 * 组合清单只存规则名称、参数位置和模板局部键，固定人员留给目标名单选择。
 */
final class EventTemplateBindings {
    record Binding(String ruleId, String ruleName, String path, String kind, String sourceKey) { }

    private EventTemplateBindings() { }

    static List<Binding> describe(JsonNode preset, JsonNode keys, boolean sameDraft) {
        return describeRules(preset.at("/ruleSet/rules"), keys, sameDraft);
    }

    /** 创建和升级共享可映射字段清单，避免某一入口放开规则强度或运算符。 */
    static List<Binding> describeRules(Iterable<JsonNode> rules, JsonNode keys, boolean sameDraft) {
        List<Binding> result = new ArrayList<>();
        for (JsonNode rule : rules) {
            JsonNode params = rule.path("params");
            JsonNode entities = sameDraft ? keys.path("entities") : null;
            JsonNode seats = sameDraft ? keys.path("seats") : null;
            switch (rule.path("type").asText()) {
                case "FIXED_SEAT" -> {
                    add(result, rule, "/params/personId", "PERSON", null);
                    add(result, rule, "/params/seatId", "SEAT", seats);
                }
                case "RESTRICT_DOMAIN" -> {
                    addArray(result, rule, "/params/allowedEntityIds", "TABLE", entities);
                    addArray(result, rule, "/params/allowedZoneIds", "ZONE", null);
                }
                case "RESERVED_SEAT_POLICY" -> addArray(result, rule, "/params/tableEntityIds", "TABLE", entities);
                case "CLUSTER_BY_DEPARTMENT" -> {
                    if (params.has("department")) {
                        add(result, rule, "/params/department", "DEPARTMENT", null);
                    }
                }
                case "AVOID_PAIRS" -> {
                    add(result, rule, "/params/deptA", "DEPARTMENT", null);
                    add(result, rule, "/params/deptB", "DEPARTMENT", null);
                }
                default -> { }
            }
            switch (rule.at("/selector/kind").asText()) {
                case "PERSON" -> add(result, rule, "/selector/personId", "PERSON", null);
                case "DEPARTMENT" -> add(result, rule, "/selector/department", "DEPARTMENT", null);
                case "MATCH" -> addArray(result, rule, "/selector/conditions", "CONDITION", null);
                default -> { }
            }
        }
        return List.copyOf(result);
    }

    /**
     * 保留每个数组元素的原位置；未映射元素仍是显式必选参数。
     */
    private static void addArray(List<Binding> result, JsonNode rule, String path, String kind, JsonNode sourceKeys) {
        for (int index = 0; index < rule.at(path).size(); index++) {
            add(result, rule, path + "/" + index, kind, sourceKeys);
        }
    }

    private static void add(List<Binding> result, JsonNode rule, String path, String kind, JsonNode sourceKeys) {
        String sourceKey = sourceKeys == null ? null : sourceKeys.path(rule.at(path).asText()).textValue();
        result.add(new Binding(rule.path("id").asText(), rule.path("name").asText(), path, kind, sourceKey));
    }
}
