<script setup lang="ts">
import { ref } from 'vue';
import { ElButton } from '../ep';

defineProps<{
  name: string;
  multiple?: boolean;
  /**
   * 未预览输入允许观察，禁用会启动另一项编辑的入口。
   */
  pendingInput?: boolean;
  editable: boolean;
  locked: boolean;
  allLocked?: boolean;
  hidden: boolean;
  deleteIssue: string;
}>();

const emit = defineEmits<{
  locate: [];
  rotate: [degrees: number];
  copy: [];
  center: [];
  mirror: [];
  selectSame: [];
  batch: [mode: "move" | "align" | "delete" | "numbering" | "lock" | "unlock"];
  array: [];
  remove: [];
  inspect: [];
}>();

/**
 * 更多菜单只持有 DOM 展开状态。关闭后把焦点归还摘要，
 * 避免 Esc 冒泡到工作台后清空当前选择。
 */
const menu = ref<HTMLDetailsElement>();

function closeMenu(returnFocus = true) {
  if (!menu.value?.open) return;
  menu.value.open = false;
  if (returnFocus) menu.value.querySelector('summary')?.focus();
}

function onMenuEscape(event: KeyboardEvent) {
  if (!menu.value?.open) return;
  event.stopPropagation();
  event.preventDefault();
  closeMenu();
}

function onMenuFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && menu.value?.contains(event.relatedTarget)) return;
  closeMenu(false);
}
</script>

<template>
  <div class="selection-shortcuts" role="group" aria-label="选中快捷操作">
    <strong :title="name">{{ name }}</strong>
    <span v-if="pendingInput" class="pending-input">属性未保存</span>
    <ElButton size="small" :aria-label="hidden ? '显示并定位所选' : '快捷定位所选'" :disabled="pendingInput && hidden" @click="emit('locate')">
      {{ hidden ? '显示并定位' : '定位所选' }}
    </ElButton>
    <template v-if="multiple && editable">
      <ElButton size="small" :disabled="locked || hidden" @click="emit('batch', 'move')">整体移动</ElButton>
      <ElButton size="small" :disabled="locked || hidden" @click="emit('rotate', -15)">旋转 −15°</ElButton>
      <ElButton size="small" :disabled="locked || hidden" @click="emit('rotate', 15)">旋转 +15°</ElButton>
      <ElButton size="small" @click="emit('inspect')">批量属性</ElButton>
      <details ref="menu" @keydown.esc="onMenuEscape" @focusout="onMenuFocusOut">
        <summary>更多</summary>
        <div class="selection-menu">
          <ElButton size="small" :disabled="locked || hidden" @click="closeMenu(false); emit('batch', 'align')">排列</ElButton>
          <ElButton size="small" :disabled="locked || hidden" @click="closeMenu(false); emit('mirror')">沿中轴镜像复制</ElButton>
          <ElButton size="small" :disabled="locked || hidden" @click="closeMenu(false); emit('batch', 'numbering')">连续编号</ElButton>
          <ElButton v-if="!allLocked" size="small" :disabled="hidden" @click="closeMenu(false); emit('batch', 'lock')">锁定所选</ElButton>
          <ElButton v-if="locked" size="small" :disabled="hidden" @click="closeMenu(false); emit('batch', 'unlock')">解锁所选</ElButton>
          <ElButton size="small" :disabled="hidden || !!deleteIssue" :title="deleteIssue" @click="closeMenu(false); emit('batch', 'delete')">批量删除预览</ElButton>
        </div>
      </details>
    </template>
    <template v-if="editable && !multiple">
      <ElButton size="small" :disabled="pendingInput || locked || hidden" @click="emit('rotate', -15)">旋转 −15°</ElButton>
      <ElButton size="small" :disabled="pendingInput || locked || hidden" @click="emit('rotate', 15)">旋转 +15°</ElButton>
      <ElButton size="small" :disabled="pendingInput || hidden || locked" aria-label="在画布放置副本" title="在画布放置副本" @click="emit('copy')">复制</ElButton>
      <ElButton size="small" :disabled="pendingInput || locked || hidden" @click="emit('array')">阵列</ElButton>
    </template>
    <details v-if="!multiple" ref="menu" @keydown.esc="onMenuEscape"
             @focusout="onMenuFocusOut">
      <summary>更多</summary>
      <div class="selection-menu">
        <ElButton size="small" @click="closeMenu(false); emit('inspect')">查看物品详情</ElButton>
        <ElButton v-if="editable" size="small" :disabled="pendingInput || hidden || locked"
                  @click="closeMenu(false); emit('center')">水平居中到会场中线</ElButton>
        <ElButton v-if="editable" size="small" :disabled="pendingInput || hidden || locked"
                  @click="closeMenu(false); emit('mirror')">沿中轴镜像复制</ElButton>
        <ElButton size="small" :disabled="pendingInput" @click="closeMenu(false); emit('selectSame')">选中全部同类物品</ElButton>
        <ElButton v-if="editable && !locked" size="small" :disabled="pendingInput || hidden"
                  @click="closeMenu(false); emit('batch', 'lock')">锁定物品</ElButton>
        <ElButton v-else-if="editable && locked" size="small" :disabled="pendingInput || hidden"
                  @click="closeMenu(false); emit('batch', 'unlock')">解锁物品</ElButton>
        <ElButton v-if="editable" size="small" :disabled="pendingInput || hidden || !!deleteIssue"
                  :title="pendingInput ? '请先应用保存或还原输入' : deleteIssue" @click="closeMenu(false); emit('remove')">删除物品</ElButton>
        <small v-if="editable">{{ pendingInput ? '请先应用保存或还原输入。' : deleteIssue || '确认前不会删除物品。' }}</small>
      </div>
    </details>
    <span v-if="!editable" class="selection-access">只读</span>
    <span v-else-if="locked" class="selection-access">布局锁定</span>
  </div>
</template>

<style scoped>
.selection-shortcuts { display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:2px; min-width:0; font-size:12px; }
.selection-shortcuts strong { min-width:0; max-width:132px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
/*
 * 快捷动作沿用原型的轻量按钮。展开菜单继续使用自身样式，
 * 悬停和键盘焦点通过底色与轮廓反馈，禁用状态沿用组件颜色。
 */
.selection-shortcuts :deep(> .el-button) { height:30px; min-height:30px; padding-inline:6px; margin:0; border:0; border-radius:8px; background:transparent; white-space:nowrap; }
.selection-shortcuts :deep(> .el-button:not(:disabled):hover),
.selection-shortcuts summary:hover { background:#edf3ff; }
.selection-shortcuts :deep(> .el-button:focus-visible),
.selection-shortcuts summary:focus-visible { outline:2px solid #3c75d9; outline-offset:-2px; }
.selection-access { padding:3px 6px; border-radius:6px; background:#edf1f8; color:#415372; white-space:nowrap; }
.pending-input { padding:3px 6px; border-radius:6px; background:#fff1d8; color:#824e16; white-space:nowrap; }
.selection-shortcuts details { position:relative; }
.selection-shortcuts summary { padding:6px 7px; border-radius:8px; cursor:pointer; }
/* 快捷条沉底居中悬浮，菜单向上展开以免被画布底边裁切。 */
.selection-menu { position:absolute; bottom:calc(100% + 6px); top:auto; right:0; width:176px; display:grid; gap:5px; padding:7px; border:1px solid #dbe2ee; border-radius:12px; background:rgba(255,255,255,0.96); backdrop-filter:blur(10px); box-shadow:0 10px 28px rgba(15, 23, 42, 0.14); }
.selection-menu small { color:#52617b; overflow-wrap:anywhere; }
</style>
