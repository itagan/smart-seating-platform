<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton } from '../ep';
import BuiltinEventPanel from './BuiltinEventPanel.vue';
import type { useSeatingWorkspace } from './useSeatingWorkspace';

const props = defineProps<{workspace:ReturnType<typeof useSeatingWorkspace>; refresh:()=>Promise<void>}>();
const emit = defineEmits<{writing:[value:boolean]; closed:[]}>();
const status = ref<'checking'|'ready'|'denied'|'failed'>('checking');
const open = ref(false);
const writing = ref(false);
const checkFeedback = ref('');
let active = true;

/**
 * 没有活动并不表示可以自行创建。刷新先核对是否已被加入活动，资格读取失败时不给出创建入口。
 * 退出后不再从共享工作台获取新账号的认证信息。
 */
async function check(refresh = false) {
  status.value = 'checking';
  if (refresh) checkFeedback.value = '';
  try {
    if (refresh) await props.refresh();
    if (!active) return;
    const result = await props.workspace.firstEvent().access();
    if (active) {
      status.value = result.allowed ? 'ready' : 'denied';
      if (refresh && !result.allowed) {
        const now = new Date();
        const ts = [now.getHours(), now.getMinutes(), now.getSeconds()]
          .map(v => String(v).padStart(2, '0')).join(':');
        checkFeedback.value = `已于 ${ts} 重新检查：当前账号仍暂无活动或首场权限。`;
      }
    }
  } catch {
    if (active) status.value = 'failed';
  }
}

function creating(value:boolean) {
  writing.value = value;
  emit('writing',value);
}
onMounted(() => check());
onBeforeUnmount(() => { active = false; });
</script>

<template>
  <main class="first-event">
    <section aria-labelledby="first-title">
      <span class="kicker">活动工作台</span>
      <h1 id="first-title">{{ status === 'ready' ? '筹备第一场活动' : '暂无可访问活动' }}</h1>
      <template v-if="status === 'ready'">
        <p>从圆桌宴会、分组研讨或课桌培训开始，创建后还可以调整会场和规则。</p>
        <ol>
          <li>选择场景和人数，预览桌席布局</li>
          <li>粘贴名单，检查配置后创建活动</li>
          <li>核对规则和试排结果，确认后发布</li>
        </ol>
      </template>
      <p v-else-if="status === 'checking'" role="status">正在检查账号权限…</p>
      <p v-else-if="status === 'failed'" role="alert">无法读取活动或首场权限，请检查连接后重试。</p>
      <p v-else role="status">请联系管理员加入已有活动或申请首场创建权限，再重新检查。</p>
      <p v-if="checkFeedback" class="check-feedback" role="status">{{ checkFeedback }}</p>
      <div class="first-actions">
        <ElButton v-if="status === 'ready'" type="primary" aria-haspopup="dialog" @click="open = true">选择内置场景</ElButton>
        <ElButton v-if="status !== 'checking'" :type="status === 'ready' ? 'default' : 'primary'"
          @click="check(true)">重新检查权限</ElButton>
      </div>
    </section>
    <ElDialog v-model="open" @closed="emit('closed')" title="创建首场活动" append-to-body destroy-on-close top="4vh"
      width="min(780px,92vw)" :close-on-click-modal="false" :close-on-press-escape="!writing" :show-close="!writing">
      <BuiltinEventPanel first :workspace="workspace" :events="[]" attendance=""
        @back="open = false" @writing="creating"/>
    </ElDialog>
  </main>
</template>

<style scoped>
.first-event { display:grid; place-items:center; height:calc(100dvh - var(--product-header-height)); box-sizing:border-box; min-height:0; overflow:auto; padding:24px; background:#f4f7fb; }
.first-event section { width:min(560px,100%); box-sizing:border-box; background:#fff; padding:32px; border:1px solid #dbe3ed; border-radius:12px; }
.kicker { font-size:14px; font-weight:600; color:#1d4ed8; }
h1 { margin:8px 0 12px; font-size:24px; color:#17243a; }
p,ol { font-size:14px; line-height:1.8; color:#475569; margin:0 0 20px; }
ol { background:#f4f8ff; border-radius:8px; padding:12px 16px 12px 36px; }
li::marker { font-weight:600; color:#1d4ed8; }
.first-actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
.first-actions :deep(.el-button + .el-button) { margin-left:0; }
</style>
