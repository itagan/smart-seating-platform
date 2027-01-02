<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { ElButton, ElCheckbox, ElInput, ElOption, ElSelect } from '../ep';
import TemplateMigration from './TemplateMigration.vue';
import type { MigrationActions, MigrationInput, MigrationPreview } from './template-migration';
import { compareImpact, type ImpactReport } from './template-impact';

const props = defineProps<{read:(version?:number) => Promise<ImpactReport>;
  actions:MigrationActions; canEdit:boolean;
  preview:(input:MigrationInput) => Promise<MigrationPreview>}>();
const emit = defineEmits<{back:[]; writing:[value:boolean]; migrating:[value:boolean]}>();
const choosing = ref(false);
const opener = ref<InstanceType<typeof ElButton>>();

/** 退回原版本和筛选位置。过期时按原选定的版本重读，不跳到另一个新版。 */
async function choose(value:boolean, refresh=false) {
  choosing.value = value;
  emit('migrating',value);
  await nextTick();
  if (refresh) await read(snapshot.value?.next?.template.version);
  else if (!value) opener.value?.$el.focus();
}
const data = shallowRef<ImpactReport>();
const snapshot = computed(() => data.value?.available ? data.value : undefined);
const result = computed(() => snapshot.value && compareImpact(snapshot.value));
const versions = computed(() => {
  const value = snapshot.value;
  return value ? Array.from({length:value.latest-value.fixed.template.version},(_,i) => value.latest-i) : [];
});
const error = ref('');
const busy = ref(false);
const title = ref<HTMLElement>();
const feedback = ref<HTMLElement>();
const query = ref('');
const onlyLocked = ref(false);
const page = ref(0);
const selected = ref(0);
const groups = computed(() => result.value ? [
  {label:'待核对引用',rows:result.value.references},
  {label:'本场调整',rows:result.value.overrides},
  {label:'来源变化',rows:result.value.changes},
] : []);
const shortage = computed(() => {
  const value = snapshot.value;
  if (!value?.next) return 0;
  return Math.max(0,value.plan.assignments.length - value.next.room.objects.reduce((n,t) => n+t.slots.length,0));
});
const size = 8;
const filtered = computed(() => {
  const text = query.value.trim().toLowerCase();
  return result.value?.seats.filter(row => (!onlyLocked.value || row.locked)
    && (!text || (row.person + ' ' + row.place).toLowerCase().includes(text))) ?? [];
});
const visible = computed(() => filtered.value.slice(page.value*size,(page.value+1)*size));
watch([onlyLocked,query],() => { page.value = 0; });

/**
 * 每次重查都读同一个服务端快照内的方案和规则。切换版本时先撤下旧结果，
 * 读取失败保留重试的版本，关闭后迟到响应不能抢走工作台焦点。
 */
let generation = 0;
let retry: number | undefined;
async function read(version?:number) {
  const request = ++generation;
  retry = version;
  error.value = '';
  busy.value = true;
  data.value = undefined;
  try {
    const response = await props.read(version);
    if (request !== generation) return;
    data.value = response;
    selected.value = 0;
    query.value = '';
    onlyLocked.value = false;
    page.value = 0;
  } catch (cause) {
    if (request !== generation) return;
    error.value = cause instanceof Error ? cause.message : '升级影响读取失败';
  } finally {
    if (request === generation) {
      busy.value = false;
      await nextTick();
      if (request === generation) (error.value ? feedback.value : title.value)?.focus();
    }
  }
}
onMounted(() => read());
onBeforeUnmount(() => { generation++; });
</script>

<template>
  <TemplateMigration v-if="choosing && snapshot?.next" :source="snapshot" :preview="preview"
    :actions="actions" :can-edit="canEdit" @writing="emit('writing',$event)"
    @cancel="choose(false)" @refresh="choose(false,true)"/>
  <section v-show="!choosing" class="impact" aria-labelledby="impact-title" @keydown.esc.stop.prevent="$emit('back')">
    <header>
      <h3 id="impact-title" ref="title" tabindex="-1">本场升级影响</h3>
      <ElButton v-if="snapshot?.next" ref="opener" size="small" type="primary" @click="choose(true)">编排迁移候选</ElButton>
      <ElButton size="small" :disabled="busy" @click="read()">刷新至最新版本</ElButton>
      <ElButton size="small" @click="$emit('back')">返回模板库</ElButton>
    </header>
    <p v-if="busy" role="status">正在核对建场来源和已保存方案…</p>
    <div v-else-if="error">
      <p role="alert" ref="feedback" tabindex="-1">{{ error }}</p>
      <ElButton size="small" @click="read(retry)">重试读取</ElButton>
    </div>
    <p v-else-if="!snapshot">当前方案没有可读取的个人组合来源。请核对建场账号、来源权限和所选方案。</p>
    <template v-else>
      <div class="identity">
        <strong>{{ snapshot.fixed.template.name }} · 固定来源 v{{ snapshot.fixed.template.version }}</strong>
        <ElSelect v-if="snapshot.next" size="small" aria-label="对照组合版本" :disabled="busy" :model-value="snapshot.next.template.version"
          @change="read">
          <ElOption v-for="v in versions" :key="v" :value="v" :label="'对照 v' + v + (v === snapshot.latest ? '（最新）' : '')"/>
        </ElSelect>
      </div>
      <p>{{ snapshot.plan.name }} r{{ snapshot.plan.planRevision }} · 已保存规则 r{{ snapshot.ruleRevision }} · 仅预览，不改变座次和发布记录。</p>
      <p v-if="!result || !snapshot.next">当前方案已使用最新组合，暂无新版。</p>
      <template v-else>
        <div class="sources">
          <div v-for="item in [snapshot.fixed,snapshot.next]" :key="item.template.version">
            <strong>v{{ item.template.version }} · {{ item.room.objects.reduce((n,t) => n+t.slots.length,0) }} 席 · {{ item.rules.length }} 条规则</strong>
            <div>场馆 · {{ item.template.roomName }} v{{ item.template.roomVersion }}</div>
            <div>预设 · {{ item.template.presetName }} v{{ item.template.presetVersion }}</div>
          </div>
        </div>
        <p v-if="!result.sameRoom || shortage || result.locked" class="warning">
          <span v-if="!result.sameRoom">更换场馆后需重新映射桌席。</span>
          <span v-if="shortage">按本场已排人数，新版至少缺 {{ shortage }} 席。</span>
          <span v-if="result.locked">涉及 {{ result.locked }} 个锁定席，请逐席核对。</span>
        </p>
        <div class="categories" role="group" aria-label="影响分类">
          <ElButton size="small" :aria-pressed="selected === 0" @click="selected = 0">需复核座次 · {{ result.seats.length }} 席</ElButton>
          <ElButton v-for="(group,i) in groups" :key="group.label" size="small" :aria-pressed="selected === i+1"
            @click="selected = i+1">{{ group.label }} · {{ group.rows.length }} 项</ElButton>
        </div>
        <div :key="selected" class="review" tabindex="0" :aria-label="selected ? groups[selected-1].label : '需复核座次'">
          <template v-if="!selected">
            <p>已排 {{ result.assigned }} 人 · 锁定 {{ result.locked }} 席（含空席）。按现有桌席和规则统计，新版待映射人员尚未计入。</p>
            <div v-if="result.seats.length" class="impact-filters">
              <ElInput v-model="query" size="small" clearable aria-label="查找受影响人员或桌席" placeholder="姓名、编号、桌名或席号"/>
              <ElCheckbox v-model="onlyLocked" size="small">只看锁定</ElCheckbox>
            </div>
            <p v-if="!filtered.length && result.seats.length">未找到相符座次</p>
            <table v-if="visible.length">
              <thead><tr><th>原桌席</th><th>已排人员</th><th>原因</th></tr></thead>
              <tbody><tr v-for="(row,i) in visible" :key="i">
                <td>{{ row.place }} <b v-if="row.locked">锁定</b></td><td>{{ row.person }}</td><td>{{ row.reason }}</td>
              </tr></tbody>
            </table>
            <div v-if="filtered.length > size" class="pages">
              <ElButton size="small" :disabled="!page" @click="page--">上一页</ElButton>
              {{ page+1 }} / {{ Math.ceil(filtered.length/size) }}
              <ElButton size="small" :disabled="(page+1)*size >= filtered.length" @click="page++">下一页</ElButton>
            </div>
          </template>
          <template v-else>
            <p v-if="!groups[selected-1].rows.length">暂无记录</p>
            <div class="row" v-for="(row,i) in groups[selected-1].rows" :key="i"><strong>{{ row.name }}</strong>{{ row.detail }}</div>
          </template>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped lang="less">
.impact { display:grid; gap:9px; color:#40526b; font-size:13px; line-height:1.5; overflow-wrap:anywhere; }
header, .identity, .impact-filters, .pages { display:flex; align-items:center; gap:8px; }
header :deep(.el-button), .pages :deep(.el-button) { margin:0; }
header h3, .identity strong { flex:1; }
.identity :deep(.el-select) { width:148px; }
h3,p { margin:0; }
.sources { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.sources > div { background:#f1f5fb; padding:9px 12px; border-radius:6px; }
.review { max-height:calc(88vh - 365px); min-height:155px; overflow:auto; padding:3px; }
.warning, [role=alert] { background:#fff4e9; color:#97470d; padding:6px 10px; border-radius:5px; margin-bottom:6px; }
.categories { display:flex; gap:6px; }
.categories :deep(.el-button) { flex:1; margin:0; }
.categories :deep([aria-pressed=true]) { background:#edf5ff; border-color:#3474dd; color:#1752b6; }
th:last-child { width:44%; }
.impact-filters :deep(.el-input) { max-width:330px; }
th, td, .row { border-bottom:1px solid #e4eaf3; }
.impact-filters { margin:8px 0; }
.impact .impact-filters label { flex:none; display:flex; flex-direction:row; align-items:center; margin:0; gap:5px; }
.pages { justify-content:flex-end; margin:6px 0; }
table { width:100%; table-layout:fixed; border-collapse:collapse; }
th,td,.row { text-align:left; padding:6px; }
th { background:#f6f8fb; }
b { color:#9f4506; }
.row { display:grid; grid-template-columns:36% 1fr; gap:8px; }
</style>
