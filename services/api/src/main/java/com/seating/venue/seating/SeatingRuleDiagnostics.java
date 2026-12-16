package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static com.seating.venue.seating.SeatingContracts.Assignment;
import static com.seating.venue.seating.SeatingContracts.Person;
import static com.seating.venue.seating.SeatingContracts.SeatState;
import static com.seating.venue.seating.SeatingRuleContracts.*;
import static com.seating.venue.seating.SeatingRuleDefinition.SeatLocation;

/**
 * 在已校验的候选规则和当前方案快照上计算可定位诊断。限定域按单条规则估算可用容量。
 */
final class SeatingRuleDiagnostics {
    private final SeatingRuleDefinition definition;
    private final List<Assignment> assignments;
    private final Map<String, Assignment> bySeat = new HashMap<>();
    private final Map<String, Assignment> byPerson = new HashMap<>();
    private final Map<String, SeatState> states = new HashMap<>();
    private final List<RuleValidationIssue> issues = new ArrayList<>();

    /**
     * 缓存当前指派与席位状态，固定席和容量检查共享同一批读取结果。
     */
    SeatingRuleDiagnostics(SeatingRuleDefinition definition, List<Assignment> assignments, List<SeatState> states) {
        this.definition = definition;
        this.assignments = assignments;
        assignments.forEach(assignment -> {
            bySeat.put(assignment.seatId(), assignment);
            byPerson.put(assignment.personId(), assignment);
        });
        states.forEach(state -> this.states.put(state.seatId(), state));
    }

    /**
     * 按规则顺序报告冲突。禁用规则保留在草稿里，暂不参加诊断。
     */
    ValidationResult inspect(RuleSetV1 ruleSet) {
        Map<String, String> fixedPeople = new HashMap<>();
        Map<String, String> fixedSeats = new HashMap<>();
        for (JsonNode rule : ruleSet.rules()) {
            if (!rule.path("enabled").asBoolean(true)) {
                continue;
            }
            JsonNode params = rule.path("params");
            switch (rule.path("type").asText()) {
                case "FIXED_SEAT" -> fixed(rule, params, fixedPeople, fixedSeats);
                case "RESTRICT_DOMAIN" -> restricted(rule, params);
                case "AVOID_PAIRS" -> avoid(rule, params);
                case "VIP_FRONT_TABLES" -> vipFront(rule, params.path("frontTableCount").intValue());
                case "RESERVED_SEAT_POLICY" -> reserved(rule, params);
                case "CLUSTER_BY_DEPARTMENT" -> cluster(rule, params);
                default -> throw new IllegalStateException("发现未校验的规则类型");
            }
        }
        return new ValidationResult(List.copyOf(issues));
    }

    /**
     * 检查重复绑定、一人多席、一席多人、禁用席、锁定目标及人员原席锁定。
     */
    private void fixed(JsonNode rule, JsonNode params, Map<String, String> fixedPeople,
                       Map<String, String> fixedSeats) {
        String person = params.path("personId").asText();
        String seat = params.path("seatId").asText();
        String entity = entityOf(seat);
        String otherPerson = fixedSeats.putIfAbsent(seat, person);
        String otherSeat = fixedPeople.putIfAbsent(person, seat);
        if (person.equals(otherPerson) && seat.equals(otherSeat)) {
            issue(rule, entity, seat, person, "人员与席位的固定绑定重复", "请仅保留一条固定席规则。");
        }
        if (otherPerson != null && !otherPerson.equals(person)) {
            issue(rule, entity, seat, person, "同一席位被固定给多名人员", "请为其中一名人员选择其他席位。");
        }
        if (otherSeat != null && !otherSeat.equals(seat)) {
            issue(rule, entity, seat, person, "同一人员被固定到多个席位", "请仅保留一个固定席位。");
        }
        if (previouslyMisplaced(person, seat)) {
            issue(rule, entity, seat, person, "固定席的人席关系不符", "请重新核对固定席位。");
        }
        if (disabled(seat)) {
            issue(rule, entity, seat, person, "固定席位已禁用", "请选择可用席位或恢复该席位。");
        }
        Assignment occupant = bySeat.get(seat);
        if (locked(seat) && (occupant == null || !person.equals(occupant.personId()))) {
            issue(rule, entity, seat, person, "固定席位已锁定，无法分配给指定人员", "请改选席位或先解除锁定。");
        }
        Assignment previous = byPerson.get(person);
        if (previous != null && !previous.seatId().equals(seat) && locked(previous.seatId())) {
            issue(rule, entityOf(previous.seatId()), previous.seatId(), person,
                    "指定人员已锁定在其他席位", "请解锁原席位或修改固定席规则。");
        }
    }

    /**
     * 人或席已被分配时，双方必须与固定关系一致。
     */
    private boolean previouslyMisplaced(String person, String seat) {
        Assignment seated = byPerson.get(person);
        Assignment occupant = bySeat.get(seat);
        return seated != null && !seat.equals(seated.seatId())
                || occupant != null && !person.equals(occupant.personId());
    }

    /**
     * 按明确列出的实体或分区覆盖范围合并允许域，报告容量缺口及当前落座越界。
     */
    private void restricted(JsonNode rule, JsonNode params) {
        Set<String> allowed = new LinkedHashSet<>(SeatingRuleDefinition.ids(params.path("allowedEntityIds")));
        List<SpaceFeature> zones = SeatingRuleDefinition.ids(params.path("allowedZoneIds")).stream()
                .map(definition.zones::get).toList();
        for (Entity entity : definition.entities.values()) {
            if (zones.stream().anyMatch(zone -> contains(zone, entity))) {
                allowed.add(entity.entityId());
            }
        }
        Set<String> matched = definition.people.values().stream()
                .filter(person -> SeatingRuleDefinition.matches(person, rule.path("selector")))
                .map(Person::personId).collect(Collectors.toSet());
        long capacity = definition.seats.values().stream()
                .filter(seat -> allowed.contains(seat.entity().entityId()))
                .map(seat -> seat.anchor().seatId())
                .filter(seat -> availableFor(seat, matched))
                .count();
        if (capacity < matched.size()) {
            issue(rule, allowed.stream().findFirst().orElse(null), null, null,
                    "限定域命中 %d 人，只有 %d 个可用席位（缺口 %d）"
                            .formatted(matched.size(), capacity, matched.size() - capacity),
                    "请扩大允许区域或释放可用席位。");
        }
        for (Assignment assignment : assignments) {
            String entity = entityOf(assignment.seatId());
            if (matched.contains(assignment.personId()) && entity != null && !allowed.contains(entity)) {
                issueForAssignment(rule, assignment, "人员当前席位不在允许域内", "请将该人员调入允许域。");
            }
        }
    }

    /**
     * 表示该席位能用于域内人员。锁定的空席和锁给域外人员的席位不计入容量。
     */
    private boolean availableFor(String seat, Set<String> matched) {
        Assignment occupant = bySeat.get(seat);
        return !disabled(seat) && (!locked(seat) || occupant != null && matched.contains(occupant.personId()));
    }

    /**
     * 按实体中心落在分区矩形内的口径解析区域，包括边界。
     */
    private static boolean contains(SpaceFeature zone, Entity entity) {
        return Math.abs(zone.x() - entity.x()) <= zone.width() / 2
                && Math.abs(zone.z() - entity.z()) <= zone.depth() / 2;
    }

    /**
     * 检测同一桌台中实际落座的两个避让部门。部门相同时要求至少两人。
     */
    private void avoid(JsonNode rule, JsonNode params) {
        String first = params.path("deptA").asText();
        String second = params.path("deptB").asText();
        Map<String, Map<String, Integer>> departments = new LinkedHashMap<>();
        for (Assignment assignment : assignments) {
            Person person = definition.people.get(assignment.personId());
            String entity = entityOf(assignment.seatId());
            if (person != null && entity != null) {
                departments.computeIfAbsent(entity, ignored -> new HashMap<>())
                        .merge(person.department(), 1, Integer::sum);
            }
        }
        departments.forEach((entity, counts) -> {
            if (counts.containsKey(first) && counts.getOrDefault(second, 0) >= (first.equals(second) ? 2 : 1)) {
                String entityName = definition.entities.containsKey(entity)
                        ? definition.entities.get(entity).name()
                        : entity;
                issue(rule, entity, null, null, entityName + "：同桌出现避让部门「" + first + "」与「" + second + "」",
                        "请将其中一方人员调至其他桌台。");
            }
        });
    }

    /**
     * 检查 VIP 当前座位。以席位平均场景 Z 坐标排列有席实体，使用稳定身份处理坐标并列，
     * 并按桌台聚合超出前排范围的 VIP 提醒，避免万人场景产生数百条重复诊断卡片。
     */
    private void vipFront(JsonNode rule, int count) {
        Set<String> front = definition.entities.values().stream().filter(entity -> !entity.anchors().isEmpty())
                .sorted(Comparator.comparingDouble(SeatingRuleDiagnostics::tableCenterZ)
                        .thenComparing(Entity::name).thenComparing(Entity::entityId))
                .limit(count).map(Entity::entityId).collect(Collectors.toSet());
        Map<String, List<Assignment>> byEntity = new LinkedHashMap<>();
        for (Assignment assignment : assignments) {
            Person person = definition.people.get(assignment.personId());
            String entityId = entityOf(assignment.seatId());
            if (person != null && entityId != null && SeatingRuleDefinition.isVip(person) && !front.contains(entityId)) {
                byEntity.computeIfAbsent(entityId, ignored -> new ArrayList<>()).add(assignment);
            }
        }
        byEntity.forEach((entityId, list) -> {
            Assignment sample = list.get(0);
            Person samplePerson = definition.people.get(sample.personId());
            Entity entity = definition.entities.get(entityId);
            String entityName = entity != null ? entity.name() : entityId;
            String sampleName = samplePerson != null ? samplePerson.name() : sample.personId();
            String msg = list.size() == 1
                    ? entityName + "：VIP「" + sampleName + "」位于前排桌范围之外"
                    : entityName + "：" + list.size() + " 位 VIP 位于前排桌范围之外（如 " + sampleName + "）";
            issue(rule, entityId, sample.seatId(), sample.personId(), msg, "请调整前排桌数或将 VIP 调入前排。");
        });
    }

    /**
     * 将席位局部坐标投影到场景 Z 轴，使用平均值近似桌台中心并按 1e-4 取整，
     * 与前端排序保持一致，避免同行桌台因浮点末位误差错位。
     */
    private static double tableCenterZ(Entity entity) {
        double avg = entity.anchors().stream().mapToDouble(anchor -> entity.z()
                - Math.sin(entity.rotationY()) * anchor.x() + Math.cos(entity.rotationY()) * anchor.z())
                .average().orElse(entity.z());
        return Math.round(avg * 10000.0) / 10000.0;
    }

    /**
     * 报告当前入座人员不符合保留桌台选择器或 VIP 限制的情况。
     */
    private void reserved(JsonNode rule, JsonNode params) {
        Set<String> tables = new HashSet<>(SeatingRuleDefinition.ids(params.path("tableEntityIds")));
        for (Assignment assignment : assignments) {
            Person person = definition.people.get(assignment.personId());
            if (person != null && tables.contains(entityOf(assignment.seatId()))
                    && (!SeatingRuleDefinition.matches(person, rule.path("selector"))
                        || params.path("requireVip").asBoolean() && !SeatingRuleDefinition.isVip(person))) {
                issueForAssignment(rule, assignment, "当前人员不符合保留桌台资格", "请调至其他桌台或修改保留资格。");
            }
        }
    }

    /**
     * 严格同桌开启时，对已经跨桌落座的部门报告冲突。
     */
    private void cluster(JsonNode rule, JsonNode params) {
        if (!params.path("strictSameTable").asBoolean()) {
            return;
        }
        Map<String, String> firstTable = new HashMap<>();
        for (Assignment assignment : assignments) {
            Person person = definition.people.get(assignment.personId());
            String entity = entityOf(assignment.seatId());
            if (entity == null || person == null || person.department() == null || person.department().isBlank()
                    || (params.has("department") && !params.path("department").asText().equals(person.department()))) {
                continue;
            }
            String first = firstTable.putIfAbsent(person.department(), entity);
            if (first != null && !first.equals(entity)) {
                issueForAssignment(rule, assignment, "同一部门人员已分散至多个桌台", "请将同部门人员集中到同一桌台。");
            }
        }
    }

    /**
     * 返回席位所属的场景实体身份。
     */
    private String entityOf(String seat) {
        SeatLocation location = definition.seats.get(seat);
        return location == null ? null : location.entity().entityId();
    }

    /**
     * 读取方案的运营禁用标记。
     */
    private boolean disabled(String seat) {
        SeatState state = states.get(seat);
        return state != null && state.disabled();
    }

    /**
     * 沿用排座命令对席位锁定与分配锁定的联合判断。
     */
    private boolean locked(String seat) {
        SeatState state = states.get(seat);
        Assignment assignment = bySeat.get(seat);
        return (state != null && state.locked()) || (assignment != null && assignment.locked());
    }

    /**
     * 用当前分配补齐席位、人员与实体定位。
     */
    private void issueForAssignment(JsonNode rule, Assignment assignment, String message, String suggestion) {
        issue(rule, entityOf(assignment.seatId()), assignment.seatId(), assignment.personId(), message, suggestion);
    }

    /**
     * 按规则强度输出警告或错误，并保留可用的定位身份。
     */
    private void issue(JsonNode rule, String entity, String seat, String person, String message, String suggestion) {
        String type = rule.path("type").asText();
        String id = rule.path("id").asText(type);
        String severity = "SOFT".equals(rule.path("strength").asText()) ? "WARN" : "ERROR";
        issues.add(new RuleValidationIssue(id, rule.path("name").asText(id), severity,
                entity, seat, person, message, suggestion));
    }
}
