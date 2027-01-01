import { equipmentKinds } from '../../../shared/meeting-equipment';
import {
  validateVenueDocument,
  type SeatVisualState,
  type VenueDocument,
  type VenueEntity,
  type VenueSpatialFeature,
} from '@itagan/venue-engine';
import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';

export type FurnitureKind =
  | 'ROUND_TABLE'
  | 'LONG_TABLE'
  | 'U_SHAPE'
  | 'CLASSROOM'
  | 'THEATER'
  | 'VIP_SOFA';

type Equipment =
  | 'STAGE'
  | 'SCREEN'
  | 'PODIUM'
  | 'AV_BOOTH'
  | 'CAMERA_SPOT'
  | 'RECEPTION_DESK';

type Rect = { x: number; z: number; width: number; depth: number };

export type MeetingSlot = { slot: string; code: string; x: number; z: number };

export type MeetingObject = Rect & {
  kind: FurnitureKind | Equipment;
  entityId: string;
  name: string;
  height: number;
  rotationY: number;
  anchors: readonly (MeetingSlot & {
    seatId: string;
    anchorId: string;
    locked: boolean;
  })[];
};

export interface MeetingScene {
  schemaVersion: 2;
  sceneId: string;
  coordinateSystem: 'Y_UP_METERS';
  origin: 'NORTHWEST_FLOOR';
  room: {
    roomId: string;
    name: string;
    width: number;
    depth: number;
    height: number;
  };
  entities: readonly MeetingObject[];
  features: readonly (Rect & {
    featureId: string;
    kind: string;
    name: string;
    outline?: readonly { x: number; y: number; z: number }[];
    style?: VenueSpatialFeature['style'];
    showLabel?: boolean;
    locked?: boolean;
  })[];
}

export type MeetingStatus = 'available' | 'assigned' | 'locked' | 'disabled';

/**
 * 会务四态显示色板：与底层 SDK 的静态 styleId 解耦，
 * 运行期通过 viewer.setSeatStates / patchSeatStates 增量着色。
 */
export const meetingColors = {
  available: '#138576',
  assigned: '#2563eb',
  locked: '#df8a0b',
  disabled: '#94a3b8',
} as const satisfies Record<MeetingStatus, string>;

const furniture: FurnitureKind[] = [
  'ROUND_TABLE',
  'LONG_TABLE',
  'U_SHAPE',
  'CLASSROOM',
  'THEATER',
  'VIP_SOFA',
];

const equipment: Equipment[] = [
  'STAGE',
  'SCREEN',
  'PODIUM',
  'AV_BOOTH',
  'CAMERA_SPOT',
  'RECEPTION_DESK',
];

const equipmentKindMap: Record<string, VenueEntity['kind']> = equipmentKinds;

const featureRoles: Record<string, VenueSpatialFeature['role']> = {
  ZONE: 'zone',
  ENTRANCE: 'entrance',
  EMERGENCY_EXIT: 'exit',
  COLUMN: 'obstacle',
  NO_PLACEMENT: 'obstacle',
  CHANNEL: 'corridor',
};

const range = (n: number, min: number, max: number) =>
  Number.isFinite(n) && n >= min && n <= max;
const count = (n: number, min: number, max: number) =>
  Number.isInteger(n) && range(n, min, max);
const round = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * 仅用于合成示例与预览几何计算。
 * 真实方案的稳定席位身份、版本与引用由后端权威分配，禁止按此顺序重建已保存 ID。
 */
export function meetingLayout(
  kind: FurnitureKind,
  options: {
    width?: number;
    depth?: number;
    seatsA?: number;
    seatsB?: number;
    prefix?: string;
    start?: number;
  } = {},
) {
  const defaults: Record<FurnitureKind, number[]> = {
    ROUND_TABLE: [1.8, 1.8, 10, 0],
    LONG_TABLE: [4, 1.2, 4, 4],
    CLASSROOM: [4, 1.2, 3, 3],
    U_SHAPE: [4, 1.2, 8, 0],
    THEATER: [4, 1.2, 12, 0],
    VIP_SOFA: [2.4, 0.95, 3, 0],
  };
  if (!furniture.includes(kind)) throw new RangeError('不支持的桌椅类型');
  const [w, d, a, b] = defaults[kind];
  const {
    width = w,
    depth = kind === 'ROUND_TABLE' ? width : d,
    seatsA = a,
    seatsB = b,
    prefix = '',
    start = 1,
  } = options;
  if (
    !count(start, 1, 9999) ||
    [...prefix].length > 12 ||
    /\p{Cc}/u.test(prefix)
  )
    throw new RangeError('席号参数无效');
  const slots: MeetingSlot[] = [];
  function add(slot: string, x: number, z: number) {
    slots.push({
      slot,
      code: prefix + String(start + slots.length).padStart(2, '0'),
      x: round(x),
      z: round(z),
    });
  }
  if (kind === 'ROUND_TABLE') {
    if (
      !range(width, 0.8, 4) ||
      depth !== width ||
      !count(seatsA, 2, 24) ||
      seatsB !== 0
    )
      throw new RangeError('圆桌参数无效');
    for (let i = 0; i < seatsA; i++) {
      const t = (2 * Math.PI * i) / seatsA;
      const r = width / 2 + 0.3;
      add('ring-' + (i + 1), r * Math.cos(t), r * Math.sin(t));
    }
  } else if (kind === 'VIP_SOFA') {
    if (
      !range(width, 0.8, 6) ||
      !range(depth, 0.6, 1.8) ||
      !count(seatsA, 1, 8) ||
      seatsB !== 0
    )
      throw new RangeError('沙发参数无效');
    for (let i = 0; i < seatsA; i++) {
      add(
        'A-' + (i + 1),
        (i - (seatsA - 1) / 2) * Math.min(0.85, (width - 0.5) / seatsA),
        0,
      );
    }
  } else if (kind === 'U_SHAPE' || kind === 'THEATER') {
    if (width !== w || depth !== d || seatsA !== a || seatsB !== 0)
      throw new RangeError('固定模板不支持调整尺寸或席数');
    if (kind === 'U_SHAPE') {
      [
        [-1.5, -0.8],
        [-1.5, 0],
        [-1.5, 0.8],
        [-0.5, 0.8],
        [0.5, 0.8],
        [1.5, 0.8],
        [1.5, 0],
        [1.5, -0.8],
      ].forEach(([x, z], i) => add('anchor-' + (i + 1), x, z));
    } else {
      for (let i = 0; i < 12; i++) {
        const c = i % 6;
        add(
          'anchor-' + (i + 1),
          (c - 2.5) * 0.65 + (c >= 3 ? 0.75 : 0),
          Math.floor(i / 6) * 1.25 - 0.6,
        );
      }
    }
  } else {
    if (
      !range(width, 1, 8) ||
      !range(depth, 0.6, 2.4) ||
      !count(seatsA, 1, 12) ||
      !count(seatsB, 0, 12)
    )
      throw new RangeError('桌席参数无效');
    for (const sign of [1, -1]) {
      const n = sign === 1 ? seatsA : seatsB;
      for (let i = 0; i < n; i++) {
        add(
          (sign === 1 ? 'A-' : 'B-') + (i + 1),
          sign * (-width / 2 + (width * (i + 0.5)) / n),
          -sign * (depth / 2 + 0.3),
        );
      }
    }
  }
  return {
    kind,
    width,
    depth,
    height: kind === 'THEATER' ? 0.9 : kind === 'VIP_SOFA' ? 0.8 : 0.75,
    slots,
  };
}

function pieces(e: MeetingObject): Rect[] | undefined {
  if (e.kind === 'VIP_SOFA')
    return [{ x: 0, z: 0, width: e.width, depth: e.depth }];
  if (e.kind === 'U_SHAPE')
    return [
      { x: -1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 0, z: 0.475, width: 2.65, depth: 0.25 },
    ];
  if (e.kind === 'CLASSROOM')
    return e.depth < 1
      ? [{ x: 0, z: 0, width: e.width, depth: Math.min(0.55, e.depth * 0.7) }]
      : [-0.45, 0.45].map((z) => ({ x: 0, z, width: e.width, depth: 0.3 }));
}

const position = (x: number, z: number) => ({ x, y: 0, z });

/**
 * 将会务米制 v2 场景与四态映射转为通用 VenueDocument 及 SeatStateStore 状态表。
 * - room / features 作为 VenueDocument 一等公民写入；
 * - seat.styleId 保持静态基础分类（'seat'），动态四态由返回的 seatStates 交由 viewer.setSeatStates 增量渲染。
 */
export function meetingDocumentWithStates(
  scene: MeetingScene,
  status: ReadonlyMap<string, MeetingStatus> = new Map(),
): { document: VenueDocument; seatStates: Map<string, SeatVisualState> } {
  if (
    scene.schemaVersion !== 2 ||
    scene.coordinateSystem !== 'Y_UP_METERS' ||
    scene.origin !== 'NORTHWEST_FLOOR'
  )
    throw new RangeError('仅支持西北地面原点的米制 v2 场景');
  const room = scene.room;
  const floorId = room.roomId;
  if (
    !scene.sceneId.trim() ||
    ![room.width, room.depth, room.height].every(
      (n) => Number.isFinite(n) && n > 0,
    )
  )
    throw new RangeError('房间参数无效');

  const doc: VenueDocument = {
    id: scene.sceneId,
    name: room.name,
    schemaVersion: 2,
    coordinates: {
      unit: 'm',
      up: 'Y',
      plane: 'XZ',
      rotation: 'clockwise-degrees',
    },
    presentation: {
      metersPerUnit: 0.025,
      palette: Object.entries({
        seat: meetingColors.available,
        ...meetingColors,
        room: '#99aabb',
        zone: '#7096ce',
        feature: '#b58750',
      }).map(([id, color]) => ({ id, color })),
    },
    room: {
      width: room.width,
      depth: room.depth,
      height: room.height,
      origin: 'northwest-floor',
    },
    features: scene.features.map((f) => ({
      id: f.featureId,
      floorId,
      role: featureRoles[f.kind] ?? 'boundary',
      name: f.name,
      position: position(f.x, f.z),
      rotation: 0,
      width: f.width,
      depth: f.depth,
      /* 无损透传 REQ-020 可选多边形轮廓、样式、标签显隐与锁定状态，缺省时不写入额外键。 */
      ...(f.outline ? { outline: f.outline.map((p) => ({ x: p.x, y: p.y, z: p.z })) } : {}),
      ...(f.style ? { style: { ...f.style } } : {}),
      ...(typeof f.showLabel === 'boolean' ? { showLabel: f.showLabel } : {}),
      ...(typeof f.locked === 'boolean' ? { locked: f.locked } : {}),
    })),
    floors: [{ id: floorId, name: room.name, elevation: 0 }],
    entities: [],
    seats: [],
  };

  const anchors = new Set<string>();
  const ids = new Set<string>();
  const seatStates = new Map<string, SeatVisualState>();

  for (const e of scene.entities) {
    if (e.width <= 0 || e.depth <= 0 || e.height < 0)
      throw new RangeError('物体尺寸无效');
    const device = equipment.includes(e.kind as Equipment);
    if (
      device ? e.anchors.length : !furniture.includes(e.kind as FurnitureKind)
    )
      throw new RangeError('未知物体或设备携带席位');
    const angle = yawRadToClockwiseDeg(e.rotationY);
    const kind: VenueEntity['kind'] = device
      ? (equipmentKindMap[e.kind] ?? 'stage')
      : e.kind === 'THEATER'
        ? 'rows'
        : 'table';
    const isCustomEquip = kind.startsWith('x-');
    const entity: VenueEntity = {
      id: e.entityId,
      floorId,
      name: e.name,
      kind,
      position: position(e.x, e.z),
      width: e.width,
      depth: e.depth,
      height: e.height,
      rotation: angle,
      appearance: {
        color: '#314d69',
        tableShape: e.kind === 'ROUND_TABLE' ? 'circle' : 'rect',
        parts: pieces(e),
        objectType: e.kind,
      },
      ...(isCustomEquip
        ? {
            extension: {
              type: 'meeting-equipment',
              version: 1,
              fields: {
                objectType: e.kind,
                dimensions: {
                  width: e.width,
                  depth: e.depth,
                  height: e.height,
                },
              },
            },
          }
        : {}),
    };
    doc.entities.push(entity);
    const cos = Math.cos(e.rotationY);
    const sin = Math.sin(e.rotationY);
    for (const a of e.anchors) {
      if (!a.anchorId.trim() || anchors.has(a.anchorId))
        throw new RangeError('锚点 ID 无效或重复');
      anchors.add(a.anchorId);
      ids.add(a.seatId);
      const state = status.get(a.seatId) ?? (a.locked ? 'locked' : 'available');
      if (!Object.hasOwn(meetingColors, state))
        throw new RangeError('席位状态无效');
      doc.seats.push({
        id: a.seatId,
        /** 以稳定锚点关联参数化重建结果，重排或改号后仍保留业务席位 ID。 */
        anchorId: a.anchorId,
        entityId: e.entityId,
        floorId,
        position: position(
          e.x + cos * a.x + sin * a.z,
          e.z - sin * a.x + cos * a.z,
        ),
        rotation: angle,
        rowLabel: '',
        seatLabel: a.code,
        styleId: 'seat',
        accessible: false,
        companion: false,
        aisleBefore: false,
      });
      seatStates.set(a.seatId, { colorKey: state });
    }
  }

  for (const id of status.keys()) {
    if (!ids.has(id)) throw new RangeError('席位状态引用不存在');
  }

  const issue = validateVenueDocument(doc);
  if (issue) throw new RangeError(issue);
  return { document: doc, seatStates };
}

export function meetingDocument(
  scene: MeetingScene,
  status: ReadonlyMap<string, MeetingStatus> = new Map(),
): VenueDocument {
  return meetingDocumentWithStates(scene, status).document;
}
