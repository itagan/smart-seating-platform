<script setup lang="ts">
import { computed } from "vue";
import type { RoomInput } from "./venue-draft-api";

type DisplayRoom = Pick<RoomInput, "name" | "width" | "depth">;
const props = defineProps<{ confirmed?: DisplayRoom | null; candidate?: DisplayRoom | null }>();

// Both candidate and confirmed views share the same metres-based projection.
// The extra viewBox margin leaves the room border visible for every aspect ratio.
const shown = computed(() => props.candidate ?? props.confirmed);
const viewBox = computed(() => {
  const room = shown.value;
  if (!room) return "";
  const margin = Math.max(room.width, room.depth) * 0.05;
  return `${-margin} ${-margin} ${room.width + margin * 2} ${room.depth + margin * 2}`;
});
</script>

<template>
  <section class="room-canvas" aria-label="空房间平面">
    <template v-if="shown">
      <svg :viewBox="viewBox" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs>
          <pattern id="venue-empty-grid" width="1" height="1" patternUnits="userSpaceOnUse">
            <path d="M 1 0 H 0 V 1" fill="none" stroke="#e1e8f2" stroke-width="0.025" />
          </pattern>
        </defs>
        <rect :width="shown.width" :height="shown.depth" :class="{ candidate }" fill="url(#venue-empty-grid)"
              stroke="#53668a" stroke-width="2" vector-effect="non-scaling-stroke" />
        <circle cx="0" cy="0" :r="Math.max(shown.width, shown.depth) * 0.009" fill="#4f5ecd" />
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
.room-canvas p { margin:0; text-align:center; }
.candidate { stroke:#4f5ecd; stroke-dasharray:6 4; }
.empty { place-self:center; text-align:center; }
.empty p { margin-top:8px; }
</style>
