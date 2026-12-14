package com.seating.venue.seating;

import com.seating.venue.model.VenuePlacementCatalog;
import com.seating.venue.model.VenuePlacementCatalog.Preset;
import com.seating.venue.model.VenuePlacementCatalog.Slot;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.CoordinateSystem;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.Origin;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import com.seating.venue.model.VenueSceneValidator;

import java.util.ArrayList;
import java.util.List;

import static com.seating.venue.seating.SeatingContracts.Assignment;
import static com.seating.venue.seating.SeatingContracts.Person;
import static com.seating.venue.seating.SeatingContracts.SeatState;

/**
 * 本地合成多规模会场案例库，覆盖百人、千人、三千六百人及万人体育馆四档尺度的几何与参会人员。
 * 几何均以工程合成标识标定，严格区分于真实场地测绘数据。
 */
public final class SeatingShowcaseCatalog {
    private static final String[] SURNAMES = {"张", "王", "李", "刘", "陈", "杨", "黄", "赵", "周", "吴", "徐", "孙", "马", "胡"};
    private static final String[] GIVENS = {"伟", "敏", "娜", "静", "磊", "强", "洋", "勇", "杰", "明", "秀英", "芳", "涛", "超", "宇", "晨"};
    private static final String[] DEPTS = {"研发中心", "产品设计", "市场商务", "合作伙伴", "特邀嘉宾", "运营保障"};

    public enum CaseKey {
        CASE_100("case-100", "showcase-100", "百人案例 · 圆桌宴会厅 (120席)", "百人圆桌宴会厅", "120席", 120, 120, 108),
        CASE_1000("case-1000", "showcase-1000", "千人案例 · 国际会议中心 (1,008席)", "千人国际峰会厅", "1,008席", 1008, 960, 840),
        CASE_3600("case-3600", "showcase-3600", "几千人案例 · 三区会展中心 (3,600席)", "三千人会展主厅", "3,600席", 3600, 3200, 2880),
        CASE_10000("case-10000", "showcase-10000", "万人案例 · 万人体育馆看台 (10,000席)", "万人体育馆会场", "10,000席", 10000, 9200, 8400);

        final String key;
        final String eventId;
        final String eventName;
        final String roomName;
        final String scaleBadge;
        final int expectedSeats;
        final int peopleCount;
        final int assignedCount;

        CaseKey(String key, String eventId, String eventName, String roomName, String scaleBadge,
                int expectedSeats, int peopleCount, int assignedCount) {
            this.key = key;
            this.eventId = eventId;
            this.eventName = eventName;
            this.roomName = roomName;
            this.scaleBadge = scaleBadge;
            this.expectedSeats = expectedSeats;
            this.peopleCount = peopleCount;
            this.assignedCount = assignedCount;
        }

        public static CaseKey fromKey(String raw) {
            for (CaseKey value : values()) {
                if (value.key.equals(raw)) {
                    return value;
                }
            }
            return null;
        }
    }

    public record CaseDescriptor(String caseKey, String eventId, String title, String scaleBadge,
                                 int seatCount, double width, double depth, double height, String description) { }

    public record ShowcaseData(VenueSceneDocument document, List<Person> people,
                               List<Assignment> assignments, List<SeatState> seatStates) { }

    private SeatingShowcaseCatalog() {
    }

    public static List<CaseDescriptor> descriptors() {
        return List.of(
                new CaseDescriptor("case-100", "showcase-100", "百人圆桌宴会厅", "120 席", 120, 38, 30, 7,
                        "12 桌 10 人圆桌配主舞台与嘉宾前区，适合闭门峰会与颁奖晚宴"),
                new CaseDescriptor("case-1000", "showcase-1000", "千人国际峰会厅", "1,008 席", 1008, 50, 46, 14,
                        "84 组剧院长排划分前中后三区，含中央主通道与多出入口疏散指引"),
                new CaseDescriptor("case-3600", "showcase-3600", "三千人综合会展中心", "3,600 席", 3600, 116, 88, 18,
                        "前排课桌研讨区配东中西三大剧院区，含立柱避让与场馆主干道"),
                new CaseDescriptor("case-10000", "showcase-10000", "万人体育馆中央看台", "10,000 席", 10000, 224, 188, 36,
                        "8 大环形看台围绕中央舞台布置 500 组看台长排，完整检验万席缩放与查座导览"));
    }

    public static ShowcaseData build(CaseKey caseKey, String sceneIdPrefix) {
        VenueSceneDocument doc = switch (caseKey) {
            case CASE_100 -> build100(sceneIdPrefix);
            case CASE_1000 -> build1000(sceneIdPrefix);
            case CASE_3600 -> build3600(sceneIdPrefix);
            case CASE_10000 -> build10000(sceneIdPrefix);
        };
        VenueSceneValidator.validate(doc);
        List<SeatAnchor> allSeats = doc.entities().stream().flatMap(entity -> entity.anchors().stream()).toList();
        if (allSeats.size() != caseKey.expectedSeats) {
            throw new IllegalStateException("预期席位数与生成结果不一致: " + allSeats.size());
        }
        List<Person> people = buildPeople(caseKey);
        List<Assignment> assignments = new ArrayList<>(caseKey.assignedCount);
        List<SeatState> seatStates = new ArrayList<>();
        int lockCount = Math.min(8, Math.max(2, caseKey.assignedCount / 60));
        for (int i = 0; i < caseKey.assignedCount; i++) {
            boolean locked = i < lockCount;
            String seatId = allSeats.get(i).seatId();
            assignments.add(new Assignment(seatId, people.get(i).personId(), locked));
            if (locked) {
                seatStates.add(new SeatState(seatId, true, false));
            }
        }
        int disableCount = Math.min(6, Math.max(2, (allSeats.size() - caseKey.assignedCount) / 3));
        for (int k = 0; k < disableCount; k++) {
            String seatId = allSeats.get(allSeats.size() - 1 - k).seatId();
            seatStates.add(new SeatState(seatId, false, true));
        }
        return new ShowcaseData(doc, people, assignments, seatStates);
    }

    private static VenueSceneDocument build100(String sceneId) {
        Source src = source("百人圆桌宴会工程合成案例");
        Room room = new Room(sceneId + "-room", "百人圆桌宴会厅", 38, 30, 7, src);
        List<Entity> entities = new ArrayList<>();
        entities.add(equip(sceneId + "-screen", EntityKind.SCREEN, "主大屏", 19, 1.4, 8, 0.4, 3.2));
        entities.add(equip(sceneId + "-stage", EntityKind.STAGE, "主舞台", 19, 3.6, 12, 3.2, 0.6));

        Preset roundPreset = VenuePlacementCatalog.find("round-v1").orElseThrow();
        double[] xs = {7.0, 15.0, 23.0, 31.0};
        double[] zs = {10.5, 17.5, 24.5};
        int seq = 0;
        for (int r = 0; r < zs.length; r++) {
            for (int c = 0; c < xs.length; c++) {
                int tableNo = r * xs.length + c + 1;
                String prefix = "T" + pad2(tableNo);
                List<SeatAnchor> anchors = new ArrayList<>(10);
                for (int k = 0; k < roundPreset.slots().size(); k++) {
                    Slot slot = roundPreset.slots().get(k);
                    seq++;
                    String sid = sceneId + "-s" + padN(seq, 4);
                    anchors.add(new SeatAnchor(sid, sceneId + "-a" + padN(seq, 4), slot.slot(),
                            prefix + "-" + pad2(k + 1), slot.x(), slot.z(), r == 0 && k < 2 && c < 2));
                }
                entities.add(new Entity(sceneId + "-t" + pad2(tableNo), EntityKind.ROUND_TABLE,
                        pad2(tableNo) + "号圆桌", xs[c], zs[r], 0,
                        roundPreset.width(), roundPreset.depth(), roundPreset.height(),
                        roundPreset.templateVersionId(), null, false, anchors, null));
            }
        }
        List<SpaceFeature> features = List.of(
                feature("zone-vip", FeatureKind.ZONE, "前排嘉宾桌区", 19, 10.5, 34, 6.4, src),
                feature("zone-main", FeatureKind.ZONE, "标准圆桌区", 19, 21.0, 34, 12.8, src),
                feature("entry-south", FeatureKind.ENTRANCE, "南礼仪主入口", 19, 29.6, 5, 0.8, src),
                feature("entry-east", FeatureKind.ENTRANCE, "东侧入口", 37.6, 15.0, 0.8, 4.0, src)
        );
        return doc(sceneId, room, entities, features);
    }

    private static VenueSceneDocument build1000(String sceneId) {
        Source src = source("千人剧院式国际峰会工程合成案例");
        Room room = new Room(sceneId + "-room", "千人国际峰会厅", 50, 46, 14, src);
        List<Entity> entities = new ArrayList<>();
        entities.add(equip(sceneId + "-screen", EntityKind.SCREEN, "超宽主屏", 25, 1.8, 14, 0.5, 4.5));
        entities.add(equip(sceneId + "-stage", EntityKind.STAGE, "主席主舞台", 25, 4.5, 20, 4.2, 0.8));
        entities.add(equip(sceneId + "-podium", EntityKind.PODIUM, "主讲台", 29.5, 4.5, 1.2, 0.9, 1.2));

        Preset theater = VenuePlacementCatalog.find("theater-v1").orElseThrow();
        double[] colsX = {8.0, 14.2, 20.4, 29.6, 35.8, 42.0};
        int rows = 14;
        int seq = 0;
        for (int r = 0; r < rows; r++) {
            double z = 11.5 + r * 2.15;
            String zoneTag = r < 5 ? "A" : r < 10 ? "B" : "C";
            for (int c = 0; c < colsX.length; c++) {
                String codePrefix = zoneTag + pad2(r + 1) + "C" + (c + 1);
                List<SeatAnchor> anchors = new ArrayList<>(12);
                for (int k = 0; k < theater.slots().size(); k++) {
                    Slot slot = theater.slots().get(k);
                    seq++;
                    String sid = sceneId + "-s" + padN(seq, 4);
                    anchors.add(new SeatAnchor(sid, sceneId + "-a" + padN(seq, 4), slot.slot(),
                            codePrefix + "-" + pad2(k + 1), slot.x(), slot.z(), r == 0 && c >= 2 && c <= 3 && k < 2));
                }
                entities.add(new Entity(sceneId + "-r" + pad2(r + 1) + "-c" + (c + 1), EntityKind.THEATER,
                        zoneTag + "区 " + (r + 1) + "排" + (c + 1) + "段", colsX[c], z, 0,
                        theater.width(), theater.depth(), theater.height(),
                        theater.templateVersionId(), null, false, anchors, null));
            }
        }
        List<SpaceFeature> features = List.of(
                feature("zone-front", FeatureKind.ZONE, "前排特邀区", 25, 15.8, 43, 10.6, src),
                feature("zone-mid", FeatureKind.ZONE, "中区标准席", 25, 26.5, 43, 10.6, src),
                feature("zone-back", FeatureKind.ZONE, "后区观礼席", 25, 36.4, 43, 8.6, src),
                channel("aisle-center", "中央主走道", 25, 26.2, 3.4, 30.0, 2.4, src),
                feature("entry-south", FeatureKind.ENTRANCE, "南主检票口", 25, 45.5, 8, 1.0, src),
                feature("entry-west", FeatureKind.ENTRANCE, "西侧入口", 0.5, 25, 1.0, 4.5, src),
                feature("entry-east", FeatureKind.ENTRANCE, "东侧入口", 49.5, 25, 1.0, 4.5, src)
        );
        return doc(sceneId, room, entities, features);
    }

    private static VenueSceneDocument build3600(String sceneId) {
        Source src = source("三千六百人三区会展工程合成案例");
        Room room = new Room(sceneId + "-room", "三千人综合会展主厅", 116, 88, 18, src);
        List<Entity> entities = new ArrayList<>();
        entities.add(equip(sceneId + "-screen", EntityKind.SCREEN, "会展巨幕主屏", 58, 2.2, 28, 0.6, 6.0));
        entities.add(equip(sceneId + "-stage", EntityKind.STAGE, "主报告舞台", 58, 6.0, 36, 5.4, 1.1));
        entities.add(equip(sceneId + "-podium", EntityKind.PODIUM, "主讲台", 63.5, 6.0, 1.4, 1.0, 1.2));

        Preset classroom = VenuePlacementCatalog.find("classroom-v1").orElseThrow();
        Preset theater = VenuePlacementCatalog.find("theater-v1").orElseThrow();
        int seq = 0;

        // 前排课桌式VIP区：5 排 × 12 桌 = 60 组 × 6 席 = 360 席
        for (int r = 0; r < 5; r++) {
            double z = 14.2 + r * 3.1;
            for (int c = 0; c < 12; c++) {
                double x = 8.0 + c * 8.4 + (c >= 4 ? 2.8 : 0) + (c >= 8 ? 2.8 : 0);
                String prefix = "V" + (r + 1) + "-" + pad2(c + 1);
                List<SeatAnchor> anchors = new ArrayList<>(6);
                for (int k = 0; k < classroom.slots().size(); k++) {
                    Slot slot = classroom.slots().get(k);
                    seq++;
                    String sid = sceneId + "-s" + padN(seq, 5);
                    anchors.add(new SeatAnchor(sid, sceneId + "-a" + padN(seq, 5), slot.slot(),
                            prefix + "-" + pad2(k + 1), slot.x(), slot.z(), r == 0 && c >= 4 && c <= 7 && k == 0));
                }
                entities.add(new Entity(sceneId + "-cls-" + r + "-" + c, EntityKind.CLASSROOM,
                        "前区课桌 V" + (r + 1) + "-" + (c + 1), x, z, 0,
                        classroom.width(), classroom.depth(), classroom.height(),
                        classroom.templateVersionId(), null, false, anchors, null));
            }
        }

        // 东/中/西三大剧院区域：各 15 排 × 6 组 = 270 组 × 12 席 = 3,240 席
        double[] wingStartX = {7.0, 43.5, 80.0};
        String[] wingCode = {"W", "M", "E"};
        String[] wingName = {"西区", "中区", "东区"};
        for (int w = 0; w < 3; w++) {
            for (int r = 0; r < 15; r++) {
                double z = 34.0 + r * 2.95;
                for (int c = 0; c < 6; c++) {
                    double x = wingStartX[w] + c * 5.8;
                    String prefix = wingCode[w] + pad2(r + 1) + "-" + (c + 1);
                    List<SeatAnchor> anchors = new ArrayList<>(12);
                    for (int k = 0; k < theater.slots().size(); k++) {
                        Slot slot = theater.slots().get(k);
                        seq++;
                        String sid = sceneId + "-s" + padN(seq, 5);
                        anchors.add(new SeatAnchor(sid, sceneId + "-a" + padN(seq, 5), slot.slot(),
                                prefix + "-" + pad2(k + 1), slot.x(), slot.z(), false));
                    }
                    entities.add(new Entity(sceneId + "-th-" + w + "-" + r + "-" + c, EntityKind.THEATER,
                            wingName[w] + " " + (r + 1) + "排" + (c + 1) + "段", x, z, 0,
                            theater.width(), theater.depth(), theater.height(),
                            theater.templateVersionId(), null, false, anchors, null));
                }
            }
        }

        List<SpaceFeature> features = List.of(
                feature("zone-vip", FeatureKind.ZONE, "前排VIP研讨区", 58, 20.5, 106, 15.5, src),
                feature("zone-west", FeatureKind.ZONE, "西主会议区", 21.5, 55.0, 34, 46, src),
                feature("zone-center", FeatureKind.ZONE, "中轴报告区", 58.0, 55.0, 34, 46, src),
                feature("zone-east", FeatureKind.ZONE, "东主会议区", 94.5, 55.0, 34, 46, src),
                channel("aisle-w", "西主通道", 39.8, 55.0, 2.6, 46, 2.2, src),
                channel("aisle-e", "东主通道", 76.2, 55.0, 2.6, 46, 2.2, src),
                feature("col-w", FeatureKind.COLUMN, "西侧承重柱", 39.8, 30.8, 1.4, 1.4, src),
                feature("col-e", FeatureKind.COLUMN, "东侧承重柱", 76.2, 30.8, 1.4, 1.4, src),
                feature("entry-s1", FeatureKind.ENTRANCE, "南中主检票口", 58, 87.4, 10, 1.2, src),
                feature("entry-s2", FeatureKind.ENTRANCE, "南西侧入口", 21.5, 87.4, 6, 1.2, src),
                feature("entry-s3", FeatureKind.ENTRANCE, "南东侧入口", 94.5, 87.4, 6, 1.2, src),
                feature("entry-north", FeatureKind.ENTRANCE, "VIP北侧通道", 0.6, 18.0, 1.2, 4.5, src)
        );
        return doc(sceneId, room, entities, features);
    }

    private static VenueSceneDocument build10000(String sceneId) {
        Source src = source("万人体育馆看台工程合成案例");
        double roomW = 224.0;
        double roomD = 188.0;
        double cx = roomW / 2.0;
        double cz = roomD / 2.0;
        Room room = new Room(sceneId + "-room", "万人体育馆中央会场", roomW, roomD, 36, src);

        List<Entity> entities = new ArrayList<>(504);
        entities.add(equip(sceneId + "-stage", EntityKind.STAGE, "中央环形舞台", cx, cz, 24, 16, 1.5));
        entities.add(equip(sceneId + "-screen", EntityKind.SCREEN, "四面吊顶主大屏", cx, cz - 8.8, 18, 0.8, 5.2));

        // 20 席单排看台标准槽位，宽 11.4m × 深 0.85m
        List<Slot> bankSlots = new ArrayList<>(20);
        for (int k = 0; k < 20; k++) {
            double localX = (k - 9.5) * 0.54;
            bankSlots.add(new Slot("anchor-" + (k + 1), pad2(k + 1), Math.round(localX * 1000.0) / 1000.0, 0.0));
        }

        int seq = 0;
        // 1. 内场四面 VIP 前排看台：4 组 × 20 席 = 80 席
        String[] vipDirs = {"E", "S", "W", "N"};
        for (int d = 0; d < 4; d++) {
            double theta = d * Math.PI / 2.0;
            seq = addStadiumRow(sceneId, entities, bankSlots, seq,
                    cx + 34.0 * Math.cos(theta), cz + 34.0 * Math.sin(theta),
                    wrapAngle(-(theta + Math.PI / 2.0)),
                    "内场VIP " + vipDirs[d], "V" + vipDirs[d], true);
        }

        // 2. 8 大环形看台区：主向 4 个区各 32 排 × 2 段，斜向 4 个区各 30 排 × 2 段 = 496 组 × 20 席 = 9,920 席
        String[] standCode = {"E", "SE", "S", "SW", "W", "NW", "N", "NE"};
        String[] standName = {"东主看台", "东南看台", "南主看台", "西南看台", "西主看台", "西北看台", "北主看台", "东北看台"};
        for (int s = 0; s < 8; s++) {
            double baseAngle = s * Math.PI / 4.0;
            int tiers = (s % 2 == 0) ? 32 : 30;
            for (int t = 0; t < tiers; t++) {
                double radius = 42.5 + t * 1.42;
                for (int sub = 0; sub < 2; sub++) {
                    double angle = baseAngle + (sub == 0 ? -0.162 : 0.162);
                    double px = cx + radius * Math.cos(angle);
                    double pz = cz + radius * Math.sin(angle);
                    double yaw = wrapAngle(-(angle + Math.PI / 2.0));
                    String rowTag = standCode[s] + pad2(t + 1) + (sub == 0 ? "L" : "R");
                    seq = addStadiumRow(sceneId, entities, bankSlots, seq, px, pz, yaw,
                            standName[s] + (t + 1) + "排" + (sub == 0 ? "左段" : "右段"), rowTag, false);
                }
            }
        }

        // 八个互不重叠的外围看台分区，覆盖全部 10,000 个世界坐标点
        List<SpaceFeature> features = List.of(
                feature("zone-n", FeatureKind.ZONE, "N · 北主看台", 112.0, 34.0, 60.0, 68.0, src),
                feature("zone-ne", FeatureKind.ZONE, "NE · 东北看台", 183.0, 34.0, 82.0, 68.0, src),
                feature("zone-e", FeatureKind.ZONE, "E · 东主看台", 183.0, 94.0, 82.0, 52.0, src),
                feature("zone-se", FeatureKind.ZONE, "SE · 东南看台", 183.0, 154.0, 82.0, 68.0, src),
                feature("zone-s", FeatureKind.ZONE, "S · 南主看台", 112.0, 154.0, 60.0, 68.0, src),
                feature("zone-sw", FeatureKind.ZONE, "SW · 西南看台", 41.0, 154.0, 82.0, 68.0, src),
                feature("zone-w", FeatureKind.ZONE, "W · 西主看台", 41.0, 94.0, 82.0, 52.0, src),
                feature("zone-nw", FeatureKind.ZONE, "NW · 西北看台", 41.0, 34.0, 82.0, 68.0, src),
                feature("entry-north", FeatureKind.ENTRANCE, "北主检票口", 112.0, 1.0, 16.0, 2.0, src),
                feature("entry-south", FeatureKind.ENTRANCE, "南主检票口", 112.0, 187.0, 16.0, 2.0, src),
                feature("entry-west", FeatureKind.ENTRANCE, "西主检票口", 1.0, 94.0, 2.0, 16.0, src),
                feature("entry-east", FeatureKind.ENTRANCE, "东主检票口", 223.0, 94.0, 2.0, 16.0, src)
        );
        return doc(sceneId, room, entities, features);
    }

    private static int addStadiumRow(String sceneId, List<Entity> entities, List<Slot> bankSlots, int seq,
                                     double x, double z, double yaw, String label, String rowTag, boolean vip) {
        List<SeatAnchor> anchors = new ArrayList<>(bankSlots.size());
        int current = seq;
        for (int k = 0; k < bankSlots.size(); k++) {
            Slot slot = bankSlots.get(k);
            current++;
            String sid = sceneId + "-s" + padN(current, 5);
            anchors.add(new SeatAnchor(sid, sceneId + "-a" + padN(current, 5), slot.slot(),
                    rowTag + "-" + pad2(k + 1), slot.x(), slot.z(), vip && k < 2));
        }
        entities.add(new Entity(sceneId + "-blk-" + padN(entities.size(), 4), EntityKind.THEATER,
                label, round2(x), round2(z), Math.max(-Math.PI, Math.min(Math.PI, Math.round(yaw * 10000.0) / 10000.0)),
                11.4, 0.85, 0.9, "theater-v1", null, false, anchors, null));
        return current;
    }

    private static List<Person> buildPeople(CaseKey caseKey) {
        List<Person> people = new ArrayList<>(caseKey.peopleCount);
        String prefix = switch (caseKey) {
            case CASE_100 -> "B100";
            case CASE_1000 -> "K1000";
            case CASE_3600 -> "M3600";
            case CASE_10000 -> "W10000";
        };
        int vipBoundary = Math.max(8, caseKey.peopleCount / 20);
        for (int i = 1; i <= caseKey.peopleCount; i++) {
            String pid = prefix + "-p" + padN(i, 5);
            String ext = prefix + "-" + padN(i, 5);
            String name;
            String dept;
            if (i == 3) {
                name = "张伟";
                dept = "研发中心";
            } else if (i == 28) {
                name = "张伟";
                dept = "市场商务";
            } else if (i == 7 || i == 42) {
                name = "李敏";
                dept = i == 7 ? "特邀嘉宾" : "合作伙伴";
            } else {
                String surname = SURNAMES[(i * 3) % SURNAMES.length];
                String given = GIVENS[(i * 7 + i / 5) % GIVENS.length];
                if (("张".equals(surname) && "伟".equals(given)) || ("李".equals(surname) && "敏".equals(given))) {
                    given = "明";
                }
                name = surname + given;
                dept = DEPTS[(i / 6) % DEPTS.length];
            }
            boolean isVip = i <= vipBoundary;
            people.add(new Person(pid, ext, name, dept, isVip ? "特邀嘉宾" : "参会代表",
                    isVip ? "VIP" : "STANDARD", "CONFIRMED"));
        }
        return people;
    }

    private static VenueSceneDocument doc(String sceneId, Room room, List<Entity> entities, List<SpaceFeature> features) {
        return new VenueSceneDocument(VenueSceneDocument.CURRENT_VERSION, sceneId, CoordinateSystem.Y_UP_METERS,
                Origin.NORTHWEST_FLOOR, room, entities, features);
    }

    private static Source source(String detail) {
        return new Source(SourceKind.SYNTHETIC, "工程合成 · " + detail + "（非实测场地）");
    }

    private static Entity equip(String id, EntityKind kind, String name, double x, double z, double w, double d, double h) {
        String templateId = switch (kind) {
            case SCREEN -> "screen-v1";
            case PODIUM -> "podium-v1";
            default -> "stage-v1";
        };
        return new Entity(id, kind, name, x, z, 0, w, d, h, templateId, null, false, List.of(), null);
    }

    private static SpaceFeature feature(String id, FeatureKind kind, String name, double x, double z,
                                        double w, double d, Source src) {
        return new SpaceFeature(id, kind, name, x, z, w, d, src, null);
    }

    private static SpaceFeature channel(String id, String name, double x, double z, double w, double d,
                                        double minWidth, Source src) {
        return new SpaceFeature(id, FeatureKind.CHANNEL, name, x, z, w, d, src,
                new VenueSceneDocument.ChannelThreshold(minWidth, "合成主通道宽度约束"));
    }

    private static double wrapAngle(double yaw) {
        double wrapped = yaw;
        while (wrapped > Math.PI - 0.0002) wrapped -= 2 * Math.PI;
        while (wrapped < -Math.PI + 0.0002) wrapped += 2 * Math.PI;
        return wrapped;
    }

    private static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    private static String pad2(int value) {
        return value < 10 ? "0" + value : Integer.toString(value);
    }

    private static String padN(int value, int width) {
        String raw = Integer.toString(value);
        if (raw.length() >= width) return raw;
        return "0".repeat(width - raw.length()) + raw;
    }
}
