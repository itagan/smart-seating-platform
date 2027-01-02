package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 验证参数化桌型重配逻辑，确保大宴会圆桌等预置 12 座以上槽位可正常调整。
 */
class VenueTableLayoutTest {
    @Test
    void roundLargePresetWithTwelveAnchorSlotsCanBeReconfigured() {
        VenuePlacementCatalog.Preset preset = VenuePlacementCatalog.find("round-large-v1").orElseThrow();
        List<SeatAnchor> anchors = preset.slots().stream()
                .map(slot -> new SeatAnchor("seat-" + slot.code(), "anc-" + slot.code(),
                        slot.slot(), slot.code(), slot.x(), slot.z(), false))
                .toList();
        Entity table = new Entity("tbl-large", EntityKind.ROUND_TABLE, "大宴会圆桌", 8, 8, 0,
                preset.width(), preset.depth(), preset.height(), preset.templateVersionId(),
                null, false, anchors, null);

        AtomicInteger seq = new AtomicInteger(1);
        VenueTableLayout.Plan expanded = VenueTableLayout.plan(table,
                new VenueTableLayout.Input(2.4, 2.4, 14, 0, "VIP-", 1));
        assertThat(expanded.removed()).isEmpty();
        assertThat(expanded.added()).isEqualTo(2);
        List<SeatAnchor> nextAnchors = expanded.anchors(() -> "new-" + seq.getAndIncrement());
        assertThat(nextAnchors).hasSize(14);
        assertThat(nextAnchors.get(0).seatId()).isEqualTo("seat-01");
        assertThat(nextAnchors.get(11).seatId()).isEqualTo("seat-12");

        VenueTableLayout.Plan shrunk = VenueTableLayout.plan(table,
                new VenueTableLayout.Input(2.0, 2.0, 10, 0, "T-", 1));
        assertThat(shrunk.removed()).hasSize(2);
        assertThat(shrunk.added()).isZero();
    }
}
