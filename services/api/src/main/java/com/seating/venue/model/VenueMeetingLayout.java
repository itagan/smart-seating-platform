package com.seating.venue.model;

import com.seating.venue.model.VenueFootprint.Bounds;
import com.seating.venue.model.VenueFootprint.SeatPoint;
import com.seating.venue.model.VenuePlacementCatalog.Preset;
import com.seating.venue.model.VenuePlacementCatalog.Slot;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.SeatNumbering;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/** 从原型移植的版本化标准布局配方；比选与写入共用计算规则。 */
public final class VenueMeetingLayout {
    public static final String VERSION = "standard-meeting-v1";
    private static final List<Integer> SEAT_OPTIONS = List.of(6, 8, 10, 12);

    public enum Kind { BOARDROOM, U_SHAPE, CLASSROOM, FISHBONE, THEATER, ARENA_ARC, BANQUET, CRESCENT, WORKSHOP }
    public enum Density { COMPACT, BALANCED, SPACIOUS }
    public enum Direction { AUTO, NORTH, EAST, SOUTH, WEST }
    public enum WorkshopTable { LONG_TABLE, CLASSROOM }
    public enum DirectionSource { USER, EXISTING_EQUIPMENT, ENTRANCE, DEFAULT }

    public record Input(String version, Kind kind, Integer targetAttendance, Boolean includeStage,
                        Integer unitSeatCount, WorkshopTable workshopTableKind, Direction direction, String targetFeatureId) { }

    /** 预览只暴露桌组局部席位，不分配持久化身份。 */
    public record ObjectSpec(String key, EntityKind kind, String name, double x, double z, double rotationY,
                             double width, double depth, double height, String templateVersionId,
                             List<Slot> slots, SeatNumbering numbering) {
        public ObjectSpec {
            slots = List.copyOf(slots);
        }

        private Bounds bounds() {
            return VenueFootprint.bounds(width, depth, points(), x, z, rotationY);
        }

        private List<SeatPoint> points() {
            return slots.stream().map(slot -> new SeatPoint(slot.x(), slot.z())).toList();
        }

        private Entity create(Supplier<String> id) {
            return new Entity(id.get(), kind, name, x, z, rotationY, width, depth, height, templateVersionId,
                    null, false, slots.stream().map(slot ->
                    new SeatAnchor(id.get(), id.get(), slot.slot(), slot.code(), slot.x(), slot.z(), false)).toList(), numbering);
        }
    }

    public record Proposal(Density density, List<ObjectSpec> objects, int itemCount, int tableCount, int equipmentCount,
                           int seatCount, boolean canGenerate, Bounds bounds, List<String> risks, Direction direction,
                           DirectionSource directionSource, List<String> reusedEquipmentIds, String targetRegionLabel,
                           int avoidedFeatureCount) {
        public Proposal {
            objects = List.copyOf(objects);
            risks = List.copyOf(risks);
            reusedEquipmentIds = List.copyOf(reusedEquipmentIds);
        }

        public VenueSceneDocument apply(VenueSceneDocument current, Supplier<String> id) {
            if (!canGenerate) throw new IllegalStateException("Blocked meeting proposal");
            List<Entity> next = new ArrayList<>(current.entities());
            objects.stream().map(object -> object.create(id)).forEach(next::add);
            return new VenueSceneDocument(current.schemaVersion(), current.sceneId(), current.coordinateSystem(),
                    current.origin(), current.room(), next, current.features());
        }
    }

    private record LayoutSpacing(double x, double z) { }
    private record Recipe(double margin, double front, LayoutSpacing classroom, LayoutSpacing theater,
                          LayoutSpacing banquet, double aisle, LayoutSpacing workshop, double pitch, double tableDepth) { }
    private record Orientation(Direction direction, DirectionSource source) { }
    /**
     * 同一次预览的各档密度共享已确认障碍边界。每次提交根据锁内草稿重新构造环境。
     */
    private record Environment(Room room, Bounds area, Orientation front, List<Entity> fixed, List<Bounds> obstacles,
                               int blockerCount, List<EntityKind> equipment, List<String> risks, String regionLabel) { }

    private VenueMeetingLayout() { }

    public static List<Proposal> proposals(VenueSceneDocument scene, Input input) {
        validate(input);
        Environment env = environment(scene, input);
        return List.of(proposal(input, env, Density.COMPACT), proposal(input, env, Density.BALANCED),
                proposal(input, env, Density.SPACIOUS));
    }

    public static Proposal proposal(VenueSceneDocument scene, Input input, Density density) {
        validate(input);
        if (density == null) throw new IllegalArgumentException("请选择布局密度");
        return proposal(input, environment(scene, input), density);
    }

    /**
     * 内置场景 v2 按实际桌数对齐每排。保留原入口供标准布局和 v1 候选重建，
     * 防止已预览的座位在升级后未经确认改变位置。
     */
    public static Proposal centeredProposal(VenueSceneDocument scene, Input input, Density density) {
        validate(input);
        if (density == null) {
            throw new IllegalArgumentException("请选择布局密度");
        }
        return proposal(input, environment(scene, input), density, true);
    }

    private static void validate(Input input) {
        if (input == null || !VERSION.equals(input.version()) || input.kind() == null || input.direction() == null
                || input.includeStage() == null || input.targetAttendance() == null
                || input.targetAttendance() < 2 || input.targetAttendance() > 10000) {
            throw new IllegalArgumentException("请选择会议形式、方向和 2–10000 人的目标人数");
        }
        if ((input.kind() == Kind.BANQUET || input.kind() == Kind.CRESCENT || input.kind() == Kind.WORKSHOP)
                && (input.unitSeatCount() == null || !SEAT_OPTIONS.contains(input.unitSeatCount()))) {
            throw new IllegalArgumentException("每组席数只支持 6、8、10 或 12");
        }
        if (input.kind() == Kind.WORKSHOP && (input.workshopTableKind() == null
                || input.workshopTableKind() == WorkshopTable.CLASSROOM && input.unitSeatCount() != 6)) {
            throw new IllegalArgumentException("请选择研讨桌型，课桌式研讨组固定 6 席");
        }
        if (input.includeStage() && !allowsStage(input.kind())) throw new IllegalArgumentException("当前会议形式不支持舞台");
    }

    private static boolean allowsStage(Kind kind) {
        return kind != Kind.BOARDROOM && kind != Kind.U_SHAPE;
    }

    private static Environment environment(VenueSceneDocument scene, Input input) {
        Room room = scene.room();
        List<EntityKind> wanted = new ArrayList<>(List.of(EntityKind.SCREEN));
        if (input.kind() == Kind.THEATER || input.kind() == Kind.ARENA_ARC || input.kind() == Kind.CRESCENT) {
            wanted.add(EntityKind.PODIUM);
        }
        if (input.includeStage()) wanted.add(EntityKind.STAGE);
        Bounds full = new Bounds(0, room.width(), 0, room.depth());
        SpaceFeature zone = input.targetFeatureId() == null ? null : scene.features().stream()
                .filter(feature -> feature.kind() == FeatureKind.ZONE && feature.featureId().equals(input.targetFeatureId()))
                .findFirst().orElseThrow(() -> new IllegalArgumentException("目标分区已不存在，请重新选择"));
        Bounds region = zone == null ? full : VenueMeetingArea.featureBounds(zone);
        List<SpaceFeature> blockers = scene.features().stream().filter(f -> f.kind() != FeatureKind.ZONE).toList();
        List<Bounds> blockerBounds = blockers.stream().map(VenueMeetingArea::featureBounds).toList();
        List<Bounds> obstacles = new ArrayList<>(blockerBounds);
        List<String> risks = new ArrayList<>();
        Map<EntityKind, Entity> fixed = new EnumMap<>(EntityKind.class);
        /*
         * 指定分区（混排模式）时，仅校验与目标分区相交的既有桌椅及无关设备；
         * 分区外的舞台/大屏/讲台自动登记复用（避免在后区重复生成第二套舞台），但不加入本区避障边界。
         */
        for (Entity entity : scene.entities()) {
            Bounds bounds = VenueFootprint.bounds(entity);
            boolean overlapsRegion = zone == null || VenueMeetingArea.intersects(bounds, region);
            if (!entity.kind().isEquipment()) {
                if (overlapsRegion) risks.add("既有桌椅请先手动处理：" + entity.name());
            } else if (wanted.contains(entity.kind()) && !entity.locked() && entity.anchors().isEmpty()) {
                if (fixed.putIfAbsent(entity.kind(), entity) != null) {
                    if (overlapsRegion) risks.add("同类设备超过一件：" + entity.name());
                } else if (overlapsRegion) {
                    if (entity.height() > room.height() || !VenueMeetingArea.contains(full, bounds)
                            || blockerBounds.stream().anyMatch(blocker -> VenueMeetingArea.intersects(bounds, blocker))) {
                        risks.add("既有设备占用边界或空间要素：" + entity.name());
                    }
                    obstacles.add(bounds);
                }
            } else if (overlapsRegion) {
                if (entity.locked() || !entity.anchors().isEmpty()) risks.add("既有设备不可复用：" + entity.name());
                else risks.add("当前形式不需要既有设备：" + entity.name());
            }
        }
        return new Environment(room, VenueMeetingArea.largest(room.width(), room.depth(), region, obstacles),
                orientation(scene, input), List.copyOf(fixed.values()), List.copyOf(obstacles), blockers.size(), wanted, risks,
                zone == null ? "自动可用区域" : "分区 · " + zone.name());
    }

    private static Orientation orientation(VenueSceneDocument scene, Input input) {
        // 自动方向优先尊重已摆设备，其次面向与入口相对的一侧。
        if (input.direction() != Direction.AUTO) return new Orientation(input.direction(), DirectionSource.USER);
        for (Entity entity : scene.entities()) {
            if (entity.kind() != EntityKind.SCREEN && entity.kind() != EntityKind.STAGE) continue;
            double yaw = entity.rotationY();
            if (Math.abs(yaw) < .01) return new Orientation(Direction.NORTH, DirectionSource.EXISTING_EQUIPMENT);
            if (Math.abs(yaw - Math.PI / 2) < .01) return new Orientation(Direction.WEST, DirectionSource.EXISTING_EQUIPMENT);
            if (Math.abs(yaw + Math.PI / 2) < .01) return new Orientation(Direction.EAST, DirectionSource.EXISTING_EQUIPMENT);
            if (Math.abs(Math.abs(yaw) - Math.PI) < .01) return new Orientation(Direction.SOUTH, DirectionSource.EXISTING_EQUIPMENT);
            break;
        }
        for (SpaceFeature entry : scene.features()) {
            if (entry.kind() != FeatureKind.ENTRANCE) continue;
            Bounds b = VenueMeetingArea.featureBounds(entry);
            if (Math.abs(b.minZ()) <= .05) return new Orientation(Direction.SOUTH, DirectionSource.ENTRANCE);
            if (Math.abs(b.maxZ() - scene.room().depth()) <= .05) return new Orientation(Direction.NORTH, DirectionSource.ENTRANCE);
            if (Math.abs(b.minX()) <= .05) return new Orientation(Direction.EAST, DirectionSource.ENTRANCE);
            if (Math.abs(b.maxX() - scene.room().width()) <= .05) return new Orientation(Direction.WEST, DirectionSource.ENTRANCE);
            break;
        }
        return new Orientation(Direction.NORTH, DirectionSource.DEFAULT);
    }

    private static Proposal proposal(Input input, Environment env, Density density) {
        return proposal(input, env, density, false);
    }

    private static Proposal proposal(Input input, Environment env, Density density, boolean centerRows) {
        List<String> risks = new ArrayList<>(env.risks());
        List<ObjectSpec> objects = new ArrayList<>();
        int tables = 0;
        Bounds area = env.area();
        if (area == null) {
            risks.add("没有可用的无冲突矩形");
        } else {
            Recipe r = recipe(density);
            double width = area.maxX() - area.minX(), depth = area.maxZ() - area.minZ();
            Direction direction = env.front().direction();
            if (direction == Direction.EAST || direction == Direction.WEST) {
                double originalWidth = width;
                width = depth;
                depth = originalWidth;
            }
            objects.addAll(tables(input, r, width, depth, centerRows));
            tables = objects.size();
            double center = width / 2;
            for (EntityKind kind : env.equipment()) {
                if (env.fixed().stream().anyMatch(entity -> entity.kind() == kind)) continue;
                if (kind == EntityKind.SCREEN) objects.add(spec("screen", kind, "主大屏", center, r.margin() + .15, null));
                if (kind == EntityKind.PODIUM) objects.add(spec("podium", kind, "主讲台", center + (input.includeStage() ? 4.1 : 3.3),
                        r.margin() + 1, null));
                if (kind == EntityKind.STAGE) objects.add(spec("stage", kind, "主舞台", center, r.margin() + 1.5, null));
            }
            objects.replaceAll(object -> orient(object, area, direction));
        }
        int seats = objects.stream().mapToInt(object -> object.slots().size()).sum();
        int count = objects.size() + env.fixed().size();
        if (seats < input.targetAttendance()) risks.add("当前方案 " + seats + " 席，未满足目标 " + input.targetAttendance() + " 人");
        if (count > VenueBatchLayout.MAX_OBJECTS) risks.add("物品数超过当前 " + VenueBatchLayout.MAX_OBJECTS + " 件上限");
        for (ObjectSpec object : objects) {
            Bounds bounds = object.bounds();
            if (!VenueFootprint.fits(env.room(), object.width(), object.depth(), object.height(), object.points(),
                    object.x(), object.z(), object.rotationY()) || !VenueMeetingArea.contains(area, bounds)) {
                risks.add("桌组或设备无法放入可用区域：" + object.name());
                break;
            }
            if (env.obstacles().stream().anyMatch(obstacle -> VenueMeetingArea.intersects(bounds, obstacle))) {
                risks.add("物品与固定设备或空间要素冲突：" + object.name());
                break;
            }
        }
        return new Proposal(density, objects, count, tables, count - tables, seats, risks.isEmpty(), extent(objects),
                risks, env.front().direction(), env.front().source(), env.fixed().stream().map(Entity::entityId).toList(),
                env.regionLabel(), env.blockerCount());
    }

    private static List<ObjectSpec> tables(Input input, Recipe r, double width, double depth,
                                           boolean centerRows) {
        if (input.kind() == Kind.BOARDROOM || input.kind() == Kind.U_SHAPE) {
            double z = r.margin() + r.front() + Math.max(depth - r.margin() * 2 - r.front(), 0) / 2;
            if (input.kind() == Kind.U_SHAPE) return List.of(spec("u-table", EntityKind.U_SHAPE, "U 型会议桌", width / 2, z, null));
            int a = Math.min(12, (input.targetAttendance() + 1) / 2), b = Math.min(12, input.targetAttendance() / 2);
            VenueTableLayout.Input configuration = new VenueTableLayout.Input(round(Math.max(1.8, Math.min(8, a * r.pitch()))),
                    r.tableDepth(), a, b, "", 1);
            return List.of(spec("board-table", EntityKind.LONG_TABLE, "董事会长桌", width / 2, z, configuration));
        }
        if (input.kind() == Kind.BANQUET) return banquet(input, r, width, depth, centerRows);
        if (input.kind() == Kind.CRESCENT) return crescent(input, r, width, depth);
        if (input.kind() == Kind.FISHBONE) return fishbone(input, r, width, depth);
        if (input.kind() == Kind.ARENA_ARC) return arenaArc(input, r, width, depth);
        return grid(input, r, width, depth, centerRows);
    }

    private static List<ObjectSpec> grid(Input input, Recipe r, double width, double depth,
                                           boolean centerRows) {
        boolean workshop = input.kind() == Kind.WORKSHOP;
        boolean theater = input.kind() == Kind.THEATER;
        boolean workshopLong = workshop && input.workshopTableKind() == WorkshopTable.LONG_TABLE;
        int seats = workshop ? input.unitSeatCount() : theater ? 12 : 6;
        int needed = (input.targetAttendance() + seats - 1) / seats;
        double fx = workshopLong ? Math.min(8, Math.max(2.4, seats / 2.0 * r.pitch() + .4)) : 5.4;
        double fz = workshopLong ? r.tableDepth() + .6 : 2.6;
        LayoutSpacing spacing = workshop ? r.workshop() : theater ? r.theater() : r.classroom();
        double sx = workshop ? Math.max(fx, spacing.x()) : spacing.x();
        double sz = workshop ? Math.max(fz, spacing.z()) : spacing.z();
        double front = r.margin() + (!workshop && input.includeStage() ? 3 : r.front());
        double aw = width - r.margin() * 2, ad = depth - front - r.margin();
        int cols = cells(aw, fx, sx);
        if (!workshop) cols = Math.min(20, Math.min(needed, cols));
        if (cols == 0) return List.of();
        int units = Math.min(needed, cols * cells(ad, fz, sz));
        if (units == 0) return List.of();
        double startX = r.margin() + Math.max(0, aw - ((cols - 1) * sx + fx)) / 2 + fx / 2;
        double startZ = front + Math.max(0, ad - (((units + cols - 1) / cols - 1) * sz + fz)) / 2 + fz / 2;
        EntityKind kind = workshopLong ? EntityKind.LONG_TABLE : theater ? EntityKind.THEATER : EntityKind.CLASSROOM;
        VenueTableLayout.Input configuration = workshopLong
                ? new VenueTableLayout.Input(round(fx), r.tableDepth(), seats / 2, seats / 2, "G", 1) : null;
        List<ObjectSpec> result = new ArrayList<>(units);
        for (int i = 0; i < units; i++) {
            String label = workshop ? (workshopLong ? "研讨长桌 G" : "研讨课桌 G") + pad(i + 1)
                    : (theater ? "剧院式" : "课桌式") + " R" + pad(i / cols + 1) + "C" + pad(i % cols + 1);
            // 整排与不足一排共享列间距，只移动空列造成的水平偏差，不改变编号顺序。
            int occupied = Math.min(cols, units - i / cols * cols);
            double rowStart = centerRows ? startX + (cols - occupied) * sx / 2 : startX;
            result.add(spec("unit-" + i, kind, label, rowStart + i % cols * sx,
                    startZ + i / cols * sz, configuration));
        }
        return result;
    }

    private static List<ObjectSpec> banquet(Input input, Recipe r, double width, double depth,
                                           boolean centerRows) {
        int seats = input.unitSeatCount();
        double diameter = 1.4 + (seats - 6) * .1, footprint = diameter + .6;
        double front = r.margin() + r.front(), available = depth - front - r.margin();
        int perSide = cells((width - r.margin() * 2 - r.aisle()) / 2, footprint, r.banquet().x());
        if (perSide == 0) return List.of();
        List<Double> columns = new ArrayList<>();
        for (int i = 0; i < perSide; i++) {
            double offset = r.aisle() / 2 + footprint / 2 + i * r.banquet().x();
            columns.add(width / 2 - offset);
            columns.add(width / 2 + offset);
        }
        columns.sort(Comparator.naturalOrder());
        int cols = columns.size();
        int units = Math.min((input.targetAttendance() + seats - 1) / seats, cols * cells(available, footprint, r.banquet().z()));
        if (units == 0) return List.of();
        double startZ = front + Math.max(0, available - (((units + cols - 1) / cols - 1) * r.banquet().z() + footprint)) / 2 + footprint / 2;
        VenueTableLayout.Input configuration = new VenueTableLayout.Input(round(diameter), round(diameter), seats, 0, "B", 1);
        List<ObjectSpec> result = new ArrayList<>(units);
        for (int i = 0; i < units; i++) {
            // 宴会从靠近中央过道的成对列向外取位。奇数桌左侧多一桌，不能挪到过道中间。
            int occupied = Math.min(cols, units - i / cols * cols);
            int first = centerRows ? (cols - occupied) / 2 : 0;
            result.add(spec("banquet-" + i, EntityKind.ROUND_TABLE, "宴会圆桌 B" + pad(i + 1),
                    columns.get(first + i % cols), startZ + i / cols * r.banquet().z(), configuration));
        }
        return result;
    }

    /**
     * 错列观演宴会（Crescent）：奇偶排按半步距错开排布圆桌，减少前排遮挡舞台的视觉盲区。
     */
    private static List<ObjectSpec> crescent(Input input, Recipe r, double width, double depth) {
        int seats = input.unitSeatCount();
        double diameter = 1.4 + (seats - 6) * .1, footprint = diameter + .6;
        double front = r.margin() + (input.includeStage() ? 4.4 : r.front()), available = depth - front - r.margin();
        double spacingX = r.banquet().x(), spacingZ = r.banquet().z() * 1.05;
        int evenCols = cells(width - r.margin() * 2, footprint, spacingX);
        if (evenCols <= 0) return List.of();
        int rows = cells(available, footprint, spacingZ);
        if (rows <= 0) return List.of();
        int needed = (input.targetAttendance() + seats - 1) / seats;
        double evenRowWidth = (evenCols - 1) * spacingX + footprint;
        double evenStartX = r.margin() + Math.max(0, width - r.margin() * 2 - evenRowWidth) / 2 + footprint / 2;
        VenueTableLayout.Input configuration = new VenueTableLayout.Input(round(diameter), round(diameter), seats, 0, "C", 1);
        List<ObjectSpec> result = new ArrayList<>();
        int count = 0;
        for (int row = 0; row < rows && count < needed; row++) {
            boolean staggered = row % 2 == 1 && evenCols >= 2;
            int rowCols = staggered ? evenCols - 1 : evenCols;
            double rowStartX = staggered ? evenStartX + spacingX * 0.5 : evenStartX;
            double z = front + footprint / 2 + row * spacingZ;
            for (int col = 0; col < rowCols && count < needed; col++) {
                count++;
                result.add(spec("crescent-" + count, EntityKind.ROUND_TABLE, "观演圆桌 C" + pad(count),
                        rowStartX + col * spacingX, z, configuration));
            }
        }
        return result;
    }

    /**
     * 鱼骨斜排课桌（Fishbone）：左右两翼对称向中轴及主大屏倾斜 ±18°，提升培训/研讨场景的直视舒适度。
     */
    private static List<ObjectSpec> fishbone(Input input, Recipe r, double width, double depth) {
        int seatsPerGroup = 6;
        int needed = (input.targetAttendance() + seatsPerGroup - 1) / seatsPerGroup;
        double tilt = 0.31;
        double unitW = 5.4 * Math.cos(tilt) + 2.6 * Math.sin(tilt) + 0.3;
        double unitD = 5.4 * Math.sin(tilt) + 2.6 * Math.cos(tilt) + 0.3;
        double colStep = Math.max(r.classroom().x() + 0.8, unitW + 0.4);
        double rowStep = Math.max(r.classroom().z() + 1.0, unitD + 0.4);
        double front = r.margin() + (input.includeStage() ? 3.8 : r.front());
        double aw = width - r.margin() * 2 - r.aisle(), ad = depth - front - r.margin();
        int perWing = cells(aw / 2, unitW, colStep);
        if (perWing <= 0) return List.of();
        int rows = cells(ad, unitD, rowStep);
        if (rows <= 0) return List.of();
        List<Double> colOffsets = new ArrayList<>();
        for (int i = 0; i < perWing; i++) {
            double off = r.aisle() / 2 + unitW / 2 + i * colStep;
            colOffsets.add(-off);
            colOffsets.add(off);
        }
        colOffsets.sort(Comparator.comparingDouble(Math::abs));
        double startZ = front + unitD / 2;
        List<ObjectSpec> result = new ArrayList<>();
        int count = 0;
        for (int row = 0; row < rows && count < needed; row++) {
            double z = startZ + row * rowStep;
            for (double dx : colOffsets) {
                if (count >= needed) break;
                count++;
                double yaw = dx < 0 ? -tilt : tilt;
                result.add(specRotated("fishbone-" + count, EntityKind.CLASSROOM,
                        "鱼骨组 F" + pad(row + 1) + "-" + pad(count), width / 2 + dx, z, yaw, null));
            }
        }
        return result;
    }

    /**
     * 扇形圆弧剧院（Arena Arc）：以主舞台为中心向外放射同心圆弧排布剧院式座组，兼顾大视角沉浸观演。
     */
    private static List<ObjectSpec> arenaArc(Input input, Recipe r, double width, double depth) {
        int seatsPerBlock = 12;
        int needed = (input.targetAttendance() + seatsPerBlock - 1) / seatsPerBlock;
        double cx = width / 2;
        double cz = r.margin() + 1.4;
        double maxR = Math.min(width / 2 - r.margin() - 3.2, depth - cz - r.margin() - 2.0);
        double minR = Math.max(input.includeStage() ? 6.8 : 4.8, 4.8);
        if (maxR < minR) return List.of();
        double radStep = Math.max(r.theater().z() + 1.0, 3.6);
        double arcPitch = Math.max(r.theater().x() + 0.8, 5.8);
        List<ObjectSpec> result = new ArrayList<>();
        int count = 0;
        int rowIndex = 0;
        for (double radius = minR; radius <= maxR + 0.01 && count < needed; radius += radStep) {
            rowIndex++;
            double halfSpanX = Math.max(0.5, width / 2 - r.margin() - 3.0);
            double maxHalfAngle = Math.min(Math.toRadians(52), Math.asin(Math.min(0.95, halfSpanX / radius)));
            double arcLength = 2 * maxHalfAngle * radius;
            int blocks = Math.max(1, (int) Math.floor(arcLength / arcPitch) + 1);
            for (int b = 0; b < blocks && count < needed; b++) {
                double frac = blocks == 1 ? 0.5 : (double) b / (blocks - 1);
                double theta = blocks == 1 ? 0 : -maxHalfAngle + 2 * maxHalfAngle * frac;
                double x = cx + Math.sin(theta) * radius;
                double z = cz + Math.cos(theta) * radius;
                count++;
                result.add(specRotated("arc-" + count, EntityKind.THEATER,
                        "扇形弧 R" + pad(rowIndex) + "C" + pad(b + 1), x, z, theta, null));
            }
        }
        return result;
    }

    private static int cells(double available, double footprint, double spacing) {
        return available < footprint ? 0 : (int) Math.floor((available - footprint) / spacing) + 1;
    }

    private static ObjectSpec spec(String key, EntityKind kind, String name, double x, double z, VenueTableLayout.Input table) {
        return specRotated(key, kind, name, x, z, 0, table);
    }

    private static ObjectSpec specRotated(String key, EntityKind kind, String name, double x, double z,
                                          double rotationY, VenueTableLayout.Input table) {
        Preset preset = VenuePlacementCatalog.presets().stream().filter(item -> item.kind() == kind).findFirst().orElseThrow();
        if (table == null) return new ObjectSpec(key, kind, name, round(x), round(z), rotationY,
                preset.width(), preset.depth(), preset.height(), preset.templateVersionId(), preset.slots(), null);
        Entity basis = new Entity(key, kind, name, x, z, rotationY, preset.width(), preset.depth(), preset.height(),
                preset.templateVersionId(), null, false, List.of(), null);
        VenueTableLayout.Plan plan = VenueTableLayout.plan(basis, table);
        return new ObjectSpec(key, kind, name, round(x), round(z), rotationY, plan.width(), plan.depth(), preset.height(),
                preset.templateVersionId(), plan.slots().stream().map(slot -> new Slot(slot.slot(), slot.code(), slot.x(), slot.z())).toList(),
                new SeatNumbering(table.numberPrefix(), table.numberStart()));
    }

    private static ObjectSpec orient(ObjectSpec object, Bounds area, Direction direction) {
        // 配方在北向的局部坐标系生成，最后统一叠加方向偏转并规整到 [-π, π]。
        double x = object.x(), z = object.z();
        double nextX, nextZ, dirYaw;
        switch (direction) {
            case SOUTH: nextX = area.maxX() - x; nextZ = area.maxZ() - z; dirYaw = Math.PI; break;
            case EAST: nextX = area.maxX() - z; nextZ = area.minZ() + x; dirYaw = -Math.PI / 2; break;
            case WEST: nextX = area.minX() + z; nextZ = area.maxZ() - x; dirYaw = Math.PI / 2; break;
            default: nextX = area.minX() + x; nextZ = area.minZ() + z; dirYaw = 0; break;
        }
        double combined = object.rotationY() + dirYaw;
        double yaw = object.rotationY() == 0 ? dirYaw : Math.atan2(Math.sin(combined), Math.cos(combined));
        return new ObjectSpec(object.key(), object.kind(), object.name(), round(nextX), round(nextZ), yaw,
                object.width(), object.depth(), object.height(), object.templateVersionId(), object.slots(), object.numbering());
    }

    private static Bounds extent(List<ObjectSpec> objects) {
        Bounds result = null;
        for (ObjectSpec object : objects) {
            Bounds b = object.bounds();
            result = result == null ? b : new Bounds(Math.min(result.minX(), b.minX()), Math.max(result.maxX(), b.maxX()),
                    Math.min(result.minZ(), b.minZ()), Math.max(result.maxZ(), b.maxZ()));
        }
        return result;
    }

    private static Recipe recipe(Density density) {
        return switch (density) {
            case COMPACT -> new Recipe(1, 2, new LayoutSpacing(4.6, 2.4), new LayoutSpacing(4.6, 2.2),
                    new LayoutSpacing(3.6, 3.4), 1.6, new LayoutSpacing(5.4, 3.6), .7, .8);
            case BALANCED -> new Recipe(1.5, 2.5, new LayoutSpacing(5, 2.8), new LayoutSpacing(5, 2.6),
                    new LayoutSpacing(4, 3.8), 2, new LayoutSpacing(5.8, 4), .8, 1);
            case SPACIOUS -> new Recipe(2, 3, new LayoutSpacing(5.4, 3.2), new LayoutSpacing(5.4, 3),
                    new LayoutSpacing(4.4, 4.2), 2.4, new LayoutSpacing(6.2, 4.4), 1, 1.2);
        };
    }

    private static double round(double value) { return Math.round(value * 100) / 100.0; }

    private static String pad(int value) { return value < 10 ? "0" + value : Integer.toString(value); }
}
