package com.seating.venue.model;

import com.seating.venue.model.VenueBatchLayout.Axis;
import com.seating.venue.model.VenueBatchLayout.Edge;
import com.seating.venue.model.VenueBatchLayout.Input;
import com.seating.venue.model.VenueBatchLayout.Mode;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

class VenueBatchLayoutTest {
    @Test
    void snapshotCopyUsesCurrentCapacityAndRoomWhileKeepingOldSourcesImmutable() {
        VenueSceneDocument snapshot = scene(java.util.stream.IntStream.range(0, 2000)
                .mapToObj(index -> podium("old-" + index, 4, 4, 0)).toList());
        VenueSceneDocument empty = scene(List.of());
        Input copy = new Input(Mode.COPY, List.of("old-0"), 2.0, 0.0, null, null, null, null, null, null, null);
        VenueBatchLayout.Plan plan = VenueBatchLayout.copySnapshot(empty, snapshot, copy);
        assertThat(plan.items()).hasSize(1);
        assertThat(plan.items().get(0).source()).isSameAs(snapshot.entities().get(0));
        AtomicInteger id = new AtomicInteger();
        VenueSceneDocument pasted = plan.apply(empty, () -> "new-" + id.incrementAndGet());
        assertThat(pasted.entities().get(0).entityId()).startsWith("new-");
        assertThat(snapshot.entities()).hasSize(2000);
        assertThat(empty.entities()).isEmpty();
        assertThatThrownBy(() -> VenueBatchLayout.copySnapshot(snapshot, snapshot, copy))
                .isInstanceOf(VenueBatchLayout.Rejected.class);
    }

    @Test
    void alignmentAndDistributionUseRotatedLeadingEdgesAndKeepEndpointIdentities() {
        VenueSceneDocument scene = scene(List.of(podium("a", 3, 5, 0),
                podium("b", 6, 5, Math.PI / 2), podium("c", 13, 5, 0)));
        List<String> ids = List.of("c", "b", "a");
        VenueBatchLayout.Plan align = VenueBatchLayout.plan(scene,
                new Input(Mode.ALIGN, ids, null, null, null, null, null, null, null, Edge.LEFT, null));
        assertThat(align.items()).extracting(item -> item.source().entityId()).containsExactly("c", "b");
        assertThat(align.items().get(1).x()).isCloseTo(2.9, within(1e-9));
        VenueBatchLayout.Plan distribution = VenueBatchLayout.plan(scene,
                new Input(Mode.DISTRIBUTE, ids, null, null, null, null, null, null, null, null, Axis.X));
        assertThat(distribution.items()).hasSize(1);
        assertThat(distribution.items().get(0).source().entityId()).isEqualTo("b");
        assertThat(distribution.items().get(0).x()).isCloseTo(7.9, within(1e-9));
    }

    @Test
    void batchMoveRejectsRotatedSeatOutsideRoomEvenWhenTableFits() {
        var seat = new VenueSceneDocument.SeatAnchor("seat-1", "anchor-1", "ring-1", "01", 1.2, 0, false);
        Entity table = new Entity("table", EntityKind.ROUND_TABLE, "圆桌", 4, 3, 0,
                1.8, 1.8, .75, "round-v1", null, false, List.of(seat), null);
        VenueSceneDocument document = scene(List.of(table));

        /*
         * 转动 90° 后席位向 Z 负方向伸出桌体。两次移动的桌体均在房间内，
         * 第一处席位代理恰贴边，第二处越界。
         */
        Input onEdge = new Input(Mode.MOVE, List.of("table"), 0.0, -1.55, 90.0,
                null, null, null, null, null, null);
        var moved = VenueBatchLayout.plan(document, onEdge)
                .apply(document, () -> { throw new AssertionError("移动不应分配新身份"); });
        assertThat(moved.entities().get(0).anchors()).containsExactly(seat);

        Input outside = new Input(Mode.MOVE, List.of("table"), 0.0, -1.6, 90.0,
                null, null, null, null, null, null);
        assertThatThrownBy(() -> VenueBatchLayout.plan(document, outside))
                .isInstanceOfSatisfying(VenueBatchLayout.Rejected.class,
                        rejected -> assertThat(rejected.code()).isEqualTo("PLACEMENT_OUT_OF_ROOM"));
        assertThat(document.entities()).containsExactly(table);
    }

    @Test
    void arrayKeepsSourceAndChecksEveryCellBeforeAllocatingCopies() {
        VenueSceneDocument scene = scene(List.of(podium("source", 4, 4, 0)));
        VenueBatchLayout.Plan proposal = VenueBatchLayout.plan(scene,
                new Input(Mode.ARRAY, List.of("source"), null, null, null, 2, 3, 2.0, 3.0, null, null));
        assertThat(proposal.objectDelta()).isEqualTo(5);
        assertThat(proposal.seatDelta()).isZero();
        AtomicInteger id = new AtomicInteger();
        VenueSceneDocument applied = proposal.apply(scene, () -> "copy-" + id.incrementAndGet());
        assertThat(applied.entities()).hasSize(6);
        assertThat(applied.entities().get(0)).isSameAs(scene.entities().get(0));
        assertThat(applied.entities().get(5).x()).isEqualTo(8.0);
        assertThat(applied.entities().get(5).z()).isEqualTo(7.0);
        assertThatThrownBy(() -> VenueBatchLayout.plan(scene,
                new Input(Mode.ARRAY, List.of("source"), null, null, null, 2, 3, 10.0, 3.0, null, null)))
                .isInstanceOf(VenueBatchLayout.Rejected.class).hasMessageContaining("超出房间");
        assertThat(scene.entities()).hasSize(1);
    }

    @Test
    void largeArrayAndFullSelectionRespectTheSameObjectLimit() {
        VenueSceneDocument arena = new VenueSceneDocument(2, "arena", VenueSceneDocument.CoordinateSystem.Y_UP_METERS,
                VenueSceneDocument.Origin.NORTHWEST_FLOOR, new VenueSceneDocument.Room("room", "体育馆",
                400, 400, 60, new VenueSceneDocument.Source(VenueSceneDocument.SourceKind.SYNTHETIC, "测试")),
                List.of(podium("source", 4, 4, 0)), List.of());
        Input array = new Input(Mode.ARRAY, List.of("source"), null, null, null, 40, 50, 2.0, 2.0, null, null);
        VenueBatchLayout.Plan plan = VenueBatchLayout.plan(arena, array);
        assertThat(plan.items()).hasSize(1999);
        AtomicInteger id = new AtomicInteger();
        VenueSceneDocument filled = plan.apply(arena, () -> "copy-" + id.incrementAndGet());
        assertThat(filled.entities()).hasSize(2000);
        var selected = filled.entities().stream().map(Entity::entityId).toList();
        Input move = new Input(Mode.MOVE, selected, 1.0, 1.0, 0.0, null, null, null, null, null, null);
        assertThat(VenueBatchLayout.plan(filled, move).items()).hasSize(2000);

        Input oversized = new Input(Mode.ARRAY, List.of("source"), null, null, null, 40, 51, 2.0, 2.0, null, null);
        assertThatThrownBy(() -> VenueBatchLayout.plan(arena, oversized))
                .isInstanceOf(VenueBatchLayout.Rejected.class).hasMessageContaining("2000");
        assertThat(arena.entities()).hasSize(1);
    }

    @Test
    void roomTemplateReconciliationKeepsAllTwoThousandObjectIdentities() {
        VenueSceneDocument current = scene(java.util.stream.IntStream.range(0, 2000)
                .mapToObj(index -> podium("object-" + index, 4, 4, 0)).toList());
        AtomicInteger id = new AtomicInteger();
        var captured = VenueTemplateSnapshot.capture(current, VenueTemplateSnapshot.Kind.ROOM, null,
                VenueTemplateSnapshot.SourceKeys.empty(), () -> "key-" + id.incrementAndGet());
        var binding = new VenueTemplateBinding("template", 1, null, null, null, captured.sourceKeys(),
                Map.of(), Map.of(), Set.of());
        var bound = new VenueSceneDocument(current.schemaVersion(), current.sceneId(), current.coordinateSystem(),
                current.origin(), current.room(), current.entities(), current.features(), List.of(binding));

        var result = VenueTemplateReconciler.plan(bound, binding, captured.snapshot(), captured.snapshot(), 2, false,
                VenueTemplateSnapshot.SourceKeys.empty(), List.of(), () -> "new-" + id.incrementAndGet());
        assertThat(result.document().entities()).containsExactlyElementsOf(current.entities());
        assertThat(result.binding().keys().entities()).isEqualTo(captured.sourceKeys().entities());
    }

    @Test
    void batchLockUnlockAndSequentialNumberingPreserveStableIdentities() {
        VenueSceneDocument.SeatAnchor seatA = new VenueSceneDocument.SeatAnchor(
                "seat-1", "anchor-1", "ring-1", "OLD-01", 1.2, 0.0, false);
        VenueSceneDocument.SeatAnchor seatB = new VenueSceneDocument.SeatAnchor(
                "seat-2", "anchor-2", "ring-2", "OLD-02", -1.2, 0.0, false);
        Entity rightFront = new Entity("e-right", VenueSceneDocument.EntityKind.ROUND_TABLE, "旧右侧桌",
                12.0, 5.0, 0, 1.8, 1.8, 0.75, "round-v1", null, false, List.of(seatA), null);
        Entity leftFront = new Entity("e-left", VenueSceneDocument.EntityKind.ROUND_TABLE, "旧左侧桌",
                4.0, 5.1, 0, 1.8, 1.8, 0.75, "round-v1", null, false, List.of(seatB), null);
        VenueSceneDocument doc = scene(List.of(rightFront, leftFront));

        // 连续编号按空间前排左->右排序，同时完整保留 seatId 与 anchorId。
        VenueBatchLayout.Plan numbered = VenueBatchLayout.plan(doc, new Input(
                Mode.NUMBERING, List.of("e-right", "e-left"), null, null, null, null, null, null, null, null, null, "VIP", 1));
        VenueSceneDocument afterNumbering = numbered.apply(doc, () -> "unexpected-id");
        Entity updatedRight = afterNumbering.entities().get(0);
        Entity updatedLeft = afterNumbering.entities().get(1);
        assertThat(updatedLeft.name()).isEqualTo("VIP01");
        assertThat(updatedLeft.anchors().get(0).code()).isEqualTo("VIP01-01");
        assertThat(updatedLeft.anchors().get(0).seatId()).isEqualTo("seat-2");
        assertThat(updatedRight.name()).isEqualTo("VIP02");
        assertThat(updatedRight.anchors().get(0).code()).isEqualTo("VIP02-01");
        assertThat(updatedRight.anchors().get(0).seatId()).isEqualTo("seat-1");

        // 批量锁定与解锁应保持几何、席位与前缀完全不变。
        VenueBatchLayout.Plan lockPlan = VenueBatchLayout.plan(afterNumbering, new Input(
                Mode.LOCK, List.of("e-right", "e-left"), null, null, null, null, null, null, null, null, null));
        VenueSceneDocument lockedDoc = lockPlan.apply(afterNumbering, () -> "unexpected-id");
        assertThat(lockedDoc.entities()).allMatch(Entity::locked);
        assertThatThrownBy(() -> VenueBatchLayout.plan(lockedDoc, new Input(
                Mode.MOVE, List.of("e-left"), 1.0, 0.0, 0.0, null, null, null, null, null, null)))
                .isInstanceOf(VenueBatchLayout.Rejected.class).hasMessageContaining("锁定");

        VenueBatchLayout.Plan unlockPlan = VenueBatchLayout.plan(lockedDoc, new Input(
                Mode.UNLOCK, List.of("e-right", "e-left"), null, null, null, null, null, null, null, null, null));
        VenueSceneDocument unlockedDoc = unlockPlan.apply(lockedDoc, () -> "unexpected-id");
        assertThat(unlockedDoc.entities()).noneMatch(Entity::locked);
    }

    @Test
    void arcArrayPlacesRadialCopiesInsideRoomAndRejectsInvalidSweepOrBounds() {
        VenueSceneDocument scene = new VenueSceneDocument(2, "arc", VenueSceneDocument.CoordinateSystem.Y_UP_METERS,
                VenueSceneDocument.Origin.NORTHWEST_FLOOR, new VenueSceneDocument.Room("room", "弧形厅",
                40, 32, 8, new VenueSceneDocument.Source(VenueSceneDocument.SourceKind.SYNTHETIC, "测试")),
                List.of(podium("src", 20, 16, 0)), List.of());

        VenueBatchLayout.Plan plan = VenueBatchLayout.plan(scene, new Input(
                Mode.ARC_ARRAY, List.of("src"), 20.0, 12.0, 120.0, 5, null, 8.0, 120.0, null, null));
        assertThat(plan.objectDelta()).isEqualTo(5);
        AtomicInteger seq = new AtomicInteger();
        VenueSceneDocument applied = plan.apply(scene, () -> "arc-" + seq.incrementAndGet());
        assertThat(applied.entities()).hasSize(6);

        assertThatThrownBy(() -> VenueBatchLayout.plan(scene, new Input(
                Mode.ARC_ARRAY, List.of("src"), 20.0, 12.0, 0.0, 4, null, 8.0, 90.0, null, null)))
                .isInstanceOf(VenueBatchLayout.Rejected.class).hasMessageContaining("扫掠角度");
    }

    @Test
    void arrayAndCopyAutoIncrementTableNamesAndSeatCodesWithoutCollisions() {
        Entity base = new Entity("t1", EntityKind.ROUND_TABLE, "圆桌01", 4.0, 4.0, 0.0, 2.0, 2.0, 0.75,
                "round-v1", null, false, List.of(
                new VenueSceneDocument.SeatAnchor("s1", "a1", "slot-1", "B01", 1.0, 0.0, false),
                new VenueSceneDocument.SeatAnchor("s2", "a2", "slot-2", "B02", -1.0, 0.0, false)
        ), new VenueSceneDocument.SeatNumbering("B", 1));
        VenueSceneDocument scene = new VenueSceneDocument(2, "array-num", VenueSceneDocument.CoordinateSystem.Y_UP_METERS,
                VenueSceneDocument.Origin.NORTHWEST_FLOOR, new VenueSceneDocument.Room("room", "宴会厅",
                24, 16, 5, new VenueSceneDocument.Source(VenueSceneDocument.SourceKind.SYNTHETIC, "测试")),
                List.of(base), List.of());

        VenueBatchLayout.Plan plan = VenueBatchLayout.plan(scene, new Input(
                Mode.ARRAY, List.of("t1"), null, null, null, 2, 2, 5.0, 5.0, null, null));
        AtomicInteger seq = new AtomicInteger();
        VenueSceneDocument applied = plan.apply(scene, () -> "id-" + seq.incrementAndGet());
        assertThat(applied.entities()).extracting(Entity::name)
                .containsExactly("圆桌01", "圆桌02", "圆桌03", "圆桌04");
        assertThat(applied.entities().get(1).anchors()).extracting(VenueSceneDocument.SeatAnchor::code)
                .containsExactly("B03", "B04");
        assertThat(applied.entities().get(2).anchors()).extracting(VenueSceneDocument.SeatAnchor::code)
                .containsExactly("B05", "B06");
        assertThat(applied.entities().get(3).anchors()).extracting(VenueSceneDocument.SeatAnchor::code)
                .containsExactly("B07", "B08");
        assertThat(applied.entities().get(3).numbering()).isEqualTo(new VenueSceneDocument.SeatNumbering("B", 7));
    }

    @Test
    void numberingOrdersSupportRowLtrSerpentineAndCenterOut() {
        List<Entity> grid = List.of(
                podium("r1c1", 2, 3, 0), podium("r1c2", 6, 3, 0), podium("r1c3", 10, 3, 0),
                podium("r2c1", 2, 7, 0), podium("r2c2", 6, 7, 0), podium("r2c3", 10, 7, 0));
        VenueSceneDocument doc = scene(grid);
        List<String> ids = grid.stream().map(Entity::entityId).toList();

        VenueBatchLayout.Plan ltr = VenueBatchLayout.plan(doc, new Input(
                Mode.NUMBERING, ids, null, null, null, null, null, null, null, null, null,
                "T", 1, VenueBatchLayout.NumberingOrder.ROW_LTR));
        assertThat(ltr.items()).extracting(item -> item.source().entityId())
                .containsExactly("r1c1", "r1c2", "r1c3", "r2c1", "r2c2", "r2c3");

        VenueBatchLayout.Plan snake = VenueBatchLayout.plan(doc, new Input(
                Mode.NUMBERING, ids, null, null, null, null, null, null, null, null, null,
                "T", 1, VenueBatchLayout.NumberingOrder.SERPENTINE));
        assertThat(snake.items()).extracting(item -> item.source().entityId())
                .containsExactly("r1c1", "r1c2", "r1c3", "r2c3", "r2c2", "r2c1");

        VenueBatchLayout.Plan center = VenueBatchLayout.plan(doc, new Input(
                Mode.NUMBERING, ids, null, null, null, null, null, null, null, null, null,
                "T", 1, VenueBatchLayout.NumberingOrder.CENTER_OUT));
        assertThat(center.items()).extracting(item -> item.source().entityId())
                .containsExactly("r1c2", "r1c1", "r1c3", "r2c2", "r2c1", "r2c3");
    }

    private static VenueSceneDocument scene(List<Entity> entities) {
        return new VenueSceneDocument(2, "scene", VenueSceneDocument.CoordinateSystem.Y_UP_METERS,
                VenueSceneDocument.Origin.NORTHWEST_FLOOR, new VenueSceneDocument.Room("room", "会议厅",
                18, 12.5, 4.5, new VenueSceneDocument.Source(VenueSceneDocument.SourceKind.SYNTHETIC, "测试")),
                entities, List.of());
    }

    private static Entity podium(String id, double x, double z, double rotation) {
        return new Entity(id, EntityKind.PODIUM, id, x, z, rotation, .8, .6, 1.2, "podium-v1", null,
                false, List.of(), null);
    }
}
