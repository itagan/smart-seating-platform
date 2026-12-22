import { findRoute, type RouteOptions } from '@itagan/venue-engine/routing';
import type { VenueDocument } from '@itagan/venue-engine';
import type { EntranceGuide } from './seating-projection';

export type ResolvedGuideRoute = {
  points: { x: number; z: number }[];
  routed: boolean;
  distance: number;
};

/**
 * 过滤掉用于 2D 边界模拟的 `boundary` 伪实体及显式不占位实体，
 * 避免 `@itagan/venue-engine/routing` 将房间/分区外框误判为实体障碍。
 */
export function toRoutableDocument(doc: VenueDocument): VenueDocument {
  return {
    ...doc,
    entities: doc.entities.filter(
      (e) => e.kind !== 'boundary' && e.spatial?.occupiesSpace !== false,
    ),
  };
}

/**
 * 基于 `@itagan/venue-engine/routing` 计算入口到目标座位的避障折线引导路径。
 * 仅在物理上无可行路径时回退为两点直线（routed: false），由调用方以虚线提示。
 */
export function resolveEntranceGuideRoute(
  doc: VenueDocument,
  guide: EntranceGuide,
  options: RouteOptions = {},
): ResolvedGuideRoute {
  const floorId = doc.floors[0]?.id;
  const fallback = (): ResolvedGuideRoute => {
    const dx = guide.toX - guide.fromX;
    const dz = guide.toZ - guide.fromZ;
    return {
      points: [
        { x: guide.fromX, z: guide.fromZ },
        { x: guide.toX, z: guide.toZ },
      ],
      routed: false,
      distance: Math.hypot(dx, dz),
    };
  };

  if (!floorId) return fallback();

  const result = findRoute(
    toRoutableDocument(doc),
    { floorId, x: guide.fromX, z: guide.fromZ },
    { floorId, x: guide.toX, z: guide.toZ },
    {
      cellSize: 0.4,
      agentRadius: 0.25,
      ...options,
    },
  );

  const segment = result?.segments.find((s) => s.points.length >= 2);
  if (!result || !segment) return fallback();

  return {
    points: segment.points,
    routed: true,
    distance: result.distance,
  };
}
