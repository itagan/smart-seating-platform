package com.seating.venue.seating;

import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueTemplateBinding;
import com.seating.venue.model.VenueTemplateBinding.Field;
import com.seating.venue.model.VenueTemplateReconciler;
import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;
import com.seating.venue.seating.SeatingContracts.Assignment;
import com.seating.venue.seating.SeatingContracts.PlanState;
import com.seating.venue.seating.SeatingContracts.SeatState;
import com.seating.venue.seating.SeatingRuleContracts.RuleSetV1;
import com.seating.venue.seating.SeatingRuleContracts.RuleValidationIssue;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 组合升级的只读候选。客户端只选择版本、物品和映射，不能自报布局、人员名单、锁定或诊断。
 * 第一次只对照会场，第二次按相同选择重建会场，加入人席映射及整套规则重新检查。
 */
final class EventMigration {
    record Move(String personId, String seatId) { }
    record Input(int version, long planRevision, long ruleRevision, boolean followRoom,
                 List<String> removeIds, List<String> adoptKeys, List<Move> moves, RuleSetV1 ruleSet) { }
    record Preview(VenueSceneDocument document, List<Assignment> assignments, List<String> displaced,
                   int capacity, List<RuleValidationIssue> issues,
                   @com.fasterxml.jackson.annotation.JsonIgnore SourceKeys keys) { }

    private final EventTemplateImpact.Report report;
    private final PlanState plan;
    private final Input input;

    EventMigration(EventTemplateImpact.Report report, Input input) {
        if (!report.available() || report.next() == null) {
            throw invalid("来源不可用，请返回核对组合版本");
        }
        this.report = report;
        this.input = input;
        plan = report.plan();
        if (plan.planRevision() != input.planRevision() || report.ruleRevision() != input.ruleRevision()) {
            throw new SeatingFailure(409, "MIGRATION_STALE", "座次、名单或规则已变化，请返回重新读取", plan.planRevision());
        }
    }

    Preview preview() {
        VenueTemplateReconciler.Plan merged;
        try {
            merged = layout();
        } catch (VenueTemplateReconciler.Rejected | IllegalArgumentException error) {
            throw invalid(error.getMessage());
        }
        // 临时组合绑定仅用于差异合并。来源映射由迁移回执持有，不能伪装成活动内的场馆模板。
        var document = merged.document().withBindings(null);
        var definition = new SeatingRuleDefinition(document, plan.people());
        Map<String, SeatState> states = index(plan.seatStates(), SeatState::seatId);
        Map<String, Assignment> occupied = index(plan.assignments(), Assignment::seatId);
        checkLocks(definition, states, occupied);
        checkCoincidentTables(document);
        // 显式解锁覆盖默认锁。删除旧席位后不把其状态带入候选，新增席位使用锚点默认值。
        states.keySet().retainAll(definition.seats.keySet());
        definition.seats.forEach((id, seat) -> {
            if (seat.anchor().locked()) {
                states.putIfAbsent(id, new SeatState(id, true, false));
            }
        });
        List<String> displaced = new ArrayList<>();
        List<Assignment> assigned = relocate(definition, states, displaced);
        int capacity = (int) definition.seats.keySet().stream().filter(id -> {
            SeatState state = states.get(id);
            return state == null || !state.disabled() && (!state.locked() || occupied.containsKey(id));
        }).count();
        List<RuleValidationIssue> issues = new ArrayList<>();
        if (capacity < plan.people().size()) {
            issues.add(new RuleValidationIssue("capacity", "全场容量", "ERROR", null, null, null,
                    "可用 " + capacity + " 席，名单 " + plan.people().size() + " 人",
                    "请保留更多桌席或选择其他版本。"));
        }
        if (input.ruleSet() != null) {
            if (!displaced.isEmpty()) {
                throw invalid("仍有 " + displaced.size() + " 名已排人员需要重选席位");
            }
            definition.validate(input.ruleSet());
            List<SeatState> effective = List.copyOf(states.values());
            issues.addAll(new SeatingRuleDiagnostics(definition, projectFixed(assigned, effective), effective)
                    .inspect(input.ruleSet()).issues());
        }
        return new Preview(document, assigned, displaced, capacity, issues,
                lineage(merged.binding().keys(), definition));
    }

    /**
     * 将仍未入座的硬固定席加入诊断副本，才能识别其与限定域、避让规则的冲突。
     * 绝不占用锁定空席或覆盖真实分配，也不将推演结果放进返回的人席明细。
     */
    private List<Assignment> projectFixed(List<Assignment> assigned, List<SeatState> effective) {
        List<Assignment> projection = new ArrayList<>(assigned);
        Set<String> people = assigned.stream().map(Assignment::personId).collect(Collectors.toSet());
        Set<String> seats = assigned.stream().map(Assignment::seatId).collect(Collectors.toSet());
        effective.stream().filter(state -> state.disabled() || state.locked())
                .forEach(state -> seats.add(state.seatId()));
        for (var rule : input.ruleSet().rules()) {
            if (!rule.path("enabled").asBoolean(true) || !"FIXED_SEAT".equals(rule.path("type").asText())
                    || "SOFT".equals(rule.path("strength").asText())) {
                continue;
            }
            String seat = rule.at("/params/seatId").asText();
            String person = rule.at("/params/personId").asText();
            if (!people.contains(person) && !seats.contains(seat)) {
                projection.add(new Assignment(seat, person, false));
                people.add(person);
                seats.add(seat);
            }
        }
        return projection;
    }

    /**
     * 保留本场未选中的物品、空间要素及房间名。只把选中的新版物品传入既有会场合并器。
     * 移除仅允许对应到已从来源消失的物品，防止通过此接口扩大删除范围。
     */
    private VenueTemplateReconciler.Plan layout() {
        var fixed = report.fixed();
        var next = report.next();
        var current = plan.document();
        boolean same = fixed.template().roomId().equals(next.template().roomId());
        SourceKeys keys = same ? report.keys() : SourceKeys.empty();
        var target = next.room();
        var incoming = index(target.objects(), VenueTemplateSnapshot.ObjectSpec::key);
        Set<String> take = selections(input.adoptKeys());
        Set<String> drop = selections(input.removeIds());
        if (!incoming.keySet().containsAll(take)) {
            throw invalid("所选物品不在新版场馆内");
        }
        List<Entity> retained = new ArrayList<>();
        for (Entity entity : current.entities()) {
            if (!drop.remove(entity.entityId())) {
                retained.add(entity);
                continue;
            }
            String key = report.keys().entities().get(entity.entityId());
            if (key == null || same && incoming.containsKey(key) || entity.locked()) {
                throw invalid("不能移除本场物品或锁定物品：" + entity.name());
            }
        }
        if (!drop.isEmpty()) {
            throw invalid("待移除物品已不在当前方案中");
        }
        Set<Field> room = input.followRoom() ? Set.of(Field.ROOM_NAME)
                : Set.of(Field.ROOM_NAME, Field.ROOM_SIZE, Field.ROOM_SOURCE);
        var binding = VenueTemplateBinding.initial(next.template().roomId(), next.template().roomVersion(),
                null, keys, current, room);
        var base = new VenueSceneDocument(current.schemaVersion(), current.sceneId(), current.coordinateSystem(),
                current.origin(), current.room(), retained, current.features(), List.of(binding));
        var subset = new VenueTemplateSnapshot(target.schemaVersion(), target.kind(), target.room(),
                target.objects().stream().filter(item -> take.contains(item.key())).toList(), List.of());
        // 已在上面显式处理移除。空旧集合避免合并器再自动删除未选择的旧物品。
        var empty = new VenueTemplateSnapshot(target.schemaVersion(), target.kind(), target.room(), List.of(), List.of());
        return VenueTemplateReconciler.plan(base, binding, empty, subset, next.template().roomVersion(),
                false, SourceKeys.empty(), List.of(reservations(subset)), () -> {
                    throw invalid("候选缺少稳定的桌席映射");
                });
    }

    /**
     * 只沿用同一场馆内、新版仍包含且本场仍存在的来源键。跨场馆保留的旧桌变成本场自建物品。
     * 混合使用后顺序与来源已不同，后续升级必须直接读此映射，不能按下标恢复。
     */
    private SourceKeys lineage(SourceKeys adopted, SeatingRuleDefinition definition) {
        if (!report.fixed().template().roomId().equals(report.next().template().roomId())) {
            return adopted;
        }
        Set<String> tables = new HashSet<>();
        Set<String> slots = new HashSet<>();
        for (var object : report.next().room().objects()) {
            tables.add(object.key());
            object.slots().forEach(slot -> slots.add(slot.key()));
        }
        Map<String, String> entities = new HashMap<>(adopted.entities());
        Map<String, String> seats = new HashMap<>(adopted.seats());
        report.keys().entities().forEach((id, key) -> {
            if (definition.entities.containsKey(id) && tables.contains(key)) {
                entities.putIfAbsent(id, key);
            }
        });
        report.keys().seats().forEach((id, key) -> {
            if (definition.seats.containsKey(id) && slots.contains(key)) {
                seats.putIfAbsent(id, key);
            }
        });
        return new SourceKeys(entities, seats, Map.of());
    }

    /**
     * 新增身份由固定来源键确定。选择其他物品不会改变已选桌席的身份，旧桌席仍由合并器优先复用。
     */
    private VenueTemplateReconciler.Identities reservations(VenueTemplateSnapshot subset) {
        Map<String, String> objects = new HashMap<>();
        Map<String, String> seats = new HashMap<>();
        Map<String, String> anchors = new HashMap<>();
        for (var object : subset.objects()) {
            objects.put(identity("entity", object.key()), object.key());
            for (var slot : object.slots()) {
                String seat = identity("seat", slot.key());
                seats.put(seat, slot.key());
                anchors.put(seat, identity("anchor", slot.key()));
            }
        }
        return new VenueTemplateReconciler.Identities(new SourceKeys(objects, seats, Map.of()), anchors);
    }

    private String identity(String kind, String key) {
        String seed = SeatingJson.write(List.of(plan.draftId(), report.next().template().roomId(), kind, key));
        return UUID.nameUUIDFromBytes(seed.getBytes(StandardCharsets.UTF_8)).toString();
    }

    /**
     * 跨场馆部分采纳后，未采用的新版桌可能与保留桌完全同位。再次勾选不能把同一位置算成双倍容量。
     * 只阻断新引入的桌心重合，不替代会场的通道、间距和真实场地检查。
     */
    private void checkCoincidentTables(VenueSceneDocument document) {
        Map<String, Entity> originals = index(plan.document().entities(), Entity::entityId);
        Map<Center, Entity> centers = new HashMap<>();
        for (Entity table : document.entities()) {
            if (table.anchors().isEmpty()) {
                continue;
            }
            Entity other = centers.putIfAbsent(new Center(table.x() + 0.0, table.z() + 0.0), table);
            if (other != null && (!samePosition(table, originals.get(table.entityId()))
                    || !samePosition(other, originals.get(other.entityId())))) {
                throw invalid("「" + table.name() + "」与「" + other.name() + "」桌心重合，请取消新增或保留原位置。");
            }
        }
    }

    private record Center(double x, double z) { }

    private static boolean samePosition(Entity table, Entity original) {
        return original != null && !original.anchors().isEmpty()
                && table.x() == original.x() && table.z() == original.z();
    }

    /** 席位锁与人席锁分别生效。除席位身份外，还需保护桌台位置、朝向与锚点局部坐标。 */
    private void checkLocks(SeatingRuleDefinition definition, Map<String, SeatState> states,
                            Map<String, Assignment> occupied) {
        for (Entity table : plan.document().entities()) {
            for (SeatAnchor seat : table.anchors()) {
                var state = states.get(seat.seatId());
                var assignment = occupied.get(seat.seatId());
                if (!(state == null ? seat.locked() : state.locked()) && (assignment == null || !assignment.locked())) {
                    continue;
                }
                var next = definition.seats.get(seat.seatId());
                if (next == null || !table.entityId().equals(next.entity().entityId())
                        || table.x() != next.entity().x() || table.z() != next.entity().z()
                        || table.rotationY() != next.entity().rotationY() || !seat.equals(next.anchor())) {
                    throw invalid(table.name() + " · " + seat.code() + " 已锁定，请保留本场桌席");
                }
            }
        }
    }

    /** 只重选实际失去原席的人员。其他分配以及所有锁定保持不变，不允许挤占或重复分座。 */
    private List<Assignment> relocate(SeatingRuleDefinition definition, Map<String, SeatState> states,
                                      List<String> displaced) {
        Map<String, Move> moves = index(input.moves(), Move::personId);
        Set<String> used = new HashSet<>();
        List<Assignment> result = new ArrayList<>();
        for (var original : plan.assignments()) {
            if (definition.seats.containsKey(original.seatId())) {
                result.add(original);
                used.add(original.seatId());
            } else {
                displaced.add(original.personId());
            }
        }
        Set<String> moved = new HashSet<>();
        for (String person : displaced) {
            Move move = moves.remove(person);
            if (move == null) {
                continue;
            }
            if (move.seatId() == null) {
                throw invalid("替代席位不能为空");
            }
            var state = states.get(move.seatId());
            if (!definition.seats.containsKey(move.seatId()) || !used.add(move.seatId())
                    || state != null && (state.locked() || state.disabled())) {
                throw invalid("替代席位已占用、锁定、禁用或不在候选内");
            }
            moved.add(person);
            result.add(new Assignment(move.seatId(), person, false));
        }
        displaced.removeIf(moved::contains);
        if (!moves.isEmpty()) {
            throw invalid("只能为失去原席的人员指定新席");
        }
        return result;
    }

    private static Set<String> selections(List<String> items) {
        if (items == null || items.stream().anyMatch(item -> item == null) || items.size() != new HashSet<>(items).size()) {
            throw invalid("请选择有效且不重复的场馆物品");
        }
        return new HashSet<>(items);
    }

    private static <T> Map<String, T> index(List<T> items, Function<T, String> key) {
        if (items == null || items.stream().anyMatch(item -> item == null || key.apply(item) == null)
                || items.stream().map(key).distinct().count() != items.size()) {
            throw invalid("候选身份无效或重复");
        }
        return items.stream().collect(Collectors.toMap(key, Function.identity()));
    }

    private static SeatingFailure invalid(String message) {
        return SeatingFailure.invalid("INVALID_MIGRATION", message);
    }
}
