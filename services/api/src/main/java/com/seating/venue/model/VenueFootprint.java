package com.seating.venue.model;

import java.util.List;

/** Conservative room-edge check shared by initial placement and object transforms. */
public final class VenueFootprint {
    private static final double SEAT_HALF = 0.25;
    private static final double SEAT_HEIGHT = 0.9;
    // Floating-point tolerance for a mathematically exact boundary; in metres.
    private static final double EPSILON = 1e-9;

    private VenueFootprint() { }

    public record SeatPoint(double x, double z) { }

    /** World centre in metres, right-handed yaw about +Y in radians; seats are local. */
    public static boolean fits(VenueSceneDocument.Room room, double width, double depth, double height,
                               List<SeatPoint> seats, double x, double z, double yaw) {
        if (!Double.isFinite(x) || !Double.isFinite(z) || !Double.isFinite(yaw)
                || Math.max(height, seats.isEmpty() ? 0 : SEAT_HEIGHT) > room.height()) {
            return false;
        }
        double cos = Math.cos(yaw);
        double sin = Math.sin(yaw);
        double halfX = (Math.abs(cos) * width + Math.abs(sin) * depth) / 2;
        double halfZ = (Math.abs(sin) * width + Math.abs(cos) * depth) / 2;
        if (!inside(room, x, z, halfX, halfZ)) {
            return false;
        }
        double seatHalf = (Math.abs(cos) + Math.abs(sin)) * SEAT_HALF;
        return seats.stream().allMatch(seat -> inside(room,
                x + cos * seat.x() + sin * seat.z(),
                z - sin * seat.x() + cos * seat.z(), seatHalf, seatHalf));
    }

    private static boolean inside(VenueSceneDocument.Room room, double x, double z, double halfX, double halfZ) {
        return x - halfX >= -EPSILON && x + halfX <= room.width() + EPSILON
                && z - halfZ >= -EPSILON && z + halfZ <= room.depth() + EPSILON;
    }
}
