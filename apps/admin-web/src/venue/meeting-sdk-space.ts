import {
  checkClearance,
  checkEntitySightlines,
  isVenueError,
  toSpatialVolumes,
  type ClearanceIssue,
  type OcclusionIssue,
  type Sightline,
  type VenueDocument,
} from '@itagan/venue-engine/scene';

/** 过滤非物理背景边界，仅保留参与空间碰撞与视线遮挡检查的实体。 */
function physicalEntities(document: VenueDocument) {
  return document.entities.filter(
    (entity) =>
      entity.kind !== 'boundary' &&
      entity.spatial?.occupiesSpace !== false,
  );
}

/**
 * 基于 @itagan/venue-engine/scene 检查会场实体间的水平净距。
 * 默认最小净距 0.6m（对齐通道最小净距参考阈值）。
 */
export function checkMeetingClearance(
  document: VenueDocument,
  minGap = 0.6,
): ClearanceIssue[] {
  const volumes = toSpatialVolumes(physicalEntities(document));
  return checkClearance(volumes, minGap);
}

/**
 * 基于 @itagan/venue-engine/scene 检查显式视线是否被柱体、设备或舞台等实体遮挡。
 */
export function checkMeetingSightlines(
  document: VenueDocument,
  sightlines: readonly Sightline[],
): OcclusionIssue[] {
  return checkEntitySightlines(physicalEntities(document), sightlines);
}

export type SdkErrorHint = {
  code: string;
  message: string;
  layerId?: string;
};

/**
 * 将 SDK 抛出的 VenueError 转为可读提示与恢复分类；非 SDK 错误返回 null。
 */
export function describeSdkError(error: unknown): SdkErrorHint | null {
  if (!isVenueError(error)) return null;
  const layerId =
    typeof error.context?.layerId === 'string'
      ? error.context.layerId
      : undefined;

  if (
    error.code === 'ENTITY_LOCKED' ||
    error.code === 'PART_LOCKED' ||
    error.code === 'SEAT_LOCKED'
  ) {
    return {
      code: error.code,
      layerId,
      message: layerId
        ? `目标所在图层（${layerId}）已锁定，请先解锁后再编辑`
        : '目标已锁定，请先解锁后再编辑',
    };
  }

  if (error.code === 'REVISION_MISMATCH') {
    return {
      code: error.code,
      message: '草稿修订已过期，请重新同步后再提交',
    };
  }

  return {
    code: error.code,
    layerId,
    message: error.message,
  };
}
