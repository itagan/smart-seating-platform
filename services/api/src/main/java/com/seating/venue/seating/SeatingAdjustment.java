package com.seating.venue.seating;

import com.seating.venue.model.VenueSceneDocument.SeatAnchor;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static com.seating.venue.seating.SeatingContracts.*;
import static com.seating.venue.seating.SeatingFailure.invalid;

/**
 * 在已锁定方案的事务内校验并持久化单个排座命令。
 * 索引仅用于本次命令，身份始终取自活动人员与方案冻结布局。
 */
final class SeatingAdjustment {
    /**
     * 单次命令可接收的分配条数上限。
     */
    private static final int MAX_BATCH_ASSIGNMENTS = 5000;

    private final SeatingRepository repository;
    private final String event;
    private final String plan;
    private final Set<String> seats;
    private final Set<String> people;
    private final Map<String, Person> peopleById;
    private final Map<String, Assignment> occupied = new HashMap<>();
    private final Map<String, Assignment> assigned = new HashMap<>();
    private final Map<String, SeatState> states = new HashMap<>();

    SeatingAdjustment(SeatingRepository repository, String event, PlanState state, List<SeatAnchor> anchors) {
        this.repository = repository;
        this.event = event;
        this.plan = state.planId();
        this.seats = anchors.stream().map(SeatAnchor::seatId).collect(Collectors.toSet());
        this.people = state.people().stream().map(Person::personId).collect(Collectors.toSet());
        this.peopleById = state.people().stream().collect(Collectors.toMap(Person::personId, p -> p));
        state.assignments().forEach(assignment -> {
            occupied.put(assignment.seatId(), assignment);
            assigned.put(assignment.personId(), assignment);
        });
        // 锚点锁是建方案时的默认值。显式解锁后的方案状态覆盖它，人员锁另行检查。
        anchors.stream().filter(SeatAnchor::locked).forEach(anchor ->
                states.put(anchor.seatId(), new SeatState(anchor.seatId(), true, false)));
        state.seatStates().forEach(seatState -> states.put(seatState.seatId(), seatState));
    }

    /**
     * 在调用方持有方案锁的事务中执行命令，修订和回执由调用方统一写入。
     */
    void apply(Command command) {
        if (command instanceof AssignSeat input) {
            assign(input.seatId(), input.personId());
        } else if (command instanceof BatchAssignSeats input) {
            assignBatch(input);
        } else if (command instanceof UnassignSeat input) {
            unassign(input.seatId());
        } else if (command instanceof SwapSeats input) {
            swap(input.seatA(), input.seatB());
        } else if (command instanceof SetSeatLock input) {
            SeatState state = requireSeat(input.seatId());
            repository.saveSeatState(event, plan, new SeatState(state.seatId(), input.locked(), state.disabled()));
            repository.lockAssignment(event, plan, state.seatId(), input.locked());
        } else if (command instanceof SetSeatDisabled input) {
            SeatState state = requireSeat(input.seatId());
            if (input.disabled() && (state.locked() || occupied.containsKey(state.seatId()))) {
                throw invalid("CANNOT_DISABLE_OCCUPIED_SEAT", "锁定或已分配的席位不能停用");
            }
            repository.saveSeatState(event, plan, new SeatState(state.seatId(), state.locked(), input.disabled()));
        } else {
            throw new IllegalArgumentException("未实现的排座命令");
        }
    }

    /**
     * 整批校验后先移除旧分配，再批量写入目标分配，使批内互换不受输入顺序
     * 或数据库即时唯一约束影响。启用清理时，后续失败由调用方的事务回滚清理。
     */
    private void assignBatch(BatchAssignSeats input) {
        List<BatchAssignmentItem> items = input.assignments();
        if (items == null || (items.isEmpty() && !input.clearUnlocked())
                || items.size() > MAX_BATCH_ASSIGNMENTS) {
            throw invalid("INVALID_BATCH_ASSIGNMENTS", "请提供有效的分配列表，最多 5000 条，仅清空时可传空列表");
        }

        if (input.clearUnlocked()) {
            // 继承时有可能只有席位锁而人员锁为 false，不能只按分配表的 locked 字段删除。
            List<String> removable = occupied.values().stream()
                    .filter(item -> !item.locked() && !requireSeat(item.seatId()).locked())
                    .map(Assignment::seatId).toList();
            repository.removeAssignmentsBatch(event, plan, removable);
            for (String seat : removable) {
                assigned.remove(occupied.remove(seat).personId());
            }
        }

        Set<String> targetSeats = new HashSet<>();
        Set<String> movingPeople = new HashSet<>();
        List<Assignment> targets = new ArrayList<>(items.size());
        List<String> previousSeats = new ArrayList<>();
        for (BatchAssignmentItem item : items) {
            if (item == null) {
                throw invalid("INVALID_BATCH_ASSIGNMENTS", "分配条目不能为空");
            }
            requireMovable(item.seatId());
            if (item.personId() == null || !people.contains(item.personId())) {
                throw invalid("PERSON_NOT_FOUND", "活动内没有此人员");
            }
            if (!targetSeats.add(item.seatId())) {
                throw invalid("DUPLICATE_SEAT", "同一批内席位不能重复");
            }
            if (!movingPeople.add(item.personId())) {
                throw invalid("DUPLICATE_PERSON", "同一批内人员不能重复");
            }
            Assignment previous = assigned.get(item.personId());
            if (previous != null) {
                requireMovable(previous.seatId());
                previousSeats.add(previous.seatId());
            }
            targets.add(new Assignment(item.seatId(), item.personId(), false));
        }

        // 只有同批已通过移动校验的人员才能让出目标席位。
        for (Assignment target : targets) {
            Assignment occupant = occupied.get(target.seatId());
            if (occupant != null && !movingPeople.contains(occupant.personId())) {
                throw invalid("SEAT_OCCUPIED", "目标席位已有人员");
            }
        }
        repository.removeAssignmentsBatch(event, plan, previousSeats);
        repository.saveAssignmentsBatch(event, plan, targets);
    }

    private void assign(String seat, String person) {
        requireMovable(seat);
        if (occupied.containsKey(seat)) {
            throw invalid("SEAT_OCCUPIED", "目标席位已有人员");
        }
        if (person == null || !people.contains(person)) {
            throw invalid("PERSON_NOT_FOUND", "活动内没有此人员");
        }
        requireEligible(person);
        Assignment previous = assigned.get(person);
        if (previous != null) {
            requireMovable(previous.seatId());
            repository.removeAssignment(event, plan, previous.seatId());
        }
        repository.addAssignment(event, plan, seat, person);
    }

    private void unassign(String seat) {
        requireMovable(seat);
        if (!occupied.containsKey(seat)) {
            throw invalid("SEAT_EMPTY", "没有可取消的席位分配");
        }
        repository.removeAssignment(event, plan, seat);
    }

    /**
     * 校验两个席位后先删除两条旧分配，再按目标写回。
     * 两个人互换时，这个顺序避免触碰即时唯一约束；移动到空位使用相同流程。
     * 任一插入或后续回执写入失败均回滚删除，其他事务始终只能读到完整状态。
     */
    private void swap(String seatA, String seatB) {
        if (seatA != null && seatA.equals(seatB)) {
            throw invalid("SAME_SEAT", "必须选择两个不同席位");
        }
        requireMovable(seatA);
        requireMovable(seatB);
        Assignment first = occupied.get(seatA);
        Assignment second = occupied.get(seatB);
        if (first == null && second == null) {
            throw invalid("SEATS_EMPTY", "至少一个席位需要有人员");
        }
        if (first != null) {
            requireEligible(first.personId());
        }
        if (second != null) {
            requireEligible(second.personId());
        }
        repository.removeAssignment(event, plan, seatA);
        repository.removeAssignment(event, plan, seatB);
        if (first != null) {
            repository.addAssignment(event, plan, seatB, first.personId());
        }
        if (second != null) {
            repository.addAssignment(event, plan, seatA, second.personId());
        }
    }

    /**
     * 手工入座与互换遵循与自动排座一致的参会资格边界，不自行放开缺席或已取消人员。
     */
    private void requireEligible(String personId) {
        Person person = peopleById.get(personId);
        if (person == null) {
            return;
        }
        String status = person.status() == null ? "" : person.status().strip().toUpperCase();
        if ("ABSENT".equals(status) || "CANCELLED".equals(status)) {
            throw invalid("PERSON_NOT_ELIGIBLE", "缺席或已取消参会的人员不能安排座位");
        }
    }

    private SeatState requireSeat(String seat) {
        if (seat == null || !seats.contains(seat)) {
            throw invalid("SEAT_NOT_FOUND", "方案内没有此席位");
        }
        return states.getOrDefault(seat, new SeatState(seat, false, false));
    }

    private void requireMovable(String seat) {
        SeatState state = requireSeat(seat);
        if (state.disabled()) {
            throw invalid("SEAT_DISABLED", "席位已停用");
        }
        Assignment assignment = occupied.get(seat);
        if (state.locked() || (assignment != null && assignment.locked())) {
            throw invalid("SEAT_LOCKED", "席位或分配已锁定");
        }
    }
}
