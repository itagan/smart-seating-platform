<script setup lang="ts">
import { computed } from "vue";
import { SEAT_GLYPH_RADIUS } from "./venue-footprint";
import type { EntityKind, PresetSlot } from "./venue-draft-api";

/**
 * 只渲染父层传入的布局投影。
 * 展示图形从不分配席位 ID 或锚点 ID。
 */
const props = defineProps<{
  kind: EntityKind; width: number; depth: number; x: number; z: number;
  rotationY?: number; slots: readonly PresetSlot[]; preview?: boolean;
  /**
   * 仅在大场远景俯瞰时显式隐藏单个席位小圆与椅背弧线以削减成千上万个 SVG 节点开销，
   * 默认 false 保留所有候选幽灵与常规会场的完整席位绘制，放大或选中后立即恢复。
   */
  hideSeats?: boolean;
  /**
   * 显式确认候选使用蓝色包围框。指针试摆、拖动和未预览输入沿用临时反馈。
   */
  reviewCandidate?: boolean;
  entityId?: string; selected?: boolean; secondary?: boolean; selectable?: boolean; movable?: boolean; locked?: boolean; muted?: boolean; removing?: boolean;
  /**
   * 读屏名称，由父层按业务语义提供。
   * 缺省或全空白时回退稳定 entityId，可交互图形始终有名称。
   */
  accessibleLabel?: string;
  /**
   * 实际SVG投影的CSS像素/米，仅用于焦点装饰，不参与业务几何。
   */
  pixelsPerWorld?: number;
}>();
/**
 * 仅发出选择意图，组件不保存业务状态。
 */
const emit = defineEmits<{
  /**
   * 键盘请求选择这一稳定物品；toggle 为真表示 Ctrl/⌘ 加选或减选。
   * 最终选择由父层决定。
   */
  activate: [id: string, toggle: boolean];
}>();
/**
 * 按物品类型投影主体轮廓，坐标与席位共用局部米制坐标。
 */
const pieces = computed(() => {
  if (props.kind === "ROUND_TABLE" || props.kind === "THEATER") return [];
  if (props.kind === "U_SHAPE") return [
    { x: -1.325, z: -0.6, width: 0.25, depth: 1.2 },
    { x: 1.075, z: -0.6, width: 0.25, depth: 1.2 },
    { x: -1.325, z: 0.35, width: 2.65, depth: 0.25 },
  ];
  if (props.kind === "CLASSROOM") {
    if (props.depth < 1.0) {
      const deskDepth = Math.min(0.55, props.depth * 0.7);
      return [{ x: -props.width / 2, z: -deskDepth / 2, width: props.width, depth: deskDepth }];
    }
    return [-0.6, 0.3].map(z => ({
      x: -props.width / 2, z, width: props.width, depth: 0.3,
    }));
  }
  return [{ x: -props.width / 2, z: -props.depth / 2, width: props.width, depth: props.depth }];
});
/**
 * 无障碍入口只属于已确认的稳定物品：有 entityId、selectable 为真且不是预览，三者缺一不可。
 * 落位、变换、批量、微调和拖动的幽灵不进入 Tab 顺序，也不生成可访问身份；
 * 否则同一物品会被读屏念两遍，键盘还能“选中”一个尚未提交的预览。
 */
const interactiveId = computed(() => props.entityId && props.selectable && !props.preview ? props.entityId : undefined);
/**
 * 根 g 的交互属性：role、tabindex、aria-label 和 aria-pressed。
 * 整组出现或整组缺席，不会留下只有 tabindex 而没有名称/状态的半成品按钮。
 */
const access = computed(() => {
  /*
   * 读取当前有效身份，预览或保护状态下不生成入口。
   */
  const id = interactiveId.value;
  return id ? {
    role: "button", tabindex: 0,
    "aria-label": props.accessibleLabel?.trim() ? props.accessibleLabel : id,
    "aria-pressed": !!props.selected,
  } : {};
});
/**
 * 只把“请求选择这个稳定身份”转发给父层：本组件不持有选择、不写命令、不移动焦点、不监听全局按键。
 * 可交互图形上的 Enter/空格一律消费，不再向画布冒泡，冒泡阶段的上层处理不会把同一次空格再当作平移键；
 * 长按产生的自动重复同样消费但不再 emit，既不会连续切换选择，空格长按也不会让页面翻页。
 * 窗口捕获阶段的监听先于这里执行，这里拦不住，是否接管空格由画布接线按焦点位置判断。
 * Alt 组合及其它按键原样放行，留给浏览器和画布已有的快捷键。
 */
function activateByKey(event: KeyboardEvent) {
  /*
   * 每次按键重新读取身份，避免入口失效后沿用旧值。
   */
  const id = interactiveId.value;
  if (!id || event.altKey || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault(); event.stopPropagation();
  if (!event.repeat) emit("activate", id, event.ctrlKey || event.metaKey);
}
/**
 * 焦点框覆盖主体与所有席位，外扩量换算自 4 CSS 像素。
 * 这些边框均为装饰，既不参与命中，也不产生稳定身份或席位。
 */
const focusBox = computed(() => {
  /*
   * 投影缺失时使用安全比例；该回退只影响装饰尺寸。
   */
  const scale = Number.isFinite(props.pixelsPerWorld) && props.pixelsPerWorld! > 0 ? props.pixelsPerWorld! : 1;
  /*
   * 将屏幕间距换算为局部单位，缩放后仍保留四像素留白。
   */
  const padding = 4 / scale;
  /*
   * 主体与席位的四边并集，不读取DOM布局，也不改变业务占地。
   */
  const minX = Math.min(-props.width / 2, ...props.slots.map(seat => seat.x - SEAT_GLYPH_RADIUS)) - padding;
  const maxX = Math.max(props.width / 2, ...props.slots.map(seat => seat.x + SEAT_GLYPH_RADIUS)) + padding;
  const minZ = Math.min(-props.depth / 2, ...props.slots.map(seat => seat.z - SEAT_GLYPH_RADIUS)) - padding;
  const maxZ = Math.max(props.depth / 2, ...props.slots.map(seat => seat.z + SEAT_GLYPH_RADIUS)) + padding;
  return { x: minX, y: minZ, width: maxX - minX, height: maxZ - minZ };
});
/**
 * 选中与确认候选沿用原型框：以主体尺寸加固定外沿标示编辑对象。
 * 剧院式没有桌面，沿用完整排面轮廓。键盘焦点单独覆盖所有席位。
 * 视觉框不参与候选取景、房间校验或指针命中。
 */
const outlineBox = computed(() => {
  if (props.kind === "THEATER") return focusBox.value;
  const margin = .35;
  return {
    x: -props.width / 2 - margin, y: -props.depth / 2 - margin,
    width: props.width + margin * 2, height: props.depth + margin * 2,
  };
});

/**
 * 为各类桌椅计算 2D 椅背朝向角（度），使长桌、课桌式、U 型与剧院式同样呈现朝向一致的椅背弧线。
 */
const seatBackrests = computed(() => {
  if (props.hideSeats || !props.slots.length) return [];
  if (props.kind === "THEATER") {
    return props.slots.map(slot => ({ slot: slot.slot, x: slot.x, z: slot.z, deg: 90 }));
  }
  return props.slots.map(slot => {
    let rad = Math.atan2(slot.z, slot.x);
    if (props.kind !== "ROUND_TABLE" && pieces.value.length) {
      let best = Infinity;
      for (const p of pieces.value) {
        const cx = Math.max(p.x, Math.min(p.x + p.width, slot.x));
        const cz = Math.max(p.z, Math.min(p.z + p.depth, slot.z));
        const dist = Math.hypot(slot.x - cx, slot.z - cz);
        if (dist < best && dist > 0.001) {
          best = dist;
          rad = Math.atan2(slot.z - cz, slot.x - cx);
        }
      }
    }
    return { slot: slot.slot, x: slot.x, z: slot.z, deg: (rad * 180) / Math.PI };
  });
});
</script>

<template>
  <!-- role/tabindex/aria-* 仅随可交互条件整组绑定；幽灵与不可选图形保持纯展示，不参与焦点。 -->
  <g :transform="`translate(${x} ${z}) rotate(${-(rotationY || 0) * 180 / Math.PI})`"
     :data-venue-entity="entityId" :data-locked="locked ? 'true' : undefined"
     :class="{ preview, reviewCandidate, equipment: !slots.length, selected, secondary, selectable, movable, locked, muted, removing }"
     v-bind="access" @keydown="activateByKey">
    <ellipse v-if="kind === 'ROUND_TABLE'" :rx="width / 2" :ry="depth / 2" vector-effect="non-scaling-stroke" />
    <path v-if="kind === 'ROUND_TABLE' && width > 0.6 && depth > 0.6" class="table-inner-ring"
          :d="`M ${width / 2 - 0.14} 0 A ${width / 2 - 0.14} ${depth / 2 - 0.14} 0 1 0 ${-(width / 2 - 0.14)} 0 A ${width / 2 - 0.14} ${depth / 2 - 0.14} 0 1 0 ${width / 2 - 0.14} 0`"
          aria-hidden="true" vector-effect="non-scaling-stroke" />
    <rect v-for="part in pieces" :key="`${part.x}:${part.z}`" :x="part.x" :y="part.z" :width="part.width"
          :height="part.depth" rx=".06" vector-effect="non-scaling-stroke" />
    <line v-if="kind === 'SCREEN' || kind === 'RECEPTION_DESK'" class="screen-face-line" :x1="-width / 2 + 0.08" :y1="depth / 2 - 0.02" :x2="width / 2 - 0.08" :y2="depth / 2 - 0.02" aria-hidden="true" vector-effect="non-scaling-stroke" />
    <line v-if="kind === 'STAGE' && depth >= 0.8" class="stage-step-line" :x1="-width / 2 + 0.14" :y1="depth / 2 - 0.14" :x2="width / 2 - 0.14" :y2="depth / 2 - 0.14" aria-hidden="true" vector-effect="non-scaling-stroke" />
    <g v-if="kind === 'STAGE' && width >= 2.5 && depth >= 0.8" class="stage-stairs" aria-hidden="true">
      <rect :x="-width * 0.34 - 0.4" :y="depth / 2 - 0.14" width="0.8" height="0.14" vector-effect="non-scaling-stroke" />
      <rect :x="width * 0.34 - 0.4" :y="depth / 2 - 0.14" width="0.8" height="0.14" vector-effect="non-scaling-stroke" />
    </g>
    <line v-if="kind === 'LONG_TABLE' && width >= 1.8 && depth >= 0.7" class="table-runner-line" :x1="-width * 0.4" :y1="0" :x2="width * 0.4" :y2="0" aria-hidden="true" vector-effect="non-scaling-stroke" />
    <path v-if="kind === 'VIP_SOFA'" class="sofa-backrest"
          :d="`M ${-width / 2 + 0.12} ${depth / 2 - 0.12} V ${-depth / 2 + 0.14} H ${width / 2 - 0.12} V ${depth / 2 - 0.12}`"
          aria-hidden="true" vector-effect="non-scaling-stroke" />
    <g v-if="kind === 'VIP_SOFA'" class="sofa-cushions" aria-hidden="true">
      <rect :x="-width * 0.38" :y="-depth * 0.24" width="0.22" height="0.16" rx=".03" vector-effect="non-scaling-stroke" />
      <rect :x="width * 0.38 - 0.22" :y="-depth * 0.24" width="0.22" height="0.16" rx=".03" vector-effect="non-scaling-stroke" />
    </g>
    <g v-if="kind === 'AV_BOOTH'" class="av-monitors" aria-hidden="true">
      <rect :x="-width * 0.34" :y="-depth * 0.2" :width="width * 0.28" :height="depth * 0.28" rx=".04" vector-effect="non-scaling-stroke" />
      <rect :x="width * 0.06" :y="-depth * 0.2" :width="width * 0.28" :height="depth * 0.28" rx=".04" vector-effect="non-scaling-stroke" />
    </g>
    <g v-if="kind === 'PODIUM'" class="podium-detail" aria-hidden="true">
      <rect :x="-width * 0.34" :y="-depth * 0.3" :width="width * 0.68" :height="depth * 0.6" rx=".04" vector-effect="non-scaling-stroke" />
      <circle :cx="width * 0.14" :cy="-depth * 0.08" r=".045" vector-effect="non-scaling-stroke" />
    </g>
    <g v-if="kind === 'CAMERA_SPOT'" class="camera-cone" aria-hidden="true">
      <circle cx="0" cy="0" :r="Math.min(width, depth) * 0.24" vector-effect="non-scaling-stroke" />
      <path :d="`M ${-width * 0.2} ${-depth * 0.18} L 0 ${-depth * 0.45} L ${width * 0.2} ${-depth * 0.18}`" vector-effect="non-scaling-stroke" />
    </g>
    <!-- 剧院式无桌面，淡色占地仅帮助辨认排布边界，不参与选中、碰撞或席位命中。 -->
    <rect v-if="kind === 'THEATER' && !preview" class="theater-footprint" :x="-width / 2" :y="-depth / 2"
          :width="width" :height="depth" rx=".08" aria-hidden="true" vector-effect="non-scaling-stroke" />
    <g v-if="seatBackrests.length" class="seat-backrests" aria-hidden="true">
      <path v-for="back in seatBackrests" :key="`back-${back.slot}`" d="M 0.14 -0.17 A 0.22 0.22 0 0 1 0.14 0.17" vector-effect="non-scaling-stroke"
            :transform="`translate(${back.x} ${back.z}) rotate(${back.deg})`" />
    </g>
    <circle v-for="slot in hideSeats ? [] : slots" :key="slot.slot" :cx="slot.x" :cy="slot.z" :r="SEAT_GLYPH_RADIUS" vector-effect="non-scaling-stroke" />
    <rect v-if="selected && !preview && !muted && !removing" v-bind="outlineBox" rx=".14" data-selection-outline
      class="selection-outline" aria-hidden="true" vector-effect="non-scaling-stroke" />
    <rect v-if="reviewCandidate && !removing" v-bind="outlineBox" rx=".14" class="candidate-outline"
      aria-hidden="true" vector-effect="non-scaling-stroke" />
    <rect v-if="interactiveId" v-bind="focusBox" data-focus-ring class="focus-ring" aria-hidden="true"
      vector-effect="non-scaling-stroke" />
    <text v-if="locked && !preview && !muted" class="object-lock-mark"
          :x="depth >= 0.5 ? width / 2 - 0.14 : width / 2 + 0.12"
          :y="depth >= 0.5 ? -depth / 2 + 0.12 : 0"
          :font-size="Math.min(0.32, Math.max(0.24, Math.min(width, depth) * 0.22))"
          :text-anchor="depth >= 0.5 ? 'end' : 'start'"
          :dominant-baseline="depth >= 0.5 ? 'hanging' : 'central'"
          aria-hidden="true">已锁</text>
  </g>
</template>

<style scoped lang="less">
g { fill:#eef2f7; stroke:#71849e; stroke-width:1.15; pointer-events:none; }
g.selected { fill:#b4d3ff; stroke:#4167a5; stroke-width:1.5; }
g.locked.selected { fill:#eceff5; stroke:#6b778c; }
/* 次选仍参与选择与命中，只有视觉描边降一级。 */
g.selected.secondary { fill:#e9f1fd; stroke:#6386bd; stroke-width:1.15; }
g.selectable { pointer-events:visiblePainted; cursor:pointer; transition: fill .12s ease, stroke .12s ease; }
g.selectable:not(.selected,.preview,.removing,.muted):hover { fill:#dceafc; stroke:#4167a5; stroke-width:1.35; }
g.selectable:not(.selected,.preview,.removing,.muted):hover > circle { stroke:#4167a5; }
g.movable { cursor:grab; }
g.locked.selectable { cursor:default; }
.object-lock-mark { fill:#925812; stroke:#ffffff; stroke-width:2px; paint-order:stroke; font-weight:600; pointer-events:none; vector-effect:non-scaling-stroke; }
g.muted { opacity:.34; }
g.preview { fill:#e9e6ff; stroke:#5b50bb; stroke-dasharray:3 2; }
g.removing { fill:#fbe6e8; stroke:#a52a3b; stroke-dasharray:4 3; }
circle { fill:#fff; }
g:not(.selected,.preview,.removing) > circle { stroke:#7c91ac; stroke-width:1; }
.theater-footprint { fill:#f6f9fd; stroke:#a9bad0; stroke-width:1; stroke-dasharray:3 2; pointer-events:none; }
.table-inner-ring { fill:none; stroke:#c8d4e5; stroke-width:.9; pointer-events:none; }
g.selected > .table-inner-ring { stroke:#8db9f8; }
g.secondary > .table-inner-ring { stroke:#c3d6f2; }
.screen-face-line { fill:none; stroke:#4167a5; stroke-width:1.8; stroke-linecap:round; pointer-events:none; }
.stage-step-line { fill:none; stroke:#94a8c4; stroke-width:1.1; stroke-dasharray:4 2; pointer-events:none; }
.stage-stairs rect { fill:#e2e8f0; stroke:#71849e; stroke-width:1; pointer-events:none; }
.table-runner-line { fill:none; stroke:#c8d4e5; stroke-width:1.1; stroke-linecap:round; pointer-events:none; }
g.selected > .table-runner-line { stroke:#8db9f8; }
.sofa-backrest { fill:none; stroke:#475569; stroke-width:2.2; stroke-linecap:round; stroke-linejoin:round; pointer-events:none; }
.sofa-cushions rect { fill:#cbd5e1; stroke:#64748b; stroke-width:.9; pointer-events:none; }
.av-monitors rect { fill:#cbd5e1; stroke:#475569; stroke-width:1; pointer-events:none; }
.podium-detail rect { fill:none; stroke:#71849e; stroke-width:1; pointer-events:none; }
.podium-detail circle { fill:#4167a5; stroke:none; pointer-events:none; }
.camera-cone circle,.camera-cone path { fill:none; stroke:#4167a5; stroke-width:1.4; stroke-linecap:round; stroke-linejoin:round; pointer-events:none; }
.seat-backrests path { fill:none; stroke:#8da1bc; stroke-width:1.25; stroke-linecap:round; pointer-events:none; }
g.selected > .seat-backrests path { stroke:#4167a5; }
/* 只调整等待确认的投影色，失败和临时手势仍保留原有反馈。 */
g.reviewCandidate:not(.removing) { fill:#c4dcff; stroke:#71849e; stroke-width:1.15; stroke-dasharray:none; }
g.reviewCandidate:not(.removing) > circle { stroke:#7c91ac; stroke-width:1; }
.candidate-outline { fill:none; stroke:#5b96ff; stroke-width:1.2; stroke-dasharray:3 2; pointer-events:none; }
/*
 * Chromium 对 SVG 鼠标焦点也可能绘制原生 outline，且会按世界坐标放大。
 * 确认物品统一屏蔽原生描边，键盘仍用非缩放装饰框提示。
 */
g[data-venue-entity]:focus { outline:none; }
.selection-outline { fill:none; stroke:#1769ed; stroke-width:1.5; stroke-dasharray:3 2; pointer-events:none; }
g.locked > .selection-outline { stroke:#8a94a6; stroke-dasharray:4 3; }
g.secondary > .selection-outline { stroke:#97accb; stroke-dasharray:2 2; }
.focus-ring { display:none; fill:none; stroke:#17233d; stroke-width:2; pointer-events:none; }
g:focus-visible > .focus-ring { display:block; }
</style>
