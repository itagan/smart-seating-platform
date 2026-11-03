/** Session-only standard meeting layout proposals. No UI, renderer or persistence. */
import { bounded, createObject } from "./room-objects";
import { configuredEntity } from "./table-configuration";
import { featureBounds, intersects } from "./space-feature-rules";
import { runSpaceChecks } from "./space-features";
import type { ObjectKind, Room, RoomObject, SpaceCheckIssue, SpaceFeature, TableConfiguration } from "./room-core";

export const venueLayoutKinds = ["BOARDROOM", "U_SHAPE", "CLASSROOM", "THEATER", "BANQUET", "WORKSHOP"] as const;
export type VenueLayoutKind = (typeof venueLayoutKinds)[number];
export const venueLayoutDensities = ["COMPACT", "BALANCED", "SPACIOUS"] as const;
export type VenueLayoutDensity = (typeof venueLayoutDensities)[number];
export const venueLayoutDirections = ["AUTO", "NORTH", "EAST", "SOUTH", "WEST"] as const;
export type VenueLayoutDirection = (typeof venueLayoutDirections)[number];
export type ResolvedVenueLayoutDirection = Exclude<VenueLayoutDirection, "AUTO">;
export type WorkshopTableKind = "长桌" | "课桌式";
export const banquetSeatOptions = [6, 8, 10, 12] as const;
export const workshopSeatOptions = [6, 8, 10, 12] as const;

export type VenueLayoutInput = {
  kind: VenueLayoutKind;
  targetAttendance: number;
  includeStage: boolean;
  unitSeatCount?: number;
  workshopTableKind?: WorkshopTableKind;
};

export type VenueLayoutSpaceContext = {
  features?: readonly SpaceFeature[];
  objects?: readonly RoomObject[];
  targetFeatureId?: string;
  direction?: VenueLayoutDirection;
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
  direction: ResolvedVenueLayoutDirection;
  directionSource: "USER" | "EXISTING_EQUIPMENT" | "ENTRANCE" | "DEFAULT";
  reusedEquipmentIds: readonly string[];
  newItemCount: number;
  precheck: {
    status: "PASS" | "UNKNOWN" | "FAIL";
    issues: readonly SpaceCheckIssue[];
  };
  spaceSummary: {
    targetRegionLabel: string;
    availableBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null;
    avoidedFeatureCount: number;
    blockingFeature: { featureId: string; name: string; kind: SpaceFeature["kind"] } | null;
    fixedEquipmentSummary: string;
  };
};

const densityPresets = {
  COMPACT: { label: "紧凑", margin: 1, frontZone: 2, classroom: { x: 4.6, z: 2.4 }, theater: { x: 4.6, z: 2.2 }, banquet: { x: 3.6, z: 3.4, aisle: 1.6 }, workshop: { x: 5.4, z: 3.6 }, boardSeatPitch: .7, boardDepth: .8 },
  BALANCED: { label: "均衡", margin: 1.5, frontZone: 2.5, classroom: { x: 5, z: 2.8 }, theater: { x: 5, z: 2.6 }, banquet: { x: 4, z: 3.8, aisle: 2 }, workshop: { x: 5.8, z: 4 }, boardSeatPitch: .8, boardDepth: 1 },
  SPACIOUS: { label: "宽松", margin: 2, frontZone: 3, classroom: { x: 5.4, z: 3.2 }, theater: { x: 5.4, z: 3 }, banquet: { x: 4.4, z: 4.2, aisle: 2.4 }, workshop: { x: 6.2, z: 4.4 }, boardSeatPitch: 1, boardDepth: 1.2 },
} as const;

export const venueLayoutKindLabels: Record<VenueLayoutKind, string> = {
  BOARDROOM: "董事会长桌",
  U_SHAPE: "U 型",
  CLASSROOM: "课桌式",
  THEATER: "剧院式",
  BANQUET: "宴会圆桌",
  WORKSHOP: "分组研讨",
};

const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
type Area = { minX: number; minZ: number; width: number; depth: number };

const layoutBlockingFeatureKinds: readonly SpaceFeature["kind"][] = [
  "COLUMN", "NO_PLACEMENT", "CHANNEL", "ENTRANCE",
];
const equipmentKinds: readonly ObjectKind[] = ["舞台", "大屏", "讲台"];
export const venueLayoutDirectionLabels: Record<ResolvedVenueLayoutDirection, string> = {
  NORTH: "北", EAST: "东", SOUTH: "南", WEST: "西",
};

function largestAvailableArea(
  room: Room,
  features: readonly SpaceFeature[],
  fixedObjects: readonly RoomObject[],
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
    if (
      blockers.some(feature => intersects(featureBounds(feature), clipped)) ||
      fixedObjects.some(object => intersects(object, clipped))
    ) free[row][column] = 0;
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
  if (input.kind === "BANQUET" && !(banquetSeatOptions as readonly number[]).includes(input.unitSeatCount ?? 10))
    throw Error("宴会圆桌每桌席数须为6、8、10或12");
  if (input.kind === "WORKSHOP") {
    const tableKind = input.workshopTableKind || "长桌";
    const seats = input.unitSeatCount ?? 8;
    if (tableKind !== "长桌" && tableKind !== "课桌式")
      throw Error("分组研讨仅支持长桌或课桌式");
    if (tableKind === "课桌式" && seats !== 6)
      throw Error("课桌式分组固定为6席");
    if (!(workshopSeatOptions as readonly number[]).includes(seats))
      throw Error("分组研讨每组席数须为6、8、10或12");
  }
}

function resolveDirection(
  room: Room,
  context: VenueLayoutSpaceContext,
): { direction: ResolvedVenueLayoutDirection; source: VenueLayoutPlan["directionSource"] } {
  const direction = context.direction || "AUTO";
  if (!venueLayoutDirections.includes(direction)) throw Error("未支持的前方方向");
  if (direction !== "AUTO") return { direction, source: "USER" };
  const preferred = (context.objects || []).find(o =>
    o.entity && ["大屏", "舞台"].includes(o.entity.kind),
  )?.entity;
  if (preferred) {
    const angle = Math.atan2(
      Math.sin(preferred.rotationY),
      Math.cos(preferred.rotationY),
    );
    if (Math.abs(angle) < .01) return { direction: "NORTH", source: "EXISTING_EQUIPMENT" };
    if (Math.abs(angle - Math.PI / 2) < .01) return { direction: "WEST", source: "EXISTING_EQUIPMENT" };
    if (Math.abs(Math.abs(angle) - Math.PI) < .01) return { direction: "SOUTH", source: "EXISTING_EQUIPMENT" };
    if (Math.abs(angle + Math.PI / 2) < .01) return { direction: "EAST", source: "EXISTING_EQUIPMENT" };
  }
  const entrance = (context.features || []).find(f => f.kind === "ENTRANCE");
  if (entrance) {
    const b = featureBounds(entrance);
    if (Math.abs(b.minZ) <= .05) return { direction: "SOUTH", source: "ENTRANCE" };
    if (Math.abs(b.maxZ - room.depth) <= .05) return { direction: "NORTH", source: "ENTRANCE" };
    if (Math.abs(b.minX) <= .05) return { direction: "EAST", source: "ENTRANCE" };
    if (Math.abs(b.maxX - room.width) <= .05) return { direction: "WEST", source: "ENTRANCE" };
  }
  return { direction: "NORTH", source: "DEFAULT" };
}

function fixedEquipmentInventory(context: VenueLayoutSpaceContext) {
  const result: { ok: boolean; issue: string; objects: RoomObject[] } = {
    ok: true, issue: "", objects: [],
  };
  const kinds = new Set<ObjectKind>();
  for (const object of context.objects || []) {
    const entity = object.entity;
    if (!entity || !equipmentKinds.includes(entity.kind)) {
      result.ok = false;
      result.issue = "标准会议布局仅支持复用舞台、大屏或讲台；既有桌椅请先手动处理";
      continue;
    }
    if (entity.locked || entity.seats.some(seat => seat.locked)) {
      result.ok = false;
      result.issue = "既有固定设备已锁定，不能用于标准会议布局";
      continue;
    }
    if (entity.seats.length) {
      result.ok = false;
      result.issue = "既有固定设备产生席位，不能作为模板设备复用";
      continue;
    }
    if (kinds.has(entity.kind)) {
      result.ok = false;
      result.issue = `同类既有设备“${entity.kind}”超过1个，请先手动处理`;
      continue;
    }
    kinds.add(entity.kind);
    result.objects.push(object);
  }
  return result;
}

function transformSpec(
  spec: VenueLayoutObjectSpec,
  area: Area,
  direction: ResolvedVenueLayoutDirection,
): VenueLayoutObjectSpec {
  const maxX = area.minX + area.width, maxZ = area.minZ + area.depth;
  if (direction === "SOUTH")
    return { ...spec, x: round(maxX - spec.x), z: round(maxZ - spec.z), rotationY: Math.PI };
  if (direction === "EAST")
    return { ...spec, x: round(maxX - spec.z), z: round(area.minZ + spec.x), rotationY: -Math.PI / 2 };
  if (direction === "WEST")
    return { ...spec, x: round(area.minX + spec.z), z: round(maxZ - spec.x), rotationY: Math.PI / 2 };
  return spec;
}

function lightweightPrecheck(
  room: Room,
  features: readonly SpaceFeature[],
  fixedObjects: readonly RoomObject[],
  projectedObjects: readonly RoomObject[],
) {
  const issues = runSpaceChecks({
    room,
    objects: [...structuredClone(fixedObjects), ...structuredClone(projectedObjects)],
    bindings: [],
    features,
    revision: -1,
    assignments: [],
    usedEntityIds: [],
    usedSeatIds: [],
    usedFeatureIds: [],
    history: [],
  }).issues.filter(issue =>
    issue.checkId === "SP01" || issue.checkId === "SP02" ||
    issue.checkId === "SP03" || issue.checkId === "SP04",
  );
  return {
    status: issues.some(issue => issue.status === "FAIL") ? "FAIL" as const
      : issues.some(issue => issue.status === "UNKNOWN") ? "UNKNOWN" as const
      : "PASS" as const,
    issues,
  };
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

function banquetSpecs(
  area: Area,
  density: VenueLayoutDensity,
  target: number,
  seatsPerTable: number,
): VenueLayoutObjectSpec[] {
  const p = densityPresets[density].banquet;
  const diameter = seatsPerTable <= 6 ? 1.4 : seatsPerTable <= 8 ? 1.6 : seatsPerTable <= 10 ? 1.8 : 2;
  const footprint = diameter + .6;
  const needed = Math.ceil(target / seatsPerTable);
  const frontStart = area.minZ + densityPresets[density].margin + densityPresets[density].frontZone;
  const margin = densityPresets[density].margin;
  const availableWidth = area.width - margin * 2;
  const availableDepth = area.minZ + area.depth - frontStart - margin;
  const sideWidth = (availableWidth - p.aisle) / 2;
  const columnsPerSide = sideWidth >= footprint
    ? Math.floor((sideWidth - footprint) / p.x) + 1
    : 0;
  const rows = availableDepth >= footprint
    ? Math.floor((availableDepth - footprint) / p.z) + 1
    : 0;
  const centerX = area.minX + area.width / 2;
  const columns = [
    ...Array.from({ length: columnsPerSide }, (_, i) =>
      round(centerX - p.aisle / 2 - footprint / 2 - i * p.x)),
    ...Array.from({ length: columnsPerSide }, (_, i) =>
      round(centerX + p.aisle / 2 + footprint / 2 + i * p.x)),
  ].sort((a, b) => a - b);
  const units = Math.min(needed, columns.length * rows);
  if (!units) return [];
  const gridDepth = (Math.ceil(units / columns.length) - 1) * p.z + footprint;
  const startZ = frontStart + Math.max(0, availableDepth - gridDepth) / 2 + footprint / 2;
  return Array.from({ length: units }, (_, index) => {
    const row = Math.floor(index / columns.length), column = index % columns.length;
    return {
      key: `banquet-${row + 1}-${column + 1}`,
      kind: "圆桌" as const,
      name: `宴会圆桌 B${String(index + 1).padStart(2, "0")}`,
      x: columns[column],
      z: round(startZ + row * p.z),
      rotationY: 0,
      tableConfiguration: {
        width: diameter, depth: diameter, seatsA: seatsPerTable, seatsB: 0,
        numberPrefix: "B", numberStart: 1,
      },
    };
  });
}

function workshopSpecs(
  area: Area,
  density: VenueLayoutDensity,
  target: number,
  seatsPerGroup: number,
  tableKind: WorkshopTableKind,
): VenueLayoutObjectSpec[] {
  const preset = densityPresets[density];
  const p = preset.workshop;
  const needed = Math.ceil(target / seatsPerGroup);
  const frontStart = area.minZ + preset.margin + preset.frontZone;
  const margin = preset.margin;
  const availableWidth = area.width - margin * 2;
  const availableDepth = area.minZ + area.depth - frontStart - margin;
  const footprintWidth = tableKind === "课桌式" ? 5.4 : Math.min(8, Math.max(2.4, seatsPerGroup / 2 * preset.boardSeatPitch + .4));
  const footprintDepth = tableKind === "课桌式" ? 2.6 : preset.boardDepth + .6;
  const spacingX = Math.max(p.x, footprintWidth);
  const spacingZ = Math.max(p.z, footprintDepth);
  const columns = availableWidth >= footprintWidth
    ? Math.floor((availableWidth - footprintWidth) / spacingX) + 1
    : 0;
  const rows = availableDepth >= footprintDepth
    ? Math.floor((availableDepth - footprintDepth) / spacingZ) + 1
    : 0;
  const units = Math.min(needed, columns * rows);
  if (!units) return [];
  const gridWidth = (columns - 1) * spacingX + footprintWidth;
  const gridDepth = (Math.ceil(units / columns) - 1) * spacingZ + footprintDepth;
  const startX = area.minX + margin + Math.max(0, availableWidth - gridWidth) / 2 + footprintWidth / 2;
  const startZ = frontStart + Math.max(0, availableDepth - gridDepth) / 2 + footprintDepth / 2;
  return Array.from({ length: units }, (_, index) => {
    const row = Math.floor(index / columns), column = index % columns;
    const x = round(startX + column * spacingX), z = round(startZ + row * spacingZ);
    if (tableKind === "课桌式")
      return {
        key: `workshop-classroom-${row + 1}-${column + 1}`,
        kind: "课桌式" as const,
        name: `研讨课桌 G${String(index + 1).padStart(2, "0")}`,
        x, z, rotationY: 0,
      };
    const halfSeats = seatsPerGroup / 2;
    return {
      key: `workshop-long-${row + 1}-${column + 1}`,
      kind: "长桌" as const,
      name: `研讨长桌 G${String(index + 1).padStart(2, "0")}`,
      x, z, rotationY: 0,
      tableConfiguration: {
        width: round(footprintWidth), depth: preset.boardDepth,
        seatsA: halfSeats, seatsB: halfSeats,
        numberPrefix: "G", numberStart: 1,
      },
    };
  });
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
  const fixed = fixedEquipmentInventory(context);
  const fixedByKind = new Map(fixed.objects.map(object => [object.entity!.kind, object]));
  const desiredEquipmentKinds: ObjectKind[] = ["大屏"];
  if (input.kind === "THEATER") desiredEquipmentKinds.push("讲台");
  if (input.includeStage && ["CLASSROOM", "THEATER", "BANQUET", "WORKSHOP"].includes(input.kind))
    desiredEquipmentKinds.push("舞台");
  const reused = desiredEquipmentKinds
    .map(kind => fixedByKind.get(kind))
    .filter((object): object is RoomObject => !!object);
  const extraEquipment = fixed.objects.filter(object =>
    !desiredEquipmentKinds.includes(object.entity!.kind),
  );
  const resolvedDirection = resolveDirection(room, context);
  const area = largestAvailableArea(room, features, fixed.objects, context.targetFeatureId);
  const localArea: Area | null = area ? {
    minX: 0, minZ: 0,
    width: resolvedDirection.direction === "EAST" || resolvedDirection.direction === "WEST" ? area.depth : area.width,
    depth: resolvedDirection.direction === "EAST" || resolvedDirection.direction === "WEST" ? area.width : area.depth,
  } : null;
  let tableSpecs: VenueLayoutObjectSpec[] = [], needed = 1;
  if (!localArea) tableSpecs = [];
  else if (input.kind === "BOARDROOM") tableSpecs = [boardSpec(localArea, density, input.targetAttendance)];
  else if (input.kind === "U_SHAPE") {
    const availableDepth = localArea.depth - p.margin * 2 - p.frontZone;
    tableSpecs = [{ key: "u-table", kind: "U 型", name: "U 型会议桌", x: round(localArea.width / 2), z: round(p.margin + p.frontZone + Math.max(availableDepth, 0) / 2), rotationY: 0 }];
  } else if (input.kind === "BANQUET") {
    tableSpecs = banquetSpecs(localArea, density, input.targetAttendance, input.unitSeatCount ?? 10);
    needed = Math.ceil(input.targetAttendance / (input.unitSeatCount ?? 10));
  } else if (input.kind === "WORKSHOP") {
    tableSpecs = workshopSpecs(
      localArea, density, input.targetAttendance,
      input.unitSeatCount ?? 8, input.workshopTableKind || "长桌",
    );
    needed = Math.ceil(input.targetAttendance / (input.unitSeatCount ?? 8));
  } else {
    const grid = gridSpecs(localArea, density, input.kind, input.targetAttendance, input.includeStage);
    tableSpecs = grid.specs;
    needed = grid.needed;
  }
  const equipment = localArea
    ? equipmentSpecs(localArea, density, input.kind, input.includeStage && ["CLASSROOM", "THEATER", "BANQUET", "WORKSHOP"].includes(input.kind))
      .filter(spec => !fixedByKind.has(spec.kind))
    : [];
  const specs = [...tableSpecs, ...equipment]
    .map(spec => area ? transformSpec(spec, area, resolvedDirection.direction) : spec);
  const projected = projectSpecs(specs);
  const seats = projected.reduce((n, o) => n + (o.entity?.seats.length || 0), 0);
  const expectedSeats = input.kind === "BOARDROOM"
    ? Math.min(24, input.targetAttendance)
    : input.kind === "U_SHAPE"
      ? 8
      : input.kind === "CLASSROOM"
        ? needed * 6
        : input.kind === "THEATER"
          ? needed * 12
          : input.kind === "BANQUET"
            ? needed * (input.unitSeatCount ?? 10)
            : needed * (input.unitSeatCount ?? 8);
  const meetsTarget = seats >= input.targetAttendance && seats === expectedSeats;
  const fits = projected.every(o => o.minX >= 0 && o.minZ >= 0 && o.maxX <= room.width && o.maxZ <= room.depth && o.topY <= room.height);
  const fitsRegion = !!area && projected.every(o =>
    o.minX >= area.minX - .001 && o.maxX <= area.minX + area.width + .001 &&
    o.minZ >= area.minZ - .001 && o.maxZ <= area.minZ + area.depth + .001,
  );
  const itemCount = specs.length + reused.length, capacityOk = itemCount <= objectLimit;
  const bounds = projected.length ? {
    minX: Math.min(...projected.map(o => o.minX)), maxX: Math.max(...projected.map(o => o.maxX)),
    minZ: Math.min(...projected.map(o => o.minZ)), maxZ: Math.max(...projected.map(o => o.maxZ)),
  } : null;
  const conflicts = constraints.filter(feature => projected.some(o => intersects(featureBounds(feature), o)));
  const fixedConflicts = fixed.objects.filter(object => projected.some(o => intersects(object, o)));
  const precheck = lightweightPrecheck(room, features, fixed.objects, projected);
  const searchEnvelope = target ? featureBounds(target) : {
    minX: p.margin, maxX: room.width - p.margin, minZ: p.margin, maxZ: room.depth - p.margin,
  };
  const firstBlocker = conflicts[0] ||
    constraints.find(feature => intersects(featureBounds(feature), searchEnvelope)) || null;
  const risks = [
    ...!fits ? ["对象或席位代理超出房间边界"] : [],
    ...!fitsRegion && area ? ["固定桌型或设备预设无法放入当前可用区域，模板不会自动缩小"] : [],
    ...!meetsTarget ? [`当前方案${seats}席，未满足目标${input.targetAttendance}人`] : [],
    ...!capacityOk ? [`对象数${itemCount}超过当前上限${objectLimit}`] : [],
    ...!area ? [`${target ? `目标分区“${target.name}”` : "房间"}内没有可用的0.25米无冲突矩形`] : [],
    ...conflicts.map(feature => `生成对象会占用${feature.name}（${feature.featureId.slice(0, 8)}）`),
    ...fixedConflicts.map(object => `新增对象会与既有${object.entity!.name || object.entityId}冲突`),
    ...!fixed.ok ? [fixed.issue] : [],
    ...extraEquipment.map(object => `既有${object.entity!.kind}不用于当前会议形式，请先手动处理`),
    ...precheck.issues.filter(issue => issue.status === "FAIL")
      .map(issue => `预检${issue.checkId}失败：${issue.title}——${issue.detail}`),
  ];
  const canGenerate = fits && fitsRegion && meetsTarget && capacityOk && !!area &&
    !conflicts.length && !fixedConflicts.length && fixed.ok && !extraEquipment.length;
  const precheckCanGenerate = precheck.status !== "FAIL";
  return {
    layoutId: `${input.kind}:${density}`, kind: input.kind, density,
    label: `${venueLayoutKindLabels[input.kind]} · ${p.label}`,
    targetAttendance: input.targetAttendance, objects: specs, itemCount,
    newItemCount: specs.length, tableCount: tableSpecs.length,
    equipmentCount: equipment.length + reused.length,
    seatCount: seats, meetsTarget, capacityOk, fitsRoom: fits,
    canGenerate: canGenerate && precheckCanGenerate,
    bounds, risks, direction: resolvedDirection.direction,
    directionSource: resolvedDirection.source, reusedEquipmentIds: reused.map(object => object.entityId),
    precheck,
    spaceSummary: {
      targetRegionLabel: target ? `分区 · ${target.name}` : "自动最大可用区域",
      availableBounds: area ? {
        minX: round(area.minX), maxX: round(area.minX + area.width),
        minZ: round(area.minZ), maxZ: round(area.minZ + area.depth),
      } : null,
      avoidedFeatureCount: constraints.length,
      fixedEquipmentSummary: !fixed.ok ? fixed.issue : extraEquipment.length
        ? `既有设备包含当前形式不需要的${extraEquipment.map(object => object.entity!.kind).join("、")}`
        : reused.length ? `复用既有设备${reused.length}个：${reused.map(object => `${object.entity!.name || object.entityId}（${object.entityId.slice(0, 8)}）`).join("、")}` : "无既有固定设备复用",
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
  if (objects.length !== layout.newItemCount) throw Error("模板对象清单不一致");
  return objects;
}
