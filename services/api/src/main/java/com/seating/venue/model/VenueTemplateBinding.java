package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * 确认草稿中当前生效的固定来源。几何与本记录一起进入撤销快照；
 * 已分配身份另在应用流水保留，不随历史回退。
 */
public record VenueTemplateBinding(String templateId, int version, String targetEntityId,
                                   Double placementX, Double placementZ, SourceKeys keys,
                                   Map<String, String> anchorIds, Map<String, Set<Field>> overrides,
                                   Set<Field> roomOverrides) {
    public enum Field { NAME, POSITION, ROTATION, CONFIGURATION, REMOVED, ROOM_NAME, ROOM_SIZE, ROOM_SOURCE }

    public VenueTemplateBinding {
        Objects.requireNonNull(templateId, "来源模板身份不能为空");
        Objects.requireNonNull(keys, "来源映射不能为空");
        if (version < 1 || (targetEntityId == null) != (placementX == null) || (targetEntityId == null) != (placementZ == null)) {
            throw new IllegalArgumentException("模板绑定需要固定版本，桌型绑定还需原放置坐标");
        }
        if (placementX != null && (!Double.isFinite(placementX) || !Double.isFinite(placementZ))) {
            throw new IllegalArgumentException("模板原放置坐标无效");
        }
        anchorIds = Map.copyOf(anchorIds);
        Map<String, Set<Field>> entries = new HashMap<>();
        overrides.forEach((id, fields) -> entries.put(id, Set.copyOf(fields)));
        overrides = Map.copyOf(entries);
        roomOverrides = Set.copyOf(roomOverrides);
    }

    public boolean roomBinding() {
        return targetEntityId == null;
    }

    public Set<Field> fields(String entityId) {
        return overrides.getOrDefault(entityId, Set.of());
    }

    public VenueTemplateBinding withOverrides(Map<String, Set<Field>> next, Set<Field> room) {
        return new VenueTemplateBinding(templateId, version, targetEntityId, placementX, placementZ, keys, anchorIds, next, room);
    }

    public static Map<String, String> anchorIds(VenueSceneDocument document, SourceKeys keys) {
        Map<String, String> result = new HashMap<>();
        document.entities().stream().filter(entity -> keys.entities().containsKey(entity.entityId()))
                .flatMap(entity -> entity.anchors().stream()).filter(anchor -> keys.seats().containsKey(anchor.seatId()))
                .forEach(anchor -> result.put(anchor.seatId(), anchor.anchorId()));
        return result;
    }

    public static VenueTemplateBinding initial(String templateId, int version, String entityId, SourceKeys keys,
                                               VenueSceneDocument document, Set<Field> initialRoomOverrides) {
        Entity table = entityId == null ? null : document.entities().stream()
                .filter(entity -> entity.entityId().equals(entityId)).findFirst().orElseThrow();
        return new VenueTemplateBinding(templateId, version, entityId, table == null ? null : table.x(),
                table == null ? null : table.z(), keys, anchorIds(document, keys), Map.of(), initialRoomOverrides);
    }
}
