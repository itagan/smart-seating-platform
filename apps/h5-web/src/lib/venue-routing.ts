import {
  extractRoutingLayout,
  findRoute,
  type FloorRoutingLayout,
  type RouteOptions,
  type RoutingLayoutOptions,
} from '@itagan/venue-engine/routing';
import type { VenueDocument } from '@itagan/venue-engine';
import { pointDistance } from '@itagan/venue-engine/geometry';
import type { EntranceGuide } from './seating-projection';

export type ResolvedGuideRoute = {
  points: { x: number; z: number }[];
  routed: boolean;
  distance: number;
};

/**
 * 基于 `@itagan/venue-engine/routing` 的 `extractRoutingLayout` 提取指定楼层的
 * 障碍物、主通道与跨层连接件（自动忽略 `spatial.occupiesSpace === false` 与非物理边界）。
 */
export function getFloorRoutingLayout(
  doc: VenueDocument,
  floorId: string,
  options: RoutingLayoutOptions = {},
): FloorRoutingLayout {
  return extractRoutingLayout(doc, floorId, {
    excludeNonPickable: true,
    ...options,
  });
}

/**
 * 基于 `@itagan/venue-engine/routing` 计算入口到目标座位的避障折线引导路径。
 * `findRoute` 已原生忽略 `doc.room` / `doc.features` 非障碍要素及 `occupiesSpace: false` 实体；
 * 仅在物理上无可行路径时回退为两点直线（routed: false），由调用方以虚线提示。
 */
export function resolveEntranceGuideRoute(
  doc: VenueDocument,
  guide: EntranceGuide,
  options: RouteOptions = {},
  floorId = doc.floors[0]?.id,
): ResolvedGuideRoute {
  const fallback = (): ResolvedGuideRoute => {
    return {
      points: [
        { x: guide.fromX, z: guide.fromZ },
        { x: guide.toX, z: guide.toZ },
      ],
      routed: false,
      distance: pointDistance(
        { x: guide.fromX, z: guide.fromZ },
        { x: guide.toX, z: guide.toZ },
      ),
    };
  };

  if (!floorId || !doc.floors.some(f => f.id === floorId)) return fallback();

  const result = findRoute(
    doc,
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
