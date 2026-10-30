<script setup lang="ts">
import {
  computed,
  reactive,
  ref,
  shallowRef,
  watch,
  onBeforeUnmount,
} from "vue";
import { IconCube, IconMap, IconArrowBackUp } from "@tabler/icons-vue";
import {
  syntheticRoom,
  previewRoom,
  commitRoom,
  undoRoom,
  roomCheckLabel,
  type RoomState,
  type RoomCommand,
} from "./room-core";
import type { Component } from "vue";
const props = defineProps<{
  state: RoomState;
  canEdit: boolean;
  legacySeats: number;
}>();
const emit = defineEmits<{ commit: [RoomState] }>();
const draft = reactive(syntheticRoom("pending-room"));
const pending = shallowRef<RoomCommand | null>(null),
  view = ref("2d"),
  renderer = shallowRef<Component | null>(null),
  status = ref(""),
  error = ref(""),
  loading = ref(false);
let loadAttempt = 0;
const shown = computed(() => pending.value?.room || props.state.room);
const extent = computed(() =>
  Math.max(shown.value?.width || 18, shown.value?.depth || 12.5),
);
const stale = computed(
  () => pending.value && pending.value.baseRevision !== props.state.revision,
);
watch(
  () => props.state.room,
  (r) => {
    if (!pending.value)
      Object.assign(draft, r || syntheticRoom("pending-room"));
  },
  { immediate: true },
);
function prepare() {
  error.value = "";
  try {
    if (!props.canEdit) throw Error("当前演示角色只读");
    const command: RoomCommand = {
      type: "ConfigureRoom",
      baseRevision: props.state.revision,
      room: {
        ...draft,
        roomId: props.state.room?.roomId || crypto.randomUUID(),
      },
    };
    const room = previewRoom(props.state, command);
    pending.value = { ...command, room };
    status.value = "房间预览未确认；已确认修订不变。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function confirm() {
  error.value = "";
  try {
    if (!pending.value) return;
    const next = commitRoom(props.state, pending.value, props.canEdit);
    pending.value = null;
    emit("commit", next);
    status.value = `房间已确认到本地原型 · 修订 ${next.revision}，刷新将重置。`;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
function cancel() {
  pending.value = null;
  Object.assign(draft, props.state.room || syntheticRoom("pending-room"));
  status.value = "已取消预览，确认状态未变。";
  error.value = "";
}
function undo() {
  error.value = "";
  try {
    emit("commit", undoRoom(props.state, props.canEdit));
    status.value = "已撤销房间操作，并生成新的本地修订。";
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function enable3D() {
  error.value = "";
  view.value = "3d";
  loading.value = true;
  const attempt = ++loadAttempt;
  try {
    const loaded = (await import("./RoomView3D.vue")).default;
    if (attempt === loadAttempt && view.value === "3d") renderer.value = loaded;
  } catch {
    if (attempt === loadAttempt)
      fail3D("3D 模块载入失败，已返回 2D；房间预览保留");
  } finally {
    if (attempt === loadAttempt) loading.value = false;
  }
}
function fail3D(message: string) {
  loadAttempt++;
  loading.value = false;
  view.value = "2d";
  status.value = message;
}
function guard(e: BeforeUnloadEvent) {
  if (pending.value) {
    e.preventDefault();
    e.returnValue = "";
  }
}
window.addEventListener("beforeunload", guard);
onBeforeUnmount(() => {
  loadAttempt++;
  window.removeEventListener("beforeunload", guard);
});
</script>
<template>
  <section class="room-editor" aria-label="参数化房间原型">
    <header class="room-heading">
      <div>
        <h2>参数化房间</h2>
        <p>先确定空间尺寸与来源，再进入桌组编排。</p>
      </div>
      <span class="badge warn">本地原型 · 刷新重置</span>
    </header>
    <div class="room-scope">
      独立空房间样例 · 原会场
      {{ legacySeats.toLocaleString() }}
      席仍保留为未标定示意数据，不会自动迁入或删除。<a href="/?service=1"
        >单桌组真实服务入口</a
      >
    </div>
    <div v-if="error" class="alert danger" role="alert">{{ error }}</div>
    <div v-if="status" class="room-status" role="status">{{ status }}</div>
    <div class="room-grid">
      <form class="room-properties" novalidate @submit.prevent="prepare">
        <h3>{{ state.room ? "房间参数" : "从合成样板建场" }}</h3>
        <p class="subtle">
          固定样板 synthetic-room-v1。以下范围用于原型体验，不是场地标准。
        </p>
        <fieldset :disabled="!canEdit || !!pending">
          <legend class="sr-only">房间尺寸与来源</legend>
          <label
            >房间名称<input
              aria-label="房间名称"
              v-model="draft.name"
              maxlength="80"
          /></label>
          <div class="room-dimensions">
            <label
              >宽 X（米）<input
                aria-label="房间宽度"
                type="number"
                step="0.1"
                min="1"
                max="200"
                v-model.number="draft.width" /></label
            ><label
              >进深 Z（米）<input
                aria-label="房间进深"
                type="number"
                step="0.1"
                min="1"
                max="200"
                v-model.number="draft.depth" /></label
            ><label
              >高 Y（米）<input
                aria-label="房间高度"
                type="number"
                step="0.1"
                min="1"
                max="30"
                v-model.number="draft.height"
            /></label>
          </div>
          <label
            >尺寸来源<select
              aria-label="房间尺寸来源"
              v-model="draft.source"
              @change="
                draft.sourceDetail =
                  draft.source === 'SYNTHETIC'
                    ? 'R7 工程合成样板；尺寸为虚构参数，非实测场地'
                    : ''
              "
            >
              <option value="SYNTHETIC">合成尺寸 · 非实测</option>
              <option value="USER_UNVERIFIED">用户录入 · 待核验</option>
            </select></label
          >
          <label
            >来源说明<textarea
              aria-label="房间来源说明"
              v-model="draft.sourceDetail"
              rows="3"
              maxlength="240"
            ></textarea>
          </label>
        </fieldset>
        <p v-if="!canEdit" class="alert warn">
          当前演示角色只读，可查看房间与切换视图。
        </p>
        <button class="primary full" :disabled="!canEdit || !!pending">
          {{ state.room ? "预览房间修改" : "预览创建房间" }}
        </button>
        <button
          type="button"
          class="room-undo"
          :disabled="!canEdit || !!pending || !state.history.length"
          @click="undo"
        >
          <IconArrowBackUp :size="16" />撤销上次房间操作
        </button>
        <h3>坐标与来源</h3>
        <dl class="room-facts">
          <dt>原点</dt>
          <dd>西北地面角 (0, 0, 0)</dd>
          <dt>轴向</dt>
          <dd>右手系 · X 向东、Y 向上、Z 向南</dd>
          <dt>单位</dt>
          <dd>米；旧示意坐标不作换算</dd>
          <dt>确认修订</dt>
          <dd>{{ state.revision }}</dd>
          <dt>场景对象</dt>
          <dd>{{ state.objects.length }} 个 · R8 再加入桌组与物品</dd>
        </dl>
      </form>
      <main class="room-workspace">
        <div class="room-toolbar">
          <div class="room-modes" role="group" aria-label="房间视图">
            <button
              :aria-pressed="view === '2d'"
              :class="{ active: view === '2d' }"
              @click="
                view = '2d';
                loadAttempt++;
              "
            >
              <IconMap :size="16" />2D 房间</button
            ><button
              :disabled="!shown"
              :aria-pressed="view === '3d'"
              :class="{ active: view === '3d' }"
              @click="enable3D"
            >
              <IconCube :size="16" />3D 房间
            </button>
          </div>
          <span>{{
            pending
              ? "预览 · 未确认"
              : state.room
                ? "已确认 · 本地"
                : "尚未创建"
          }}</span>
        </div>
        <div class="room-stage">
          <div v-if="!shown" class="room-empty">
            <IconCube :size="38" />
            <h3>从一个有尺寸的空房间开始</h3>
            <p>左侧已填入合成样板。先预览，再确认创建；不会改动原有排座。</p>
          </div>
          <template v-else>
            <component
              v-if="view === '3d' && renderer && !loading"
              :is="renderer"
              :room="shown"
              @failed="fail3D"
            />
            <div v-else-if="view === '3d'" class="room-empty" role="status">
              正在载入房间 3D 视图…
            </div>
            <svg
              v-else
              role="img"
              :aria-label="`房间二维平面：${shown.width} × ${shown.depth} 米；高度 ${shown.height} 米`"
              :viewBox="`${-extent * 0.15} ${-extent * 0.15} ${shown.width + extent * 0.3} ${shown.depth + extent * 0.3}`"
              :style="{ '--room-label-size': `${extent * 0.035}px` }"
              class="room-plan"
              preserveAspectRatio="xMidYMid meet"
            >
              <rect
                x="0"
                y="0"
                :width="shown.width"
                :height="shown.depth"
                fill="#edf3fb"
                stroke="#5276a2"
                stroke-width="0.07"
              />
              <path
                :d="`M 0 2 L 0 0 L 2 0 M 1.7 -0.2 L 2 0 L 1.7 0.2 M -0.2 1.7 L 0 2 L 0.2 1.7`"
                fill="none"
                stroke="#1769ed"
                stroke-width="0.08"
              />
              <text
                :x="shown.width / 2"
                :y="-extent * 0.06"
                text-anchor="middle"
              >
                X · {{ shown.width }} m
              </text>
              <text
                :transform="`translate(${shown.width + extent * 0.06},${shown.depth / 2}) rotate(90)`"
                text-anchor="middle"
              >
                Z · {{ shown.depth }} m
              </text>
              <text x="0.25" y="0.7">原点</text>
              <text
                :x="shown.width / 2"
                :y="shown.depth / 2"
                text-anchor="middle"
              >
                空房间 · {{ shown.width * shown.depth }} m²
              </text>
            </svg>
          </template>
        </div>
        <template v-if="shown"
          ><div class="room-summary">
            <strong>{{ shown.name }}</strong
            ><span
              >{{ shown.width }} × {{ shown.depth }} ×
              {{ shown.height }} 米</span
            ><span>{{ roomCheckLabel(shown) }}</span>
          </div>
          <p class="room-source">
            {{ shown.sourceDetail }}。两视图读取同一房间参数；3D
            线框含实际高度，非实景还原。
          </p></template
        >
        <div v-if="pending" class="room-review" aria-label="房间修改预览">
          <h3>
            {{ state.room ? "确认房间尺寸与来源的变化" : "确认创建空房间" }}
          </h3>
          <p>
            {{
              state.room
                ? `${state.room.width} × ${state.room.depth} × ${state.room.height}`
                : "未创建"
            }}
            → {{ pending.room.width }} × {{ pending.room.depth }} ×
            {{ pending.room.height }} 米；来源：{{
              pending.room.source === "SYNTHETIC"
                ? "合成尺寸"
                : "用户录入待核验"
            }}。
          </p>
          <p>
            名称：{{ state.room?.name || "未创建" }} →
            {{ pending.room.name }}；原来源：{{
              state.room
                ? state.room.source === "SYNTHETIC"
                  ? "合成尺寸"
                  : "用户录入待核验"
                : "无"
            }}。
          </p>
          <p>
            来源说明：{{ state.room?.sourceDetail || "无" }} →
            {{ pending.room.sourceDetail }}
          </p>
          <p>
            已有房间对象
            {{ state.objects.length }}
            个，均保留；原会场人员、分配、锁定和历史版本不变。
          </p>
          <p v-if="stale" class="alert danger">
            房间修订已变化。参数已保留，请重新预览。
          </p>
          <div class="room-actions">
            <button @click="cancel">取消房间预览</button
            ><button v-if="stale" :disabled="!canEdit" @click="prepare">
              按当前房间修订重新预览</button
            ><button
              class="primary"
              :disabled="!canEdit || !!stale"
              @click="confirm"
            >
              确认房间{{ state.room ? "修改" : "创建" }}
            </button>
          </div>
        </div>
        <p class="room-limit">
          碰撞、通道、消防与结构检查均未执行；用户录入尺寸保持待核验。房间只存在当前原型会话，不写入
          Java/MySQL 服务。
        </p>
        <details class="room-debug">
          <summary>异常状态演示（本地）</summary>
          <button
            :disabled="view !== '3d'"
            @click="fail3D('演示 3D 失败，已返回 2D；房间预览保留')"
          >
            演示房间 3D 失败</button
          ><button
            :disabled="!pending || !canEdit"
            @click="
              emit('commit', { ...state, revision: state.revision + 1 });
              status = '演示：房间修订变化，几何未变。';
            "
          >
            模拟房间旧修订
          </button>
        </details>
      </main>
    </div>
  </section>
</template>
<style scoped>
.room-editor {
  padding: 20px;
  min-width: 0;
}
.room-heading {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  margin-bottom: 16px;
}
.room-heading h2 {
  margin: 0 0 8px;
  font-size: 20px;
}
.room-heading p {
  margin: 0;
  color: #56647a;
}
.room-scope {
  padding: 12px 0 18px;
  color: #56647a;
  line-height: 1.7;
}
.room-scope a {
  margin-left: 12px;
  color: #1769ed;
}
.room-status {
  padding: 12px 0;
  color: #17233d;
}
.room-grid {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  border: 1px solid #dde5ef;
  border-radius: 8px;
  overflow: hidden;
  background: white;
}
.room-properties {
  padding: 20px;
  border-right: 1px solid #dde5ef;
}
.room-properties h3 {
  margin: 0 0 12px;
  font-size: 15px;
}
.room-properties h3:not(:first-child) {
  margin-top: 28px;
}
.room-properties fieldset {
  padding: 0;
  border: 0;
  margin: 20px 0;
}
.room-properties label {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-bottom: 16px;
}
.room-properties input,
.room-properties select,
.room-properties textarea {
  width: 100%;
  min-width: 0;
}
.room-dimensions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 12px;
}
.room-dimensions label:last-child {
  grid-column: 1/-1;
}
.room-undo {
  margin-top: 10px;
  width: 100%;
}
.room-facts {
  display: grid;
  grid-template-columns: 70px minmax(0, 1fr);
  gap: 10px;
  font-size: 12px;
  line-height: 1.6;
}
.room-facts dt {
  color: #56647a;
}
.room-facts dd {
  margin: 0;
}
.room-workspace {
  min-width: 0;
  padding: 20px;
}
.room-toolbar {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}
.room-toolbar > span {
  color: #56647a;
  font-size: 12px;
}
.room-modes {
  display: flex;
  gap: 8px;
}
.room-modes .active {
  color: #1769ed;
  background: #eef5ff;
  border-color: #9ebff0;
}
.room-stage {
  height: 390px;
  margin: 16px 0;
  background: #fafcff;
  border: 1px solid #dde5ef;
  border-radius: 6px;
  overflow: hidden;
}
.room-plan {
  display: block;
  width: 100%;
  height: 100%;
}
.room-plan text {
  font-size: var(--room-label-size);
  fill: #365271;
}
.room-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 14px;
  padding: 24px;
  text-align: center;
  color: #56647a;
}
.room-empty h3 {
  color: #17233d;
  margin: 0;
}
.room-empty p {
  max-width: 42ch;
  line-height: 1.8;
  margin: 0;
}
.room-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 13px;
}
.room-summary strong {
  font-weight: 600;
}
.room-source,
.room-limit {
  color: #56647a;
  line-height: 1.8;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.room-review {
  margin-top: 20px;
  padding: 16px;
  background: #eef5ff;
  border: 1px solid #c6dcff;
  border-radius: 6px;
}
.room-review h3 {
  margin: 0 0 10px;
  font-size: 15px;
}
.room-review p {
  line-height: 1.7;
  font-size: 13px;
}
.room-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 14px;
}
.room-debug {
  margin-top: 20px;
  font-size: 12px;
  color: #56647a;
}
.room-debug button {
  margin: 12px 8px 0 0;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
@media (max-width: 900px) {
  .room-grid {
    grid-template-columns: 1fr;
  }
  .room-properties {
    border-right: 0;
    border-bottom: 1px solid #dde5ef;
  }
  .room-dimensions {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .room-dimensions label:last-child {
    grid-column: auto;
  }
  .room-heading {
    flex-wrap: wrap;
  }
  .room-editor {
    padding: 12px;
  }
  .room-workspace {
    padding: 12px;
  }
  .room-stage {
    height: 360px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .room-review {
    animation: room-review-in 0.18s ease-out;
  }
  @keyframes room-review-in {
    from {
      clip-path: inset(0 0 25% 0);
    }
    to {
      clip-path: inset(0);
    }
  }
}
</style>
