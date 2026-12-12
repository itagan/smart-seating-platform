package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import static com.seating.venue.seating.SeatingContracts.Person;
import static com.seating.venue.seating.SeatingRuleContracts.PlanRuleSetState;
import static com.seating.venue.seating.SeatingRuleContracts.RuleSetV1;

/**
 * 活动内名单列的单次变更。每次只修改一列，空来源表示新增，空目标表示删除。
 * 未提供的人员保留原值，显式空串才清空。更新只认本场稳定身份，不按姓名或列表下标匹配。
 */
final class RosterFieldChange {
    record Value(String personId, String value) { }
    record Input(String planId, long baseRevision, String source, String target, List<Value> values) { }
    record Confirm(String commandId, String baseline, Input change) { }
    record Plan(String id, String name, long revision) { }
    record Reference(String planId, String planName, long ruleRevision, String ruleId, String ruleName,
                     boolean enabled, int before, int after) { }
    record Preview(String baseline, int plans, int filledBefore, int filledAfter, int changedValues,
                   List<Reference> references, boolean blocked) { }
    record Result(String commandId, String source, String target, int changedValues, int plans, int migratedPlans) { }

    private final Input input;
    private final List<Person> before;
    private final List<Person> after;
    /**
     * 规则命中需要完整名单，但单人补值只写这一行，避免更新其他人员的修改时间。
     */
    private final List<Person> changedRows = new ArrayList<>();
    private final List<Reference> references = new ArrayList<>();
    private int filledBefore;
    private int filledAfter;
    private int changedValues;

    /**
     * 校验每行的列集及列值，拒绝同名覆盖和失效人员。构造独立副本，预览期间不触碰持久化对象。
     */
    RosterFieldChange(Input input, List<Person> people) {
        if (input == null || input.source() == null || input.target() == null || input.values() == null
                || input.source().isEmpty() && input.target().isEmpty() || people.isEmpty()) {
            throw invalid("请选择字段并确认本场已有名单");
        }
        this.input = input;
        before = people;
        after = new ArrayList<>(people.size());
        var columns = people.get(0).customFields().keySet();
        if (!input.source().isEmpty() && !columns.contains(input.source())) {
            throw invalid("原字段不存在，请刷新名单");
        }
        if (renamed() && columns.contains(input.target())) {
            throw invalid("目标字段已存在，请换一个名称");
        }
        if (deleting() && !input.values().isEmpty()) {
            throw invalid("删除字段不能同时填写新值");
        }
        Map<String, String> values = new HashMap<>();
        for (Value value : input.values()) {
            if (value == null || value.personId() == null || value.value() == null
                    || values.putIfAbsent(value.personId(), value.value()) != null) {
                throw invalid("人员身份或字段值无效，不能重复填写同一人");
            }
        }
        for (Person person : people) {
            if (!person.customFields().keySet().equals(columns)) {
                throw invalid("名单列不一致，请核对原数据");
            }
            Person updated = update(person, values);
            after.add(updated);
            if (!updated.customFields().equals(person.customFields())) {
                changedRows.add(updated);
            }
        }
        if (!values.isEmpty()) {
            throw invalid("包含本场名单之外的人员");
        }
        if (!renamed() && changedValues == 0) {
            throw invalid("字段名和人员值均未变化");
        }
    }

    private Person update(Person person, Map<String, String> values) {
        Map<String, String> fields = new TreeMap<>(person.customFields());
        String old = input.source().isEmpty() ? "" : fields.remove(input.source());
        String value = values.remove(person.personId());
        String next = deleting() ? "" : value == null ? old : value;
        if (!deleting()) {
            fields.put(input.target(), next);
        }
        PersonFields.validateRow(fields, after.isEmpty() ? fields.keySet() : after.get(0).customFields().keySet(),
                after.size() + 1);
        if (!old.isEmpty()) {
            filledBefore++;
        }
        if (!next.isEmpty()) {
            filledAfter++;
        }
        if (!old.equals(next)) {
            changedValues++;
        }
        return new Person(person.personId(), person.externalId(), person.name(), person.department(),
                person.title(), person.vipLevel(), person.status(), fields);
    }

    /**
     * 只迁移 MATCH 条件的精确字段键，不替换名称、比较值或其他同名业务文本。
     * 停用规则也要迁移。每条规则统计整个条件组的命中，不将多次引用重复计数。
     */
    RuleSetV1 migrate(Plan plan, PlanRuleSetState saved) {
        List<JsonNode> updated = new ArrayList<>();
        boolean touched = false;
        for (JsonNode rule : saved.ruleSet().rules()) {
            JsonNode copy = rule.deepCopy();
            updated.add(copy);
            JsonNode selector = copy.path("selector");
            if (!"MATCH".equals(selector.path("kind").asText())) {
                continue;
            }
            boolean referenced = false;
            for (JsonNode condition : selector.path("conditions")) {
                if (("custom:" + input.source()).equals(condition.path("field").asText())) {
                    referenced = true;
                    if (!deleting()) {
                        ((ObjectNode) condition).put("field", "custom:" + input.target());
                    }
                }
            }
            if (referenced) {
                touched = true;
                references.add(new Reference(plan.id(), plan.name(), saved.ruleRevision(), rule.path("id").asText(),
                        rule.path("name").asText(), rule.path("enabled").asBoolean(true),
                        matches(before, rule.path("selector")), deleting() ? 0 : matches(after, selector)));
            }
        }
        return touched && renamed() && !deleting() ? new RuleSetV1(saved.ruleSet().schemaVersion(), updated) : null;
    }

    private static int matches(List<Person> people, JsonNode selector) {
        return (int) people.stream().filter(person -> SeatingRuleDefinition.matches(person, selector)).count();
    }

    private boolean deleting() {
        return input.target().isEmpty();
    }

    private boolean renamed() {
        return !input.source().equals(input.target());
    }

    List<Person> people() {
        return after;
    }

    List<Person> changedRows() {
        return changedRows;
    }

    Preview preview(String baseline, int plans) {
        return new Preview(baseline, plans, filledBefore, filledAfter, changedValues,
                List.copyOf(references), deleting() && !references.isEmpty());
    }

    private static SeatingFailure invalid(String message) {
        return SeatingFailure.invalid("INVALID_FIELD_CHANGE", message);
    }
}
