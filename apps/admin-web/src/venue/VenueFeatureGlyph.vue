<script setup lang="ts">
import type { FeatureInput } from "./venue-features";
defineProps<{
  feature: Pick<FeatureInput, "kind" | "name" | "x" | "z" | "width" | "depth">;
  featureId?: string; selected?: boolean; preview?: boolean; removing?: boolean; muted?: boolean;
  selectable?: boolean; locked?: boolean; labelSize: number;
  /**
   * 确认态名称交由统一屏幕避让层渲染；独立候选保留自身名称。
   */
  hideLabel?: boolean;
}>();
const emit = defineEmits<{ select: [id: string]; dragStart: [id: string, event: PointerEvent] }>();
</script>

<template>
  <!-- 物理尺寸使用房间坐标；线宽保持屏幕像素，文字字号由父层统一按投影比例换算。 -->
  <g :data-feature-id="featureId" :data-locked="locked ? 'true' : undefined"
     :class="['space-glyph', feature.kind.toLowerCase(), { selected, preview, removing, muted, selectable, locked }]"
     @pointerdown="event => { if (selectable && featureId) { event.stopPropagation(); emit('dragStart', featureId, event); } }">
    <title>{{ feature.name }}{{ locked ? '（已锁定）' : '' }}</title>
    <rect :class="{ 'zone-fill': feature.kind === 'ZONE' || feature.kind === 'NO_PLACEMENT' }"
          :x="feature.x - feature.width / 2" :y="feature.z - feature.depth / 2"
          :width="feature.width" :height="feature.depth" vector-effect="non-scaling-stroke" />
    <!-- 大面积分区与禁放区仅在边框 12px 命中带响应选中与拖拽，内部填充保持鼠标穿透。 -->
    <rect v-if="selectable && (feature.kind === 'ZONE' || feature.kind === 'NO_PLACEMENT')"
          class="zone-border-hit"
          :x="feature.x - feature.width / 2" :y="feature.z - feature.depth / 2"
          :width="feature.width" :height="feature.depth" vector-effect="non-scaling-stroke" />
    <path v-if="feature.kind === 'NO_PLACEMENT'" :d="'M ' + (feature.x - feature.width / 2) + ' ' + (feature.z - feature.depth / 2)
      + ' L ' + (feature.x + feature.width / 2) + ' ' + (feature.z + feature.depth / 2)"
          vector-effect="non-scaling-stroke" />
    <path v-else-if="feature.kind === 'ENTRANCE' || feature.kind === 'EMERGENCY_EXIT'"
          :class="['feature-guide', feature.kind.toLowerCase()]"
          :d="`M ${feature.x - Math.min(feature.width * 0.16, 0.35)} ${feature.z + (feature.kind === 'ENTRANCE' ? -feature.depth * 0.18 : feature.depth * 0.18)} L ${feature.x} ${feature.z + (feature.kind === 'ENTRANCE' ? -feature.depth * 0.42 : feature.depth * 0.42)} L ${feature.x + Math.min(feature.width * 0.16, 0.35)} ${feature.z + (feature.kind === 'ENTRANCE' ? -feature.depth * 0.18 : feature.depth * 0.18)}`"
          vector-effect="non-scaling-stroke" />
    <line v-else-if="feature.kind === 'CHANNEL'" class="channel-center-line"
          :x1="feature.x" :y1="feature.z - feature.depth * 0.42"
          :x2="feature.x" :y2="feature.z + feature.depth * 0.42"
          vector-effect="non-scaling-stroke" />
    <text v-if="!hideLabel" :x="feature.x" :y="feature.z" :font-size="labelSize" text-anchor="middle" dominant-baseline="central">{{ feature.name }}</text>
    <text v-if="locked" class="lock-mark" :x="feature.x + feature.width / 2 - 0.15" :y="feature.z - feature.depth / 2 + 0.15"
          :font-size="labelSize * 0.8" text-anchor="end" dominant-baseline="hanging">已锁</text>
  </g>
</template>

<style scoped>
.space-glyph { pointer-events:none; }
.space-glyph rect { stroke:#748cac; fill:#c5d9f51f; stroke-width:1; }
.space-glyph.selectable { pointer-events:auto; cursor:grab; }
.space-glyph.selectable:not(.selected,.preview,.removing,.muted):hover rect { stroke-width:1.7; filter:brightness(0.96); }
.space-glyph.selectable .zone-fill { pointer-events:none; }
.space-glyph.selectable .zone-border-hit { fill:none; stroke:transparent; stroke-width:12; pointer-events:stroke; cursor:grab; }
.space-glyph.entrance rect { stroke:#408074; fill:#6ab6a32b; }
.space-glyph.emergency_exit rect { stroke:#15803d; fill:#4ade802b; stroke-dasharray:4 2; }
.space-glyph.channel rect { stroke:#a07f35; fill:#f4d98729; stroke-dasharray:6 3; }
.space-glyph.column rect { stroke:#5b6476; fill:#858fa959; }
.space-glyph.no_placement rect { stroke:#a1646d; fill:#c98c9824; stroke-dasharray:3 3; }
.space-glyph path { stroke:#a1646d; stroke-width:1; fill:none; }
.space-glyph path.feature-guide.entrance { stroke:#059669; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; }
.space-glyph path.feature-guide.emergency_exit { stroke:#15803d; stroke-width:1.6; stroke-linecap:round; stroke-linejoin:round; }
.space-glyph line.channel-center-line { stroke:#b45309; stroke-width:1.1; stroke-dasharray:4 4; opacity:0.65; pointer-events:none; }
.space-glyph text { fill:#40536c; pointer-events:none; paint-order:stroke; stroke:#fff; stroke-width:2px; vector-effect:non-scaling-stroke; }
.space-glyph .lock-mark { pointer-events:none; stroke:none; opacity:.85; }
.space-glyph.selected rect { stroke:#465ac2; stroke-width:2; }
.space-glyph.preview rect { stroke:#6650b4; stroke-width:1.5; stroke-dasharray:5 3; }
.space-glyph.removing rect { stroke:#b24343; fill:#e3a7a72b; }
.space-glyph.muted { opacity:.3; }
</style>
