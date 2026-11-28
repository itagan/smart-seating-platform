package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;

import java.util.List;
import java.util.function.ToDoubleFunction;

/** Conservative room-edge check shared by initial placement and object transforms. */
public final class VenueFootprint {
    private static final double SEAT_HALF = 0.25;
    // 空间检查与编辑边界共用同一座椅高度代理，不能各自猜测高度。
    static final double SEAT_HEIGHT = 0.9;
    // Floating-point tolerance for a mathematically exact boundary; in metres.
    private static final double EPSILON = 1e-9;

    private VenueFootprint() { }

    public record SeatPoint(double x, double z) { }

    public record Bounds(double minX, double maxX, double minZ, double maxZ) { }

    /**
     * 校验候选位姿的完整占地，包含桌体及其局部席位坐标，不修改已确认物品。
     * 阵列和批量移动直接读取来源席位，避免为每个候选重复构造坐标列表。
     */
    public static boolean fits(Room room, Entity entity, double x, double z, double yaw) {
        return fits(room, entity.width(), entity.depth(), entity.height(), entity.anchors(),
                SeatAnchor::x, SeatAnchor::z, x, z, yaw);
    }

    /**
     * 校验目录或配置候选的边界。世界坐标以米为单位，朝向为绕正 Y 轴的右手弧度。
     */
    public static boolean fits(Room room, double width, double depth, double height,
                               List<SeatPoint> seats, double x, double z, double yaw) {
        return fits(room, width, depth, height, seats, SeatPoint::x, SeatPoint::z, x, z, yaw);
    }

    private static <T> boolean fits(Room room, double width, double depth, double height, List<T> seats,
                                    ToDoubleFunction<T> localX, ToDoubleFunction<T> localZ,
                                    double x, double z, double yaw) {
        if (!Double.isFinite(x) || !Double.isFinite(z) || !Double.isFinite(yaw)
                || Math.max(height, seats.isEmpty() ? 0 : SEAT_HEIGHT) > room.height()) {
            return false;
        }
        Bounds bounds = bounds(width, depth, seats, localX, localZ, x, z, yaw);
        return bounds.minX() >= -EPSILON && bounds.maxX() <= room.width() + EPSILON
                && bounds.minZ() >= -EPSILON && bounds.maxZ() <= room.depth() + EPSILON;
    }

    /**
     * 读取已确认物品的占地，供对齐、等距分布和空间检查共用。
     */
    static Bounds bounds(Entity entity) {
        return bounds(entity.width(), entity.depth(), entity.anchors(), SeatAnchor::x, SeatAnchor::z,
                entity.x(), entity.z(), entity.rotationY());
    }

    /**
     * 计算桌体和席位矩形代理的联合边界。
     */
    public static Bounds bounds(double width, double depth, List<SeatPoint> seats, double x, double z, double yaw) {
        return bounds(width, depth, seats, SeatPoint::x, SeatPoint::z, x, z, yaw);
    }

    private static <T> Bounds bounds(double width, double depth, List<T> seats,
                                     ToDoubleFunction<T> localX, ToDoubleFunction<T> localZ,
                                     double x, double z, double yaw) {
        double cos = Math.cos(yaw);
        double sin = Math.sin(yaw);
        double halfX = (Math.abs(cos) * width + Math.abs(sin) * depth) / 2;
        double halfZ = (Math.abs(sin) * width + Math.abs(cos) * depth) / 2;
        double minX = x - halfX;
        double maxX = x + halfX;
        double minZ = z - halfZ;
        double maxZ = z + halfZ;
        double seatHalf = (Math.abs(cos) + Math.abs(sin)) * SEAT_HALF;
        for (T seat : seats) {
            double seatX = localX.applyAsDouble(seat);
            double seatZ = localZ.applyAsDouble(seat);
            double sx = x + cos * seatX + sin * seatZ;
            double sz = z - sin * seatX + cos * seatZ;
            minX = Math.min(minX, sx - seatHalf);
            maxX = Math.max(maxX, sx + seatHalf);
            minZ = Math.min(minZ, sz - seatHalf);
            maxZ = Math.max(maxZ, sz + seatHalf);
        }
        return new Bounds(minX, maxX, minZ, maxZ);
    }
}
