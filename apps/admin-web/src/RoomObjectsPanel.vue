<script setup lang="ts">
import {objectVisible,type VenueLayers} from './venue-layers';
import VirtualRoomObjectList from "./VirtualRoomObjectList.vue";
import VenueReviewDialog from "./VenueReviewDialog.vue";
import {featureBounds,intersects} from "./space-feature-rules";
import { computed, reactive, ref, watch, nextTick } from "vue";
import {
  objectKinds,
  createObject,
  type ObjectCommand,
  type TransformMove,
} from "./room-objects";
import { configurableTable, tableConfiguration, tableSlots } from "./table-configuration";
import { reconcileObjectInput } from "./venue-presentation";
import {describeSelectionComposition,selectionComposition} from "./venue-selection-summary";
import { changedTransform, type Placement } from "./venue-editing";
import { ElSelect, ElOption, ElCheckbox } from './ep';
import type { RoomState, ObjectKind, TableConfiguration } from "./room-core";
const props = defineProps<{
  state: RoomState;
  layers:VenueLayers;hiddenCount:number;
  objectLimit:number;experimental:boolean;
  selected: string;
  selectedIds: readonly string[];
  busy: boolean;
  /** 放置手势进行中；预设点击需放行以显式切换手势类型（UI-04 定案）。 */
  placing?: boolean;
  canEdit: boolean;
  resetDraft: number;
  libraryOpen: boolean;
  observing: boolean;
  assignmentContext: boolean;
  sourceSummary: string;
  operationError?: string;
  operationErrorField?: string;
}>();
const emit = defineEmits<{
  preview: [ObjectCommand];
  reveal: [];
  place: [Placement];
  select: [string];
  "select-many": [string[]];
  "locate-zone":[string];
  example: [];
  undo: [];
  dirty: [boolean];
  /** 属性面板位姿草稿（单选）；宿主据此渲染画布幽灵预览（纯视觉）。 */
  "pose-draft": [{ entityId: string; x: number; z: number; degrees: number; name: string } | null];
  room: [];
  "edit-2d": [];
  "field-change": [string];
  space: [];
  templates: [];
}>();
function reportFieldChange(event: Event) {
  if (event.target instanceof HTMLInputElement) emit('field-change', event.target.getAttribute('aria-label') || '');
}
const newId = () => crypto.randomUUID();
const repeat = ref(false), resourceTab = ref('library'), search = ref('');
const presets = objectKinds.map(kind => createObject(kind, `catalog-${kind}`, 0, 0).entity!);
const zoneId=ref('');
const zones=computed(()=>(props.state.features||[]).filter(f=>f.kind==='ZONE'));
const selectedZone=computed(()=>zones.value.find(f=>f.featureId===zoneId.value));
const selectedSet=computed(()=>new Set(props.selectedIds));
const filteredObjects = computed(() => props.state.objects.filter(o => (o.entity?.name || o.entityId).toLowerCase().includes(search.value.toLowerCase())&&(!selectedZone.value||intersects(featureBounds(selectedZone.value),o))));
const filteredIds=computed(()=>new Set(filteredObjects.value.map(o=>o.entityId)));
const outsideSelection=computed(()=>props.selectedIds.filter(id=>!filteredIds.value.has(id)).length);
watch(zones,()=>{if(zoneId.value&&!zones.value.some(f=>f.featureId===zoneId.value))zoneId.value='';});
// 搜索唯一命中预设时同步对象类型：让“按坐标添加”与正在浏览的卡片一致，避免搜索“讲”后按坐标却加入圆桌。
watch(search,(s)=>{
  const matched=objectKinds.filter(k=>k.includes(s));
  if(matched.length===1)kind.value=matched[0];
});
const common = computed(() => {
  const entities = selectedObjects.value.map(o => o.entity!);
  const same = (key: 'width'|'depth'|'height'|'kind'|'x'|'z'|'rotationY') => entities.every(e => e[key] === entities[0]?.[key]) ? entities[0]?.[key] : '不同值';
  return { width: same('width'), depth: same('depth'), height: same('height'), kind: same('kind'),x:same('x'),z:same('z'),degrees:entities.every(e=>e.rotationY===entities[0]?.rotationY)?Math.round((entities[0]?.rotationY||0)*180/Math.PI*100)/100:'不同值' };
});
function zoneFilterLabel(zone: (typeof zones.value)[number]) {
  // 选项内联对象计数：筛选前即可见各分区命中量，不改变按已确认占地相交的筛选口径。
  const count = props.state.objects.filter(o => intersects(featureBounds(zone), o)).length;
  return count ? `${zone.name}（${count} 个对象）` : `${zone.name}（空）`;
}
function choosePreset(selectedKind: ObjectKind) {
  kind.value = selectedKind;
  // 放置中允许切换预设：由父级 beginPlacement 显式取消旧手势并进入新类型（UI-04）。
  if (props.state.room && props.canEdit && (!props.busy || props.placing) && !props.observing)
    emit('place',{type:'create',kind:selectedKind,token:newId(),repeat:repeat.value});
}
const addPosition = reactive({ x: 5, z: 5 });
const batchMove = reactive({ dx: 1, dz: 0 });
const array = reactive({ rows: 2, columns: 3, spacingX: 3, spacingZ: 3 });
const kind = ref<ObjectKind>("圆桌"),
  pose = reactive({ x: 5, z: 5, degrees: 0, name: "" });
const selectedObject = computed(() =>
  props.state.objects.find((o) => o.entityId === props.selected),
);
const selectedObjects = computed(() =>
  props.state.objects.filter((o) => selectedSet.value.has(o.entityId)),
);
const composition = computed(() => selectionComposition({
  objects: props.state.objects,
  selectedIds: props.selectedIds,
  primaryId: props.selected,
  layers: props.layers,
}));
const configuration = reactive<TableConfiguration>({ width: 1.8, depth: 1.8, seatsA: 10, seatsB: 0, numberPrefix: "", numberStart: 1 });
const configurationDirty = computed(() => !!selectedObject.value?.entity && configurableTable(selectedObject.value.entity) && JSON.stringify(configuration) !== JSON.stringify(tableConfiguration(selectedObject.value.entity)));
const batchBaseline = ref(JSON.stringify(batchMove));
watch(() => JSON.stringify(props.selectedIds), () => { batchBaseline.value = JSON.stringify(batchMove); });
watch(() => props.busy, (busy, previous) => {
  if (!busy && previous) batchBaseline.value = JSON.stringify(batchMove);
});
const batchDetails = ref<HTMLDetailsElement>(), batchX = ref<HTMLInputElement>();
const arrayDialogOpen = ref(false);
const arraySummary = computed(() => {
  const { rows, columns, spacingX, spacingZ } = array;
  if (![rows, columns].every(n => Number.isInteger(n) && n >= 1 && n <= 10) ||
      ![spacingX, spacingZ].every(n => Number.isFinite(n) && n >= 0.2)) return null;
  const total = rows * columns, added = total - 1;
  return { total, added, seats: added * (selectedObject.value?.entity?.seats.length || 0),
    sceneTotal: props.state.objects.length + added,
    remaining: props.objectLimit-props.state.objects.length };
});
function focusBatchMove() {
  if (batchDetails.value) batchDetails.value.open = true;
  batchX.value?.focus({ preventScroll: true });
  batchX.value?.scrollIntoView({ block: 'nearest' });
}
function openArrayDialog() {
  arrayDialogOpen.value = true;
}
function quickArrange(action: 'left'|'right'|'top'|'bottom'|'x'|'z') {
  if (props.busy || !props.canEdit || props.observing || dirty.value) return;
  if (action === 'x' || action === 'z') distribute(action); else align(action);
}
const contextHeading = ref<HTMLHeadingElement>();
function focusContext() {
  contextHeading.value?.focus({preventScroll:true});
  contextHeading.value?.scrollIntoView({block:'nearest'});
}
async function focusErrorField(label: string) {
  if (batchDetails.value && label.startsWith('阵列') || batchDetails.value && label.startsWith('批量')) batchDetails.value!.open = true;
  await nextTick();
  // VenueReviewDialog is appended to body, so array controls are not inside .objects-panel at runtime.
  const input = Array.from(document.querySelectorAll<HTMLInputElement>('input[aria-label]')).find(e=>e.getAttribute('aria-label')===label);
  const details = input?.closest('details'); if(details)details.open=true;
  input?.focus({preventScroll:true}); input?.scrollIntoView({block:'nearest'});
}
defineExpose({ focusBatchMove, quickArrange, focusContext, focusErrorField, openArrayDialog });
const dirty = computed(() => (props.selectedIds.length > 1 ? JSON.stringify(batchMove) !== batchBaseline.value : configurationDirty.value || !!selectedObject.value?.entity && (![pose.x, pose.z, pose.degrees].every(Number.isFinite) || changedTransform(selectedObject.value, {
  type: "TransformObject", baseRevision: props.state.revision, entityId: props.selected,
  ...pose, rotationY: pose.degrees * Math.PI / 180,
}))));
watch(dirty, value => emit("dirty", value), { immediate: true });
// 位姿草稿上报：多选走整体位移（batchMove），不产生单对象幽灵。
const poseDraft = computed(() => {
  if (props.selectedIds.length > 1) return null;
  const o = selectedObject.value;
  if (!o?.entity) return null;
  return { entityId: o.entityId, x: pose.x, z: pose.z, degrees: pose.degrees, name: pose.name };
});
watch(poseDraft, value => emit("pose-draft", value), { immediate: true });
function restore() {
  Object.assign(batchMove, JSON.parse(batchBaseline.value));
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
      const synced = reconcileObjectInput(syncedObject, o, pose, configuration);
      Object.assign(pose, synced.pose);
      Object.assign(configuration, synced.configuration);
      syncedObject = o;
    }
  },
  { immediate: true },
);

const localError = ref("");
function finiteInputs(fields:Array<[string,unknown]>){
 const bad=fields.find(([,value])=>!Number.isFinite(value));if(!bad)return true;
 localError.value=`${bad[0]==='对象角度'?'朝向':bad[0]}：请输入有限数值，未生成预览。`;
 nextTick(()=>document.querySelector<HTMLInputElement>(`.objects-panel input[aria-label="${bad[0]}"]`)?.focus());return false;
}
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
  localError.value="";if(!finiteInputs([["对象 X",pose.x],["对象 Z",pose.z]]))return;
  const current = selectedObject.value?.entity;
  if (configurationDirty.value || (current && (pose.name !== current.name || pose.degrees !== Number((current.rotationY * 180 / Math.PI).toPrecision(12))))) {
    localError.value = '请先预览或还原名称、朝向及席位输入；坐标复制只使用填写的X/Z。';
    return;
  }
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
  localError.value="";if(!finiteInputs([["对象 X",pose.x],["对象 Z",pose.z],["对象角度",pose.degrees]]))return;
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
    localError.value = `多选包含布局锁定对象：${selectedObjects.value.filter(o => o.entity?.locked).map(o => `${o.entity?.name}（${o.entityId}）`).join('、')}；整批未提交。`;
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
  localError.value="";if(!finiteInputs([["批量X位移",batchMove.dx],["批量Z位移",batchMove.dz]]))return;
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
async function arrange() {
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
  await nextTick();
  // Keep failed inputs and their focused field available for recovery; close only after a candidate exists.
  if (props.busy) arrayDialogOpen.value = false;
}
</script>
<template>
  <aside @input="reportFieldChange" id="room-objects" class="objects-panel" aria-label="房间对象编排">
    <Teleport defer to="#venue-library">
      <div v-show="libraryOpen" class="resource-content">
        <div class="resource-tabs" role="group" aria-label="资源页签">
          <button :aria-pressed="resourceTab === 'library'" @click="resourceTab = 'library'">物品库</button>
          <button :aria-pressed="resourceTab === 'objects'" @click="resourceTab = 'objects'">场景对象</button>
        </div>
        <label>名称搜索<input aria-label="搜索物品或对象" v-model="search" placeholder="搜索名称" title="按 Esc 清空搜索" @keydown.esc.prevent="search = ''" /></label>
        <div class="venue-context-nav"><slot name="context-nav" /></div>
        <template v-if="resourceTab === 'library'">
          <p class="catalog-source">合成预设 · 非实测</p>
          <p class="catalog-hint">{{ !state.room ? '先确认房间，再放置物品' : observing ? '返回 2D 放置物品' : '点击物品卡，在画布落点放置' }}</p>
          <ElCheckbox v-if="state.room && !observing" v-model="repeat" class="repeat-option" aria-label="连续放置同类对象" :disabled="busy || !canEdit">连续放置同类对象</ElCheckbox>
          <template v-for="category in ['桌椅', '舞台设备']" :key="category">
          <template v-if="presets.some(e => (category === '桌椅' ? e.seats.length > 0 : !e.seats.length) && e.kind.includes(search))">
            <h3>{{ category }}</h3>
            <div class="catalog-grid">
              <button v-for="e in presets.filter(e => (category === '桌椅' ? e.seats.length > 0 : !e.seats.length) && e.kind.includes(search))" :key="e.kind" :aria-pressed="kind === e.kind" class="catalog-item" @click="choosePreset(e.kind)" :title="state.room ? '选用后在画布单击放置' : '请先确认房间'">
                <svg viewBox="0 0 90 52" aria-hidden="true"><ellipse v-if="e.kind === '圆桌'" cx="45" cy="26" rx="20" ry="20"/><path v-else-if="e.kind === 'U 型'" d="M20 8H30V35H60V8H70V44H20Z"/><rect v-else :x="e.kind === '讲台' ? 32 : 12" :y="e.kind === '大屏' ? 22 : 12" :width="e.kind === '讲台' ? 26 : 66" :height="e.kind === '大屏' ? 8 : 28" rx="2"/></svg>
                <strong>{{ e.kind }}</strong><small class="catalog-size"><span>{{ e.width }} × {{ e.depth }}</span> <span>× {{ e.height }} m</span></small>
                <small>{{ e.seats.length ? `${e.seats.length} 业务席位` : '不产生席位' }}</small>
              </button>
            </div>
          </template>
        </template>
          <p v-if="!presets.some(e => e.kind.includes(search))">没有匹配的物品</p>
          <fieldset :disabled="busy || !canEdit || observing">
            <label>坐标添加类型<ElSelect aria-label="添加对象类型" v-model="kind"><ElOption v-for="k in objectKinds" :key="k" :value="k" :label="k" /></ElSelect></label>
            <details><summary>按坐标添加 {{ kind }}</summary>
              <label>添加 X（米）<input aria-label="添加 X" type="number" step=".1" v-model.number="addPosition.x" /></label>
              <label>添加 Z（米）<input aria-label="添加 Z" type="number" step=".1" v-model.number="addPosition.z" /></label>
              <button class="full" :disabled="!state.room" @click="create">按坐标预览添加</button>
            </details>
          </fieldset>
        </template>
        <template v-else>
          <h3>场景对象 · {{ state.objects.length }}</h3>
          <label>分区筛选<ElSelect aria-label="对象分区筛选" v-model="zoneId" placeholder="全部分区"><ElOption value="" label="全部分区" /><ElOption v-for="zone in zones" :key="zone.featureId" :value="zone.featureId" :label="zoneFilterLabel(zone)" /></ElSelect></label>
          <button class="full" :disabled="busy||!selectedZone" @click="emit('locate-zone',zoneId)">定位所选分区</button>
          <p class="filter-note">{{filteredObjects.length}} 个匹配；按已确认占地相交筛选，不改变分区归属或画布内容。<template v-if="outsideSelection">另有 {{outsideSelection}} 个已选物品在当前筛选外。</template></p>
          <div class="selection-tools"><button :disabled="busy || !state.objects.length" @click="setSelection(filteredObjects.map(o=>o.entityId))">全选搜索结果</button><button :disabled="busy || !selectedIds.length" @click="setSelection([])">清空选择</button></div>
          <p v-if="selectedIds.length" class="selection-summary" aria-live="polite">{{describeSelectionComposition(composition)}}</p>
          <p v-if="!filteredObjects.length">没有匹配的场景对象</p>
          <fieldset class="selection-list" :disabled="busy">
            <legend class="sr-only">对象多选</legend>
          <VirtualRoomObjectList :items="filteredObjects" :selected-ids="selectedIds" :primary-id="selected" :busy="busy" :hidden-ids="state.objects.filter(o=>!objectVisible(o,layers)).map(o=>o.entityId)" @select="emit('select',$event)" @toggle="toggleSelection" />
          </fieldset>
        </template>
        <h3>空间要素</h3><p>分区、入口、柱体、禁放区、主通道；不产生席位，独立身份。</p><button class="full" @click="emit('space')">编辑空间与检查</button>
        <button class="full" :disabled="experimental" @click="emit('templates')">我的模板 · 会话内</button>
        <details><summary>保护样例（本地演示）</summary><p>只在空房间显式载入有锁定分配的合成圆桌。</p><button :disabled="busy || !canEdit || observing || !state.room || !!state.objects.length" @click="emit('example')">载入占用与锁定样例</button></details>
      </div>
    </Teleport>
    <template v-if="!selectedIds.length">
      <h3>{{ state.room?.name || '房间与来源' }}</h3>
      <p v-if="state.room">{{ state.room.width }} × {{ state.room.depth }} × {{ state.room.height }} 米</p>
      <p>{{ state.room?.sourceDetail || '请先预览并确认创建房间，再添加物品。' }}</p>
      <p>从左侧添加，或在画布/场景对象中选择物品查看属性。无需导入人员。</p>
      <button class="full" @click="emit('room')">配置房间</button>
    </template>
    <h3 v-else ref="contextHeading" tabindex="-1" class="context-title">{{ selectedIds.length > 1 ? `已选 ${selectedIds.length} 个物品` : selectedObject?.entity?.name }}</h3>
    <p v-if="selectedIds.length" class="selection-summary">{{describeSelectionComposition(composition)}}</p>
    <p v-if="hiddenCount" class="context-notice">所选含{{hiddenCount}}个隐藏物品，先显示后编辑。<button class="full" :disabled="busy" @click="emit('reveal')">显示所选分类并定位</button></p>
    <p v-if="localError" role="alert">{{ localError }}</p>
    <p v-if="observing" class="context-notice">3D观察 · 属性只读。<button type="button" class="full" @click="emit('edit-2d')">返回 2D 编辑</button></p>
    <p v-if="selectedIds.length > 1 && !observing">共同类型：{{ common.kind }}；尺寸 {{ common.width }} × {{ common.depth }} × {{ common.height }} 米。混合选择只提供共同位置操作，不批量修改席位。<br/>当前位置 X {{common.x}} / Z {{common.z}} 米；朝向 {{common.degrees}} 度。</p>
    <p v-if="selectedIds.length" class="context-notice">
      <template v-if="assignmentContext">所选已分配 {{ state.assignments.filter(a => selectedObjects.some(o => o.entity?.seats.some(s => s.seatId === a.seatId))).length }} 人；</template><template v-else>分配上下文未加载；</template>
      {{ selectedObjects.some(o=>o.entity?.locked) ? '包含布局锁定' : '布局未锁定' }}；{{ selectedObjects.reduce((n,o)=>n+(o.entity?.seats.filter(s=>s.locked).length || 0),0) }} 个锁定席位
    </p>
    <p v-if="selectedObjects.some(o=>o.entity?.locked)" class="context-notice">所选包含布局锁定物品，修改将被阻断。</p>
    <div v-if="selectedIds.length && !observing" class="input-status"><span role="status">{{ busy ? '操作进行中' : dirty ? '属性输入未预览' : '属性已确认' }}</span><button aria-label="还原已确认属性" :disabled="busy || !dirty" @click="restore">还原输入</button></div>
    <fieldset v-if="!observing && selectedObject?.entity && selectedIds.length === 1" :disabled="busy || !canEdit || observing || hiddenCount>0">
      <h4 class="property-section">基础信息</h4>
      <label>名称<input aria-label="对象名称" v-model="pose.name" :title="pose.name" maxlength="80" /></label>
        <p>
          当前对象尺寸：{{ selectedObject.entity.width }} ×
          {{ selectedObject.entity.depth }} ×
          {{ selectedObject.entity.height }} 米；
          {{ selectedObject.entity.seats.length ? `业务席位 ${selectedObject.entity.seats.length} 个` : "设备不产生席位 · 固定尺寸只读" }}
        </p>
      <h4 class="property-section">位置与朝向</h4>
      <label
        >X（米）<input
          aria-label="对象 X" inputmode="decimal" :aria-invalid="!Number.isFinite(pose.x) || operationErrorField === '对象 X'" :aria-describedby="operationErrorField === '对象 X' ? 'pose-field-error' : undefined"
          type="number"
          step=".1"
          v-model.number="pose.x" /></label
      ><label
        >Z（米）<input
          aria-label="对象 Z" inputmode="decimal" :aria-invalid="!Number.isFinite(pose.z) || operationErrorField === '对象 Z'" :aria-describedby="operationErrorField === '对象 Z' ? 'pose-field-error' : undefined"
          type="number"
          step=".1"
          v-model.number="pose.z"
      /></label>
      <template v-if="selectedObject?.entity"
        ><label
          >朝向（度）<input
            aria-label="对象角度" inputmode="decimal" :aria-invalid="!Number.isFinite(pose.degrees)"
            type="number"
            min="-180"
            max="180"
            v-model.number="pose.degrees"
        /></label>
        <p v-if="operationError && ['对象名称', '对象 X', '对象 Z', '对象角度'].includes(operationErrorField || '')" id="pose-field-error" class="pose-field-error">{{ operationErrorField }}：{{ operationError }}</p>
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
        <p v-else>{{ selectedObject.entity.seats.length ? "本桌型保持固定预设。" : "设备固定尺寸只读，不提供席位配置。" }}</p>
        <details><summary>模板来源与身份详情</summary><p>{{ sourceSummary }}<br />
          {{ selectedObject.entity.templateVersionId }}<br />{{
            selectedObject.entityId
          }}
        </p></details>
        <button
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
    <details v-if="selectedIds.length && !observing" ref="batchDetails" class="batch-tools" :open="selectedIds.length > 1">
      <summary>批量布场与编辑 · 已选 {{ selectedIds.length }}</summary>
      <p class="subtle">阵列、整体移动、对齐和分布共享一次预览/确认/撤销；任何锁定或越界都会整批拒绝。</p>
      <p v-if="localError" role="alert">{{ localError }}</p>
      <div v-if="selectedIds.length === 1" class="array-entry">
        <button type="button" class="full" data-quick-action="array" :disabled="busy || !canEdit || observing || hiddenCount>0 || !selectedObject" @click="openArrayDialog">打开阵列预览表单</button>
      </div>
      <!-- The array form lives in a stable dialog so long explanations cannot compress the canvas. -->
      <VenueReviewDialog
        :open="arrayDialogOpen"
        title="阵列预览与容量核对"
        return-focus-selector=".room-editor .selection-shortcuts button[data-quick-action=array], .room-editor .objects-panel button[data-quick-action=array]"
        @cancel="arrayDialogOpen = false"
      >
        <fieldset v-if="selectedIds.length === 1" class="array-dialog-form" :disabled="busy || !canEdit || observing || hiddenCount>0 || !selectedObject">
        <legend class="sr-only">阵列生成</legend><p class="subtle">从来源位置沿 +X 排列各列、沿 +Z 排列各行；间距为物品位置坐标之差，包含来源，不代表占地净间距。</p>
        <div class="array-map" aria-hidden="true"><span class="axis-x">列 +X →</span><span class="source">来源</span><span class="axis-z">行 +Z ↓</span></div>
        <div class="batch-grid">
          <label>行 · 沿 +Z<input aria-label="阵列行数" type="number" min="1" max="10" step="1" v-model.number="array.rows" /></label>
          <label>列 · 沿 +X<input aria-label="阵列列数" type="number" min="1" max="10" step="1" v-model.number="array.columns" /></label>
          <label>X坐标间距（米）<input aria-label="阵列X间距" type="number" min="0.2" step=".1" v-model.number="array.spacingX" /></label>
          <label>Z坐标间距（米）<input aria-label="阵列Z间距" type="number" min="0.2" step=".1" v-model.number="array.spacingZ" /></label>
        </div>
        <p class="array-summary" v-if="arraySummary" aria-live="polite">共 {{ arraySummary.total }} 个（含来源1个），新增 {{ arraySummary.added }} 个；预计新增 {{ arraySummary.seats }} 业务席位。当前 {{ state.objects.length }} 个，容量余量 {{ Math.max(0,arraySummary.remaining) }} 个；确认后全场 {{ arraySummary.sceneTotal }} 个物品。<span v-if="arraySummary.sceneTotal > objectLimit">超过{{objectLimit}}对象上限，请减少行列。</span></p>
        <p v-else role="alert">行列须为1–10的整数，间距须为不小于0.2米的有限数。</p>
        <p v-if="operationError" class="alert danger" role="alert">{{ operationError }}<button type="button" @click="focusErrorField(operationErrorField || '')">修改相关字段</button></p>
        </fieldset>
        <template #footer><button @click="arrayDialogOpen=false">取消阵列</button><button class="primary" :disabled="!arraySummary || arraySummary.sceneTotal > objectLimit" @click="arrange">预览生成阵列</button></template>
      </VenueReviewDialog>
      <fieldset v-if="selectedIds.length > 1 && !observing" :disabled="busy || !canEdit || observing || hiddenCount>0">
        <legend class="sr-only">批量移动与排布</legend>
        <div class="batch-grid">
          <label>整体X位移（米）<input ref="batchX" aria-label="批量X位移" inputmode="decimal" :aria-invalid="!Number.isFinite(batchMove.dx)" type="number" step=".1" v-model.number="batchMove.dx" /></label>
          <label>整体Z位移（米）<input aria-label="批量Z位移" inputmode="decimal" :aria-invalid="!Number.isFinite(batchMove.dz)" type="number" step=".1" v-model.number="batchMove.dz" /></label>
        </div>
        <button class="full" data-venue-operation="batch-preview" @click="moveSelection">预览整体移动</button>
        <p v-if="dirty" class="subtle">整体位移输入未预览；先预览或还原，再使用排列。</p>
        <p class="subtle">对齐依据旋转后占地包围盒（含椅子代理）；横/纵分布使占地起始边等距，不是物品中心或净间距。</p>
        <div class="button-row">
          <button type="button" :disabled="dirty" @click="align('left')">左对齐</button>
          <button type="button" :disabled="dirty" @click="align('right')">右对齐</button>
          <button type="button" :disabled="dirty" @click="align('top')">上对齐</button>
          <button type="button" :disabled="dirty" @click="align('bottom')">下对齐</button>
          <button type="button" :disabled="dirty || selectedIds.length < 3" @click="distribute('x')">横向分布</button>
          <button type="button" :disabled="dirty || selectedIds.length < 3" @click="distribute('z')">纵向分布</button>
        </div>
      </fieldset>
    </details>

    <p v-if="!canEdit">当前角色只读，可选择/查看，不可提交。</p>
    <button
      v-if="!observing" class="full"
      :disabled="busy || !canEdit || !state.history.length"
      @click="emit('undo')"
    >
      撤销上次场景操作
    </button>

  </aside>
</template>
<style scoped>
.input-status{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:42px;white-space:nowrap;}
.input-status button{flex-shrink:0;}
.objects-panel .pose-field-error { color:#982938; }
.catalog-hint { margin:0; color:#415a77; font-size:12px; }
.catalog-size span { display:inline-block; white-space:nowrap; }
.objects-panel input[aria-invalid="true"]{border-color:#c83242;background:#fff7f8;}
.objects-panel {
  grid-area: inspector;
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
  min-height: 32px;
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
  max-height: none;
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
.objects-panel .selection-summary {
  padding: 7px 8px;
  border: 1px solid #dbe5f2;
  border-radius: 6px;
  background: #f8fbff;
  color: #35506c;
}
.array-entry { margin: 8px 0; }
.array-map {
  display: grid;
  grid-template-columns: 72px 72px;
  grid-template-rows: 34px 34px;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin: 10px auto;
  color: #4e6783;
  font-size: 11px;
}
.array-map .source {
  display: grid;
  place-items: center;
  min-width: 56px;
  min-height: 28px;
  border: 1px solid #9ebff0;
  border-radius: 6px;
  background: #eef5ff;
  color: #17457f;
  font-weight: 600;
}
/* 显式落位：箭头线贴合来源格（+X 向右、+Z 向下）；线置于贴近来源一侧并跨过栅格间隙（UI-12 关闭）。 */
.array-map .axis-x { grid-column: 2; grid-row: 1; align-self: end; margin-bottom: -4px; border-bottom: 1px solid #9ebff0; padding-bottom: 2px; }
.array-map .source { grid-column: 2; grid-row: 2; justify-self: center; align-self: center; }
.array-map .axis-z { grid-column: 1; grid-row: 2; justify-self: end; margin-right: -4px; border-right: 1px solid #9ebff0; padding-right: 2px; }
.array-dialog-form { border: 0; margin: 0; padding: 0; }
.objects-panel details {
  margin-top: 14px;
}
.objects-panel summary {
  cursor: pointer;
}
@media (max-width: 760px) {
  .objects-panel {
  grid-area: inspector;
    max-height: 520px;
    border-right: 0;
    border-bottom: 1px solid #dde5ef;
  }
}

.resource-content { padding: 12px; font-size: 12px; }
.resource-content label { display: grid; gap: 6px; margin-block: 8px; }
.resource-content input:not([type=checkbox]), .resource-content select { width:100%; min-width:0; min-height:32px; padding:6px; }
.resource-content fieldset { border:0; padding:0; margin:12px 0; }
.resource-content p, .resource-content small { color:#56647a; line-height:1.6; }
.resource-content h3 { font-size:14px; margin:20px 0 8px; }
.resource-content button { font-size:12px; min-height:32px; }
.resource-tabs { display:flex; gap:4px; border-bottom:1px solid #dde5ef; padding-bottom:8px; }
.resource-tabs button { flex:1; }
[aria-pressed=true] { background:#eef5ff; border-color:var(--blue); color:#115bc9; }
.catalog-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
.catalog-item { text-align:left; display:grid; padding:8px; gap:3px; min-width:0; white-space:normal; }
.catalog-item svg { width:100%; height:44px; fill:#edf2f8; stroke:#4d6386; stroke-width:1.5; }
.catalog-item strong { font-size:13px; }
.catalog-item small { font-size:11px; overflow-wrap:anywhere; line-height:1.3; }
.resource-content .repeat-option { display:flex; flex-direction:row; align-items:center; gap:6px; }
/* 目录卡片文本可换行（全局 button 的 nowrap 会继承进卡片），尺寸串允许断行；下拉占满整行。 */
.catalog-item { white-space:normal; }
.catalog-item small { font-size:10.5px; line-height:1.3; }
.catalog-item svg { height:34px; }
.resource-content .el-select { width:100%; }
.resource-content .selection-tools { display:flex; flex-wrap:wrap; gap:6px; }
.resource-content .selection-list label { padding:8px 4px; border-bottom:1px solid #e7edf5; }
.resource-content .selection-list span { min-width:0; display:grid; }
.object-name { border:0; background:transparent; text-align:left; padding:0; overflow-wrap:anywhere; }
.chosen { background:#eef5ff; }
.context-title { overflow-wrap:anywhere; }
.context-notice { background:#eef5ff; padding:8px; }

.venue-context-nav { margin:8px 0 4px; }
.venue-context-nav :deep(.room-modes) { display:flex; flex-wrap:wrap; gap:4px; }
.venue-context-nav :deep(button) { min-height:28px; padding:4px 7px; font-size:11px; }
.resource-tabs { gap:0; padding-bottom:0; }
.resource-tabs button { border:0; border-radius:0; background:white; padding:8px 0; border-bottom:2px solid transparent; font-size:13px; }
.resource-tabs button[aria-pressed=true] { border-bottom-color:var(--blue); color:var(--blue); }
.catalog-grid { gap:8px; }
.catalog-item { border:1px solid #dde5ef; border-radius:6px; padding:8px; justify-content:stretch; min-height:112px; }
.catalog-item svg { height:38px; }
.catalog-item[aria-pressed=true] { border-color:var(--blue); background:#f1f6ff; }
.catalog-source { font-size:10px; margin:6px 0; }
.objects-panel .property-section { margin:14px 0 10px; font-size:13px; color:#17233d; }
@media (min-width:761px) {
  .objects-panel { padding:16px; background:#fff; }
  .objects-panel h3 { margin:0 0 10px; font-size:16px; }
  .objects-panel > .context-notice { font-size:11px; padding:6px 8px; margin-bottom:14px; }
  .objects-panel fieldset > label, .objects-panel details > label { display:grid; grid-template-columns:78px minmax(0,1fr); align-items:center; gap:8px; margin-bottom:10px; }
  .objects-panel input, .objects-panel select { min-height:32px; }
  .objects-panel details > label:first-of-type { margin-top:10px; }
  .objects-panel summary { font-weight:600; }
  .objects-panel .batch-grid label { display:grid; grid-template-columns:1fr; }
  .resource-content { padding:12px; }
  .resource-content h3 { margin:16px 0 8px; }
}
</style>
