package com.seating.venue.model;

import com.seating.venue.model.VenueFootprint.Bounds;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import java.util.ArrayList;
import java.util.List;
import java.util.function.IntConsumer;

/** 平层四邻接网格代理。它只判断已采样入口到分区，不证明连续净宽或无障碍通行。 */
final class VenueReachability {
    static final double STEP = 0.25;
    private final Room room;
    private final int columns;
    private final int rows;
    private final boolean[] blocked;
    private final boolean[] reached;
    private final int[] queue;
    private int tail;

    record Result(SpaceFeature zone, boolean sampled, boolean reachable) { }
    record Analysis(boolean entrancesSampled, List<Result> zones) { }

    private VenueReachability(Room room, List<Bounds> blockers) {
        this.room = room;
        columns = (int) Math.ceil(room.width() / STEP);
        rows = (int) Math.ceil(room.depth() / STEP);
        // 房间契约上限为 200×200 米，固定网格最多 640000 格，不允许不受控分配。
        if (columns < 1 || rows < 1 || (long) columns * rows > 640000) {
            throw new IllegalArgumentException("超出当前网格计算范围");
        }
        blocked = new boolean[columns * rows];
        reached = new boolean[blocked.length];
        queue = new int[blocked.length];
        for (Bounds bounds : blockers) forEachCell(bounds, cell -> blocked[cell] = true);
    }

    static Analysis analyze(Room room, List<Bounds> blockers, List<SpaceFeature> entrances, List<SpaceFeature> zones) {
        VenueReachability grid = new VenueReachability(room, blockers);
        boolean sampled = true;
        for (SpaceFeature entrance : entrances) {
            if (grid.forEachCell(VenueSpatialChecks.bounds(entrance), grid::visit) == 0) sampled = false;
        }
        for (int head = 0; head < grid.tail; head++) {
            int cell = grid.queue[head], x = cell % grid.columns, z = cell / grid.columns;
            if (x > 0) grid.visit(cell - 1);
            if (x + 1 < grid.columns) grid.visit(cell + 1);
            if (z > 0) grid.visit(cell - grid.columns);
            if (z + 1 < grid.rows) grid.visit(cell + grid.columns);
        }
        List<Result> results = new ArrayList<>();
        for (SpaceFeature zone : zones) {
            boolean[] connected = {false};
            int samples = grid.forEachCell(VenueSpatialChecks.bounds(zone), cell -> connected[0] |= grid.reached[cell]);
            results.add(new Result(zone, samples > 0, connected[0]));
        }
        return new Analysis(sampled, List.copyOf(results));
    }

    private void visit(int cell) {
        if (!blocked[cell] && !reached[cell]) {
            reached[cell] = true;
            queue[tail++] = cell;
        }
    }

    /** 只遍历包围盒覆盖范围；中心取样对细于网格的目标保守返回未采样。 */
    private int forEachCell(Bounds bounds, IntConsumer action) {
        int samples = 0;
        int minX = Math.max(0, (int) Math.floor(bounds.minX() / STEP));
        int maxX = Math.min(columns - 1, (int) Math.floor(bounds.maxX() / STEP));
        int minZ = Math.max(0, (int) Math.floor(bounds.minZ() / STEP));
        int maxZ = Math.min(rows - 1, (int) Math.floor(bounds.maxZ() / STEP));
        for (int z = minZ; z <= maxZ; z++) for (int x = minX; x <= maxX; x++) {
            double px = Math.min(room.width() - 0.01, (x + 0.5) * STEP);
            double pz = Math.min(room.depth() - 0.01, (z + 0.5) * STEP);
            if (px >= bounds.minX() && px <= bounds.maxX() && pz >= bounds.minZ() && pz <= bounds.maxZ()) {
                action.accept(z * columns + x);
                samples++;
            }
        }
        return samples;
    }
}
