<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { ElButton } from '../ep';
import { VenueHttpError } from '../venue/venue-draft-api';
import type { MigrationActions, MigrationCommand, MigrationPreview, MigrationReceipt, MigrationSource } from './template-migration';

const props = defineProps<{
  actions:MigrationActions; command:MigrationCommand; preview:MigrationPreview; source:MigrationSource;
}>();
const emit = defineEmits<{back:[]; refresh:[]; writing:[value:boolean]; exit:[]}>();
const title = ref<HTMLElement>();
const alert = ref<HTMLElement>();
const message = ref('');
const pending = ref(false);
const unknown = ref(false);
const stale = ref(false);
const receipt = shallowRef<MigrationReceipt>();
const selection = props.command.selection;
const moved = selection.candidate.moves.length;
const count = props.preview.assignments.length;
let active = true;
onBeforeUnmount(() => { active = false; });
onMounted(() => title.value?.focus());

/** 重试沿用同一个命令。已得到回执时只重新加载工作台，不能因打开失败再创建一次。 */
async function confirm() {
  if (pending.value || stale.value) return;
  pending.value = true;
  emit('writing',true);
  message.value = '';
  try {
    receipt.value ??= await props.actions.apply(props.command);
    if (!active) return;
    unknown.value = false;
    await props.actions.enter(receipt.value);
  } catch (cause) {
    if (!active) return;
    const detail = cause instanceof Error ? cause.message : '请稍后重试。';
    if (receipt.value) {
      message.value = '方案已创建，打开失败。' + detail;
    } else if (cause instanceof VenueHttpError && cause.status === 409) {
      stale.value = true;
      unknown.value = false;
      message.value = cause.message;
    } else if (unknown.value || (cause instanceof VenueHttpError ? cause.status >= 500 :
      cause instanceof TypeError || cause instanceof DOMException || cause instanceof SyntaxError)) {
      unknown.value = true;
      message.value = '尚未收到创建回执。请重试原命令，系统会核对是否已经创建。';
    } else {
      message.value = detail;
    }
    await nextTick();
    alert.value?.focus();
  } finally {
    pending.value = false;
    if (active) emit('writing',false);
  }
}

function back() {
  if (pending.value) return;
  if (unknown.value || receipt.value || stale.value) emit('exit');
  else emit('back');
}
</script>

<template>
  <section class="confirmation" aria-labelledby="confirm-migration" @keydown.esc.stop.prevent="back">
    <h3 ref="title" id="confirm-migration" tabindex="-1">确认应用到新方案</h3>
    <div class="summary">
      <b>{{ selection.name }}</b>
      <p>组合 v{{ selection.candidate.version }} · 新会场草稿 r1 · 新排座方案 r1 · 规则 r1</p>
      <p>保持原席 {{ count - moved }} 人 · 换座 {{ moved }} 人 · 仍未排 {{ source.plan.people.length - count }} 人</p>
    </div>
    <p>从「{{ source.plan.name }}」r{{ source.plan.planRevision }} 和已保存规则 r{{ source.ruleRevision }} 创建，沿用本场名单及锁定。</p>
    <p>原方案、其他方案和会场草稿保持不变。未绑定的会场编辑不会带入。创建后需另行发布。</p>
    <p v-if="message" ref="alert" role="alert" tabindex="-1">{{ message }}</p>
    <footer>
      <ElButton :disabled="pending" @click="back">{{ unknown || receipt || stale ? '退出候选' : '返回核对' }}</ElButton>
      <ElButton v-if="stale" type="primary" @click="emit('refresh')">重新读取升级影响</ElButton>
      <ElButton v-else type="primary" :loading="pending" @click="confirm">
        {{ receipt ? '打开已创建方案' : unknown ? '重试原命令' : '确认创建并打开' }}
      </ElButton>
    </footer>
  </section>
</template>

<style scoped>
.confirmation { display:grid; gap:12px; font-size:14px; line-height:1.6; color:#33465f; overflow-wrap:anywhere; }
h3,p { margin:0; }
.summary { background:#eff6ff; padding:12px 16px; border-radius:6px; }
.summary b { color:#1555b4; font-size:16px; }
[role=alert] { background:#fff3e9; padding:8px 12px; color:#963514; }
footer { display:flex; justify-content:flex-end; }
</style>
