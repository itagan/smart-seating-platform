<script setup lang="ts">
import { computed } from "vue";
import type { EntityKind, PresetSlot } from "./venue-draft-api";

// Render only the provided layout projection. Display glyphs never allocate seat or anchor IDs.
const props = defineProps<{
  kind: EntityKind; width: number; depth: number; x: number; z: number;
  rotationY?: number; slots: readonly PresetSlot[]; preview?: boolean;
  entityId?: string; selected?: boolean; selectable?: boolean; movable?: boolean; muted?: boolean; removing?: boolean;
}>();
const pieces = computed(() => {
  if (props.kind === "ROUND_TABLE" || props.kind === "THEATER") return [];
  if (props.kind === "U_SHAPE") return [
    { x: -1.325, z: -0.6, width: 0.25, depth: 1.2 },
    { x: 1.075, z: -0.6, width: 0.25, depth: 1.2 },
    { x: -1.325, z: 0.35, width: 2.65, depth: 0.25 },
  ];
  if (props.kind === "CLASSROOM") return [-0.6, 0.3].map(z => ({
    x: -props.width / 2, z, width: props.width, depth: 0.3,
  }));
  return [{ x: -props.width / 2, z: -props.depth / 2, width: props.width, depth: props.depth }];
});
</script>

<template>
  <g :transform="`translate(${x} ${z}) rotate(${-(rotationY || 0) * 180 / Math.PI})`"
     :data-venue-entity="entityId" :class="{ preview, equipment: !slots.length, selected, selectable, movable, muted, removing }">
    <ellipse v-if="kind === 'ROUND_TABLE'" :rx="width / 2" :ry="depth / 2" vector-effect="non-scaling-stroke" />
    <rect v-for="part in pieces" :key="`${part.x}:${part.z}`" :x="part.x" :y="part.z" :width="part.width"
          :height="part.depth" rx=".06" vector-effect="non-scaling-stroke" />
    <circle v-for="slot in slots" :key="slot.slot" :cx="slot.x" :cy="slot.z" r=".21" vector-effect="non-scaling-stroke" />
  </g>
</template>

<style scoped>
g { fill:#dce7fe; stroke:#476493; stroke-width:1.4; pointer-events:none; }
g.equipment { fill:#e2e8f0; stroke:#596779; }
g.selected { fill:#cddafe; stroke:#284baa; stroke-width:2.4; }
g.selectable { pointer-events:visiblePainted; cursor:pointer; }
g.movable { cursor:grab; }
g.muted { opacity:.34; }
g.preview { fill:#e9e6ff; stroke:#5b50bb; stroke-dasharray:3 2; }
g.removing { fill:#fbe6e8; stroke:#a52a3b; stroke-dasharray:4 3; }
circle { fill:#fff; }
</style>
