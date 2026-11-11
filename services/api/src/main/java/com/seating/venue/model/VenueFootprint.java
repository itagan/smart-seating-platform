package com.seating.venue.model;

import java.util.List;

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

    /** World centre in metres, right-handed yaw about +Y in radians; seats are local. */
    public static boolean fits(VenueSceneDocument.Room room, double width, double depth, double height,
                               List<SeatPoint> seats, double x, double z, double yaw) {
        if (!Double.isFinite(x) || !Double.isFinite(z) || !Double.isFinite(yaw)
                || Math.max(height, seats.isEmpty() ? 0 : SEAT_HEIGHT) > room.height()) {
            return false;
        }
        Bounds bounds = bounds(width, depth, seats, x, z, yaw);
        return bounds.minX() >= -EPSILON && bounds.maxX() <= room.width() + EPSILON
                && bounds.minZ() >= -EPSILON && bounds.maxZ() <= room.depth() + EPSILON;
    }

    /** Exact rectangular proxies used for both room bounds and leading-edge alignment. */
    public static Bounds bounds(double width, double depth, List<SeatPoint> seats, double x, double z, double yaw) {
        double cos = Math.cos(yaw);
        double sin = Math.sin(yaw);
        double halfX = (Math.abs(cos) * width + Math.abs(sin) * depth) / 2;
        double halfZ = (Math.abs(sin) * width + Math.abs(cos) * depth) / 2;
        double minX = x - halfX;
        double maxX = x + halfX;
        double minZ = z - halfZ;
        double maxZ = z + halfZ;
        double seatHalf = (Math.abs(cos) + Math.abs(sin)) * SEAT_HALF;
        for (SeatPoint seat : seats) {
            double sx = x + cos * seat.x() + sin * seat.z();
            double sz = z - sin * seat.x() + cos * seat.z();
            minX = Math.min(minX, sx - seatHalf);
            maxX = Math.max(maxX, sx + seatHalf);
            minZ = Math.min(minZ, sz - seatHalf);
            maxZ = Math.max(maxZ, sz + seatHalf);
        }
        return new Bounds(minX, maxX, minZ, maxZ);
    }
}
