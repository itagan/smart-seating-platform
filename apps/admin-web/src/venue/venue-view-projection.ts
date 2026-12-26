import type { RenderEntity, RenderObject } from '../venue-render-geometry';
import { footprintBounds } from './venue-footprint';
import type { EntityKind, ObjectPose, PlacementInput, PresetSlot, RoomInput, TablePreview, VenueEntity } from './venue-draft-api';
import type { BatchPreview } from './venue-batch';
import type { MeetingProposal } from './venue-meeting';
import type { FeaturePreview, VenueFeature } from './venue-features';
import type { LayoutGhost, TemplateFeature } from './venue-templates';

export type ViewRoom = Pick<RoomInput, 'name' | 'width' | 'depth' | 'height'>;
export type ViewInput = {
  draftId?: string;
  preview?: boolean;
  room: ViewRoom; entities: readonly VenueEntity[]; features: readonly VenueFeature[];
  selectedId?: string; placement?: PlacementInput; transform?: ObjectPose; table?: TablePreview; removing?: string;
  batch?: BatchPreview; meeting?: MeetingProposal; templateObjects?: readonly LayoutGhost[];
  templateFeatures?: readonly TemplateFeature[]; featurePreview?: FeaturePreview;
};
export type ViewObject = RenderObject & {
  /** renderKey 仅在渲染器内寻址；只有 businessId 可由拾取回传给草稿会话。 */
  businessId?: string; sourceEntityId?: string; preview: boolean; muted: boolean; removing: boolean;
};
export type ViewFeature = Pick<VenueFeature, 'kind' | 'name' | 'x' | 'z' | 'width' | 'depth'> & {
  renderKey: string; businessId?: string; preview: boolean; muted: boolean; removing: boolean;
};
export type VenueView = {
  draftId?: string;
  room: ViewRoom; objects: readonly ViewObject[]; features: readonly ViewFeature[];
  objectCount: number; seatCount: number; featureCount: number; preview: boolean;
};
export const venueKindLabels: Readonly<Record<EntityKind, RenderEntity['kind']>> = {
  ROUND_TABLE: '圆桌', LONG_TABLE: '长桌', U_SHAPE: 'U 型', CLASSROOM: '课桌式', THEATER: '剧院式',
  STAGE: '舞台', SCREEN: '大屏', PODIUM: '讲台',
  VIP_SOFA: '贵宾沙发', AV_BOOTH: '音控台', CAMERA_SPOT: '摄像机位', RECEPTION_DESK: '签到台',
};
type Shape = { kind: EntityKind; name: string; x: number; z: number; rotationY: number; width: number; depth: number;
  height: number; templateVersionId: string; slots: readonly PresetSlot[] };

/** 纯投影。候选的 view: 前缀只供网格寻址，不生成或替换任何业务身份。 */
function object(key: string, shape: Shape, source?: VenueEntity, preview = false): ViewObject {
  const seats = shape.slots.map(slot => {
    const retained = source?.anchors.find(anchor => anchor.slot === slot.slot);
    return { ...slot, seatId: retained?.seatId ?? `view:${key}:${slot.slot}`,
      anchorId: retained?.anchorId ?? `view:${key}:${slot.slot}:anchor`, locked: retained?.locked ?? false };
  });
  const bounds = footprintBounds(shape, seats, shape.x, shape.z, shape.rotationY);
  return { entityId: key, ...bounds, topY: Math.max(shape.height, seats.length ? .9 : 0),
    entity: { kind: venueKindLabels[shape.kind], name: shape.name, x: shape.x, z: shape.z, rotationY: shape.rotationY,
      width: shape.width, depth: shape.depth, height: shape.height, templateVersionId: shape.templateVersionId,
      locked: source?.locked ?? false, seats },
    businessId: preview ? undefined : source?.entityId, sourceEntityId: source?.entityId,
    preview, muted: false, removing: false };
}
const shapeOf = (entity: VenueEntity): Shape => ({ ...entity, slots: entity.anchors });

/** 正式确认态和所有已支持候选共用一份输入；显示偏好在后续渲染过滤，不改这里的计数。 */
export function projectVenueView(input: ViewInput): VenueView {
  const sources = new Map(input.entities.map(entity => [entity.entityId, entity]));
  const selected = sources.get(input.selectedId ?? '');
  const transformSource = input.transform && selected;
  /*
   * 数值变换与 2D 一样只绘制候选轮廓，避免原位和候选的席号叠在一起。
   * 原实体仍保留在输入中供撤销候选及命令校验；候选只继承槽位身份，不能被拾取写入。
   */
  const objects = input.entities.filter(entity => entity !== transformSource)
    .map(entity => object(entity.entityId, shapeOf(entity), entity));
  const add = (key: string, shape: Shape, source?: VenueEntity) => objects.push(object(`view:${key}`, shape, source, true));
  const replace = (entityId: string) => { const original = objects.find(item => item.businessId === entityId); if (original) original.muted = true; };
  if (input.placement) {
    const p = input.placement;
    add('placement', { ...p.preset, x: p.x, z: p.z, rotationY: p.rotationY ?? 0 });
  }
  if (transformSource && input.transform) add('transform', { ...shapeOf(transformSource), ...input.transform }, transformSource);
  if (selected && input.table) {
    replace(selected.entityId); add('table', { ...shapeOf(selected), width: input.table.width, depth: input.table.depth, slots: input.table.slots }, selected);
  }
  if (input.removing) { const original = objects.find(item => item.businessId === input.removing); if (original) original.removing = true; }
  input.batch?.ghosts.forEach((ghost, index) => {
    /*
     * 与2D相同，复制候选优先使用服务端冻结来源；当前确认态保持独立。
     * 未提供快照的旧批量命令继续从当前文档取来源。
     */
    const source = input.batch?.sourceObjects?.find(entity => entity.entityId === ghost.sourceId) ?? sources.get(ghost.sourceId); if (!source) return;
    if (!ghost.copy) replace(source.entityId);
    add(`batch:${index}:${ghost.sourceId}`, { ...shapeOf(source), x: ghost.x, z: ghost.z, rotationY: ghost.rotationY }, source);
  });
  for (const id of input.batch?.removedIds ?? []) { const original = objects.find(item => item.businessId === id); if (original) original.removing = true; }
  input.meeting?.objects.forEach(item => add(`meeting:${item.key}`, item));
  input.templateObjects?.forEach(item => add(`template:${item.key}`, item));
  const features: ViewFeature[] = input.features.map(item => ({ ...item, renderKey: item.featureId, businessId: item.featureId,
    preview: false, muted: input.featurePreview?.featureId === item.featureId, removing: false }));
  if (input.featurePreview) {
    const preview = input.featurePreview;
    const original = features.find(item => item.businessId === preview.featureId);
    // 删除/更新失效引用不得被解释成新增；确认仍由服务端校验修订与引用。
    if (preview.type === 'DeleteSpaceFeature') {
      if (original) { original.removing = true; original.muted = false; }
    } else if (preview.type === 'CreateSpaceFeature' || original) {
      features.push({ ...preview.feature, renderKey: 'view:feature', preview: true, muted: false, removing: false });
    }
  }
  input.templateFeatures?.forEach(item => features.push({ ...item, renderKey: `view:template:${item.key}`, preview: true, muted: false, removing: false }));
  const finalObjects = objects.filter(item => !item.muted && !item.removing);
  return { draftId: input.draftId, room: input.room, objects, features, objectCount: finalObjects.length,
    seatCount: finalObjects.reduce((sum, item) => sum + (item.entity?.seats.length ?? 0), 0),
    featureCount: features.filter(item => !item.muted && !item.removing).length,
    preview: !!input.preview || objects.some(item => item.preview || item.removing) || features.some(item => item.preview || item.removing) };
}

/**
 * 相机只读取当前可见投影。确认物品被变换候选替换时使用候选范围；
 * 仍有确认原件时，不把从它复制的候选纳入所选范围。
 */
export function visibleSelectionObjects(view: VenueView, ids: readonly string[]): ViewObject[] {
  const selected = new Set(ids);
  const visible = view.objects.filter(item => !item.muted && !item.removing);
  const originals = new Set(visible.flatMap(item => item.businessId ? [item.businessId] : []));
  return visible.filter(item => item.businessId ? selected.has(item.businessId)
    : !!item.sourceEntityId && selected.has(item.sourceEntityId) && !originals.has(item.sourceEntityId));
}
