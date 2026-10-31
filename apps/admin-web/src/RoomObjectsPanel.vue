<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { objectKinds, createObject, type ObjectCommand } from "./room-objects";
import { configurableTable, tableConfiguration, tableSlots } from "./table-configuration";
import { changedTransform, type Placement } from "./venue-editing";
import type { RoomState, ObjectKind, TableConfiguration } from "./room-core";
const props = defineProps<{
  state: RoomState;
  selected: string;
  busy: boolean;
  canEdit: boolean;
  resetDraft: number;
}>();
const emit = defineEmits<{
  preview: [ObjectCommand];
  place: [Placement];
  select: [string];
  example: [];
  undo: [];
  dirty: [boolean];
}>();
const newId = () => crypto.randomUUID();
const repeat = ref(false);
const addPosition = reactive({ x: 5, z: 5 });
const kind = ref<ObjectKind>("圆桌"),
  pose = reactive({ x: 5, z: 5, degrees: 0, name: "" });
const selectedObject = computed(() =>
  props.state.objects.find((o) => o.entityId === props.selected),
);
const configuration = reactive<TableConfiguration>({ width: 1.8, depth: 1.8, seatsA: 10, seatsB: 0, numberPrefix: "", numberStart: 1 });
const configurationDirty = computed(() => !!selectedObject.value?.entity && configurableTable(selectedObject.value.entity) && JSON.stringify(configuration) !== JSON.stringify(tableConfiguration(selectedObject.value.entity)));
const dirty = computed(() => configurationDirty.value || !!selectedObject.value?.entity && (![pose.x, pose.z, pose.degrees].every(Number.isFinite) || changedTransform(selectedObject.value, {
  type: "TransformObject", baseRevision: props.state.revision, entityId: props.selected,
  ...pose, rotationY: pose.degrees * Math.PI / 180,
})));
watch(dirty, value => emit("dirty", value), { immediate: true });
function restore() {
  const e = selectedObject.value?.entity;
  if (e && configurableTable(e)) Object.assign(configuration, tableConfiguration(e));
  if (e) Object.assign(pose, { x: e.x, z: e.z, degrees: Number((e.rotationY * 180 / Math.PI).toPrecision(12)), name: e.name });
}
watch(() => props.resetDraft, restore);
let syncedObject: typeof selectedObject.value;
watch(
  () => [selectedObject.value, props.busy] as const,
  ([o]) => {
    if (!o) {
      syncedObject = undefined;
      return;
    }
    if (o.entity && o !== syncedObject) {
      Object.assign(pose, {
        x: o.entity.x,
        z: o.entity.z,
        degrees: Number(((o.entity.rotationY * 180) / Math.PI).toPrecision(12)),
        name: o.entity.name,
      });
      if (configurableTable(o.entity)) Object.assign(configuration, tableConfiguration(o.entity));
      syncedObject = o;
    }
  },
  { immediate: true },
);

const localError = ref("");
function configure() {
  localError.value = "";
  try {
    const e = selectedObject.value!.entity!, c = { ...configuration };
    if (e.kind === "圆桌") c.depth = c.width;
    const slots = tableSlots(e.kind, c);
    emit("preview", { type: "ConfigureTable", baseRevision: props.state.revision, entityId: props.selected,
      configuration: c, newAnchorIds: Object.fromEntries(slots.map(s => [s.slot, crypto.randomUUID()])) });
  } catch (e) { localError.value = (e as Error).message; }
}
function create() {
  emit("preview", {
    type: "CreateObject",
    baseRevision: props.state.revision,
    object: createObject(kind.value, crypto.randomUUID(), addPosition.x, addPosition.z),
  });
}
function copy() {
  emit("preview", {
    type: "CopyObject",
    baseRevision: props.state.revision,
    entityId: props.selected,
    newId: crypto.randomUUID(),
    x: pose.x,
    z: pose.z,
  });
}
function transform() {
  emit("preview", {
    type: "TransformObject",
    baseRevision: props.state.revision,
    entityId: props.selected,
    x: pose.x,
    z: pose.z,
    rotationY: (pose.degrees * Math.PI) / 180,
    name: pose.name,
  });
}
</script>
<template>
  <aside id="room-objects" class="objects-panel" aria-label="房间对象编排">
    <h3>添加桌组与物品</h3>
    <p>合成参数预设 · 非实测。圆桌/长桌可配置；其他类型保持固定。不检查对象碰撞或通道。</p>
    <fieldset :disabled="busy || !canEdit">
      <label
        >对象类型<select aria-label="添加对象类型" v-model="kind">
          <option v-for="k in objectKinds" :key="k">{{ k }}</option>
        </select></label
      ><button
        class="primary full"
        :disabled="!state.room"
        @click="emit('place', { type: 'create', kind, token: newId(), repeat })"
      >
        在画布放置</button
      >
      <label class="repeat-option"><input type="checkbox" v-model="repeat" />连续放置同类对象</label>
      <details>
        <summary>按坐标添加 {{ kind }}</summary>
        <label>添加 X（米）<input aria-label="添加 X" type="number" step=".1" v-model.number="addPosition.x" /></label>
        <label>添加 Z（米）<input aria-label="添加 Z" type="number" step=".1" v-model.number="addPosition.z" /></label>
        <button class="full" :disabled="!state.room" @click="create">按坐标预览添加</button>
      </details>
    </fieldset>
    <h3>对象列表 · {{ state.objects.length }}</h3>
    <label
      >选择对象<select
        aria-label="房间对象选择"
        :value="selected"
        :disabled="busy"
        @change="emit('select', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">请选择对象</option>
        <option
          v-for="o in state.objects"
          :key="o.entityId"
          :value="o.entityId"
        >
          {{ o.entity?.name || o.entityId }} · 实例 {{ o.entityId.slice(0, 6) }}
        </option>
      </select></label
    >
    <p v-if="!state.objects.length">尚无对象。先确认房间，再预览添加。</p>
    <h3 v-if="selectedObject?.entity">所选属性 · {{ selectedObject.entity.name }}</h3>
    <p v-if="dirty && !busy" role="status">属性输入未预览；画布仍显示已确认布局。</p>
    <fieldset v-if="selectedObject?.entity" :disabled="busy || !canEdit">
      <label
        >位置 X（米）<input
          aria-label="对象 X"
          type="number"
          step=".1"
          v-model.number="pose.x" /></label
      ><label
        >位置 Z（米）<input
          aria-label="对象 Z"
          type="number"
          step=".1"
          v-model.number="pose.z"
      /></label>
      <template v-if="selectedObject?.entity"
        ><label
          >对象名称<input
            aria-label="对象名称"
            v-model="pose.name"
            maxlength="80" /></label
        ><label
          >朝向（度）<input
            aria-label="对象角度"
            type="number"
            min="-180"
            max="180"
            v-model.number="pose.degrees"
        /></label>
        <p>
          当前对象尺寸：{{ selectedObject.entity.width }} ×
          {{ selectedObject.entity.depth }} ×
          {{ selectedObject.entity.height }} 米；
          业务席位 {{ selectedObject.entity.seats.length }} 个
        </p>
        <button class="primary full" @click="transform">预览对象修改</button>
        <details v-if="configurableTable(selectedObject.entity)" open>
          <summary>桌型、席位与编号</summary>
          <label>{{ selectedObject.entity.kind === '圆桌' ? '直径' : '长边 X' }}（米）<input aria-label="桌型长度或直径" type="number" step=".1" v-model.number="configuration.width" @input="selectedObject.entity.kind === '圆桌' && (configuration.depth = configuration.width)" /></label>
          <label v-if="selectedObject.entity.kind === '长桌'">短边 Z（米）<input aria-label="桌型宽度" type="number" step=".1" v-model.number="configuration.depth" /></label>
          <label>{{ selectedObject.entity.kind === '圆桌' ? '圆桌席数（2–24）' : 'A边席数（1–12，局部 −Z）' }}<input aria-label="圆桌或A边席数" type="number" step="1" v-model.number="configuration.seatsA" /></label>
          <label v-if="selectedObject.entity.kind === '长桌'">B边席数（1–12，局部 +Z）<input aria-label="B边席数" type="number" step="1" v-model.number="configuration.seatsB" /></label>
          <label>席号前缀（可空，最多12字）<input aria-label="席号前缀" maxlength="12" v-model="configuration.numberPrefix" /></label>
          <label>起始编号（1–9999）<input aria-label="起始编号" type="number" step="1" v-model.number="configuration.numberStart" /></label>
          <p>{{ selectedObject.entity.kind === '圆桌' ? '直径0.8–4米；沿环序末尾增减。' : '长1–8米、宽0.6–2米；两条长边各自末尾增减，无端席。' }}存续锚点保持身份；编号仅为桌内标签。尺寸范围为原型预算，非场地标准。</p>
          <p v-if="localError" role="alert">{{ localError }}</p>
          <button class="primary full" @click="configure">预览桌型与席位配置</button>
          <p v-if="configurationDirty">此预览只应用桌型/席位/编号；位置和名称使用上方对象修改入口。</p>
        </details>
        <p v-else>本类型尺寸与席位仍使用固定预设。</p>
        <p>
          {{ selectedObject.entity.templateVersionId }}<br />{{
            selectedObject.entityId
          }}
        </p>
        <p>
          已分配
          {{
            state.assignments.filter((a) =>
              selectedObject!.entity!.seats.some((s) => s.seatId === a.seatId),
            ).length
          }}
          人；布局{{ selectedObject.entity.locked ? "已锁定" : "未锁定" }}
        </p>
        <button v-if="dirty" class="full" @click="restore">还原已确认属性</button
        ><button
          class="full"
          @click="
            emit('place', { type: 'copy', entityId: selected, token: newId(), repeat })
          "
        >
          在画布放置副本</button
        ><button class="full" @click="copy">预览复制到填写位置</button
        ><button
          class="full"
          @click="
            emit('preview', {
              type: 'DeleteObject',
              baseRevision: state.revision,
              entityId: selected,
            })
          "
        >
          预览删除对象
        </button></template
      >
    </fieldset>
    <p v-if="!canEdit">当前角色只读，可选择/查看，不可提交。</p>
    <button
      class="full"
      :disabled="busy || !canEdit || !state.history.length"
      @click="emit('undo')"
    >
      撤销上次场景操作
    </button>
    <details>
      <summary>保护样例（本地演示）</summary>
      <p>
        只在空房间载入一个有锁定分配的圆桌，不修改原会场人员。样例创建后不可直接撤销建桌或删除。
      </p>
      <button
        :disabled="busy || !canEdit || !state.room || !!state.objects.length"
        @click="emit('example')"
      >
        载入占用与锁定样例
      </button>
    </details>
  </aside>
</template>
<style scoped>
.objects-panel {
  padding: 12px;
  overflow: auto;
  border-right: 1px solid #dde5ef;
  min-height: 0;
  font-size: 12px;
}
.objects-panel h3 {
  font-size: 14px;
  margin: 8px 0 12px;
}
.objects-panel p {
  line-height: 1.7;
  overflow-wrap: anywhere;
  color: #56647a;
  margin: 8px 0;
}
.objects-panel fieldset {
  padding: 0;
  border: 0;
  margin: 12px 0;
}
.objects-panel label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 10px;
}
.objects-panel input,
.objects-panel select {
  width: 100%;
  min-width: 0;
  font-size: 13px;
  min-height: 32px;
  padding: 6px 8px;
}
.objects-panel button {
  font-size: 12px;
  margin: 4px 0;
  min-height: 34px;
}
.objects-panel .repeat-option { flex-direction: row; align-items: center; }
.objects-panel .repeat-option input { width: auto; min-height: auto; }
.objects-panel details {
  margin-top: 14px;
}
.objects-panel summary {
  cursor: pointer;
}
@media (max-width: 760px) {
  .objects-panel {
    max-height: 520px;
    border-right: 0;
    border-bottom: 1px solid #dde5ef;
  }
}
</style>
