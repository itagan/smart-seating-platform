package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.EntityKind;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Built-in, versioned placement presets for desktop room building. The service
 * publishes these dimensions and local seat slots for preview; command callers
 * supply only a preset ID and position, never editable catalog geometry.
 */
public final class VenuePlacementCatalog {
    private static final List<Preset> PRESETS = List.of(
            new Preset("round-v1", EntityKind.ROUND_TABLE, "圆桌", 1.8, 1.8, 0.75, round(10, 1.2)),
            new Preset("round-small-v1", EntityKind.ROUND_TABLE, "小圆桌", 1.5, 1.5, 0.75, round(6, 1.05)),
            new Preset("round-large-v1", EntityKind.ROUND_TABLE, "大宴会圆桌", 2.2, 2.2, 0.75, round(12, 1.42)),
            new Preset("long-v1", EntityKind.LONG_TABLE, "长桌", 4, 1.2, 0.75, rows(8)),
            new Preset("vip-row-v1", EntityKind.LONG_TABLE, "单排嘉宾席", 3.2, 0.9, 0.75, singleRow(4, 0.78, 0.75)),
            new Preset("u-shape-v1", EntityKind.U_SHAPE, "U 型", 4, 1.2, 0.75, uShape()),
            new Preset("classroom-v1", EntityKind.CLASSROOM, "课桌式", 4, 1.2, 0.75, rows(6)),
            new Preset("desk-pair-v1", EntityKind.CLASSROOM, "双人课桌", 1.6, 0.8, 0.75, singleRow(2, 0.7, 0.65)),
            new Preset("theater-v1", EntityKind.THEATER, "剧院式", 4, 1.2, 0.9, theater()),
            new Preset("vip-sofa-v1", EntityKind.VIP_SOFA, "贵宾沙发", 2.4, 0.95, 0.8, singleRow(3, 0.74, 0)),
            new Preset("stage-v1", EntityKind.STAGE, "舞台", 6, 2, 0.4, List.of()),
            new Preset("stage-small-v1", EntityKind.STAGE, "小型舞台", 4, 1.6, 0.4, List.of()),
            new Preset("stage-large-v1", EntityKind.STAGE, "大型主舞台", 10, 3.2, 0.6, List.of()),
            new Preset("screen-v1", EntityKind.SCREEN, "大屏", 4, 0.3, 2.5, List.of()),
            new Preset("screen-wide-v1", EntityKind.SCREEN, "超宽主屏", 8, 0.4, 3.6, List.of()),
            new Preset("podium-v1", EntityKind.PODIUM, "讲台", 0.8, 0.6, 1.2, List.of()),
            new Preset("reception-v1", EntityKind.RECEPTION_DESK, "签到台", 2.4, 0.8, 1.05, List.of()),
            new Preset("av-booth-v1", EntityKind.AV_BOOTH, "音控台", 3, 1.8, 1.1, List.of()),
            new Preset("camera-v1", EntityKind.CAMERA_SPOT, "摄像机位", 1.5, 1.5, 1.5, List.of()));

    private VenuePlacementCatalog() { }

    public static List<Preset> presets() {
        return PRESETS;
    }

    public static Optional<Preset> find(String id) {
        return PRESETS.stream().filter(preset -> preset.templateVersionId().equals(id)).findFirst();
    }

    private static List<Slot> round(int count, double radius) {
        List<Slot> slots = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            double angle = i * 2 * Math.PI / count;
            slots.add(slot(i, Math.cos(angle) * radius, Math.sin(angle) * radius));
        }
        return slots;
    }

    private static List<Slot> singleRow(int count, double spacing, double z) {
        List<Slot> slots = new ArrayList<>(count);
        double offset = (count - 1) / 2.0;
        for (int i = 0; i < count; i++) {
            slots.add(slot(i, (i - offset) * spacing, z));
        }
        return slots;
    }

    private static List<Slot> rows(int count) {
        List<Slot> slots = new ArrayList<>(count);
        double offset = (count / 2 - 1) / 2.0;
        for (int i = 0; i < count; i++) {
            boolean near = i < count / 2;
            slots.add(slot(i, (near ? i : count - 1 - i) - offset, near ? -0.9 : 0.9));
        }
        return slots;
    }

    private static List<Slot> uShape() {
        return List.of(slot(0, -1.5, -0.8), slot(1, -1.5, 0), slot(2, -1.5, 0.8),
                slot(3, -0.5, 0.8), slot(4, 0.5, 0.8),
                slot(5, 1.5, 0.8), slot(6, 1.5, 0), slot(7, 1.5, -0.8));
    }

    private static List<Slot> theater() {
        List<Slot> slots = new ArrayList<>(12);
        for (int i = 0; i < 12; i++) {
            int column = i % 6;
            slots.add(slot(i, (column - 2.5) * 0.65 + (column >= 3 ? 0.75 : 0), i / 6 * 1.25 - 0.6));
        }
        return slots;
    }

    private static Slot slot(int index, double x, double z) {
        int ordinal = index + 1;
        // Store presets on a micrometre grid so tiny trig residues never drift on JSON round trips.
        return new Slot("anchor-" + ordinal, ordinal < 10 ? "0" + ordinal : Integer.toString(ordinal),
                Math.round(x * 1_000_000) / 1_000_000.0, Math.round(z * 1_000_000) / 1_000_000.0);
    }

    /** Dimensions in metres; the preset version remains fixed once referenced by an entity. */
    public record Preset(String templateVersionId, EntityKind kind, String name,
                         double width, double depth, double height, List<Slot> slots) {
        public Preset {
            slots = List.copyOf(slots);
        }
    }

    /** A slot is preset metadata in local metres. The persisted anchor and seat get separate IDs. */
    public record Slot(String slot, String code, double x, double z) { }
}
