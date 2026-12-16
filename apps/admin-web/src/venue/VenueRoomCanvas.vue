<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import VenueObjectGlyph from "./VenueObjectGlyph.vue";
import VenueMinimap from "./VenueMinimap.vue";
import { useVenuePointer, type GestureBase } from "./useVenuePointer";
import { useVenueObjectContextMenu } from "./useVenueObjectContextMenu";
import { fitsVenueRoom, footprintBounds, rotationHandleGeometry, SEAT_GLYPH_RADIUS } from "./venue-footprint";
import { computeDragSnapAndGuides, computePointSnapAndGuides } from "./venue-guides";
import { evaluateClearanceWarnings, evaluateNearestTableClearance } from "./venue-clearance";
import { buildEntitySpatialGrid } from "./venue-spatial-index";
import type { BatchPreview } from "./venue-batch";
import type { MeetingProposal } from "./venue-meeting";
import type { LayoutGhost, TemplateFeature } from "./venue-templates";
import type { ObjectPose, PlacementInput, RoomInput, TablePreview, VenueEntity } from "./venue-draft-api";
import type { FeatureKind, FeaturePreview, SpaceFeaturePreset, VenueFeature } from "./venue-features";
import VenueFeatureGlyph from "./VenueFeatureGlyph.vue";
import VenueSpatialMarkers from "./VenueSpatialMarkers.vue";
import { useCanvasMeasure } from "./useCanvasMeasure";
import { measureLabel } from "../venue-measure";
import { rulerTicks } from "../venue-ruler";
import { ElButton } from "../ep";
import { IconMagnet, IconRulerMeasure } from '@tabler/icons-vue';
import type { SpatialIssue } from "./venue-spatial-review";
import { useVenueKeyboardNudge } from './useVenueKeyboardNudge';
import { useVenueViewport } from './useVenueViewport';
import { useVenuePlacementPointer } from './useVenuePlacementPointer';
import { fitViewport, visibleSvgViewport } from '../venue-viewport';
import VenueViewportToolbar from './VenueViewportToolbar.vue';
import VenueCanvasLabels from './VenueCanvasLabels.vue';
import VenueCursorHud from './VenueCursorHud.vue';
import VenueRotationHandle from './VenueRotationHandle.vue';
import { DEFAULT_CANVAS_DISPLAY, gridStep, viewportCull, type CanvasDisplay } from '../venue-display';
import { isLargeVenueCanvas, maxZoomForRoom } from './venue-scale';

type DisplayRoom = Pick<RoomInput, "name" | "width" | "depth" | "height">;
const props = defineProps<{
  inactive?: boolean;
  /**
   * 宿主工具区只改变观察控件的DOM位置，组件仍拥有同一视口和测量状态。
   */
  toolbarTarget?: string;
  display?: CanvasDisplay;
  confirmed?: DisplayRoom | null; candidate?: DisplayRoom | null;
  entities?: readonly VenueEntity[]; placement?: PlacementInput; locating?: boolean;
  /**
   * 未确认放置来源供本画布投影，坐标可为空；不直接当作可保存候选。
   */
  placementSource?: PlacementInput;
  selectedId?: string; revision?: number; selectable?: boolean; editable?: boolean; transform?: ObjectPose; table?: TablePreview;
  /**
   * 经宿主校验但未显式预览的输入，仅在二维添加对照轮廓。
   */
  unpreviewedPose?: ObjectPose;
  removing?: string;
  selectedIds?: readonly string[]; batch?: BatchPreview; meeting?: MeetingProposal;
  templateObjects?: readonly LayoutGhost[];
  templateFeatures?: readonly TemplateFeature[];
  draftId?: string;
  features?: readonly VenueFeature[]; featurePreview?: FeaturePreview; selectedFeatureId?: string;
  featureSelectable?: boolean; lockedFeatureIds?: readonly string[]; visibleFeatureKinds?: readonly FeatureKind[];
  featurePlacement?: SpaceFeaturePreset;
  featureDrawActive?: boolean;
  reviewable?: boolean; hideReviewTools?: boolean; hideHelp?: boolean; issues?: readonly SpatialIssue[]; reportStale?: boolean; locatedIssueId?: string;
  /** 排座模式由外层叠加四态席位圆点时，隐藏家具自带默认椅位圆点，避免双层重影。 */
  hideSeats?: boolean;
  /** 规则和排座工作台可按全部带席物品取景，普通布场保持原工具栏。 */
  showSeatFocus?: boolean;
  /** 排座观察模式只读文字。会场编辑器不提供此表，仍按原有编号策略显示。 */
  seatCaptions?: ReadonlyMap<string,string>;
  /** 外部业务选中范围（如排座选中单个席位），供视口「定位所选」复用。 */
  customSelectedBounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
}>();
const emit = defineEmits<{
  display: [value: CanvasDisplay];
  rotate: [degrees: number];
  place: [base: GestureBase, x: number, z: number]; select: [id?: string, toggle?: boolean]; commit: [id: string, revision: number, pose: ObjectPose];
  selectMany: [ids: readonly string[]]; commitBatch: [base: GestureBase, ids: readonly string[], dx: number, dz: number];
  reject: [message: string];
  selectFeature: [id: string];
  placeFeature: [x: number, z: number];
  drawFeatureRect: [rect: { x: number; z: number; width: number; depth: number }];
  commitFeatureMove: [featureId: string, x: number, z: number];
}>();
const svg = ref<SVGSVGElement>();
const stage = ref<HTMLElement>();
/*
 * 仅记住指针屏幕位置。粘贴时重新读矩阵，避免观察视口缩放后使用旧世界坐标。
 * 离开画布或切换视图后不提供锚点，调用方采用半米默认偏移。
 */
let clipboardPointer: { x: number; y: number } | undefined;
const rulerCursorX = ref<SVGLineElement>();
const rulerCursorZ = ref<SVGLineElement>();
let rulerCursorFrame = 0;
function clearRulerCursor() {
  if (rulerCursorFrame) {
    cancelAnimationFrame(rulerCursorFrame);
    rulerCursorFrame = 0;
  }
  rulerCursorX.value?.setAttribute('visibility', 'hidden');
  rulerCursorZ.value?.setAttribute('visibility', 'hidden');
}
function updateRulerCursor() {
  rulerCursorFrame = 0;
  const show = (props.display ? props.display.scale : rulers.value) && !props.inactive && shown.value && clipboardPointer;
  if (!show || !shown.value || !clipboardPointer) {
    clearRulerCursor();
    return;
  }
  const matrix = svg.value?.getScreenCTM();
  if (!matrix) return;
  const point = new DOMPoint(clipboardPointer.x, clipboardPointer.y).matrixTransform(matrix.inverse());
  if (![point.x, point.y].every(Number.isFinite) || point.x < 0 || point.y < 0 ||
      point.x > shown.value.width || point.y > shown.value.depth) {
    clearRulerCursor();
    return;
  }
  const tickLen = featureLabelSize.value * 0.75;
  if (rulerCursorX.value) {
    rulerCursorX.value.setAttribute('x1', String(point.x));
    rulerCursorX.value.setAttribute('y1', String(shown.value.depth));
    rulerCursorX.value.setAttribute('x2', String(point.x));
    rulerCursorX.value.setAttribute('y2', String(shown.value.depth + tickLen));
    rulerCursorX.value.setAttribute('visibility', 'visible');
  }
  if (rulerCursorZ.value) {
    rulerCursorZ.value.setAttribute('x1', String(shown.value.width));
    rulerCursorZ.value.setAttribute('y1', String(point.y));
    rulerCursorZ.value.setAttribute('x2', String(shown.value.width + tickLen));
    rulerCursorZ.value.setAttribute('y2', String(point.y));
    rulerCursorZ.value.setAttribute('visibility', 'visible');
  }
}
watch(() => props.inactive, () => {
  clipboardPointer = undefined;
  clearRulerCursor();
});
function rememberClipboardPointer(event: PointerEvent) {
  clipboardPointer = { x: event.clientX, y: event.clientY };
  if ((props.display ? props.display.scale : rulers.value) && !rulerCursorFrame) {
    rulerCursorFrame = requestAnimationFrame(updateRulerCursor);
  }
}
function clipboardAnchor() {
  if (props.inactive || !clipboardPointer) return undefined;
  const matrix = svg.value?.getScreenCTM();
  if (!matrix || !shown.value) return undefined;
  const point = new DOMPoint(clipboardPointer.x, clipboardPointer.y).matrixTransform(matrix.inverse());
  if (![point.x, point.y].every(Number.isFinite) || point.x < 0 || point.y < 0 ||
      point.x > shown.value.width || point.y > shown.value.depth) return undefined;
  return { x: point.x, z: point.y };
}
const rulers = ref(false);
/** 2D 搭建辅助磁吸偏好（仅影响当前画布观察与交互落点建议；关闭时严格保留指针原值）。 */
const snapEnabled = ref(false);
/**
 * SVG资源ID只属于渲染实例，固定评审与草稿同时挂载时不互相引用网格。
 */
const gridId = `venue-grid-${useId()}`;
/**
 * 显示偏好由工作台持有；固定评审未传时使用独立默认值。
 */
const displayOptions = computed(() => props.display ?? DEFAULT_CANVAS_DISPLAY);
/**
 * 悬停只提升标签优先级，不改变选择或业务修订。
 */
const hoveredId = ref<string>();
const measure = useCanvasMeasure(() => `${props.draftId ?? ''}:${props.revision ?? ''}`,
  () => !!props.reviewable, () => props.revision);
const svgSize = ref({ width: 0, height: 0 });
let resize: ResizeObserver | undefined;
watch(svg, element => {
  resize?.disconnect();
  if (!element) return;
  resize = new ResizeObserver(entries => {
    const bounds = entries[0]?.contentRect;
    if (bounds) svgSize.value = { width: bounds.width, height: bounds.height };
  });
  resize.observe(element);
}, { flush: "post" });
onBeforeUnmount(() => resize?.disconnect());
// 候选与确认态使用同一个观察视口；尺寸/草稿改变才重新适应全场，几何修订不重置已完成的相机操作。
const shown = computed(() => props.candidate ?? props.confirmed);
const fit = computed(() => fitViewport(shown.value?.width ?? 18, shown.value?.depth ?? 12.5));
const maxZoom = computed(() => shown.value ? maxZoomForRoom(shown.value.width, shown.value.depth) : 8);
/**
 * 多选最后加入的稳定 ID 为主选。图层过滤只影响可见字形，
 * 暂时隐藏主选时保留其顺序，避免观察偏好改写选择。
 */
const primaryEntityId = computed(() => props.selectedIds?.at(-1) ?? props.selectedId);
const selectedBounds = computed(() => {
  if (props.customSelectedBounds) return props.customSelectedBounds;
  const ids = props.selectedIds?.length ? props.selectedIds : props.selectedId ? [props.selectedId] : [];
  const bounds = (props.entities ?? []).filter(entity => ids.includes(entity.entityId)).map(entity =>
    footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY));
  const feature = props.features?.find(item => item.featureId === props.selectedFeatureId &&
    (!props.visibleFeatureKinds || props.visibleFeatureKinds.includes(item.kind)));
  if (feature) bounds.push({ minX: feature.x - feature.width / 2, maxX: feature.x + feature.width / 2,
    minZ: feature.z - feature.depth / 2, maxZ: feature.z + feature.depth / 2 });
  return bounds.length ? { minX: Math.min(...bounds.map(b => b.minX)), maxX: Math.max(...bounds.map(b => b.maxX)),
    minZ: Math.min(...bounds.map(b => b.minZ)), maxZ: Math.max(...bounds.map(b => b.maxZ)) } : undefined;
});
/**
 * 每次取景读取整份确认布局，不能使用当前视口裁剪后的物品，否则放大后会遗漏场外桌席。
 * 不带席的舞台和屏幕仍留在会场内，但不参与范围计算。只在用户触发时遍历席位。
 */
function focusSeats() {
  let area: ReturnType<typeof footprintBounds> | undefined;
  for (const entity of props.entities ?? []) {
    if (!entity.anchors.length) continue;
    const box = footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY);
    if (!area) {
      area = box;
      continue;
    }
    area.minX = Math.min(area.minX, box.minX);
    area.minZ = Math.min(area.minZ, box.minZ);
    area.maxX = Math.max(area.maxX, box.maxX);
    area.maxZ = Math.max(area.maxZ, box.maxZ);
  }
  activeZoneJumpId.value = undefined;
  viewport.locateBounds(area, svgSize.value);
}

const viewport = useVenueViewport(svg, stage, {
  fit: () => fit.value,
  context: () => `${props.draftId ?? ''}:${shown.value?.width}:${shown.value?.depth}`,
  enabled: () => !props.inactive && !!shown.value,
  blocked: () => pointer.active(),
  beforeChange: () => { keyboard.cancel(); placing.cancel(); }, selectedBounds: () => selectedBounds.value,
  maxZoom: () => maxZoom.value,
});
const { viewBox, zoom, maxZoomPercent, panTool, panMode, panning } = viewport;
/**
 * 物品与排座叠层共用真实可见范围。辅助栏收起可能只改变 SVG 宽度，
 * 即使缩放值保持不变，标注也要随新边界重新避让。
 */
const visibleView = computed(() => visibleSvgViewport(viewport.view.value, svgSize.value));
const labelViewKey = computed(() => [viewBox.value, svgSize.value.width, svgSize.value.height].join('/'));
/**
 * 适应全场时，小房间也可能已有足够的席间距。以标准席位投影直径
 * 判断是否值得生成文字，再由标签层用实际文字边界避让。
 * 局部放大保留近景门槛，避免影响原有查座和分区定位。
 */
const labelDisplay = computed(() => props.seatCaptions && zoom.value < 180
  && 2 * SEAT_GLYPH_RADIUS * rulerScale.value < 17
  ? {...displayOptions.value,seats:'hidden' as const} : displayOptions.value);
/**
 * 2D 空间网格按已确认可见实体集合缓存，供点选、框选命中及拖拽参考线共享，
 * 避免千桌/万人场在指针移动时重复执行全量扫描。
 */
const entityGrid = computed(() => buildEntitySpatialGrid(props.entities ?? []));
const pointer = useVenuePointer(svg, {
  draftId: () => props.draftId,
  revision: () => props.revision,
  selectable: () => !!props.selectable && !measure.active.value && !panMode.value,
  editable: () => !!props.editable && !measure.active.value && !panMode.value,
  entities: () => props.entities ?? [],
  pickGrid: () => entityGrid.value,
  selection: () => props.selectedIds ?? [],
  select: (id, toggle) => emit("select", id, toggle),
  commit: (id, revision, pose) => emit("commit", id, revision, pose),
  selectMany: ids => emit("selectMany", ids),
  commitBatch: (base, ids, dx, dz) => emit("commitBatch", base, ids, dx, dz),
  reject: message => emit("reject", message),
  fits: ({ entity, pose }) => !!props.confirmed && fitsVenueRoom(props.confirmed, entity, entity.anchors, pose.x, pose.z, pose.rotationY),
  snap: (moving, rawDx, rawDz) => {
    if (!shown.value || !moving.length) return { dx: rawDx, dz: rawDz, guides: [] };
    const movingIds = new Set(moving.map(item => item.entityId));
    const boxes = moving.map(item => footprintBounds(item, item.anchors, item.x, item.z, item.rotationY));
    const movingBounds = {
      minX: Math.min(...boxes.map(b => b.minX)),
      maxX: Math.max(...boxes.map(b => b.maxX)),
      minZ: Math.min(...boxes.map(b => b.minZ)),
      maxZ: Math.max(...boxes.map(b => b.maxZ)),
    };
    const cx = moving.length === 1 ? moving[0]!.x : (movingBounds.minX + movingBounds.maxX) / 2;
    const cz = moving.length === 1 ? moving[0]!.z : (movingBounds.minZ + movingBounds.maxZ) / 2;
    return computeDragSnapAndGuides({
      roomWidth: shown.value.width,
      roomDepth: shown.value.depth,
      movingBounds,
      movingCenter: { x: cx, z: cz },
      rawDx,
      rawDz,
      entityGrid: entityGrid.value,
      excludeIds: movingIds,
      snapEnabled: snapEnabled.value,
    });
  },
});
const { drag, frame } = pointer;
/**
 * 放置与选择/移动互斥；临时影像使用完整席位占地，但不改表单或确认实体。
 */
const placing = useVenuePlacementPointer(svg, stage, {
  enabled: () => !!props.locating && !props.inactive && !measure.active.value && !panMode.value,
  source: () => props.placementSource, draftId: () => props.draftId, revision: () => props.revision,
  inside: (x, z) => !!shown.value && x >= 0 && z >= 0 && x <= shown.value.width && z <= shown.value.depth,
  snapPoint: (source, rawX, rawZ) => {
    if (!shown.value) return { x: rawX, z: rawZ, guides: [] };
    return computePointSnapAndGuides({
      roomWidth: shown.value.width,
      roomDepth: shown.value.depth,
      footprint: {
        width: source.preset.width,
        depth: source.preset.depth,
        slots: source.preset.slots,
      },
      rawX,
      rawZ,
      rotationY: source.rotationY ?? 0,
      entityGrid: entityGrid.value,
      snapEnabled: snapEnabled.value,
    });
  },
  fits: input => !!shown.value && fitsVenueRoom(shown.value, input.preset, input.preset.slots, input.x, input.z, input.rotationY ?? 0),
  place: (base, x, z) => emit('place', base, x, z), reject: message => emit('reject', message),
});
const activeGuides = computed(() => drag.value?.guides ?? (props.locating ? placing.hover.value?.guides ?? [] : []));
/**
 * 拖拽或试放靠近入口、疏散出口或主通道时给出实时净距提示；只读视觉提示，不阻断合法确认。
 */
const clearanceWarnings = computed(() => {
  if (!shown.value || !props.features?.length) return [];
  const boxes = drag.value?.ghosts.length
    ? drag.value.ghosts.map(item => footprintBounds(item.entity, item.entity.anchors, item.pose.x, item.pose.z, item.pose.rotationY))
    : props.locating && placing.hover.value?.input && props.placementSource
      ? [footprintBounds(props.placementSource.preset, props.placementSource.preset.slots,
        placing.hover.value.input.x, placing.hover.value.input.z, placing.hover.value.input.rotationY ?? 0)]
      : [];
  if (!boxes.length) return [];
  const visible = props.features.filter(item => !props.visibleFeatureKinds || props.visibleFeatureKinds.includes(item.kind));
  return evaluateClearanceWarnings(boxes, visible, shown.value);
});
/**
 * 缓存带席桌组的包围盒，避免拖拽期间每帧重复遍历全量实体计算几何边界。
 */
const stationaryTableBoxes = computed(() => (props.entities ?? [])
  .filter(item => item.anchors.length > 0)
  .map(item => ({
    entityId: item.entityId,
    name: item.name,
    bounds: footprintBounds(item, item.anchors, item.x, item.z, item.rotationY),
  })));
/**
 * 拖拽或试放桌组时，计算与最近静止桌组的椅背/桌边净距标尺（<1.2m 通行偏窄 / <1.5m 服务道）。
 */
const tableClearanceHint = computed(() => {
  if (!shown.value || !stationaryTableBoxes.value.length) return undefined;
  const movingGhosts = drag.value?.ghosts.filter(item => item.entity.anchors.length > 0) ?? [];
  const movingBoxes = movingGhosts.length
    ? movingGhosts.map(item => footprintBounds(item.entity, item.entity.anchors, item.pose.x, item.pose.z, item.pose.rotationY))
    : props.locating && placing.hover.value?.input && props.placementSource && props.placementSource.preset.slots.length > 0
      ? [footprintBounds(props.placementSource.preset, props.placementSource.preset.slots,
        placing.hover.value.input.x, placing.hover.value.input.z, placing.hover.value.input.rotationY ?? 0)]
      : [];
  if (!movingBoxes.length) return undefined;
  const movingIds = new Set(movingGhosts.map(item => item.entity.entityId));
  const stationary = movingIds.size
    ? stationaryTableBoxes.value.filter(item => !movingIds.has(item.entityId))
    : stationaryTableBoxes.value;
  return evaluateNearestTableClearance(movingBoxes, stationary);
});
/**
 * 放置中只画真实悬停影像；数值已预览的候选仍由宿主冻结投影。
 */
const placementGhost = computed(() => props.locating ? placing.hover.value?.input : props.placement);
/**
 * 手柄只显示当前可编辑单选；候选/隐藏/锁定/测量/平移与多选均不提供入口。
 */
const rotationEntity = computed(() => {
  if (!props.editable || !props.selectable || props.inactive || measure.active.value || panMode.value ||
      props.selectedIds?.length !== 1 || !props.selectedId) return undefined;
  return props.entities?.find(entity => entity.entityId === props.selectedId && !entity.locked);
});
/**
 * 旋转预览期间手柄跟随临时朝向，确认物品中心和席位身份保持不变。
 */
const rotationPose = computed(() => drag.value?.kind === 'rotate' ? drag.value.ghosts[0]?.pose : rotationEntity.value);
const keyboard = useVenueKeyboardNudge(stage, {
  draftId: () => props.draftId, revision: () => props.revision,
  editable: () => !!props.editable && !!props.selectable && !props.locating && !measure.active.value && !panMode.value,
  blocked: pointer.active, entities: () => props.entities ?? [], selection: () => props.selectedIds ?? [],
  fits: ({ entity, pose }) => !!props.confirmed && fitsVenueRoom(props.confirmed, entity, entity.anchors, pose.x, pose.z, pose.rotationY),
  reject: message => emit('reject', message), commit: (id, revision, pose) => emit('commit', id, revision, pose),
  commitBatch: (base, ids, dx, dz) => emit('commitBatch', base, ids, dx, dz),
});
const { preview: nudgePreview } = keyboard;
// 内部布局变化可能先于 window.resize/keyup 到达；投影尺寸变化立即取消键盘候选。
watch(svgSize, () => { pointer.cancel(); keyboard.cancel(); placing.cancel(); viewport.cancel(); }, { flush: 'sync' });
watch(viewport.view, () => { keyboard.cancel(); placing.cancel(); }, { flush: 'sync' });
const draggingIds = computed(() => new Set([
  ...(drag.value?.kind === "copy" ? [] : drag.value?.ghosts.map(item => item.entity.entityId) ?? []),
  ...(nudgePreview.value?.ghosts.map(item => item.entity.entityId) ?? []),
]));
const transformGhost = computed(() => {
  const entity = props.entities?.find(item => item.entityId === props.selectedId);
  return entity && props.transform ? { entity, pose: props.transform } : undefined;
});
/**
 * 数值属性候选只替换原件的二维绘制。席号、名称和轮廓共用候选位姿，
 * 避免两组重叠的席位被看成新增。选择、命中判断和提交仍读取确认实体。
 */
const drawnEntities = computed(() => {
  const ghost = transformGhost.value;
  if (!ghost) return props.entities ?? [];
  return (props.entities ?? []).map(entity => entity.entityId === ghost.entity.entityId
    ? { ...entity, ...ghost.pose }
    : entity);
});
/**
 * 限定到画布当前可见的确认物品。临时轮廓不进入候选适配、绘制标签或命中数据。
 */
const inputGhost = computed(() => {
  if (props.inactive || props.transform || !props.unpreviewedPose) return undefined;
  const entity = props.entities?.find(item => item.entityId === props.selectedId);
  return entity ? { entity, pose: props.unpreviewedPose } : undefined;
});
const tableGhost = computed(() => {
  const entity = props.entities?.find(item => item.entityId === props.selectedId);
  return entity && props.table ? { entity, preview: props.table } : undefined;
});
const batchGhosts = computed(() => {
  /*
   * 快照来源覆盖同ID的当前几何，仅用于候选；确认态仍由props.entities渲染。
   * 来源已经删除时也不能丢掉其候选，服务端提交负责生成新身份。
   */
  const sources = new Map([...(props.entities ?? []), ...(props.batch?.sourceObjects ?? [])].map(entity => [entity.entityId, entity]));
  return (props.batch?.ghosts ?? []).flatMap(ghost => {
    const source = sources.get(ghost.sourceId);
    return source ? [{ ...ghost, source }] : [];
  });
});
/**
 * 候选适配与字形使用同一几何，包含旋转后的占地与席位。删除使用将被移除的原件。
 * 快照粘贴只读渲染来源，无需以当前选择或业务身份替代历史对象。
 */
const candidateBounds = computed(() => {
  const bounds = batchGhosts.value.map(ghost =>
    footprintBounds(ghost.source, ghost.source.anchors, ghost.x, ghost.z, ghost.rotationY));
  for (const object of props.meeting?.objects ?? []) {
    bounds.push(footprintBounds(object, object.slots, object.x, object.z, object.rotationY));
  }
  for (const entity of props.entities ?? []) {
    if (props.meeting?.reusedEquipmentIds.includes(entity.entityId)) {
      bounds.push(footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY));
    }
  }
  const transformed = transformGhost.value;
  if (transformed) bounds.push(footprintBounds(transformed.entity, transformed.entity.anchors,
    transformed.pose.x, transformed.pose.z, transformed.pose.rotationY));
  const table = tableGhost.value;
  if (table) bounds.push(footprintBounds(table.preview, table.preview.slots, table.entity.x, table.entity.z, table.entity.rotationY));
  const placement = props.placement;
  if (placement) bounds.push(footprintBounds(placement.preset, placement.preset.slots,
    placement.x, placement.z, placement.rotationY ?? 0));
  const feature = props.featurePreview?.feature;
  if (feature) bounds.push({ minX: feature.x - feature.width / 2, maxX: feature.x + feature.width / 2,
    minZ: feature.z - feature.depth / 2, maxZ: feature.z + feature.depth / 2 });
  for (const entity of props.entities ?? []) {
    if (entity.entityId === props.removing || props.batch?.removedIds?.includes(entity.entityId)) {
      bounds.push(footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY));
    }
  }
  if (!bounds.length) return;
  return { minX: Math.min(...bounds.map(item => item.minX)), maxX: Math.max(...bounds.map(item => item.maxX)),
    minZ: Math.min(...bounds.map(item => item.minZ)), maxZ: Math.max(...bounds.map(item => item.maxZ)) };
});

/**
 * 以实际确认区顶边为可见下限，适配按钮无需写入候选或移走当前键盘焦点。
 */
function fitCandidate(overlayTop: number) {
  const bounds = candidateBounds.value;
  return !!bounds && viewport.fitCandidate(bounds, overlayTop);
}
const batchMoved = computed(() => new Set((props.batch?.ghosts ?? []).filter(item => !item.copy).map(item => item.sourceId)));

/**
 * 大型会场 2D 视口剔除与席位 LOD 计算：
 * 1. 当物体超过 80 件时按当前视口加 35% 余量剔除离屏图形，始终保留选中、悬停、删除及预览态实体；
 * 2. 当单席屏幕半径低于 1.8 CSS 像素时（全景俯瞰大场）暂隐未选中的小圆椅位与椅背弧线，
 *    将 SVG DOM 节点数压缩约一个数量级，放大局部或点击选中后立即恢复细节。
 */
const keepVisibleIds = computed(() => {
  const ids = new Set<string>(props.selectedIds ?? []);
  if (props.selectedId) ids.add(props.selectedId);
  if (hoveredId.value) ids.add(hoveredId.value);
  if (props.removing) ids.add(props.removing);
  if (transformGhost.value) ids.add(transformGhost.value.entity.entityId);
  if (tableGhost.value) ids.add(tableGhost.value.entity.entityId);
  for (const id of batchMoved.value) ids.add(id);
  for (const id of draggingIds.value) ids.add(id);
  return ids;
});
const drawnEntityBoxes = computed(() => {
  const all = drawnEntities.value;
  if (all.length <= 80) return undefined;
  return all.map(entity => ({
    entity,
    ...footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY),
  }));
});
const visibleDrawnEntities = computed(() => {
  const all = drawnEntities.value;
  if (all.length <= 80 || !drawnEntityBoxes.value) return all;
  const kept = keepVisibleIds.value;
  const culled = new Set(viewportCull(drawnEntityBoxes.value, visibleView.value, 0.35).map(item => item.entity.entityId));
  return all.filter(entity => kept.has(entity.entityId) || culled.has(entity.entityId));
});
const labelEntities = computed(() => [...visibleDrawnEntities.value, ...(props.meeting?.objects ?? []).map(object => ({
  ...object, entityId: `meeting:${object.key}`, anchors: object.slots.map(slot => ({ ...slot, seatId:slot.slot })),
}))]);
const zoneFeatures = computed(() => (props.features ?? []).filter(item =>
  item.kind === 'ZONE' && (!props.visibleFeatureKinds || props.visibleFeatureKinds.includes('ZONE'))));
const activeZoneJumpId = ref<string>();
watch(() => props.draftId, () => { activeZoneJumpId.value = undefined; minimapUserOpen.value = null; });
const minimapUserOpen = ref<boolean | null>(null);
const minimapOpen = computed(() => minimapUserOpen.value ?? (shown.value
  ? isLargeVenueCanvas(shown.value.width, shown.value.depth, drawnEntities.value.length) : false));
function jumpToZone(feature?: VenueFeature) {
  if (!feature) {
    activeZoneJumpId.value = undefined;
    viewport.fit();
    return;
  }
  activeZoneJumpId.value = feature.featureId;
  viewport.locateBounds({
    minX: feature.x - feature.width / 2,
    maxX: feature.x + feature.width / 2,
    minZ: feature.z - feature.depth / 2,
    maxZ: feature.z + feature.depth / 2,
  });
}

const featureLabelSize = computed(() => {
  const room = shown.value;
  if (!room || !svgSize.value.width || !svgSize.value.height) return .3;
  const scale = Math.min(svgSize.value.width / viewport.view.value.width, svgSize.value.height / viewport.view.value.depth);
  return 12 / scale;
});
const rulerScale = computed(() => 12 / featureLabelSize.value);
/** 席位小圆屏幕半径低于 1.8 CSS px 时降级为桌体与分区块剪影，保持万人场全景缩放顺滑。 */
const seatDetail = computed(() => rulerScale.value * SEAT_GLYPH_RADIUS >= 1.8);
/**
 * 全场视图的窄工作区中，右上快捷条可越过画布中线。
 * 扣除 SVG 等比居中的上下留白，将标注基线约束在快捷条顶边上方。
 * 手动平移缩放时，标注随房间上边界移动。
 */
const roomWidthLabelY = computed(() => {
  const naturalY = -featureLabelSize.value * .7;
  const { width, height } = svgSize.value;
  const view = viewport.view.value;
  const all = fit.value;
  if (!primaryEntityId.value || !width || width >= 1040 ||
      view.x !== all.x || view.z !== all.z || view.width !== all.width || view.depth !== all.depth) return naturalY;
  const scale = rulerScale.value;
  const inset = (height - all.depth * scale) / 2;
  return Math.min(naturalY, all.z + (10 - inset) / scale);
});
/**
 * 单选尺寸显示物品本身的宽和深，席位只用于确定标注留白。
 * 存在旋转手柄时优先放在选框下方，避开手柄命中区。视口边缘空间不足时换边。
 */
const selectionDimensions = computed(() => {
  if (props.inactive || props.selectedIds?.length !== 1 || props.removing || tableGhost.value
    || props.batch || drag.value || nudgePreview.value || frame.value || measure.active.value) return undefined;
  const entity = drawnEntities.value.find(item => item.entityId === props.selectedId);
  if (!entity) return undefined;
  const bounds = footprintBounds(entity, entity.anchors, entity.x, entity.z, entity.rotationY);
  const view = viewport.view.value;
  const scale = rulerScale.value;
  const handle = rotationEntity.value && rotationPose.value
    ? rotationHandleGeometry(rotationPose.value, rotationEntity.value.depth, scale) : undefined;
  const top = handle ? Math.min(bounds.minZ, handle.edgeZ, handle.z - handle.hitRadius) : bounds.minZ;
  const bottom = handle ? Math.max(bounds.maxZ, handle.edgeZ, handle.z + handle.hitRadius) : bounds.maxZ;
  const margin = 7 / scale;
  const x = (bounds.minX + bounds.maxX) / 2;
  const halfLabelW = 48 / scale;
  const halfLabelH = 14 / scale;
  const inView = (value: number) => value >= view.z + margin && value <= view.z + view.depth - margin;
  const collidesOther = (zCandidate: number) => drawnEntities.value.some(other => {
    if (other.entityId === entity.entityId) return false;
    const ob = footprintBounds(other, other.anchors, other.x, other.z, other.rotationY);
    return x + halfLabelW > ob.minX && x - halfLabelW < ob.maxX
      && zCandidate + halfLabelH > ob.minZ && zCandidate - halfLabelH < ob.maxZ;
  });
  // 有上方旋转手柄时优先放在选框下方，避免与手柄及上一排桌台标签重叠。
  const positions = handle ? [bottom + 15 / scale, top - 15 / scale] : [top - 15 / scale, bottom + 15 / scale];
  const z = positions.find(value => inView(value) && !collidesOther(value)) ?? positions.find(inView);
  return z === undefined ? undefined : { x, z, width:entity.width, depth:entity.depth };
});

/**
 * 选中舞台或大屏时叠加轻量视线扇区（±45° 舒适区 / ±60° 极限区）与首排 1.8m 建议净距参考线，
 * 仅作视觉辅助，不参与命中、裁剪与业务修订。
 */
const stageSightline = computed(() => {
  if (props.inactive || props.selectedIds?.length !== 1 || props.removing || tableGhost.value
    || props.batch || drag.value || nudgePreview.value || frame.value || measure.active.value || !shown.value) {
    return undefined;
  }
  const entity = drawnEntities.value.find(item => item.entityId === props.selectedId);
  if (!entity || (entity.kind !== 'STAGE' && entity.kind !== 'SCREEN')) return undefined;
  const frontZ = entity.depth / 2;
  const clearanceZ = frontZ + 1.8;
  const halfLineW = Math.max(entity.width * 0.5, 3);
  const rotRad = -(entity.rotationY || 0);
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  const roomW = shown.value.width;
  const roomD = shown.value.depth;
  const originX = entity.x - frontZ * sinR;
  const originZ = entity.z + frontZ * cosR;
  const clipRay = (deg: number) => {
    const localRad = (deg * Math.PI) / 180;
    const lx = Math.sin(localRad);
    const lz = Math.cos(localRad);
    const dx = lx * cosR - lz * sinR;
    const dz = lx * sinR + lz * cosR;
    let tMax = Math.hypot(roomW, roomD);
    if (Math.abs(dx) > 1e-6) tMax = Math.min(tMax, (dx > 0 ? roomW - originX : -originX) / dx);
    if (Math.abs(dz) > 1e-6) tMax = Math.min(tMax, (dz > 0 ? roomD - originZ : -originZ) / dz);
    const dist = Math.max(0, tMax);
    return { x1: originX, y1: originZ, x2: originX + dx * dist, y2: originZ + dz * dist };
  };
  const screenArcs = entity.kind === 'SCREEN' && entity.height > 0
    ? [
      { factor: '2H', label: `2H 最近视距 ${(entity.height * 2).toFixed(1)}m`, radius: entity.height * 2, kind: 'near' as const },
      { factor: '6H', label: `6H 清晰视距 ${(entity.height * 6).toFixed(1)}m`, radius: entity.height * 6, kind: 'far' as const },
    ].filter(item => item.radius + frontZ <= Math.max(roomW, roomD)).map(item => {
      const a = Math.PI / 3;
      const sx = -item.radius * Math.sin(a);
      const sz = frontZ + item.radius * Math.cos(a);
      const ex = item.radius * Math.sin(a);
      const ez = frontZ + item.radius * Math.cos(a);
      return {
        ...item,
        d: `M ${sx.toFixed(2)} ${sz.toFixed(2)} A ${item.radius.toFixed(2)} ${item.radius.toFixed(2)} 0 0 0 ${ex.toFixed(2)} ${ez.toFixed(2)}`,
        labelY: frontZ + item.radius,
      };
    })
    : [];
  return {
    x: entity.x,
    z: entity.z,
    deg: (rotRad * 180) / Math.PI,
    clearanceZ,
    halfLineW,
    rays45: [clipRay(-45), clipRay(45)],
    rays60: [clipRay(-60), clipRay(60)],
    screenArcs,
  };
});

function segmentHitsBox(
  ax: number, az: number, bx: number, bz: number,
  minX: number, maxX: number, minZ: number, maxZ: number,
) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  for (const [p, q] of [[-dx, ax - minX], [dx, maxX - ax], [-dz, az - minZ], [dz, maxZ - az]] as const) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
    }
  }
  return t0 <= t1;
}

/**
 * 选中摄像机位时，绘制到最近舞台/主屏的拍摄视轴线，并提示是否穿过立柱。
 */
const cameraSightline = computed(() => {
  if (!shown.value || props.selectedIds?.length !== 1 || !props.selectedId) return undefined;
  const cam = props.entities?.find(item => item.entityId === props.selectedId);
  if (!cam || cam.kind !== 'CAMERA_SPOT') return undefined;
  const targets = (props.entities ?? []).filter(item => item.kind === 'STAGE' || item.kind === 'SCREEN');
  if (!targets.length) return undefined;
  const target = [...targets].sort((a, b) =>
    Math.hypot(a.x - cam.x, a.z - cam.z) - Math.hypot(b.x - cam.x, b.z - cam.z),
  )[0]!;
  const distance = Math.hypot(target.x - cam.x, target.z - cam.z);
  const blockedBy = (props.features ?? []).find(f =>
    f.kind === 'COLUMN' && segmentHitsBox(
      cam.x, cam.z, target.x, target.z,
      f.x - f.width / 2, f.x + f.width / 2, f.z - f.depth / 2, f.z + f.depth / 2,
    ),
  );
  return {
    x1: cam.x,
    z1: cam.z,
    x2: target.x,
    z2: target.z,
    blocked: !!blockedBy,
    label: blockedBy
      ? `⚠ 视轴被「${blockedBy.name}」遮挡（${distance.toFixed(1)}m）`
      : `拍摄视轴 · 距${target.name} ${distance.toFixed(1)}m`,
  };
});

/**
 * 网格采用原型的屏幕密度规则，观察缩放不会产生密集摩尔纹。
 */
const gridSize = computed(() => gridStep(1 / rulerScale.value));
const horizontalTicks = computed(() => rulerTicks(0, shown.value?.width ?? 0, rulerScale.value));
const verticalTicks = computed(() => rulerTicks(0, shown.value?.depth ?? 0, rulerScale.value));

function escapeMeasure(event: KeyboardEvent) {
  if (!measure.active.value) return;
  if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase()))) {
    event.preventDefault(); event.stopPropagation(); measure.cancel();
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault(); event.stopPropagation();
  }
}
function leaveMeasure(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && stage.value?.contains(event.relatedTarget)) return;
  measure.cancel();
}

/**
 * 浏览器click仅供两点测量，放置必须由主指针按下/松手闭环发出，避免拖入或迟到click创建。
 */
function locate(event: MouseEvent) {
  if (panMode.value || !measure.active.value || !shown.value) return;
  const point = pointer.world(event);
  if (!point || point.x < 0 || point.z < 0 || point.x > shown.value.width || point.z > shown.value.depth) return;
  measure.point(point);
}

function beginPan(event: PointerEvent) { viewport.down(event); }

/** 空间要素的画布放置悬停位置与画布拖拽临时状态（仅投影，不写入确认草稿）。 */
const featureHover = ref<{ x: number; z: number }>();
const featureDragGhost = ref<VenueFeature>();
const featureDrawBox = ref<{ x1: number; z1: number; x2: number; z2: number }>();
let featurePlacePointerId: number | undefined;
let featureDrawPointerId: number | undefined;
let featureDragSession: {
  feature: VenueFeature;
  pointerId: number;
  startScreenX: number;
  startScreenY: number;
  startWorldX: number;
  startWorldZ: number;
  moved: boolean;
} | undefined;

function clampFeatureCenter(x: number, z: number, width: number, depth: number, kind?: FeatureKind) {
  const room = shown.value;
  if (!room) return { x, z };
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const minX = width / 2;
  const maxX = Math.max(minX, room.width - width / 2);
  const minZ = depth / 2;
  const maxZ = Math.max(minZ, room.depth - depth / 2);
  let cx = Math.max(minX, Math.min(maxX, x));
  let cz = Math.max(minZ, Math.min(maxZ, z));
  if (kind === "ENTRANCE" || kind === "EMERGENCY_EXIT") {
    // 入口须接触房间边界：自动吸附到距离最近的四面墙边，避免室内落点触发边界校验失败。
    const dists = [
      { edge: "left", d: Math.abs(cx - minX) },
      { edge: "right", d: Math.abs(maxX - cx) },
      { edge: "top", d: Math.abs(cz - minZ) },
      { edge: "bottom", d: Math.abs(maxZ - cz) },
    ];
    dists.sort((a, b) => a.d - b.d);
    const nearest = dists[0]?.edge;
    if (nearest === "left") cx = minX;
    else if (nearest === "right") cx = maxX;
    else if (nearest === "top") cz = minZ;
    else if (nearest === "bottom") cz = maxZ;
  }
  return { x: round1(cx), z: round1(cz) };
}

function beginFeatureDrag(featureId: string, event: PointerEvent) {
  if (event.button !== 0 || !props.featureSelectable || props.lockedFeatureIds?.includes(featureId) || measure.active.value || panMode.value || props.featurePlacement || props.locating) return;
  const feature = props.features?.find(item => item.featureId === featureId);
  const start = pointer.world(event);
  if (!feature || !start) return;
  stage.value?.focus({ preventScroll: true });
  featureDragSession = {
    feature,
    pointerId: event.pointerId,
    startScreenX: event.clientX,
    startScreenY: event.clientY,
    startWorldX: start.x,
    startWorldZ: start.z,
    moved: false,
  };
  svg.value?.setPointerCapture(event.pointerId);
}

watch(() => props.featurePlacement, next => {
  if (!next) { featureHover.value = undefined; featurePlacePointerId = undefined; }
});
watch(() => props.featureDrawActive, next => {
  if (!next) { featureDrawBox.value = undefined; featureDrawPointerId = undefined; }
});

/**
 * 平移优先，其次空间要素放置/拖拽，再交由既有放置或对象手势；同一次事件只能有一个所有者。
 */
function move(event: PointerEvent) {
  if (viewport.move(event)) return;
  if (featureDragSession && event.pointerId === featureDragSession.pointerId) {
    const worldPt = pointer.world(event);
    if (!worldPt) return;
    if (!featureDragSession.moved && Math.hypot(event.clientX - featureDragSession.startScreenX, event.clientY - featureDragSession.startScreenY) >= 4) {
      featureDragSession.moved = true;
    }
    if (featureDragSession.moved && props.editable) {
      const dx = worldPt.x - featureDragSession.startWorldX;
      const dz = worldPt.z - featureDragSession.startWorldZ;
      const clamped = clampFeatureCenter(
        featureDragSession.feature.x + dx,
        featureDragSession.feature.z + dz,
        featureDragSession.feature.width,
        featureDragSession.feature.depth,
        featureDragSession.feature.kind,
      );
      featureDragGhost.value = { ...featureDragSession.feature, x: clamped.x, z: clamped.z };
    }
    return;
  }
  if (featureDrawPointerId === event.pointerId && props.featureDrawActive && shown.value) {
    const worldPt = pointer.world(event);
    if (worldPt && featureDrawBox.value) {
      featureDrawBox.value = {
        ...featureDrawBox.value,
        x2: Math.max(0, Math.min(shown.value.width, worldPt.x)),
        z2: Math.max(0, Math.min(shown.value.depth, worldPt.z)),
      };
    }
    return;
  }
  if (props.featurePlacement && !panMode.value && !measure.active.value) {
    const worldPt = pointer.world(event);
    if (worldPt && shown.value && worldPt.x >= 0 && worldPt.z >= 0 && worldPt.x <= shown.value.width && worldPt.z <= shown.value.depth) {
      featureHover.value = clampFeatureCenter(worldPt.x, worldPt.z, props.featurePlacement.width, props.featurePlacement.depth, props.featurePlacement.kind);
    } else {
      featureHover.value = undefined;
    }
    return;
  }
  if (!placing.move(event)) pointer.move(event);
}
/**
 * 松手交给真实所有者；放置已取消时不能回退为click创建。
 */
function end(event: PointerEvent) {
  if (viewport.end(event)) return;
  if (featureDragSession && event.pointerId === featureDragSession.pointerId) {
    const session = featureDragSession;
    const ghost = featureDragGhost.value;
    featureDragSession = undefined;
    featureDragGhost.value = undefined;
    if (svg.value?.hasPointerCapture(event.pointerId)) svg.value.releasePointerCapture(event.pointerId);
    if (session.moved && ghost && props.editable) {
      if (ghost.x !== session.feature.x || ghost.z !== session.feature.z) {
        emit('commitFeatureMove', session.feature.featureId, ghost.x, ghost.z);
      }
    } else {
      emit('selectFeature', session.feature.featureId);
    }
    return;
  }
  if (featureDrawPointerId === event.pointerId) {
    const box = featureDrawBox.value;
    featureDrawPointerId = undefined;
    featureDrawBox.value = undefined;
    if (svg.value?.hasPointerCapture(event.pointerId)) svg.value.releasePointerCapture(event.pointerId);
    if (box) {
      const round1 = (v: number) => Math.round(v * 10) / 10;
      const w = round1(Math.abs(box.x2 - box.x1));
      const d = round1(Math.abs(box.z2 - box.z1));
      if (w >= 0.2 && d >= 0.2) {
        emit('drawFeatureRect', {
          x: round1((box.x1 + box.x2) / 2),
          z: round1((box.z1 + box.z2) / 2),
          width: w,
          depth: d,
        });
      }
    }
    return;
  }
  if (props.featurePlacement && featurePlacePointerId === event.pointerId) {
    featurePlacePointerId = undefined;
    if (svg.value?.hasPointerCapture(event.pointerId)) svg.value.releasePointerCapture(event.pointerId);
    const worldPt = pointer.world(event);
    if (worldPt && shown.value && worldPt.x >= 0 && worldPt.z >= 0 && worldPt.x <= shown.value.width && worldPt.z <= shown.value.depth) {
      const clamped = clampFeatureCenter(worldPt.x, worldPt.z, props.featurePlacement.width, props.featurePlacement.depth, props.featurePlacement.kind);
      emit('placeFeature', clamped.x, clamped.z);
    }
    return;
  }
  if (!placing.end(event)) pointer.end(event);
}
/**
 * 各管理器按指针身份取消自身所有权，互不代替对方提交或恢复。
 */
function interrupt(event: PointerEvent) {
  if (featureDragSession && event.pointerId === featureDragSession.pointerId) {
    featureDragSession = undefined;
    featureDragGhost.value = undefined;
  }
  if (featurePlacePointerId === event.pointerId) featurePlacePointerId = undefined;
  if (featureDrawPointerId === event.pointerId) { featureDrawPointerId = undefined; featureDrawBox.value = undefined; }
  viewport.interrupt(event); placing.interrupt(event); pointer.interrupt(event);
}
/**
 * 滚轮包括交还浏览器的原生缩放意图，都先使旧放置按下失效。
 */
function wheel(event: WheelEvent) { placing.cancel(); viewport.wheel(event); }
/**
 * 焦点先交给画布；放置接纳按下后不再让对象手势消费同一次事件。
 */
function begin(event: PointerEvent) {
  if (props.featureDrawActive && event.button === 0 && !panMode.value && !measure.active.value && shown.value) {
    const worldPt = pointer.world(event);
    if (worldPt) {
      const cx = Math.max(0, Math.min(shown.value.width, worldPt.x));
      const cz = Math.max(0, Math.min(shown.value.depth, worldPt.z));
      featureDrawPointerId = event.pointerId;
      featureDrawBox.value = { x1: cx, z1: cz, x2: cx, z2: cz };
      svg.value?.setPointerCapture(event.pointerId);
      stage.value?.focus({ preventScroll: true });
      event.preventDefault();
      return;
    }
  }
  if (props.featurePlacement && event.button === 0 && !panMode.value && !measure.active.value) {
    featurePlacePointerId = event.pointerId;
    svg.value?.setPointerCapture(event.pointerId);
    stage.value?.focus({ preventScroll: true });
    event.preventDefault();
    return;
  }
  if (placing.down(event)) return;
  if (props.selectable && event.button === 0) stage.value?.focus({ preventScroll: true });
  pointer.down(event);
}
/**
 * 按下前把焦点留在画布，再让唯一指针管理器获取旋转所有权。
 */
function beginRotation(event: PointerEvent) {
  if (!rotationEntity.value) return;
  stage.value?.focus({ preventScroll: true });
  pointer.down(event, rotationEntity.value.entityId);
}
/**
 * 手柄键盘入口复用既有按钮命令，先回到稳定画布焦点，避免请求中手柄暂隐后丢焦。
 */
function stepRotation(degrees: number) {
  if (!rotationEntity.value || pointer.active()) return;
  stage.value?.focus({ preventScroll: true });
  emit('rotate', degrees);
}
/**
 * 服务完成并重建可编辑入口后恢复手柄焦点，长按空格的后续重复仍由同一入口消费。
 * 已切换3D或保护状态时不抢焦点。
 */
function focusRotationHandle() {
  if (!props.inactive && rotationEntity.value) stage.value?.querySelector<SVGElement>('[data-rotation-handle]')?.focus({ preventScroll: true });
}
/**
 * 图形冒泡的悬停仅关联稳定身份；空白区域或装饰不拥有悬停身份。
 */
function hover(event: PointerEvent) {
  hoveredId.value = event.target instanceof Element
    ? event.target.closest('[data-venue-entity]')?.getAttribute('data-venue-entity') ?? undefined : undefined;
}
/**
 * 有父层偏好时转发观察意图；独立评审仍使用本地标尺状态。
 */
function toggleRulers() {
  if (props.display) emit('display', { ...props.display, scale: !props.display.scale });
  else rulers.value = !rulers.value;
}
const slots = defineSlots<{
  tools?: () => unknown;
  empty?: () => unknown;
  'object-context'?: (props: { close: () => void }) => unknown;
  'svg-overlay'?: (props: {
    scale: number;
    zoom: number;
    room: DisplayRoom;
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  }) => unknown;
}>();
const canOpenObjectContext = computed(() => !!slots['object-context'] && props.selectable && !props.inactive
  && !props.locating && !measure.active.value && !panMode.value);
const {
  objectContext,
  objectContextRoot,
  openObjectContext,
  closeObjectContext,
  objectContextFocusout,
  objectContextKey,
} = useVenueObjectContextMenu({
  stage,
  canOpen: canOpenObjectContext,
  hasSlot: () => !!slots['object-context'],
  isBusy: () => pointer.active() || panning.value,
  revision: () => props.revision,
  draftId: () => props.draftId,
  selectedIds: () => props.selectedIds,
  viewBox,
  objectAt: event => pointer.objectAt(event),
  emitSelect: id => emit('select', id),
});

/**
 * 展开的帮助消费一次 Esc，焦点留在摘要，外层编辑器保留现有选择与专注状态。
 */
function closeCanvasHelp(event: KeyboardEvent) {
  const details = event.currentTarget as HTMLDetailsElement;
  if (!details.open) return;
  event.preventDefault();
  event.stopPropagation();
  details.open = false;
  details.querySelector("summary")?.focus();
}

/*
 * 只暴露观察定位，父层恢复隐藏分类后可显式显示并定位，不暴露业务写入口。
 */
defineExpose({ locateSelection: viewport.locate, locateBounds: viewport.locateBounds, fitCandidate,
  snapshotViewport: () => ({ ...viewport.view.value }), restoreViewport: viewport.restoreViewport, focusRotationHandle, clipboardAnchor,
  focusPlacement: () => { if (!props.inactive && props.locating) viewport.focus(); } });
</script>

<template>
  <section ref="stage" class="room-canvas" aria-label="会场平面" tabindex="0" @keydown="escapeMeasure" @focusout="leaveMeasure">
    <template v-if="shown">
      <svg ref="svg" :viewBox="viewBox" preserveAspectRatio="xMidYMid meet" role="group" aria-label="二维场景对象"
           :class="{ locating: locating || !!featurePlacement || measure.active.value, 'pan-mode': panMode, panning }" @wheel="wheel"
           @click.capture="viewport.consumeClick" @click="locate" @auxclick.prevent @contextmenu="openObjectContext"
           @pointerdown.capture="beginPan" @pointerdown="begin" @pointermove.capture="rememberClipboardPointer" @pointermove="move" @pointerover="hover" @pointerleave="hoveredId = undefined; clipboardPointer = undefined; clearRulerCursor(); placing.leave()"
           @pointerup="end" @pointercancel="interrupt" @lostpointercapture="interrupt">
        <defs>
          <pattern :id="`${gridId}-sub`" :width="gridSize" :height="gridSize" patternUnits="userSpaceOnUse">
            <path :d="`M ${gridSize} 0 H 0 V ${gridSize}`" fill="none" stroke="#edf2f9" stroke-width=".6" vector-effect="non-scaling-stroke" />
          </pattern>
          <pattern :id="gridId" :width="gridSize * 5" :height="gridSize * 5" patternUnits="userSpaceOnUse">
            <rect :width="gridSize * 5" :height="gridSize * 5" fill="#ffffff" />
            <rect :width="gridSize * 5" :height="gridSize * 5" :fill="`url(#${gridId}-sub)`" />
            <path :d="`M ${gridSize * 5} 0 H 0 V ${gridSize * 5}`" fill="none" stroke="#dce5f2" stroke-width=".85" vector-effect="non-scaling-stroke" />
          </pattern>
        </defs>
        <rect :width="shown.width" :height="shown.depth" :class="{ candidate }" :fill="displayOptions.grid ? `url(#${gridId})` : '#fbfdff'" data-room-floor
              stroke="#53668a" stroke-width="2" vector-effect="non-scaling-stroke" />
        <VenueFeatureGlyph v-for="feature in features?.filter(item => !visibleFeatureKinds || visibleFeatureKinds.includes(item.kind))"
                           :key="feature.featureId" :feature="feature" :feature-id="feature.featureId"
                           :selected="selectedFeatureId === feature.featureId"
                           :locked="lockedFeatureIds?.includes(feature.featureId)"
                           :selectable="featureSelectable && !measure.active.value && !featurePlacement && !lockedFeatureIds?.includes(feature.featureId)"
                           :muted="featurePreview?.featureId === feature.featureId || featureDragGhost?.featureId === feature.featureId" :label-size="featureLabelSize" hide-label
                           @drag-start="beginFeatureDrag" />
        <VenueFeatureGlyph v-if="featureDragGhost" :feature="featureDragGhost" :label-size="featureLabelSize" preview />
        <VenueFeatureGlyph v-if="featurePlacement && featureHover"
                           :feature="{ kind: featurePlacement.kind, name: featurePlacement.label, x: featureHover.x, z: featureHover.z, width: featurePlacement.width, depth: featurePlacement.depth }"
                           :label-size="featureLabelSize" preview />
        <VenueFeatureGlyph v-if="featurePreview" :feature="featurePreview.feature" :label-size="featureLabelSize"
                           :removing="featurePreview.type === 'DeleteSpaceFeature'" preview />
        <VenueFeatureGlyph v-for="feature in templateFeatures" :key="feature.key" :feature="feature"
                           :label-size="featureLabelSize" preview />
        <!--
          工作台沿用原型的固定屏幕尺寸原点轴标记；不随房间尺度放大为遮挡物品的圆点。
          轴注只展示已声明的房间宽深，不将来源升级为实测结论。
        -->
        <g v-if="toolbarTarget" class="room-coordinates" :font-size="featureLabelSize * .85" pointer-events="none">
          <path :d="`M0 ${featureLabelSize * 2} V0 H${featureLabelSize * 2}`" fill="none" stroke="#4f5ecd" stroke-width="2" vector-effect="non-scaling-stroke" />
          <text :x="featureLabelSize * .5" :y="featureLabelSize * 1.3">原点</text>
          <text :x="shown.width / 2" :y="roomWidthLabelY" data-room-width-label text-anchor="middle">X · {{ shown.width }} 米</text>
          <text :x="featureLabelSize * .5" :y="shown.depth - featureLabelSize * .6" text-anchor="start">Z · {{ shown.depth }} 米</text>
        </g>
        <circle v-else cx="0" cy="0" :r="Math.max(shown.width, shown.depth) * 0.009" fill="#4f5ecd" />
        <VenueObjectGlyph v-for="entity in visibleDrawnEntities" :key="entity.entityId" :kind="entity.kind" :width="entity.width"
                          :depth="entity.depth" :x="entity.x" :z="entity.z" :rotation-y="entity.rotationY" :slots="entity.anchors"
                          :hide-seats="hideSeats || (drawnEntities.length > 80 && !seatDetail && !keepVisibleIds.has(entity.entityId))"
                          :entity-id="transformGhost?.entity.entityId === entity.entityId ? undefined : entity.entityId"
                          :preview="transformGhost?.entity.entityId === entity.entityId"
                          :review-candidate="transformGhost?.entity.entityId === entity.entityId" :pixels-per-world="rulerScale" :accessible-label="`画布物品：${entity.name}，${entity.anchors.length}席${entity.locked ? '，已锁定' : ''}`"
                          @activate="(id, toggle) => emit('select', id, toggle)" :selected="selectedIds?.includes(entity.entityId) || selectedId === entity.entityId"
                          :secondary="!!selectedIds?.includes(entity.entityId) && primaryEntityId !== entity.entityId"
                          :selectable="selectable && !inactive && !measure.active.value && !panMode" :movable="editable && !entity.locked && !measure.active.value"
                          :locked="entity.locked"
                          :removing="removing === entity.entityId || batch?.removedIds.includes(entity.entityId)"
                          :muted="tableGhost?.entity.entityId === entity.entityId || batchMoved.has(entity.entityId) || draggingIds.has(entity.entityId)" />
        <VenueObjectGlyph v-if="inputGhost" class="unpreviewed-pose" aria-hidden="true" data-unpreviewed-pose
                          :kind="inputGhost.entity.kind" :width="inputGhost.entity.width" :depth="inputGhost.entity.depth"
                          :x="inputGhost.pose.x" :z="inputGhost.pose.z" :rotation-y="inputGhost.pose.rotationY"
                          :slots="inputGhost.entity.anchors" preview />
        <VenueObjectGlyph v-if="placementGhost" :kind="placementGhost.preset.kind" :width="placementGhost.preset.width"
                          :depth="placementGhost.preset.depth" :x="placementGhost.x" :z="placementGhost.z"
                          :rotation-y="placementGhost.rotationY" :slots="placementGhost.preset.slots"
                          :removing="locating && placing.hover.value?.valid === false"
                          :review-candidate="!!placement" :pixels-per-world="rulerScale" preview />
        <VenueObjectGlyph v-if="tableGhost" :kind="tableGhost.entity.kind" :width="tableGhost.preview.width"
                          :depth="tableGhost.preview.depth" :x="tableGhost.entity.x" :z="tableGhost.entity.z"
                          :rotation-y="tableGhost.entity.rotationY" :slots="tableGhost.preview.slots" :pixels-per-world="rulerScale" preview review-candidate />
        <VenueObjectGlyph v-for="(ghost, index) in batchGhosts" :key="`${ghost.sourceId}-${index}`"
                          :kind="ghost.source.kind" :width="ghost.source.width" :depth="ghost.source.depth"
                          :x="ghost.x" :z="ghost.z" :rotation-y="ghost.rotationY" :slots="ghost.source.anchors" :pixels-per-world="rulerScale" preview review-candidate />
        <VenueObjectGlyph v-for="object in meeting?.objects" :key="object.key" :kind="object.kind" data-meeting-ghost
                          :width="object.width" :depth="object.depth" :x="object.x" :z="object.z"
                          :rotation-y="object.rotationY" :slots="object.slots" :pixels-per-world="rulerScale" preview review-candidate />
        <VenueObjectGlyph v-for="object in templateObjects" :key="object.key" :kind="object.kind"
                          :width="object.width" :depth="object.depth" :x="object.x" :z="object.z"
                          :rotation-y="object.rotationY" :slots="object.slots" :pixels-per-world="rulerScale" preview review-candidate />
        <g v-if="nudgePreview" :class="{ 'nudge-invalid': !!nudgePreview.issue }" data-keyboard-preview>
          <VenueObjectGlyph v-for="ghost in nudgePreview.ghosts" :key="ghost.entity.entityId" :data-nudge-entity="ghost.entity.entityId"
            :kind="ghost.entity.kind" :width="ghost.entity.width" :depth="ghost.entity.depth" :x="ghost.pose.x" :z="ghost.pose.z"
            :rotation-y="ghost.pose.rotationY" :slots="ghost.entity.anchors" preview />
        </g>
        <VenueObjectGlyph v-for="ghost in drag?.ghosts" :key="`drag-${ghost.entity.entityId}`" :kind="ghost.entity.kind"
                          :width="ghost.entity.width" :depth="ghost.entity.depth" :x="ghost.pose.x" :z="ghost.pose.z"
                          :rotation-y="ghost.pose.rotationY" :slots="ghost.entity.anchors" :removing="!!drag?.issue" preview />
        <g v-if="activeGuides.length" class="smart-guides" aria-hidden="true">
          <template v-for="guide in activeGuides" :key="`${guide.axis}:${guide.position}`">
            <line v-if="guide.axis === 'x'" :x1="guide.position" :y1="guide.from" :x2="guide.position" :y2="guide.to"
                  vector-effect="non-scaling-stroke" />
            <line v-else :x1="guide.from" :y1="guide.position" :x2="guide.to" :y2="guide.position"
                  vector-effect="non-scaling-stroke" />
            <text :x="guide.axis === 'x' ? guide.position : (guide.from + guide.to) / 2"
                  :y="guide.axis === 'x' ? (guide.from + guide.to) / 2 : guide.position - 6 / rulerScale"
                  :font-size="11 / rulerScale" text-anchor="middle" dominant-baseline="central">{{ guide.label }}</text>
          </template>
        </g>
        <g v-if="clearanceWarnings.length" class="clearance-warnings" aria-hidden="true">
          <template v-for="warn in clearanceWarnings" :key="warn.featureId">
            <rect class="clearance-halo"
                  :x="warn.halo.minX" :y="warn.halo.minZ"
                  :width="warn.halo.maxX - warn.halo.minX" :height="warn.halo.maxZ - warn.halo.minZ"
                  vector-effect="non-scaling-stroke" />
            <line v-if="warn.distance > 0" class="clearance-ray"
                  :x1="warn.from.x" :y1="warn.from.z" :x2="warn.to.x" :y2="warn.to.z"
                  vector-effect="non-scaling-stroke" />
            <text :x="(warn.from.x + warn.to.x) / 2"
                  :y="Math.min(warn.halo.maxZ - 8 / rulerScale, (warn.from.z + warn.to.z) / 2 - 10 / rulerScale)"
                  :font-size="11 / rulerScale" text-anchor="middle" dominant-baseline="central">{{ warn.label }}</text>
          </template>
        </g>
        <g v-if="tableClearanceHint" class="table-clearance-hint" :class="tableClearanceHint.severity" aria-hidden="true">
          <line v-if="tableClearanceHint.distance > 0"
                :x1="tableClearanceHint.from.x" :y1="tableClearanceHint.from.z"
                :x2="tableClearanceHint.to.x" :y2="tableClearanceHint.to.z"
                vector-effect="non-scaling-stroke" />
          <text :x="(tableClearanceHint.from.x + tableClearanceHint.to.x) / 2"
                :y="(tableClearanceHint.from.z + tableClearanceHint.to.z) / 2 - 10 / rulerScale"
                :font-size="11 / rulerScale" text-anchor="middle" dominant-baseline="central">{{ tableClearanceHint.label }}</text>
        </g>
        <rect v-if="frame" :x="frame.bounds.minX" :y="frame.bounds.minZ" :width="frame.bounds.maxX - frame.bounds.minX"
              :height="frame.bounds.maxZ - frame.bounds.minZ" class="selection-frame" :class="{ crossing: frame.crossing }"
              vector-effect="non-scaling-stroke" />
        <g v-if="featureDrawBox" class="feature-draw-preview" aria-hidden="true">
          <rect :x="Math.min(featureDrawBox.x1, featureDrawBox.x2)" :y="Math.min(featureDrawBox.z1, featureDrawBox.z2)"
                :width="Math.max(0.05, Math.abs(featureDrawBox.x2 - featureDrawBox.x1))"
                :height="Math.max(0.05, Math.abs(featureDrawBox.z2 - featureDrawBox.z1))"
                fill="rgba(37, 99, 235, 0.14)" stroke="#2563eb" stroke-width="2" stroke-dasharray="6 4"
                vector-effect="non-scaling-stroke" />
          <text :x="(featureDrawBox.x1 + featureDrawBox.x2) / 2" :y="(featureDrawBox.z1 + featureDrawBox.z2) / 2"
                :font-size="11 / rulerScale" text-anchor="middle" dominant-baseline="central" fill="#1d4ed8">
            {{ (Math.round(Math.abs(featureDrawBox.x2 - featureDrawBox.x1) * 10) / 10).toFixed(1) }} × {{ (Math.round(Math.abs(featureDrawBox.z2 - featureDrawBox.z1) * 10) / 10).toFixed(1) }} m
          </text>
        </g>
        <g v-if="stageSightline && shown" class="sightline-overlay" aria-hidden="true">
          <line v-for="(r, idx) in stageSightline.rays60" :key="`r60-${idx}`"
                class="sightline-60" :x1="r.x1" :y1="r.y1" :x2="r.x2" :y2="r.y2"
                vector-effect="non-scaling-stroke" />
          <line v-for="(r, idx) in stageSightline.rays45" :key="`r45-${idx}`"
                class="sightline-45" :x1="r.x1" :y1="r.y1" :x2="r.x2" :y2="r.y2"
                vector-effect="non-scaling-stroke" />
          <g :transform="`translate(${stageSightline.x} ${stageSightline.z}) rotate(${stageSightline.deg})`">
            <line class="clearance-line"
                  :x1="-stageSightline.halfLineW" :y1="stageSightline.clearanceZ"
                  :x2="stageSightline.halfLineW" :y2="stageSightline.clearanceZ"
                  vector-effect="non-scaling-stroke" />
            <text class="clearance-label" x="0" :y="stageSightline.clearanceZ + 12 / rulerScale"
                  :font-size="10.5 / rulerScale" text-anchor="middle" dominant-baseline="central">建议首排净距 1.8m · ±45°/60° 视线区</text>
            <template v-for="arc in stageSightline.screenArcs" :key="arc.factor">
              <path :class="['screen-arc', arc.kind]" :d="arc.d" vector-effect="non-scaling-stroke" />
              <text class="screen-arc-label" x="0" :y="arc.labelY - 8 / rulerScale"
                    :font-size="10.5 / rulerScale" text-anchor="middle" dominant-baseline="central">{{ arc.label }}</text>
            </template>
          </g>
        </g>
        <g v-if="cameraSightline" class="camera-sightline" :class="{ blocked: cameraSightline.blocked }" aria-hidden="true">
          <line :x1="cameraSightline.x1" :y1="cameraSightline.z1" :x2="cameraSightline.x2" :y2="cameraSightline.z2"
                vector-effect="non-scaling-stroke" />
          <text :x="(cameraSightline.x1 + cameraSightline.x2) / 2"
                :y="(cameraSightline.z1 + cameraSightline.z2) / 2 - 10 / rulerScale"
                :font-size="11 / rulerScale" text-anchor="middle" dominant-baseline="central">{{ cameraSightline.label }}</text>
        </g>
        <VenueCanvasLabels :entities="labelEntities" :display="labelDisplay" :seat-captions="seatCaptions" :pixels-per-world="rulerScale"
          :features="features?.filter(item => !visibleFeatureKinds || visibleFeatureKinds.includes(item.kind))" :selected-feature-id="selectedFeatureId"
          :selected-id="selectedId" :selected-ids="selectedIds" :hovered-id="hoveredId" :view-key="labelViewKey"
          :active="!inactive" :busy="!!drag || !!frame || !!nudgePreview || panning" />
        <text v-if="selectionDimensions" class="selection-dimensions" data-selection-dimensions
              :x="selectionDimensions.x" :y="selectionDimensions.z" :font-size="11 / rulerScale"
              text-anchor="middle" dominant-baseline="central" aria-hidden="true">宽 {{ selectionDimensions.width }} × 深 {{ selectionDimensions.depth }} 米</text>
        <VenueRotationHandle v-if="rotationEntity && rotationPose" :x="rotationPose.x" :z="rotationPose.z"
          :depth="rotationEntity.depth" :rotation-y="rotationPose.rotationY" :pixels-per-world="rulerScale"
          @begin="beginRotation" @step="stepRotation" />
        <g v-if="display ? display.scale : rulers" class="rulers" :font-size="featureLabelSize">
          <!-- 下/右轴避开左上查看工具和右上对象快捷条，不改变绘图区尺寸。 -->
          <g v-for="tick in horizontalTicks" :key="`x${tick.value}`"><path :d="`M${tick.value},${shown.depth} v${featureLabelSize * .4}`" vector-effect="non-scaling-stroke" />
            <text v-if="tick.label" :x="tick.value" :y="shown.depth + featureLabelSize * 1.4" text-anchor="middle">{{ tick.label }}</text></g>
          <g v-for="tick in verticalTicks" :key="`z${tick.value}`"><path :d="`M${shown.width},${tick.value} h${featureLabelSize * .4}`" vector-effect="non-scaling-stroke" />
            <text v-if="tick.label" :x="shown.width + featureLabelSize * .7" :y="tick.value" text-anchor="start" dominant-baseline="central">{{ tick.label }}</text></g>
          <g class="ruler-cursor" aria-hidden="true">
            <line ref="rulerCursorX" visibility="hidden" vector-effect="non-scaling-stroke" />
            <line ref="rulerCursorZ" visibility="hidden" vector-effect="non-scaling-stroke" />
          </g>
        </g>
        <VenueSpatialMarkers :issues="issues ?? []" :stale="!!reportStale" :located-id="locatedIssueId" :label-size="featureLabelSize" />
        <g v-if="measure.result.value" class="measure-line">
          <line :x1="measure.result.value.points[0].x" :y1="measure.result.value.points[0].z"
            :x2="measure.result.value.points[1].x" :y2="measure.result.value.points[1].z" vector-effect="non-scaling-stroke" />
          <circle v-for="(point, index) in measure.result.value.points" :key="index" :cx="point.x" :cy="point.z" :r="featureLabelSize * .3" />
        </g>
        <circle v-if="measure.first.value" :cx="measure.first.value.x" :cy="measure.first.value.z" :r="featureLabelSize * .3" fill="#385dc2" />
        <slot name="svg-overlay" :scale="rulerScale" :zoom="zoom" :room="shown" :bounds="{
          minX: visibleView.x,
          maxX: visibleView.x + visibleView.width,
          minZ: visibleView.z,
          maxZ: visibleView.z + visibleView.depth,
        }" />
      </svg>
      <Teleport :to="toolbarTarget || 'body'" :disabled="!toolbarTarget">
        <div class="canvas-observation" :class="{ hosted: !!toolbarTarget }">
      <div v-if="confirmed && !hideReviewTools && !toolbarTarget" class="review-tools" aria-label="画布查看工具">
        <ElButton size="small" :aria-pressed="display ? display.scale : rulers" @click="toggleRulers">标尺</ElButton>
        <ElButton size="small" aria-label="两点测量" title="两点测量" :aria-pressed="measure.active.value" :disabled="!reviewable" @click="measure.toggle(); stage?.focus()">测量</ElButton>
        <ElButton v-if="measure.result.value" size="small" @click="measure.clear()">清除测量</ElButton>
      </div>
      <div class="viewport-tools">
        <VenueViewportToolbar :compact="!!toolbarTarget" :selecting="!panTool && !measure.active.value" :zoom="zoom" :max-zoom-percent="maxZoomPercent" :disabled="!!drag || !!frame" :can-locate="!!selectedBounds" :pan="panTool"
          @zoom="factor => { viewport.zoomBy(factor); viewport.focus(); }" @fit="jumpToZone()" @locate="viewport.locate"
          @pan="() => { measure.cancel(); viewport.togglePan(); }"
          @select="() => { measure.cancel(); if (panTool) viewport.togglePan(); viewport.focus(); }">
          <template v-if="toolbarTarget && confirmed && !hideReviewTools" #tools>
            <ElButton size="small" :aria-pressed="snapEnabled" :disabled="!editable || !!drag || !!frame"
              aria-label="对齐吸附" title="拖拽与放置时磁吸会场中线、邻近物品中心/边沿及 0.5 米网格"
              @click="snapEnabled = !snapEnabled"><IconMagnet :size="16" aria-hidden="true" />吸附</ElButton>
            <ElButton size="small" :aria-pressed="measure.active.value" :disabled="!reviewable"
              aria-label="两点测量" title="两点测量" @click="() => { if (panTool) viewport.togglePan(); measure.toggle(); stage?.focus(); }"><IconRulerMeasure :size="16" aria-hidden="true" />测量</ElButton>
          </template>
          <template v-else-if="showSeatFocus" #tools>
            <ElButton size="small" :disabled="!!drag || !!frame || !entities?.some(item => item.anchors.length)"
              title="放大查看所有桌席，点击适应全场可返回" @click="focusSeats">聚焦桌席</ElButton>
          </template>
        </VenueViewportToolbar>
      </div>
        </div>
      </Teleport>
      <p v-if="panMode" class="pan-note" role="status">平移画布 · 拖动只改变观察位置 · Esc 返回选择</p>
      <p v-if="nudgePreview" class="nudge-note" role="status">{{ nudgePreview.issue || `键盘微调 ${nudgePreview.step} 米/次 × ${nudgePreview.ticks}；松键保存，Esc取消` }}</p>
      <div v-if="measure.hint.value || measure.result.value" class="measure-note" role="status">
        <span>{{ measure.hint.value || (measure.result.value && measureLabel(measure.result.value)) }}<br>声明米 · 非实测核验，不写草稿历史</span>
        <ElButton v-if="measure.result.value" size="small" @click="measure.clear()">清除测量</ElButton>
      </div>
      <div v-if="$slots.tools" class="canvas-tools"><slot name="tools" /></div>
      <div v-if="frame || drag" class="gesture-note"
           :class="{ blocked: drag?.issue && !drag.issue.startsWith('物品已锁定：'), locked: drag?.issue?.startsWith('物品已锁定：') }"
           role="status">
        {{ frame ? (frame.crossing ? '框选 · 相交即选' : '框选 · 完全包含') : drag?.issue || (drag?.kind === 'rotate' ? '正在旋转 · Shift按15°吸附 · 松手保存，Esc取消' : `${drag?.kind === "copy" ? "正在复制" : "正在移动"} ${drag?.ghosts.length} 件物品 · 松手保存${clearanceWarnings[0] ? ` · ⚠ ${clearanceWarnings[0].label}` : tableClearanceHint ? ` · ↔ ${tableClearanceHint.label}` : ''}`) }}
      </div>
      <!-- 帮助在画布右上角横向展开；已选中物品时收起空闲提示，保留操作帮助入口。 -->
      <div v-if="toolbarTarget && selectable && !inactive && !hideHelp && !locating && !panMode && !measure.active.value
        && !measure.result.value && !frame && !drag && !nudgePreview" class="canvas-help">
        <p v-if="!selectedId && !selectedIds?.length" class="canvas-idle-hint">
          {{ editable ? '单击选择 · 框选多选 · 空格拖动平移' : '只读 · 可选择与定位' }}
        </p>
        <details class="canvas-help-details" @keydown.esc="closeCanvasHelp">
          <summary>操作帮助</summary>
          <div class="canvas-help-body">
            <p>空白拖动框选，Ctrl/⌘＋拖框切换为相交选择。滚轮缩放，空格＋拖动平移。</p>
            <p v-if="editable">拖动物品移动，拖动旋转手柄调整朝向。按住 Shift 以 15° 步进旋转。Ctrl/⌘＋Z 撤销，Esc 取消当前操作。</p>
          </div>
        </details>
      </div>
      <!-- 存在分区要素时，左上角悬浮分区快跳胶囊，方便千人/万人大场按区一键聚焦。 -->
      <div v-if="(toolbarTarget || reviewable) && zoneFeatures.length && !panMode && !measure.hint.value && !measure.result.value"
           class="zone-jump-bar" :class="{ 'below-review-tools': !toolbarTarget }" role="group" aria-label="画布分区快速定位">
        <button v-if="!showSeatFocus" type="button" :aria-pressed="!activeZoneJumpId" @click="jumpToZone()">全场</button>
        <button v-for="zone in zoneFeatures" :key="zone.featureId" type="button"
                :aria-pressed="activeZoneJumpId === zone.featureId"
                :aria-label="`定位分区：${zone.name}`"
                :title="`定位分区：${zone.name}`"
                @click="jumpToZone(zone)">{{ zone.name }}</button>
      </div>
      <VenueCursorHud v-if="(toolbarTarget || reviewable) && shown" :svg="svg" :room-width="shown.width" :room-depth="shown.depth"
                      :enabled="!inactive && !panMode" :with-bottom-tools="!!$slots.tools" :above-viewport-tools="!toolbarTarget" />
      <!-- 大场鸟瞰小地图悬浮在右下角，候选确认或手势进行时自动避让。 -->
      <VenueMinimap v-if="toolbarTarget && shown && !inactive && !hideHelp && !measure.active.value && !frame && !drag"
                    :class="{ 'with-bottom-tools': !!$slots.tools, 'with-rulers': (display ? display.scale : rulers) && !$slots.tools }"
                    :room-width="shown.width" :room-depth="shown.depth" :viewport="viewport.view.value"
                    :entities="drawnEntities" :features="features?.filter(f => !visibleFeatureKinds || visibleFeatureKinds.includes(f.kind))"
                    :selected-ids="selectedIds?.length ? selectedIds : (selectedId ? [selectedId] : [])"
                    :open="minimapOpen" :disabled="!!drag || !!frame"
                    @toggle="minimapUserOpen = $event"
                    @navigate="(x, z) => viewport.panTo(x, z)"
                    @fit="viewport.fit" />
      <div v-if="objectContext" ref="objectContextRoot" class="object-context"
           :style="{ left: `${objectContext.x}px`, top: `${objectContext.y}px` }"
           @focusout="objectContextFocusout" @keydown="objectContextKey">
        <slot name="object-context" :close="() => closeObjectContext(true)" />
      </div>
      <p v-if="!toolbarTarget" class="room-caption">{{ candidate || meeting || featurePreview ? '预览 · 尚未保存' : '已确认平面' }} · {{ shown.name }} · {{ shown.width }} × {{ shown.depth }} 米</p>
    </template>
    <div v-else class="empty">
      <slot name="empty">
        <strong>从一个有尺寸的房间开始</strong>
        <p>新建房间或打开已有草稿，平面将在这里显示。</p>
      </slot>
    </div>
  </section>
</template>

<style scoped>
.room-canvas { position:relative; display:grid; grid-template-rows:minmax(0,1fr); flex:1; min-height:360px; padding:0; background:#f3f6fb radial-gradient(#cfd9e8 1px, transparent 1px); background-size:18px 18px; color:#485770; border:1px solid #dce5f2; border-radius:14px; box-shadow:0 8px 24px rgba(15, 23, 42, 0.06); overflow:hidden; }
.room-canvas > svg { display:block; width:100%; height:100%; min-height:0; }
[data-room-floor] { filter:drop-shadow(0 8px 24px rgba(15, 23, 42, 0.08)); }
.room-canvas svg.locating { cursor:crosshair; }
.room-canvas svg.pan-mode, .room-canvas svg.pan-mode :deep(*) { cursor:grab; }
.room-canvas svg.panning, .room-canvas svg.panning :deep(*) { cursor:grabbing; }
.canvas-observation.hosted { display:flex; flex:none; align-items:center; gap:4px; }
.canvas-observation.hosted :deep(.venue-viewport-toolbar) { flex-wrap:nowrap; border:0; padding:0; }
.canvas-observation.hosted .review-tools,.canvas-observation.hosted .viewport-tools { position:static; inset:auto; border:0; padding:0; background:transparent; max-width:none; }
.viewport-tools { position:absolute; inset:auto auto 44px 12px; max-width:calc(100% - 24px); }
.pan-note { position:absolute; inset:56px auto auto 12px; padding:6px 10px; background:rgba(255,255,255,0.94); backdrop-filter:blur(8px); border:1px solid #b8c8eb; border-radius:10px; pointer-events:none; font-size:12px; box-shadow:0 4px 14px rgba(15, 23, 42, 0.08); }
/* 选中快捷条沉底居中悬浮，避免遮挡右上房间标尺并贴合 Floating CAD Dock 视觉。 */
.canvas-tools { position:absolute; z-index:8; inset:auto auto 12px 50%; transform:translateX(-50%); width:max-content; max-width:calc(100% - 24px); display:flex; flex-wrap:wrap; justify-content:center; gap:6px; background:rgba(255,255,255,0.92); backdrop-filter:blur(10px); padding:5px 8px; border:1px solid #dce5f2; border-radius:14px; box-shadow:0 8px 24px rgba(15, 23, 42, 0.1); }
.canvas-tools :deep(.el-button + .el-button) { margin-left:0; }
.review-tools { position:absolute; inset:12px auto auto 12px; display:flex; gap:6px; padding:4px; background:#fff; border:1px solid #dbe2ee; border-radius:10px; }
.review-tools :deep(.el-button + .el-button) { margin-left:0; }
/* 测量提示可能盖住首个取点，文本区域让点击穿透，只有清除按钮接收操作。 */
.measure-note :deep(button) { pointer-events:auto; }
.measure-note { position:absolute; inset:56px auto auto 12px; width:max-content; max-width:calc(100% - 24px); display:flex; align-items:center; gap:10px; padding:6px 10px; background:rgba(255,255,255,0.94); backdrop-filter:blur(8px); border:1px solid #b8c8eb; border-radius:10px; font-size:12px; pointer-events:none; box-shadow:0 4px 14px rgba(15, 23, 42, 0.08); }
.rulers { fill:#52617b; pointer-events:none; }.rulers path { stroke:#76849a; stroke-width:1; }
.ruler-cursor line { stroke:#1769ed; stroke-width:2; }
.measure-line { pointer-events:none; }.measure-line line { stroke:#385dc2; stroke-width:2; }.measure-line circle { fill:#385dc2; }
.selection-frame { fill:#5568dc20; stroke:#4359bc; stroke-width:1.5; pointer-events:none; }
.selection-frame.crossing { stroke-dasharray:5 3; }
.smart-guides { pointer-events:none; }
.smart-guides line { stroke:#0284c7; stroke-width:1.4; stroke-dasharray:5 3; }
.smart-guides text { fill:#0369a1; stroke:#ffffff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:600; }
.clearance-warnings { pointer-events:none; }
.clearance-halo { fill:rgba(245, 158, 11, 0.10); stroke:#d97706; stroke-width:1.4; stroke-dasharray:5 3; }
.clearance-ray { stroke:#d97706; stroke-width:1.6; stroke-dasharray:4 2; }
.clearance-warnings text { fill:#b45309; stroke:#ffffff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:600; }
.table-clearance-hint { pointer-events:none; }
.table-clearance-hint line { stroke-width:1.6; stroke-dasharray:4 2; }
.table-clearance-hint.tight line { stroke:#dc2626; }
.table-clearance-hint.tight text { fill:#b91c1c; stroke:#ffffff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:600; }
.table-clearance-hint.service line { stroke:#0284c7; }
.table-clearance-hint.service text { fill:#0369a1; stroke:#ffffff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:600; }
.gesture-note { position:absolute; inset:auto auto 72px 16px; padding:6px 10px; border:1px solid #b7c2f0; border-radius:10px; background:rgba(255,255,255,0.94); backdrop-filter:blur(8px); pointer-events:none; box-shadow:0 4px 14px rgba(15, 23, 42, 0.08); }
.gesture-note.blocked { color:#9d2e3d; border-color:#dca7af; }
.gesture-note.locked { color:#925812; border-color:#f0cf90; background:rgba(255, 251, 235, 0.96); }
.nudge-note { position:absolute; inset:auto 12px 72px; padding:6px 10px; background:rgba(255,255,255,0.94); backdrop-filter:blur(8px); border:1px solid #b7c2f0; border-radius:10px; font-size:12px; pointer-events:none; box-shadow:0 4px 14px rgba(15, 23, 42, 0.08); }
.nudge-invalid :deep(g) { fill:#fbe6e8; stroke:#a52a3b; }
.selection-dimensions { fill:#196b64; stroke:#f7fbff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:600; pointer-events:none; }
.sightline-overlay { pointer-events:none; }
.sightline-45 { stroke:#0ea5e9; stroke-width:1.1; stroke-dasharray:5 4; opacity:0.55; }
.sightline-60 { stroke:#94a3b8; stroke-width:1; stroke-dasharray:3 4; opacity:0.45; }
.clearance-line { stroke:#0284c7; stroke-width:1.25; stroke-dasharray:6 3; opacity:0.75; }
.clearance-label { fill:#0369a1; stroke:#f7fbff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:500; }
.screen-arc { fill:none; stroke-width:1.3; stroke-dasharray:5 4; }
.screen-arc.near { stroke:#f59e0b; opacity:0.85; }
.screen-arc.far { stroke:#10b981; opacity:0.8; }
.screen-arc-label { fill:#0f766e; stroke:#f7fbff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:600; }
.camera-sightline { pointer-events:none; }
.camera-sightline line { stroke:#6366f1; stroke-width:1.6; stroke-dasharray:6 3; }
.camera-sightline text { fill:#4338ca; stroke:#ffffff; stroke-width:3; vector-effect:non-scaling-stroke; paint-order:stroke; font-weight:600; }
.camera-sightline.blocked line { stroke:#dc2626; }
.camera-sightline.blocked text { fill:#b91c1c; }
.unpreviewed-pose { opacity:.38; pointer-events:none; }
/* 辅助说明锚定在右上角并横向排布，避开底部选中工具条并降低高度占用。 */
.canvas-help { position:absolute; top:10px; right:12px; left:auto; display:flex; flex-wrap:wrap; align-items:flex-start; justify-content:flex-end; gap:6px; pointer-events:none; }
.canvas-help-details { max-width:min(420px, 100%); z-index:2; border:1px solid #d4e2f6; border-radius:10px; background:rgba(247,251,255,0.92); backdrop-filter:blur(8px); color:#52617b; font-size:11px; pointer-events:auto; box-shadow:0 4px 14px rgba(15, 23, 42, 0.06); }
.canvas-help-details summary { padding:4px 9px; cursor:pointer; }
.canvas-help-body { padding:2px 10px 9px; }
.canvas-help-body p { margin:0; }
.canvas-help-body p + p { margin-top:6px; }
.canvas-idle-hint { margin:0; padding:4px 9px; border:1px solid #d4e2f6; border-radius:10px; background:rgba(247,251,255,0.92); backdrop-filter:blur(8px); color:#52617b; font-size:11px; line-height:1.5; pointer-events:none; }
.zone-jump-bar { position:absolute; z-index:7; top:10px; left:12px; max-width:min(360px, 55%); display:flex; align-items:center; gap:4px; overflow-x:auto; padding:4px; border:1px solid #dce5f2; border-radius:10px; background:rgba(255,255,255,0.92); backdrop-filter:blur(8px); box-shadow:0 4px 14px rgba(15, 23, 42, 0.06); }
.zone-jump-bar.below-review-tools { top:58px; }
.zone-jump-bar button { flex-shrink:0; max-width:110px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; height:24px; padding:0 8px; border:0; border-radius:6px; background:transparent; color:#415372; font-size:11px; font-weight:500; cursor:pointer; }
.zone-jump-bar button:hover { background:#edf3ff; color:var(--blue, #1769ed); }
.zone-jump-bar button[aria-pressed="true"] { background:#eef5ff; color:var(--blue, #1769ed); font-weight:600; }
.venue-minimap.with-bottom-tools { bottom:58px; }
.venue-minimap.with-rulers { bottom:32px; }
.object-context { position:absolute; z-index:12; width:176px; max-width:calc(100% - 8px); max-height:calc(100% - 8px); overflow:auto; padding:5px; border:1px solid #dbe3ef; border-radius:6px; background:#fff; box-shadow:0 6px 18px #17233d12; }
/*
 * 整场会议的拟新增物品沿用原型较淡的候选层级，保留虚线边界。
 * 原位复用设备仍以确认字形绘制，单件候选和手势反馈沿用各自样式。
 */
.room-canvas :deep([data-meeting-ghost].reviewCandidate) { fill:#eef2f7; opacity:.65; }
.room-caption { position:absolute; bottom:8px; left:12px; right:12px; margin:0; text-align:center; pointer-events:none; }
.room-coordinates { fill:#52617b; }
.candidate { stroke:#4f5ecd; stroke-dasharray:6 4; }
.empty { place-self:center; text-align:center; }
.empty p { margin-top:8px; }
</style>
