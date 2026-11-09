<script setup lang="ts">
import { computed, ref } from "vue";
import VenueObjectGlyph from "./VenueObjectGlyph.vue";
import type { PlacementInput, RoomInput, VenueEntity } from "./venue-draft-api";

type DisplayRoom = Pick<RoomInput, "name" | "width" | "depth">;
const props = defineProps<{
  confirmed?: DisplayRoom | null; candidate?: DisplayRoom | null;
  entities?: readonly VenueEntity[]; placement?: PlacementInput; locating?: boolean;
}>();
const emit = defineEmits<{ locate: [x: number, z: number] }>();
const svg = ref<SVGSVGElement>();

// Both candidate and confirmed views share the same metres-based projection.
// The extra viewBox margin leaves the room border visible for every aspect ratio.
const shown = computed(() => props.candidate ?? props.confirmed);
const viewBox = computed(() => {
  const room = shown.value;
  if (!room) return "";
  const margin = Math.max(room.width, room.depth) * 0.05;
  return `${-margin} ${-margin} ${room.width + margin * 2} ${room.depth + margin * 2}`;
});

/** Invert the SVG screen transform, including its aspect-ratio margins and browser zoom. */
function locate(event: MouseEvent) {
  if (!props.locating || !shown.value) return;
  const matrix = svg.value?.getScreenCTM();
  if (!matrix) return;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  if (point.x < 0 || point.y < 0 || point.x > shown.value.width || point.y > shown.value.depth) return;
  emit("locate", Math.round(point.x * 1000) / 1000, Math.round(point.y * 1000) / 1000);
}
</script>

<template>
  <section class="room-canvas" aria-label="会场平面">
    <template v-if="shown">
      <svg ref="svg" :viewBox="viewBox" preserveAspectRatio="xMidYMid meet" aria-hidden="true"
           :class="{ locating }" @click="locate">
        <defs>
          <pattern id="venue-empty-grid" width="1" height="1" patternUnits="userSpaceOnUse">
            <path d="M 1 0 H 0 V 1" fill="none" stroke="#e1e8f2" stroke-width="0.025" />
          </pattern>
        </defs>
        <rect :width="shown.width" :height="shown.depth" :class="{ candidate }" fill="url(#venue-empty-grid)"
              stroke="#53668a" stroke-width="2" vector-effect="non-scaling-stroke" />
        <circle cx="0" cy="0" :r="Math.max(shown.width, shown.depth) * 0.009" fill="#4f5ecd" />
        <VenueObjectGlyph v-for="entity in entities" :key="entity.entityId" :kind="entity.kind" :width="entity.width"
                          :depth="entity.depth" :x="entity.x" :z="entity.z" :rotation-y="entity.rotationY" :slots="entity.anchors" />
        <VenueObjectGlyph v-if="placement" :kind="placement.preset.kind" :width="placement.preset.width"
                          :depth="placement.preset.depth" :x="placement.x" :z="placement.z"
                          :slots="placement.preset.slots" preview />
      </svg>
      <p>{{ candidate ? '预览 · 尚未保存' : '已确认平面' }} · {{ shown.name }} · {{ shown.width }} × {{ shown.depth }} 米</p>
    </template>
    <div v-else class="empty">
      <strong>从一个有尺寸的房间开始</strong>
      <p>新建房间或打开已有草稿，平面将在这里显示。</p>
    </div>
  </section>
</template>

<style scoped>
.room-canvas { position:relative; display:grid; grid-template-rows:minmax(0,1fr) auto; flex:1; min-height:360px; padding:16px; background:#f8f9fc; color:#485770; border:1px solid #dbe2ee; border-radius:8px; }
.room-canvas svg { display:block; width:100%; height:100%; min-height:0; }
.room-canvas svg.locating { cursor:crosshair; }
.room-canvas p { margin:0; text-align:center; }
.candidate { stroke:#4f5ecd; stroke-dasharray:6 4; }
.empty { place-self:center; text-align:center; }
.empty p { margin-top:8px; }
</style>
