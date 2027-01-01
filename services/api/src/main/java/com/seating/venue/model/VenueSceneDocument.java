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

    /**
     * 空间要素世界米制三维点（Y 向上，XZ 为平面坐标）。
     * 用于多边形参考区轮廓点列（REQ-020）。
     */
    public record Point3D(double x, double y, double z) { }

    /**
     * 空间要素可选绘制样式（与 Venue Engine SDK 0.48 SpatialFeatureStyle 对齐）。
     * 字段均为可空，未设置时由渲染端回退默认样式，避免破坏历史矩形要素 JSON 结构。
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record FeatureStyle(
            String fill, Double fillAlpha, String stroke, Double strokeWidth,
            Boolean dashed, Double dashPx, Double gapPx) { }

    /**
     * 空间要素。新增 outline / style / showLabel / locked 均为可选字段（NON_NULL 序列化），
     * 保留 9 参数兼容构造，确保旧矩形数据无损读写且不触发自动迁移。
     */
    public record SpaceFeature(
            String featureId, FeatureKind kind, String name, double x, double z,
            double width, double depth, Source source, ChannelThreshold channelThreshold,
            @JsonInclude(JsonInclude.Include.NON_NULL) List<Point3D> outline,
            @JsonInclude(JsonInclude.Include.NON_NULL) FeatureStyle style,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean showLabel,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean locked) {
        public SpaceFeature {
            /* 若提供轮廓点列则复制为不可变列表，防止外部修改破坏快照一致性。 */
            outline = outline == null ? null : List.copyOf(outline);
        }

        public SpaceFeature(
                String featureId, FeatureKind kind, String name, double x, double z,
                double width, double depth, Source source, ChannelThreshold channelThreshold) {
            this(featureId, kind, name, x, z, width, depth, source, channelThreshold, null, null, null, null);
        }
    }

    public record ChannelThreshold(double minimumWidth, String sourceDetail) { }
}
