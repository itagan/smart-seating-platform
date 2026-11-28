package com.seating.venue.model;

import com.seating.venue.model.VenueFootprint.Bounds;
import com.seating.venue.model.VenueMeetingLayout.Density;
import com.seating.venue.model.VenueMeetingLayout.Direction;
import com.seating.venue.model.VenueMeetingLayout.Input;
import com.seating.venue.model.VenueMeetingLayout.Kind;
import com.seating.venue.model.VenueMeetingLayout.Proposal;
import com.seating.venue.model.VenueMeetingLayout.WorkshopTable;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class VenueMeetingLayoutTest {
    private static final Source SOURCE = new Source(SourceKind.SYNTHETIC, "合成尺寸");

    @Test
    void supportsAllSixFormsAndKeepsEquipmentSeatFree() {
        VenueSceneDocument scene = scene();
        List<Input> inputs = List.of(
                input(Kind.BOARDROOM, 17, false, null, null),
                input(Kind.U_SHAPE, 8, false, null, null),
                input(Kind.CLASSROOM, 25, true, null, null),
                input(Kind.FISHBONE, 24, true, null, null),
                input(Kind.THEATER, 48, true, null, null),
                input(Kind.ARENA_ARC, 36, true, null, null),
                input(Kind.BANQUET, 49, false, 10, null),
                input(Kind.CRESCENT, 40, true, 8, null),
                input(Kind.WORKSHOP, 21, false, 8, WorkshopTable.LONG_TABLE),
                input(Kind.WORKSHOP, 21, false, 6, WorkshopTable.CLASSROOM));
        List<Integer> seats = inputs.stream().map(input -> {
            Proposal proposal = VenueMeetingLayout.proposal(scene, input, Density.BALANCED);
            assertThat(proposal.risks()).as("%s", input.kind()).isEmpty();
            assertThat(proposal.objects().stream().filter(item -> item.kind().isEquipment()))
                    .allSatisfy(item -> assertThat(item.slots()).isEmpty());
            return proposal.seatCount();
        }).toList();
        assertThat(seats).containsExactly(17, 8, 30, 24, 48, 36, 50, 40, 24, 24);
    }

    @Test
    void generatesTenThousandSeatsInALargeRoomAndRejectsHigherAttendance() {
        VenueSceneDocument arena = VenueSceneDocument.empty("arena",
                new Room("room", "体育馆", 400, 400, 60, SOURCE));
        VenueSceneValidator.validate(arena);
        for (int target : List.of(2001, 10000)) {
            assertThat(VenueMeetingLayout.proposals(arena, input(Kind.THEATER, target, true, null, null)))
                    .hasSize(3).allSatisfy(proposal -> {
                        assertThat(proposal.risks()).isEmpty();
                        assertThat(proposal.seatCount()).isBetween(target, target + 11);
                        assertThat(proposal.objects()).hasSizeLessThanOrEqualTo(2000);
                    });
        }
        assertThatThrownBy(() -> VenueMeetingLayout.proposals(arena, input(Kind.THEATER, 10001, true, null, null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("2–10000");
    }

    @Test
    void rotatedProposalUsesSelectedZoneAndAvoidsColumn() {
        SpaceFeature zone = new SpaceFeature("zone", FeatureKind.ZONE, "东分区", 18, 12, 20, 20, SOURCE, null);
        SpaceFeature column = new SpaceFeature("column", FeatureKind.COLUMN, "柱体", 10, 12, 2, 20, SOURCE, null);
        Proposal proposal = VenueMeetingLayout.proposal(scene(zone, column),
                new Input(VenueMeetingLayout.VERSION, Kind.THEATER, 48, false, null, null, Direction.EAST, "zone"),
                Density.BALANCED);
        assertThat(proposal.risks()).isEmpty();
        assertThat(proposal.targetRegionLabel()).isEqualTo("分区 · 东分区");
        assertThat(proposal.avoidedFeatureCount()).isEqualTo(1);
        assertThat(VenueMeetingArea.contains(new Bounds(11, 28, 2, 22), proposal.bounds())).isTrue();
        assertThat(proposal.objects()).allSatisfy(item -> assertThat(item.rotationY()).isEqualTo(-Math.PI / 2));
    }

    private static Input input(Kind kind, int target, boolean stage, Integer seats, WorkshopTable table) {
        return new Input(VenueMeetingLayout.VERSION, kind, target, stage, seats, table, Direction.AUTO, null);
    }

    private static VenueSceneDocument scene(SpaceFeature... features) {
        VenueSceneDocument empty = VenueSceneDocument.empty("scene", new Room("room", "会议厅", 30, 24, 4.5, SOURCE));
        return new VenueSceneDocument(empty.schemaVersion(), empty.sceneId(), empty.coordinateSystem(),
                empty.origin(), empty.room(), empty.entities(), List.of(features));
    }
}
