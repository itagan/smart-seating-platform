package com.seating.venue.seating;

import com.seating.venue.model.VenueSceneDocument.SeatAnchor;

import java.util.HashMap;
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
    private final SeatingRepository repository;
    private final String event;
    private final String plan;
    private final Set<String> seats;
    private final Set<String> people;
    private final Map<String, Assignment> occupied = new HashMap<>();
    private final Map<String, Assignment> assigned = new HashMap<>();
    private final Map<String, SeatState> states = new HashMap<>();

    SeatingAdjustment(SeatingRepository repository, String event, PlanState state, List<SeatAnchor> anchors) {
        this.repository = repository;
        this.event = event;
        this.plan = state.planId();
        this.seats = anchors.stream().map(SeatAnchor::seatId).collect(Collectors.toSet());
        this.people = state.people().stream().map(Person::personId).collect(Collectors.toSet());
        state.assignments().forEach(assignment -> {
            occupied.put(assignment.seatId(), assignment);
            assigned.put(assignment.personId(), assignment);
        });
        state.seatStates().forEach(seatState -> states.put(seatState.seatId(), seatState));
    }

    void apply(Command command) {
        if (command instanceof AssignSeat input) {
            assign(input.seatId(), input.personId());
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

    private void assign(String seat, String person) {
        requireMovable(seat);
        if (occupied.containsKey(seat)) {
            throw invalid("SEAT_OCCUPIED", "目标席位已有人员");
        }
        if (person == null || !people.contains(person)) {
            throw invalid("PERSON_NOT_FOUND", "活动内没有此人员");
        }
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
        repository.removeAssignment(event, plan, seatA);
        repository.removeAssignment(event, plan, seatB);
        if (first != null) {
            repository.addAssignment(event, plan, seatB, first.personId());
        }
        if (second != null) {
            repository.addAssignment(event, plan, seatA, second.personId());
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
