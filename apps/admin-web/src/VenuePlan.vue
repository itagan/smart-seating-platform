<script setup lang="ts">
import {recordVenuePhase} from "./venue-performance";
import {isNudgeKey,nudgeEdit,type KeyNudge} from './venue-keyboard';
import RoomObjectGlyph from "./RoomObjectGlyph.vue";
import {objectVisible,featureVisible,type VenueLayers} from './venue-layers';
import {pickVenueObject,MIN_HIT_WIDTH_PX} from "./venue-hit";
import {BoundsIndex} from "./room-spatial-index";
import {DISPLAY_POLICY,visibleLabelKeys,gridStep,viewportCull,type CanvasDisplay,type LabelBox} from "./venue-display";
import {rulerTicks} from "./venue-ruler";
import {pointDistance, validPoint, measureLabel, sizeLabel, isMeasureCurrent, type MeasureState} from "./venue-measure";
import {
  ref,
  useId,
  computed,
  shallowRef,
  watch,
  onMounted,
  onBeforeUnmount,
  nextTick,
} from "vue";
import {
  IconHandStop,
  IconPointer,
  IconZoomIn,
  IconZoomOut,
  IconFocusCentered,
  IconRotateClockwise,
  IconRotate2,
  IconRuler,
} from "@tabler/icons-vue";
import {deriveVenueSpaceMarkers} from "./venue-space-review";
import { worldPoint, type ObjectCommand } from "./room-objects";
import type {
  Room,
  RoomState,
  RoomObject,
  SpaceFeature,
  SpaceCheckReport,
} from "./room-core";
import {
  screenPoint,
  fitViewport,
  zoomViewport,
  focusViewport,
  transformFromPointer,
  placeCommand,
  projectEdit,
  type Point,
  type Matrix,
  type Viewport,
  type VenueEdit,
  type Placement,
} from "./venue-editing";
import {
  beginGesture,
  updateGesture,
  finishGesture,
  computeSnapGuides,
  marqueeSelect,
  MARQUEE_MIN_DRAG_PX,
  SNAP_TOLERANCE_PX,
  worldSnapThreshold,
  type VenueGesture,
  type SnapGuide,
  type MarqueeMode,
} from "./venue-gesture";
const gridId = `venue-grid-${useId()}`;
const props = defineProps<{
  room: Room;
  state: RoomState;
  objects: readonly RoomObject[];
  features?: readonly SpaceFeature[];
  report?: SpaceCheckReport;
  locatedIssueKey?: string;
  selected: string;
  selectedIds: readonly string[];
  canEdit: boolean;
  busy: boolean;
  activityId: string;
  workspaceRevision: number;
  placement: Placement | null;
  visible: boolean;
  display:CanvasDisplay;layers:VenueLayers;interactionReason?:string;
  viewport?: Viewport | null;
  contextEditable?: boolean;
  /** 面板/键盘/布局产生的候选对象（RoomEditor previewObjectIds）；与画布手势预览合并出虚线样式。 */
  previewIds?: readonly string[];
  /** 属性面板位姿草稿的幽灵投影（venue-ghost 纯视觉层，不参与命中/吸附/检查）。 */
  ghost?: RoomObject | null;
}>();
const emit = defineEmits<{
  select: [string];
  reveal: [];
  "select-many": [string[]];
  viewport: [Viewport];
  commit: [VenueEdit, Placement?];
  busy: [boolean];
  "placement-end": [];
  message: [string];
  "context-action": [{ action: string; entityId: string }];
}>();
const svg = ref<SVGSVGElement>(),
  host = ref<HTMLElement>(),
  tool = ref("select"),
  space = ref(false),
  view = ref(
    props.viewport
      ? { ...props.viewport }
      : fitViewport(props.room.width, props.room.depth),
  );
watch(view, (v) => emit("viewport", { ...v }));
const fit = computed(() => fitViewport(props.room.width, props.room.depth));
const pixels = ref({ width: 1, height: 1 });
const labelSize = computed(
  () =>
    Math.max(
      view.value.width / pixels.value.width,
      view.value.depth / pixels.value.height,
    ) * 11,
);
const hovered=ref('');
const gridSize=computed(()=>gridStep(labelSize.value/11));
// 房间刻度：沿顶边/左边每 1 米一档，主刻度按网格步距标注米数；仅显示，不改几何。
const axisTicks=computed(()=>{
  if(!props.display.scale)return [];
  const step=gridSize.value,out:{axis:'x'|'z';v:number;major:boolean;label?:string}[]=[];
  const add=(axis:'x'|'z',span:number)=>{
    for(let v=0;v<=span+1e-9;v+=1){
      const major=Math.abs(v/step-Math.round(v/step))<1e-6;
      out.push({axis,v:Math.round(v*1000)/1000,major,label:major?String(Math.round(v*10)/10):undefined});
    }
    if(Math.abs(span-Math.round(span))>1e-9)out.push({axis,v:Math.round(span*1000)/1000,major:true,label:String(Math.round(span*10)/10)});
  };
  add('x',props.room.width);
  add('z',props.room.depth);
  return out;
});
let labelsFrame=0;
const labelBounds=new Map<string,{x:number;y:number;width:number;height:number}>();
let labelsDeferred=false;
function layoutLabels(){
 labelsFrame=0;if(!svg.value||!props.visible)return;
 // 拖拽/平移/微调进行中推迟全量标签重排（455+ 文本逐帧重排是画布卡顿主源），结束补算一次。
 if(drag.value||marquee.value||nudge.value){labelsDeferred=true;return;}
 const root=svg.value,ctm=root.getScreenCTM();if(!ctm)return;
 const start=performance.now(),scale=Math.hypot(ctm.a,ctm.b),area=root.getBoundingClientRect(),entities=new Map(live.value.map(o=>[o.entityId,o.entity!]));
 const texts=Array.from(root.querySelectorAll<SVGTextElement>('text[data-label-key]')),boxes:LabelBox[]=[];
 for(const text of texts){
  if(text.closest('[data-layer-hidden="true"]'))continue;
  const kind=text.dataset.labelKind!,mode=kind==='seat'?props.display.seats:props.display.names;
  if(mode==='hidden')continue;
  const group=text.closest<SVGGElement>('[data-entity-id]'),id=group?.dataset.entityId||'',entity=entities.get(id),feature=text.closest<SVGGElement>('[data-feature-id]');
  const preferred=id===props.selected||id===hovered.value;
  if(mode==='auto'&&entity&&!preferred&&entity.width*scale<(kind==='seat'?DISPLAY_POLICY.seatMinWidthPx:DISPLAY_POLICY.nameMinWidthPx))continue;
 const x=Number(text.getAttribute('x')||0),z=Number(text.getAttribute('y')||0),point=entity?worldPoint(entity,x,z):{x,z};
 // 归一化缓存：bbox 随字号（=labelSize）线性缩放，按文本内容缓存单位尺寸，缩放不再反复 getBBox。
 const key=text.textContent||'';
 let norm=labelBounds.get(key);
 if(!norm){const b=text.getBBox(),size=labelSize.value||1;norm={x:(b.x-x)/size,y:(b.y-z)/size,width:b.width/size,height:b.height/size};labelBounds.set(key,norm);}
 const ls=labelSize.value,px=ctm.a*point.x+ctm.c*point.z+ctm.e,py=ctm.b*point.x+ctm.d*point.z+ctm.f;
 boxes.push({key:text.dataset.labelKey!,x:px+norm.x*ls*scale,y:py+norm.y*ls*scale,width:norm.width*ls*scale,height:norm.height*ls*scale,priority:id===props.selected?0:id===hovered.value?1:props.selectedIds.includes(id)?2:feature?3:4,full:mode==='full'});
 }
 const visible=visibleLabelKeys(boxes,{x:area.x+2,y:area.y+2,width:Math.max(0,area.width-4),height:Math.max(0,area.height-4)});
 for(const text of texts){const shown=visible.has(text.dataset.labelKey!);text.style.visibility=shown?'visible':'hidden';text.dataset.labelVisible=String(shown);text.setAttribute('aria-hidden',String(!shown));}
 root.dataset.visibleLabels=String(visible.size);root.dataset.displayPolicy=DISPLAY_POLICY.version;
 if(labelBounds.size>DISPLAY_POLICY.boundsCacheLimit)labelBounds.clear();
 recordVenuePhase('2d-label-layout',start);
}
function scheduleLabels(){if(!labelsFrame&&props.visible)labelsFrame=requestAnimationFrame(layoutLabels);}
function flushDeferredLabels(){if(labelsDeferred){labelsDeferred=false;scheduleLabels();}}

const zoom = computed(() =>
  Math.round((fit.value.width / view.value.width) * 100),
);
const selected = computed(() =>
  props.objects.find((o) => o.entityId === props.selected),
);
const selectedSet=computed(()=>new Set(props.selectedIds));
const occupiedSet=computed(()=>new Set(props.state.assignments.map(a=>a.seatId)));
const selectedObjects = computed(() =>
  props.objects.filter((o) => selectedSet.value.has(o.entityId)),
);
const gesturePreviewIds = computed(() => {
  const c = temporary.value;
  if (!c) return new Set<string>();
  return new Set(
    c.type === "CreateObject"
      ? [c.object.entityId]
      : c.type === "CreateVenueLayout"
        ? c.objects.map(o => o.entityId)
      : c.type === "CopyObject"
        ? [c.newId]
      : c.type === "BatchTransformObject"
        ? c.moves.map((m) => m.entityId)
        : c.type === "BatchDeleteObjects"
          ? c.entityIds
          : c.type === "PasteObjects"
            ? c.items.map((i) => i.newId)
            : c.type === "ArrangeObjects"
              ? [c.entityId, ...c.newIds]
              : [c.entityId],
  );
});
// 合并宿主级候选（面板添加/键盘粘贴/标准布局等 prepareObject 产生的候选）与画布手势预览，
// 使 2D 虚线样式与 3D 候选色调一致。
const previewIds = computed(() => {
  const merged = new Set(gesturePreviewIds.value);
  for (const id of props.previewIds || []) merged.add(id);
  return merged;
});
const batchDelta = computed(() => {
  const c = temporary.value;
  if (c?.type !== "BatchTransformObject" || !c.moves.length) return null;
  const first = c.moves[0],
    before = props.objects.find((o) => o.entityId === first.entityId)?.entity;
  return before
    ? { dx: first.x - before.x, dz: first.z - before.z, count: c.moves.length }
    : null;
});
const featureVisual = {
  ZONE: { fill: "#dff0ff", stroke: "#5f8fb4", label: "分区" },
  ENTRANCE: { fill: "#e8f7ee", stroke: "#16835b", label: "入口" },
  COLUMN: { fill: "#d8dce5", stroke: "#5b6473", label: "柱体" },
  NO_PLACEMENT: { fill: "#ffe9ec", stroke: "#c83242", label: "禁放" },
  CHANNEL: { fill: "#fff6dd", stroke: "#b7791f", label: "通道" },
} as const;
const spaceMarkers = computed(() => deriveVenueSpaceMarkers(props.report,props.state.revision,props.locatedIssueKey||''));
// 检查标记叉线臂长随缩放换算（约 8 屏幕像素），与 CSS 中的标记半径保持屏幕恒定。
const markerArm = computed(() => (labelSize.value / 11) * 8);
// 刻度线长/文字偏移随缩放换算（世界单位 = 屏幕像素 × 米/px）。
const pxWorld = computed(() => labelSize.value / 11);
const nudge=shallowRef<KeyNudge|null>(null);
let nudgeSize={width:0,height:0};
const drag = shallowRef<VenueGesture | null>(null),
  temporary = shallowRef<ObjectCommand | null>(null),
  snapLines = ref<readonly SnapGuide[]>([]),
  placementPoint = ref<Point | null>(null);
// 最近一次指针的世界坐标（画布内）；粘贴锚点与标尺坐标读数共用，离开画布清空。
const pointerWorld = ref<Point | null>(null);
// 完整标尺条：屏幕空间覆盖层。世界→屏幕映射按 viewBox 与 preserveAspectRatio="xMidYMid meet"
// 推导（取宽高缩放较小者并居中补边），仅显示，不改几何或业务口径。
const rulerScale = computed(
  () => Math.min(pixels.value.width / view.value.width, pixels.value.height / view.value.depth),
);
const rulerOffsetX = computed(() => (pixels.value.width - view.value.width * rulerScale.value) / 2);
const rulerOffsetY = computed(() => (pixels.value.height - view.value.depth * rulerScale.value) / 2);
const rulerHTicks = computed(() =>
  props.display.scale ? rulerTicks(view.value.x, view.value.x + view.value.width, rulerScale.value) : [],
);
const rulerVTicks = computed(() =>
  props.display.scale ? rulerTicks(view.value.z, view.value.z + view.value.depth, rulerScale.value) : [],
);
const rulerX = (value: number) => rulerOffsetX.value + (value - view.value.x) * rulerScale.value;
const rulerY = (value: number) => rulerOffsetY.value + (value - view.value.z) * rulerScale.value;
// 两点测量（UX136/137）：纯视觉标注，不写历史、不产生候选、不参与命中/吸附/检查。
// 只存在于取点时的修订；几何修订变化（含撤销/重做）后清除且不回活。
const measureHover = ref<Point | null>(null);
const measureFirst = ref<Point | null>(null);
const measure = ref<MeasureState | null>(null);
watch(() => props.state.revision, rev => {
  if (measure.value && !isMeasureCurrent(measure.value, rev)) {
    measure.value = null;measureFirst.value = null;
    emit('message', '几何修订已变化，测量已清除。');
  }
});
const measurePreview = computed(() => {
  if (!(tool.value === 'measure' && measureFirst.value && measureHover.value && validPoint(measureHover.value))) return null;
  return { from: measureFirst.value, to: measureHover.value, distance: pointDistance(measureFirst.value, measureHover.value) };
});
const measureDisplay = computed(() => (tool.value === 'measure' && isMeasureCurrent(measure.value, props.state.revision)) ? measure.value : null);
const sizeLabelText = computed(() => {
  const o = selected.value;
  if (!(props.selectedIds.length === 1 && o?.entity)) return '';
  return sizeLabel(o.entity.width, o.entity.depth);
});
const cursorReadout = computed(() => {
  const p = pointerWorld.value;
  if (!props.display.scale) return "";
  return p ? `X ${p.x.toFixed(3)} / Z ${p.z.toFixed(3)} 米` : "X — / Z —";
});
// UI-07 定案：多选中单击（无位移）已选对象收敛为该对象单选；拖动仍整组移动。
let manyClickId: string | null = null;
const placementLabel = computed(() => {
  const placement = props.placement;
  if (!placement) return "";
  if (placement.type === "copy") {
    const name = props.objects.find(o => o.entityId === placement.entityId)?.entity?.name;
    return `复制${name ? `“${name}”` : "对象"}`;
  }
  return placement.kind;
});
let placementFence: {
  activityId: string;
  workspaceRevision: number;
  revision: number;
} | null = null;
const active = computed(() => !!drag.value || !!nudge.value || !!props.placement);
watch(active, (b) => emit("busy", b), { immediate: true });
const live = computed(() =>
  temporary.value ? projectEdit(props.state, temporary.value) : props.objects,
);
// 视口剔除（路线图第 3 轮候选①）：仅渲染与当前视口（含 25% 余量）相交的对象，
// 缩放态大场景 DOM 成本大幅下降；命中、框选、统计与标签可见性仍走完整 live 集合，
// fit 全景下全部可见、收益≈0（登记口径）。
const renderedLive = computed(() => viewportCull(live.value, view.value));
// 空间索引（路线图第 3 轮候选③）：命中与框选先走宽相位查询再做既有精确判定；
// 200 档收益有限，主要为第 6 轮 5k/10k 规模门禁建立基础设施。查询保持输入顺序。
const liveIndex = computed(() => new BoundsIndex(live.value, o => ({minX:o.minX,maxX:o.maxX,minZ:o.minZ,maxZ:o.maxZ})));
const pickable=computed(()=>live.value.filter(o=>objectVisible(o,props.layers)));
watch(()=>props.layers,()=>{hovered.value='';cancelInteraction(false,'layer-change');});
const boundsError = computed(
  () =>
    !!temporary.value &&
    live.value.some(
      (o) =>
        o.minX < 0 ||
        o.minZ < 0 ||
        o.maxX > props.room.width ||
        o.maxZ > props.room.depth ||
        o.topY > props.room.height,
    ),
);
const handle = computed(() => {
  const o = live.value.find((o) => o.entityId === props.selected);
  return o?.entity ? worldPoint(o.entity, 0, -o.entity.depth / 2 - labelSize.value / 11 * 24) : null;
});
const marquee = shallowRef<{
  pointerId: number;
  from: Point;
  to: Point;
  fromClient: { x: number; y: number };
} | null>(null);
const marqueeRect = computed(() => marquee.value ? {
  x: Math.min(marquee.value.from.x, marquee.value.to.x),
  z: Math.min(marquee.value.from.z, marquee.value.to.z),
  width: Math.abs(marquee.value.to.x - marquee.value.from.x),
  depth: Math.abs(marquee.value.to.z - marquee.value.from.z),
} : null);
function matrix() {
  const m = svg.value?.getScreenCTM();
  if (!m) throw Error("画布暂不可定位");
  return { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f };
}
function point(e: PointerEvent | WheelEvent) {
  return screenPoint(matrix(), e.clientX, e.clientY);
}
function release() {
  const d = drag.value;
  const marqueePointer = marquee.value?.pointerId;
  drag.value = null;
  nudge.value = null;
  marquee.value = null;
  temporary.value = null;
  manyClickId = null;
  for (const id of [d?.start.pointerId, marqueePointer])
    if (id !== undefined && svg.value?.hasPointerCapture(id))
      svg.value.releasePointerCapture(id);
  flushDeferredLabels();
}
function cancelInteraction(message = true, reason = "external") {
  const has = !!drag.value || !!nudge.value || !!props.placement || !!marquee.value;
  release();
  placementPoint.value = null;
  snapLines.value = [];
  if (props.placement) emit("placement-end");
  if(has)recordVenuePhase("gesture-cancel",performance.now(),{reason});
  if (has && message) emit("message", "已结束本次手势；已确认对象保留，未提交影像已丢弃。");
  return has;
}
function suspendInteraction() {
  release();
  placementPoint.value = null;
  space.value = false;
}
defineExpose({ exitMeasure, fitReviewBounds, restoreViewport, cancelInteraction, suspendInteraction, step, locate, pointerPoint: () => pointerWorld.value, locateBounds:(bounds:Pick<RoomObject,"minX"|"maxX"|"minZ"|"maxZ">)=>{suspendInteraction();view.value=focusViewport(fit.value,bounds);focusCanvas();}, locatePoint: (x: number, z: number) => { suspendInteraction(); view.value = { ...view.value, x: x - view.value.width / 2, z: z - view.value.depth / 2 }; } });
function focusCanvas() {
  svg.value?.focus({ preventScroll: true });
}
function chooseTool(value: string) {
  cancelInteraction(false);
  if (value !== 'measure') measureFirst.value = null; // 未完成取点清除；已完成测量保留为标注
  tool.value = value;
  focusCanvas();
}
function exitMeasure() {
  if (!props.visible || tool.value !== 'measure') return false;
  measureFirst.value = measureHover.value = null;
  measure.value = null;
  chooseTool('select');
  emit('message', '测量已退出。');
  return true;
}
function fitReviewBounds(bounds: Pick<RoomObject, 'minX'|'maxX'|'minZ'|'maxZ'>, overlay: DOMRect) {
  const rect = svg.value?.getBoundingClientRect();
  if (!rect?.width || !rect.height) return;
  const top = rect.top + 16, bottom = Math.min(rect.bottom - 16, overlay.top - 12);
  const available = Math.max(rect.height * .35, bottom - top);
  const scale = Math.max((bounds.maxX - bounds.minX + 1.6) / Math.max(1, rect.width - 32),
    (bounds.maxZ - bounds.minZ + 1.6) / available, fit.value.width / (rect.width * 8));
  const width = rect.width * scale, depth = rect.height * scale;
  suspendInteraction();
  const previous = view.value;
  view.value = {
    width, depth,
    x: (bounds.minX + bounds.maxX - width) / 2,
    z: (bounds.minZ + bounds.maxZ) / 2 - (top - rect.top + available / 2) * scale,
  };
  return previous;
}
function restoreViewport(previous: Viewport) {
  view.value = { ...previous };
}
function reset() {
  suspendInteraction();
  view.value = { ...fit.value };
  focusCanvas();
}
function locate() {
  if (!selected.value) return;
  if(!objectVisible(selected.value,props.layers)){emit("reveal");return;}
  suspendInteraction();
  view.value = focusViewport(fit.value, selected.value);
  focusCanvas();
}
function zoomBy(factor: number, anchor?: Point) {
  if (drag.value) return;
  view.value = zoomViewport(
    view.value,
    fit.value,
    anchor || {
      x: view.value.x + view.value.width / 2,
      z: view.value.z + view.value.depth / 2,
    },
    factor,
  );
}
async function wheel(e: WheelEvent) {
  e.preventDefault();
  if (drag.value) return;
  zoomBy(Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.002), point(e));
  await nextTick();
  showPlacement(e);
}
function showPlacement(e: PointerEvent | WheelEvent) {
  if (!svg.value?.isConnected || !props.placement || props.busy || !props.canEdit) return;
  placementPoint.value = point(e);
  temporary.value = placeCommand(
    props.state,
    props.placement,
    placementPoint.value,
  );
}
function hitAt(e:PointerEvent){
  const m=matrix(),p=point(e),ppw=Math.hypot(m.a,m.b);
  const r=Number.isFinite(ppw)&&ppw>0?MIN_HIT_WIDTH_PX/2/ppw+.01:.01;
  const candidates=liveIndex.value.query({minX:p.x-r,maxX:p.x+r,minZ:p.z-r,maxZ:p.z+r}).filter(o=>objectVisible(o,props.layers));
  return pickVenueObject(candidates,p,ppw,props.selected);
}
function startPicked(e:PointerEvent){start(e,props.placement||tool.value==='pan'||space.value||e.button===1?undefined:hitAt(e));}
const hoverObject=computed(()=>live.value.find(o=>o.entityId===hovered.value));
const pointerHint=computed(()=>props.busy?'待处理预览 · 先确认、取消或处理错误':props.interactionReason?props.interactionReason:tool.value==='measure'?(measureFirst.value?'测量 · 单击设终点 · Esc 退出':'测量 · 单击设起点 · Esc 退出'):!props.canEdit?'只读 · 可选择与定位':tool.value==='pan'||space.value?'平移 · 拖动画布':hoverObject.value?.entity?.locked?'布局锁定 · 可选择与定位':hoverObject.value?(props.selectedIds.length>1&&selectedSet.value.has(hoverObject.value.entityId)?'拖动整体移动 · 单击收敛为单选 · 对齐吸附':'拖动移动 · Ctrl/⌘＋拖动复制 · 对齐吸附 · Alt临时关闭'):'单击选择 · 框选多选 · 空格拖动平移');
function start(e: PointerEvent, id?: string, rotate = false) {
  if(nudge.value)cancelInteraction(true,'pointer-start');
  if (drag.value || e.button > 1) return;
  if (tool.value === 'measure') {
    // 测量取点：只读取位，不选择、不拖拽、不受候选阻断（纯视觉工具）。
    if (e.button > 0) return;
    e.preventDefault();focusCanvas();
    const p = point(e);
    if (!validPoint(p)) return;
    if (!measureFirst.value) {
      measureFirst.value = p;
      emit('message', '测量：已设起点，单击设终点；Esc 退出。');
    } else {
      const distance = pointDistance(measureFirst.value, p);
      if (!Number.isFinite(distance)) { emit('message', '测量取点无效，请重试。'); return; }
      measure.value = { revision: props.state.revision, points: [measureFirst.value, p], distance };
      measureFirst.value = null;
      emit('message', `${measureLabel(measure.value)} · 修订 ${props.state.revision}；几何修订后清除，Esc 退出。`);
    }
    return;
  }
  const pan = e.button === 1 || space.value || tool.value === "pan";
  if (!pan && props.busy) return;
  e.preventDefault();
  focusCanvas();
  const o = id ? props.objects.find((o) => o.entityId === id) : undefined;
  if (!pan && !props.placement && o) {
    // Ctrl/⌘＋拖动 = 复制拖动（新身份副本随指针移动，松手提交）；Alt 保留吸附旁路语义。
    const copyDrag = (e.ctrlKey || e.metaKey) && !e.shiftKey && props.canEdit && !props.busy && !!o.entity && !o.entity.locked;
    if (!copyDrag && (e.shiftKey || e.metaKey || e.ctrlKey)) {
      const next = selectedSet.value.has(o.entityId)
        ? props.selectedIds.filter((n) => n !== o.entityId)
        : [...props.selectedIds, o.entityId];
      emit("select-many", next);
      return;
    }
    if (copyDrag) {
      manyClickId = null;
      drag.value = beginGesture(
        { mode: "drag-copy", source: o, state: props.state, newId: crypto.randomUUID() },
        e,
        matrix(),
        view.value,
        {
          activityId: props.activityId,
          workspaceRevision: props.workspaceRevision,
          revision: props.state.revision,
        },
      );
      svg.value?.setPointerCapture(e.pointerId);
      return;
    }
    if (!(props.selectedIds.length > 1 && selectedSet.value.has(o.entityId)))
      emit("select", o.entityId);
  }
  if (!pan && !props.placement && !o) {
    if (tool.value === "select" && !space.value) {
      marquee.value = {
        pointerId: e.pointerId,
        from: point(e),
        to: point(e),
        fromClient: { x: e.clientX, y: e.clientY },
      };
      svg.value?.setPointerCapture(e.pointerId);
    } else emit("select", "");
    return;
  }
  if (!pan && (!props.canEdit || (!props.placement && o?.entity?.locked))) {
    if (o?.entity?.locked) emit("message", "对象布局已锁定，不可移动或旋转。");
    return;
  }
  const intent = pan
    ? { mode: "pan" as const }
    : props.placement
      ? {
          mode: "place" as const,
          placement: props.placement,
          state: props.state,
        }
      : !rotate && props.selectedIds.length > 1 && selectedObjects.value.some((n) => n.entityId === id)
        ? { mode: "move-many" as const, objects: selectedObjects.value }
        : { mode: rotate ? ("rotate" as const) : ("move" as const), object: o! };
  manyClickId = intent.mode === "move-many" ? id ?? null : null;
  if (intent.mode === "move-many" && intent.objects.some((n) => n.entity?.locked)) {
    emit("message", "多选包含布局锁定对象；请先取消选择或获得授权解锁。");
    return;
  }
  if(intent.mode==='move-many' && intent.objects.some(o=>!objectVisible(o,props.layers))){emit('message','多选包含隐藏物品，请先显示所选分类再移动。');return;}
  const fence =
    intent.mode === "place"
      ? placementFence!
      : {
          activityId: props.activityId,
          workspaceRevision: props.workspaceRevision,
          revision: props.state.revision,
        };
  // 吸附参考：以手势起点的其他可见对象与房间线为固定参考；阈值随当前 CTM 缩放换算约 6px。
  const gestureMatrix = matrix();
  const snapInput =
    intent.mode === "move" || intent.mode === "move-many"
      ? {
          guides: computeSnapGuides(
            props.objects.filter(o => objectVisible(o, props.layers)),
            intent.mode === "move" ? [intent.object.entityId] : props.selectedIds,
            props.room,
          ),
          threshold: worldSnapThreshold(
            SNAP_TOLERANCE_PX,
            Math.hypot(gestureMatrix.a, gestureMatrix.b),
          ),
        }
      : undefined;
  drag.value = beginGesture(intent, e, gestureMatrix, view.value, fence, snapInput);
  svg.value?.setPointerCapture(e.pointerId);
  if (intent.mode === "place") showPlacement(e);
}
function move(e: PointerEvent) {
  pointerWorld.value = point(e);
  if (tool.value === 'measure') measureHover.value = pointerWorld.value;
  if(!drag.value&&!marquee.value&&!props.placement)hovered.value=tool.value==='select'&&!space.value?(hitAt(e)||''):'';
  if (marquee.value) {
    if (marquee.value.pointerId !== e.pointerId) return;
    marquee.value = { ...marquee.value, to: point(e) };
    return;
  }
  if (!drag.value) {
    showPlacement(e);
    return;
  }
  const projection = updateGesture(drag.value, e, e.altKey, e.shiftKey);
  if (!projection) return;
  drag.value = projection.gesture;
  snapLines.value = projection.snapLines || [];
  if (drag.value.mode === "pan") view.value = projection.view;
  else temporary.value = projection.command;
}
function leave() {
  if (drag.value || nudge.value) return; // Captured pointers keep their projection outside SVG.
  temporary.value = null;
  placementPoint.value = null;
  pointerWorld.value = null;
  measureHover.value = null;
}
function end(e: PointerEvent) {
  if (marquee.value) {
    if (marquee.value.pointerId !== e.pointerId) return;
    const r = marqueeRect.value;
    // Ctrl/⌘ 拖框为相交选择（穿越即选）；默认仍为完全包含式。
    const mode: MarqueeMode = e.ctrlKey || e.metaKey ? "intersect" : "contain";
    const next = marqueeSelect(
      liveIndex.value.query({ minX: r!.x, maxX: r!.x + r!.width, minZ: r!.z, maxZ: r!.z + r!.depth }).filter((o) => objectVisible(o, props.layers)),
      r!,
      mode,
    );
    const moved = Math.hypot(
      e.clientX - marquee.value.fromClient.x,
      e.clientY - marquee.value.fromClient.y,
    ) >= MARQUEE_MIN_DRAG_PX;
    marquee.value = null;
    if (svg.value?.hasPointerCapture(e.pointerId))
      svg.value.releasePointerCapture(e.pointerId);
    if (moved) emit("select-many", next);
    else emit("select", "");
    return;
  }
  const completed = finishGesture(drag.value, e, e.altKey, e.shiftKey);
  if (!completed) return; // An unrelated release must not place or finish anything.
  snapLines.value = [];
  const mode = completed.gesture.mode;
  if (mode === "pan") view.value = completed.view;
  const clickedId = manyClickId; // release() 会清空；先取出供单击收敛判定。
  release(); // Clear/capture release before emitting: one completed gesture only.
  if (completed.edit) {
    if (mode === "place") {
      placementPoint.value = null;
      emit("placement-end");
    }
    emit("commit", completed.edit, completed.gesture.mode === "place" ? completed.gesture.placement : undefined);
  } else if (mode === "place") {
    showPlacement(e);
    emit("message", "放置尚未确认，请单击画布创建；Esc取消。");
  } else if (mode === "move-many" && clickedId) {
    // 多选中无位移单击已选对象：收敛为该对象单选（拖动仍整组移动）。
    // down/up 之间 active 的 busy(true) 已 flush 到父级；release 后的 busy(false) 尚未 flush，
    // 先同步清除，避免父级交互守卫（gestureBusy）拒绝本次收敛。
    emit("busy", false);
    emit("select", clickedId);
  } else if (mode === "drag-copy" && !completed.gesture.changed) {
    // Ctrl/⌘＋单击（无位移）：保持既有加选/取消选择语义，不产生副本。
    const id = completed.gesture.source.entityId;
    const next = selectedSet.value.has(id)
      ? props.selectedIds.filter((n) => n !== id)
      : [...props.selectedIds, id];
    emit("select-many", next);
  }
}
// 画布对象右键菜单：只负责打开/关闭与动作分发，业务校验沿用 RoomEditor 守卫。
const CONTEXT_ACTIONS_SINGLE = [
  { action: "copy", label: "复制" },
  { action: "rotate+", label: "旋转 +15°" },
  { action: "rotate-", label: "旋转 −15°" },
  { action: "delete", label: "删除预览" },
  { action: "properties", label: "查看属性" },
] as const;
const CONTEXT_ACTIONS_MANY = [
  { action: "arrange", label: "排列与分布…" },
  { action: "batch-delete", label: "批量删除预览" },
  { action: "properties", label: "批量属性" },
] as const;
type ContextMenuState = { x: number; y: number; entityId: string; many: boolean };
const contextMenu = shallowRef<ContextMenuState | null>(null);
const contextMenuRoot = ref<HTMLElement>();
const contextActions = computed(() =>
  contextMenu.value?.many ? CONTEXT_ACTIONS_MANY : CONTEXT_ACTIONS_SINGLE,
);
function contextDisabled(action: string) {
  if (props.busy || !props.contextEditable) return true;
  if (contextMenu.value?.many) return false;
  const o = props.objects.find(n => n.entityId === contextMenu.value?.entityId);
  return (action === "copy" || action === "rotate+" || action === "rotate-" || action === "delete") && !!o?.entity?.locked;
}
function openContextMenu(e: MouseEvent) {
  const previous = contextMenu.value;
  contextMenu.value = null;
  if (props.busy) return;
  const id = hitAt(e as unknown as PointerEvent);
  if (!id || !host.value) return;
  const many = selectedSet.value.has(id) && props.selectedIds.length > 1;
  if (!selectedSet.value.has(id) || (previous && !previous.many && previous.entityId !== id))
    emit("select", id);
  const rect = host.value.getBoundingClientRect();
  contextMenu.value = {
    x: Math.max(4, Math.min(e.clientX - rect.left, rect.width - 176)),
    y: Math.max(4, Math.min(e.clientY - rect.top, rect.height - 200)),
    entityId: id,
    many,
  };
  nextTick(() => contextMenuRoot.value?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }));
}
function closeContextMenu(backFocus = false) {
  if (!contextMenu.value) return;
  contextMenu.value = null;
  if (backFocus) svg.value?.focus({ preventScroll: true });
}
function runContextAction(action: string) {
  const target = contextMenu.value;
  closeContextMenu(true);
  if (target) emit("context-action", { action, entityId: target.entityId });
}
function contextOutside(e: PointerEvent) {
  if (contextMenu.value && !contextMenuRoot.value?.contains(e.target as Node)) closeContextMenu();
}
function contextMenuFocusout(e: FocusEvent) {
  if (contextMenu.value && !contextMenuRoot.value?.contains(e.relatedTarget as Node | null)) closeContextMenu();
}
watch(() => props.viewport, () => closeContextMenu());
function step(degrees: number) {
  if (!selected.value?.entity || props.busy || active.value || !props.canEdit)
    return;
  const o = selected.value,
    e = o.entity!;
  const from = worldPoint(e, 0, -e.depth / 2 - 1),
    angle = (-degrees * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle),
    x = from.x - e.x,
    z = from.z - e.z;
  const to = { x: e.x + x * c - z * s, z: e.z + x * s + z * c };
  emit("commit", {
    activityId: props.activityId,
    workspaceRevision: props.workspaceRevision,
    command: {
      ...transformFromPointer(o, from, to, true),
      baseRevision: props.state.revision,
    },
  });
  focusCanvas();
}
function editable(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest('input,select,textarea,[contenteditable="true"]')
  );
}
function key(e: KeyboardEvent) {
  if (!props.visible || editable(e.target) || e.defaultPrevented) return;
  if(isNudgeKey(e.code)) {
    if(!svg.value?.contains(document.activeElement)||Array.from(document.querySelectorAll('[role="dialog"]')).some(n=>n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden'))return;
    e.preventDefault();
    if(nudge.value && nudge.value.key!==e.code)return;
    if(!nudge.value){
      if(e.repeat||props.busy||active.value||marquee.value||!props.canEdit||!selectedObjects.value.length||selectedObjects.value.some(o=>o.entity?.locked||!objectVisible(o,props.layers))) {
        emit('message',props.interactionReason||'当前无法微调；请先选择可编辑且未锁定的物品，并处理输入或预览。');return;
      }
      nudge.value={key:e.code,step:e.shiftKey?1:.1,ticks:0,objects:selectedObjects.value,activityId:props.activityId,workspaceRevision:props.workspaceRevision,revision:props.state.revision};
      const area=svg.value!.getBoundingClientRect();nudgeSize={width:area.width,height:area.height};
    }
    nudge.value={...nudge.value,ticks:nudge.value.ticks+1};
    temporary.value=nudgeEdit(nudge.value).command;
    emit('message',`键盘微调 ${nudge.value.step}米/次 · 松键提交，Esc取消`);return;
  }
  if (
    e.code === "Space" &&
    !(e.target instanceof Element && e.target.closest("button,a"))
  ) {
    e.preventDefault();
    space.value = true;
  }
}
function up(e: KeyboardEvent) {
  if(nudge.value?.key===e.code){
    const area=svg.value?.getBoundingClientRect();
    if(!svg.value?.contains(document.activeElement)||!area||Math.abs(area.width-nudgeSize.width)>.01||Math.abs(area.height-nudgeSize.height)>.01){cancelInteraction(true,'keyboard-interrupted');return;}
    const edit=nudgeEdit(nudge.value);release();emit('commit',edit);e.preventDefault();return;
  }
  if (e.code === "Space") space.value = false;
}
function focusChanged(){if(nudge.value&&!svg.value?.contains(document.activeElement))cancelInteraction(true,'focus-left-canvas');}
function windowResize(){if(nudge.value)cancelInteraction(true,'window-resize');}
function blur() {
  space.value = false;
  cancelInteraction(true,"blur");
}
function documentVisibility() {
  if (document.visibilityState === "hidden") blur();
}
watch(() => props.visible, visible => {
  if (!visible) suspendInteraction(); // Keep placement intent for the 2D return path.
});
watch(()=>[live.value,view.value,props.selected,props.selectedIds,hovered.value,props.display,props.layers,labelSize.value,props.visible],()=>nextTick(scheduleLabels),{flush:'post'});
let resize: ResizeObserver | undefined;
onMounted(() => {
  svg.value?.addEventListener("wheel", wheel, { passive: false });

  document.fonts.ready.then(()=>{labelBounds.clear();scheduleLabels();});
  scheduleLabels();
  window.addEventListener("keydown", key);
  window.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  window.addEventListener("focusin",focusChanged);
  window.addEventListener("resize",windowResize);
  window.addEventListener("pointerdown", contextOutside, true);
  document.addEventListener("visibilitychange", documentVisibility);
  resize = new ResizeObserver((entries) => {
    const r = entries[0]?.contentRect;
    if (r) pixels.value = { width: r.width || 1, height: r.height || 1 };
    if (drag.value || nudge.value) cancelInteraction(true,"resize");
  });
  if (host.value) {
    // 同步取一次宿主尺寸：ResizeObserver 首帧回调不保证先于首次渲染，避免标签字号短暂按 1px 计算。
    const rect = host.value.getBoundingClientRect();
    pixels.value = { width: rect.width || 1, height: rect.height || 1 };
    resize.observe(host.value);
  }
});
watch(
  () => props.placement,
  (p) => {
    release();
    placementPoint.value = null;
    if (p) {
      tool.value = "select";
      placementFence = {
        activityId: props.activityId,
        workspaceRevision: props.workspaceRevision,
        revision: props.state.revision,
      };
      emit("message", p.repeat ? "连续放置：每次单击创建一个，Esc或完成放置结束。" : "移动指针预览，单击放置；Esc取消。");
      nextTick(focusCanvas);
    } else temporary.value = null;
  },
  { immediate: true },
);
watch(
  () => props.canEdit,
  (v) => {
    if (!v) cancelInteraction();
  },
);
watch(
  () => props.busy,
  (v) => {
    if (v) cancelInteraction(false);
  },
);
watch(
  () => [props.room.roomId, props.room.width, props.room.depth].join(":"),
  reset,
);
onBeforeUnmount(() => {
  cancelInteraction(false);
  resize?.disconnect();
  cancelAnimationFrame(labelsFrame);

  svg.value?.removeEventListener("wheel", wheel);
  window.removeEventListener("keydown", key);
  window.removeEventListener("keyup", up);
  window.removeEventListener("blur", blur);
  window.removeEventListener("focusin",focusChanged);
  window.removeEventListener("resize",windowResize);
  window.removeEventListener("pointerdown", contextOutside, true);
  document.removeEventListener("visibilitychange", documentVisibility);
  emit("busy", false);
});
</script>
<template>
  <section
    class="venue-plan-editor"
    :style="{ '--venue-label-size': `${labelSize}px`, '--venue-px': `${labelSize / 11}` }"
    aria-label="会场二维编辑器"
  >
    <Teleport defer to="#venue-plan-tools">
    <div v-show="visible" class="venue-plan-tools">
      <div class="room-modes" role="group" aria-label="画布工具">
        <button :aria-pressed="tool === 'select'" :class="{active:tool==='select'}" @click="chooseTool('select')">
          <IconPointer :size="16" />选择</button
        ><button :aria-pressed="tool === 'pan'" :class="{active:tool==='pan'}" @click="chooseTool('pan')">
          <IconHandStop :size="16" />平移
        </button
        ><button :aria-pressed="tool === 'measure'" :class="{active:tool==='measure'}" @click="tool === 'measure' ? exitMeasure() : chooseTool('measure')">
          <IconRuler :size="16" />测量
        </button>
      </div>
      <button
        aria-label="缩小画布"
        @click="
          zoomBy(1 / 1.25);
          focusCanvas();
        "
      >
        <IconZoomOut :size="16" /></button
      ><span class="venue-zoom" title="相对适应全场的缩放比例">{{ zoom }}%</span
      ><button
        aria-label="放大画布"
        @click="
          zoomBy(1.25);
          focusCanvas();
        "
      >
        <IconZoomIn :size="16" /></button
      ><button @click="reset">适应全场</button
      ><button :disabled="!selected" @click="locate">
        <IconFocusCentered :size="16" />定位选中
      </button>

    </div>
    </Teleport>
    <div
    v-if="placement || nudge || (drag && drag.mode !== 'pan')"
      class="venue-gesture-state"
      role="status"
    >
      {{
        placement
          ? `${placement.repeat ? '连续放置' : '放置预览'} · ${placementLabel} · 单击创建，Esc取消`
          : nudge ? `键盘微调 · ${nudge.step}米/次 · 松键提交，Esc取消`
          : drag?.mode === 'drag-copy'
            ? '复制拖动预览 · 松手提交，Esc取消'
          : drag?.mode === 'move-many'
            ? `整体移动预览 · ${selectedIds.length}个对象`
          : "变换预览 · 松手校验提交，Esc取消"
      }}<span v-if="temporary?.type === 'TransformObject'"
        >X {{ temporary.x.toFixed(3) }} / Z {{ temporary.z.toFixed(3) }} 米 ·
        {{ ((temporary.rotationY * 180) / Math.PI).toFixed(1) }}°</span
      ><span v-else-if="temporary?.type === 'CopyObject'"
        >副本 X {{ temporary.x.toFixed(3) }} / Z {{ temporary.z.toFixed(3) }} 米</span
      ><span v-else-if="batchDelta"
        >整体位移 ΔX {{ batchDelta.dx.toFixed(3) }} / ΔZ {{ batchDelta.dz.toFixed(3) }} 米 · {{ batchDelta.count }}个对象</span
      ><strong v-if="boundsError">超出房间范围，不能提交</strong
      ><button @click="cancelInteraction()">{{ placement?.repeat ? '完成放置' : '取消手势' }}</button>
    </div>
    <div ref="host" class="venue-plan-surface">
      <svg
        ref="svg"
        tabindex="0"
        role="group"
        :aria-label="`房间二维平面：${room.width} × ${room.depth} 米；高度 ${room.height} 米`"
        :viewBox="`${view.x} ${view.z} ${view.width} ${view.depth}`"
        class="venue-interactive-svg"
        :data-layer-display="JSON.stringify(layers)" :data-room-meta="JSON.stringify(room)" :data-name-display="display.names" :data-seat-display="display.seats" :data-grid-display="String(display.grid)" :data-scale-display="String(display.scale)"
        :class="{
          'pan-tool': tool === 'pan' || space,
          'is-panning': drag?.mode === 'pan',
          'is-placing': placement,
          'is-readonly':!canEdit||busy,
        }"
        preserveAspectRatio="xMidYMid meet"
        @pointerdown="startPicked($event)"
        @pointermove="move"
        @pointerleave="hovered='';leave()"
        @pointerup="end"
        @pointercancel="cancelInteraction(true,'pointercancel')"
        @lostpointercapture="(drag || marquee) && cancelInteraction(true,'lostpointercapture')"
        @contextmenu.prevent="openContextMenu"
      >
        <defs><pattern :id="gridId" patternUnits="userSpaceOnUse" :width="gridSize" :height="gridSize"><rect :width="gridSize" :height="gridSize" fill="#fbfdff"/><path :d="`M ${gridSize} 0 H 0 V ${gridSize}`" fill="none" stroke="#e4ebf4" stroke-width=".6" vector-effect="non-scaling-stroke"/></pattern></defs>
        <rect
          x="0"
          y="0"
          :width="room.width"
          :height="room.depth"
          class="venue-room-frame"
          :fill="display.grid ? `url(#${gridId})` : '#fbfdff'"
          stroke="#6b85a5"
        />
        <g v-if="display.scale" class="venue-axis-ticks" pointer-events="none" aria-hidden="true">
          <g v-for="t in axisTicks" :key="`${t.axis}-${t.v}`">
            <line
              v-if="t.axis === 'x'"
              :x1="t.v" y1="0" :x2="t.v" :y2="t.major ? -6 * pxWorld : -3 * pxWorld"
            />
            <line
              v-else
              x1="0" :y1="t.v" :x2="t.major ? -6 * pxWorld : -3 * pxWorld" :y2="t.v"
            />
            <text
              v-if="t.major && t.axis === 'x'"
              :x="t.v" :y="-10 * pxWorld" text-anchor="middle"
            >{{ t.label }}</text>
            <text
              v-if="t.major && t.axis === 'z'"
              :x="-10 * pxWorld" :y="t.v" text-anchor="end" dominant-baseline="central"
            >{{ t.label }}</text>
          </g>
        </g>
        <path
          d="M 0 1.5 L 0 0 L 1.5 0"
          fill="none"
          stroke="#1769ed"
          class="venue-origin-mark"
        />
        <text x=".2" y=".55" class="venue-coordinate-label">原点</text>
        <text
          :x="room.width / 2"
          y="-.4"
          text-anchor="middle"
          class="venue-coordinate-label"
        >
          X · {{ room.width }} m
        </text>
        <text
          :x="room.width - 0.2"
          :y="room.depth - 0.25"
          text-anchor="end"
          class="venue-coordinate-label"
        >
          Z · {{ room.depth }} m
        </text>
        <g
          v-for="feature in features || []"
          :key="feature.featureId"
          v-show="featureVisible(feature,layers)" :data-layer-hidden="String(!featureVisible(feature,layers))" :aria-hidden="!featureVisible(feature,layers)"
          :data-feature-id="feature.featureId"
          :data-feature-kind="feature.kind" :data-feature-meta="JSON.stringify(feature)"
          pointer-events="none"
        >
          <rect
            :x="feature.x - feature.width / 2"
            :y="feature.z - feature.depth / 2"
            :width="feature.width"
            :height="feature.depth"
            class="venue-feature-frame"
            :data-dashed="feature.kind === 'NO_PLACEMENT' ? '' : undefined"
            :fill="featureVisual[feature.kind].fill"
            :stroke="featureVisual[feature.kind].stroke"
:opacity="feature.kind === 'ZONE' ? .2 : .6"
          />
          <path
            v-if="feature.kind === 'ENTRANCE'"
            :d="`M ${feature.x - Math.min(.6, feature.width / 4)} ${feature.z} H ${feature.x + Math.min(.6, feature.width / 4)} M ${feature.x + Math.min(.25, feature.width / 8)} ${feature.z - Math.min(.22, feature.depth / 4)} L ${feature.x + Math.min(.6, feature.width / 4)} ${feature.z} L ${feature.x + Math.min(.25, feature.width / 8)} ${feature.z + Math.min(.22, feature.depth / 4)}`"
            fill="none"
            :stroke="featureVisual.ENTRANCE.stroke"
            class="venue-feature-arrow"
          />
          <text
            :x="feature.x"
            :y="feature.z + .06"
            text-anchor="middle"
            :data-label-key="'feature:'+feature.featureId" data-label-kind="feature" class="venue-feature-label" dominant-baseline="central"
          >
            {{ featureVisual[feature.kind].label }} · {{ feature.name }}
          </text>
        </g>
        <g
          v-for="o in renderedLive"
          v-memo="[o.entity,selectedSet.has(o.entityId),props.selected===o.entityId,previewIds.has(o.entityId),occupiedSet,boundsError,layers,hovered===o.entityId]"
          :key="o.entityId"
          v-show="objectVisible(o,layers)" :data-layer-hidden="String(!objectVisible(o,layers))" :aria-hidden="!objectVisible(o,layers)"
          :data-entity-id="o.entityId"
          :data-object-meta="o.entity?JSON.stringify({kind:o.entity.kind,name:o.entity.name,width:o.entity.width,depth:o.entity.depth,height:o.entity.height,source:o.entity.source,templateVersionId:o.entity.templateVersionId,configuration:o.entity.tableConfiguration,locked:o.entity.locked}):undefined"
          role="button"
          :tabindex="objectVisible(o,layers)?0:-1"
          :aria-label="`选择${o.entity?.name || o.entityId}（实例${o.entityId.slice(0, 6)}）`"
          :transform="
            o.entity
              ? `translate(${o.entity.x},${o.entity.z}) rotate(${(-o.entity.rotationY * 180) / Math.PI})`
              : ''
          "
          :class="{
            'venue-object-selected': selectedSet.has(o.entityId),
            'venue-object-primary': props.selected===o.entityId,
            'venue-object-secondary': selectedSet.has(o.entityId)&&props.selected!==o.entityId,
            'venue-object-preview': previewIds.has(o.entityId),
            'venue-object-hovered':hovered===o.entityId,
            'venue-object-locked': !!o.entity?.locked,
          }"

          @keydown.enter.stop.prevent="!busy && emit('select', o.entityId)"
        >
          <RoomObjectGlyph v-if="o.entity" :entity="o.entity" :entity-id="o.entityId" :selected="props.selected===o.entityId" :secondary="selectedSet.has(o.entityId)&&props.selected!==o.entityId" :occupied="occupiedSet" :bounds-error="boundsError" />
        </g>
        <g
          v-if="ghost?.entity"
          class="venue-ghost-layer"
          pointer-events="none"
          aria-hidden="true"
          :data-venue-ghost="ghost.entityId"
          :transform="`translate(${ghost.entity!.x},${ghost.entity!.z}) rotate(${(-ghost.entity!.rotationY * 180) / Math.PI})`"
        >
          <RoomObjectGlyph :entity="ghost.entity" :entity-id="ghost.entityId" :selected="false" :secondary="false" :occupied="occupiedSet" :bounds-error="false" />
        </g>
        <g v-if="report" class="venue-space-markers" pointer-events="none" aria-hidden="true">
          <g v-for="item in spaceMarkers" :key="item.key" :data-marker-state="item.state" :data-check-id="item.checkId">
            <circle class="marker-halo" v-if="item.located" :cx="item.x" :cy="item.z" r=".52" />
            <circle class="marker-base" :cx="item.x" :cy="item.z" r=".34" />
            <line v-if="item.status==='FAIL'" :x1="item.x - markerArm" :y1="item.z - markerArm" :x2="item.x + markerArm" :y2="item.z + markerArm" />
            <line v-if="item.status==='FAIL'" :x1="item.x + markerArm" :y1="item.z - markerArm" :x2="item.x - markerArm" :y2="item.z + markerArm" />
            <text v-else :x="item.x" :y="item.z" text-anchor="middle" dominant-baseline="central">?</text>
          </g>
        </g>
        <rect
          v-if="marqueeRect"
          :x="marqueeRect.x"
          :y="marqueeRect.z"
          :width="marqueeRect.width"
          :height="marqueeRect.depth"
          class="venue-marquee"
          pointer-events="none"
        />
        <g v-if="snapLines.length" class="venue-snap-guides" pointer-events="none" aria-hidden="true">
          <line
            v-for="(guide, i) in snapLines"
            :key="`${guide.axis}-${guide.value}-${i}`"
            :data-snap-axis="guide.axis"
            :data-snap-value="guide.value"
            :data-snap-kind="guide.kind"
            :x1="guide.axis === 'x' ? guide.value : 0"
            :y1="guide.axis === 'x' ? 0 : guide.value"
            :x2="guide.axis === 'x' ? guide.value : room.width"
            :y2="guide.axis === 'x' ? room.depth : guide.value"
          />
        </g>
        <g
          v-if="
            handle && selectedIds.length === 1 &&
            selected?.entity && objectVisible(selected,layers) &&
            !busy &&
            !placement &&
            canEdit &&
            !selected.entity.locked &&
            tool === 'select'
          "
          role="button"
          tabindex="0"
          aria-label="拖动旋转选中对象"
          @pointerdown.stop="start($event, selected.entityId, true)"
          @keydown.enter.stop.prevent="step(15)"
          @keydown.space.stop.prevent="step(15)"
        ><title>拖动旋转；Enter或空格旋转+15°，可撤销</title>
          <line
            :x1="worldPoint(selected.entity,0,-selected.entity.depth/2).x"
            :y1="worldPoint(selected.entity,0,-selected.entity.depth/2).z"
            :x2="handle.x"
            :y2="handle.z"
            class="venue-rotation-arm"
            stroke-width="1.5" vector-effect="non-scaling-stroke"
            pointer-events="none"
          />
          <circle :cx="handle.x" :cy="handle.z" :r="labelSize / 11 * 12" fill="transparent" />
          <circle class="venue-rotation-knob"
            :cx="handle.x"
            :cy="handle.z"
            :r="labelSize / 11 * 8"
            fill="#fff"
            stroke-width="1.5" vector-effect="non-scaling-stroke"
          />
        </g>
        <g v-if="sizeLabelText" class="venue-size-label" pointer-events="none" aria-hidden="true">
          <text
            data-venue-size-label
            :x="(selected!.minX + selected!.maxX) / 2"
            :y="selected!.minZ - 10 * pxWorld"
            text-anchor="middle"
          >{{ sizeLabelText }}</text>
        </g>
        <g v-if="measurePreview || measureDisplay" class="venue-measure-layer" pointer-events="none" data-venue-measure aria-hidden="true">
          <template v-if="measureDisplay">
            <line class="venue-measure-line" :x1="measureDisplay.points[0].x" :y1="measureDisplay.points[0].z" :x2="measureDisplay.points[1].x" :y2="measureDisplay.points[1].z" />
            <circle v-for="(pt, i) in measureDisplay.points" :key="i" class="venue-measure-point" :cx="pt.x" :cy="pt.z" :r="4 * pxWorld" />
            <text class="venue-measure-text" :x="(measureDisplay.points[0].x + measureDisplay.points[1].x) / 2" :y="(measureDisplay.points[0].z + measureDisplay.points[1].z) / 2 - 8 * pxWorld" text-anchor="middle">{{ `距离 ${measureDisplay.distance.toFixed(3)} 米` }}</text>
          </template>
          <template v-else-if="measurePreview">
            <line class="venue-measure-line venue-measure-preview" :x1="measurePreview.from.x" :y1="measurePreview.from.z" :x2="measurePreview.to.x" :y2="measurePreview.to.z" />
            <circle class="venue-measure-point" :cx="measurePreview.from.x" :cy="measurePreview.from.z" :r="4 * pxWorld" />
            <text class="venue-measure-text" :x="(measurePreview.from.x + measurePreview.to.x) / 2" :y="(measurePreview.from.z + measurePreview.to.z) / 2 - 8 * pxWorld" text-anchor="middle">{{ measurePreview.distance.toFixed(3) }} 米</text>
          </template>
        </g>
      </svg>
      <div v-if="display.scale" class="venue-ruler venue-ruler-top" aria-hidden="true">
        <span
          v-for="(t, i) in rulerHTicks"
          :key="`h${i}`"
          class="venue-ruler-tick"
          :class="{ major: t.major }"
          :style="{ left: `${rulerX(t.value)}px` }"
          :data-ruler-value="t.value"
        >{{ t.label }}</span>
        <span v-if="pointerWorld" class="venue-ruler-cursor" :style="{ left: `${rulerX(pointerWorld.x)}px` }"></span>
        <span
          class="venue-cursor-readout"
          data-cursor-readout
          :data-cursor-x="pointerWorld ? pointerWorld.x.toFixed(3) : ''"
          :data-cursor-z="pointerWorld ? pointerWorld.z.toFixed(3) : ''"
          title="指针世界坐标（米）；未标定坐标不表示实测"
        >{{ cursorReadout }}</span>
      </div>
      <div v-if="display.scale" class="venue-ruler venue-ruler-left" aria-hidden="true">
        <span
          v-for="(t, i) in rulerVTicks"
          :key="`v${i}`"
          class="venue-ruler-tick"
          :class="{ major: t.major }"
          :style="{ top: `${rulerY(t.value)}px` }"
          :data-ruler-value="t.value"
        >{{ t.label }}</span>
        <span v-if="pointerWorld" class="venue-ruler-cursor" :style="{ top: `${rulerY(pointerWorld.z)}px` }"></span>
      </div>
    </div>
    <div v-if="!placement && !drag && !nudge" class="venue-pointer-hint" role="status">{{pointerHint}}</div>
    <div
      v-if="contextMenu"
      ref="contextMenuRoot"
      class="venue-context-menu"
      role="menu"
      :aria-label="contextMenu.many ? '多选对象操作菜单' : '对象操作菜单'"
      :data-context-entity="contextMenu.entityId"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      @keydown.esc.stop.prevent="closeContextMenu(true)"
      @focusout="contextMenuFocusout"
    >
      <button
        v-for="a in contextActions"
        :key="a.action"
        type="button"
        role="menuitem"
        :data-context-action="a.action"
        :disabled="contextDisabled(a.action)"
        @click="runContextAction(a.action)"
      >{{ a.label }}</button>
      <small v-if="contextMenu.many">对已选 {{ selectedIds.length }} 个对象生效；确认前不提交。</small>
    </div>
    <details class="venue-plan-help"><summary>操作帮助</summary><p>
      拖动对象移动 · Shift＋拖动锁定水平/垂直 · Shift＋旋转手柄按15°步进 · 框选/⌘点或☑多选 · Ctrl/⌘＋拖框为相交选择 ·
      多选拖动整体移动 · Ctrl/⌘ C/V/X 复制粘贴剪切（会话剪贴板） · Ctrl/⌘＋拖动复制 · 滚轮缩放 · 空格＋拖动平移 · 右键对象出操作菜单 · Esc逐层取消 · Ctrl/⌘ Z撤销 · 显示菜单可开标尺与指针坐标。布局几何与人员分配分离；
      空间问题以检查报告为准，未执行不显示合格。
    </p></details>
  </section>
</template>
<style scoped>
.venue-context-menu{position:absolute;z-index:24;min-width:150px;max-width:220px;padding:5px;display:grid;gap:2px;background:white;border:1px solid #dbe3ef;border-radius:6px;box-shadow:0 6px 18px #17233d12;}
.venue-context-menu button{justify-content:flex-start;text-align:left;border:0;background:transparent;min-height:30px;padding:5px 8px;font-size:12px;margin:0;}
.venue-context-menu button:hover:not(:disabled),.venue-context-menu button:focus-visible{background:#eef5ff;color:var(--blue);}
.venue-context-menu button:disabled{color:#9aa7b8;cursor:not-allowed;}
.venue-context-menu small{color:#56647a;padding:3px 6px;line-height:1.5;}
.venue-pointer-hint{position:absolute;bottom:38px;left:12px;z-index:3;max-width:min(460px,90%);font-size:11px;line-height:1.5;padding:5px 8px;color:#56647a;background:#f7fbfff2;border:1px solid #c9dcf7;border-radius:6px;box-shadow:0 4px 12px #1732580b;pointer-events:none;}
.venue-interactive-svg.is-readonly{cursor:default;}
.venue-feature-label{font-size:var(--venue-label-size);fill:#344866;visibility:hidden;paint-order:stroke;stroke:white;stroke-width:3px;vector-effect:non-scaling-stroke;}
.venue-object-hovered :deep(ellipse),.venue-object-hovered :deep(rect){stroke:#2b7fff;stroke-width:1.7;}
.venue-object-primary{filter:drop-shadow(0 0 2px #1769ed4d);}
.venue-object-secondary{filter:drop-shadow(0 0 1px #7d9fd433);}
.venue-object-preview :deep(rect[fill="none"]),.venue-object-preview :deep(ellipse){stroke-dasharray:.16 .1;}
/* 属性输入幽灵预览：半透明草稿位姿，纯视觉层（pointer-events:none），区别于候选虚线样式。 */
.venue-ghost-layer{opacity:.45;}
/* 测量与尺寸标注（UX136/137）：纯视觉层，不参与命中/吸附/检查；青色区分于吸附紫与候选青。 */
.venue-size-label text{fill:#0f766e;font-size:var(--venue-label-size);font-weight:600;paint-order:stroke;stroke:white;stroke-width:calc(var(--venue-px) * 3);}
.venue-measure-line{stroke:#0f766e;stroke-width:calc(var(--venue-px) * 1.5);}
.venue-measure-preview{stroke-dasharray:calc(var(--venue-px) * 5) calc(var(--venue-px) * 4);}
.venue-measure-point{fill:white;stroke:#0f766e;stroke-width:calc(var(--venue-px) * 1.5);}
.venue-measure-text{fill:#0f766e;font-size:var(--venue-label-size);paint-order:stroke;stroke:white;stroke-width:calc(var(--venue-px) * 3);}
.venue-rotation-arm{stroke:var(--blue);}
.venue-rotation-knob{stroke:var(--blue);cursor:grab;}
.venue-rotation-knob:active{cursor:grabbing;}
.venue-rotation-knob:hover,.venue-rotation-knob:focus-visible{stroke:#0f56c3;stroke-width:2;fill:#eaf3ff;}

.venue-plan-editor {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #fafcff;
}
.venue-plan-tools {
  display: flex;
  flex-shrink: 0;
  gap: 5px;
  align-items: center;
  flex-wrap: wrap;
  padding: 7px 10px;
  border-bottom: 1px solid #dde5ef;
  background: #fff;
}
.venue-plan-tools button {
  min-height: 32px;
  font-size: 12px;
  padding: 4px 8px;
}
.venue-zoom {
  font-size: 12px;
  min-width: 38px;
  text-align: center;
}
.venue-plan-surface {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
}
.venue-interactive-svg {
  width: 100%;
  height: 100%;
  position: absolute;
  inset: 0;
  touch-action: none;
  user-select: none;
}
.venue-interactive-svg [data-entity-id] {
  cursor: move;
}
.venue-interactive-svg [data-entity-id].venue-object-locked {
  cursor: default;
}
.venue-interactive-svg.pan-tool,
.venue-interactive-svg.pan-tool [data-entity-id] {
  cursor: grab;
}
.venue-interactive-svg.is-panning {
  cursor: grabbing;
}
.venue-interactive-svg.is-placing {
  cursor: crosshair;
}
.venue-object-preview {
  opacity: 0.65;
}
/* 覆盖元素线宽/虚线按 --venue-px（1 屏幕像素对应的世界单位）换算，缩放时保持屏幕恒定。 */
.venue-room-frame {
  stroke-width: calc(var(--venue-px) * 2);
}
.venue-origin-mark {
  stroke-width: calc(var(--venue-px) * 2.5);
}
.venue-feature-frame {
  stroke-width: calc(var(--venue-px) * 1.5);
}
.venue-feature-frame[data-dashed] {
  stroke-dasharray: calc(var(--venue-px) * 5) calc(var(--venue-px) * 3.4);
}
.venue-feature-arrow {
  stroke-width: calc(var(--venue-px) * 2);
}
.venue-marquee {
  fill: rgba(23, 105, 237, 0.08);
  stroke: var(--blue);
  stroke-width: calc(var(--venue-px) * 1.5);
  stroke-dasharray: calc(var(--venue-px) * 5) calc(var(--venue-px) * 3.4);
}
.venue-snap-guides line {
  stroke: #7c3aed;
  stroke-width: calc(var(--venue-px) * 1.5);
  stroke-dasharray: calc(var(--venue-px) * 7) calc(var(--venue-px) * 4.5);
}
.venue-axis-ticks line {
  stroke: #7e94b4;
  stroke-width: calc(var(--venue-px) * 1);
}
.venue-axis-ticks text {
  fill: #5c718c;
  font-size: var(--venue-label-size);
}
/* 屏幕空间标尺条：覆盖画布上/左边缘，指针位置以蓝线指示；仅显示层，不参与命中。 */
.venue-ruler {
  position: absolute;
  z-index: 4;
  pointer-events: none;
  overflow: hidden;
  background: #f4f8fdee;
  color: #5c718c;
  font-size: 10px;
  line-height: 1;
}
.venue-ruler-top {
  top: 0;
  left: 0;
  right: 0;
  height: 18px;
  border-bottom: 1px solid #d7e2f0;
}
.venue-ruler-left {
  top: 18px;
  bottom: 0;
  left: 0;
  width: 24px;
  border-right: 1px solid #d7e2f0;
  font-size: 9px;
}
.venue-ruler-top .venue-ruler-tick {
  position: absolute;
  bottom: 0;
  height: 14px;
  padding: 0 0 1px 2px;
  border-left: 1px solid #9db1cc;
  display: flex;
  align-items: flex-end;
  white-space: nowrap;
}
.venue-ruler-top .venue-ruler-tick:not(.major) {
  height: 7px;
  border-left-color: #c3d2e6;
}
.venue-ruler-left .venue-ruler-tick {
  position: absolute;
  left: 0;
  width: 100%;
  height: 12px;
  padding-left: 2px;
  border-top: 1px solid #9db1cc;
  display: flex;
  align-items: center;
  white-space: nowrap;
}
.venue-ruler-left .venue-ruler-tick:not(.major) {
  height: 6px;
  border-top-color: #c3d2e6;
}
.venue-ruler-cursor {
  position: absolute;
  background: #1769ed;
}
.venue-ruler-top .venue-ruler-cursor {
  top: 0;
  bottom: 0;
  width: 1px;
}
.venue-ruler-left .venue-ruler-cursor {
  left: 0;
  right: 0;
  height: 1px;
}
.venue-ruler-top .venue-cursor-readout {
  position: absolute;
  right: 6px;
  top: 1px;
  font-size: 10px;
  color: #3f5573;
  background: #ffffffc9;
  border: 1px solid #d7e2f0;
  border-radius: 4px;
  padding: 2px 6px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.venue-space-markers line {
  stroke: #c83242;
  stroke-width: calc(var(--venue-px) * 1.5);
}
.venue-space-markers text {
  fill: #8a5a00;
  font-size: var(--venue-label-size);
  font-weight: 700;
}
.venue-space-markers .marker-base {
  fill: #fffaf0;
  stroke: #c83242;
  r: calc(var(--venue-px) * 15);
  stroke-width: calc(var(--venue-px) * 1.5);
}
.venue-space-markers [data-marker-state*="unknown"] .marker-base,
.venue-space-markers [data-marker-state*="unknown"] line {
  stroke: #b7791f;
}
.venue-space-markers .marker-halo {
  fill: rgba(23, 105, 237, 0.1);
  stroke: var(--blue);
  r: calc(var(--venue-px) * 22);
  stroke-width: calc(var(--venue-px) * 1.5);
}
.venue-coordinate-label {
  font-size: var(--venue-label-size);
  fill: #365271;
}
.venue-plan-help {
  flex-shrink: 0;
  padding: 7px 10px;
  border-top: 1px solid #dde5ef;
  color: #56647a;
  font-size: 11px;
}
.venue-gesture-state {
  position: absolute;
  bottom: 34px;
  left: 12px;
  right: 12px;
  z-index: 2;
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
  font-size: 12px;
  padding: 6px 10px;
  background: #f7fbff;
  border: 1px solid #c9dcf7;
  border-radius: 6px;
  box-shadow: 0 4px 12px #1732580b;
}
.venue-gesture-state strong {
  color: #b02c3a;
}
.venue-gesture-state button {
  margin-left: auto;
  min-height: 28px;
  padding: 3px 8px;
}
@media (max-width: 760px) {
  .venue-plan-help {
    line-height: 1.6;
  }
}

.venue-plan-tools { border:0; border-radius:6px; padding:0; background:transparent; gap:3px; flex-wrap:wrap; }
.venue-plan-tools button { padding:4px 7px; }
.venue-plan-tools .room-modes { display:flex; gap:0; }
.venue-plan-tools .room-modes button.active { color:var(--blue); background:#eef5ff; border-color:#9ebff0; }
.venue-zoom { font-size:11px; min-width:32px; }
.venue-plan-help { position:absolute; bottom:4px; left:6px; padding:0; border:1px solid #dbe3ef; z-index:2; max-width:min(440px,90%); background:#f7fbfff2; border-radius:6px; }
.venue-plan-help summary { font-size:11px; padding:3px 6px; cursor:pointer; color:#64748b; }
.venue-plan-help p { padding:4px 8px; margin:0; line-height:1.6; }
.venue-gesture-state { bottom:28px; }
</style>

<style scoped>
.venue-plan-selection {
  flex-shrink: 0;
  font-size: 12px;
  padding: 6px 10px;
  border-top: 1px solid #dde5ef;
  background: #fff;
  color: #17233d;
  overflow-wrap: anywhere;
}
</style>
