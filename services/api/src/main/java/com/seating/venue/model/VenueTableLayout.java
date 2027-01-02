package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/** Pure geometry and identity reconciliation for the two configurable table families. */
public final class VenueTableLayout {
    private VenueTableLayout() { }

    /** Metres and per-side counts; for a round table seatsA is the ring count and seatsB is zero. */
    public record Input(Double width, Double depth, Integer seatsA, Integer seatsB,
                        String numberPrefix, Integer numberStart) { }

    public record Slot(String slot, String code, double x, double z) { }

    public record Plan(double width, double depth, List<Slot> slots, Map<String, SeatAnchor> previous,
                       List<SeatAnchor> removed, int added) {
        public Plan {
            slots = List.copyOf(slots);
            previous = Map.copyOf(previous);
            removed = List.copyOf(removed);
        }

        public boolean changed(Entity current) {
            return width != current.width() || depth != current.depth() || added != 0 || !removed.isEmpty()
                    || slots.stream().anyMatch(slot -> {
                        SeatAnchor old = previous.get(slot.slot());
                        return !slot.code().equals(old.code()) || slot.x() != old.x() || slot.z() != old.z();
                    });
        }

        /** New IDs are allocated only during commit. A removed slot that is added later gets new IDs. */
        public List<SeatAnchor> anchors(Supplier<String> newId) {
            return slots.stream().map(slot -> {
                SeatAnchor old = previous.get(slot.slot());
                return new SeatAnchor(old == null ? newId.get() : old.seatId(),
                        old == null ? newId.get() : old.anchorId(),
                        slot.slot(), slot.code(), slot.x(), slot.z(), old != null && old.locked());
            }).toList();
        }
    }

    public static boolean supports(EntityKind kind) {
        return kind == EntityKind.ROUND_TABLE || kind == EntityKind.LONG_TABLE
                || kind == EntityKind.CLASSROOM || kind == EntityKind.VIP_SOFA
                || (kind != null && kind.isEquipment());
    }

    public static Plan plan(Entity entity, Input input) {
        if (!supports(entity.kind()) || !valid(input, entity.kind())) {
            throw new IllegalArgumentException("Unsupported table parameters");
        }
        Map<String, SeatAnchor> previous = new HashMap<>();
        for (SeatAnchor seat : entity.anchors()) {
            String slot = semanticSlot(entity.kind(), seat.slot());
            if (previous.putIfAbsent(slot, seat) != null) {
                throw new IllegalArgumentException("Duplicate semantic table slot");
            }
        }
        List<Slot> slots = new ArrayList<>(input.seatsA() + input.seatsB());
        if (entity.kind() == EntityKind.ROUND_TABLE) {
            double radius = input.width() / 2 + 0.3;
            for (int i = 0; i < input.seatsA(); i++) {
                double angle = i * 2 * Math.PI / input.seatsA();
                add(slots, input, "ring-" + (i + 1), Math.cos(angle) * radius, Math.sin(angle) * radius);
            }
        } else if (entity.kind() == EntityKind.VIP_SOFA) {
            double offset = (input.seatsA() - 1) / 2.0;
            double spacing = input.seatsA() <= 1 ? 0 : Math.min(0.85, (input.width() - 0.5) / input.seatsA());
            for (int i = 0; i < input.seatsA(); i++) {
                add(slots, input, "A-" + (i + 1), (i - offset) * spacing, 0);
            }
        } else if (!entity.kind().isEquipment()) {
            addSide(slots, input, "A", input.seatsA(), 1);
            addSide(slots, input, "B", input.seatsB(), -1);
        }
        List<String> next = slots.stream().map(Slot::slot).toList();
        List<SeatAnchor> removed = entity.anchors().stream()
                .filter(seat -> !next.contains(semanticSlot(entity.kind(), seat.slot()))).toList();
        int added = (int) slots.stream().filter(slot -> !previous.containsKey(slot.slot())).count();
        return new Plan(input.width(), input.depth(), slots, previous, removed, added);
    }

    private static boolean valid(Input input, EntityKind kind) {
        if (input == null || !validNumbering(input.numberPrefix(), input.numberStart())) {
            return false;
        }
        if (kind == EntityKind.ROUND_TABLE) {
            return range(input.width(), 0.8, 4) && input.width().equals(input.depth())
                    && count(input.seatsA(), 2, 24) && count(input.seatsB(), 0, 0);
        }
        if (kind == EntityKind.VIP_SOFA) {
            return range(input.width(), 0.8, 6) && range(input.depth(), 0.6, 1.8)
                    && count(input.seatsA(), 1, 8) && count(input.seatsB(), 0, 0);
        }
        if (kind.isEquipment()) {
            return range(input.width(), 0.4, 24) && range(input.depth(), 0.2, 12)
                    && count(input.seatsA(), 0, 0) && count(input.seatsB(), 0, 0);
        }
        return range(input.width(), 1, 8) && range(input.depth(), 0.6, 2.4)
                && count(input.seatsA(), 1, 12) && count(input.seatsB(), 0, 12);
    }

    static boolean validNumbering(String prefix, Integer start) {
        return prefix != null && prefix.codePointCount(0, prefix.length()) <= 12
                && prefix.codePoints().noneMatch(Character::isISOControl) && count(start, 1, 9999);
    }

    private static boolean count(Integer value, int min, int max) {
        return value != null && value >= min && value <= max;
    }

    private static boolean range(Double value, double min, double max) {
        return value != null && Double.isFinite(value) && value >= min && value <= max;
    }

    /** The initial immutable presets used explicit anchor ordinals, never array positions. */
    private static String semanticSlot(EntityKind kind, String stored) {
        if (kind == EntityKind.ROUND_TABLE && stored.matches("ring-([1-9]|1[0-9]|2[0-4])")
                || (kind != EntityKind.ROUND_TABLE && stored.matches("[AB]-([1-9]|1[0-2])"))) {
            return stored;
        }
        /**
         * 旧版预置桌型使用 anchor-1..N 记录初始席位槽位；圆桌上限需覆盖大宴会圆桌（12 座）
         * 及参数化圆桌上限（24 座），非圆桌覆盖单侧最多 12 席的配置上限。
         */
        int limit = kind == EntityKind.ROUND_TABLE ? 24 : 12;
        for (int n = 1; n <= limit; n++) {
            if (stored.equals("anchor-" + n)) {
                return kind == EntityKind.ROUND_TABLE ? "ring-" + n : n <= 4 ? "A-" + n : "B-" + (n - 4);
            }
        }
        throw new IllegalArgumentException("Unrecognized table slot");
    }

    private static void addSide(List<Slot> slots, Input input, String side, int count, int direction) {
        for (int i = 0; i < count; i++) {
            double x = direction * (-input.width() / 2 + input.width() * (i + 0.5) / count);
            double z = -direction * (input.depth() / 2 + 0.3);
            add(slots, input, side + "-" + (i + 1), x, z);
        }
    }

    private static void add(List<Slot> slots, Input input, String slot, double x, double z) {
        int number = input.numberStart() + slots.size();
        String code = input.numberPrefix() + (number < 10 ? "0" + number : number);
        // Match initial preset precision, keeping preview and stored geometry stable through MySQL JSON.
        slots.add(new Slot(slot, code, Math.round(x * 1_000_000) / 1_000_000.0,
                Math.round(z * 1_000_000) / 1_000_000.0));
    }
}
