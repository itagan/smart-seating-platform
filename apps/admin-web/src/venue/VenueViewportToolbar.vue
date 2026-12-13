<script setup lang="ts">
import { ElButton } from "../ep";
import { IconFocusCentered, IconHandStop, IconPointer, IconZoomIn, IconZoomOut } from "@tabler/icons-vue";

/**
 * 2D 视口工具栏（纯受控展示 + 意图转发）。
 * 契约边界：缩放百分数、平移开关、是否存在可定位对象全部由父组件持有并经 props 回显；
 * 本组件不保存状态副本、不监听键盘/指针、不持久化显示偏好，也不修改几何、选择、
 * 候选或任何业务修订。每次用户动作只 emit 一次意图；视口数学（缩放中心、钳制范围、
 * 手势互斥、关闭与焦点归还）全部由父组件负责，避免出现第二套视口事实。
 */

/** 缩放下界（百分数）：到达即禁用“缩小”。本组件只据此禁用，不自行钳制数值。 */
const ZOOM_MIN_PERCENT = 25;
/** 缩放上界（百分数）：到达即禁用“放大”，与父层钳制范围保持同一约定。 */
const ZOOM_MAX_PERCENT = 800;
/** 单击缩小的相对因子：父层按 ×0.8 计算目标缩放。 */
const ZOOM_OUT_FACTOR = 0.8;
/** 单击放大的相对因子：与缩小因子近似互逆（0.8×1.25≈1），往返缩放不漂移。 */
const ZOOM_IN_FACTOR = 1.25;

// 仅回显、不持有：以下 props 全部由父组件拥有，本组件不写本地副本。
defineProps<{
  /**
   * 宿主顶栏使用图标定位入口，读屏名称保持完整；独立画布继续显示文字。
   */
  compact?: boolean;
  /**
   * 宿主选择模式由画布判定；点击只请求退出平移或测量，不改写业务选择。
   */
  selecting?: boolean;
  /** 当前缩放百分数：相对“适应全场”（100=恰好框住全场）的比值；父层钳制后回显。 */
  zoom: number;
  /** 动态缩放上限（百分数）：随场地跨度由父层传入，默认 800。 */
  maxZoomPercent?: number;
  /** 全局禁用：禁用一切会改变观察状态的动作；只读回显（如百分比文本）不受影响。 */
  disabled: boolean;
  /** 是否存在可定位的所选对象：无选择时“定位所选”禁用并在 title 说明原因。 */
  canLocate: boolean;
  /** 平移模式当前是否开启：仅回显按下态；开/关切换经 pan 事件由父层落状态。 */
  pan: boolean;
}>();

const emit = defineEmits<{
  /** 请求按 factor 相对缩放（缩小 0.8 / 放大 1.25）：不携带目标值，缩放中心与
   *  最终钳制由父层决定，父层始终是唯一的事实源。 */
  zoom: [factor: number];
  /** 请求回到“适应全场”的观察范围（100%）。 */
  fit: [];
  /** 请求把视口定位到当前所选对象。 */
  locate: [];
  /** 请求切换平移模式：不带目标值，父层持有的 pan 是唯一状态源。 */
  pan: [];
  /**
   * 请求回到点选模式，实际取消互斥工具由画布统一负责。
   */
  select: [];
}>();
</script>

<template>
  <!-- 紧凑白底细边工具条：自身不做任何定位（摆放位置由父层决定），flex 可换行以适配
       窄容器；百分比槽位定宽，数值变化不引起条宽跳动。所有动作均为视图意图。 -->
  <div class="venue-viewport-toolbar tw:min-w-0" role="group" aria-label="2D视口工具">
    <ElButton v-if="compact" native-type="button" :aria-pressed="selecting" :disabled="disabled"
      aria-label="选择物品" title="选择物品" @click="emit('select')"><IconPointer :size="16" aria-hidden="true" />选择</ElButton>
    <!-- 平移开关：受控回显 aria-pressed；只上报切换意图，不自行改写 pan。
         退出平移恢复点选等手势互斥由父层处理。 -->
    <ElButton :class="{ 'is-pan-on': pan }" native-type="button"
              :aria-pressed="pan" :disabled="disabled"
              aria-label="平移画布" title="平移画布（再次单击退出平移）"
              @click="emit('pan')">
      <IconHandStop :size="16" aria-hidden="true" /><span class="pan-text">平移</span>
    </ElButton>
    <slot name="tools" />
    <!-- 到达下界 25% 即禁用缩小：不可达的意图不必发出，父层钳制仍是最后防线。 -->
    <ElButton class="icon-btn" native-type="button" aria-label="缩小画布"
              title="缩小画布（最低25%）"
              :disabled="disabled || zoom <= ZOOM_MIN_PERCENT"
              @click="emit('zoom', ZOOM_OUT_FACTOR)">
      <IconZoomOut :size="16" aria-hidden="true" />
    </ElButton>
    <!-- 只读百分比：相对适应全场的缩放比例；父层可传小数，这里四舍五入取整展示。
         定宽 + 等宽数字：25%..800% 之间变化时槽位宽度恒定，不带动工具条抖动。 -->
    <span class="zoom-value" title="相对适应全场的缩放比例">{{ Math.round(zoom) }}%</span>
    <!-- 到达动态上界即禁用放大，支撑百米以上体育馆按真实尺寸缩放。 -->
    <ElButton class="icon-btn" native-type="button" aria-label="放大画布"
              :title="`放大画布（最高${maxZoomPercent ?? ZOOM_MAX_PERCENT}%）`"
              :disabled="disabled || zoom >= (maxZoomPercent ?? ZOOM_MAX_PERCENT)"
              @click="emit('zoom', ZOOM_IN_FACTOR)">
      <IconZoomIn :size="16" aria-hidden="true" />
    </ElButton>
    <!-- 适应全场：只重置观察范围，不修改几何、选择或任何业务修订；同样遵从全局禁用。 -->
    <ElButton native-type="button" title="缩放回适应全场（100%）" :disabled="disabled"
              @click="emit('fit')">适应全场</ElButton>
    <!-- 定位所选：无可定位对象时禁用并在 title 说明原因，避免“按了没反应”。 -->
    <ElButton native-type="button" aria-label="定位所选" :disabled="disabled || !canLocate"
              :title="canLocate ? '把视口定位到当前所选对象' : '当前没有可定位的所选对象'"
              @click="emit('locate')">
      <IconFocusCentered :size="16" aria-hidden="true" /><span v-if="!compact">定位所选</span>
    </ElButton>
  </div>
</template>

<style scoped lang="less">
/* 白面板 + 细边框 + 12px 字号：与 VenueThreeToolbar 同一套紧凑工具视觉体系，不另起炉灶。
   允许换行：父层容器过窄时控件折行而不是溢出遮挡画布；高度由内容行数决定。 */
.venue-viewport-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
  padding: 4px 6px;
  box-sizing: border-box;
  background: #fff;
  border: 1px solid #dbe2ee;
  border-radius: 6px;
  font-size: 12px;
}
/* 紧凑 32px 按钮：统一高度与字号，禁止被压缩换行错位。 */
.venue-viewport-toolbar :deep(.el-button) {
  flex-shrink: 0;
  height: 32px;
  padding: 0 10px;
  font-size: 12px;
}
/* 相邻控件间距统一交给外层 gap，关闭 Element Plus 的默认兄弟外边距。 */
.venue-viewport-toolbar :deep(.el-button + .el-button) { margin-left: 0; }
/* 纯图标按钮（缩小/放大）收窄内边距，保持原型中缩放组的紧凑观感。 */
.venue-viewport-toolbar :deep(.icon-btn) { padding: 0 8px; }
/* 平移按下态：沿用原型模式组激活样式（浅蓝底/蓝字/蓝边）；hover/focus 不回退默认态，
   保证视觉与 aria-pressed 始终一致。 */
.venue-viewport-toolbar :deep(.el-button.is-pan-on),
.venue-viewport-toolbar :deep(.el-button.is-pan-on:hover),
.venue-viewport-toolbar :deep(.el-button.is-pan-on:focus) {
  color: var(--blue);
  background: #eef5ff;
  border-color: #9ebff0;
}
/*
 * 选择、平移、测量共享按下态视觉；aria-pressed仍由画布的互斥工具状态决定。
 */
.venue-viewport-toolbar :deep(.el-button[aria-pressed="true"]) { color:var(--blue); background:#eef5ff; border-color:#9ebff0; }
/* 百分比槽位：至少容纳最大值 800%，等宽数字 + 定宽居中，数值变化不引起条宽跳动。 */
.zoom-value {
  flex-shrink: 0;
  min-width: 44px;
  text-align: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: #415372;
}
</style>
