package com.seating.venue.model;

import com.seating.venue.model.VenueFootprint.Bounds;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueSpaceReport.Issue;
import com.seating.venue.model.VenueSpaceReport.Status;
import com.seating.venue.model.VenueSpaceReport.Target;
import java.util.ArrayList;
import java.util.List;

/** 服务端的平层受限检查；渲染显隐与角色开关不参与计算，输入不会被修改。 */
public final class VenueSpatialChecks {
    public static final String VERSION = "space-check-lite-v1";
    public static final String PROXY = "venue-footprint-v1";
    private static final double EPSILON = 0.001;
    private VenueSpatialChecks() { }

    public static VenueSpaceReport run(VenueSceneDocument scene, long revision, String reportId, String hash, String generatedAt) {
        List<Issue> issues = new ArrayList<>();
        List<SpaceFeature> features = scene.features();
        List<SpaceFeature> blockers = features.stream().filter(f -> f.kind() == FeatureKind.COLUMN || f.kind() == FeatureKind.NO_PLACEMENT).toList();
        List<SpaceFeature> channels = features.stream().filter(f -> f.kind() == FeatureKind.CHANNEL).toList();
        List<SpaceFeature> entrances = features.stream().filter(f -> f.kind() == FeatureKind.ENTRANCE || f.kind() == FeatureKind.EMERGENCY_EXIT).toList();
        List<SpaceFeature> zones = features.stream().filter(f -> f.kind() == FeatureKind.ZONE).toList();
        List<Proxy> objects = scene.entities().stream().map(e -> new Proxy(e, VenueFootprint.bounds(e.width(), e.depth(),
                e.anchors().stream().map(a -> new VenueFootprint.SeatPoint(a.x(), a.z())).toList(), e.x(), e.z(), e.rotationY()))).toList();
        checkBounds(scene, objects, features, issues);
        checkObstacles(objects, blockers, issues);
        checkChannels(objects, blockers, channels, issues);
        double gridResolution = VenueReachability.resolutionMeters(scene.room());
        checkReachability(scene, objects, blockers, entrances, zones, gridResolution, issues);
        issues.add(unknown("SP05", "unsupported", "可达性席位", "缺少人员需求、合格席位和辅助路径政策。", "此版本未实现。"));
        issues.add(unknown("SP06", "unsupported", "视线/次要拥挤", "缺少观察点、遮挡代理和次要通道政策。", "此版本未实现。"));
        issues.add(unknown("SP07", "external", "外部资质", "平台不认证建筑、消防、施工或场地许可。", "需实际场务材料及外部审核。"));
        List<Target> targets = new ArrayList<>();
        scene.entities().forEach(e -> targets.add(new Target(e.entityId(), "ENTITY", e.kind().name(), e.name(), e.x(), e.z(), entitySource(e))));
        features.forEach(f -> targets.add(new Target(f.featureId(), "FEATURE", f.kind().name(), f.name(), f.x(), f.z(), f.source())));
        VenueSpaceReport.Sources sources = new VenueSpaceReport.Sources(scene.room().source(), count(features, SourceKind.SYNTHETIC),
                count(features, SourceKind.USER_UNVERIFIED), count(features, SourceKind.SURVEYED));
        return new VenueSpaceReport(reportId, revision, hash, generatedAt, VERSION, PROXY, gridResolution, sources, targets, issues);
    }

    /** SP01 只使用确认输入的边界与高度代理。 */
    private static void checkBounds(VenueSceneDocument scene, List<Proxy> objects, List<SpaceFeature> features, List<Issue> issues) {
        List<String> outsideObjects = objects.stream().filter(p -> !inside(scene, p.bounds())
                || Math.max(p.entity().height(), p.entity().anchors().isEmpty() ? 0 : VenueFootprint.SEAT_HEIGHT) > scene.room().height() + EPSILON)
                .map(p -> p.entity().entityId()).toList();
        List<String> outsideFeatures = features.stream().filter(f -> !inside(scene, bounds(f))).map(SpaceFeature::featureId).toList();
        boolean outside = !outsideObjects.isEmpty() || !outsideFeatures.isEmpty();
        Target location = firstTarget(scene, outsideObjects, outsideFeatures);
        issues.add(issue("SP01", "bounds", outside ? Status.FAIL : Status.PASS, "房间边界", outside
                ? "有物品、席位代理或空间要素超出房间边界/高度。" : "对象、席位代理和空间要素均位于房间边界内。",
                outsideObjects, outsideFeatures, location == null ? null : location.x(), location == null ? null : location.z(),
                null, "房间范围，边界容差 0.001 米", outside ? "调整所列对象或要素的位置/尺寸，再重新检查。" : "仅覆盖声明代理范围，尺寸来源仍需单独核验。"));
    }

    /** SP02 固定障碍与家具/席位代理相交；缺障碍资料不是 PASS。 */
    private static void checkObstacles(List<Proxy> objects, List<SpaceFeature> blockers, List<Issue> issues) {
        if (blockers.isEmpty()) {
            issues.add(unknown("SP02", "missing", "固定障碍/禁放", "尚无柱体或禁放区输入；空集合不能判合格。", "补录实际柱体或禁放区及来源。"));
        } else {
            int collisions = 0;
            for (Proxy object : objects) {
                List<String> occupied = blockers.stream().filter(f -> overlaps(object.bounds(), bounds(f))).map(SpaceFeature::featureId).toList();
                if (occupied.isEmpty()) continue;
                collisions++;
                issues.add(issue("SP02", object.entity().entityId(), Status.FAIL, "固定障碍/禁放冲突", "物品/席位的旋转后 AABB 与柱体或禁放区重叠。",
                        List.of(object.entity().entityId()), occupied, object.entity().x(), object.entity().z(), "AABB 重叠", "无相交占地",
                        "移动物品或核对障碍位置；隐藏图层不会解除冲突。"));
            }
            if (collisions == 0) issues.add(issue("SP02", "clear", Status.PASS, "固定障碍/禁放", "全部物品/席位 AABB 未与已录入的柱体或禁放区重叠。",
                    List.of(), blockers.stream().map(SpaceFeature::featureId).toList(), null, null, null, null, "仍需核验输入和完整高度代理。"));
        }
    }

    /** SP03 每个矩形独立保留阈值和阻断目标，不推断连续通道或法规要求。 */
    private static void checkChannels(List<Proxy> objects, List<SpaceFeature> blockers, List<SpaceFeature> channels, List<Issue> issues) {
        if (channels.isEmpty()) issues.add(unknown("SP03", "missing", "主通道", "尚无主通道、阈值和来源输入。", "录入显式矩形通道及有来源的净宽阈值。"));
        for (SpaceFeature channel : channels) {
            List<String> occupied = objects.stream().filter(p -> overlaps(p.bounds(), bounds(channel))).map(p -> p.entity().entityId()).toList();
            List<String> fixed = blockers.stream().filter(f -> overlaps(bounds(f), bounds(channel))).map(SpaceFeature::featureId).toList();
            List<String> targetFeatures = new ArrayList<>(); targetFeatures.add(channel.featureId()); targetFeatures.addAll(fixed);
            boolean known = channel.channelThreshold() != null && Double.isFinite(channel.channelThreshold().minimumWidth())
                    && channel.channelThreshold().minimumWidth() >= 0.2 && channel.channelThreshold().sourceDetail() != null
                    && !channel.channelThreshold().sourceDetail().isBlank();
            double width = Math.min(channel.width(), channel.depth());
            boolean failed = known && (width + EPSILON < channel.channelThreshold().minimumWidth() || !occupied.isEmpty() || !fixed.isEmpty());
            issues.add(issue("SP03", channel.featureId(), !known ? Status.UNKNOWN : failed ? Status.FAIL : Status.PASS, "主通道：" + channel.name(),
                    !known ? "阈值或阈值来源不完整，不能判断净空。" : failed ? "矩形通道被物品/障碍占用，或短边低于阈值。"
                            : "本矩形区域无物品/障碍占用，且短边达到录入阈值；不代表连续最小净宽。",
                    occupied, targetFeatures, channel.x(), channel.z(), !occupied.isEmpty() || !fixed.isEmpty() ? "受阻（AABB）" : width + " 米",
                    known ? channel.channelThreshold().minimumWidth() + " 米；" + channel.channelThreshold().sourceDetail() : "阈值/来源缺失",
                    "核对通道和占用对象，修改后重检；阈值不是平台批准的合规标准。"));
        }
    }

    /** SP04 任一入口可达策略；采样资料不足时保守 UNKNOWN。 */
    private static void checkReachability(VenueSceneDocument scene, List<Proxy> objects, List<SpaceFeature> blockers,
                                          List<SpaceFeature> entrances, List<SpaceFeature> zones,
                                          double gridResolution, List<Issue> issues) {
        if (entrances.isEmpty() || zones.isEmpty()) {
            issues.add(unknown("SP04", "missing", "入口到分区可达", "入口 " + entrances.size() + " 个、分区 " + zones.size() + " 个，输入不足。", "补录入口和目标分区。"));
        } else {
            List<Bounds> obstacles = new ArrayList<>(objects.stream().map(Proxy::bounds).toList());
            blockers.forEach(f -> obstacles.add(bounds(f)));
            VenueReachability.Analysis analysis = VenueReachability.analyze(scene.room(), gridResolution, obstacles, entrances, zones);
            for (VenueReachability.Result result : analysis.zones()) {
                SpaceFeature zone = result.zone();
                boolean sampled = result.sampled() && (result.reachable() || analysis.entrancesSampled());
                List<String> featureIds = new ArrayList<>(); featureIds.add(zone.featureId());
                entrances.forEach(f -> featureIds.add(f.featureId()));
                issues.add(issue("SP04", zone.featureId(), !sampled ? Status.UNKNOWN : result.reachable() ? Status.PASS : Status.FAIL,
                        "入口到分区：" + zone.name(), !sampled ? "入口或目标没有覆盖网格中心，当前分辨率无法判断。"
                                : result.reachable() ? "从至少一个已采样入口找到至本分区的四邻接通路。" : "未找到入口至本分区的四邻接通路。",
                        List.of(), featureIds, zone.x(), zone.z(), result.reachable() ? "网格连通" : "未找到网格通路",
                        gridResolution + " 米网格，任一入口可达",
                        "核对入口、分区及障碍；本检查不覆盖席位接入点、连续净宽或通行需求。"));
            }
        }
    }

    private static VenueSceneDocument.Source entitySource(Entity entity) {
        // 物品没有独立实测来源字段，不能把房间核验冒充桌椅尺寸核验。
        return new VenueSceneDocument.Source(SourceKind.USER_UNVERIFIED,
                "物品/席位参数代理，未记录实测来源；模板 " + entity.templateVersionId());
    }
    private record Proxy(Entity entity, Bounds bounds) { }
    private static int count(List<SpaceFeature> features, SourceKind kind) { return (int) features.stream().filter(f -> f.source().kind() == kind).count(); }
    static Bounds bounds(SpaceFeature feature) {
        return new Bounds(feature.x() - feature.width() / 2, feature.x() + feature.width() / 2,
                feature.z() - feature.depth() / 2, feature.z() + feature.depth() / 2);
    }
    private static boolean inside(VenueSceneDocument scene, Bounds b) {
        return b.minX() >= -EPSILON && b.minZ() >= -EPSILON && b.maxX() <= scene.room().width() + EPSILON && b.maxZ() <= scene.room().depth() + EPSILON;
    }
    private static boolean overlaps(Bounds a, Bounds b) {
        return a.minX() < b.maxX() - EPSILON && a.maxX() > b.minX() + EPSILON && a.minZ() < b.maxZ() - EPSILON && a.maxZ() > b.minZ() + EPSILON;
    }
    private static Target firstTarget(VenueSceneDocument scene, List<String> objects, List<String> features) {
        if (!objects.isEmpty()) {
            Entity e = scene.entities().stream().filter(item -> objects.contains(item.entityId())).findFirst().orElseThrow();
            return new Target(e.entityId(), "ENTITY", e.kind().name(), e.name(), e.x(), e.z(), entitySource(e));
        }
        if (!features.isEmpty()) {
            SpaceFeature f = scene.features().stream().filter(item -> features.contains(item.featureId())).findFirst().orElseThrow();
            return new Target(f.featureId(), "FEATURE", f.kind().name(), f.name(), f.x(), f.z(), f.source());
        }
        return null;
    }
    private static Issue unknown(String check, String id, String title, String detail, String next) {
        return issue(check, id, Status.UNKNOWN, title, detail, List.of(), List.of(), null, null, null, null, next);
    }
    private static Issue issue(String check, String id, Status status, String title, String detail, List<String> objects,
                               List<String> features, Double x, Double z, String measured, String expected, String next) {
        return new Issue(check + ":" + id, check, status, check + " " + title, detail, objects, features, x, z, measured, expected, next);
    }
}
