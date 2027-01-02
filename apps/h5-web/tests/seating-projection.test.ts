import { describe, expect, it } from "vitest";
import { renderQrSvg } from "../src/lib/qrcode";
import {
  buildSeatSpatialGrid,
  buildSeatingProjection,
  computeLegendCounts,
  computeSeatElevationMeters,
  findPeerSeats,
  findTableLockTargets,
  formatSeatRoute,
  nearestEntranceGuide,
  parseDeepLinkHash,
  pickNearestSeatFromGrid,
  pickRepresentativeTableSeat,
  searchPlanProjection,
  seatMatchesLegendFilter,
  selectRepresentativeAttendeeSeat,
  summarizeTableSeats,
  validateAssignCandidate,
  validateSwapCandidate,
} from "../src/lib/seating-projection";
import type { VenueSceneDocument } from "../src/types/seating";

const sampleDocument: VenueSceneDocument = {
  schemaVersion: 2,
  sceneId: "scene-1",
  coordinateSystem: "Y_UP_METERS",
  origin: "NORTHWEST_FLOOR",
  room: {
    roomId: "room-1",
    name: "测试宴会厅",
    width: 30,
    depth: 20,
    height: 6,
    source: { kind: "SYNTHETIC", detail: "测试样例" },
  },
  features: [
    {
      featureId: "zone-vip",
      kind: "ZONE",
      name: "前区嘉宾区",
      x: 10,
      z: 8,
      width: 12,
      depth: 8,
      source: { kind: "SYNTHETIC", detail: "分区" },
      channelThreshold: null,
    },
    {
      featureId: "ent-south",
      kind: "ENTRANCE",
      name: "南主入口",
      x: 15,
      z: 20,
      width: 2,
      depth: 0.4,
      source: { kind: "SYNTHETIC", detail: "入口" },
      channelThreshold: null,
    },
  ],
  entities: [
    {
      entityId: "tbl-1",
      templateVersionId: "preset-round",
      kind: "ROUND_TABLE",
      name: "1号圆桌",
      x: 10,
      z: 8,
      rotationY: 0,
      width: 1.8,
      depth: 1.8,
      height: 0.75,
      assetVersionId: null,
      locked: false,
      anchors: [
        { seatId: "seat-1", anchorId: "a-1", slot: "s1", code: "B01-01", x: 1.2, z: 0, locked: false },
        { seatId: "seat-2", anchorId: "a-2", slot: "s2", code: "B01-02", x: 0, z: 1.2, locked: false },
        { seatId: "seat-3", anchorId: "a-3", slot: "s3", code: "B01-03", x: -1.2, z: 0, locked: false },
        { seatId: "seat-4", anchorId: "a-4", slot: "s4", code: "B01-04", x: 0, z: -1.2, locked: false },
      ],
    },
  ],
};

const people = [
  { personId: "p1", externalId: "E001", name: "张伟", department: "研发中心", title: "总监", vipLevel: "VIP", status: "ACTIVE" },
  { personId: "p2", externalId: "E002", name: "张伟", department: "市场商务", title: "经理", vipLevel: "NORMAL", status: "ACTIVE" },
  { personId: "p3", externalId: "E003", name: "李敏", department: "产品设计", title: "架构师", vipLevel: "NORMAL", status: "ACTIVE" },
];

describe("h5 seating projection", () => {
  it("projects world seat coordinates, zone rollups, and unassigned attendees by stable IDs", () => {
    const projection = buildSeatingProjection(
      sampleDocument,
      people,
      [
        { seatId: "seat-1", personId: "p1", locked: true },
        { seatId: "seat-2", personId: "p2", locked: false },
      ],
      [{ seatId: "seat-4", locked: false, disabled: true }],
    );

    expect(projection.totals).toEqual({
      totalSeats: 4,
      occupiedSeats: 2,
      availableSeats: 1,
      lockedSeats: 1,
      disabledSeats: 1,
      unassignedPeopleCount: 1,
    });
    expect(projection.zones[0]).toEqual({
      featureId: "zone-vip",
      name: "前区嘉宾区",
      totalSeats: 4,
      occupiedSeats: 2,
      availableSeats: 1,
      lockedSeats: 1,
      disabledSeats: 1,
    });
    expect(projection.seatById.get("seat-1")?.x).toBeCloseTo(11.2, 4);
    expect(projection.unassignedPeople.map(p => p.personId)).toEqual(["p3"]);
  });

  it("lets explicit seatState.locked=false override default anchor/entity lock", () => {
    const lockedDoc: VenueSceneDocument = {
      ...sampleDocument,
      entities: sampleDocument.entities.map(entity => ({
        ...entity,
        locked: true,
        anchors: entity.anchors.map((a, idx) => (idx === 0 ? { ...a, locked: true } : a)),
      })),
    };
    const projection = buildSeatingProjection(
      lockedDoc,
      people,
      [{ seatId: "seat-1", personId: "p1", locked: false }],
      [{ seatId: "seat-1", locked: false, disabled: false }],
    );
    expect(projection.seatById.get("seat-1")?.locked).toBe(false);
    expect(projection.seatById.get("seat-2")?.locked).toBe(true);
  });

  it("flags ambiguous same-name attendees in local lookup and calculates nearest entrance guide", () => {
    const projection = buildSeatingProjection(
      sampleDocument,
      people,
      [
        { seatId: "seat-1", personId: "p1", locked: false },
        { seatId: "seat-2", personId: "p2", locked: false },
      ],
      [],
    );
    const matches = searchPlanProjection(projection, "张伟");
    expect(matches).toHaveLength(2);
    expect(matches.every(item => item.ambiguous && item.sameNameCount === 2)).toBe(true);

    const guide = nearestEntranceGuide(projection.seatById.get("seat-2")!, sampleDocument.features);
    expect(guide?.entranceName).toBe("南主入口");
    expect(guide?.distanceMeters).toBeGreaterThan(10);
  });

  it("enforces locked/disabled/occupied pre-flight checks for swaps and assignments", () => {
    const projection = buildSeatingProjection(
      sampleDocument,
      people,
      [
        { seatId: "seat-1", personId: "p1", locked: true },
        { seatId: "seat-2", personId: "p2", locked: false },
      ],
      [{ seatId: "seat-4", locked: false, disabled: true }],
    );
    const s1 = projection.seatById.get("seat-1")!;
    const s2 = projection.seatById.get("seat-2")!;
    const s3 = projection.seatById.get("seat-3")!;
    const s4 = projection.seatById.get("seat-4")!;

    expect(validateSwapCandidate(s1, s2)).toContain("锁定");
    expect(validateSwapCandidate(s2, s4)).toContain("不可用");
    expect(validateSwapCandidate(s3, s3)).toContain("同一席位");
    expect(validateSwapCandidate(s2, s3)).toBeNull();

    expect(validateAssignCandidate(s2, people[2], undefined)).toContain("已占用");
    expect(validateAssignCandidate(s4, people[2], undefined)).toContain("不可用");
    expect(validateAssignCandidate(s3, people[0], s1)).toContain("锁定");
    expect(validateAssignCandidate(s3, people[2], undefined)).toBeNull();
  });

  it("supports spatial hash picking, peer discovery, legend filtering, route text and QR SVG generation", () => {
    const deptPeople = [
      { personId: "p1", externalId: "E001", name: "张伟", department: "研发中心", title: "总监", vipLevel: "VIP", status: "ACTIVE" },
      { personId: "p2", externalId: "E002", name: "李四", department: "研发中心", title: "工程师", vipLevel: "STANDARD", status: "ACTIVE" },
      { personId: "p3", externalId: "E003", name: "王五", department: "市场商务", title: "经理", vipLevel: "STANDARD", status: "ACTIVE" },
    ];
    const projection = buildSeatingProjection(
      sampleDocument,
      deptPeople,
      [
        { seatId: "seat-1", personId: "p1", locked: false },
        { seatId: "seat-2", personId: "p2", locked: false },
        { seatId: "seat-3", personId: "p3", locked: false },
      ],
      [],
    );

    const grid = buildSeatSpatialGrid(projection.seats, 4);
    expect(pickNearestSeatFromGrid(grid, 11.15, 8.05, 0.5)?.seatId).toBe("seat-1");

    const me = projection.seatById.get("seat-1")!;
    const peers = findPeerSeats(projection, me, 5);
    expect(peers.map(p => p.seatId)).toEqual(["seat-2"]);

    const guide = nearestEntranceGuide(me, sampleDocument.features);
    expect(formatSeatRoute(me, guide)).toBe("南主入口 → 前区嘉宾区 → 1号圆桌 · B01-01");

    expect(computeLegendCounts(projection.seats)).toEqual({
      available: 1,
      occupied: 2,
      vip: 1,
      locked: 0,
      disabled: 0,
    });
    expect(seatMatchesLegendFilter(me, "vip")).toBe(true);
    expect(seatMatchesLegendFilter(projection.seatById.get("seat-2")!, "vip")).toBe(false);

    expect(parseDeepLinkHash("#event=showcase-10000&seat=case-10000-s00003")).toEqual({
      eventId: "showcase-10000",
      seatId: "case-10000-s00003",
      ticket: undefined,
    });

    const qr = renderQrSvg("https://example.local/#event=showcase-100&seat=case-100-s0003");
    expect(qr.size).toBeGreaterThanOrEqual(21);
    expect(qr.svg).toContain("<svg");
    expect(qr.svg).toContain("<path");
  });

  it("computes tiered 3D seat elevation for stadium/theater while keeping round tables flat, and picks predictable representative seats", () => {
    const banquetProjection = buildSeatingProjection(
      sampleDocument,
      [{ personId: "p1", externalId: "E001", name: "张伟", department: "研发中心", title: "总监", vipLevel: "VIP", status: "ACTIVE" }],
      [{ seatId: "seat-1", personId: "p1", locked: false }],
      [],
    );
    expect(computeSeatElevationMeters(banquetProjection.seatById.get("seat-1")!, sampleDocument)).toBe(0);
    expect(selectRepresentativeAttendeeSeat(banquetProjection, "张伟")?.seatId).toBe("seat-1");

    const stadiumDoc: VenueSceneDocument = {
      schemaVersion: 2,
      sceneId: "sc-stadium",
      coordinateSystem: "Y_UP_METERS",
      origin: "NORTHWEST_FLOOR",
      room: { roomId: "rm-st", name: "万人体育馆", width: 120, depth: 96, height: 24, source: { kind: "SYNTHETIC", detail: "test" } },
      entities: [
        {
          entityId: "st-1",
          templateVersionId: "tv-stage",
          kind: "STAGE",
          name: "中心四面台",
          x: 60,
          z: 48,
          rotationY: 0,
          width: 14,
          depth: 10,
          height: 1.2,
          assetVersionId: null,
          locked: true,
          anchors: [],
        },
        {
          entityId: "th-1",
          templateVersionId: "tv-theater",
          kind: "THEATER",
          name: "A区看台",
          x: 60,
          z: 78,
          rotationY: 0,
          width: 20,
          depth: 12,
          height: 1,
          assetVersionId: null,
          locked: false,
          anchors: [
            { anchorId: "a1", seatId: "s-near", slot: "01", code: "A01", x: 0, z: -22, locked: false },
            { anchorId: "a2", seatId: "s-far", slot: "02", code: "A30", x: 0, z: 0, locked: false },
          ],
        },
      ],
      features: [],
    };
    const stadiumProj = buildSeatingProjection(
      stadiumDoc,
      [
        { personId: "p1", externalId: "E1", name: "路人甲", department: "产品", title: "", vipLevel: "STANDARD", status: "ACTIVE" },
        { personId: "p2", externalId: "E2", name: "张伟", department: "研发", title: "", vipLevel: "VIP", status: "ACTIVE" },
      ],
      [
        { seatId: "s-near", personId: "p1", locked: false },
        { seatId: "s-far", personId: "p2", locked: false },
      ],
      [],
    );
    const nearElev = computeSeatElevationMeters(stadiumProj.seatById.get("s-near")!, stadiumDoc);
    const farElev = computeSeatElevationMeters(stadiumProj.seatById.get("s-far")!, stadiumDoc);
    expect(nearElev).toBe(0);
    expect(farElev).toBeGreaterThan(2);
    expect(selectRepresentativeAttendeeSeat(stadiumProj, "张伟")?.seatId).toBe("s-far");
    expect(selectRepresentativeAttendeeSeat(stadiumProj, "不存在姓名")?.seatId).toBe("s-far");
  });

  it("summarizes table seats, skips disabled seats in findTableLockTargets, and picks representative table seat", () => {
    const projection = buildSeatingProjection(
      sampleDocument,
      [
        { personId: "p1", externalId: "E001", name: "张伟", department: "研发中心", title: "总监", vipLevel: "VIP", status: "ACTIVE" },
      ],
      [{ seatId: "seat-1", personId: "p1", locked: true }],
      [{ seatId: "seat-3", locked: false, disabled: true }],
    );

    expect(summarizeTableSeats(projection, "tbl-1")).toEqual({
      entityId: "tbl-1",
      entityName: "1号圆桌",
      totalSeats: 4,
      occupiedSeats: 1,
      availableSeats: 2,
      lockedSeats: 1,
      disabledSeats: 1,
      clearableSeats: 0,
    });
    expect(findTableLockTargets(projection, "tbl-1", true).map(s => s.seatId)).toEqual(["seat-2", "seat-4"]);
    expect(findTableLockTargets(projection, "tbl-1", false).map(s => s.seatId)).toEqual(["seat-1"]);
    expect(pickRepresentativeTableSeat(projection, "tbl-1")?.seatId).toBe("seat-1");
    expect(summarizeTableSeats(projection, "non-existent")).toBeNull();
    expect(computeLegendCounts(projection.seats)).toEqual({
      available: 2,
      occupied: 0,
      vip: 0,
      locked: 1,
      disabled: 1,
    });
    expect(seatMatchesLegendFilter(projection.seatById.get("seat-1")!, "vip")).toBe(true);
    expect(seatMatchesLegendFilter(projection.seatById.get("seat-1")!, "locked")).toBe(true);
  });
});
