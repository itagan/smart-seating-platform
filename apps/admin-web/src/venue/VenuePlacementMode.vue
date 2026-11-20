<script setup lang="ts">
import { ElButton, ElCheckbox } from "../ep";

/**
 * 正式会场“连续放置同类对象”状态控件（V6I-T01）：左栏复选框 + 放置中的
 * 简短说明与“结束放置”动作，形态沿用原型 RoomObjectsPanel 的连续选项。
 *
 * 契约边界：纯受控——开启状态、忙碌与放置流程全部由父级持有；本组件不存
 * 副本、不调 API。画布单击与数值预览确认由宿主分别接入同一命令出口；
 * 候选/未知命令期间父级置 disabled，此时不能取消未知命令（按钮禁用 +
 * 处理器守卫，不发 finish）。
 */
const props = defineProps<{
  /**
   * 连续放置是否开启：父级持有的唯一事实，复选框只回显。
   */
  enabled: boolean;
  /**
   * 候选/未知命令等忙碌状态：禁用复选框与按钮，并守卫两个处理器。
   */
  disabled: boolean;
  /**
   * 实际正在放置（含候选/未知命令阶段）：与 enabled 同时为真才显示说明与结束按钮。
   */
  active: boolean;
  /**
   * 当前候选、观察或恢复阶段的可用操作，由会话提供。
   */
  guidance?: string;
}>();

/**
 * 只转发意图：change 携带父级应写入的新开关值，finish 请求结束放置流程。
 */
const emit = defineEmits<{
  /**
   * 请求切换连续放置开关；载荷是布尔新值。
   */
  change: [value: boolean];
  /**
   * 请求结束当前连续放置流程。
   */
  finish: [];
}>();

/**
 * 复选框受控切换。ElCheckbox 已按 disabled 原生禁用，这里仍做两道守卫：
 * 载荷收敛为布尔（update:model-value 理论上可携带其他类型，非布尔一律
 * 丢弃），且 disabled 期间不转发——避免编程式触发绕过禁用态改写开关。
 */
function requestChange(value: string | number | boolean) {
  if (typeof value !== "boolean" || props.disabled) return;
  emit("change", value);
}

/**
 * 结束放置的唯一出口：同样在处理器内二次守卫 disabled，确保未知命令
 * 在途期间不会收到 finish。
 */
function requestFinish() {
  if (props.disabled) return;
  emit("finish");
}
</script>

<template>
  <!-- 纵向紧凑排列：在 208px 左栏内自然折行，不设固定高度/定位，不占画布空间。 -->
  <div class="placement-mode">
    <ElCheckbox
      class="placement-toggle"
      aria-label="连续放置同类对象"
      :model-value="enabled"
      :disabled="disabled"
      @update:model-value="requestChange"
    >连续放置同类对象</ElCheckbox>
    <template v-if="active && enabled">
      <p class="placement-note">{{ guidance ?? '2D 画布单击创建；数值需预览确认。Esc 或结束放置退出。' }}</p>
      <ElButton class="placement-finish" native-type="button" :disabled="disabled" @click="requestFinish">结束放置</ElButton>
    </template>
  </div>
</template>

<style scoped lang="less">
/* 控件组：紧凑间距，12px 正文基准；宽度跟随左栏，不定义高度与滚动。 */
.placement-mode {
  display: grid;
  gap: 6px;
  font-size: 12px;
}

/* 复选框行：横向排布（沿用原型 repeat-option 形态），长文案随栏宽折行。 */
.placement-toggle {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  margin-right: 0;
  height: auto;
  min-height: 24px;
  white-space: normal;
}
.placement-toggle :deep(.el-checkbox__label) {
  padding-left: 0;
  font-size: 12px;
  line-height: 1.4;
}

/* 放置中说明：蓝灰弱化文字，说明连续语义与两个退出方式；自然折行。 */
.placement-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: #52617b;
  overflow-wrap: anywhere;
}

/* 结束放置：全宽次级按钮，与左栏既有动作按钮宽度一致。 */
.placement-finish {
  width: 100%;
}
</style>
