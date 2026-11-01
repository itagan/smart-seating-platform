<script setup lang="ts">
import {recordVenuePhase} from "./venue-performance";
import { seatCode } from "./table-configuration";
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
} from "@tabler/icons-vue";
import { worldPoint, bodyParts, type ObjectCommand } from "./room-objects";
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
  type VenueGesture,
} from "./venue-gesture";
const gridId = `venue-grid-${useId()}`;
const props = defineProps<{
  room: Room;
  state: RoomState;
  objects: readonly RoomObject[];
  features?: readonly SpaceFeature[];
  report?: SpaceCheckReport;
  selected: string;
  selectedIds: readonly string[];
  canEdit: boolean;
  busy: boolean;
  activityId: string;
  workspaceRevision: number;
  placement: Placement | null;
  visible: boolean;
  viewport?: Viewport | null;
}>();
const emit = defineEmits<{
  select: [string];
  "select-many": [string[]];
  viewport: [Viewport];
  commit: [VenueEdit, Placement?];
  busy: [boolean];
  "placement-end": [];
  message: [string];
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
const zoom = computed(() =>
  Math.round((fit.value.width / view.value.width) * 100),
);
const selected = computed(() =>
  props.objects.find((o) => o.entityId === props.selected),
);
const selectedObjects = computed(() =>
  props.objects.filter((o) => props.selectedIds.includes(o.entityId)),
);
const previewIds = computed(() => {
  const c = temporary.value;
  if (!c) return new Set<string>();
  return new Set(
    c.type === "CreateObject"
      ? [c.object.entityId]
      : c.type === "CopyObject"
        ? [c.newId]
        : c.type === "BatchTransformObject"
          ? c.moves.map((m) => m.entityId)
          : c.type === "ArrangeObjects"
            ? [c.entityId, ...c.newIds]
            : [c.entityId],
  );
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
  COLUMN: { fill: "#d8dcE5", stroke: "#5b6473", label: "柱体" },
  NO_PLACEMENT: { fill: "#ffe9ec", stroke: "#c83242", label: "禁放" },
  CHANNEL: { fill: "#fff6dd", stroke: "#b7791f", label: "通道" },
} as const;
const failMarkers = computed(() =>
  props.report?.baseRevision === props.state.revision
    ? props.report.issues.filter(
        (item): item is typeof item & { x: number; z: number } =>
          item.status === "FAIL" && item.x !== undefined && item.z !== undefined,
      )
    : [],
);
const drag = shallowRef<VenueGesture | null>(null),
  temporary = shallowRef<ObjectCommand | null>(null),
  placementPoint = ref<Point | null>(null);
let placementFence: {
  activityId: string;
  workspaceRevision: number;
  revision: number;
} | null = null;
const active = computed(() => !!drag.value || !!props.placement);
watch(active, (b) => emit("busy", b), { immediate: true });
const live = computed(() =>
  temporary.value ? projectEdit(props.state, temporary.value) : props.objects,
);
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
  return o?.entity ? worldPoint(o.entity, 0, -o.entity.depth / 2 - 0.85) : null;
});
const marquee = shallowRef<{
  pointerId: number;
  from: Point;
  to: Point;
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
  marquee.value = null;
  temporary.value = null;
  for (const id of [d?.start.pointerId, marqueePointer])
    if (id !== undefined && svg.value?.hasPointerCapture(id))
      svg.value.releasePointerCapture(id);
}
function cancelInteraction(message = true, reason = "external") {
  const has = !!drag.value || !!props.placement || !!marquee.value;
  release();
  placementPoint.value = null;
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
defineExpose({ cancelInteraction, suspendInteraction, step, locate, locateBounds:(bounds:Pick<RoomObject,"minX"|"maxX"|"minZ"|"maxZ">)=>{suspendInteraction();view.value=focusViewport(fit.value,bounds);focusCanvas();}, locatePoint: (x: number, z: number) => { suspendInteraction(); view.value = { ...view.value, x: x - view.value.width / 2, z: z - view.value.depth / 2 }; } });
function focusCanvas() {
  svg.value?.focus({ preventScroll: true });
}
function chooseTool(value: string) {
  cancelInteraction(false);
  tool.value = value;
  focusCanvas();
}
function reset() {
  suspendInteraction();
  view.value = { ...fit.value };
  focusCanvas();
}
function locate() {
  if (!selected.value) return;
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
function start(e: PointerEvent, id?: string, rotate = false) {
  if (drag.value || e.button > 1) return;
  const pan = e.button === 1 || space.value || tool.value === "pan";
  if (!pan && props.busy) return;
  e.preventDefault();
  focusCanvas();
  const o = id ? props.objects.find((o) => o.entityId === id) : undefined;
  if (!pan && !props.placement && o) {
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      const next = props.selectedIds.includes(o.entityId)
        ? props.selectedIds.filter((n) => n !== o.entityId)
        : [...props.selectedIds, o.entityId];
      emit("select-many", next);
      return;
    }
    if (!(props.selectedIds.length > 1 && props.selectedIds.includes(o.entityId)))
      emit("select", o.entityId);
  }
  if (!pan && !props.placement && !o) {
    if (tool.value === "select" && !space.value) {
      marquee.value = {
        pointerId: e.pointerId,
        from: point(e),
        to: point(e),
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
  if (intent.mode === "move-many" && intent.objects.some((n) => n.entity?.locked)) {
    emit("message", "多选包含布局锁定对象；请先取消选择或获得授权解锁。");
    return;
  }
  const fence =
    intent.mode === "place"
      ? placementFence!
      : {
          activityId: props.activityId,
          workspaceRevision: props.workspaceRevision,
          revision: props.state.revision,
        };
  drag.value = beginGesture(intent, e, matrix(), view.value, fence);
  svg.value?.setPointerCapture(e.pointerId);
  if (intent.mode === "place") showPlacement(e);
}
function move(e: PointerEvent) {
  if (marquee.value) {
    if (marquee.value.pointerId !== e.pointerId) return;
    marquee.value = { ...marquee.value, to: point(e) };
    return;
  }
  if (!drag.value) {
    showPlacement(e);
    return;
  }
  const projection = updateGesture(drag.value, e);
  if (!projection) return;
  drag.value = projection.gesture;
  if (drag.value.mode === "pan") view.value = projection.view;
  else temporary.value = projection.command;
}
function leave() {
  if (drag.value) return; // Captured pointers keep their projection outside SVG.
  temporary.value = null;
  placementPoint.value = null;
}
function end(e: PointerEvent) {
  if (marquee.value) {
    if (marquee.value.pointerId !== e.pointerId) return;
    const r = marqueeRect.value;
    const next = props.objects
      .filter((o) => o.minX >= r!.x && o.maxX <= r!.x + r!.width &&
        o.minZ >= r!.z && o.maxZ <= r!.z + r!.depth)
      .map((o) => o.entityId);
    const moved = Math.hypot(
      marquee.value.to.x - marquee.value.from.x,
      marquee.value.to.z - marquee.value.from.z,
    ) >= 4 / Math.max(1, fit.value.width / pixels.value.width);
    marquee.value = null;
    if (svg.value?.hasPointerCapture(e.pointerId))
      svg.value.releasePointerCapture(e.pointerId);
    if (moved) emit("select-many", next);
    else emit("select", "");
    return;
  }
  const completed = finishGesture(drag.value, e);
  if (!completed) return; // An unrelated release must not place or finish anything.
  const mode = completed.gesture.mode;
  if (mode === "pan") view.value = completed.view;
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
  }
}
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
  if (
    e.code === "Space" &&
    !(e.target instanceof Element && e.target.closest("button,a"))
  ) {
    e.preventDefault();
    space.value = true;
  }
}
function up(e: KeyboardEvent) {
  if (e.code === "Space") space.value = false;
}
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
let resize: ResizeObserver | undefined;
onMounted(() => {
  svg.value?.addEventListener("wheel", wheel, { passive: false });
  window.addEventListener("keydown", key);
  window.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  document.addEventListener("visibilitychange", documentVisibility);
  resize = new ResizeObserver((entries) => {
    const r = entries[0]?.contentRect;
    if (r) pixels.value = { width: r.width || 1, height: r.height || 1 };
    if (drag.value) cancelInteraction(true,"resize");
  });
  if (host.value) resize.observe(host.value);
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
  svg.value?.removeEventListener("wheel", wheel);
  window.removeEventListener("keydown", key);
  window.removeEventListener("keyup", up);
  window.removeEventListener("blur", blur);
  document.removeEventListener("visibilitychange", documentVisibility);
  emit("busy", false);
});
</script>
<template>
  <section
    class="venue-plan-editor"
    :style="{ '--venue-label-size': `${labelSize}px` }"
    aria-label="会场二维编辑器"
  >
    <Teleport defer to="#venue-plan-tools">
    <div v-show="visible" class="venue-plan-tools">
      <div class="room-modes" role="group" aria-label="画布工具">
        <button :aria-pressed="tool === 'select'" @click="chooseTool('select')">
          <IconPointer :size="16" />选择</button
        ><button :aria-pressed="tool === 'pan'" @click="chooseTool('pan')">
          <IconHandStop :size="16" />平移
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
      v-if="placement || (drag && drag.mode !== 'pan')"
      class="venue-gesture-state"
      role="status"
    >
      {{
        placement
          ? `${placement.repeat ? '连续放置' : '放置预览'} · 单击创建，Esc取消`
          : drag?.mode === 'move-many'
            ? `整体移动预览 · ${selectedIds.length}个对象`
          : "变换预览 · 松手校验提交，Esc取消"
      }}<span v-if="temporary?.type === 'TransformObject'"
        >X {{ temporary.x.toFixed(3) }} / Z {{ temporary.z.toFixed(3) }} 米 ·
        {{ ((temporary.rotationY * 180) / Math.PI).toFixed(1) }}°</span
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
        :class="{
          'pan-tool': tool === 'pan' || space,
          'is-panning': drag?.mode === 'pan',
          'is-placing': placement,
        }"
        preserveAspectRatio="xMidYMid meet"
        @pointerdown="start($event)"
        @pointermove="move"
        @pointerleave="leave"
        @pointerup="end"
        @pointercancel="cancelInteraction(true,'pointercancel')"
        @lostpointercapture="(drag || marquee) && cancelInteraction(true,'lostpointercapture')"
        @contextmenu.prevent
      >
        <defs><pattern :id="gridId" patternUnits="userSpaceOnUse" width=".5" height=".5"><rect width=".5" height=".5" fill="#fbfdff"/><path d="M .5 0 H 0 V .5" fill="none" stroke="#dfe9f5" stroke-width=".012"/></pattern></defs>
        <rect
          x="0"
          y="0"
          :width="room.width"
          :height="room.depth"
          :fill="`url(#${gridId})`"
          stroke="#6b85a5"
          stroke-width=".045"
        />
        <path
          d="M 0 1.5 L 0 0 L 1.5 0"
          fill="none"
          stroke="#1769ed"
          stroke-width=".06"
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
          :data-feature-id="feature.featureId"
          :data-feature-kind="feature.kind"
          pointer-events="none"
        >
          <rect
            :x="feature.x - feature.width / 2"
            :y="feature.z - feature.depth / 2"
            :width="feature.width"
            :height="feature.depth"
            :fill="featureVisual[feature.kind].fill"
            :stroke="featureVisual[feature.kind].stroke"
            :stroke-width=".045"
            :stroke-dasharray="feature.kind === 'NO_PLACEMENT' ? '.14 .09' : undefined"
            opacity=".78"
          />
          <path
            v-if="feature.kind === 'ENTRANCE'"
            :d="`M ${feature.x - Math.min(.6, feature.width / 4)} ${feature.z} H ${feature.x + Math.min(.6, feature.width / 4)} M ${feature.x + Math.min(.25, feature.width / 8)} ${feature.z - Math.min(.22, feature.depth / 4)} L ${feature.x + Math.min(.6, feature.width / 4)} ${feature.z} L ${feature.x + Math.min(.25, feature.width / 8)} ${feature.z + Math.min(.22, feature.depth / 4)}`"
            fill="none"
            :stroke="featureVisual.ENTRANCE.stroke"
            stroke-width=".06"
          />
          <text
            :x="feature.x"
            :y="feature.z + .06"
            text-anchor="middle"
            style="font-size:.2px;fill:#17233d"
          >
            {{ featureVisual[feature.kind].label }} · {{ feature.name }}
          </text>
        </g>
        <g v-if="report" pointer-events="none">
          <g v-for="item in failMarkers" :key="`${item.checkId}-${item.x}-${item.z}`">
            <circle :cx="item.x" :cy="item.z" r=".35" fill="none" stroke="#c83242" stroke-width=".07" />
            <line :x1="item.x - .22" :y1="item.z - .22" :x2="item.x + .22" :y2="item.z + .22" stroke="#c83242" stroke-width=".07" />
            <line :x1="item.x + .22" :y1="item.z - .22" :x2="item.x - .22" :y2="item.z + .22" stroke="#c83242" stroke-width=".07" />
          </g>
        </g>
        <g
          v-for="o in live"
          :key="o.entityId"
          :data-entity-id="o.entityId"
          role="button"
          tabindex="0"
          :aria-label="`选择${o.entity?.name || o.entityId}（实例${o.entityId.slice(0, 6)}）`"
          :transform="
            o.entity
              ? `translate(${o.entity.x},${o.entity.z}) rotate(${(-o.entity.rotationY * 180) / Math.PI})`
              : ''
          "
          :class="{
            'venue-object-selected': props.selectedIds.includes(o.entityId),
            'venue-object-preview': previewIds.has(o.entityId),
          }"
          @pointerdown.stop="start($event, o.entityId)"
          @keydown.enter.stop.prevent="!busy && emit('select', o.entityId)"
        >
          <template v-if="o.entity">
            <ellipse
              v-if="o.entity.kind === '圆桌'"
              :rx="o.entity.width / 2"
              :ry="o.entity.depth / 2"
              :fill="props.selectedIds.includes(o.entityId) ? '#b4d3ff' : '#dce5f1'"
              stroke="#5276a2"
              stroke-width=".045"
            />
            <rect
              v-for="(part, i) in bodyParts(o.entity)"
              :key="i"
              :x="part.x - part.width / 2"
              :y="part.z - part.depth / 2"
              :width="part.width"
              :height="part.depth"
              :fill="props.selectedIds.includes(o.entityId) ? '#b4d3ff' : '#dce5f1'"
              stroke="#5276a2"
              stroke-width=".045"
            />
            <circle
              v-for="seat in o.entity.seats"
              :key="seat.seatId"
              :data-seat-id="seat.seatId" :data-anchor-id="seat.anchorId"
              :cx="seat.x"
              :cy="seat.z"
              r=".2"
              :fill="
                state.assignments.some((a) => a.seatId === seat.seatId)
                  ? '#d6a23f'
                  : '#fff'
              "
              stroke="#1769ed"
              stroke-width=".035"
            />
            <text v-for="(seat, i) in o.entity.seats" :key="'code-' + seat.seatId" :x="seat.x" :y="seat.z + .06" text-anchor="middle" style="font-size:.16px;pointer-events:none;fill:#17233d">{{ seatCode(seat, i) }}</text>
            <rect
              v-if="props.selectedIds.includes(o.entityId)"
              :x="-o.entity.width / 2 - 0.35"
              :y="-o.entity.depth / 2 - 0.35"
              :width="o.entity.width + 0.7"
              :height="o.entity.depth + 0.7"
              fill="none"
              :stroke="boundsError ? '#c83242' : '#1769ed'"
              stroke-width=".055"
              stroke-dasharray=".16 .1"
              pointer-events="none"
            />
            <text y=".08" text-anchor="middle" class="venue-object-label">
              {{ o.entity.kind }}
            </text>
          </template>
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
        <g
          v-if="
            handle && selectedIds.length === 1 &&
            selected?.entity &&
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
        >
          <line
            :x1="selected.entity.x"
            :y1="selected.entity.z"
            :x2="handle.x"
            :y2="handle.z"
            stroke="#1769ed"
            stroke-width=".045"
            pointer-events="none"
          />
          <circle
            :cx="handle.x"
            :cy="handle.z"
            r=".22"
            fill="#fff"
            stroke="#1769ed"
            stroke-width=".06"
            style="cursor: crosshair"
          />
        </g>
      </svg>
    </div>
    <details class="venue-plan-help"><summary>操作帮助</summary><p>
      拖动对象移动 · 框选/⌘点或☑多选 · 多选拖动整体移动 · 滚轮缩放 · 空格＋拖动平移 · Esc逐层取消 · Ctrl/⌘
      Z撤销。布局几何与人员分配分离；空间问题以检查报告为准，未执行不显示合格。
    </p></details>
  </section>
</template>
<style scoped>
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
  min-height: 30px;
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
.venue-marquee {
  fill: rgba(23, 105, 237, 0.08);
  stroke: #1769ed;
  stroke-width: 0.045;
  stroke-dasharray: 0.14 0.1;
}
.venue-object-label {
  font-size: var(--venue-label-size);
  pointer-events: none;
  fill: #17233d;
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
  background: #eff5ff;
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

.venue-plan-tools { border:0; border-radius:6px; padding:0; background:transparent; gap:3px; flex-wrap:nowrap; }
.venue-plan-tools button { padding:4px 7px; }
.venue-plan-tools .room-modes { display:flex; gap:0; }
.venue-zoom { font-size:11px; min-width:32px; }
.venue-plan-help { position:absolute; bottom:4px; left:6px; padding:0; border:0; z-index:2; max-width:min(440px,90%); background:#ffffffed; border-radius:4px; }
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
