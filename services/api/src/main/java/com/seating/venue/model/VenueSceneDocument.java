package com.seating.venue.model;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

/** Persisted layout facts. Revision, permissions and assignments are owned by the draft aggregate. */
public record VenueSceneDocument(
        int schemaVersion,
        String sceneId,
        CoordinateSystem coordinateSystem,
        Origin origin,
        Room room,
        List<Entity> entities,
        List<SpaceFeature> features,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<VenueTemplateBinding> templateBindings) {

    public static final int CURRENT_VERSION = 2;

    public VenueSceneDocument {
        entities = List.copyOf(entities);
        features = List.copyOf(features);
        templateBindings = templateBindings == null ? null : List.copyOf(templateBindings);
    }

    public VenueSceneDocument(int schemaVersion, String sceneId, CoordinateSystem coordinateSystem, Origin origin,
                              Room room, List<Entity> entities, List<SpaceFeature> features) {
        this(schemaVersion, sceneId, coordinateSystem, origin, room, entities, features, null);
    }

    /** null 表示旧文档尚未写入来源状态；空列表表示已记录且确实没有活跃来源。 */
    public VenueSceneDocument withBindings(List<VenueTemplateBinding> bindings) {
        return new VenueSceneDocument(schemaVersion, sceneId, coordinateSystem, origin, room, entities, features, bindings);
    }

    public static VenueSceneDocument empty(String sceneId, Room room) {
        VenueSceneDocument document = new VenueSceneDocument(
                CURRENT_VERSION, sceneId, CoordinateSystem.Y_UP_METERS,
                Origin.NORTHWEST_FLOOR, room, List.of(), List.of());
        VenueSceneValidator.validate(document);
        return document;
    }

    public enum CoordinateSystem { Y_UP_METERS }
    public enum Origin { NORTHWEST_FLOOR }
    public enum SourceKind { SYNTHETIC, USER_UNVERIFIED, SURVEYED }

    public enum EntityKind {
        ROUND_TABLE, LONG_TABLE, U_SHAPE, CLASSROOM, THEATER, STAGE, SCREEN, PODIUM,
        VIP_SOFA, AV_BOOTH, CAMERA_SPOT, RECEPTION_DESK;

        public boolean isEquipment() {
            return this == STAGE || this == SCREEN || this == PODIUM
                    || this == AV_BOOTH || this == CAMERA_SPOT || this == RECEPTION_DESK;
        }
    }

    public enum FeatureKind { ZONE, ENTRANCE, COLUMN, NO_PLACEMENT, CHANNEL, EMERGENCY_EXIT }

    public record Source(SourceKind kind, String detail) { }

    public record Room(String roomId, String name, double width, double depth, double height, Source source) { }

    /** Positions in metres and rotation around +Y in radians. Anchors use entity-local metres. */
    public record Entity(
            String entityId, EntityKind kind, String name, double x, double z, double rotationY,
            double width, double depth, double height, String templateVersionId,
            String assetVersionId, boolean locked, List<SeatAnchor> anchors,
            @JsonInclude(JsonInclude.Include.NON_NULL) SeatNumbering numbering) {
        public Entity {
            anchors = List.copyOf(anchors);
        }
    }

    /** Optional authoring inputs; codes are labels and do not substitute for seat or anchor IDs. */
    public record SeatNumbering(String prefix, int start) { }

    public record SeatAnchor(String seatId, String anchorId, String slot, String code,
                             double x, double z, boolean locked) { }

    public record SpaceFeature(
            String featureId, FeatureKind kind, String name, double x, double z,
            double width, double depth, Source source, ChannelThreshold channelThreshold) { }

    public record ChannelThreshold(double minimumWidth, String sourceDetail) { }
}
