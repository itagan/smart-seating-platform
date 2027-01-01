/**
 * 空间要素跨端投影与归属判断工具（零运行时依赖，与 meeting-equipment.ts 约定一致）。
 * 避免管理端与 H5 各自依赖不同的 node_modules 解析路径或重复维护枚举映射。
 */

export type SpatialFeatureRole = 'boundary' | 'zone' | 'obstacle' | 'corridor' | 'entrance' | 'exit';

export interface SpatialFeaturePoint3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SpatialFeatureStyle {
  readonly fill?: string;
  readonly fillAlpha?: number;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly dashed?: boolean;
  readonly dashPx?: number;
  readonly gapPx?: number;
}

export interface ProjectedSpatialFeature {
  readonly id: string;
  readonly floorId: string;
  readonly role: SpatialFeatureRole;
  readonly name: string;
  readonly position: { x: number; y: number; z: number };
  readonly rotation: number;
  readonly width: number;
  readonly depth: number;
  readonly outline?: { x: number; y: number; z: number }[];
  readonly style?: SpatialFeatureStyle;
  readonly showLabel?: boolean;
  readonly locked?: boolean;
}

export interface SpatialFeatureSource {
  readonly featureId?: string;
  readonly businessId?: string;
  readonly renderKey?: string;
  readonly kind: string;
  readonly name: string;
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
  readonly outline?: readonly SpatialFeaturePoint3D[];
  readonly style?: SpatialFeatureStyle;
  readonly showLabel?: boolean;
  readonly locked?: boolean;
}

export type PointInPolygonFn = (
  polygon: { x: number; y: number }[],
  point: { x: number; y: number },
) => boolean;

/**
 * 空间要素类型到 Venue Engine SDK `VenueSpatialFeature.role` 的唯一权威映射。
 * 供管理端（meeting-sdk-document / meeting-sdk-bridge）与 H5 端（venue-sdk-viewer）复用。
 */
export const FEATURE_ROLE_MAP: Readonly<Record<string, SpatialFeatureRole>> = {
  ZONE: 'zone',
  ENTRANCE: 'entrance',
  EMERGENCY_EXIT: 'exit',
  CHANNEL: 'corridor',
  COLUMN: 'obstacle',
  NO_PLACEMENT: 'obstacle',
};

/**
 * 将宿主空间要素无损投影为 SDK `VenueSpatialFeature` 结构。
 * 仅在源对象存在对应可选字段（outline / style / showLabel / locked）时写入，
 * 确保历史矩形数据不会产生多余键或改变既有序列化结构。
 */
export function toSdkSpatialFeature(
  feature: SpatialFeatureSource,
  floorId: string,
): ProjectedSpatialFeature {
  const id = feature.featureId ?? feature.businessId ?? feature.renderKey ?? '';
  return {
    id,
    floorId,
    role: FEATURE_ROLE_MAP[feature.kind] ?? 'boundary',
    name: feature.name,
    position: { x: feature.x, y: 0, z: feature.z },
    rotation: 0,
    width: feature.width,
    depth: feature.depth,
    ...(feature.outline && feature.outline.length >= 3
      ? { outline: feature.outline.map((p) => ({ x: p.x, y: p.y, z: p.z })) }
      : {}),
    ...(feature.style ? { style: { ...feature.style } } : {}),
    ...(typeof feature.showLabel === 'boolean' ? { showLabel: feature.showLabel } : {}),
    ...(typeof feature.locked === 'boolean' ? { locked: feature.locked } : {}),
  };
}

/**
 * 判断世界米制点 (x, z) 是否位于空间要素轮廓内。
 * 若要素携带 REQ-020 多边形 `outline`（≥ 3 点），委托调用方注入的 SDK
 * `@itagan/venue-engine/geometry` `inside()` 执行精确射线法判断（排除凹口外侧点）；
 * 否则回退矩形包围盒判断。
 */
export function pointInVenueFeature(
  x: number,
  z: number,
  feature: Pick<SpatialFeatureSource, 'x' | 'z' | 'width' | 'depth' | 'outline'>,
  insidePolygon: PointInPolygonFn,
  epsilon = 1e-6,
): boolean {
  if (feature.outline && feature.outline.length >= 3) {
    const polygon = feature.outline.map((p) => ({ x: p.x, y: p.z }));
    return insidePolygon(polygon, { x, y: z });
  }
  const halfW = feature.width / 2;
  const halfD = feature.depth / 2;
  return (
    x >= feature.x - halfW - epsilon &&
    x <= feature.x + halfW + epsilon &&
    z >= feature.z - halfD - epsilon &&
    z <= feature.z + halfD + epsilon
  );
}
