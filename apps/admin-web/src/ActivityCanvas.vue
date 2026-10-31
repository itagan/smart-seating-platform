<script setup lang="ts">
import { seatCode } from "./table-configuration";
import {
  ref,
  computed,
  shallowRef,
  onBeforeUnmount,
  type Component,
} from "vue";
import { IconCube, IconMap } from "@tabler/icons-vue";
import { bodyParts } from "./room-objects";
import { seatCatalog, type SeatPolicy } from "./activity-core";
import { roomCheckLabel, type RoomState } from "./room-core";
const props = defineProps<{
  scene: RoomState;
  selected: string;
  policies: Record<string, SeatPolicy>;
  names: Record<string, string>;
  preview?: boolean;
}>();
const emit = defineEmits<{ select: [string] }>();
const view = ref("2d"),
  loading = ref(false),
  error = ref(""),
  renderer = shallowRef<Component | null>(null);
const catalog = computed(() => seatCatalog(props.scene));
const selectedEntity = computed(
  () => catalog.value.find((s) => s.seatId === props.selected)?.entityId,
);
const occupied = computed(() => props.scene.assignments.map((a) => a.seatId));
const disabled = computed(() =>
  Object.keys(props.policies).filter((id) => props.policies[id].disabled),
);
const reserved = computed(() =>
  Object.keys(props.policies).filter((id) => props.policies[id].reserved),
);
let attempt = 0;
async function enable3D() {
  view.value = "3d";
  loading.value = true;
  error.value = "";
  const n = ++attempt;
  try {
    const c = (await import("./RoomView3D.vue")).default;
    if (n === attempt) renderer.value = c;
  } catch {
    fail("3D模块载入失败，已回到2D；当前选择与预览保留。");
  } finally {
    if (n === attempt) loading.value = false;
  }
}
function fail(message: string) {
  attempt++;
  view.value = "2d";
  loading.value = false;
  error.value = message;
}
onBeforeUnmount(() => attempt++);
function fill(id: string) {
  return id === props.selected
    ? "#1769ed"
    : props.policies[id]?.disabled
      ? "#6b7280"
      : occupied.value.includes(id)
        ? "#c68922"
        : props.policies[id]?.reserved
          ? "#a3b7d6"
          : "#fff";
}
function seatName(id: string) {
  return catalog.value.find((s) => s.seatId === id)?.name || id;
}
</script>
<template>
  <section class="activity-canvas" aria-label="新活动共享场景">
    <div class="room-toolbar">
      <div class="room-modes">
        <button
          :aria-pressed="view === '2d'"
          @click="
            view = '2d';
            attempt++;
          "
        >
          <IconMap :size="16" />2D</button
        ><button
          :aria-pressed="view === '3d'"
          :disabled="!scene.room"
          @click="enable3D"
        >
          <IconCube :size="16" />3D
        </button>
      </div>
      <span
        >{{ preview ? "预览 · 未确认" : "已确认场景" }} ·
        {{ scene.room ? roomCheckLabel(scene.room) : "尚未建场" }}</span
      >
    </div>
    <div v-if="error" role="status" class="alert warn">{{ error }}</div>
    <div class="activity-stage">
      <div v-if="!scene.room" class="empty-state">
        <h3>还没有可排座的场景</h3>
        <p>先在会场从模板创建活动，或配置房间与桌组。</p>
      </div>
      <component
        v-else-if="view === '3d' && renderer && !loading"
        :is="renderer"
        :room="scene.room"
        :objects="scene.objects"
        :occupied="occupied"
        :disabled="disabled"
        :reserved="reserved"
        :selected="selectedEntity"
        :selected-seat="selected"
        @select-seat="emit('select', $event)"
        @select="
          (id: string) => {
            const s = catalog.find((s) => s.entityId === id);
            if (s) emit('select', s.seatId);
          }
        "
        @failed="fail"
      />
      <div v-else-if="view === '3d'" role="status" class="empty-state">
        正在载入3D…
      </div>
      <svg
        v-else
        role="group"
        aria-label="活动二维席位图"
        :viewBox="`-1 -1 ${scene.room.width + 2} ${scene.room.depth + 2}`"
        class="room-plan"
      >
        <rect
          x="0"
          y="0"
          :width="scene.room.width"
          :height="scene.room.depth"
          fill="#edf3fb"
          stroke="#6e88aa"
          stroke-width=".06"
        />
        <g
          v-for="o in scene.objects"
          :key="o.entityId"
          :transform="
            o.entity
              ? `translate(${o.entity.x},${o.entity.z}) rotate(${(-o.entity.rotationY * 180) / Math.PI})`
              : ''
          "
        >
          <template v-if="o.entity">
            <ellipse
              v-if="o.entity.kind === '圆桌'"
              :rx="o.entity.width / 2"
              :ry="o.entity.depth / 2"
              fill="#dce5f1"
              stroke="#6e88aa"
              stroke-width=".04"
            />
            <rect
              v-for="(part, i) in bodyParts(o.entity)"
              :key="i"
              :x="part.x - part.width / 2"
              :y="part.z - part.depth / 2"
              :width="part.width"
              :height="part.depth"
              fill="#dce5f1"
              stroke="#6e88aa"
              stroke-width=".04"
            />
            <text
              text-anchor="middle"
              y="-.15"
              style="font-size: 0.3px; pointer-events: none"
            >
              {{ o.entity.name }}
            </text>
            <g
              v-for="(seat, i) in o.entity.seats"
              :key="seat.seatId"
              role="button"
              tabindex="0"
              :aria-label="`选择${seatName(seat.seatId)}：${names[seat.seatId] || '空席'}${policies[seat.seatId]?.disabled ? '，禁用' : ''}`"
              @click="emit('select', seat.seatId)"
              @keydown.enter.prevent="emit('select', seat.seatId)"
              @keydown.space.prevent="emit('select', seat.seatId)"
              style="cursor: pointer"
            >
              <circle
                :cx="seat.x"
                :cy="seat.z"
                r=".24"
                :fill="fill(seat.seatId)"
                stroke="#345d91"
                stroke-width=".04"
              />
              <text
                :x="seat.x"
                :y="seat.z + 0.07"
                text-anchor="middle"
                :fill="
                  seat.seatId === selected || policies[seat.seatId]?.disabled
                    ? '#fff'
                    : '#17233d'
                "
                style="font-size: 0.19px; pointer-events: none"
              >
                {{ seatCode(seat, i) }}
              </text>
            </g>
          </template>
        </g>
      </svg>
    </div>
    <div class="room-summary">
      <span>蓝：目标席位 · 金：已排 · 灰：禁用 · 浅蓝：VIP保留</span
      ><button
        class="textbtn"
        :disabled="view !== '3d'"
        @click="fail('演示3D失败：已返回2D，业务数据未改变。')"
      >
        演示3D失败
      </button>
    </div>
  </section>
</template>
