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
            new Preset("round-v1", EntityKind.ROUND_TABLE, "圆桌", 1.8, 1.8, 0.75, round()),
            new Preset("long-v1", EntityKind.LONG_TABLE, "长桌", 4, 1.2, 0.75, rows(8)),
            new Preset("u-shape-v1", EntityKind.U_SHAPE, "U 型", 4, 1.2, 0.75, uShape()),
            new Preset("classroom-v1", EntityKind.CLASSROOM, "课桌式", 4, 1.2, 0.75, rows(6)),
            new Preset("theater-v1", EntityKind.THEATER, "剧院式", 4, 1.2, 0.9, theater()),
            new Preset("stage-v1", EntityKind.STAGE, "舞台", 6, 2, 0.4, List.of()),
            new Preset("screen-v1", EntityKind.SCREEN, "大屏", 4, 0.3, 2.5, List.of()),
            new Preset("podium-v1", EntityKind.PODIUM, "讲台", 0.8, 0.6, 1.2, List.of()));

    private VenuePlacementCatalog() { }

    public static List<Preset> presets() {
        return PRESETS;
    }

    public static Optional<Preset> find(String id) {
        return PRESETS.stream().filter(preset -> preset.templateVersionId().equals(id)).findFirst();
    }

    private static List<Slot> round() {
        List<Slot> slots = new ArrayList<>(10);
        for (int i = 0; i < 10; i++) {
            double angle = i * 2 * Math.PI / 10;
            slots.add(slot(i, Math.cos(angle) * 1.2, Math.sin(angle) * 1.2));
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
