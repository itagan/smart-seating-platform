package com.seating.venue.model;

import com.seating.venue.model.VenueFootprint.Bounds;
import com.seating.venue.model.VenueFootprint.SeatPoint;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/** Plans one all-or-nothing batch without allocating any persisted identities. */
public final class VenueBatchLayout {
    public static final int MAX_OBJECTS = 2000;
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,63}");
    private static final double EPSILON = 1e-9;

    private VenueBatchLayout() { }

    public enum Mode { MOVE, COPY, ARRAY, ALIGN, DISTRIBUTE, DELETE }
    public enum Edge { LEFT, RIGHT, FRONT, BACK, CENTER_X, CENTER_Z }
    public enum Axis { X, Z }

    /** Positions/spacing in metres, and a relative rotation in degrees for MOVE. */
    public record Input(Mode mode, List<String> entityIds, Double dx, Double dz, Double yawDegrees,
                        Integer rows, Integer columns, Double spacingX, Double spacingZ, Edge edge, Axis axis) { }

    /** Source geometry always stays intact until a whole valid plan is applied. */
    public record Item(Entity source, double x, double z, double yaw, boolean copy) { }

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
            Map<String, Entity> changed = new HashMap<>();
            List<Entity> copies = new ArrayList<>();
            for (Item item : items) {
                Entity original = item.source();
                if (item.copy()) {
                    List<SeatAnchor> seats = original.anchors().stream()
                            .map(seat -> new SeatAnchor(identity.get(), identity.get(), seat.slot(), seat.code(),
                                    seat.x(), seat.z(), false)).toList();
                    copies.add(entityAt(item, identity.get(), copyName(original.name()), false, seats));
                } else {
                    changed.put(original.entityId(), entityAt(item, original.entityId(),
                            original.name(), original.locked(), original.anchors()));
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
            if (entity.locked() && input.mode() != Mode.COPY) {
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
            default:
                throw invalid("不支持的批量操作");
        }
        items.removeIf(item -> !item.copy() && unchanged(item));
        if (items.isEmpty() && removed.isEmpty()) throw new Rejected("NO_CHANGE", "没有需要保存的变化");
        for (Item item : items) {
            if (!fits(document.room(), item)) {
                throw new Rejected("PLACEMENT_OUT_OF_ROOM", "物品或座位超出房间：" + item.source().name());
            }
        }
        return new Plan(input.mode(), items, removed);
    }

    private static List<Item> align(List<Entity> selected, Edge edge) {
        if (selected.size() < 2 || edge == null) throw invalid("对齐需要至少两个物品和一个方向");
        boolean x = edge == Edge.LEFT || edge == Edge.RIGHT || edge == Edge.CENTER_X;
        List<Double> positions = selected.stream().map(entity -> edge(bounds(entity), edge)).toList();
        double reference;
        if (edge == Edge.RIGHT || edge == Edge.BACK) {
            reference = positions.stream().mapToDouble(Double::doubleValue).max().orElseThrow();
        } else if (edge == Edge.CENTER_X || edge == Edge.CENTER_Z) {
            reference = positions.stream().mapToDouble(Double::doubleValue).average().orElseThrow();
        } else {
            reference = positions.stream().mapToDouble(Double::doubleValue).min().orElseThrow();
        }
        List<Item> result = new ArrayList<>();
        for (int i = 0; i < selected.size(); i++) {
            result.add(shift(selected.get(i), x, reference - positions.get(i)));
        }
        return result;
    }

    private static List<Item> distribute(List<Entity> selected, Axis axis) {
        if (selected.size() < 3 || axis == null) throw invalid("等距分布需要至少三个物品和一个轴");
        boolean x = axis == Axis.X;
        Edge leading = x ? Edge.LEFT : Edge.FRONT;
        List<EdgeEntity> ordered = selected.stream().map(entity -> new EdgeEntity(entity, edge(bounds(entity), leading)))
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

    private static Bounds bounds(Entity entity) {
        return VenueFootprint.bounds(entity.width(), entity.depth(), seatPoints(entity), entity.x(), entity.z(), entity.rotationY());
    }

    private static List<SeatPoint> seatPoints(Entity entity) {
        return entity.anchors().stream().map(seat -> new SeatPoint(seat.x(), seat.z())).toList();
    }

    private static boolean fits(Room room, Item item) {
        Entity entity = item.source();
        return VenueFootprint.fits(room, entity.width(), entity.depth(), entity.height(), seatPoints(entity),
                item.x(), item.z(), item.yaw());
    }

    private static Entity entityAt(Item item, String id, String name, boolean locked, List<SeatAnchor> seats) {
        Entity source = item.source();
        return new Entity(id, source.kind(), name, item.x(), item.z(), item.yaw(), source.width(), source.depth(),
                source.height(), source.templateVersionId(), source.assetVersionId(), locked, seats, source.numbering());
    }

    public static String copyName(String original) {
        int points = original.codePointCount(0, original.length());
        return original.substring(0, original.offsetByCodePoints(0, Math.min(points, 77))) + " 副本";
    }

    private static boolean unchanged(Item item) {
        Entity original = item.source();
        return Math.abs(item.x() - original.x()) < EPSILON && Math.abs(item.z() - original.z()) < EPSILON
                && Math.abs(item.yaw() - original.rotationY()) < EPSILON;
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
