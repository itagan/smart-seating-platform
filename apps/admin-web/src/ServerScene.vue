<script setup lang="ts">
import { createUuid } from "../../shared/uuid";
import { computed, ref, shallowRef, defineAsyncComponent } from "vue";
import VenueCanvas from "./VenueCanvas.vue";
import {
  preview,
  type State,
  type Command,
  type Pose,
  type Document,
  type Result,
} from "./server-scene-core";
import { projectedSeats } from "./server-scene-adapter";
import { sceneApi, ApiError } from "./server-scene-api";
const ThreeView = defineAsyncComponent({
  loader: () => import("./VenueScene3D.vue"),
  onError: (_error, _retry, fail) => {
    mode.value = "2d";
    message.value = "3D 加载失败，已返回 2D";
    fail();
  },
});
const state = shallowRef<State | null>(null),
  candidate = shallowRef<Document | null>(null),
  pending = shallowRef<Command | null>(null);
const pendingBefore = shallowRef<Pose | null>(null);
const previous = shallowRef<Pose | null>(null),
  last = shallowRef<Command | null>(null);
const username = ref("editor"),
  password = ref(""),
  credentials = ref(""),
  mode = ref("2d"),
  message = ref("请输入服务端账户凭据加载场景"),
  busy = ref(false),
  selected = ref("seat-gold-1");
const x = ref(4),
  z = ref(4),
  rotation = ref(0);
const seats = computed(() =>
  state.value ? projectedSeats(candidate.value || state.value.document) : [],
);
const occupied = computed(() =>
  Object.fromEntries(
    (state.value?.document.assignments || []).map((a) => [
      a.personId,
      a.seatId,
    ]),
  ),
);
const api = () => sceneApi(credentials.value);
function fields() {
  if (state.value) {
    x.value = state.value.document.entity.x;
    z.value = state.value.document.entity.z;
    rotation.value = (state.value.document.entity.rotationY * 180) / Math.PI;
  }
}
async function load() {
  busy.value = true;
  state.value = null;
  candidate.value = null;
  previous.value = null;
  last.value = null;
  try {
    credentials.value = btoa(`${username.value}:${password.value}`);
    state.value = await api().load();
    candidate.value = null;
    fields();
    message.value = "已加载 MySQL 确认状态";
  } catch (e) {
    message.value = String(e);
  } finally {
    busy.value = false;
  }
}
function prepare() {
  try {
    if (!state.value) return;
    candidate.value = preview(state.value, {
      x: x.value,
      z: z.value,
      rotationY: (rotation.value * Math.PI) / 180,
    });
    message.value = "预览未保存；仅检查合成房间边界，碰撞/通道未检查";
  } catch (e) {
    message.value = String(e);
  }
}
function accept(r: Result) {
  if (pending.value?.commandId === r.commandId)
    previous.value = pendingBefore.value;
  pendingBefore.value = null;
  if (!state.value || r.newRevision >= state.value.revision)
    state.value = { revision: r.newRevision, document: r.changeSet };
  candidate.value = null;
  pending.value = null;
  fields();
  message.value = `服务端已确认修订 ${r.newRevision}`;
}
async function recover() {
  if (!pending.value) return;
  busy.value = true;
  try {
    const r = await api().result(pending.value.commandId);
    accept(r);
    try {
      state.value = await api().load();
      fields();
    } catch {
      message.value = `命令已确认修订 ${r.newRevision}；最新快照暂不可读取，请重新加载`;
    }
  } catch (e) {
    message.value =
      e instanceof ApiError && e.status === 404
        ? "命令暂未查到，请使用原请求重试"
        : `结果仍未知：${String(e)}；保留原命令`;
  } finally {
    busy.value = false;
  }
}
async function submit(retry = false) {
  if (!state.value || (!candidate.value && !retry)) return;
  busy.value = true;
  try {
    if (!retry) {
      pendingBefore.value = {
        x: state.value.document.entity.x,
        z: state.value.document.entity.z,
        rotationY: state.value.document.entity.rotationY,
      };
      pending.value = {
        commandId: createUuid(),
        schemaVersion: 1,
        type: "TransformTableGroup",
        baseRevision: state.value.revision,
        entityId: state.value.document.entity.entityId,
        x: candidate.value!.entity.x,
        z: candidate.value!.entity.z,
        rotationY: candidate.value!.entity.rotationY,
      };
    }
    if (!pending.value) return;
    last.value = pending.value;
    accept(await api().commit(pending.value));
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) {
      pendingBefore.value = null;
      pending.value = null;
      candidate.value = null;
      message.value = `服务端拒绝：${e.code}；意图保留，请重新预览`;
      if (e.status === 409) {
        try {
          state.value = await api().load();
          message.value += "；已读取最新修订";
        } catch {
          message.value += "；最新修订读取失败，请重新加载";
        }
      }
    } else {
      message.value = "响应未知；请先查回命令结果，再按原请求重试";
    }
  } finally {
    busy.value = false;
  }
}
async function replay() {
  if (!last.value) return;
  busy.value = true;
  try {
    const r = await api().commit(last.value);
    state.value = await api().load();
    fields();
    message.value = `重复请求返回原修订 ${r.newRevision}；当前修订 ${state.value.revision}`;
  } catch (e) {
    message.value = String(e);
  } finally {
    busy.value = false;
  }
}
function undo() {
  if (!state.value || !previous.value) return;
  x.value = previous.value.x;
  z.value = previous.value.z;
  rotation.value = (previous.value.rotationY * 180) / Math.PI;
  prepare();
  message.value = "撤销意图已预览；确认将提交新的合法命令";
}
window.addEventListener("beforeunload", guard);
function guard(e: BeforeUnloadEvent) {
  if (candidate.value || pending.value) {
    e.preventDefault();
    e.returnValue = "";
  }
}
import { onBeforeUnmount } from "vue";
onBeforeUnmount(() => window.removeEventListener("beforeunload", guard));
</script>
<template>
  <main class="service-scene">
    <h1>服务端场景 · 单桌组切片</h1>
    <p>
      Java / MySQL · 合成 18 × 12.5 米房间 · 非实测场地 ·
      <a href="/">前往正式会场工作台</a>
    </p>
    <form class="service-auth" @submit.prevent="load">
      <label
        >账户<input
          aria-label="服务账户"
          v-model="username"
          :disabled="busy || !!pending"
          autocomplete="username" /></label
      ><label
        >密码<input
          aria-label="服务密码"
          v-model="password"
          type="password"
          :disabled="busy || !!pending"
          autocomplete="current-password" /></label
      ><button :disabled="busy || !!pending">加载服务端场景</button>
    </form>
    <p role="status" class="alert warn">{{ message }}</p>
    <template v-if="state">
      <p>
        已确认修订 <strong>{{ state.revision }}</strong> ·
        {{ state.document.entity.entityId }} ·
        {{
          state.document.assignments.length
        }}
        个分配（含锁定），几何命令不改分配
      </p>
      <p>
        来源：{{ state.document.calibration.source }}；原点：{{
          state.document.calibration.origin
        }}。
      </p>
      <div class="service-controls">
        <button @click="mode = '2d'">2D 平面</button
        ><button @click="mode = '3d'">3D 示意</button
        ><label
          >桌组<select aria-label="服务桌组" v-model="selected">
            <option value="seat-gold-1">合成圆桌 · table-gold-1</option>
          </select></label
        >
      </div>
      <div style="height: 420px; position: relative">
        <ThreeView
          caption="合成米制坐标投影 · 桌体/高度为示意"
          v-if="mode === '3d'"
          :seats="seats"
          :occupied="occupied"
          :selected="selected"
          :revision="state.revision"
          @select="selected = $event"
          @failed="
            mode = '2d';
            message = $event;
          "
        /><VenueCanvas
          caption="合成米制坐标投影 · 非场地验收"
          v-else
          :seats="seats"
          :occupied="occupied"
          :selected="selected"
          :revision="state.revision + (candidate ? 1000000 : 0)"
          @select="selected = $event"
        />
      </div>
      <p>
        两视图使用同一服务端文档的只读投影（100
        像素/米）；桌体与高度沿用示意低模，非尺寸验收。
      </p>
      <div class="service-controls">
        <label
          >X（米）<input
            aria-label="服务 X"
            type="number"
            step="0.1"
            v-model.number="x"
            :disabled="busy || !!candidate || !!pending" /></label
        ><label
          >Z（米）<input
            aria-label="服务 Z"
            type="number"
            step="0.1"
            v-model.number="z"
            :disabled="busy || !!candidate || !!pending" /></label
        ><label
          >朝向（度）<input
            aria-label="服务角度"
            type="number"
            v-model.number="rotation"
            :disabled="busy || !!candidate || !!pending"
        /></label>
        <button :disabled="busy || !!candidate || !!pending" @click="prepare">
          预览服务变换</button
        ><button
          :disabled="busy || !candidate || !!pending"
          @click="
            candidate = null;
            fields();
            message = '已取消，服务端修订不变';
          "
        >
          取消服务预览</button
        ><button :disabled="busy || !candidate || !!pending" @click="submit()">
          确认服务提交</button
        ><button
          :disabled="busy || !previous || !!pending || !!candidate"
          @click="undo"
        >
          预览撤销命令
        </button>
      </div>
      <p v-if="candidate">
        旧位置 {{ state.document.entity.x }}, {{ state.document.entity.z }} →
        {{ candidate.entity.x }}, {{ candidate.entity.z }}；角度
        {{ rotation }}°；影响 2 席 / 1 人，锁定与分配保持。
      </p>
      <div class="service-controls">
        <button :disabled="busy || !pending" @click="recover">
          查回命令结果</button
        ><button :disabled="busy || !pending" @click="submit(true)">
          原请求重试</button
        ><button :disabled="busy || !last || !!pending" @click="replay">
          重放上次请求（幂等验证）
        </button>
      </div>
      <p v-if="pending">
        待查命令：{{
          pending.commandId
        }}；关闭页面将丢失此会话中的命令句柄，请先查回。
      </p>
    </template>
  </main>
</template>
<style scoped>
.service-scene {
  max-width: 1200px;
  margin: 24px auto;
  padding: 20px;
  background: white;
}
.service-auth,
.service-controls {
  display: flex;
  gap: 12px;
  align-items: end;
  flex-wrap: wrap;
  margin: 16px 0;
}
label {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
input {
  max-width: 180px;
}
p {
  line-height: 1.6;
}
</style>
