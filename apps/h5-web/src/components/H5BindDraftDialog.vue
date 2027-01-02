<script setup lang="ts">
import { computed, ref } from "vue";
import { VanActionSheet, VanButton, VanDialog, VanField } from "../lib/vant";
import type { DraftSummary } from "../types/seating";

/**
 * 从会场草稿创建排座方案弹窗（Vant 移动端组件）：
 * 读取当前活动已保存的房间与席位骨架，保留全部稳定 entityId 与 seatId。
 */
const props = defineProps<{
  open: boolean;
  drafts: readonly DraftSummary[];
  draftId: string;
  planName: string;
  busy: boolean;
  error?: string;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  "update:draftId": [value: string];
  "update:planName": [value: string];
  confirm: [];
}>();

const pickerOpen = ref(false);

const selectedDraftLabel = computed(() => {
  const hit = props.drafts.find(item => item.draftId === props.draftId);
  return hit ? `${hit.roomName}（修订 ${hit.revision}）` : "";
});

const draftActions = computed(() =>
  props.drafts.map(item => ({
    name: `${item.roomName}（修订 ${item.revision}）`,
    value: item.draftId,
    color: item.draftId === props.draftId ? "#1989fa" : undefined,
  })),
);

function onSelectDraft(action: { value?: string }) {
  if (action.value) {
    emit("update:draftId", action.value);
    const hit = props.drafts.find(item => item.draftId === action.value);
    if (hit) emit("update:planName", `${hit.roomName} · 现场调座`);
  }
  pickerOpen.value = false;
}
</script>

<template>
  <VanDialog
    :show="open"
    title="绑定会场草稿"
    class-name="h5-solid-dialog"
    :show-confirm-button="false"
    :show-cancel-button="false"
    :close-on-click-overlay="false"
    teleport="body"
    @update:show="emit('update:open', Boolean($event))"
  >
    <form class="dialog-stack" @submit.prevent="!busy && draftId && planName.trim() && emit('confirm')">
      <p class="dialog-desc">读取当前活动在桌面会场端已保存的房间与席位骨架，自动延续当前方案中仍有效的人席分配与锁定状态。</p>
      <VanField
        :model-value="selectedDraftLabel"
        label="会场草稿"
        placeholder="请选择会场草稿"
        readonly
        is-link
        :disabled="busy"
        @click="!busy && (pickerOpen = true)"
      />
      <VanField
        :model-value="planName"
        label="方案名称"
        placeholder="请输入方案名称"
        maxlength="120"
        clearable
        :disabled="busy"
        @update:model-value="emit('update:planName', $event)"
      />
      <p v-if="error" class="dialog-error" role="alert">{{ error }}</p>
      <div class="dialog-actions">
        <VanButton size="small" block :disabled="busy" @click="emit('update:open', false)">取消</VanButton>
        <VanButton native-type="submit" size="small" type="primary" block :loading="busy" :disabled="busy || !draftId || !planName.trim()">
          创建方案
        </VanButton>
      </div>
    </form>
  </VanDialog>

  <VanActionSheet
    v-model:show="pickerOpen"
    :actions="draftActions"
    cancel-text="取消"
    close-on-click-action
    teleport="body"
    @select="onSelectDraft"
  />
</template>

<style scoped>
.dialog-stack {
  display: grid;
  gap: 10px;
  padding: 10px 14px 16px;
}
.dialog-desc {
  margin: 0;
  font-size: 12px;
  color: var(--van-text-color-2, #475569);
  line-height: 1.5;
}
.dialog-error {
  margin: 0;
  font-size: 12px;
  color: #dc2626;
}
.dialog-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 4px;
}
</style>
