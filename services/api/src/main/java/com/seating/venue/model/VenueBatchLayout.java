package com.seating.venue.model;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.seating.venue.model.VenueFootprint.Bounds;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.SeatNumbering;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/** Plans one all-or-nothing batch without allocating any persisted identities. */
public final class VenueBatchLayout {
    public static final int MAX_OBJECTS = 2000;
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,63}");
    private static final double EPSILON = 1e-9;

    private VenueBatchLayout() { }

    public enum Mode { MOVE, COPY, ARRAY, ARC_ARRAY, ALIGN, DISTRIBUTE, DELETE, LOCK, UNLOCK, NUMBERING }
    public enum Edge { LEFT, RIGHT, FRONT, BACK, CENTER_X, CENTER_Z }
    public enum Axis { X, Z }
    /** 连续编号行内排序方式：左到右、蛇形（S 型）、中→两边礼宾序。 */
    public enum NumberingOrder { ROW_LTR, SERPENTINE, CENTER_OUT }

    /**
     * 批量布局与属性修改输入。
     * 新增可选 prefix/start/numberingOrder 字段时省略 NULL 序列化，以保持既有命令的幂等请求摘要不变。
     */
    public record Input(Mode mode, List<String> entityIds, Double dx, Double dz, Double yawDegrees,
                        Integer rows, Integer columns, Double spacingX, Double spacingZ, Edge edge, Axis axis,
                        @JsonInclude(JsonInclude.Include.NON_NULL) String prefix,
                        @JsonInclude(JsonInclude.Include.NON_NULL) Integer start,
                        @JsonInclude(JsonInclude.Include.NON_NULL) NumberingOrder numberingOrder) {
        /** 保留原有 11 参数构造，避免破坏既有位移、阵列、对齐及删除测试调用。 */
        public Input(Mode mode, List<String> entityIds, Double dx, Double dz, Double yawDegrees,
                     Integer rows, Integer columns, Double spacingX, Double spacingZ, Edge edge, Axis axis) {
            this(mode, entityIds, dx, dz, yawDegrees, rows, columns, spacingX, spacingZ, edge, axis, null, null, null);
        }

        /** 保留 13 参数构造兼容既有连续编号调用。 */
        public Input(Mode mode, List<String> entityIds, Double dx, Double dz, Double yawDegrees,
                     Integer rows, Integer columns, Double spacingX, Double spacingZ, Edge edge, Axis axis,
                     String prefix, Integer start) {
            this(mode, entityIds, dx, dz, yawDegrees, rows, columns, spacingX, spacingZ, edge, axis, prefix, start, null);
        }
    }

    /**
     * Source geometry always stays intact until a whole valid plan is applied.
     * 扩展承载锁定状态与连续编号后的目标名称、席位编码及编号规格。
     */
    public record Item(Entity source, double x, double z, double yaw, boolean copy,
                       String name, boolean locked, List<SeatAnchor> anchors, SeatNumbering numbering) {
        public Item(Entity source, double x, double z, double yaw, boolean copy) {
            this(source, x, z, yaw, copy,
                    copy ? copyName(source.name()) : source.name(),
                    !copy && source.locked(),
                    source.anchors(),
                    source.numbering());
        }
    }

    public record Plan(Mode mode, List<Item> items, List<Entity> removed) {
        public Plan {
            items = List.copyOf(items);
            removed = List.copyOf(removed);
        }

        public int objectDelta() {
            return (int) items.stream().filter(Item::copy).count() - removed.size();
        }

        public int seatDelta() {
            return items.stream().filter(Item::copy).mapToInt(item -> item.source().anchors().size()).sum()
                    - removed.stream().mapToInt(entity -> entity.anchors().size()).sum();
        }

        /** Only the transaction calls this method, after recomputing the plan from the locked draft. */
        public VenueSceneDocument apply(VenueSceneDocument document, Supplier<String> identity) {
            Set<String> remove = new HashSet<>();
            removed.forEach(entity -> remove.add(entity.entityId()));
            Set<String> usedNames = new HashSet<>();
            Set<String> usedCodes = new HashSet<>();
            for (Entity entity : document.entities()) {
                if (remove.contains(entity.entityId())) continue;
                usedNames.add(entity.name());
                entity.anchors().forEach(seat -> usedCodes.add(seat.code()));
            }
            Map<String, Entity> changed = new HashMap<>();
            List<Entity> copies = new ArrayList<>();
            for (Item item : items) {
                Entity original = item.source();
                if (item.copy()) {
                    String nextName = nextCopyName(original.name(), usedNames);
                    CopyNumbering numbered = nextCopySeats(original, identity, usedCodes);
                    copies.add(entityAt(item, identity.get(), nextName, false, numbered.seats(), numbered.numbering()));
                } else {
                    changed.put(original.entityId(), entityAt(item, original.entityId(),
                            item.name(), item.locked(), item.anchors(), item.numbering()));
                }
            }
            List<Entity> next = new ArrayList<>();
            document.entities().stream().filter(entity -> !remove.contains(entity.entityId()))
                    .map(entity -> changed.getOrDefault(entity.entityId(), entity)).forEach(next::add);
            next.addAll(copies);
            return new VenueSceneDocument(document.schemaVersion(), document.sceneId(), document.coordinateSystem(),
                    document.origin(), document.room(), next, document.features());
        }
    }

    public static Plan plan(VenueSceneDocument document, Input input) {
        return plan(document, input, document.entities());
    }

    /**
     * 快照仅提供复制来源；容量与全部占地始终在最新目标草稿上校验。
     * 不以旧房间尺寸、旧物品数量或旧撤销栈决定本次可否提交。
     */
    public static Plan copySnapshot(VenueSceneDocument document, VenueSceneDocument snapshot, Input input) {
        if (input == null || input.mode() != Mode.COPY) {
            throw invalid("历史快照只支持复制");
        }
        return plan(document, input, snapshot.entities());
    }

    /**
     * 将可信来源集合与当前目标几何分离，所有模式仍复用同一完整校验与应用步骤。
     */
    private static Plan plan(VenueSceneDocument document, Input input, List<Entity> sources) {
        if (input == null || input.mode() == null || input.entityIds() == null || input.entityIds().isEmpty()) {
            throw invalid("请选择要操作的物品");
        }
        if (input.entityIds().size() > MAX_OBJECTS) {
            throw invalid("批量操作最多选择 " + MAX_OBJECTS + " 件物品");
        }
        Map<String, Entity> byId = new HashMap<>();
        sources.forEach(entity -> byId.put(entity.entityId(), entity));
        Set<String> distinct = new HashSet<>();
        List<Entity> selected = new ArrayList<>();
        for (String id : input.entityIds()) {
            if (id == null || !ID.matcher(id).matches() || !distinct.add(id)) throw invalid("所选物品身份无效或重复");
            Entity entity = byId.get(id);
            if (entity == null) throw new Rejected("OBJECT_NOT_FOUND", "物品已不在当前草稿：" + id);
            if (entity.locked() && input.mode() != Mode.COPY && input.mode() != Mode.LOCK && input.mode() != Mode.UNLOCK) {
                throw new Rejected("OBJECT_LOCKED", "物品已锁定：" + entity.name());
            }
            selected.add(entity);
        }

        List<Item> items = new ArrayList<>();
        List<Entity> removed = List.of();
        switch (input.mode()) {
            case MOVE:
                double dx = finite(input.dx());
                double dz = finite(input.dz());
                double angle = finite(input.yawDegrees());
                if (Math.abs(angle) > 180) throw invalid("旋转增量须为 −180° 到 180°");
                for (Entity entity : selected) {
                    items.add(new Item(entity, entity.x() + dx, entity.z() + dz,
                            normalizeYaw(entity.rotationY(), angle), false));
                }
                break;
            case COPY:
                double copyX = finite(input.dx());
                double copyZ = finite(input.dz());
                capacity(document, selected.size());
                for (Entity entity : selected) {
                    items.add(new Item(entity, entity.x() + copyX, entity.z() + copyZ, entity.rotationY(), true));
                }
                break;
            case ARRAY:
                if (selected.size() != 1 || !gridCount(input.rows()) || !gridCount(input.columns())) {
                    throw invalid("阵列需选择一个来源，行列各 1–" + MAX_OBJECTS + "，总格数不超过 " + MAX_OBJECTS);
                }
                double sx = finite(input.spacingX());
                double sz = finite(input.spacingZ());
                if (sx < .2 || sz < .2) throw invalid("阵列间距不能小于 0.2 米");
                /*
                 * 来源占一个格且已计入草稿容量，生成候选前只校验新增格数。
                 */
                capacity(document, input.rows() * input.columns() - 1);
                Entity source = selected.get(0);
                for (int row = 0; row < input.rows(); row++) {
                    for (int column = 0; column < input.columns(); column++) {
                        if (row != 0 || column != 0) items.add(new Item(source, source.x() + column * sx,
                                source.z() + row * sz, source.rotationY(), true));
                    }
                }
                break;
            case ARC_ARRAY:
                if (selected.size() != 1 || input.rows() == null || input.rows() < 2 || input.rows() > MAX_OBJECTS) {
                    throw invalid("扇形阵列需选择一个来源，数量为 2–" + MAX_OBJECTS);
                }
                double cx = finite(input.dx());
                double cz = finite(input.dz());
                double radius = finite(input.spacingX());
                double startDeg = finite(input.spacingZ());
                double sweepDeg = finite(input.yawDegrees());
                if (radius < 0.5) throw invalid("扇形半径不能小于 0.5 米");
                if (Math.abs(sweepDeg) < 1 || Math.abs(sweepDeg) > 360) throw invalid("扫掠角度须为 ±1° 到 ±360°");
                capacity(document, input.rows());
                Entity arcSource = selected.get(0);
                int count = input.rows();
                boolean fullCircle = Math.abs(sweepDeg) >= 359.99;
                for (int i = 0; i < count; i++) {
                    double frac = fullCircle ? (double) i / count : (double) i / (count - 1);
                    double rad = Math.toRadians(startDeg + sweepDeg * frac);
                    double ax = cx + Math.sin(rad) * radius;
                    double az = cz - Math.cos(rad) * radius;
                    double yaw = Math.atan2(Math.sin(-rad), Math.cos(-rad));
                    items.add(new Item(arcSource, ax, az, yaw, true));
                }
                break;
            case ALIGN:
                items.addAll(align(selected, input.edge()));
                break;
            case DISTRIBUTE:
                items.addAll(distribute(selected, input.axis()));
                break;
            case DELETE:
                for (Entity entity : selected) {
                    if (entity.anchors().stream().anyMatch(SeatAnchor::locked)) {
                        throw new Rejected("LOCKED_SEAT_REMOVAL", "不能删除含锁定席位的物品：" + entity.name());
                    }
                }
                removed = selected;
                break;
            case LOCK:
                for (Entity entity : selected) {
                    items.add(new Item(entity, entity.x(), entity.z(), entity.rotationY(), false,
                            entity.name(), true, entity.anchors(), entity.numbering()));
                }
                break;
            case UNLOCK:
                for (Entity entity : selected) {
                    items.add(new Item(entity, entity.x(), entity.z(), entity.rotationY(), false,
                            entity.name(), false, entity.anchors(), entity.numbering()));
                }
                break;
            case NUMBERING:
                items.addAll(renumber(selected, input.prefix(), input.start(), input.numberingOrder()));
                break;
            default:
                throw invalid("不支持的批量操作");
        }
        items.removeIf(item -> !item.copy() && unchanged(item));
        if (items.isEmpty() && removed.isEmpty()) throw new Rejected("NO_CHANGE", "没有需要保存的变化");
        boolean checkBounds = input.mode() != Mode.LOCK && input.mode() != Mode.UNLOCK && input.mode() != Mode.NUMBERING;
        if (checkBounds) {
            for (Item item : items) {
                if (!VenueFootprint.fits(document.room(), item.source(), item.x(), item.z(), item.yaw())) {
                    throw new Rejected("PLACEMENT_OUT_OF_ROOM", "物品或座位超出房间：" + item.source().name());
                }
            }
        }
        return new Plan(input.mode(), items, removed);
    }

    private static List<Item> align(List<Entity> selected, Edge edge) {
        if (selected.size() < 2 || edge == null) throw invalid("对齐需要至少两个物品和一个方向");
        boolean x = edge == Edge.LEFT || edge == Edge.RIGHT || edge == Edge.CENTER_X;
        /*
         * 保留选择顺序及 DoubleStream 的平均值计算，避免每个投影坐标装箱。
         */
        double[] positions = selected.stream().mapToDouble(entity -> edge(VenueFootprint.bounds(entity), edge)).toArray();
        double reference;
        if (edge == Edge.RIGHT || edge == Edge.BACK) {
            reference = Arrays.stream(positions).max().orElseThrow();
        } else if (edge == Edge.CENTER_X || edge == Edge.CENTER_Z) {
            reference = Arrays.stream(positions).average().orElseThrow();
        } else {
            reference = Arrays.stream(positions).min().orElseThrow();
        }
        List<Item> result = new ArrayList<>();
        for (int i = 0; i < selected.size(); i++) {
            result.add(shift(selected.get(i), x, reference - positions[i]));
        }
        return result;
    }

    private static List<Item> distribute(List<Entity> selected, Axis axis) {
        if (selected.size() < 3 || axis == null) throw invalid("等距分布需要至少三个物品和一个轴");
        boolean x = axis == Axis.X;
        Edge leading = x ? Edge.LEFT : Edge.FRONT;
        List<EdgeEntity> ordered = selected.stream().map(entity -> new EdgeEntity(entity, edge(VenueFootprint.bounds(entity), leading)))
                .sorted(Comparator.comparingDouble(EdgeEntity::position).thenComparing(item -> item.entity().entityId())).toList();
        double first = ordered.get(0).position();
        double step = (ordered.get(ordered.size() - 1).position() - first) / (ordered.size() - 1);
        List<Item> result = new ArrayList<>();
        for (int i = 1; i < ordered.size() - 1; i++) {
            result.add(shift(ordered.get(i).entity(), x, first + i * step - ordered.get(i).position()));
        }
        return result;
    }

    private static double edge(Bounds bounds, Edge edge) {
        return switch (edge) {
            case LEFT -> bounds.minX();
            case RIGHT -> bounds.maxX();
            case FRONT -> bounds.minZ();
            case BACK -> bounds.maxZ();
            case CENTER_X -> (bounds.minX() + bounds.maxX()) / 2;
            case CENTER_Z -> (bounds.minZ() + bounds.maxZ()) / 2;
        };
    }

    private static Item shift(Entity entity, boolean x, double delta) {
        return new Item(entity, entity.x() + (x ? delta : 0), entity.z() + (x ? 0 : delta), entity.rotationY(), false);
    }

    /**
     * 按行分组（0.5m Z 容差）后依据指定顺序（ROW_LTR / SERPENTINE / CENTER_OUT）为所选物品分配连续名称，
     * 并同步重写席位展示编号前缀；严禁改写 seatId / anchorId / slot / locked / 几何坐标，也不为非桌型物品注入 numbering 字段。
     */
    private static List<Item> renumber(List<Entity> selected, String rawPrefix, Integer start, NumberingOrder rawOrder) {
        String prefix = rawPrefix == null ? "" : rawPrefix.trim();
        if (prefix.isEmpty() || !VenueTableLayout.validNumbering(prefix, start)
                || prefix.codePointCount(0, prefix.length()) > 8) {
            throw invalid("连续编号前缀需为 1–8 个字符，起始序号为 1–9999");
        }
        NumberingOrder order = rawOrder == null ? NumberingOrder.ROW_LTR : rawOrder;
        Map<Long, List<Entity>> rowsByZ = new java.util.TreeMap<>();
        for (Entity entity : selected) {
            long rowKey = Math.round(entity.z() * 2.0);
            rowsByZ.computeIfAbsent(rowKey, k -> new ArrayList<>()).add(entity);
        }
        List<Entity> ordered = new ArrayList<>(selected.size());
        int rowIdx = 0;
        for (List<Entity> row : rowsByZ.values()) {
            if (order == NumberingOrder.SERPENTINE && rowIdx % 2 == 1) {
                row.sort(Comparator.comparingDouble(Entity::x).reversed().thenComparing(Entity::entityId));
            } else if (order == NumberingOrder.CENTER_OUT) {
                double minX = row.stream().mapToDouble(Entity::x).min().orElse(0);
                double maxX = row.stream().mapToDouble(Entity::x).max().orElse(0);
                double center = (minX + maxX) / 2.0;
                row.sort(Comparator
                        .comparingDouble((Entity e) -> Math.abs(e.x() - center))
                        .thenComparingDouble(Entity::x)
                        .thenComparing(Entity::entityId));
            } else {
                row.sort(Comparator.comparingDouble(Entity::x).thenComparing(Entity::entityId));
            }
            ordered.addAll(row);
            rowIdx += 1;
        }
        List<Item> result = new ArrayList<>(ordered.size());
        for (int i = 0; i < ordered.size(); i++) {
            Entity entity = ordered.get(i);
            int seq = start + i;
            if (seq > 9999) {
                throw invalid("连续编号序号超出 9999 上限，请调小起始值");
            }
            String tag = prefix + (seq < 10 ? "0" + seq : String.valueOf(seq));
            String seatPrefix = tag + "-";
            boolean supportsNumbering = VenueTableLayout.supports(entity.kind()) && !entity.kind().isEquipment();
            if (supportsNumbering && !VenueTableLayout.validNumbering(seatPrefix, 1)) {
                throw invalid("连续编号前缀与序号组合过长，请缩短前缀至 7 个字符以内");
            }
            List<SeatAnchor> nextAnchors = entity.anchors();
            if (!entity.anchors().isEmpty()) {
                List<SeatAnchor> renumbered = new ArrayList<>(entity.anchors().size());
                for (int k = 0; k < entity.anchors().size(); k++) {
                    SeatAnchor seat = entity.anchors().get(k);
                    int seatNo = k + 1;
                    String code = seatPrefix + (seatNo < 10 ? "0" + seatNo : String.valueOf(seatNo));
                    renumbered.add(new SeatAnchor(seat.seatId(), seat.anchorId(), seat.slot(), code,
                            seat.x(), seat.z(), seat.locked()));
                }
                nextAnchors = List.copyOf(renumbered);
            }
            SeatNumbering nextNumbering = supportsNumbering
                    ? new SeatNumbering(seatPrefix, 1)
                    : entity.numbering();
            result.add(new Item(entity, entity.x(), entity.z(), entity.rotationY(), false,
                    tag, entity.locked(), nextAnchors, nextNumbering));
        }
        return result;
    }

    private static Entity entityAt(Item item, String id, String name, boolean locked,
                                   List<SeatAnchor> seats, SeatNumbering numbering) {
        Entity source = item.source();
        return new Entity(id, source.kind(), name, item.x(), item.z(), item.yaw(), source.width(), source.depth(),
                source.height(), source.templateVersionId(), source.assetVersionId(), locked, seats, numbering);
    }

    public static String copyName(String original) {
        int points = original.codePointCount(0, original.length());
        return original.substring(0, original.offsetByCodePoints(0, Math.min(points, 77))) + " 副本";
    }

    private record CopyNumbering(List<SeatAnchor> seats, SeatNumbering numbering) { }

    /**
     * 为复制或阵列生成的新桌台顺延名称后缀，避免多份副本重名。
     */
    private static String nextCopyName(String original, Set<String> usedNames) {
        String base = original == null ? "" : original.trim();
        int idx = base.length();
        while (idx > 0 && Character.isDigit(base.charAt(idx - 1))) {
            idx -= 1;
        }
        String prefix = base;
        int nextSeq = 2;
        int width = 0;
        if (idx < base.length() && idx > 0) {
            prefix = base.substring(0, idx);
            width = base.length() - idx;
            try {
                nextSeq = Integer.parseInt(base.substring(idx)) + 1;
            } catch (NumberFormatException ignored) {
                prefix = base + " ";
                nextSeq = 2;
                width = 0;
            }
        } else {
            prefix = base + " ";
        }
        while (true) {
            String seqText = width > 0 ? String.format("%0" + width + "d", nextSeq) : Integer.toString(nextSeq);
            int maxPrefixPoints = Math.max(0, 80 - seqText.codePointCount(0, seqText.length()));
            int prefixPoints = prefix.codePointCount(0, prefix.length());
            String trimmedPrefix = prefixPoints > maxPrefixPoints
                    ? prefix.substring(0, prefix.offsetByCodePoints(0, maxPrefixPoints))
                    : prefix;
            String candidate = trimmedPrefix + seqText;
            if (usedNames.add(candidate)) return candidate;
            nextSeq += 1;
        }
    }

    /**
     * 复制或阵列带席位桌台时顺延席号，避免不同桌台重复生成 B01..B10。
     */
    private static CopyNumbering nextCopySeats(Entity original, Supplier<String> identity, Set<String> usedCodes) {
        List<SeatAnchor> origAnchors = original.anchors();
        if (origAnchors.isEmpty()) {
            return new CopyNumbering(List.of(), original.numbering());
        }
        String firstCode = origAnchors.get(0).code();
        int digitStart = firstCode.length();
        while (digitStart > 0 && Character.isDigit(firstCode.charAt(digitStart - 1))) {
            digitStart -= 1;
        }
        if (digitStart < firstCode.length()) {
            String codePrefix = original.numbering() != null ? original.numbering().prefix() : firstCode.substring(0, digitStart);
            int width = firstCode.length() - digitStart;
            int step = origAnchors.size();
            int start = original.numbering() != null
                    ? original.numbering().start() + step
                    : parseOrFallback(firstCode.substring(digitStart), 1) + step;
            while (true) {
                List<String> candidateCodes = new ArrayList<>(step);
                boolean conflict = false;
                for (int i = 0; i < step; i++) {
                    String num = width > 1 ? String.format("%0" + width + "d", start + i) : Integer.toString(start + i);
                    String code = codePrefix + num;
                    if (usedCodes.contains(code)) {
                        conflict = true;
                        break;
                    }
                    candidateCodes.add(code);
                }
                if (!conflict) {
                    usedCodes.addAll(candidateCodes);
                    List<SeatAnchor> seats = new ArrayList<>(step);
                    for (int i = 0; i < step; i++) {
                        SeatAnchor seat = origAnchors.get(i);
                        seats.add(new SeatAnchor(identity.get(), identity.get(), seat.slot(), candidateCodes.get(i),
                                seat.x(), seat.z(), false));
                    }
                    SeatNumbering nextNumbering = original.numbering() != null
                            ? new SeatNumbering(codePrefix, start)
                            : null;
                    return new CopyNumbering(seats, nextNumbering);
                }
                start += step;
            }
        }
        List<SeatAnchor> fallback = origAnchors.stream()
                .map(seat -> new SeatAnchor(identity.get(), identity.get(), seat.slot(), seat.code(),
                        seat.x(), seat.z(), false))
                .toList();
        return new CopyNumbering(fallback, original.numbering());
    }

    private static int parseOrFallback(String digits, int fallback) {
        try {
            return Integer.parseInt(digits);
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    private static boolean unchanged(Item item) {
        Entity original = item.source();
        return Math.abs(item.x() - original.x()) < EPSILON && Math.abs(item.z() - original.z()) < EPSILON
                && Math.abs(item.yaw() - original.rotationY()) < EPSILON
                && Objects.equals(item.name(), original.name())
                && item.locked() == original.locked()
                && Objects.equals(item.numbering(), original.numbering())
                && Objects.equals(item.anchors(), original.anchors());
    }

    private static double normalizeYaw(double original, double deltaDegrees) {
        if (deltaDegrees == 0) return original;
        double yaw = original + Math.toRadians(deltaDegrees);
        if (yaw > Math.PI) return yaw - 2 * Math.PI;
        if (yaw < -Math.PI) return yaw + 2 * Math.PI;
        return yaw;
    }

    private static boolean gridCount(Integer value) {
        return value != null && value >= 1 && value <= MAX_OBJECTS;
    }

    private static void capacity(VenueSceneDocument document, int added) {
        if (document.entities().size() + added > MAX_OBJECTS) {
            throw new Rejected("OBJECT_LIMIT", "操作后会超过当前 " + MAX_OBJECTS + " 件物品上限");
        }
    }

    private static double finite(Double value) {
        if (value == null || !Double.isFinite(value)) throw invalid("请填写有效的数值");
        return value;
    }

    private static Rejected invalid(String message) {
        return new Rejected("INVALID_BATCH", message);
    }

    private record EdgeEntity(Entity entity, double position) { }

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
}
