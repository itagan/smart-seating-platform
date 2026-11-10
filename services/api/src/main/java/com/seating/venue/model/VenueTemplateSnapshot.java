package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.ChannelThreshold;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.SeatNumbering;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/**
 * 不可变的可复用几何。这里的 key 只在同一模板内标识位置、物品或槽位；
 * 草稿、人员、分配和锁定不进入可供复用的快照。坐标和尺寸为声明米，角度为弧度。
 */
public record VenueTemplateSnapshot(int schemaVersion, Kind kind, RoomSpec room,
                                    List<ObjectSpec> objects, List<FeatureSpec> features) {
    public static final int VERSION = 1;

    public enum Kind { ROOM, TABLE }

    public VenueTemplateSnapshot {
        if (schemaVersion != VERSION || kind == null || (kind == Kind.ROOM) != (room != null)) {
            throw new IllegalArgumentException("模板快照版本或类型不受支持");
        }
        objects = List.copyOf(objects);
        features = List.copyOf(features);
        if (kind == Kind.TABLE && (objects.size() != 1 || objects.get(0).kind().isEquipment() || !features.isEmpty())) {
            throw new IllegalArgumentException("桌型模板必须包含一个桌组");
        }
    }

    public record RoomSpec(String name, double width, double depth, double height, SourceKind sourceKind) {
        Room instantiate(String id, String name) {
            return new Room(id, name, width, depth, height, inheritedSource(sourceKind));
        }
    }

    public record SlotSpec(String key, String slot, String code, double x, double z) { }

    public record ObjectSpec(String key, EntityKind kind, String name, double x, double z, double rotationY,
                             double width, double depth, double height, String templateVersionId,
                             String assetVersionId, List<SlotSpec> slots, SeatNumbering numbering) {
        public ObjectSpec {
            slots = List.copyOf(slots);
        }

        /** 只有提交才分配正式 ID；同一模板复用多次互不共享实体或席位。 */
        public Entity instantiate(Supplier<String> ids, double placedX, double placedZ) {
            List<SeatAnchor> anchors = slots.stream().map(slot ->
                    new SeatAnchor(ids.get(), ids.get(), slot.slot(), slot.code(), slot.x(), slot.z(), false)).toList();
            return new Entity(ids.get(), kind, name, placedX, placedZ, rotationY, width, depth, height,
                    templateVersionId, assetVersionId, false, anchors, numbering);
        }
    }

    public record FeatureSpec(String key, FeatureKind kind, String name, double x, double z, double width,
                              double depth, SourceKind sourceKind, ChannelThreshold channelThreshold) {
        SpaceFeature instantiate(String id) {
            return new SpaceFeature(id, kind, name, x, z, width, depth, inheritedSource(sourceKind), channelThreshold);
        }
    }

    /** 仅服务端保存的来源映射。来自同一草稿的连续版本沿用存续局部键。 */
    public record SourceKeys(Map<String, String> entities, Map<String, String> seats, Map<String, String> features) {
        public SourceKeys {
            entities = Map.copyOf(entities);
            seats = Map.copyOf(seats);
            features = Map.copyOf(features);
        }

        public static SourceKeys empty() {
            return new SourceKeys(Map.of(), Map.of(), Map.of());
        }

        /** 直接来源优先；实例映射补足从固定模板复用而来的现存对象。 */
        public SourceKeys withPrevious(SourceKeys previous) {
            return new SourceKeys(overlay(entities, previous.entities), overlay(seats, previous.seats),
                    overlay(features, previous.features));
        }

        private static Map<String, String> overlay(Map<String, String> baseline, Map<String, String> previous) {
            Map<String, String> merged = new HashMap<>(baseline);
            merged.putAll(previous);
            return merged;
        }
    }

    public record Captured(VenueTemplateSnapshot snapshot, SourceKeys sourceKeys) { }

    /** 实例映射供来源追溯与以后做显式升级，不参与业务身份分配。 */
    public SourceKeys roomInstanceKeys(VenueSceneDocument document) {
        Map<String, String> entities = new HashMap<>();
        Map<String, String> seats = new HashMap<>();
        Map<String, String> areas = new HashMap<>();
        for (int i = 0; i < objects.size(); i++) {
            mapInstance(objects.get(i), document.entities().get(i), entities, seats);
        }
        for (int i = 0; i < features.size(); i++) {
            areas.put(document.features().get(i).featureId(), features.get(i).key());
        }
        return new SourceKeys(entities, seats, areas);
    }

    public SourceKeys tableInstanceKeys(Entity entity) {
        Map<String, String> entities = new HashMap<>();
        Map<String, String> seats = new HashMap<>();
        mapInstance(objects.get(0), entity, entities, seats);
        return new SourceKeys(entities, seats, Map.of());
    }

    private static void mapInstance(ObjectSpec spec, Entity entity, Map<String, String> entities, Map<String, String> seats) {
        entities.put(entity.entityId(), spec.key());
        for (int i = 0; i < spec.slots().size(); i++) {
            seats.put(entity.anchors().get(i).seatId(), spec.slots().get(i).key());
        }
    }

    /** 从服务端确认态提取形状；桌型模板使用局部原点，不携带源桌在房间的位置。 */
    public static Captured capture(VenueSceneDocument document, Kind kind, String entityId,
                                   SourceKeys previous, Supplier<String> ids) {
        List<Entity> selected = kind == Kind.ROOM ? document.entities() : List.of(document.entities().stream()
                .filter(entity -> entity.entityId().equals(entityId) && !entity.kind().isEquipment())
                .findFirst().orElseThrow(() -> new IllegalArgumentException("请选择草稿中仍存在的桌组")));
        Map<String, String> entities = new HashMap<>();
        Map<String, String> seats = new HashMap<>();
        Map<String, String> features = new HashMap<>();
        List<ObjectSpec> specs = selected.stream().map(entity -> {
            List<SlotSpec> slots = entity.anchors().stream().map(anchor ->
                    new SlotSpec(key(anchor.seatId(), previous.seats(), seats, ids),
                            anchor.slot(), anchor.code(), anchor.x(), anchor.z())).toList();
            return new ObjectSpec(key(entity.entityId(), previous.entities(), entities, ids), entity.kind(), entity.name(),
                    kind == Kind.ROOM ? entity.x() : 0, kind == Kind.ROOM ? entity.z() : 0, entity.rotationY(),
                    entity.width(), entity.depth(), entity.height(), entity.templateVersionId(), entity.assetVersionId(),
                    slots, entity.numbering());
        }).toList();
        List<FeatureSpec> areas = kind == Kind.TABLE ? List.of() : document.features().stream().map(feature ->
                new FeatureSpec(key(feature.featureId(), previous.features(), features, ids), feature.kind(), feature.name(),
                        feature.x(), feature.z(), feature.width(), feature.depth(), feature.source().kind(),
                        feature.channelThreshold())).toList();
        Room room = document.room();
        RoomSpec spec = kind == Kind.TABLE ? null
                : new RoomSpec(room.name(), room.width(), room.depth(), room.height(), room.source().kind());
        return new Captured(new VenueTemplateSnapshot(VERSION, kind, spec, specs, areas), new SourceKeys(entities, seats, features));
    }

    public VenueSceneDocument instantiateRoom(Supplier<String> ids, String name) {
        if (kind != Kind.ROOM) {
            throw new IllegalArgumentException("请选择场馆模板");
        }
        VenueSceneDocument document = new VenueSceneDocument(VenueSceneDocument.CURRENT_VERSION, ids.get(),
                VenueSceneDocument.CoordinateSystem.Y_UP_METERS, VenueSceneDocument.Origin.NORTHWEST_FLOOR,
                room.instantiate(ids.get(), name),
                objects.stream().map(object -> object.instantiate(ids, object.x(), object.z())).toList(),
                features.stream().map(feature -> feature.instantiate(ids.get())).toList());
        VenueSceneValidator.validate(document);
        return document;
    }

    public int seatCount() {
        return objects.stream().mapToInt(object -> object.slots().size()).sum();
    }

    private static String key(String sourceId, Map<String, String> previous, Map<String, String> next, Supplier<String> ids) {
        String existing = previous.get(sourceId);
        String key = existing == null ? ids.get() : existing;
        next.put(sourceId, key);
        return key;
    }

    private static Source inheritedSource(SourceKind kind) {
        return kind == SourceKind.SYNTHETIC ? new Source(SourceKind.SYNTHETIC, "从合成尺寸模板复用")
                : new Source(SourceKind.USER_UNVERIFIED, "从模板复用，现场尺寸仍需核验");
    }
}
