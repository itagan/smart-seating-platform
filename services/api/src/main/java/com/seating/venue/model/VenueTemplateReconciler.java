package com.seating.venue.model;

import com.seating.venue.model.VenueFootprint.SeatPoint;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import com.seating.venue.model.VenueTemplateBinding.Field;
import com.seating.venue.model.VenueTemplateSnapshot.FeatureSpec;
import com.seating.venue.model.VenueTemplateSnapshot.ObjectSpec;
import com.seating.venue.model.VenueTemplateSnapshot.SlotSpec;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.stream.Collectors;

/** 在副本上应用固定来源，先计算最终配置，再检查保护与范围；没有任何持久化副作用。 */
public final class VenueTemplateReconciler {
    private VenueTemplateReconciler() { }

    public record Identities(SourceKeys keys, Map<String, String> anchorIds) { }

    public record Plan(VenueSceneDocument document, VenueTemplateBinding binding, int adoptedCount) { }

    public static final class Rejected extends RuntimeException {
        private final String code;

        private Rejected(String code, String message) {
            super(message);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    public static Plan plan(VenueSceneDocument current, VenueTemplateBinding binding, VenueTemplateSnapshot fixed,
                            VenueTemplateSnapshot target, int version, boolean reset, SourceKeys adoption,
                            List<Identities> reservations, Supplier<String> ids) {
        IdentityPool pool = new IdentityPool(binding, reservations, ids);
        Map<String, Entity> entities = index(current.entities(), Entity::entityId);
        Map<String, SpaceFeature> features = index(current.features(), SpaceFeature::featureId);
        Map<String, ObjectSpec> oldSpecs = index(fixed.objects(), ObjectSpec::key);
        Map<String, String> fixedEntities = invert(binding.keys().entities());
        Map<String, String> sourceEntities = invert(adoption.entities());
        Map<String, String> targetEntities = new HashMap<>();
        Map<String, String> targetSeats = new HashMap<>();
        Map<String, String> targetAnchors = new HashMap<>();
        Map<String, String> targetFeatures = new HashMap<>();
        Map<String, Set<Field>> overrides = new HashMap<>();
        Set<String> adopted = new HashSet<>();
        Set<String> targetKeys = target.objects().stream().map(ObjectSpec::key).collect(Collectors.toSet());

        if (binding.roomBinding()) {
            // 只删除旧来源的实体；活动自行添加的物品由现有草稿继续管理。
            for (String oldKey : oldSpecs.keySet()) {
                if (targetKeys.contains(oldKey)) continue;
                String id = fixedEntities.get(oldKey);
                if (id == null || !entities.containsKey(id)) continue;
                if (!binding.fields(id).isEmpty()) {
                    throw rejected("TEMPLATE_OVERRIDE_REMOVAL", "新版将移除有本地覆盖的物品，请先恢复固定来源：" + entities.get(id).name());
                }
                entities.remove(id);
            }
        }

        for (ObjectSpec spec : target.objects()) {
            ObjectSpec oldSpec = binding.roomBinding() ? oldSpecs.get(spec.key()) : fixed.objects().get(0);
            String existingId = binding.roomBinding() ? fixedEntities.get(spec.key()) : binding.targetEntityId();
            String adoptId = oldSpec == null ? sourceEntities.get(spec.key()) : null;
            boolean adopting = adoptId != null && entities.containsKey(adoptId)
                    && !binding.keys().entities().containsKey(adoptId);
            String entityId = existingId != null ? existingId : adopting ? adoptId : pool.entity(spec.key());
            Entity currentEntity = entities.get(entityId);
            if (existingId == null && currentEntity != null && !adopting) {
                throw rejected("TEMPLATE_ID_CONFLICT", "模板物品身份与当前布置冲突，请重新加载草稿");
            }
            if (currentEntity != null && currentEntity.kind() != spec.kind()) {
                throw rejected("TEMPLATE_KIND_MISMATCH", "模板新版不能替换物品类型：" + currentEntity.name());
            }
            Set<Field> fields = reset ? Set.of() : binding.fields(entityId);
            if (adopting) {
                adopted.add(entityId);
                fields = Set.of(Field.NAME, Field.POSITION, Field.ROTATION, Field.CONFIGURATION);
            }
            if (!fields.isEmpty()) overrides.put(entityId, fields);
            targetEntities.put(entityId, spec.key());
            if (fields.contains(Field.REMOVED)) continue;
            boolean remapSemanticSlots = !binding.roomBinding() && !oldSpec.key().equals(spec.key());
            Entity planned = mergeEntity(spec, currentEntity, entityId, binding, fields, adopting ? adoption : binding.keys(),
                    remapSemanticSlots, pool, targetSeats, targetAnchors);
            entities.put(entityId, planned);
        }

        Room room = current.room();
        Set<Field> roomOverrides = reset ? Set.of() : binding.roomOverrides();
        if (binding.roomBinding()) {
            Room preferred = target.room().instantiate(room.roomId(), target.room().name());
            boolean keepSize = roomOverrides.contains(Field.ROOM_SIZE);
            room = new Room(room.roomId(), roomOverrides.contains(Field.ROOM_NAME) ? room.name() : preferred.name(),
                    keepSize ? room.width() : preferred.width(), keepSize ? room.depth() : preferred.depth(),
                    keepSize ? room.height() : preferred.height(),
                    roomOverrides.contains(Field.ROOM_SOURCE) ? room.source() : preferred.source());
            reconcileFeatures(fixed, target, binding, adoption, pool, features, targetFeatures);
        }
        verifyLayout(current, room, entities, features);
        SourceKeys keys = new SourceKeys(targetEntities, targetSeats, targetFeatures);
        VenueTemplateBinding nextBinding = new VenueTemplateBinding(binding.templateId(), version, binding.targetEntityId(),
                binding.placementX(), binding.placementZ(), keys, targetAnchors, overrides, roomOverrides);
        List<VenueTemplateBinding> nextBindings = new ArrayList<>();
        for (VenueTemplateBinding item : current.templateBindings()) {
            if (item.equals(binding)) {
                nextBindings.add(nextBinding);
            } else if (!adopted.contains(item.targetEntityId())) {
                nextBindings.add(item);
            }
        }
        VenueSceneDocument result = new VenueSceneDocument(current.schemaVersion(), current.sceneId(), current.coordinateSystem(),
                current.origin(), room, List.copyOf(entities.values()), List.copyOf(features.values()), nextBindings);
        VenueSceneValidator.validate(result);
        return new Plan(result, nextBinding, adopted.size());
    }

    private static Entity mergeEntity(ObjectSpec spec, Entity current, String entityId, VenueTemplateBinding binding,
                                      Set<Field> fields, SourceKeys currentKeys, boolean matchSlots, IdentityPool pool,
                                      Map<String, String> targetSeats, Map<String, String> targetAnchors) {
        boolean keepConfiguration = current != null && fields.contains(Field.CONFIGURATION);
        List<SeatAnchor> anchors = mergeSeats(spec, current, currentKeys, matchSlots, keepConfiguration, pool, targetSeats, targetAnchors);
        double x = binding.roomBinding() ? spec.x() : binding.placementX();
        double z = binding.roomBinding() ? spec.z() : binding.placementZ();
        // 桌型升级只更新定义，落点始终由实例决定；恢复才回到原放置位置。
        if (current != null && fields.contains(Field.POSITION)) {
            x = current.x();
            z = current.z();
        }
        return new Entity(entityId, spec.kind(), current != null && fields.contains(Field.NAME) ? current.name() : spec.name(),
                x, z, current != null && fields.contains(Field.ROTATION) ? current.rotationY() : spec.rotationY(),
                keepConfiguration ? current.width() : spec.width(), keepConfiguration ? current.depth() : spec.depth(),
                keepConfiguration ? current.height() : spec.height(),
                keepConfiguration ? current.templateVersionId() : spec.templateVersionId(),
                keepConfiguration ? current.assetVersionId() : spec.assetVersionId(), current != null && current.locked(), anchors,
                keepConfiguration ? current.numbering() : spec.numbering());
    }

    private static List<SeatAnchor> mergeSeats(ObjectSpec spec, Entity current, SourceKeys currentKeys, boolean matchSlots,
                                              boolean keepConfiguration, IdentityPool pool, Map<String, String> targetSeats,
                                              Map<String, String> targetAnchors) {
        Map<String, SeatAnchor> live = current == null ? Map.of() : index(current.anchors(), SeatAnchor::seatId);
        Map<String, SeatAnchor> bySlot = current == null ? Map.of() : index(current.anchors(), SeatAnchor::slot);
        Map<String, String> localToSeat = invert(currentKeys.seats());
        List<SeatAnchor> result = new ArrayList<>();
        for (SlotSpec slot : spec.slots()) {
            SeatAnchor retained = live.get(localToSeat.getOrDefault(slot.key(), ""));
            if (retained == null && matchSlots) retained = bySlot.get(slot.slot());
            SeatIds reserved = pool.reservedSeat(slot.key());
            if (retained == null && reserved != null) retained = live.get(reserved.seatId());
            if (keepConfiguration && retained == null) continue;
            SeatIds identity = retained == null ? pool.seat(slot.key()) : new SeatIds(retained.seatId(), retained.anchorId());
            targetSeats.put(identity.seatId(), slot.key());
            targetAnchors.put(identity.seatId(), identity.anchorId());
            if (!keepConfiguration) {
                result.add(new SeatAnchor(identity.seatId(), identity.anchorId(), slot.slot(), slot.code(), slot.x(), slot.z(),
                        retained != null && retained.locked()));
            }
        }
        return keepConfiguration ? current.anchors() : result;
    }

    private static void reconcileFeatures(VenueTemplateSnapshot fixed, VenueTemplateSnapshot target, VenueTemplateBinding binding,
                                          SourceKeys adoption, IdentityPool pool, Map<String, SpaceFeature> features,
                                          Map<String, String> keys) {
        Map<String, String> sourceIds = invert(binding.keys().features());
        Map<String, String> adoptIds = invert(adoption.features());
        Set<String> desired = target.features().stream().map(FeatureSpec::key).collect(Collectors.toSet());
        for (FeatureSpec old : fixed.features()) {
            if (!desired.contains(old.key())) features.remove(sourceIds.get(old.key()));
        }
        for (FeatureSpec spec : target.features()) {
            String id = sourceIds.get(spec.key());
            if (id == null) {
                id = adoptIds.get(spec.key());
                if (id == null || !features.containsKey(id)) id = pool.feature(spec.key());
            }
            features.put(id, spec.instantiate(id));
            keys.put(id, spec.key());
        }
    }

    private static void verifyLayout(VenueSceneDocument current, Room room, Map<String, Entity> entities,
                                     Map<String, SpaceFeature> features) {
        if (entities.size() > VenueBatchLayout.MAX_OBJECTS) {
            throw rejected("OBJECT_LIMIT_REACHED", "变更后的草稿超过 200 件物品");
        }
        for (Entity original : current.entities()) {
            Entity next = entities.get(original.entityId());
            if (original.locked() && !original.equals(next)) {
                throw rejected("OBJECT_LOCKED", "物品已锁定，不能应用模板变更：" + original.name());
            }
            Map<String, SeatAnchor> nextSeats = next == null ? Map.of() : index(next.anchors(), SeatAnchor::seatId);
            for (SeatAnchor seat : original.anchors()) {
                if (!seat.locked()) continue;
                SeatAnchor kept = nextSeats.get(seat.seatId());
                if (kept == null || !kept.locked() || !seat.anchorId().equals(kept.anchorId())
                        || seat.x() != kept.x() || seat.z() != kept.z()) {
                    throw rejected("LOCKED_SEAT_REMOVAL", "不能移除或改变锁定席位：" + original.name() + " · " + seat.code());
                }
            }
        }
        for (Entity entity : entities.values()) {
            if (!VenueFootprint.fits(room, entity.width(), entity.depth(), entity.height(),
                    entity.anchors().stream().map(anchor -> new SeatPoint(anchor.x(), anchor.z())).toList(),
                    entity.x(), entity.z(), entity.rotationY())) {
                throw rejected("PLACEMENT_OUT_OF_ROOM", "应用后有物品或席位超出房间：" + entity.name());
            }
        }
        for (SpaceFeature feature : features.values()) {
            if (!VenueMeetingArea.contains(new VenueFootprint.Bounds(0, room.width(), 0, room.depth()), VenueMeetingArea.featureBounds(feature))) {
                throw rejected("FEATURE_OUT_OF_ROOM", "应用后有空间要素超出房间：" + feature.name());
            }
        }
    }

    private static <T> Map<String, T> index(List<T> values, Function<T, String> key) {
        Map<String, T> result = new LinkedHashMap<>();
        for (T value : values) result.put(key.apply(value), value);
        return result;
    }

    private static Map<String, String> invert(Map<String, String> map) {
        Map<String, String> result = new HashMap<>();
        map.forEach((id, key) -> result.put(key, id));
        return result;
    }

    private static Rejected rejected(String code, String message) {
        return new Rejected(code, message);
    }

    private record SeatIds(String seatId, String anchorId) { }

    private static final class IdentityPool {
        private final Map<String, String> entities = new HashMap<>();
        private final Map<String, SeatIds> seats = new HashMap<>();
        private final Map<String, String> features = new HashMap<>();
        private final Supplier<String> ids;

        private IdentityPool(VenueTemplateBinding binding, List<Identities> reserved, Supplier<String> ids) {
            this.ids = ids;
            for (Identities item : reserved) add(item);
            add(new Identities(binding.keys(), binding.anchorIds()));
        }

        private void add(Identities item) {
            item.keys().entities().forEach((id, key) -> entities.putIfAbsent(key, id));
            item.keys().features().forEach((id, key) -> features.putIfAbsent(key, id));
            item.keys().seats().forEach((id, key) -> {
                String anchorId = item.anchorIds().get(id);
                if (anchorId != null) seats.putIfAbsent(key, new SeatIds(id, anchorId));
            });
        }

        private String entity(String key) {
            return entities.computeIfAbsent(key, ignored -> ids.get());
        }

        private String feature(String key) {
            return features.computeIfAbsent(key, ignored -> ids.get());
        }

        private SeatIds seat(String key) {
            return seats.computeIfAbsent(key, ignored -> new SeatIds(ids.get(), ids.get()));
        }

        private SeatIds reservedSeat(String key) {
            return seats.get(key);
        }
    }
}
