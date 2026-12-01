<script setup lang="ts">
import { ElButton } from "../ep";
import type { VenueRoom } from "./venue-draft-api";

/**
 * 正式会场右栏“房间上下文摘要”（V6G-T02）：在无选择 / 无输入 / 无候选时，
 * 顶部以真实房间名取代泛称“房间属性”，并给出尺寸、来源与操作引导。
 *
 * 契约边界：纯受控展示件——
 * - 房间事实与权限全部由父级持有，本组件不保存任何业务状态副本；
 * - 不调用 API、不生成身份、不持久化；全场物品清单也不在此重复，
 *   统一由父级左侧“场景对象”承载，避免出现第二份事实；
 * - 调整和撤销只向父级发送操作意图，父级执行房间编辑与历史命令。
 */
const props = defineProps<{
  /**
   * 已确认的房间事实（来自草稿 document.room）：name / width / depth / height /
   * source.detail 均按服务端原样展示，本组件不做单位换算或文案改写。
   */
  room: VenueRoom;
  /**
   * 当前会话是否允许调整房间（例如活动可编辑且无锁定阻断）；
   * true 时显示“调整房间”按钮，false 时不制造不可用的动作。
   */
  canConfigure: boolean;
  /**
   * 会话是否处于只读（无编辑权限）：仅当 canConfigure=false 且 readonly=true
   * 时补充“可查看已确认草稿”的说明，其余组合不追加结论。
   */
  readonly: boolean;
  /**
   * 存在命令等待确认等忙碌状态时为 true：禁用“调整房间”按钮。
   */
  busy: boolean;
  /**
   * 仅活动编辑成员显示撤销。父级按当前确认修订及会话保护决定是否可用。
   */
  canUndo: boolean;
  /**
   * 静态演示会话没有服务端操作历史。
   */
  hideUndo?: boolean;
}>();

/**
 * 仅向父层传递“请求调整房间”的意图；载荷为空，组件不携带任何草稿修改。
 */
const emit = defineEmits<{
  /**
   * 请求打开房间调整流程；父级负责打开表单、生成候选与命令。
   */
  configure: [];
  undo: [];
}>();

/**
 * “调整房间”按钮的唯一出口。ElButton 在 busy 时已由 disabled 原生禁用并
 * 在内部拦截点击，这里仍做一次守卫：即使模板被误用导致禁用态仍触发处理器，
 * 也不会在忙碌期间向父级泄漏一次 configure 意图，避免与在途命令叠加。
 */
function requestConfigure() {
  if (props.busy) return;
  emit("configure");
}
</script>

<template>
  <!-- 纵向 flex + 统一 gap；无背景卡片、阴影、额外边框与固定高度，不自建滚动，
       白色侧栏外观与整体滚动由父级布局提供。 -->
  <section class="room-summary">
    <!-- 真实房间名作为右栏一级标题：长名称折行，不截断、不滚动。 -->
    <h2 class="room-name">{{ room.name }}</h2>
    <p class="room-size">{{ room.width }} × {{ room.depth }} × {{ room.height }} 米</p>
    <!-- 来源按 room.source.detail 原样纯文本展示：不依据 source.kind 自造
         “实测 / 非实测”结论，未核验来源不得被表述成实测。 -->
    <p class="room-source">{{ room.source.detail }}</p>
    <p class="room-hint">从左侧添加，或在画布 / 场景对象中选择物品查看属性。</p>
    <!-- canConfigure=false 且 readonly=true 才显示只读说明；其余组合不造动作。 -->
    <ElButton v-if="canConfigure" class="room-configure" native-type="button" :disabled="busy" @click="requestConfigure">调整房间</ElButton>
    <ElButton v-if="!readonly && !hideUndo" class="room-undo" native-type="button" :disabled="busy || !canUndo" @click="emit('undo')">撤销上次场景操作</ElButton>
    <p v-if="readonly" class="room-hint">可查看已确认草稿，无法提交修改。</p>
  </section>
</template>

<style scoped lang="less">
/* 组件只约束自身排版：纵向流式布局、统一 12px 间距；
   无背景卡片 / 阴影 / 额外边框 / 固定屏高 / 自行滚动。 */
.room-summary {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 真实房间名：16px 一级标题；flex gap 负责间距，重置标题默认外边距。 */
.room-name {
  margin: 0;
  font-size: 16px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

/* 尺寸行：宽 × 深 × 高（米），服务端数值原样输出，不做单位换算。 */
.room-size {
  margin: 0;
  font-size: 12px;
  color: #52617b;
}

/* 来源说明：原样纯文本，12px / 1.6 行高，长串说明可自然换行。 */
.room-source {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: #52617b;
  overflow-wrap: anywhere;
}

/* 操作引导与只读说明：与来源同级的弱化文字。 */
.room-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: #52617b;
}

/* 全宽次级按钮；键盘 Tab 聚焦给 2px 可见焦点环，Enter / 空格沿用按钮原生行为。 */
.room-configure,.room-undo {
  width: 100%;
  margin: 0;
}

.room-configure:focus-visible,.room-undo:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}
</style>
