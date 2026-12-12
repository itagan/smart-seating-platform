package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.seating.venue.seating.SeatingContracts.*;
import static com.seating.venue.seating.SeatingFailure.invalid;

/**
 * 仅在服务已锁定方案并校验名单、规则修订后执行。
 * 整桌操作从冻结布局推导完整范围，回放只能使用数据库中的原始批次。
 */
final class SeatingBatch {
    private static final int MAX_TARGETS = 5000;
    private final SeatingRepository repository;
    private final String event;
    private final PlanState plan;
    private final Map<String, Assignment> occupants;
    private final Map<String, SeatState> states;

    record Snapshot(List<Person> people, List<Assignment> assignments, List<SeatState> seatStates) { }
    record History(long ruleRevision, Snapshot before, Snapshot after) { }

    SeatingBatch(SeatingRepository repository, String event, PlanState plan) {
        this.repository = repository;
        this.event = event;
        this.plan = plan;
        this.occupants = index(plan.assignments(), Assignment::seatId);
        this.states = index(plan.seatStates(), SeatState::seatId);
    }

    /** 从历史行读取三类事实。持久化数据损坏不能降级为清空操作。 */
    static Snapshot snapshot(String json) {
        try {
            return SeatingJson.request(json, Snapshot.class);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("批次审计记录不可读", error);
        }
    }

    /** 只接受确认过的完整集合。缺项、额外席位、重复席位、旧人员或旧锁态均拒绝。 */
    void adjust(AdjustTableSeats input) {
        List<TableTarget> targets = input.targets();
        if (input.action() == null || targets == null || targets.isEmpty() || targets.size() > MAX_TARGETS
                || targets.stream().anyMatch(Objects::isNull)) {
            throw invalid("INVALID_TABLE_BATCH", "请核对整桌操作和席位，单次最多 5000 席");
        }
        var table = plan.document().entities().stream()
                .filter(entity -> entity.entityId().equals(input.entityId())).findFirst()
                .orElseThrow(() -> invalid("TABLE_NOT_FOUND", "方案内没有此桌台"));
        Set<TableTarget> expected = new HashSet<>();
        for (var anchor : table.anchors()) {
            String seat = anchor.seatId();
            var state = states.getOrDefault(seat, new SeatState(seat, anchor.locked(), false));
            var occupant = occupants.get(seat);
            boolean locked = state.locked() || (occupant != null && occupant.locked());
            boolean eligible = switch (input.action()) {
                case CLEAR -> occupant != null && !locked;
                case LOCK -> !locked;
                case UNLOCK -> locked;
            };
            if (!state.disabled() && eligible) {
                expected.add(new TableTarget(seat, occupant == null ? null : occupant.personId(), locked));
            }
        }
        if (targets.size() != expected.size() || !expected.equals(new HashSet<>(targets))) {
            throw conflict();
        }
        if (input.action() == TableAction.CLEAR) {
            repository.removeAssignmentsBatch(event, plan.planId(), targets.stream().map(TableTarget::seatId).toList());
            return;
        }
        boolean locked = input.action() == TableAction.LOCK;
        repository.saveSeatStatesBatch(event, plan.planId(), targets.stream()
                .map(item -> new SeatState(item.seatId(), locked, false)).toList());
        repository.lockAssignmentsBatch(event, plan.planId(), targets, locked);
    }

    /**
     * 先核对原操作的起点或终点，再恢复变化行。连续撤销会产生新修订，
     * 不能只按历史修订判断。无状态行和显式未锁未禁用在业务上等价。
     */
    void replay(History history, boolean redo) {
        Snapshot expected = redo ? history.before() : history.after();
        Snapshot target = redo ? history.after() : history.before();
        if (!occupants.equals(index(expected.assignments(), Assignment::seatId))
                || !effective(plan.seatStates()).equals(effective(expected.seatStates()))) {
            throw conflict();
        }
        // 人员互换先删除再写入，避免临时违反人席唯一约束。锁定行只恢复原操作涉及的差异。
        var destination = index(target.assignments(), Assignment::seatId);
        List<String> removed = changed(occupants, destination);
        List<String> inserted = changed(destination, occupants);
        var originalStates = index(expected.seatStates(), SeatState::seatId);
        var finalStates = index(target.seatStates(), SeatState::seatId);
        repository.removeAssignmentsBatch(event, plan.planId(), removed);
        repository.saveAssignmentsBatch(event, plan.planId(), inserted.stream().map(destination::get).toList());
        repository.removeSeatStatesBatch(event, plan.planId(), originalStates.keySet().stream()
                .filter(seat -> !finalStates.containsKey(seat)).toList());
        repository.saveSeatStatesBatch(event, plan.planId(), changed(finalStates, originalStates).stream()
                .map(finalStates::get).toList());
    }

    private SeatingFailure conflict() {
        return new SeatingFailure(409, "BATCH_STATE_CHANGED", "席位、人员或锁定状态不符，请重新核对", plan.planRevision());
    }

    private static Set<SeatState> effective(List<SeatState> states) {
        return states.stream().filter(state -> state.locked() || state.disabled()).collect(Collectors.toSet());
    }

    private static <T> Map<String, T> index(List<T> rows, Function<T, String> key) {
        return rows.stream().collect(Collectors.toMap(key, Function.identity()));
    }

    private static <T> List<String> changed(Map<String, T> source, Map<String, T> other) {
        return source.keySet().stream().filter(id -> !Objects.equals(source.get(id), other.get(id))).toList();
    }
}
