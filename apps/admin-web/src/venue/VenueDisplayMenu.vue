<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElCheckbox, ElOption, ElSelect } from '../ep';
import { VENUE_LAYERS, type VenueLayer, type VenueLayers } from '../venue-layers';
import type { CanvasDisplay, LabelMode } from '../venue-display';

/**
 * 正式会场“画布显示”浮层菜单（纯受控回显 + 意图转发）。
 * 契约边界：display（名称/席号/网格/标尺）与 layers（七类显隐）全部由父组件持有，
 * 本组件不保存状态副本、不持久化显示偏好、不调用 API、不产生任何 ID；每次用户
 * 动作只 emit 一次意图（display 或 layer），载荷是完整的新对象，由父层统一落状态，
 * 避免出现第二套显示事实。分类显隐属于“会改变可点选集合”的开关，因此 disabled
 * （存在候选/放置等待确认）时禁用；名称/席号/网格/标尺是纯观察设置，保持可用。
 */
const props = defineProps<{
  /**
 * 画布显示偏好：名称与席号的避让模式、网格与标尺开关；父层是唯一事实源。
 */
  display: CanvasDisplay;
  /**
 * 七类分类显隐：键与文案由 VENUE_LAYERS 冻结，隐藏不删除任何业务事实。
 */
  layers: VenueLayers;
  /**
 * 当前视图：'2d' 显示 2D 专属观察设置，'3d' 不显示；切换时关闭浮层。
 */
  view: '2d' | '3d';
  /**
 * 存在候选/放置等待确认时为 true：仅禁用七类显隐，观察设置不受影响。
 */
  disabled: boolean;
}>();

/**
 * 仅向父层传递观察意图，不直接写入草稿或服务。
 */
const emit = defineEmits<{
  /**
 * 请求整体替换画布显示偏好：载荷是完整的新 CanvasDisplay，不做增量合并。
 */
  display: [CanvasDisplay];
  /**
 * 请求切换某一分类显隐：key 是 VENUE_LAYERS 中的稳定键，不是显示序号。
 */
  layer: [VenueLayer, boolean];
}>();

/**
 * 已被隐藏的分类标签列表：仅用于 summary 的“隐”角标与 title 提示，让用户不展开
 * 浮层也能发现“东西不见了”的原因；不参与任何业务判定，也不写回 layers。
 */
const hiddenCategories = computed(() =>
  VENUE_LAYERS.filter((item) => !props.layers[item.key]).map((item) => item.label)
);

/**
 * 浮层根节点（<details>）：展开状态即原生 open 特性，由浏览器管理，不另存副本。
 */
const root = ref<HTMLDetailsElement>();

/**
 * 关闭浮层。focus 为 true 时（目前只有 Escape 路径）把焦点还给 summary，保证
 * 键盘用户关闭后焦点落点明确；其余关闭路径（外部指针、焦点移出、视图切换）
 * 不抢焦点——用户可能已经主动指向或聚焦了别处，强行拉回反而打断操作。
 */
function close(focus = false) {
  if (root.value?.open) {
    root.value.open = false;
    if (focus) root.value.querySelector('summary')?.focus();
  }
}

/**
 * window 指针落下时关闭浮层：目标在浮层之外才关。两个 ElSelect 都设置
 * :teleported="false"，选项列表留在 <details> 内部，因此点选选项不会被判定为
 * “外部”，不会在选择提交前错误关闭浮层导致丢选择。
 */
function onOutsidePointer(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node)) close();
}

/**
 * 焦点移出浮层时关闭。relatedTarget 为 null 表示去向不明（例如点击隐藏 input
 * 等非聚焦元素时浏览器不给出新焦点目标），此时焦点并未明确离开组件，不关闭；
 * 只有明确聚焦到浮层之外时才关闭。ElSelect 弹出层留在组件内部，选项之间移动
 * 焦点不会触发关闭。
 */
function onFocusOut(event: FocusEvent) {
  /*
   * 仅在新焦点明确位于组件之外时关闭，空值不能推断为外部聚焦。
   */
  const next = event.relatedTarget as Node | null;
  if (next && !root.value?.contains(next)) close();
}

/**
 * 切换分类显隐：发事件前再次检查 disabled。ElCheckbox 已显式 :disabled，这里是
 * 第二道防线，防止编程式触发 update:model-value 绕过禁用态改写显隐集合。
 */
function toggleLayer(key: VenueLayer, value: unknown) {
  if (props.disabled) return;
  emit('layer', key, Boolean(value));
}

/**
 * 名称显示模式切换：整体替换 display，等值优化与否由父层决定。
 */
function updateNames(value: string) {
  emit('display', { ...props.display, names: value as LabelMode });
}

/**
 * 席号显示模式切换：full 是压力对照用途，选项文案沿用原型。
 */
function updateSeats(value: string) {
  emit('display', { ...props.display, seats: value as LabelMode });
}

/**
 * 网格开关：纯观察设置，disabled 时不禁用。
 */
function updateGrid(value: unknown) {
  emit('display', { ...props.display, grid: Boolean(value) });
}

/**
 * 标尺与刻度开关：纯观察设置，disabled 时不禁用。
 */
function updateScale(value: unknown) {
  emit('display', { ...props.display, scale: Boolean(value) });
}

/**
 * 视图 2D↔3D 切换时关闭浮层：浮层内容按视图条件渲染，若切换瞬间保持展开，
 * 选项集合会突然更换、面板高度跳变，容易让用户误点；直接关闭回到稳定态。
 */
watch(
  () => props.view,
  () => close()
);

/**
 * 外部指针监听必须挂在 window 上：点击目标可能完全不在本组件子树内，只有冒泡
 * 到顶层才能看到。也正因如此，卸载时必须成对移除——监听器闭包引用了 root 与
 * close，组件销毁后仍留在 window 上既泄漏内存，又会在此后任何指针操作里访问
 * 已卸载节点，所以不做任何条件注册省略，始终注册/移除配对执行。
 */
onMounted(() => window.addEventListener('pointerdown', onOutsidePointer));
onBeforeUnmount(() => window.removeEventListener('pointerdown', onOutsidePointer));
</script>

<template>
  <!-- 折叠容器用原生 details/summary：open 由浏览器管理，summary 保持默认 Tab
       行为（可聚焦、Enter/Space 展开），不加 tabindex、不改角色。Escape 在捕获阶段
       关闭并回焦summary，避免ElSelect内部吞掉按键；stop防止继续触发画布退出。 -->
  <details
    ref="root"
    class="venue-display-menu"
    @keydown.esc.capture.stop.prevent="close(true)"
    @focusout="onFocusOut"
  >
    <!-- title 列出被隐藏的分类，aria-label 固定“画布显示”；“隐”角标只是视觉提示
         （aria-hidden），读屏用户由 title 与复选框状态获取同一信息。 -->
    <summary
      aria-label="画布显示"
      :title="hiddenCategories.length ? `已隐藏：${hiddenCategories.join('、')}；展开可恢复` : '所有分类均显示'"
    >画布显示<span v-if="hiddenCategories.length" class="hidden-indicator" aria-hidden="true">隐</span></summary>
    <!-- 右对齐浮层本体：绝对定位不占工具栏流式空间；宽度 250px，小视口由
         max-width、长内容由 max-height + 内部滚动兜底，任何条目都可滚动到达。 -->
    <div class="venue-display-options">
      <!-- 七类显隐两种视图共用：fieldset/legend 提供语义分组。不用 fieldset
           [disabled] 整体禁用，而是每个 ElCheckbox 显式 :disabled：只禁这一组，
           且分组内将来加入观察类控件时不被连带禁用。 -->
      <fieldset>
        <legend>分类显隐 · 两种视图共用</legend>
        <ElCheckbox
          v-for="item in VENUE_LAYERS"
          :key="item.key"
          :model-value="layers[item.key]"
          :disabled="disabled"
          :aria-label="`显示${item.label}`"
          @update:model-value="(value: unknown) => toggleLayer(item.key, value)"
        >{{ item.label }}</ElCheckbox>
      </fieldset>
      <!-- 禁用原因随状态出现，说明被禁交互的解除条件，而不是静默变灰。 -->
      <small v-if="disabled">请先确认或取消候选/放置，再调整分类。</small>
      <!-- 2D 专属观察设置：3D 视图不渲染，避免“改了却看不到效果”的假开关。
           两个 ElSelect 用 :teleported="false" 把选项留在浮层内，配合外部指针/
           焦点关闭逻辑不误关；这些观察设置不受 disabled 影响，随时可调。 -->
      <template v-if="view === '2d'">
        <!-- 非传送下拉不能被原生label包裹，否则点选option会再次激活input并重开下拉。
             控件已有独立aria-label，行标题用span保持可读关联。 -->
        <div class="display-row"><span>名称</span><ElSelect class="mode-select" aria-label="2D名称显示" :model-value="display.names" :teleported="false" @update:model-value="updateNames"><ElOption value="auto" label="自动避让" /><ElOption value="hidden" label="隐藏" /></ElSelect></div>
        <div class="display-row"><span>席号</span><ElSelect class="mode-select" aria-label="2D席号显示" :model-value="display.seats" :teleported="false" @update:model-value="updateSeats"><ElOption value="auto" label="自动避让" /><ElOption value="hidden" label="隐藏" /><ElOption value="full" label="全席号压力对照" /></ElSelect></div>
        <ElCheckbox class="grid-choice" :model-value="display.grid" aria-label="显示画布网格" @update:model-value="updateGrid">显示网格</ElCheckbox>
        <ElCheckbox class="grid-choice" :model-value="display.scale" aria-label="显示标尺与刻度" @update:model-value="updateScale">显示标尺与刻度</ElCheckbox>
      </template>
      <small>隐藏不删除物品、席位或检查事实；完整名称仍可从列表和属性查看。刷新清空显示偏好。</small>
    </div>
  </details>
</template>

<style scoped lang="less">
/* 浮层挂点：相对定位让展开面板以 summary 为锚；flex-shrink:0 防止工具栏挤压按钮文字。 */
.venue-display-menu {
  position: relative;
  font-size: 12px;
  flex-shrink: 0;
}
summary {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  height: var(--ui-control-h-sm, 28px);
  min-height: var(--ui-control-h-sm, 28px);
  padding: 0 9px;
  border: 1px solid #dbe3ef;
  border-radius: 8px;
  background: white;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  list-style: none;
}
summary::-webkit-details-marker { display: none; }
/* “隐”角标：绝对定位挂在 summary 右上角，不撑开按钮宽度。 */
.hidden-indicator {
  position: absolute;
  right: -4px;
  top: -5px;
  border: 1px solid #dca746;
  border-radius: 4px;
  background: #fff6e8;
  color: #825208;
  font-size: 10px;
  line-height: 13px;
  padding: 0 2px;
}
[open] > summary {
  color: var(--blue);
  background: #edf4ff;
}
/* 右对齐浮层：不占文档流；max-width/max-height 分别兜底小视口与长内容，内部滚动。 */
.venue-display-options {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  z-index: 30;
  width: 248px;
  max-width: calc(100vw - 24px);
  max-height: calc(100dvh - 150px);
  overflow: auto;
  padding: 10px 12px;
  background: white;
  border: 1px solid #dbe3ef;
  border-radius: 10px;
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.1);
  display: grid;
  gap: 7px;
}
fieldset {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 5px 8px;
  border: 0;
  padding: 0;
  min-width: 0;
}
legend {
  font-weight: 600;
  padding: 0 0 5px;
  color: #24354d;
}
/* 名称/席号行：文字与选择器两端对齐，选择器定宽避免切换模式时行宽跳动。 */
label,.display-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0;
  min-height: 28px;
}
/* 分类复选框（ElCheckbox 根节点即 label 元素）与网格/标尺行左对齐，不与文案对侧。 */
fieldset label,
.grid-choice {
  justify-content: flex-start;
}
.mode-select {
  width: 155px;
}
small {
  color: #56647a;
  line-height: 1.5;
}
</style>
