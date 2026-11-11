package com.seating.venue.draft;

import com.seating.venue.draft.VenueTemplateContracts.Difference;
import com.seating.venue.draft.VenueTemplateContracts.InstanceGhost;
import com.seating.venue.draft.VenueTemplateContracts.InstancePreview;
import com.seating.venue.model.VenuePlacementCatalog.Slot;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import com.seating.venue.model.VenueTemplateBinding;
import com.seating.venue.model.VenueTemplateBinding.Field;
import com.seating.venue.model.VenueTemplateReconciler.Plan;
import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.model.VenueTemplateSnapshot.ObjectSpec;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

/** 把已验证的合并结果投影为可核对的文本与画布数据；不在客户端再推断覆盖。 */
final class VenueTemplateDiff {
    private VenueTemplateDiff() { }

    static InstancePreview preview(long revision, VenueSceneDocument before, VenueTemplateBinding binding,
                                   VenueTemplateSnapshot fixed, Plan plan) {
        VenueSceneDocument after = plan.document();
        VenueTemplateBinding nextBinding = plan.binding();
        List<Difference> differences = new ArrayList<>();
        room(differences, before.room(), after.room(), binding, nextBinding, fixed);
        objects(differences, before.entities(), after.entities(), binding, nextBinding, fixed);
        features(differences, before.features(), after.features());
        List<InstanceGhost> ghosts = new ArrayList<>();
        for (int i = 0; i < after.entities().size(); i++) {
            Entity item = after.entities().get(i);
            // 2D/3D 共用候选尺寸，3D 不根据物品种类猜测高度或来源版本。
            ghosts.add(new InstanceGhost("layout-" + i, item.kind(), item.name(), item.x(), item.z(),
                    item.rotationY(), item.width(), item.depth(), item.height(), item.templateVersionId(),
                    item.anchors().stream().map(anchor ->
                            new Slot(anchor.slot(), anchor.code(), anchor.x(), anchor.z())).toList()));
        }
        return new InstancePreview(revision, binding.version(), nextBinding.version(), plan.adoptedCount(),
                after.entities().size(), after.entities().stream().mapToInt(entity -> entity.anchors().size()).sum(),
                after.features().size(), after.room(), List.copyOf(ghosts), List.copyOf(differences), nextBinding.roomOverrides());
    }

    private static void room(List<Difference> rows, Room before, Room after, VenueTemplateBinding binding,
                             VenueTemplateBinding next, VenueTemplateSnapshot fixed) {
        if (!binding.roomBinding()) return;
        Set<Field> from = binding.roomOverrides();
        Set<Field> retained = next.roomOverrides();
        row(rows, "房间", "名称", fixed.room().name(), before.name(), after.name(), Field.ROOM_NAME, from, retained);
        row(rows, "房间", "尺寸", size(fixed.room().width(), fixed.room().depth(), fixed.room().height()),
                size(before.width(), before.depth(), before.height()), size(after.width(), after.depth(), after.height()),
                Field.ROOM_SIZE, from, retained);
        row(rows, "房间", "尺寸来源", fixed.room().sourceKind().name(), before.source().detail(), after.source().detail(),
                Field.ROOM_SOURCE, from, retained);
    }

    private static void objects(List<Difference> rows, List<Entity> before, List<Entity> after, VenueTemplateBinding binding,
                                VenueTemplateBinding next, VenueTemplateSnapshot fixed) {
        Map<String, Entity> old = index(before, Entity::entityId);
        Map<String, Entity> desired = index(after, Entity::entityId);
        Map<String, ObjectSpec> fixedSpecs = index(fixed.objects(), ObjectSpec::key);
        Set<String> ids = new LinkedHashSet<>(old.keySet());
        ids.addAll(desired.keySet());
        // 只显示这个来源管辖的物品，普通本地物品不挤占差异列表。
        ids.removeIf(id -> !binding.keys().entities().containsKey(id) && !next.keys().entities().containsKey(id));
        for (String id : ids) {
            Entity a = old.get(id);
            Entity b = desired.get(id);
            String fixedKey = binding.keys().entities().get(id);
            ObjectSpec spec = fixedKey == null ? null : fixedSpecs.get(fixedKey);
            Set<Field> previous = binding.fields(id), retained = next.fields(id);
            if (a == null || b == null) {
                Entity visible = a == null ? b : a;
                if (visible != null) {
                    rows.add(new Difference(visible.name(), "物品", spec == null ? "—" : spec.name(),
                            a == null ? "无" : a.name(), b == null ? "移除" : "添加 · " + b.anchors().size() + " 席", false));
                }
                continue;
            }
            String title = a.name() + " · " + id.substring(0, Math.min(id.length(), 6));
            if (spec == null) {
                rows.add(new Difference(title, "来源归属", "未绑定此场馆模板", "活动本地物品",
                        "归入场馆模板，保留身份和当前值", true));
                continue;
            }
            row(rows, title, "名称", spec.name(), a.name(), b.name(), Field.NAME, previous, retained);
            String fixedPosition = binding.roomBinding() ? position(spec.x(), spec.z()) : position(binding.placementX(), binding.placementZ());
            row(rows, title, "位置", fixedPosition, position(a.x(), a.z()), position(b.x(), b.z()), Field.POSITION, previous, retained);
            row(rows, title, "朝向", angle(spec.rotationY()), angle(a.rotationY()), angle(b.rotationY()), Field.ROTATION, previous, retained);
            row(rows, title, "尺寸和席位", configuration(spec.width(), spec.depth(), spec.height(), spec.slots().size()),
                    configuration(a.width(), a.depth(), a.height(), a.anchors().size()),
                    configuration(b.width(), b.depth(), b.height(), b.anchors().size()), Field.CONFIGURATION, previous, retained);
            if (!a.anchors().equals(b.anchors())) {
                Set<String> original = index(a.anchors(), SeatAnchor::seatId).keySet();
                long kept = b.anchors().stream().filter(seat -> original.contains(seat.seatId())).count();
                rows.add(new Difference(title, "席位身份", spec.slots().size() + " 席", a.anchors().size() + " 席",
                        "保留 " + kept + " · 新增 " + (b.anchors().size() - kept) + " · 移除 " + (a.anchors().size() - kept), false));
            }
        }
    }

    private static void features(List<Difference> rows, List<SpaceFeature> before, List<SpaceFeature> after) {
        Map<String, SpaceFeature> previous = index(before, SpaceFeature::featureId);
        Map<String, SpaceFeature> next = index(after, SpaceFeature::featureId);
        Set<String> ids = new LinkedHashSet<>(previous.keySet());
        ids.addAll(next.keySet());
        for (String id : ids) {
            SpaceFeature a = previous.get(id);
            SpaceFeature b = next.get(id);
            if (!Objects.equals(a, b)) {
                rows.add(new Difference(a == null ? b.name() : a.name(), "空间要素", "—",
                        a == null ? "无" : position(a.x(), a.z()),
                        b == null ? "移除" : position(b.x(), b.z()), false));
            }
        }
    }

    private static void row(List<Difference> rows, String subject, String name, String fixed, String before,
                            String next, Field field, Set<Field> previous, Set<Field> retained) {
        boolean keep = retained.contains(field);
        if (!Objects.equals(before, next) || keep || previous.contains(field)) {
            rows.add(new Difference(subject, name, fixed, before, next, keep));
        }
    }

    private static String position(double x, double z) {
        return "X " + x + " / Z " + z + " 米";
    }

    private static String size(double width, double depth, double height) {
        return width + " × " + depth + " × " + height + " 米";
    }

    private static String angle(double yaw) {
        return Math.round(Math.toDegrees(yaw) * 10) / 10.0 + "°";
    }

    private static String configuration(double width, double depth, double height, int seats) {
        return size(width, depth, height) + " · " + seats + " 席";
    }

    private static <T> Map<String, T> index(List<T> items, Function<T, String> key) {
        Map<String, T> result = new java.util.LinkedHashMap<>();
        items.forEach(item -> result.put(key.apply(item), item));
        return result;
    }
}
