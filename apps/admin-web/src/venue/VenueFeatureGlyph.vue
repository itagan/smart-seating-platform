<script setup lang="ts">
import type { FeatureInput } from "./venue-features";
defineProps<{
  feature: Pick<FeatureInput, "kind" | "name" | "x" | "z" | "width" | "depth">;
  featureId?: string; selected?: boolean; preview?: boolean; removing?: boolean; muted?: boolean;
  selectable?: boolean; labelSize: number;
  /**
   * 确认态名称交由统一屏幕避让层渲染；独立候选保留自身名称。
   */
  hideLabel?: boolean;
}>();
const emit = defineEmits<{ select: [id: string]; dragStart: [id: string, event: PointerEvent] }>();
</script>

<template>
  <!-- 物理尺寸使用房间坐标；线宽保持屏幕像素，文字字号由父层统一按投影比例换算。 -->
  <g :data-feature-id="featureId" :class="['space-glyph', feature.kind.toLowerCase(), { selected, preview, removing, muted, selectable }]"
     @pointerdown="event => { if (selectable && featureId) { event.stopPropagation(); emit('dragStart', featureId, event); } }">
    <title>{{ feature.name }}</title>
    <rect :x="feature.x - feature.width / 2" :y="feature.z - feature.depth / 2"
          :width="feature.width" :height="feature.depth" vector-effect="non-scaling-stroke" />
    <path v-if="feature.kind === 'NO_PLACEMENT'" :d="'M ' + (feature.x - feature.width / 2) + ' ' + (feature.z - feature.depth / 2)
      + ' L ' + (feature.x + feature.width / 2) + ' ' + (feature.z + feature.depth / 2)"
          vector-effect="non-scaling-stroke" />
    <text v-if="!hideLabel" :x="feature.x" :y="feature.z" :font-size="labelSize" text-anchor="middle" dominant-baseline="central">{{ feature.name }}</text>
  </g>
</template>

<style scoped>
.space-glyph { pointer-events:none; }
.space-glyph rect { stroke:#748cac; fill:#c5d9f51f; stroke-width:1; }
.space-glyph.selectable { pointer-events:auto; cursor:pointer; }
.space-glyph.entrance rect { stroke:#408074; fill:#6ab6a32b; }
.space-glyph.channel rect { stroke:#a07f35; fill:#f4d98729; stroke-dasharray:6 3; }
.space-glyph.column rect { stroke:#5b6476; fill:#858fa959; }
.space-glyph.no_placement rect { stroke:#a1646d; fill:#c98c9824; stroke-dasharray:3 3; }
.space-glyph path { stroke:#a1646d; stroke-width:1; fill:none; }
.space-glyph text { fill:#40536c; pointer-events:none; paint-order:stroke; stroke:#fff; stroke-width:2px; vector-effect:non-scaling-stroke; }
.space-glyph.selected rect { stroke:#465ac2; stroke-width:2; }
.space-glyph.preview rect { stroke:#6650b4; stroke-width:1.5; stroke-dasharray:5 3; }
.space-glyph.removing rect { stroke:#b24343; fill:#e3a7a72b; }
.space-glyph.muted { opacity:.3; }
</style>
