<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { ElButton } from '../ep';
import { IconCube, IconMap } from '@tabler/icons-vue';
import type { SavedThreeCamera } from '../venue-display';
import { visibleSelectionObjects, type VenueView } from './venue-view-projection';
import type { ThreePreferences, ThreeSelection, ThreeView, VenueThreeEngine } from './venue-three-engine';
import type { SdkThreeEngine } from './venue-sdk-three-engine';
import VenueThreeToolbar from './VenueThreeToolbar.vue';
import VenueThreeStatus from './VenueThreeStatus.vue';

const props = defineProps<{
  view?: VenueView; selection: ThreeSelection; visibleKinds: readonly string[];
  contextKey: string; revision: number; sourceLabel: string;
  readonly?: boolean;
  /** 正式工作台简化观察工具并在画布上只显示候选或异常。 */
  compactObservation?: boolean;
  /**
   * 画布确认的冻结候选。房间等独立确认入口在 2D 不使用该标记。
   */
  floatingCandidate?: boolean;
  /** 在途和结果未知时接收确认区的同一描述，避免误报未写入。 */
  candidateWriteStatus?: string;
  /** 当前活动名称，用于 3D 大屏正面轻量化标题投影。 */
  eventTitle?: string;
}>();
const emit = defineEmits<{
  select: [value: { entityId: string; seatId?: string } | { featureId: string }];
  mode: [value: '2d' | '3d'];
}>();
const mode = ref<'2d' | '3d'>('2d');
const threeRenderer = ref<'sdk' | 'legacy'>('sdk');
const status = ref<'loading' | 'ready' | 'failed'>('loading');
const host = ref<HTMLDivElement>();
const engine = shallowRef<VenueThreeEngine | SdkThreeEngine>();
const cameraMode = ref<ThreeView>('room');
/**
 * 工作台从完整房间开始观察，沿用原型的近侧墙默认值。
 * 固定评审继续采用便于读图的初始机位偏好；两边的墙体开关均只保存在当前界面会话。
 */
const preferences = ref<ThreePreferences>({ quality: 'standard', hideNearWall: !props.compactObservation, hideSeatLabels: false, theme: 'daylight' });
const backend = ref('正在读取图形后端');
const softwareBackend = ref(false);
const failure = ref('');
const notice = ref('');
let ticket = 0;
let savedCamera: { key: string; value: SavedThreeCamera } | undefined;
const geometryKey = computed(() => `${props.contextKey}:${props.view?.room.width}:${props.view?.room.depth}:${props.view?.room.height}`);
/**
 * 观察提示和机位按钮共用当前 3D 可见选择。隐藏或移除的对象不提供定位，
 * 选择本身仍由编辑器持有，切换显示偏好不会清空稳定 ID。
 */
const observationObjects = computed(() => props.view ? visibleSelectionObjects(props.view, props.selection.entityIds) : []);
const selectedFeature = computed(() => props.selection.featureId
  ? props.view?.features.find(item => !item.muted && !item.removing && item.businessId === props.selection.featureId)
  : undefined);
const hasSelection = computed(() => observationObjects.value.length > 0 || !!selectedFeature.value);
const observationSelection = computed(() => {
  const objects = observationObjects.value;
  if (objects.length > 1) return `已选 ${objects.length} 件可见物品`;
  if (objects[0]?.entity?.name) return objects[0].entity.name;
  if (selectedFeature.value) return selectedFeature.value.name;
  return props.selection.entityIds.length ? '所选物品不可见' : '未选中物品';
});
const hasStage = computed(() => !!props.view?.objects.some(item => !item.muted && !item.removing && item.entity?.kind === '舞台'));
const hasEntrance = computed(() => !!props.view?.features.some(item => !item.muted && !item.removing && item.kind === 'ENTRANCE'));

/** 每次切换使异步载入失效；只缓存观察相机，几何和候选始终由父层持有。 */
function release(remember = true) {
  ticket++;
  if (engine.value) {
    if (remember) savedCamera = { key: geometryKey.value, value: engine.value.snapshot() };
    engine.value.dispose(); engine.value = undefined;
  }
}
function fail(message: string) {
  failure.value = message; status.value = 'failed';
  // 回退保留父层组件与输入。失败说明留在 2D 上方，重试由用户显式触发。
  release(false); mode.value = '2d'; emit('mode', '2d');
  void nextTick(() => hostButton.value?.ref?.focus());
}
const hostButton = ref<InstanceType<typeof ElButton>>();
/** 观察浮层关闭后，将键盘焦点交还仍在屏幕上的 3D 入口。 */
function focusThreeTool() {
  hostButton.value?.ref?.focus({ preventScroll:true });
}
async function show3d(targetRenderer: 'sdk' | 'legacy' = threeRenderer.value) {
  if (!props.view) return;
  release(); failure.value = ''; notice.value = ''; status.value = 'loading';
  backend.value = '正在读取图形后端'; softwareBackend.value = false;
  threeRenderer.value = targetRenderer;
  mode.value = '3d'; emit('mode', '3d');
  const pending = ticket;
  try {
    await nextTick();
    if (ticket !== pending || mode.value !== '3d' || !host.value || !props.view) return;
    const callbacks = {
      select: (value: { entityId: string; seatId?: string } | { featureId: string }) => emit('select', value),
      failed: (msg: string) => {
        if (targetRenderer === 'sdk') {
          notice.value = 'SDK 3D 已自动回退至经典 3D';
          void show3d('legacy');
        } else {
          fail(msg);
        }
      },
      mode: (value: ThreeView) => { cameraMode.value = value; },
      backend: (label: string, software: boolean) => { backend.value = label; softwareBackend.value = software; },
    };
    const instance = targetRenderer === 'sdk'
      ? new (await import('./venue-sdk-three-engine')).SdkThreeEngine(host.value, callbacks, preferences.value)
      : new (await import('./venue-three-engine')).VenueThreeEngine(host.value, callbacks, preferences.value);
    if (ticket !== pending || mode.value !== '3d') {
      instance.dispose();
      return;
    }
    engine.value = instance;
    instance.sync(props.view, props.selection, preferences.value, props.visibleKinds, props.eventTitle);
    if (savedCamera?.key === geometryKey.value) instance.restore(savedCamera.value);
    status.value = 'ready';
  } catch (error) {
    if (ticket !== pending) return;
    if (targetRenderer === 'sdk') {
      notice.value = 'SDK 3D 载入异常，已自动回退至经典 3D';
      void show3d('legacy');
      return;
    }
    fail(error instanceof Error ? `3D无法载入：${error.message}` : '3D无法载入，请使用2D或重试。');
  }
}
function toggleThreeRenderer() {
  void show3d(threeRenderer.value === 'sdk' ? 'legacy' : 'sdk');
}
function show2d() { release(); mode.value = '2d'; failure.value = ''; notice.value = ''; emit('mode', '2d'); }
function locate(value: Exclude<ThreeView, 'free'>) {
  notice.value = engine.value?.locate(value) ? '' : value === 'eye'
    ? '入口分类已隐藏，请先显示入口要素再使用入口人眼。' : '当前没有可定位的对象。';
}
watch(() => [props.view, props.selection, props.visibleKinds, preferences.value, props.eventTitle] as const, () => {
  if (!props.view || !engine.value) return;
  try { engine.value.sync(props.view, props.selection, preferences.value, props.visibleKinds, props.eventTitle); }
  catch { fail('3D同步失败；当前几何、候选和输入保留，可继续使用2D。'); }
}, { deep: true });
watch(() => props.contextKey, () => {
  release(false); savedCamera = undefined; mode.value = '2d'; failure.value = ''; notice.value = ''; emit('mode', '2d');
});
watch(() => props.view, value => { if (!value && mode.value === '3d') show2d(); });
onBeforeUnmount(() => release(false));
// 报告定位属于2D现有旅程；父层可显式返回2D，再把焦点交还报告标记。
defineExpose({ show2d, focusThreeTool });
</script>

<template>
  <section class="venue-viewport" aria-label="会场视图">
    <div class="viewport-chrome">
    <div class="view-toolbar" :class="{ 'is-three': mode === '3d' }">
      <div class="view-command-tools">
        <slot name="observation" :mode="mode" />
        <VenueThreeToolbar v-if="mode === '3d'" part="camera" v-bind="preferences" :view="cameraMode" :has-stage="hasStage"
          :has-selection="hasSelection" :has-entrance="hasEntrance" :disabled="status !== 'ready'" :backend="backend"
          @view="locate" />
        <div v-if="$slots.display" class="display-tools"><slot name="display" :mode="mode" /></div>
        <slot name="commands" :mode="mode" />
      </div>
      <div class="view-modes" role="group" aria-label="会场视图切换">
        <ElButton size="small" :aria-pressed="mode === '2d'" @click="show2d"><IconMap :size="16" aria-hidden="true" />2D</ElButton>
        <ElButton ref="hostButton" size="small" :aria-pressed="mode === '3d'" :disabled="!view" :title="!view ? '请先选择或创建会场草稿后切换到 3D' : undefined" @click="() => show3d()"><IconCube :size="16" aria-hidden="true" />3D</ElButton>
        <ElButton v-if="mode === '3d'" size="small" :disabled="status === 'loading'" title="切换 SDK 3D 与经典 3D 渲染器" @click="toggleThreeRenderer">
          {{ threeRenderer === 'sdk' ? 'SDK 3D' : '经典 3D' }}
        </ElButton>
      </div>
      <span v-if="mode === '2d' && !$slots.observation" class="view-hint">{{ readonly ? '只读2D · 3D同步观察' : '2D编辑 · 3D同步观察' }}</span>
    </div>
    <slot name="secondary" :mode="mode" />
    <slot name="summary" :mode="mode" />
      <VenueThreeToolbar v-if="mode === '3d'" part="preferences" :quality-toggle="compactObservation"
        :selection-label="compactObservation ? observationSelection : undefined" :software-backend="compactObservation && softwareBackend" v-bind="preferences" :view="cameraMode" :has-stage="hasStage"
        :has-selection="hasSelection" :has-entrance="hasEntrance" :disabled="status !== 'ready'" :backend="backend"
        @quality="preferences = { ...preferences, quality: $event }"
        @wall="preferences = { ...preferences, hideNearWall: !preferences.hideNearWall }"
        @labels="preferences = { ...preferences, hideSeatLabels: !preferences.hideSeatLabels }"
        @theme="preferences = { ...preferences, theme: $event }" />
    </div>
    <div class="view-body">
      <!-- 保持2D组件挂载，保留标尺偏好；active=false 使其取消手势和测量，不接收业务编辑。 -->
      <div v-show="mode === '2d'" class="two-surface"><slot :active="mode === '2d'" /></div>
      <div v-if="mode === '3d'" ref="host" class="three-surface" />
      <div v-if="view && (failure || mode === '3d' && (status !== 'ready' || !compactObservation))" class="view-status">
        <VenueThreeStatus :mode="status" :preview="view.preview" :revision="revision" :object-count="view.objectCount"
          :seat-count="view.seatCount" :feature-count="view.featureCount" :source-label="sourceLabel" :failure="failure"
          @back="show2d" @retry="() => show3d()" />
      </div>
      <div v-else-if="compactObservation && (floatingCandidate || (mode === '3d' && view?.preview))"
           class="canvas-candidate-status" role="status" aria-label="画布候选状态">
        <strong>{{ candidateWriteStatus ?? '候选待确认' }}</strong>
      </div>
      <slot v-if="mode === '3d' && status === 'ready' && hasSelection && !view?.preview"
            name="selection-shortcut" :locate="locate" />
      <slot name="overlay" />
      <p v-if="notice" class="view-notice" role="status">{{ notice }}</p>
    </div>
  </section>
</template>

<style scoped>
.venue-viewport { display:grid; grid-template-rows:auto minmax(0,1fr); flex:1; min-height:360px; min-width:0; }
/* 顶部工具与摘要统一收纳进圆角白卡片，消除多行工具栏悬浮在底色上的割裂感。 */
.viewport-chrome { min-width:0; padding:4px 8px; margin-bottom:4px; background:rgba(255,255,255,0.96); border:1px solid #dce5f2; border-radius:12px; box-shadow:0 4px 12px rgba(15,23,42,0.04); }
.view-toolbar { display:flex; flex-wrap:wrap; align-items:center; align-content:center; gap:4px; min-height:30px; min-width:0; z-index:3; }
.view-command-tools { display:contents; }
.view-toolbar :deep(.el-button),
.view-toolbar :deep(.el-select__wrapper) { border-radius:8px; }
.view-modes { display:flex; flex-shrink:0; gap:2px; margin-left:auto; padding:2px; background:#f1f5fa; border-radius:9px; }
.view-modes :deep(.el-button) { padding:0 9px; border:0; border-radius:7px; background:transparent; color:#52617b; }
.view-modes :deep(.el-button:first-child) { border-radius:7px; }
.view-modes :deep(.el-button:last-child) { border-radius:7px; }
.view-modes :deep(.el-button + .el-button) { margin-left:0; }
.view-modes :deep([aria-pressed=true]) { background:#ffffff; color:var(--blue); font-weight:600; box-shadow:0 1px 4px rgba(15,23,42,0.08); }
.view-hint { color:#52617b; font-size:12px; }
.display-tools { flex-shrink:0; display:flex; align-items:center; gap:6px; }
.view-toolbar :deep(.venue-three-toolbar) { border:0; padding:0; box-shadow:none; background:transparent; }
/*
 * 3D观察选项单独成组，避免与通用工具交错；展开说明仍为浮层，不参与画布尺寸计算。
 */
.viewport-chrome > :deep(.venue-three-toolbar) { margin:4px 0 0; border-radius:8px; background:#f8fafd; border-color:#e6edf7; box-shadow:none; }
.view-body { position:relative; min-width:0; min-height:0; }
.two-surface,.three-surface { position:absolute; inset:0; }
.two-surface { display:flex; }
.two-surface :deep(.room-canvas) { height:100%; min-height:0; box-sizing:border-box; }
.three-surface { overflow:hidden; box-sizing:border-box; border:1px solid #dce5f2; border-radius:14px; background:#fafcff; box-shadow:0 8px 24px rgba(15, 23, 42, 0.06); }
.three-surface :deep(canvas) { display:block; width:100%; height:100%; touch-action:none; }
.view-status { position:absolute; top:8px; left:8px; right:8px; pointer-events:none; }

/*
 * 双视图共享一个轻量候选标记，不占布局，也不遮挡画布鼠标命中。
 * 加载和失败由上方状态区优先呈现，以便读屏和恢复操作。
 */
.canvas-candidate-status { position:absolute; top:12px; right:12px; padding:5px 9px; min-width:132px; max-width:calc(100% - 24px); border:1px solid #b7cdf1; border-radius:10px; background:rgba(239, 245, 255, 0.94); backdrop-filter:blur(8px); box-shadow:0 6px 18px rgba(15, 23, 42, 0.08); color:#17457f; font-size:11px; line-height:1.35; pointer-events:none; }
.view-status :deep([data-mode=failed]) { pointer-events:auto; }
.view-notice { position:absolute; left:8px; right:8px; bottom:8px; margin:0; padding:6px 10px; color:#725313; background:#fff8e8; font-size:13px; }
</style>
