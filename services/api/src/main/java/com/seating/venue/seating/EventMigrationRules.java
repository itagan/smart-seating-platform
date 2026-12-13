package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonPointer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 从两份可信快照恢复实际执行顺序。只允许替换已登记的映射，不能借升级改写硬规则。 */
final class EventMigrationRules {
    private EventMigrationRules() { }

    /**
     * 与工作台相同，勾选表示跟随新版（包括删除），未勾选表示保留本场（包括不新增）。
     * 不同预设使用独立行键，禁止将恰好相同的 ID 当作同一规则。
     */
    static void verify(EventTemplateImpact.Report report, EventMigrationService.Selection selection) {
        boolean same = report.fixed().template().presetName().equals(report.next().template().presetName());
        var local = indexed(report.currentRules().rules(), same ? "" : "local:");
        var incoming = indexed(report.next().rules(), same ? "" : "new:");
        var rows = new java.util.LinkedHashSet<>(local.keySet());
        rows.addAll(incoming.keySet());
        List<String> follow = selection.followRules();
        if (follow == null || !rows.containsAll(follow) || new HashSet<>(follow).size() != follow.size()) {
            throw invalid();
        }
        Set<String> selected = new HashSet<>(follow);
        List<JsonNode> expected = new ArrayList<>();
        if (selected.size() == rows.size()) {
            expected.addAll(incoming.values());
        } else {
            for (String row : rows) {
                JsonNode value = (selected.contains(row) ? incoming : local).get(row);
                if (value != null) {
                    expected.add(value);
                }
            }
        }
        indexed(expected, "");
        var actual = selection.candidate().ruleSet().rules();
        if (actual == null || actual.size() != expected.size()) {
            throw invalid();
        }
        for (int i = 0; i < expected.size(); i++) {
            JsonNode original = expected.get(i);
            JsonNode mapped = actual.get(i);
            if (mapped == null) {
                throw invalid();
            }
            boolean fromSource = selected.contains((same ? "" : "new:") + original.path("id").asText());
            JsonNode copy = original.deepCopy();
            for (var binding : EventTemplateBindings.describeRules(List.of(original), null, false)) {
                if ("CONDITION".equals(binding.kind())) {
                    replace(copy, mapped, binding.path() + "/field", fromSource);
                    replace(copy, mapped, binding.path() + "/value", fromSource);
                } else {
                    replace(copy, mapped, binding.path(), fromSource);
                }
            }
            if (!copy.equals(mapped)) {
                throw invalid();
            }
        }
    }

    private static Map<String, JsonNode> indexed(Iterable<JsonNode> rules, String prefix) {
        Map<String, JsonNode> result = new LinkedHashMap<>();
        for (JsonNode rule : rules) {
            String id = rule.path("id").asText("");
            if (id.isBlank() || result.put(prefix + id, rule) != null) {
                throw invalid();
            }
        }
        return result;
    }

    /** 本场旧条件已有的空值可以原样保留。新版映射和主动更换的字段必须完整。 */
    private static void replace(JsonNode copy, JsonNode mapped, String path, boolean fromSource) {
        JsonPointer pointer = JsonPointer.compile(path);
        JsonNode value = mapped.at(pointer);
        if (!fromSource && copy.at(pointer).equals(value)) {
            return;
        }
        if (!value.isTextual() || value.asText().isBlank()) {
            throw invalid();
        }
        JsonNode parent = copy.at(pointer.head());
        if (parent instanceof ArrayNode array) {
            array.set(pointer.last().getMatchingIndex(), value);
        } else if (parent instanceof ObjectNode object) {
            object.set(pointer.last().getMatchingProperty(), value);
        }
    }

    private static SeatingFailure invalid() {
        return SeatingFailure.invalid("INVALID_MIGRATION_RULES", "规则与所选版本不符，请返回核对规则来源及映射。");
    }
}
