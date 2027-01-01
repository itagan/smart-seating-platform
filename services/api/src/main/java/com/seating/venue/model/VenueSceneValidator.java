package com.seating.venue.model;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** Validates the document envelope and stable references, not placement or safety policies. */
public final class VenueSceneValidator {
    private static final Pattern STABLE_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,63}");

    private VenueSceneValidator() { }

    public static void validate(VenueSceneDocument document) {
        require(document != null, "document is required");
        require(document.schemaVersion() == VenueSceneDocument.CURRENT_VERSION, "unsupported document schema version");
        id(document.sceneId(), "sceneId");
        require(document.coordinateSystem() == VenueSceneDocument.CoordinateSystem.Y_UP_METERS
                && document.origin() == VenueSceneDocument.Origin.NORTHWEST_FLOOR, "unsupported coordinates");
        validateRoom(document.room());

        require(document.entities().size() <= VenueBatchLayout.MAX_OBJECTS, "too many entities");
        Set<String> entityIds = new HashSet<>();
        Set<String> seatIds = new HashSet<>();
        Set<String> anchorIds = new HashSet<>();
        for (VenueSceneDocument.Entity entity : document.entities()) {
            unique(entityIds, entity.entityId(), "entityId");
            validateEntity(entity, seatIds, anchorIds);
        }
        Set<String> featureIds = new HashSet<>();
        for (VenueSceneDocument.SpaceFeature feature : document.features()) {
            unique(featureIds, feature.featureId(), "featureId");
            validateFeature(feature);
        }
        if (document.templateBindings() != null) validateBindings(document, entityIds);
    }

    /** 草稿可保留被本地删除的场馆来源键，但独立桌型绑定必须仍指向当前实例。 */
    private static void validateBindings(VenueSceneDocument document, Set<String> entities) {
        Set<String> targets = new HashSet<>();
        Set<String> ownedEntities = new HashSet<>();
        boolean hasRoomBinding = false;
        for (VenueTemplateBinding binding : document.templateBindings()) {
            id(binding.templateId(), "template binding");
            if (binding.roomBinding()) {
                require(!hasRoomBinding, "duplicate room template binding");
                hasRoomBinding = true;
            } else {
                id(binding.targetEntityId(), "template target");
                require(entities.contains(binding.targetEntityId()) && binding.keys().entities().size() == 1
                        && binding.keys().entities().containsKey(binding.targetEntityId()), "invalid table template target");
                require(targets.add(binding.targetEntityId()), "duplicate table template target");
            }
            for (String entityId : binding.keys().entities().keySet()) {
                unique(ownedEntities, entityId, "template entity");
            }
            require(binding.keys().seats().keySet().containsAll(binding.anchorIds().keySet())
                    && binding.keys().entities().keySet().containsAll(binding.overrides().keySet()), "invalid template override references");
        }
    }

    private static void validateRoom(VenueSceneDocument.Room room) {
        require(room != null, "room is required");
        id(room.roomId(), "roomId");
        text(room.name(), 80, "room name");
        range(room.width(), 1, 400, "room width");
        range(room.depth(), 1, 400, "room depth");
        range(room.height(), 1, 60, "room height");
        source(room.source());
    }

    private static void validateEntity(VenueSceneDocument.Entity entity, Set<String> seatIds, Set<String> anchorIds) {
        if (entity.numbering() != null) {
            require(entity.kind() != null && !entity.kind().isEquipment()
                    && VenueTableLayout.supports(entity.kind()) && VenueTableLayout.validNumbering(
                    entity.numbering().prefix(), entity.numbering().start()), "invalid table numbering");
        }
        require(entity.kind() != null, "entity kind is required");
        text(entity.name(), 80, "entity name");
        finite(entity.x(), "entity x");
        finite(entity.z(), "entity z");
        range(entity.rotationY(), -Math.PI, Math.PI, "entity rotationY");
        positive(entity.width(), "entity width");
        positive(entity.depth(), "entity depth");
        positive(entity.height(), "entity height");
        id(entity.templateVersionId(), "templateVersionId");
        if (entity.assetVersionId() != null) {
            id(entity.assetVersionId(), "assetVersionId");
        }
        require(!entity.kind().isEquipment() || entity.anchors().isEmpty(), "equipment cannot contain business seats");
        Set<String> slots = new HashSet<>();
        for (VenueSceneDocument.SeatAnchor anchor : entity.anchors()) {
            unique(seatIds, anchor.seatId(), "seatId");
            unique(anchorIds, anchor.anchorId(), "anchorId");
            text(anchor.slot(), 64, "anchor slot");
            require(slots.add(anchor.slot()), "duplicate slot within entity");
            text(anchor.code(), 32, "seat code");
            finite(anchor.x(), "anchor x");
            finite(anchor.z(), "anchor z");
        }
    }

    private static void validateFeature(VenueSceneDocument.SpaceFeature feature) {
        require(feature.kind() != null, "feature kind is required");
        text(feature.name(), 40, "feature name");
        finite(feature.x(), "feature x");
        finite(feature.z(), "feature z");
        positive(feature.width(), "feature width");
        positive(feature.depth(), "feature depth");
        source(feature.source());
        VenueSceneDocument.ChannelThreshold threshold = feature.channelThreshold();
        if (threshold != null) {
            require(feature.kind() == VenueSceneDocument.FeatureKind.CHANNEL, "threshold only applies to channels");
            positive(threshold.minimumWidth(), "channel minimumWidth");
            text(threshold.sourceDetail(), 120, "channel threshold source");
        }
        /* 可选多边形轮廓校验：至少 3 个有限坐标点，且不可为空列表。 */
        List<VenueSceneDocument.Point3D> outline = feature.outline();
        if (outline != null) {
            require(outline.size() >= 3, "feature outline requires at least 3 points");
            for (VenueSceneDocument.Point3D point : outline) {
                require(point != null, "feature outline point is required");
                finite(point.x(), "feature outline x");
                finite(point.y(), "feature outline y");
                finite(point.z(), "feature outline z");
            }
        }
        /* 可选绘制样式校验：透明度限定在 [0, 1]，线宽与虚线参数为有限非负数。 */
        VenueSceneDocument.FeatureStyle style = feature.style();
        if (style != null) {
            if (style.fillAlpha() != null) {
                range(style.fillAlpha(), 0.0, 1.0, "feature style fillAlpha");
            }
            if (style.strokeWidth() != null) {
                finite(style.strokeWidth(), "feature style strokeWidth");
                require(style.strokeWidth() >= 0.0, "feature style strokeWidth must be non-negative");
            }
            if (style.dashPx() != null) {
                finite(style.dashPx(), "feature style dashPx");
                require(style.dashPx() >= 0.0, "feature style dashPx must be non-negative");
            }
            if (style.gapPx() != null) {
                finite(style.gapPx(), "feature style gapPx");
                require(style.gapPx() >= 0.0, "feature style gapPx must be non-negative");
            }
        }
    }

    private static void source(VenueSceneDocument.Source source) {
        require(source != null && source.kind() != null, "dimension source is required");
        text(source.detail(), 240, "source detail");
    }

    private static void unique(Set<String> seen, String value, String field) {
        id(value, field);
        require(seen.add(value), "duplicate " + field);
    }

    private static void id(String value, String field) {
        require(value != null && STABLE_ID.matcher(value).matches(), "invalid " + field);
    }

    private static void text(String value, int limit, String field) {
        require(value != null && !value.isBlank()
                && value.codePointCount(0, value.length()) <= limit, "invalid " + field);
    }

    private static void finite(double value, String field) {
        require(Double.isFinite(value), "nonfinite " + field);
    }

    private static void positive(double value, String field) {
        require(Double.isFinite(value) && value > 0, "invalid " + field);
    }

    private static void range(double value, double min, double max, String field) {
        require(Double.isFinite(value) && value >= min && value <= max, "invalid " + field);
    }

    private static void require(boolean valid, String message) {
        if (!valid) {
            throw new IllegalArgumentException(message);
        }
    }
}
