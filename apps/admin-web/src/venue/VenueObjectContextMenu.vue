<script setup lang="ts">
import { computed } from 'vue';
import { ElButton } from '../ep';

/**
 * 菜单的可用状态由当前确认选择及工作台权限决定。这里只发出动作意图，
 * 可写命令仍由右上快捷条共用的工作台入口执行。
 */
const props = defineProps<{ multiple: boolean; editable: boolean; locked: boolean; allLocked?: boolean; deleteIssue: string }>();
const emit = defineEmits<{
  copy: []; mirror: []; array: []; rotate: [degrees: number]; center: []; selectSame: []; remove: []; arrange: []; removeMany: [];
  numbering: []; lock: []; unlock: []; inspect: [];
}>();
const name = computed(() => props.multiple ? '多选对象操作菜单' : '对象操作菜单');
</script>

<template>
  <div class="context-actions" role="menu" :aria-label="name">
    <template v-if="editable && multiple">
      <ElButton role="menuitem" :disabled="locked" @click="emit('arrange')">排列与分布…</ElButton>
      <ElButton role="menuitem" :disabled="locked" @click="emit('numbering')">连续编号…</ElButton>
      <ElButton v-if="!allLocked" role="menuitem" @click="emit('lock')">锁定所选</ElButton>
      <ElButton v-if="locked" role="menuitem" @click="emit('unlock')">解锁所选</ElButton>
      <ElButton role="menuitem" :disabled="!!deleteIssue" :title="deleteIssue" @click="emit('removeMany')">批量删除预览</ElButton>
    </template>
    <template v-else-if="editable">
      <ElButton role="menuitem" :disabled="locked" @click="emit('copy')">复制</ElButton>
      <ElButton role="menuitem" :disabled="locked" @click="emit('mirror')">沿中轴镜像复制</ElButton>
      <ElButton role="menuitem" :disabled="locked" @click="emit('array')">阵列…</ElButton>
      <ElButton role="menuitem" :disabled="locked" @click="emit('rotate', 15)">旋转 +15°</ElButton>
      <ElButton role="menuitem" :disabled="locked" @click="emit('rotate', -15)">旋转 −15°</ElButton>
      <ElButton role="menuitem" :disabled="locked" @click="emit('center')">水平居中</ElButton>
      <ElButton role="menuitem" @click="emit('selectSame')">选中同类</ElButton>
      <ElButton v-if="!locked" role="menuitem" @click="emit('lock')">锁定物品</ElButton>
      <ElButton v-else role="menuitem" @click="emit('unlock')">解锁物品</ElButton>
      <ElButton role="menuitem" :disabled="!!deleteIssue" :title="deleteIssue" @click="emit('remove')">删除预览</ElButton>
    </template>
    <ElButton v-if="!editable && !multiple" role="menuitem" @click="emit('selectSame')">选中同类</ElButton>
    <ElButton role="menuitem" @click="emit('inspect')">{{ multiple ? '批量属性' : '查看属性' }}</ElButton>
  </div>
</template>

<style scoped>
.context-actions { display:grid; gap:2px; }
.context-actions :deep(.el-button) { justify-content:flex-start; min-height:30px; height:30px; margin:0; padding:0 8px; border:0; font-size:12px; }
</style>
