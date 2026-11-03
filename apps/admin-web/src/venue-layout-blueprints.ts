/** Session-only standard meeting layout proposals. No UI, renderer or persistence. */
import { bounded, createObject } from "./room-objects";
import { configuredEntity } from "./table-configuration";
import type { ObjectKind, Room, RoomObject, TableConfiguration } from "./room-core";

export const venueLayoutKinds = ["BOARDROOM", "U_SHAPE", "CLASSROOM", "THEATER"] as const;
export type VenueLayoutKind = (typeof venueLayoutKinds)[number];
export const venueLayoutDensities = ["COMPACT", "BALANCED", "SPACIOUS"] as const;
export type VenueLayoutDensity = (typeof venueLayoutDensities)[number];

export type VenueLayoutInput = {
  kind: VenueLayoutKind;
  targetAttendance: number;
  includeStage: boolean;
};

export type VenueLayoutObjectSpec = {
  key: string;
  kind: ObjectKind;
  name: string;
  x: number;
  z: number;
  rotationY: number;
  tableConfiguration?: TableConfiguration;
};

export type VenueLayoutPlan = {
  layoutId: string;
  kind: VenueLayoutKind;
  density: VenueLayoutDensity;
  label: string;
  targetAttendance: number;
  objects: readonly VenueLayoutObjectSpec[];
  itemCount: number;
  tableCount: number;
  equipmentCount: number;
  seatCount: number;
  meetsTarget: boolean;
  capacityOk: boolean;
  fitsRoom: boolean;
  canGenerate: boolean;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
  risks: string[];
};

const densityPresets = {
  COMPACT: { label: "紧凑", margin: 1, frontZone: 2, classroom: { x: 4.6, z: 2.4 }, theater: { x: 4.6, z: 2.2 }, boardSeatPitch: .7, boardDepth: .8 },
  BALANCED: { label: "均衡", margin: 1.5, frontZone: 2.5, classroom: { x: 5, z: 2.8 }, theater: { x: 5, z: 2.6 }, boardSeatPitch: .8, boardDepth: 1 },
  SPACIOUS: { label: "宽松", margin: 2, frontZone: 3, classroom: { x: 5.4, z: 3.2 }, theater: { x: 5.4, z: 3 }, boardSeatPitch: 1, boardDepth: 1.2 },
} as const;

export const venueLayoutKindLabels: Record<VenueLayoutKind, string> = {
  BOARDROOM: "董事会长桌",
  U_SHAPE: "U 型",
  CLASSROOM: "课桌式",
  THEATER: "剧院式",
};

const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
function validateInput(input: VenueLayoutInput) {
  if (!venueLayoutKinds.includes(input.kind)) throw Error("未支持的会议形式");
  if (!Number.isInteger(input.targetAttendance) || input.targetAttendance < 2 || input.targetAttendance > 2000)
    throw Error("目标人数须为2—2000的整数");
}

function equipmentSpecs(room: Room, density: VenueLayoutDensity, kind: VenueLayoutKind, includeStage: boolean) {
  const p = densityPresets[density], x = round(room.width / 2);
  const specs: VenueLayoutObjectSpec[] = [
    { key: "screen", kind: "大屏", name: "主大屏", x, z: round(p.margin + .15), rotationY: 0 },
  ];
  if (kind === "THEATER")
    specs.push({ key: "podium", kind: "讲台", name: "主讲台", x: round(x + (includeStage ? 4.1 : 3.3)), z: round(p.margin + 1), rotationY: 0 });
  if (includeStage)
    specs.push({ key: "stage", kind: "舞台", name: "主舞台", x, z: round(p.margin + 1.5), rotationY: 0 });
  return specs;
}

function boardSpec(room: Room, density: VenueLayoutDensity, target: number): VenueLayoutObjectSpec {
  const p = densityPresets[density];
  const seatsA = Math.max(1, Math.min(12, Math.ceil(target / 2)));
  const seatsB = Math.max(1, Math.min(12, Math.floor(target / 2)));
  const width = round(clamp(Math.max(seatsA, seatsB) * p.boardSeatPitch, 1.8, 8));
  const availableDepth = room.depth - p.margin * 2 - p.frontZone;
  const x = round(room.width / 2);
  const z = round(p.margin + p.frontZone + Math.max(availableDepth, 0) / 2);
  return {
    key: "board-table", kind: "长桌", name: "董事会长桌", x, z, rotationY: 0,
    tableConfiguration: { width, depth: p.boardDepth, seatsA, seatsB, numberPrefix: "", numberStart: 1 },
  };
}

function gridSpecs(room: Room, density: VenueLayoutDensity, kind: "CLASSROOM" | "THEATER", target: number, includeStage: boolean) {
  const p = densityPresets[density], spacing = kind === "CLASSROOM" ? p.classroom : p.theater;
  const seatsPerUnit = kind === "CLASSROOM" ? 6 : 12;
  const needed = Math.ceil(target / seatsPerUnit);
  const frontStart = p.margin + (includeStage ? 3 : p.frontZone);
  const availableWidth = room.width - p.margin * 2;
  const availableDepth = room.depth - frontStart - p.margin;
  const footprintWidth = 5.4, footprintDepth = 2.6;
  const maxColumns = availableWidth >= footprintWidth ? Math.floor((availableWidth - footprintWidth) / spacing.x) + 1 : 0;
  const maxRows = availableDepth >= footprintDepth ? Math.floor((availableDepth - footprintDepth) / spacing.z) + 1 : 0;
  const columns = Math.max(0, Math.min(maxColumns, needed, 20));
  const rows = Math.max(0, Math.min(maxRows, Math.ceil(Math.max(0, needed) / Math.max(1, columns))));
  const units = Math.min(needed, columns * rows);
  const specs: VenueLayoutObjectSpec[] = [];
  if (columns > 0 && rows > 0) {
    const gridWidth = (columns - 1) * spacing.x + footprintWidth;
    const gridDepth = (rows - 1) * spacing.z + footprintDepth;
    const startX = p.margin + Math.max(0, availableWidth - gridWidth) / 2 + footprintWidth / 2;
    const startZ = frontStart + Math.max(0, availableDepth - gridDepth) / 2 + footprintDepth / 2;
    for (let i = 0; i < units; i++) {
      const row = Math.floor(i / columns), column = i % columns;
      specs.push({
        key: `unit-${row + 1}-${column + 1}`,
        kind: kind === "CLASSROOM" ? "课桌式" : "剧院式",
        name: `${kind === "CLASSROOM" ? "课桌式" : "剧院式"} R${String(row + 1).padStart(2, "0")}C${String(column + 1).padStart(2, "0")}`,
        x: round(startX + column * spacing.x),
        z: round(startZ + row * spacing.z),
        rotationY: 0,
      });
    }
  }
  return { specs, needed, created: specs.length };
}

function objectForSpec(spec: VenueLayoutObjectSpec, entityId: string, allocateAnchor: (slot: string) => string): RoomObject {
  const base = createObject(spec.kind, entityId, spec.x, spec.z).entity!;
  base.name = spec.name;
  base.rotationY = spec.rotationY;
  const entity = spec.tableConfiguration
    ? configuredEntity(entityId, base, spec.tableConfiguration, allocateAnchor)
    : base;
  return bounded(entityId, entity);
}

function projectSpecs(specs: readonly VenueLayoutObjectSpec[]) {
  const ids = new Set<string>();
  return specs.map((spec, index) => {
    if (ids.has(spec.key)) throw Error("模板对象身份重复");
    ids.add(spec.key);
    return objectForSpec(spec, `layout-${spec.key}-${index}`, slot => `template-${spec.key}-${slot}`);
  });
}

function plan(room: Room, input: VenueLayoutInput, density: VenueLayoutDensity, objectLimit: number): VenueLayoutPlan {
  const p = densityPresets[density];
  let tableSpecs: VenueLayoutObjectSpec[] = [], needed = 1;
  if (input.kind === "BOARDROOM") tableSpecs = [boardSpec(room, density, input.targetAttendance)];
  else if (input.kind === "U_SHAPE") {
    const availableDepth = room.depth - p.margin * 2 - p.frontZone;
    tableSpecs = [{ key: "u-table", kind: "U 型", name: "U 型会议桌", x: round(room.width / 2), z: round(p.margin + p.frontZone + Math.max(availableDepth, 0) / 2), rotationY: 0 }];
  } else {
    const grid = gridSpecs(room, density, input.kind, input.targetAttendance, input.includeStage);
    tableSpecs = grid.specs;
    needed = grid.needed;
  }
  const equipment = equipmentSpecs(room, density, input.kind, input.includeStage && (input.kind === "CLASSROOM" || input.kind === "THEATER"));
  const specs = [...tableSpecs, ...equipment];
  const projected = projectSpecs(specs);
  const seats = projected.reduce((n, o) => n + (o.entity?.seats.length || 0), 0);
  const expectedSeats = input.kind === "BOARDROOM" ? Math.min(24, input.targetAttendance) : input.kind === "U_SHAPE" ? 8 : needed * (input.kind === "CLASSROOM" ? 6 : 12);
  const meetsTarget = seats >= input.targetAttendance && seats === expectedSeats;
  const fits = projected.every(o => o.minX >= 0 && o.minZ >= 0 && o.maxX <= room.width && o.maxZ <= room.depth && o.topY <= room.height);
  const itemCount = specs.length, capacityOk = itemCount <= objectLimit;
  const bounds = projected.length ? {
    minX: Math.min(...projected.map(o => o.minX)), maxX: Math.max(...projected.map(o => o.maxX)),
    minZ: Math.min(...projected.map(o => o.minZ)), maxZ: Math.max(...projected.map(o => o.maxZ)),
  } : null;
  const risks = [
    ...!fits ? ["对象或席位代理超出房间边界"] : [],
    ...!meetsTarget ? [`当前方案${seats}席，未满足目标${input.targetAttendance}人`] : [],
    ...!capacityOk ? [`对象数${itemCount}超过当前上限${objectLimit}`] : [],
  ];
  return {
    layoutId: `${input.kind}:${density}`, kind: input.kind, density,
    label: `${venueLayoutKindLabels[input.kind]} · ${p.label}`,
    targetAttendance: input.targetAttendance, objects: specs, itemCount,
    tableCount: tableSpecs.length, equipmentCount: equipment.length,
    seatCount: seats, meetsTarget, capacityOk, fitsRoom: fits,
    canGenerate: fits && meetsTarget && capacityOk, bounds, risks,
  };
}

export function venueLayoutPlans(room: Room, input: VenueLayoutInput, objectLimit = 200): VenueLayoutPlan[] {
  validateInput(input);
  return venueLayoutDensities.map(density => plan(room, input, density, objectLimit));
}

export function materializeVenueLayoutPlan(
  layout: VenueLayoutPlan,
  createEntityId: () => string,
  createAnchorId: () => string,
): RoomObject[] {
  const entityIds = new Set<string>();
  const objects = layout.objects.map(spec => {
    const entityId = createEntityId();
    if (!entityId || entityIds.has(entityId)) throw Error("模板对象身份重复或已使用");
    entityIds.add(entityId);
    return objectForSpec(spec, entityId, () => createAnchorId());
  });
  const seatIds = objects.flatMap(o => o.entity?.seats.map(s => s.seatId) || []);
  if (seatIds.length !== new Set(seatIds).size) throw Error("模板席位身份重复");
  if (objects.length !== layout.itemCount) throw Error("模板对象清单不一致");
  return objects;
}
