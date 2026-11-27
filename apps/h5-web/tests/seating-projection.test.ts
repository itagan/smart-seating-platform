import { describe, expect, it } from "vitest";
import { renderQrSvg } from "../src/lib/qrcode";
import {
  buildSeatSpatialGrid,
  buildSeatingProjection,
  computeLegendCounts,
  findPeerSeats,
  formatSeatRoute,
  nearestEntranceGuide,
  parseDeepLinkHash,
  pickNearestSeatFromGrid,
  searchPlanProjection,
  seatMatchesLegendFilter,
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
});
