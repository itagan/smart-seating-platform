<script setup lang="ts">
import { ElConfigProvider, ElDialog } from 'element-plus';
import { nextTick, watch } from 'vue';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/es/components/dialog/style/css';

const props = defineProps<{ open: boolean; title: string; returnFocusSelector?:string; wide?:boolean }>();
const emit = defineEmits<{ cancel: [] }>();
let trigger: HTMLElement | null = null;
// Capture before the parent disables the preview trigger for the pending command.
watch(() => props.open, open => {
  if (open) trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
}, { flush: 'sync' });
function requestCancel() {
  if (props.open) emit('cancel');
}
function containTab(event: KeyboardEvent) {
  if (!props.open || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const dialog = (event.target as Element)?.closest<HTMLElement>('.el-dialog');
  if (!dialog) return;
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button,input,select,textarea,summary,a[href],[tabindex]'))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  const first = controls[0], last = controls.at(-1), active = document.activeElement;
  if (!first || (event.shiftKey && (active === first || active === dialog)) || (!event.shiftKey && active === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus({ preventScroll: true });
  }
}
async function restoreFocus() {
  await nextTick();
  if (props.open || !trigger?.isConnected) return;
  // Confirming a room/template may hide its original form; use the current view.
  const target = (props.returnFocusSelector ? document.querySelector<HTMLElement>(props.returnFocusSelector) : null) || (trigger.getClientRects().length && !(trigger as HTMLButtonElement).disabled
    ? trigger
    : trigger.closest('.room-editor')?.querySelector<HTMLElement>('.view-switch button[aria-pressed="true"]'));
  target?.focus({ preventScroll: true });
}
</script>

<template>
  <ElConfigProvider :locale="zhCn">
    <ElDialog
      :model-value="open"
      :title="title"
      class="venue-review-dialog"
      :width="wide ? 'min(720px, calc(100vw - 32px))' : 'min(560px, calc(100vw - 32px))'"
      append-to-body
      align-center
      :lock-scroll="false"
      :close-on-click-modal="false"
      @close="requestCancel"
      @closed="restoreFocus"
      @keydown.tab="containTab"
      @update:model-value="value => { if (!value && open) emit('cancel'); }"
    >
      <slot />
      <template #footer><slot name="footer" /></template>
    </ElDialog>
  </ElConfigProvider>
</template>

<style>
.el-dialog.venue-review-dialog {
  --el-color-primary: #1769ed;
  --el-dialog-padding-primary: 20px;
  --el-text-color-primary: #17233d;
  --el-text-color-regular: #56647a;
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 48px);
  margin: auto;
  border-radius: 8px;
}
.venue-review-dialog .el-dialog__header,
.venue-review-dialog .el-dialog__footer { flex-shrink: 0; }
.venue-review-dialog .el-dialog__body { min-height: 0; overflow: auto; }
.venue-review-dialog .el-dialog__title { font-size: 17px; font-weight: 600; }
.venue-review-dialog .el-dialog__headerbtn { border: 0; background: transparent; }
.venue-review-dialog .room-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.venue-review-dialog :focus-visible { outline: 2px solid #1769ed; outline-offset: 2px; }
</style>
