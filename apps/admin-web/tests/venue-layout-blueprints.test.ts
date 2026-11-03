import { expect, test } from "vitest";
import { commitRoom, emptyRoomState, syntheticRoom, undoRoom, type SpaceFeature } from "../src/room-core";
import { bounded, commitObject, createObject, previewObject } from "../src/room-objects";
import {
  materializeVenueLayoutPlan,
  venueLayoutPlans,
  type VenueLayoutPlan,
} from "../src/venue-layout-blueprints";

function room(width = 18, depth = 12.5) {
  const base = syntheticRoom("layout-room");
  return commitRoom(emptyRoomState(), {
    type: "ConfigureRoom", baseRevision: 0,
    room: { ...base, width, depth },
  }, true);
}

function command(
  s: ReturnType<typeof room>,
  plan: VenueLayoutPlan,
  options: { unitSeatCount?: number; workshopTableKind?: "长桌" | "课桌式" } = {},
) {
  let entity = 0, anchor = 0;
  return {
    type: "CreateVenueLayout" as const,
    baseRevision: s.revision,
    layoutId: plan.layoutId,
    layoutKind: plan.kind,
    density: plan.density,
    targetAttendance: plan.targetAttendance,
    ...options,
    direction: plan.direction,
    reusedEquipmentIds: [...plan.reusedEquipmentIds],
    objects: materializeVenueLayoutPlan(
      plan,
      () => `entity-${++entity}`,
      () => `anchor-${++anchor}`,
    ),
  };
}

function feature(kind: SpaceFeature["kind"], id: string, x: number, z: number, width: number, depth: number): SpaceFeature {
  return {
    featureId: id, kind, name: `${kind}-${id}`, x, z, width, depth,
    source: "USER_UNVERIFIED", ...(kind === "CHANNEL" ? { minimumWidth: 1, thresholdSource: "测试阈值" } : {}),
  };
}

test("four standard meeting layouts generate three inspected density proposals", () => {
  const cases = [
    { kind: "BOARDROOM" as const, targetAttendance: 7, tables: 1, equipment: 1, seats: 7 },
    { kind: "U_SHAPE" as const, targetAttendance: 8, tables: 1, equipment: 1, seats: 8 },
    { kind: "CLASSROOM" as const, targetAttendance: 24, tables: 4, equipment: 1, seats: 24 },
    { kind: "THEATER" as const, targetAttendance: 48, tables: 4, equipment: 2, seats: 48 },
  ];
  for (const item of cases) {
    const plans = venueLayoutPlans(room(30, 24).room!, { ...item, includeStage: false });
    expect(plans.map(p => p.density)).toEqual(["COMPACT", "BALANCED", "SPACIOUS"]);
    for (const plan of plans) {
      expect(plan.tableCount).toBe(item.tables);
      expect(plan.equipmentCount).toBe(item.equipment);
      expect(plan.seatCount).toBe(item.seats);
      expect(plan.meetsTarget).toBe(true);
      expect(plan.fitsRoom).toBe(true);
      expect(plan.canGenerate).toBe(true);
      expect(plan.bounds).toBeTruthy();
    }
  }
});

test("layout materialization creates fresh object and seat identities and commits one undoable revision", () => {
  const s = room(30, 24),
    plan = venueLayoutPlans(s.room!, { kind: "THEATER", targetAttendance: 48, includeStage: true })
      .find(p => p.density === "BALANCED")!,
    c = command(s, plan),
    before = JSON.stringify(s),
    projection = previewObject(s, c);
  expect(JSON.stringify(s)).toBe(before);
  expect(projection.objects).toHaveLength(plan.itemCount);
  expect(projection.objects.flatMap(o => o.entity?.seats || [])).toHaveLength(48);
  expect(projection.assignments).toEqual([]);
  expect(projection.objects.every(o => !o.entity?.locked)).toBe(true);
  const entityIds = projection.objects.map(o => o.entityId),
    seatIds = projection.objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []);
  expect(new Set(entityIds).size).toBe(entityIds.length);
  expect(new Set(seatIds).size).toBe(seatIds.length);

  const next = commitObject(s, c, true);
  expect(next.revision).toBe(s.revision + 1);
  expect(next.history).toHaveLength(s.history.length + 1);
  expect(next.objects.map(o => o.entityId)).toEqual(entityIds);
  expect(next.usedEntityIds).toEqual(entityIds);
  const undone = undoRoom(next, true);
  expect(undone.objects).toEqual([]);
  expect(undone.usedEntityIds).toEqual(entityIds);
  expect(() => commitObject(undone, { ...c, baseRevision: undone.revision }, true)).toThrow("身份");
});

test("small rooms and capacity overruns expose blocked proposals instead of partial layouts", () => {
  const small = venueLayoutPlans(room(4, 3).room!, { kind: "THEATER", targetAttendance: 48, includeStage: false });
  expect(small.every(p => !p.canGenerate)).toBe(true);
  expect(small.every(p => p.risks.length > 0)).toBe(true);

  const overLimit = venueLayoutPlans(room(180, 180).room!, { kind: "CLASSROOM", targetAttendance: 2000, includeStage: false });
  expect(overLimit.every(p => !p.capacityOk && !p.canGenerate)).toBe(true);
});

test("space features participate in proposals and shared-command occupancy guards", () => {
  const s = room(24, 16);
  const column = feature("COLUMN", "column-center", 12, 8, 1, 1);
  const withFeature = { ...s, features: [column] };
  const plans = venueLayoutPlans(s.room!, {
    kind: "CLASSROOM", targetAttendance: 24, includeStage: false,
  }, 200, { features: [column] });
  expect(plans[0].canGenerate).toBe(true);
  expect(plans.slice(1).every(p => !p.canGenerate)).toBe(true);
  expect(plans.every(p => p.spaceSummary.avoidedFeatureCount === 1)).toBe(true);
  for (const plan of plans) {
    expect(plan.bounds!.maxX).toBeLessThan(column.x);
    expect(plan.spaceSummary.availableBounds).toBeTruthy();
  }

  const ideal = venueLayoutPlans(s.room!, {
    kind: "CLASSROOM", targetAttendance: 24, includeStage: false,
  })[0];
  expect(() => previewObject(withFeature, { ...command(s, ideal), baseRevision: withFeature.revision }))
    .toThrow("占用");

  const narrowZone = feature("ZONE", "zone-a", 3.5, 8, 5, 14);
  const zonePlans = venueLayoutPlans(s.room!, {
    kind: "CLASSROOM", targetAttendance: 24, includeStage: false,
  }, 200, { features: [narrowZone], targetFeatureId: narrowZone.featureId });
  expect(zonePlans.every(p => !p.canGenerate)).toBe(true);
  expect(zonePlans.every(p => p.risks.some(risk => risk.includes("未满足")))).toBe(true);
});

test("layout direction follows existing equipment or the entrance side", () => {
  const s = room(30, 24);
  const entrance = feature("ENTRANCE", "north-entrance", 15, .25, 2, .5);
  const entrancePlans = venueLayoutPlans(s.room!, {
    kind: "CLASSROOM", targetAttendance: 12, includeStage: false,
  }, 200, { features: [entrance], direction: "AUTO" });
  expect(entrancePlans.every(p => p.direction === "SOUTH" && p.directionSource === "ENTRANCE")).toBe(true);

  const manual = venueLayoutPlans(s.room!, {
    kind: "CLASSROOM", targetAttendance: 12, includeStage: false,
  }, 200, { direction: "WEST" });
  expect(manual.every(p => p.direction === "WEST" && p.directionSource === "USER")).toBe(true);
  expect(manual.every(p => p.objects.some(object => Math.abs(object.rotationY - Math.PI / 2) < .001))).toBe(true);
});

test("existing unlocked zero-seat equipment is reused in place", () => {
  const base = room(30, 24);
  const screen = createObject("大屏", "existing-screen", 15, 3);
  screen.entity!.rotationY = -Math.PI / 2;
  screen.entity!.name = "已安装主屏";
  const boundedScreen = bounded("existing-screen", screen.entity!);
  const withScreen = commitObject(base, {
    type: "CreateObject", baseRevision: base.revision, object: boundedScreen,
  }, true);
  const plans = venueLayoutPlans(withScreen.room!, {
    kind: "BOARDROOM", targetAttendance: 7, includeStage: false,
  }, 200, {
    features: withScreen.features || [],
    objects: withScreen.objects,
    direction: "AUTO",
  });
  expect(plans.every(p => p.direction === "EAST" && p.directionSource === "EXISTING_EQUIPMENT")).toBe(true);
  expect(plans.map(p => [...p.reusedEquipmentIds])).toEqual([
    ["existing-screen"], ["existing-screen"], ["existing-screen"],
  ]);
  expect(plans.every(p => p.newItemCount === 1 && p.itemCount === 2)).toBe(true);
  const plan = plans.find(p => p.density === "BALANCED")!,
    c = command(withScreen, plan);
  const projection = previewObject(withScreen, c);
  expect(projection.objects).toHaveLength(2);
  const unchanged = projection.objects.find(o => o.entityId === "existing-screen");
  expect(unchanged?.entity?.x).toBe(15);
  expect(unchanged?.entity?.z).toBe(3);
  expect(unchanged?.entity?.rotationY).toBe(-Math.PI / 2);
  expect(() => previewObject(withScreen, { ...c, reusedEquipmentIds: [] })).toThrow("对象组合");

  const next = commitObject(withScreen, c, true);
  expect(next.objects).toHaveLength(2);
  expect(next.revision).toBe(withScreen.revision + 1);
  const undone = undoRoom(next, true);
  expect(undone.objects.map(o => o.entityId)).toEqual(["existing-screen"]);
  expect(undone.usedEntityIds).toContain("existing-screen");
  expect(undone.usedEntityIds).toContain("entity-1");

  const locked = structuredClone(withScreen);
  locked.objects[0].entity!.locked = true;
  const blocked = venueLayoutPlans(locked.room!, {
    kind: "BOARDROOM", targetAttendance: 7, includeStage: false,
  }, 200, { objects: locked.objects, direction: "AUTO" });
  expect(blocked.every(p => !p.canGenerate && p.risks.includes("既有固定设备已锁定，不能用于标准会议布局"))).toBe(true);
});

test("candidate precheck blocks existing equipment that occupies a channel", () => {
  const base = room(30, 24);
  const screen = createObject("大屏", "fixed-screen", 15, 2);
  screen.entity!.name = "占道大屏";
  const withScreen = commitObject(base, {
    type: "CreateObject", baseRevision: base.revision, object: screen,
  }, true);
  const channel = feature("CHANNEL", "front-channel", 15, 2, 10, 1);
  const plans = venueLayoutPlans(withScreen.room!, {
    kind: "BOARDROOM", targetAttendance: 7, includeStage: false,
  }, 200, {
    features: [channel],
    objects: withScreen.objects,
    direction: "AUTO",
  });
  expect(plans.every(p => p.precheck.status === "FAIL")).toBe(true);
  expect(plans.every(p => p.precheck.issues.some(issue =>
    issue.checkId === "SP03" && issue.status === "FAIL" && issue.featureIds.includes(channel.featureId),
  ))).toBe(true);
  expect(plans.every(p => !p.canGenerate && p.risks.some(risk => risk.includes("SP03")))).toBe(true);

  const plan = plans.find(p => p.density === "BALANCED")!, c = command(withScreen, plan);
  expect(() => previewObject({ ...withScreen, features: [channel] }, c)).toThrow("预检失败");
});

test("common meeting-room and complex hall scenarios receive viable proposals", () => {
  const cases = [
    { room: [8, 6], kind: "BOARDROOM" as const, target: 8, includeStage: false },
    { room: [12, 8], kind: "U_SHAPE" as const, target: 8, includeStage: false },
    { room: [18, 12], kind: "CLASSROOM" as const, target: 12, includeStage: false },
    { room: [24, 16], kind: "THEATER" as const, target: 48, includeStage: true },
  ];
  for (const item of cases) {
    const plans = venueLayoutPlans(room(item.room[0], item.room[1]).room!, {
      ...item,
      targetAttendance: item.target,
    });
    expect(plans[0].canGenerate, `${item.kind}@${item.room.join("x")}`).toBe(true);
    expect(plans[0].precheck.status).toBe("UNKNOWN");
  }

  const hall = room(30, 24), zone = feature("ZONE", "target-zone", 15, 14, 20, 12),
    channel = feature("CHANNEL", "front-channel", 15, 2, 20, 1),
    column = feature("COLUMN", "side-column", 28, 14, 1, 1),
    entrance = feature("ENTRANCE", "north-entrance", 5, .25, 2, .5);
  const plans = venueLayoutPlans(hall.room!, {
    kind: "CLASSROOM", targetAttendance: 24, includeStage: false,
  }, 200, {
    features: [zone, channel, column, entrance],
    targetFeatureId: zone.featureId,
    direction: "AUTO",
  });
  expect(plans[0].direction).toBe("SOUTH");
  expect(plans[0].spaceSummary.targetRegionLabel).toContain("target-zone");
  expect(plans[0].canGenerate).toBe(true);
  expect(plans[0].precheck.status).toBe("PASS");
  expect(plans[1].canGenerate || plans[2].canGenerate).toBe(true);
});

test("banquet round-table proposals preserve a central aisle and capacity limits", () => {
  const s = room(30, 24);
  const plans = venueLayoutPlans(s.room!, {
    kind: "BANQUET", targetAttendance: 120, includeStage: true, unitSeatCount: 10,
  });
  expect(plans.map(p => p.density)).toEqual(["COMPACT", "BALANCED", "SPACIOUS"]);
  for (const plan of plans) {
    expect(plan.canGenerate).toBe(true);
    expect(plan.tableCount).toBe(12);
    expect(plan.equipmentCount).toBe(2);
    expect(plan.seatCount).toBe(120);
    const tables = plan.objects.filter(object => object.kind === "圆桌");
    expect(tables.every(table => table.tableConfiguration?.seatsA === 10)).toBe(true);
  }

  let entity = 0, anchor = 0;
  const balanced = plans.find(plan => plan.density === "BALANCED")!;
  const projected = balanced.objects.map(spec => {
    const object = materializeVenueLayoutPlan(
      { ...balanced, objects: [spec], newItemCount: 1 },
      () => `entity-${++entity}`, () => `anchor-${++anchor}`,
    )[0];
    return object;
  });
  const roundBounds = projected
    .filter(object => object.entity?.kind === "圆桌")
    .map(({ minX, maxX }) => ({ minX, maxX }))
    .sort((a, b) => a.minX - b.minX);
  const widestAisle = Math.max(...roundBounds.slice(1).map((bounds, index) =>
    bounds.minX - roundBounds[index].maxX,
  ));
  expect(widestAisle).toBeGreaterThanOrEqual(1);

  const overLimit = venueLayoutPlans(room(180, 180).room!, {
    kind: "BANQUET", targetAttendance: 2000, includeStage: true, unitSeatCount: 10,
  }, 200);
  expect(overLimit.every(plan => !plan.capacityOk && !plan.canGenerate)).toBe(true);
});

test("workshop proposals support configurable long tables and fixed classroom units", () => {
  const s = room(30, 24);
  const longPlans = venueLayoutPlans(s.room!, {
    kind: "WORKSHOP", targetAttendance: 24, includeStage: true,
    unitSeatCount: 8, workshopTableKind: "长桌",
  });
  expect(longPlans.every(plan => plan.canGenerate && plan.tableCount === 3 && plan.seatCount === 24)).toBe(true);
  expect(longPlans.every(plan => plan.objects.filter(object => object.kind === "长桌")
    .every(table => table.tableConfiguration?.seatsA === 4 && table.tableConfiguration?.seatsB === 4))).toBe(true);

  const classroomPlans = venueLayoutPlans(s.room!, {
    kind: "WORKSHOP", targetAttendance: 18, includeStage: false,
    unitSeatCount: 6, workshopTableKind: "课桌式",
  });
  expect(classroomPlans.every(plan => plan.canGenerate && plan.tableCount === 3 && plan.seatCount === 18)).toBe(true);
  expect(() => venueLayoutPlans(s.room!, {
    kind: "WORKSHOP", targetAttendance: 18, includeStage: false,
    unitSeatCount: 8, workshopTableKind: "课桌式",
  })).toThrow("课桌式分组固定为6席");

  const plan = longPlans.find(plan => plan.density === "BALANCED")!;
  const c = command(s, plan, { unitSeatCount: 8, workshopTableKind: "长桌" });
  const next = commitObject(s, c, true);
  expect(next.objects).toHaveLength(5);
  expect(next.objects.flatMap(object => object.entity?.seats || [])).toHaveLength(24);
  expect(undoRoom(next, true).objects).toHaveLength(0);
  expect(() => previewObject(s, {
    ...c, unitSeatCount: 6, objects: c.objects.map(object => ({
      ...object,
      entity: {
        ...object.entity!, seats: object.entity!.seats.slice(6),
      },
    })),
  })).toThrow("对象组合、锁定状态或席位数不合法");
});

test("standard layouts are rejected outside an unbound scene or with unsupported existing equipment", () => {
  const empty = room(), plan = venueLayoutPlans(empty.room!, { kind: "U_SHAPE", targetAttendance: 8, includeStage: false })[0],
    guarded = command(empty, plan);
  const withObject = commitObject(empty, {
    type: "CreateObject", baseRevision: empty.revision, object: createObject("讲台", "existing"),
  }, true);
  expect(() => previewObject(withObject, { ...guarded, baseRevision: withObject.revision }))
    .toThrow("对象组合");
  const withAssignment = { ...empty, assignments: [{ personId: "p", seatId: "s", locked: false }] };
  expect(() => previewObject(withAssignment, guarded)).toThrow("无分配");
  const withBinding = { ...empty, bindings: [{} as never] };
  expect(() => previewObject(withBinding, guarded)).toThrow("无模板绑定");
  expect(() => previewObject(empty, { ...guarded, baseRevision: empty.revision + 1 })).toThrow("过期");
  const duplicate = { ...guarded, objects: [...guarded.objects, guarded.objects[0]] };
  expect(() => previewObject(empty, duplicate)).toThrow("身份");
});

test("layout commands cannot smuggle locks or unsupported equipment combinations", () => {
  const s = room(30, 24),
    plan = venueLayoutPlans(s.room!, { kind: "CLASSROOM", targetAttendance: 24, includeStage: false })[0],
    c = command(s, plan);
  const locked = structuredClone(c);
  locked.objects[0].entity!.locked = true;
  expect(() => previewObject(s, locked)).toThrow("组合、锁定状态或席位数不合法");
  const unexpectedEquipment = structuredClone(c);
  unexpectedEquipment.objects.push({
    ...unexpectedEquipment.objects.at(-1)!,
    entityId: "unexpected-podium",
  });
  unexpectedEquipment.objects.at(-1)!.entity!.kind = "讲台";
  unexpectedEquipment.objects.at(-1)!.entity!.name = "额外讲台";
  expect(() => previewObject(s, unexpectedEquipment)).toThrow("组合、锁定状态或席位数不合法");
});
