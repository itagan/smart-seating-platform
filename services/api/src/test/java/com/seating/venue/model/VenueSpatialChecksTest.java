package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueSpaceReport.Status;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.assertj.core.api.Assertions.assertThat;

/** 检查代理的已知边界、网格阻断与输入缺口；不把编辑输入合法当成空间合格。 */
class VenueSpatialChecksTest {
    private static final Source SOURCE = new Source(SourceKind.SYNTHETIC, "工程测试，非实测");
    private static final VenueSceneDocument.Room ROOM = new VenueSceneDocument.Room("room", "测试", 10, 10, 4, SOURCE);
    @Test
    void missingDataAndUnsupportedChecksStayUnknown() {
        VenueSpaceReport report = run(List.of());
        assertThat(report.gridResolutionMeters()).isEqualTo(0.25);
        assertThat(report.issues()).filteredOn(i -> i.checkId().equals("SP01")).allMatch(i -> i.status() == Status.PASS);
        assertThat(report.issues()).filteredOn(i -> !i.checkId().equals("SP01")).allMatch(i -> i.status() == Status.UNKNOWN);
    }
    @Test
    void fullWallBlocksZoneButAnOpeningRestoresGridConnectivity() {
        SpaceFeature entrance = feature("entry", FeatureKind.ENTRANCE, 0.5, 5, 1, 2);
        SpaceFeature zone = feature("zone", FeatureKind.ZONE, 8, 5, 2, 2);
        SpaceFeature wall = feature("wall", FeatureKind.NO_PLACEMENT, 5, 5, 1, 10);
        assertThat(run(List.of(entrance, zone, wall)).issues()).filteredOn(i -> i.checkId().equals("SP04"))
                .allMatch(i -> i.status() == Status.FAIL && i.featureIds().contains("zone"));
        assertThat(run(List.of(entrance, zone, feature("wall", FeatureKind.NO_PLACEMENT, 5, 4, 1, 8))).issues())
                .filteredOn(i -> i.checkId().equals("SP04")).allMatch(i -> i.status() == Status.PASS);
    }
    @Test
    void largeRoomUsesCoarserGridAndReportsReachabilityAndSamplingGaps() {
        var arena = new VenueSceneDocument.Room("arena", "体育馆", 400, 400, 60, SOURCE);
        SpaceFeature entrance = feature("entry", FeatureKind.ENTRANCE, 0.5, 200, 1, 2);
        SpaceFeature zone = feature("zone", FeatureKind.ZONE, 399, 200, 2, 2);
        SpaceFeature thin = feature("thin", FeatureKind.ZONE, 399.5, 200, 0.2, 2);
        for (double wallDepth : List.of(398.0, 400.0)) {
            SpaceFeature wall = feature("wall", FeatureKind.NO_PLACEMENT, 200, wallDepth / 2, 1, wallDepth);
            VenueSceneDocument scene = new VenueSceneDocument(2, "scene", VenueSceneDocument.CoordinateSystem.Y_UP_METERS,
                    VenueSceneDocument.Origin.NORTHWEST_FLOOR, arena, List.of(), List.of(entrance, zone, thin, wall));
            VenueSpaceReport report = VenueSpatialChecks.run(scene, 3, "report", "hash", "time");
            assertThat(report.gridResolutionMeters()).isEqualTo(0.5);
            assertThat(report.issues()).filteredOn(issue -> issue.checkId().equals("SP04")).hasSize(2)
                    .extracting(VenueSpaceReport.Issue::status)
                    .containsExactly(wallDepth == 400 ? Status.FAIL : Status.PASS, Status.UNKNOWN);
        }
    }

    @Test
    void unsampledThinZoneAndMissingChannelThresholdAreUnknownInsteadOfFalsePass() {
        SpaceFeature entry = feature("entry", FeatureKind.ENTRANCE, 0.5, 5, 1, 2);
        SpaceFeature thin = feature("thin", FeatureKind.ZONE, 8.25, 5, 0.2, 1);
        VenueSpaceReport report = run(List.of(entry, thin, feature("channel", FeatureKind.CHANNEL, 5, 5, 2, 8)));
        assertThat(report.issues()).filteredOn(i -> List.of("SP03", "SP04").contains(i.checkId())).hasSize(2)
                .allMatch(i -> i.status() == Status.UNKNOWN);
    }
    @Test
    void occupiedChannelFailsAndClearThresholdedChannelHasOnlyLimitedPass() {
        SpaceFeature channel = new SpaceFeature("channel", FeatureKind.CHANNEL, "测试通道", 5, 5, 2, 8, SOURCE,
                new VenueSceneDocument.ChannelThreshold(1.8, "仅工程测试阈值"));
        assertThat(run(List.of(channel)).issues()).filteredOn(i -> i.checkId().equals("SP03")).allMatch(i -> i.status() == Status.PASS);
        assertThat(run(List.of(channel, feature("column", FeatureKind.COLUMN, 5, 5, 1, 1))).issues())
                .filteredOn(i -> i.checkId().equals("SP03")).allMatch(i -> i.status() == Status.FAIL && i.featureIds().contains("column"));
    }
    private static VenueSpaceReport run(List<SpaceFeature> features) {
        return VenueSpatialChecks.run(new VenueSceneDocument(2, "scene", VenueSceneDocument.CoordinateSystem.Y_UP_METERS,
                VenueSceneDocument.Origin.NORTHWEST_FLOOR, ROOM, List.of(), features), 3, "report", "hash", "time");
    }

    @Test
    void seatProxyOutsideTheRoomFailsEvenWhenTheTableFitsAndRotationUsesTheSameStableSeat() {
        VenueSceneDocument.SeatAnchor seat = new VenueSceneDocument.SeatAnchor("seat", "anchor", "slot", "1", 2, 0, true);
        for (double yaw : List.of(0.0, Math.PI / 2)) {
            VenueSceneDocument.Entity entity = new VenueSceneDocument.Entity("table", VenueSceneDocument.EntityKind.ROUND_TABLE,
                    "代理桌", 9, 5, yaw, 1, 1, 0.75, "round-v1", "asset", true, List.of(seat), null);
            VenueSceneDocument scene = new VenueSceneDocument(2, "scene", VenueSceneDocument.CoordinateSystem.Y_UP_METERS,
                    VenueSceneDocument.Origin.NORTHWEST_FLOOR, ROOM, List.of(entity), List.of());
            VenueSpaceReport report = VenueSpatialChecks.run(scene, 1, "report", "hash", "time");
            assertThat(report.issues()).filteredOn(i -> i.checkId().equals("SP01"))
                    .allMatch(i -> i.status() == (yaw == 0 ? Status.FAIL : Status.PASS));
            assertThat(scene.entities().get(0).anchors()).containsExactly(seat);
            assertThat(report.targets().get(0).source().kind()).isEqualTo(SourceKind.USER_UNVERIFIED);
        }
    }
    private static SpaceFeature feature(String id, FeatureKind kind, double x, double z, double width, double depth) {
        return new SpaceFeature(id, kind, id, x, z, width, depth, SOURCE, null);
    }
}
