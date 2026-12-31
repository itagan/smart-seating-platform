package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.ChannelThreshold;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.FeatureStyle;
import com.seating.venue.model.VenueSceneDocument.Point3D;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** 平层矩形的编辑约束。它校验输入合法性，不生成空间检查报告或场地安全结论。 */
public final class VenueFeatureRules {
    public static final int MAX_FEATURES = 100;
    private static final double EPSILON = 0.001;
    private static final double EDGE_DISTANCE = 0.05;

    private VenueFeatureRules() { }

    /**
     * 空间要素编辑输入，保留 8 参数兼容构造，新增可选的多边形轮廓、样式、名称显隐与锁定状态。
     */
    public record Input(FeatureKind kind, String name, Double x, Double z, Double width, Double depth,
                        Source source, ChannelThreshold channelThreshold,
                        List<Point3D> outline, FeatureStyle style, Boolean showLabel, Boolean locked) {
        public Input(FeatureKind kind, String name, Double x, Double z, Double width, Double depth,
                     Source source, ChannelThreshold channelThreshold) {
            this(kind, name, x, z, width, depth, source, channelThreshold, null, null, null, null);
        }
    }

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

    public static SpaceFeature input(String featureId, Input input) {
        if (input == null || input.kind() == null || !text(input.name(), 40)
                || input.x() == null || input.z() == null || input.width() == null || input.depth() == null
                || input.source() == null || input.source().kind() == null
                || input.source().kind() == SourceKind.SURVEYED || !text(input.source().detail(), 240)) {
            throw invalid("请填写要素类型、1–40 字名称、位置、尺寸和 1–240 字来源说明");
        }
        if (input.kind() != FeatureKind.CHANNEL && input.channelThreshold() != null) {
            throw invalid("只有主通道可以设置净宽阈值");
        }
        return new SpaceFeature(featureId, input.kind(), input.name().strip(), input.x(), input.z(),
                input.width(), input.depth(), new Source(input.source().kind(), input.source().detail().strip()),
                input.channelThreshold(), input.outline(), input.style(), input.showLabel(), input.locked());
    }

    /** 新增、修改、房间调整和模板变更共用此入口，入口不会被隐式移动。 */
    public static void validate(Room room, List<SpaceFeature> features) {
        if (features.size() > MAX_FEATURES) {
            throw rejected("FEATURE_LIMIT_REACHED", "当前最多支持 100 个空间要素");
        }
        Set<String> identities = new HashSet<>();
        List<SpaceFeature> zones = new ArrayList<>();
        for (SpaceFeature feature : features) {
            if (feature.featureId() == null || !identities.add(feature.featureId())) throw invalid("空间要素身份重复或缺失");
            if (feature.kind() == null || !text(feature.name(), 40) || feature.source() == null
                    || feature.source().kind() == null || !text(feature.source().detail(), 240)
                    || !Double.isFinite(feature.x()) || !Double.isFinite(feature.z())
                    || !Double.isFinite(feature.width()) || !Double.isFinite(feature.depth())
                    || feature.width() < 0.2 || feature.depth() < 0.2) {
                throw invalid("空间要素需要有限的位置、至少 0.2 米的宽深，以及完整名称和来源：" + feature.name());
            }
            double left = feature.x() - feature.width() / 2, right = feature.x() + feature.width() / 2;
            double front = feature.z() - feature.depth() / 2, back = feature.z() + feature.depth() / 2;
            if (left < -EPSILON || front < -EPSILON || right > room.width() + EPSILON || back > room.depth() + EPSILON) {
                throw rejected("FEATURE_OUT_OF_ROOM", identity(feature) + "超出房间 " + room.width() + " × " + room.depth()
                        + " 米；当前 X " + left + "–" + right + " / Z " + front + "–" + back);
            }
            if (feature.kind() == FeatureKind.ZONE) {
                for (SpaceFeature zone : zones) {
                    if (intersects(feature, zone)) {
                        throw rejected("ZONE_OVERLAP", identity(feature) + "与分区“" + zone.name() + "”重叠，请调整边界");
                    }
                }
                zones.add(feature);
            }
            if ((feature.kind() == FeatureKind.ENTRANCE || feature.kind() == FeatureKind.EMERGENCY_EXIT) && Math.abs(left) > EDGE_DISTANCE
                    && Math.abs(right - room.width()) > EDGE_DISTANCE && Math.abs(front) > EDGE_DISTANCE
                    && Math.abs(back - room.depth()) > EDGE_DISTANCE) {
                throw rejected("ENTRANCE_NOT_ON_EDGE", identity(feature) + "须接触房间边界；当前位置 X " + feature.x()
                        + " / Z " + feature.z() + "，房间 " + room.width() + " × " + room.depth() + " 米");
            }
            if (feature.kind() == FeatureKind.CHANNEL) {
                ChannelThreshold threshold = feature.channelThreshold();
                if (threshold == null || !Double.isFinite(threshold.minimumWidth()) || threshold.minimumWidth() < 0.2
                        || threshold.minimumWidth() > Math.min(feature.width(), feature.depth())
                        || !text(threshold.sourceDetail(), 120)) {
                    throw rejected("INVALID_CHANNEL_THRESHOLD", "主通道阈值须为 0.2 米至通道短边，且填写 1–120 字阈值来源");
                }
            } else if (feature.channelThreshold() != null) {
                throw invalid("只有主通道可以设置净宽阈值");
            }
        }
    }

    public static void validateLayout(VenueSceneDocument document) {
        validate(document.room(), document.features());
        for (Entity entity : document.entities()) {
            if (!VenueFootprint.fits(document.room(), entity, entity.x(), entity.z(), entity.rotationY())) {
                throw rejected("PLACEMENT_OUT_OF_ROOM", "房间变更后物品或席位越界：" + entity.name());
            }
        }
    }

    private static boolean intersects(SpaceFeature a, SpaceFeature b) {
        return a.x() - a.width() / 2 < b.x() + b.width() / 2 - EPSILON
                && a.x() + a.width() / 2 > b.x() - b.width() / 2 + EPSILON
                && a.z() - a.depth() / 2 < b.z() + b.depth() / 2 - EPSILON
                && a.z() + a.depth() / 2 > b.z() - b.depth() / 2 + EPSILON;
    }

    private static boolean text(String value, int limit) {
        return value != null && !value.isBlank() && value.codePointCount(0, value.length()) <= limit;
    }

    private static String identity(SpaceFeature feature) {
        return "“" + feature.name() + "”（" + feature.featureId() + "）";
    }

    private static Rejected invalid(String message) {
        return rejected("INVALID_SPACE_FEATURE", message);
    }

    private static Rejected rejected(String code, String message) {
        return new Rejected(code, message);
    }
}
