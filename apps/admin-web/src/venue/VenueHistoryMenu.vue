<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { IconHistory } from "@tabler/icons-vue";
import { ElButton } from "../ep";
import type { HistoryCheckpoint, HistoryDirection } from "./venue-history";

/**
 * 正式会场“撤销历史”检查点面板（V6H-T01）：工具栏上的 details/summary 浮层，
 * 按“可重做 → 当前 · 修订 N → 可撤销”展示服务端检查点，供整体回退 / 重做。
 *
 * 契约边界：纯受控展示与意图转发件——
 * - 检查点、分页标记与打开状态全部由父级持有；展开与否只通过 update:visible
 *   请求父级翻转，本组件不私自改动业务状态；
 * - 不调用 API、不生成身份、不保存几何、不自动连发多条命令；select 只把
 *   方向与父级传入的同一检查点对象引用原样交回；
 * - 修订始终单调递增：文案只说“撤销 / 重做 N 步”，不显示“回到修订 X”，
 *   不为检查点伪造目标修订号；
 * - loading 或 blockedReason 非空时不能发起 select（原生 disabled + 处理器
 *   双重守卫）；blockedReason 由父级文案承载只读原因，浮层仍可查看。
 */
const props = defineProps<{
  /**
   * 浮层是否展开：受控属性，映射到 details 的 open；父级在上下文 / 候选变化时
   * 置 false 关闭，本组件保证 DOM 与该属性同步。
   */
  visible: boolean;
  /**
   * 当前已确认修订号：仅作“当前”分组展示，不参与任何回退目标计算。
   */
  revision: number;
  /**
   * 可撤销检查点（服务端顺序）；行 key 使用稳定 commandId，与渲染顺序无关。
   */
  undo: readonly HistoryCheckpoint[];
  /**
   * 可重做检查点（服务端顺序）；行 key 同样使用稳定 commandId。
   */
  redo: readonly HistoryCheckpoint[];
  /**
   * 历史读取进行中：禁用所有 select / more，空列表时显示“正在读取历史…”。
   */
  loading: boolean;
  /**
   * 最近一次读取失败信息：非空时 role=alert 展示原文并提供“重新读取历史”。
   */
  error: string;
  /**
   * 只读 / 阻断原因文案（父级生成）：非空时原样展示并禁用 select，仍可查看。
   */
  blockedReason: string;
  /**
   * 撤销方向是否还有更早的分页：显示“更早的撤销步骤”并 emit more('UNDO')。
   */
  moreUndo: boolean;
  /**
   * 重做方向是否还有更多的分页：显示“更多重做步骤”并 emit more('REDO')。
   */
  moreRedo: boolean;
}>();

/**
 * 仅向父层传递交互意图；打开 / 关闭、读取、翻页与回退执行全部由父级落状态。
 */
const emit = defineEmits<{
  /**
   * 请求翻转浮层展开状态（summary 点击、Esc、焦点移出组件时发出）。
   */
  "update:visible": [value: boolean];
  /**
   * 请求重新读取历史（error 行的“重新读取历史”按钮）。
   */
  refresh: [];
  /**
   * 请求加载某一方向的下一页检查点；boundary 由父级持有的分页状态决定。
   */
  more: [direction: HistoryDirection];
  /**
   * 请求回退 / 重做到指定检查点；checkpoint 是 props 中的原对象引用。
   */
  select: [direction: HistoryDirection, checkpoint: HistoryCheckpoint];
}>();

/**
 * 浮层根节点（<details>）：open 由 props.visible 受控；toggle 事件用于兜底对齐。
 */
const root = ref<HTMLDetailsElement>();

/**
 * summary 元素：Esc 关闭后焦点回到这里，保证键盘用户落点明确。
 */
const summaryEl = ref<HTMLElement>();

/**
 * 浮层面板节点：仅展开时渲染（v-if），关闭即从 DOM 移除，天然同步 visible=false。
 */
const panelEl = ref<HTMLDivElement>();

/**
 * 行可交互判定（纯函数，非响应式 computed）：loading（读取中）或
 * blockedReason 非空（只读/阻断）时禁发 select。模板绑定与点击处理器每次
 * 调用都取当前 props 值，两处口径天然一致；布尔派生足够简单，不需要
 * 额外的响应式缓存。
 */
const rowLocked = () => props.loading || props.blockedReason !== "";

/**
 * 请求翻转展开状态。summary 的原生点击默认行为被 .prevent 阻止，展开只由
 * 父级回写 visible 后经 :open 生效——浮层是受控的，浏览器不私自翻页。
 */
function requestToggle() {
  emit("update:visible", !props.visible);
}

/**
 * Esc 关闭：先把焦点还给 summary（键盘用户关闭后落点明确），再请求父级关闭。
 * stop/prevent 防止按键继续冒泡触发画布层级的其他快捷行为（如退出编辑）。
 */
function requestClose() {
  if (!props.visible) return;
  summaryEl.value?.focus();
  emit("update:visible", false);
}

/**
 * 原生 toggle 兜底：正常路径下 summary 点击已被阻止，不会发生原生翻转；若
 * 浏览器经其他边缘路径改变了 open（例如程序化触发），此处把 DOM 拉回
 * props.visible，保证“外部 visible=false 时 DOM 同步关闭”始终成立。
 */
function onNativeToggle() {
  if (root.value && root.value.open !== props.visible) root.value.open = props.visible;
}

/**
 * 焦点移出组件时请求关闭。relatedTarget 为 null 表示去向不明（点击非聚焦元素
 * 时浏览器不给新目标），不能推断为“明确离开组件”，不关闭；只有新焦点确实
 * 落在浮层之外才关闭——与 VenueDisplayMenu 的既定语义保持一致。
 */
function onFocusOut(event: FocusEvent) {
  if (!props.visible) return;
  const next = event.relatedTarget as Node | null;
  if (next && root.value && !root.value.contains(next)) emit("update:visible", false);
}

/**
 * 选中检查点：把方向与父级传入的同一对象引用原样交回。ElButton 已按
 * rowLocked 原生禁用并拦截点击，这里仍做第二道守卫，确保任何路径都不会在
 * 读取中 / 被阻断时发出 select。是否关闭浮层由父级在上下文变化时决定。
 */
function choose(direction: HistoryDirection, checkpoint: HistoryCheckpoint) {
  if (rowLocked()) return;
  emit("select", direction, checkpoint);
}

/**
 * 请求加载某一方向更早 / 更多的检查点：loading 期间禁用（按钮 disabled +
 * 处理器守卫），防止翻页请求与在途读取交错。
 */
function requestMore(direction: HistoryDirection) {
  if (props.loading) return;
  emit("more", direction);
}

/**
 * 根据真实 DOM 修正浮层水平位置，保证 320px 宽的面板不超出视口：
 * 先按默认 left:0 测量面板矩形，右缘越界则左移，左移后又越过左缘则夹回，
 * 结果写入 transform。只读 getBoundingClientRect 的真实几何，不读 Vue
 * 隐藏状态；面板未展开（不在 DOM）时直接返回。
 */
function fixHorizontalPosition() {
  const panel = panelEl.value;
  if (!panel || !props.visible) return;
  /*
   * 先清除上次偏移再测量：getBoundingClientRect 返回含 transform 的渲染
   * 几何，若带着旧偏移读数，反复 resize 会把旧偏移算进基准值，导致偏移
   * 被清零或来回跳动。先归零拿到未偏移的真实基准矩形，再一次性写入新偏移。
   */
  panel.style.transform = "";
  const rect = panel.getBoundingClientRect();
  const margin = 8;
  let shift = 0;
  if (rect.right > window.innerWidth - margin) shift = window.innerWidth - margin - rect.right;
  if (rect.left + shift < margin) shift = margin - rect.left;
  panel.style.transform = shift ? `translateX(${Math.round(shift)}px)` : "";
}

/**
 * 展开时面板 v-if 刚挂载，需等一帧拿到真实几何再修正；关闭时面板随之卸载，
 * 无需清理。窗口尺寸变化时若仍展开则重新测量，resize 监听与组件生命周期
 * 成对注册 / 移除，不留悬挂监听。
 */
watch(
  () => props.visible,
  (open) => {
    if (open) void nextTick(fixHorizontalPosition);
  }
);
const onWindowResize = () => fixHorizontalPosition();
const onWindowPointerDown = (event: PointerEvent) => {
  if (!props.visible) return;
  const target = event.target as Node | null;
  if (target && root.value && !root.value.contains(target)) {
    emit("update:visible", false);
  }
};
onMounted(() => {
  window.addEventListener("resize", onWindowResize);
  window.addEventListener("pointerdown", onWindowPointerDown);
});
onBeforeUnmount(() => {
  window.removeEventListener("resize", onWindowResize);
  window.removeEventListener("pointerdown", onWindowPointerDown);
});
</script>

<template>
  <!--
    原生 details/summary 浮层：open 受控于 visible；Esc 在捕获阶段关闭并回焦
    summary，避免面板内按钮先吞掉按键；面板 absolute 定位不占工具栏流式空间，
    不挤压画布。
  -->
  <details
    ref="root"
    class="history-menu"
    :open="visible"
    @toggle="onNativeToggle"
    @keydown.esc.capture.stop.prevent="requestClose"
    @focusout="onFocusOut"
  >
    <!-- 约 30×30 的图标触发钮：aria-label/title 固定“撤销历史”，aria-expanded
         与受控 visible 同步（details 的 open 变化不自动反映到辅助技术）；保持
         原生 Tab 聚焦与 Enter/Space 激活；点击默认行为被阻止，改走受控翻转。 -->
    <summary ref="summaryEl" aria-label="撤销历史" title="撤销历史" :aria-expanded="visible" @click.prevent="requestToggle">
      <IconHistory :size="17" />
    </summary>
    <!--
      浮层本体：宽 320px、白底细边 6px 圆角、z-index 30、最高 360px 内部滚动；
      “可重做 → 当前 · 修订 N → 可撤销”三段分组，当前修订是只读标记行。
    -->
    <div v-if="visible" ref="panelEl" class="history-panel" role="group" aria-label="撤销历史检查点">
      <template v-if="redo.length">
        <p class="history-group-label">可重做</p>
        <ElButton
          v-for="checkpoint in redo" :key="checkpoint.commandId" class="history-row" native-type="button"
          :disabled="rowLocked()" :aria-label="`重做 ${checkpoint.steps} 步：${checkpoint.label}`"
          @click="choose('REDO', checkpoint)">
          <span>{{ checkpoint.label }}</span><small>重做 {{ checkpoint.steps }} 步</small>
        </ElButton>
        <ElButton v-if="moreRedo" class="history-row history-more" native-type="button" :disabled="loading" @click="requestMore('REDO')">更多重做步骤</ElButton>
      </template>

      <p class="history-group-label history-current">当前 · 修订 {{ revision }}</p>

      <template v-if="undo.length">
        <p class="history-group-label">可撤销</p>
        <ElButton
          v-for="checkpoint in undo" :key="checkpoint.commandId" class="history-row" native-type="button"
          :disabled="rowLocked()" :aria-label="`撤销 ${checkpoint.steps} 步：${checkpoint.label}`"
          @click="choose('UNDO', checkpoint)">
          <span>{{ checkpoint.label }}</span><small>撤销 {{ checkpoint.steps }} 步</small>
        </ElButton>
        <ElButton v-if="moreUndo" class="history-row history-more" native-type="button" :disabled="loading" @click="requestMore('UNDO')">更早的撤销步骤</ElButton>
      </template>

      <!--
        空态与错误：首次读取中显示“正在读取历史…”；非读取中、无错误且双向皆空
        才显示空态说明——读取失败且无条目时只呈现错误与重试，不把失败说成
        “还没有场景操作”；error 与已有条目并存时也要可见（role=alert），
        并提供重新读取入口。
      -->
      <p v-if="loading && !undo.length && !redo.length" class="history-note">正在读取历史…</p>
      <p v-else-if="!loading && !error && !undo.length && !redo.length" class="history-note">还没有场景操作，确认修改后会出现检查点。</p>
      <template v-if="error">
        <p class="history-note history-error" role="alert">{{ error }}</p>
        <ElButton class="history-row history-more" native-type="button" :disabled="loading" @click="emit('refresh')">重新读取历史</ElButton>
      </template>

      <!-- 阻断原因由父级文案原样承载：原样可见，select 被禁但浮层仍可查看。 -->
      <p v-if="blockedReason" class="history-note">{{ blockedReason }}</p>

      <!-- 语义提示：按检查点整体回退，草稿修订继续递增，不出现“回到修订 X”。 -->
      <p class="history-note">按检查点整体回退；草稿修订继续递增。</p>
    </div>
  </details>
</template>

<style scoped lang="less">
/* 挂点：相对定位让浮层以 summary 为锚；flex-shrink:0 防止工具栏挤压触发钮。 */
.history-menu {
  position: relative;
  flex-shrink: 0;
  font-size: 12px;
}

/* 约 30×30 的图标触发钮：去掉默认三角标记，图标居中；悬停/展开沿用工具栏
   图标钮的浅蓝高亮语汇。 */
.history-menu > summary {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 6px;
  cursor: pointer;
  color: #526275;
  list-style: none;
  user-select: none;
}
.history-menu > summary::-webkit-details-marker {
  display: none;
}
.history-menu > summary:hover {
  color: var(--blue);
  background: #eef5ff;
}
.history-menu[open] > summary {
  color: var(--blue);
  background: #edf4ff;
}

/* 浮层本体：absolute 在 summary 下方，不占文档流、不挤压画布；宽 320px，
   小视口由 max-width 兜底（JS 在挂载/resize/打开时按真实 DOM 再修正水平位置），
   长内容由 max-height + 内部滚动兜底，任何条目都可滚动到达。 */
.history-panel {
  position: absolute;
  left: 0;
  top: calc(100% + 6px);
  z-index: 30;
  box-sizing: border-box;
  width: 320px;
  max-width: calc(100vw - 16px);
  max-height: 360px;
  overflow: auto;
  padding: 8px;
  background: white;
  border: 1px solid #dbe3ef;
  border-radius: 6px;
  box-shadow: 0 6px 18px #17233d12;
  display: grid;
  gap: 5px;
  align-content: start;
}

/* 分组标题：小号灰字（#52617b，白底上对比达标）；当前修订是只读标记行，
   加一点中线感区分。 */
.history-group-label {
  margin: 2px 0 1px;
  font-size: 11px;
  color: #52617b;
  font-weight: 600;
}
.history-current {
  margin-top: 4px;
  padding: 3px 5px;
  border-top: 1px solid #e7edf5;
  color: #52617b;
}

/*
 * 检查点行（全宽 ElButton）。选择器刻意带上 .history-panel 前缀提高优先级：
 * 外层工具栏存在形如 :deep(.el-button){height:32px;padding:0 10px} 的紧凑
 * 30px 按钮样式与 history-actions 的 :deep(.el-button){max-width:144px}，
 * 都会穿透到本组件；这里显式重置高度/内边距/最大宽度并允许换行，保证
 * 双行内容在 320px 面板内不被截断、不被压窄。
 */
.history-panel .history-row {
  display: block;
  width: 100%;
  min-width: 0;
  max-width: none;
  height: auto;
  min-height: 0;
  padding: 5px 8px;
  margin-left: 0;
  justify-self: stretch;
  text-align: left;
  font-size: 12px;
  white-space: normal;
}
/* Element Plus 把按钮插槽包进一个直接子 span：行内两级文字以它为网格。 */
.history-panel .history-row > :deep(span) {
  display: grid;
  gap: 1px;
  width: 100%;
  min-width: 0;
  justify-items: start;
}
/* 主行操作名称：可折行，不被截断；次行“撤销/重做 N 步”为弱化小字。 */
.history-panel .history-row span {
  font-size: 12px;
  color: #17233d;
  overflow-wrap: anywhere;
}
.history-panel .history-row small {
  font-size: 11px;
  color: #52617b;
}
/* 键盘可达性：Tab 聚焦给 2px 可见焦点环；Enter/空格沿用按钮原生行为。 */
.history-panel .history-row:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}

/* 空态 / 错误 / 阻断 / 语义提示：小号弱化文字（#52617b 保证白底对比）；
   错误用正式端既有红色强调。 */
.history-note {
  margin: 2px 0;
  font-size: 11px;
  color: #52617b;
  line-height: 1.5;
}
.history-error {
  color: #c83242;
}
</style>
