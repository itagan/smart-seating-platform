package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueTemplateBinding.Field;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;

import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** 普通编辑只登记覆盖意图。改回与来源相同的值不等于显式清除覆盖。 */
public final class VenueTemplateChanges {
    private VenueTemplateChanges() { }

    public static VenueSceneDocument track(VenueSceneDocument before, VenueSceneDocument after) {
        if (before.templateBindings() == null) return after;
        Map<String, Entity> original = index(before.entities());
        Map<String, Entity> current = index(after.entities());
        List<VenueTemplateBinding> bindings = new ArrayList<>();
        for (VenueTemplateBinding binding : before.templateBindings()) {
            if (!binding.roomBinding() && !current.containsKey(binding.targetEntityId())) continue;
            bindings.add(track(binding, before.room(), after.room(), original, current));
        }
        return after.withBindings(bindings);
    }

    /** 兼容旧应用记录：以原命令确认后快照为基线恢复当前可见覆盖。 */
    public static VenueTemplateBinding trackLegacy(VenueTemplateBinding binding, VenueSceneDocument before,
                                                   VenueSceneDocument after) {
        return track(binding, before.room(), after.room(), index(before.entities()), index(after.entities()));
    }

    /** 独立桌型的复制沿用固定来源，副本位置是新的放置基线，所有正式身份仍由复制命令重新分配。 */
    public static VenueSceneDocument trackBatch(VenueSceneDocument before, VenueSceneDocument after, VenueBatchLayout.Plan plan) {
        return trackBatch(before, after, plan, before);
    }

    /**
     * 快照复制沿用复制时的独立桌型绑定，不读取当前来源的升级/删除状态补齐历史事实。
     * 其他已有实例仍只比较本次目标草稿的before/after，以免把粘贴解释成恢复整场历史。
     */
    public static VenueSceneDocument trackBatch(VenueSceneDocument before, VenueSceneDocument after,
                                               VenueBatchLayout.Plan plan, VenueSceneDocument copySource) {
        /*
         * 只追踪当前草稿这一次编辑带来的覆盖意图；历史来源只参与新增副本的绑定复制。
         */
        VenueSceneDocument tracked = track(before, after);
        if (plan.objectDelta() <= 0) return tracked;
        List<VenueTemplateBinding> bindings = new ArrayList<>(tracked.templateBindings() == null ? List.of() : tracked.templateBindings());
        /*
         * 独立桌型来源按稳定对象身份索引；房间级绑定不能冒充单桌模板来源。
         */
        Map<String, VenueTemplateBinding> sources = new HashMap<>();
        (copySource.templateBindings() == null ? List.<VenueTemplateBinding>of() : copySource.templateBindings()).stream().filter(binding -> !binding.roomBinding())
                .forEach(binding -> sources.put(binding.targetEntityId(), binding));
        /*
         * 计划应用按相同顺序追加副本；从末尾新增段寻址，不拿旧实体ID当新实体身份。
         */
        int nextIndex = after.entities().size() - plan.objectDelta();
        for (VenueBatchLayout.Item item : plan.items()) {
            if (!item.copy()) continue;
            Entity copied = after.entities().get(nextIndex++);
            Entity original = item.source();
            VenueTemplateBinding source = sources.get(original.entityId());
            if (source == null) continue;
            Map<String, String> seats = new HashMap<>();
            Map<String, String> anchors = new HashMap<>();
            for (int i = 0; i < original.anchors().size(); i++) {
                String key = source.keys().seats().get(original.anchors().get(i).seatId());
                if (key == null) continue;
                SeatAnchor copy = copied.anchors().get(i);
                seats.put(copy.seatId(), key);
                anchors.put(copy.seatId(), copy.anchorId());
            }
            SourceKeys keys = new SourceKeys(Map.of(copied.entityId(), source.keys().entities().get(original.entityId())),
                    seats, Map.of());
            Set<Field> overrides = EnumSet.noneOf(Field.class);
            overrides.addAll(source.fields(original.entityId()));
            overrides.remove(Field.POSITION);
            overrides.add(Field.NAME);
            bindings.add(new VenueTemplateBinding(source.templateId(), source.version(), copied.entityId(), copied.x(), copied.z(),
                    keys, anchors, Map.of(copied.entityId(), overrides), Set.of()));
        }
        return bindings.isEmpty() && tracked.templateBindings() == null ? tracked : tracked.withBindings(bindings);
    }

    private static VenueTemplateBinding track(VenueTemplateBinding binding, Room before, Room after,
                                              Map<String, Entity> original, Map<String, Entity> current) {
        Map<String, Set<Field>> overrides = new HashMap<>(binding.overrides());
        for (String entityId : binding.keys().entities().keySet()) {
            Entity from = original.get(entityId);
            Entity to = current.get(entityId);
            if (from == null || from.equals(to)) continue;
            Set<Field> fields = EnumSet.noneOf(Field.class);
            fields.addAll(binding.fields(entityId));
            if (to == null) {
                fields.add(Field.REMOVED);
            } else {
                if (!from.name().equals(to.name())) fields.add(Field.NAME);
                if (from.x() != to.x() || from.z() != to.z()) fields.add(Field.POSITION);
                if (from.rotationY() != to.rotationY()) fields.add(Field.ROTATION);
                if (configurationChanged(from, to)) fields.add(Field.CONFIGURATION);
            }
            if (!fields.isEmpty()) overrides.put(entityId, fields);
        }
        Set<Field> room = EnumSet.noneOf(Field.class);
        room.addAll(binding.roomOverrides());
        if (binding.roomBinding()) {
            if (!before.name().equals(after.name())) room.add(Field.ROOM_NAME);
            if (before.width() != after.width() || before.depth() != after.depth() || before.height() != after.height()) {
                room.add(Field.ROOM_SIZE);
            }
            if (!before.source().equals(after.source())) room.add(Field.ROOM_SOURCE);
        }
        return binding.withOverrides(overrides, room);
    }

    private static boolean configurationChanged(Entity before, Entity after) {
        if (before.width() != after.width() || before.depth() != after.depth() || before.height() != after.height()
                || !Objects.equals(before.numbering(), after.numbering()) || before.anchors().size() != after.anchors().size()) {
            return true;
        }
        // 锁是保护状态，不是可通过模板重置的配置覆盖。
        for (int i = 0; i < before.anchors().size(); i++) {
            SeatAnchor a = before.anchors().get(i);
            SeatAnchor b = after.anchors().get(i);
            if (!a.seatId().equals(b.seatId()) || !a.code().equals(b.code()) || !a.slot().equals(b.slot())
                    || a.x() != b.x() || a.z() != b.z()) return true;
        }
        return false;
    }

    private static Map<String, Entity> index(List<Entity> entities) {
        Map<String, Entity> result = new HashMap<>();
        for (Entity entity : entities) result.put(entity.entityId(), entity);
        return result;
    }
}
