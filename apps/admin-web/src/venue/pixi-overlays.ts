import { yawRadToClockwiseDeg } from '@itagan/venue-engine/geometry';
import type {
  MarkerOptions,
  ObjectPreviewShape,
  VenueMarker,
} from '@itagan/venue-engine/objects';
import type { BatchPreview } from './venue-batch';
import type { MeetingProposal } from './venue-meeting';
import type { LayoutGhost, TemplateFeature } from './venue-templates';
import type {
  ObjectPose,
  PlacementInput,
  RoomInput,
  TablePreview,
  VenueEntity,
} from './venue-draft-api';
import type { FeaturePreview } from './venue-features';
import type { SpatialIssue } from './venue-spatial-review';

export type EditorPreviewInput = {
  floorId: string;
  entities: readonly VenueEntity[];
  selectedEntity?: VenueEntity;
  roomCandidate?: Pick<RoomInput, 'width' | 'depth'> | null;
  placement?: PlacementInput;
  transform?: ObjectPose;
  unpreviewedPose?: ObjectPose;
  table?: TablePreview;
  removingId?: string;
  batch?: BatchPreview;
  meeting?: MeetingProposal;
  templateObjects?: readonly LayoutGhost[];
  templateFeatures?: readonly TemplateFeature[];
  featurePreview?: FeaturePreview;
  selectedSeat?: {
    entity: Pick<VenueEntity, 'x' | 'z' | 'rotationY'>;
    seat: { x: number; z: number };
    radius: number;
  };
};

/**
 * 编辑态冲突标记在 `mountObjectEditor` 中的统一样式配置。
 * 使用 `labelMode: 'external'` 由宿主 Vue 层渲染可无障碍读取的 DOM 浮标。
 */
export const EDITOR_MARKER_OPTIONS: MarkerOptions = {
  labelMode: 'external',
  font: '600 11px system-ui, -apple-system, sans-serif',
  avoidOverlap: true,
  gap: 6,
  limit: 24,
  styles: {
    fail: { background: '#b33a37', color: '#ffffff' },
    unknown: { background: '#916513', color: '#ffffff' },
    located: { background: '#156bea', color: '#ffffff' },
    stale: { background: '#657087', color: '#ffffff' },
  },
};

function rectGhost(
  floorId: string,
  x: number,
  z: number,
  width: number,
  depth: number,
  rotationY: number,
  style: Pick<
    ObjectPreviewShape,
    'fill' | 'fillAlpha' | 'stroke' | 'strokeWidth' | 'strokeAlpha' | 'dash'
  >,
): ObjectPreviewShape {
  return {
    kind: 'rect',
    floorId,
    x,
    z,
    width: Math.max(0, width),
    depth: Math.max(0, depth),
    rotation: yawRadToClockwiseDeg(rotationY),
    ...style,
  };
}

function shapeForKind(
  floorId: string,
  kind: string,
  x: number,
  z: number,
  width: number,
  depth: number,
  rotationY: number,
  style: Pick<
    ObjectPreviewShape,
    'fill' | 'fillAlpha' | 'stroke' | 'strokeWidth' | 'strokeAlpha' | 'dash'
  >,
): ObjectPreviewShape {
  if (kind === 'ROUND_TABLE' && Math.abs(width - depth) < 0.05) {
    return {
      kind: 'circle',
      floorId,
      x,
      z,
      radius: Math.max(0, Math.max(width, depth) / 2),
      ...style,
    };
  }
  return rectGhost(floorId, x, z, width, depth, rotationY, style);
}

const PREVIEW_STYLES = {
  room: {
    fill: '#dbeafe',
    fillAlpha: 0.1,
    stroke: '#156bea',
    strokeWidth: 2,
    strokeAlpha: 0.85,
    dash: [8, 5] as const,
  },
  placement: {
    fill: '#156bea',
    fillAlpha: 0.18,
    stroke: '#156bea',
    strokeWidth: 1.8,
    strokeAlpha: 0.95,
    dash: [6, 4] as const,
  },
  transform: {
    fill: '#0284c7',
    fillAlpha: 0.18,
    stroke: '#0369a1',
    strokeWidth: 1.8,
    strokeAlpha: 0.95,
    dash: [6, 4] as const,
  },
  unpreviewed: {
    fill: null,
    stroke: '#d97706',
    strokeWidth: 1.5,
    strokeAlpha: 0.85,
    dash: [4, 3] as const,
  },
  removing: {
    fill: '#dc2626',
    fillAlpha: 0.14,
    stroke: '#b91c1c',
    strokeWidth: 2,
    strokeAlpha: 0.9,
    dash: [5, 3] as const,
  },
  batchMove: {
    fill: '#2563eb',
    fillAlpha: 0.15,
    stroke: '#1d4ed8',
    strokeWidth: 1.5,
    strokeAlpha: 0.9,
    dash: [5, 4] as const,
  },
  batchCopy: {
    fill: '#059669',
    fillAlpha: 0.15,
    stroke: '#047857',
    strokeWidth: 1.5,
    strokeAlpha: 0.9,
    dash: [5, 4] as const,
  },
  template: {
    fill: '#7c3aed',
    fillAlpha: 0.12,
    stroke: '#6d28d9',
    strokeWidth: 1.5,
    strokeAlpha: 0.85,
    dash: [6, 4] as const,
  },
  feature: {
    fill: '#0d9488',
    fillAlpha: 0.14,
    stroke: '#0f766e',
    strokeWidth: 1.8,
    strokeAlpha: 0.9,
    dash: [6, 4] as const,
  },
  featureDelete: {
    fill: '#dc2626',
    fillAlpha: 0.14,
    stroke: '#b91c1c',
    strokeWidth: 2,
    strokeAlpha: 0.9,
    dash: [4, 3] as const,
  },
} as const;

/**
 * 将 `ProductionVenue.vue` 的各类编辑态候选/幽灵预览统一投影为
 * `mountObjectEditor.setPreviewShapes(...)` 所需的只读米制 `ObjectPreviewShape[]`。
 * 所有图形均不可拾取，不修改 snapshot 或撤销栈。
 */
export function buildEditorPreviewShapes(
  input: EditorPreviewInput,
): ObjectPreviewShape[] {
  const shapes: ObjectPreviewShape[] = [];
  const { floorId } = input;
  const byId = new Map(input.entities.map((e) => [e.entityId, e]));

  if (input.roomCandidate) {
    shapes.push(
      rectGhost(
        floorId,
        input.roomCandidate.width / 2,
        input.roomCandidate.depth / 2,
        input.roomCandidate.width,
        input.roomCandidate.depth,
        0,
        PREVIEW_STYLES.room,
      ),
    );
  }

  if (input.placement) {
    const { preset, x, z, rotationY = 0 } = input.placement;
    shapes.push(
      shapeForKind(
        floorId,
        preset.kind,
        x,
        z,
        preset.width,
        preset.depth,
        rotationY,
        PREVIEW_STYLES.placement,
      ),
    );
  }

  const selected = input.selectedEntity;
  if (selected && input.transform) {
    shapes.push(
      shapeForKind(
        floorId,
        selected.kind,
        input.transform.x,
        input.transform.z,
        selected.width,
        selected.depth,
        input.transform.rotationY,
        PREVIEW_STYLES.transform,
      ),
    );
  }

  if (selected && input.unpreviewedPose && !input.transform) {
    shapes.push(
      shapeForKind(
        floorId,
        selected.kind,
        input.unpreviewedPose.x,
        input.unpreviewedPose.z,
        selected.width,
        selected.depth,
        input.unpreviewedPose.rotationY,
        PREVIEW_STYLES.unpreviewed,
      ),
    );
  }

  if (selected && input.table) {
    shapes.push(
      shapeForKind(
        floorId,
        selected.kind,
        selected.x,
        selected.z,
        input.table.width,
        input.table.depth,
        selected.rotationY,
        PREVIEW_STYLES.transform,
      ),
    );
  }

  if (input.removingId) {
    const target = byId.get(input.removingId);
    if (target) {
      shapes.push(
        shapeForKind(
          floorId,
          target.kind,
          target.x,
          target.z,
          target.width,
          target.depth,
          target.rotationY,
          PREVIEW_STYLES.removing,
        ),
      );
    }
  }

  if (input.batch) {
    const sourceById = new Map(
      (input.batch.sourceObjects ?? []).map((e) => [e.entityId, e]),
    );
    for (const ghost of input.batch.ghosts) {
      const source = sourceById.get(ghost.sourceId) ?? byId.get(ghost.sourceId);
      if (!source) continue;
      shapes.push(
        shapeForKind(
          floorId,
          source.kind,
          ghost.x,
          ghost.z,
          source.width,
          source.depth,
          ghost.rotationY,
          ghost.copy ? PREVIEW_STYLES.batchCopy : PREVIEW_STYLES.batchMove,
        ),
      );
    }
    for (const removedId of input.batch.removedIds) {
      const target = byId.get(removedId);
      if (!target) continue;
      shapes.push(
        shapeForKind(
          floorId,
          target.kind,
          target.x,
          target.z,
          target.width,
          target.depth,
          target.rotationY,
          PREVIEW_STYLES.removing,
        ),
      );
    }
  }

  if (input.meeting) {
    for (const obj of input.meeting.objects) {
      shapes.push(
        shapeForKind(
          floorId,
          obj.kind,
          obj.x,
          obj.z,
          obj.width,
          obj.depth,
          obj.rotationY,
          PREVIEW_STYLES.template,
        ),
      );
    }
  }

  if (input.templateObjects) {
    for (const obj of input.templateObjects) {
      shapes.push(
        shapeForKind(
          floorId,
          obj.kind,
          obj.x,
          obj.z,
          obj.width,
          obj.depth,
          obj.rotationY,
          PREVIEW_STYLES.template,
        ),
      );
    }
  }

  if (input.templateFeatures) {
    for (const feat of input.templateFeatures) {
      shapes.push(
        rectGhost(
          floorId,
          feat.x,
          feat.z,
          feat.width,
          feat.depth,
          0,
          PREVIEW_STYLES.feature,
        ),
      );
    }
  }

  if (input.featurePreview) {
    const { feature, type } = input.featurePreview;
    shapes.push(
      rectGhost(
        floorId,
        feature.x,
        feature.z,
        feature.width,
        feature.depth,
        0,
        type === 'DeleteSpaceFeature'
          ? PREVIEW_STYLES.featureDelete
          : PREVIEW_STYLES.feature,
      ),
    );
  }

  if (input.selectedSeat) {
    const { entity, seat, radius } = input.selectedSeat;
    const cos = Math.cos(entity.rotationY);
    const sin = Math.sin(entity.rotationY);
    const worldX = entity.x + seat.x * cos + seat.z * sin;
    const worldZ = entity.z - seat.x * sin + seat.z * cos;
    shapes.push({
      kind: 'circle',
      floorId,
      x: worldX,
      z: worldZ,
      radius,
      fill: null,
      stroke: '#c35607',
      strokeWidth: 3,
      strokeAlpha: 0.95,
    });
  }

  return shapes;
}

/**
 * 在 2D 放置/指针复制模式下，将鼠标实时落点转换为只读幽灵轮廓，
 * 交给 `mountObjectEditor.setPreviewShapes` 原生预览层渲染。
 */
export function buildPlacementHoverPreview(
  floorId: string,
  placement: Pick<PlacementInput, 'preset' | 'rotationY'>,
  point: { x: number; z: number },
): ObjectPreviewShape {
  return shapeForKind(
    floorId,
    placement.preset.kind,
    point.x,
    point.z,
    placement.preset.width,
    placement.preset.depth,
    placement.rotationY ?? 0,
    PREVIEW_STYLES.placement,
  );
}

/**
 * 将编辑态空间体检问题 `SpatialIssue[]` 映射为 SDK 原生独立 ID 空间的 `VenueMarker[]`。
 * - 有明确坐标 `(x, z)` 的问题锚定至 `kind: 'point'`（米制世界坐标）；
 * - 若坐标缺失但关联了对象 ID，则尝试锚定至 `kind: 'entity'`，由 SDK 在文档更新时自动清理失效锚点。
 */
export function buildEditorSpatialMarkers(
  issues: readonly SpatialIssue[],
  floorId: string,
  options: { stale?: boolean; locatedIssueId?: string } = {},
): VenueMarker[] {
  const { stale = false, locatedIssueId } = options;
  const markers: VenueMarker[] = [];
  for (const issue of issues) {
    const located = issue.issueId === locatedIssueId;
    const style = stale
      ? 'stale'
      : located
        ? 'located'
        : issue.status === 'UNKNOWN'
          ? 'unknown'
          : 'fail';
    const label = `${issue.checkId}${stale ? ' · 上次位置' : ''}`;
    const priority = located ? 100 : issue.status === 'FAIL' ? 60 : 40;

    if (
      issue.x !== null &&
      issue.z !== null &&
      Number.isFinite(issue.x) &&
      Number.isFinite(issue.z)
    ) {
      markers.push({
        id: `issue:${issue.issueId}`,
        anchor: { kind: 'point', floorId, x: issue.x, z: issue.z },
        label,
        style,
        priority,
        interactive: false,
      });
    } else if (issue.objectIds.length > 0) {
      markers.push({
        id: `issue:${issue.issueId}`,
        anchor: { kind: 'entity', id: issue.objectIds[0] },
        label,
        style,
        priority,
        interactive: false,
      });
    }
  }
  return markers;
}
