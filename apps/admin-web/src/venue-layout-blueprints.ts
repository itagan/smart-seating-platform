/** Session-only standard meeting layout proposals. No UI, renderer or persistence. */
import { bounded, createObject } from "./room-objects";
import { configuredEntity } from "./table-configuration";
import { featureBounds, intersects } from "./space-feature-rules";
import type { ObjectKind, Room, RoomObject, SpaceFeature, TableConfiguration } from "./room-core";

export const venueLayoutKinds = ["BOARDROOM", "U_SHAPE", "CLASSROOM", "THEATER"] as const;
export type VenueLayoutKind = (typeof venueLayoutKinds)[number];
export const venueLayoutDensities = ["COMPACT", "BALANCED", "SPACIOUS"] as const;
export type VenueLayoutDensity = (typeof venueLayoutDensities)[number];

export type VenueLayoutInput = {
  kind: VenueLayoutKind;
  targetAttendance: number;
  includeStage: boolean;
};

export type VenueLayoutSpaceContext = {
  features?: readonly SpaceFeature[];
  targetFeatureId?: string;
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
  spaceSummary: {
    targetRegionLabel: string;
    availableBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
    avoidedFeatureCount: number;
    blockingFeature: { featureId: string; name: string; kind: SpaceFeature["kind"] } | null;
  };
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
type Area = { minX: number; minZ: number; width: number; depth: number };

const layoutBlockingFeatureKinds: readonly SpaceFeature["kind"][] = [
  "COLUMN", "NO_PLACEMENT", "CHANNEL", "ENTRANCE",
];

function largestAvailableArea(
  room: Room,
  features: readonly SpaceFeature[],
  targetFeatureId?: string,
): Area | null {
  const target = features.find(f => f.featureId === targetFeatureId && f.kind === "ZONE");
  const blockers = features.filter(f => layoutBlockingFeatureKinds.includes(f.kind));
  const limit = target ? featureBounds(target) : { minX: 0, maxX: room.width, minZ: 0, maxZ: room.depth };
  const step = .25;
  const columns = Math.max(1, Math.floor(room.width / step));
  const rows = Math.max(1, Math.floor(room.depth / step));
  const free: number[][] = Array.from({ length: rows }, () => Array(columns).fill(1));
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const cell = {
      minX: column * step,
      maxX: Math.min(room.width, (column + 1) * step),
      minZ: row * step,
      maxZ: Math.min(room.depth, (row + 1) * step),
    };
    if (cell.maxX <= limit.minX + .001 || cell.minX >= limit.maxX - .001 ||
      cell.maxZ <= limit.minZ + .001 || cell.minZ >= limit.maxZ - .001) {
      free[row][column] = 0;
      continue;
    }
    const clipped = {
      minX: Math.max(limit.minX, cell.minX),
      maxX: Math.min(limit.maxX, cell.maxX),
      minZ: Math.max(limit.minZ, cell.minZ),
      maxZ: Math.min(limit.maxZ, cell.maxZ),
    };
    if (blockers.some(feature => intersects(featureBounds(feature), clipped))) free[row][column] = 0;
  }
  let best = { row0: 0, row1: -1, column0: 0, column1: -1, area: 0 };
  const heights = Array(columns).fill(0);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++)
      heights[column] = free[row][column] ? heights[column] + 1 : 0;
    for (let left = 0; left < columns; left++) {
      let height = heights[left];
      for (let right = left; right < columns && height > 0; right++) {
        height = Math.min(height, heights[right]);
        const area = height * (right - left + 1);
        if (area > best.area)
          best = { row0: row - height + 1, row1: row, column0: left, column1: right, area };
      }
    }
  }
  if (best.area <= 0) return null;
  const bounds = {
    minX: Math.max(limit.minX, best.column0 * step),
    maxX: Math.min(limit.maxX, (best.column1 + 1) * step),
    minZ: Math.max(limit.minZ, best.row0 * step),
    maxZ: Math.min(limit.maxZ, (best.row1 + 1) * step),
  };
  return { ...bounds, width: bounds.maxX - bounds.minX, depth: bounds.maxZ - bounds.minZ };
}
function validateInput(input: VenueLayoutInput) {
  if (!venueLayoutKinds.includes(input.kind)) throw Error("未支持的会议形式");
  if (!Number.isInteger(input.targetAttendance) || input.targetAttendance < 2 || input.targetAttendance > 2000)
    throw Error("目标人数须为2—2000的整数");
}

function equipmentSpecs(area: Area, density: VenueLayoutDensity, kind: VenueLayoutKind, includeStage: boolean) {
  const p = densityPresets[density], x = round(area.minX + area.width / 2);
  const specs: VenueLayoutObjectSpec[] = [
    { key: "screen", kind: "大屏", name: "主大屏", x, z: round(area.minZ + p.margin + .15), rotationY: 0 },
  ];
  if (kind === "THEATER")
    specs.push({ key: "podium", kind: "讲台", name: "主讲台", x: round(x + (includeStage ? 4.1 : 3.3)), z: round(area.minZ + p.margin + 1), rotationY: 0 });
  if (includeStage)
    specs.push({ key: "stage", kind: "舞台", name: "主舞台", x, z: round(area.minZ + p.margin + 1.5), rotationY: 0 });
  return specs;
}

function boardSpec(area: Area, density: VenueLayoutDensity, target: number): VenueLayoutObjectSpec {
  const p = densityPresets[density];
  const seatsA = Math.max(1, Math.min(12, Math.ceil(target / 2)));
  const seatsB = Math.max(1, Math.min(12, Math.floor(target / 2)));
  const width = round(clamp(Math.max(seatsA, seatsB) * p.boardSeatPitch, 1.8, 8));
  const availableDepth = area.depth - p.margin * 2 - p.frontZone;
  const x = round(area.minX + area.width / 2);
  const z = round(area.minZ + p.margin + p.frontZone + Math.max(availableDepth, 0) / 2);
  return {
    key: "board-table", kind: "长桌", name: "董事会长桌", x, z, rotationY: 0,
    tableConfiguration: { width, depth: p.boardDepth, seatsA, seatsB, numberPrefix: "", numberStart: 1 },
  };
}

function gridSpecs(area: Area, density: VenueLayoutDensity, kind: "CLASSROOM" | "THEATER", target: number, includeStage: boolean) {
  const p = densityPresets[density], spacing = kind === "CLASSROOM" ? p.classroom : p.theater;
  const seatsPerUnit = kind === "CLASSROOM" ? 6 : 12;
  const needed = Math.ceil(target / seatsPerUnit);
  const frontStart = area.minZ + p.margin + (includeStage ? 3 : p.frontZone);
  const availableWidth = area.width - p.margin * 2;
  const availableDepth = area.minZ + area.depth - frontStart - p.margin;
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
    const startX = area.minX + p.margin + Math.max(0, availableWidth - gridWidth) / 2 + footprintWidth / 2;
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

function plan(
  room: Room,
  input: VenueLayoutInput,
  density: VenueLayoutDensity,
  objectLimit: number,
  context: VenueLayoutSpaceContext,
): VenueLayoutPlan {
  const p = densityPresets[density];
  const features = context.features || [];
  const constraints = features.filter(f => layoutBlockingFeatureKinds.includes(f.kind));
  const target = features.find(f => f.featureId === context.targetFeatureId && f.kind === "ZONE");
  const area = largestAvailableArea(room, features, context.targetFeatureId);
  let tableSpecs: VenueLayoutObjectSpec[] = [], needed = 1;
  if (!area) tableSpecs = [];
  else if (input.kind === "BOARDROOM") tableSpecs = [boardSpec(area, density, input.targetAttendance)];
  else if (input.kind === "U_SHAPE") {
    const availableDepth = area.depth - p.margin * 2 - p.frontZone;
    tableSpecs = [{ key: "u-table", kind: "U 型", name: "U 型会议桌", x: round(area.minX + area.width / 2), z: round(area.minZ + p.margin + p.frontZone + Math.max(availableDepth, 0) / 2), rotationY: 0 }];
  } else {
    const grid = gridSpecs(area, density, input.kind, input.targetAttendance, input.includeStage);
    tableSpecs = grid.specs;
    needed = grid.needed;
  }
  const equipment = area
    ? equipmentSpecs(area, density, input.kind, input.includeStage && (input.kind === "CLASSROOM" || input.kind === "THEATER"))
    : [];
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
  const conflicts = constraints.filter(feature => projected.some(o => intersects(featureBounds(feature), o)));
  const searchEnvelope = target ? featureBounds(target) : {
    minX: p.margin, maxX: room.width - p.margin, minZ: p.margin, maxZ: room.depth - p.margin,
  };
  const firstBlocker = conflicts[0] ||
    constraints.find(feature => intersects(featureBounds(feature), searchEnvelope)) || null;
  const risks = [
    ...!fits ? ["对象或席位代理超出房间边界"] : [],
    ...!meetsTarget ? [`当前方案${seats}席，未满足目标${input.targetAttendance}人`] : [],
    ...!capacityOk ? [`对象数${itemCount}超过当前上限${objectLimit}`] : [],
    ...!area ? [`${target ? `目标分区“${target.name}”` : "房间"}内没有可用的0.25米无冲突矩形`] : [],
    ...conflicts.map(feature => `生成对象会占用${feature.name}（${feature.featureId.slice(0, 8)}）`),
  ];
  const canGenerate = fits && meetsTarget && capacityOk && !!area && !conflicts.length;
  return {
    layoutId: `${input.kind}:${density}`, kind: input.kind, density,
    label: `${venueLayoutKindLabels[input.kind]} · ${p.label}`,
    targetAttendance: input.targetAttendance, objects: specs, itemCount,
    tableCount: tableSpecs.length, equipmentCount: equipment.length,
    seatCount: seats, meetsTarget, capacityOk, fitsRoom: fits,
    canGenerate, bounds, risks,
    spaceSummary: {
      targetRegionLabel: target ? `分区 · ${target.name}` : "自动最大可用区域",
      availableBounds: area ? {
        minX: round(area.minX), maxX: round(area.minX + area.width),
        minZ: round(area.minZ), maxZ: round(area.minZ + area.depth),
      } : null,
      avoidedFeatureCount: constraints.length,
      blockingFeature: firstBlocker ? {
        featureId: firstBlocker.featureId, name: firstBlocker.name, kind: firstBlocker.kind,
      } : null,
    },
  };
}

export function venueLayoutPlans(
  room: Room,
  input: VenueLayoutInput,
  objectLimit = 200,
  context: VenueLayoutSpaceContext = {},
): VenueLayoutPlan[] {
  validateInput(input);
  return venueLayoutDensities.map(density => plan(room, input, density, objectLimit, context));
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
