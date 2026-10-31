<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import {
  objectKinds,
  createObject,
  type ObjectCommand,
  type TransformMove,
} from "./room-objects";
import { configurableTable, tableConfiguration, tableSlots } from "./table-configuration";
import { changedTransform, type Placement } from "./venue-editing";
import type { RoomState, ObjectKind, TableConfiguration } from "./room-core";
const props = defineProps<{
  state: RoomState;
  selected: string;
  selectedIds: readonly string[];
  busy: boolean;
  canEdit: boolean;
  resetDraft: number;
}>();
const emit = defineEmits<{
  preview: [ObjectCommand];
  place: [Placement];
  select: [string];
  "select-many": [string[]];
  example: [];
  undo: [];
  dirty: [boolean];
}>();
const newId = () => crypto.randomUUID();
const repeat = ref(false);
const addPosition = reactive({ x: 5, z: 5 });
const batchMove = reactive({ dx: 1, dz: 0 });
const array = reactive({ rows: 2, columns: 3, spacingX: 3, spacingZ: 3 });
const kind = ref<ObjectKind>("圆桌"),
  pose = reactive({ x: 5, z: 5, degrees: 0, name: "" });
const selectedObject = computed(() =>
  props.state.objects.find((o) => o.entityId === props.selected),
);
const selectedObjects = computed(() =>
  props.state.objects.filter((o) => props.selectedIds.includes(o.entityId)),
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
function setSelection(ids: string[]) {
  emit("select-many", ids);
}
function toggleSelection(id: string, checked: boolean) {
  const next = new Set(props.selectedIds);
  if (checked) next.add(id);
  else next.delete(id);
  setSelection([...next]);
}
function movesFor(
  project: (
    o: (typeof selectedObjects.value)[number],
  ) => { x: number; z: number },
): TransformMove[] {
  if (selectedObjects.value.some((o) => o.entity?.locked)) {
    localError.value = "多选包含布局锁定对象；请先取消选择或获得授权解锁。";
    return [];
  }
  return selectedObjects.value.flatMap((o) => {
    const e = o.entity;
    if (!e) return [];
    const p = project(o);
    return [{
      entityId: o.entityId,
      name: e.name,
      x: Math.round(p.x * 1000) / 1000,
      z: Math.round(p.z * 1000) / 1000,
      rotationY: e.rotationY,
    }];
  });
}
function batchTransform(
  project: (
    o: (typeof selectedObjects.value)[number],
  ) => { x: number; z: number },
) {
  localError.value = "";
  const moves = movesFor(project);
  if (moves.length)
    emit("preview", {
      type: "BatchTransformObject",
      baseRevision: props.state.revision,
      moves,
    });
}
function moveSelection() {
  batchTransform((o) => ({
    x: o.entity!.x + batchMove.dx,
    z: o.entity!.z + batchMove.dz,
  }));
}
function align(edge: "left" | "right" | "top" | "bottom") {
  const value =
    edge === "left"
      ? Math.min(...selectedObjects.value.map((o) => o.minX))
      : edge === "right"
        ? Math.max(...selectedObjects.value.map((o) => o.maxX))
        : edge === "top"
          ? Math.min(...selectedObjects.value.map((o) => o.minZ))
          : Math.max(...selectedObjects.value.map((o) => o.maxZ));
  batchTransform((o) => ({
    x: o.entity!.x + (edge === "left" ? value - o.minX : edge === "right" ? value - o.maxX : 0),
    z: o.entity!.z + (edge === "top" ? value - o.minZ : edge === "bottom" ? value - o.maxZ : 0),
  }));
}
function distribute(axis: "x" | "z") {
  const objects = [...selectedObjects.value].sort((a, b) =>
    axis === "x" ? a.minX - b.minX : a.minZ - b.minZ,
  );
  if (objects.length < 3) {
    localError.value = "分布至少需要3个对象。";
    return;
  }
  const first = objects[0],
    last = objects.at(-1)!;
  const start = axis === "x" ? first.minX : first.minZ;
  const span = axis === "x" ? last.minX - first.minX : last.minZ - first.minZ;
  const step = span / (objects.length - 1);
  const target = new Map(
    objects.map((o, i) => [o.entityId, start + step * i]),
  );
  batchTransform((o) => ({
    x:
      axis === "x"
        ? o.entity!.x + target.get(o.entityId)! + (o.maxX - o.minX) - o.maxX
        : o.entity!.x,
    z:
      axis === "z"
        ? o.entity!.z + target.get(o.entityId)! + (o.maxZ - o.minZ) - o.maxZ
        : o.entity!.z,
  }));
}
function arrange() {
  localError.value = "";
  const source = selectedObject.value?.entity;
  if (!source) {
    localError.value = "请先选择阵列来源对象。";
    return;
  }
  const count = array.rows * array.columns;
  emit("preview", {
    type: "ArrangeObjects",
    baseRevision: props.state.revision,
    entityId: props.selected,
    x: source.x,
    z: source.z,
    rows: array.rows,
    columns: array.columns,
    spacingX: array.spacingX,
    spacingZ: array.spacingZ,
    newIds: Array.from(
      { length: Math.max(0, count - 1) },
      () => crypto.randomUUID(),
    ),
  });
}
</script>
<template>
  <aside id="room-objects" class="objects-panel" aria-label="房间对象编排">
    <h3>添加桌组与物品</h3>
    <p>合成参数预设 · 非实测。圆桌/长桌可配置；其他类型保持固定。对象命令不自动给出空间合格结论。</p>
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
    <div class="selection-tools" role="group" aria-label="多选与批量布场">
      <button type="button" :disabled="busy || !state.objects.length" @click="setSelection(state.objects.map(o => o.entityId))">全选</button>
      <button type="button" :disabled="busy || !selectedIds.length" @click="setSelection([])">清空选择</button>
    </div>
    <fieldset class="selection-list" :disabled="busy">
      <legend class="sr-only">对象多选</legend>
      <label v-for="o in state.objects" :key="o.entityId" class="repeat-option">
        <input type="checkbox" :checked="selectedIds.includes(o.entityId)" @change="toggleSelection(o.entityId, ($event.target as HTMLInputElement).checked)" />
        <span>{{ o.entity?.name || o.entityId }}<small>{{ o.entity?.kind }} · {{ o.entity?.seats.length || 0 }}席</small></span>
      </label>
    </fieldset>
    <details class="batch-tools" open>
      <summary>批量布场与编辑 · 已选 {{ selectedIds.length }}</summary>
      <p class="subtle">阵列、整体移动、对齐和分布共享一次预览/确认/撤销；任何锁定或越界都会整批拒绝。</p>
      <p v-if="localError" role="alert">{{ localError }}</p>
      <fieldset :disabled="busy || !canEdit || !selectedObject">
        <legend class="sr-only">阵列生成</legend>
        <div class="batch-grid">
          <label>行<input aria-label="阵列行数" type="number" min="1" max="10" step="1" v-model.number="array.rows" /></label>
          <label>列<input aria-label="阵列列数" type="number" min="1" max="10" step="1" v-model.number="array.columns" /></label>
          <label>X间距（米）<input aria-label="阵列X间距" type="number" min="0.2" step=".1" v-model.number="array.spacingX" /></label>
          <label>Z间距（米）<input aria-label="阵列Z间距" type="number" min="0.2" step=".1" v-model.number="array.spacingZ" /></label>
        </div>
        <button class="primary full" @click="arrange">预览生成阵列</button>
      </fieldset>
      <fieldset :disabled="busy || !canEdit || selectedIds.length < 2">
        <legend class="sr-only">批量移动与排布</legend>
        <div class="batch-grid">
          <label>整体X位移（米）<input aria-label="批量X位移" type="number" step=".1" v-model.number="batchMove.dx" /></label>
          <label>整体Z位移（米）<input aria-label="批量Z位移" type="number" step=".1" v-model.number="batchMove.dz" /></label>
        </div>
        <button class="full" @click="moveSelection">预览整体移动</button>
        <div class="button-row">
          <button type="button" @click="align('left')">左对齐</button>
          <button type="button" @click="align('right')">右对齐</button>
          <button type="button" @click="align('top')">上对齐</button>
          <button type="button" @click="align('bottom')">下对齐</button>
          <button type="button" :disabled="selectedIds.length < 3" @click="distribute('x')">横向分布</button>
          <button type="button" :disabled="selectedIds.length < 3" @click="distribute('z')">纵向分布</button>
        </div>
      </fieldset>
    </details>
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
.objects-panel .selection-tools,
.objects-panel .button-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.objects-panel .selection-tools button,
.objects-panel .button-row button {
  flex: 1;
  min-width: 76px;
}
.objects-panel .selection-list {
  max-height: 180px;
  overflow: auto;
  border: 1px solid #dde5ef;
  border-radius: 6px;
  padding: 8px;
}
.objects-panel .selection-list label {
  flex-direction: row;
  align-items: flex-start;
  gap: 7px;
  margin-bottom: 7px;
}
.objects-panel .selection-list span {
  display: grid;
  line-height: 1.35;
}
.objects-panel .selection-list small {
  color: #56647a;
}
.objects-panel .batch-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.objects-panel .batch-tools fieldset {
  border: 1px solid #dde5ef;
  border-radius: 6px;
  padding: 8px;
}
.objects-panel .subtle {
  color: #56647a;
}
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
