<script setup lang="ts">
import { ElButton } from '../ep';
import { IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand,
  IconLayoutSidebarRightCollapse, IconLayoutSidebarRightExpand, IconMaximize, IconMinimize } from '@tabler/icons-vue';

/**
 * 纯受控布局入口，与原型采用相同图标和命名；不隐藏DOM、不持有业务状态。
 * 入口始终留在画布工具区，收起后仍可由键盘恢复。
 */
defineProps<{ resources: boolean; inspector: boolean; focused: boolean }>();
/**
 * 只向宿主传递布局意图，不触发业务命令或保存。
 */
const emit = defineEmits<{ resources: []; inspector: []; focus: [] }>();
</script>

<template>
  <div class="panel-tools" role="group" aria-label="编辑器布局工具">
    <ElButton native-type="button" :aria-label="resources ? '收起资源' : '展开资源'"
      :title="resources ? '收起资源' : '展开资源'" :aria-expanded="resources" aria-controls="production-resources"
      @click="emit('resources')"><component :is="resources ? IconLayoutSidebarLeftCollapse : IconLayoutSidebarLeftExpand" :size="17" /></ElButton>
    <ElButton native-type="button" :aria-label="inspector ? '收起属性' : '展开属性'"
      :title="inspector ? '收起属性' : '展开属性'" :aria-expanded="inspector" aria-controls="production-inspector"
      @click="emit('inspector')"><component :is="inspector ? IconLayoutSidebarRightCollapse : IconLayoutSidebarRightExpand" :size="17" /></ElButton>
    <slot />
    <ElButton native-type="button" :aria-label="focused ? '退出专注' : '专注画布'"
      :title="focused ? '退出专注' : '专注画布'" :aria-pressed="focused" @click="emit('focus')">
      <component :is="focused ? IconMinimize : IconMaximize" :size="17" /></ElButton>
  </div>
</template>

<style scoped lang="less">
.panel-tools { display:flex; gap:4px;
  :deep(.el-button) { width:30px; height:30px; padding:0; margin:0; }
}
</style>
