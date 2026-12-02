<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton } from '../ep';
import { featureKinds, type FeatureKind } from './venue-features';
import { missingInputs, sourceLabel, spatialStatus, type SpaceReport, type SpatialIssue } from './venue-spatial-review';
const props = defineProps<{
  report?: SpaceReport; currentRevision: number; canEdit: boolean; busy: boolean; error: string;
  phase: 'ready' | 'unknown' | 'conflict'; presentKinds: readonly FeatureKind[]; locatedId?: string;
}>();
const emit = defineEmits<{ close: []; run: []; retry: []; reload: []; locate: [issue: SpatialIssue]; input: [kind: FeatureKind] }>();
const overview = ref<HTMLElement>();
// 执行期间按钮禁用会丢失焦点；读完结果后回到摘要，继续留在弹窗的阅读顺序。
watch(() => props.busy, async (next, previous) => {
  if (previous && !next) { await nextTick(); overview.value?.focus(); }
});
const stale = computed(() => !!props.report && props.report.baseRevision !== props.currentRevision);
const counts = computed(() => {
  const issues = props.report?.issues ?? [];
  return { fail: issues.filter(i => i.status === 'FAIL').length, unknown: issues.filter(i => i.status === 'UNKNOWN').length,
    pass: issues.filter(i => i.status === 'PASS').length };
});
const summary = computed(() => {
  if (props.phase === 'unknown') return '报告生成结果待确认';
  if (props.phase === 'conflict') return '草稿已有新修订';
  if (!props.report) return props.busy ? '正在读取报告' : props.error ? '报告暂不可读' : '尚未检查';
  return stale.value ? '上次检查已过期' : counts.value.fail ? '当前有问题待处理' : '本次受限检查完成';
});
const targets = (issue: SpatialIssue) => props.report?.targets.filter(t => issue.objectIds.includes(t.id) || issue.featureIds.includes(t.id)) ?? [];
const suggestions = (issue: SpatialIssue) => issue.issueId.endsWith(':missing')
  ? (missingInputs[issue.checkId] ?? []).filter(kind => !props.presentKinds.includes(kind)) : [];
</script>

<template>
  <!-- 弹窗只展示固定报告、发出用户意图；网络、修订与命令仍由父会话处理。 -->
  <ElDialog :model-value="true" title="基础空间检查" width="min(760px, calc(100vw - 40px))" append-to-body align-center
    :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy"
    @update:model-value="value => { if (!value) emit('close'); }">
    <div class="report-scroll">
      <section ref="overview" class="overview" tabindex="-1" aria-label="空间检查摘要" aria-live="polite">
        <strong>{{ summary }}</strong>
        <p v-if="report">失败 {{ counts.fail }} · 未知 {{ counts.unknown }} · 受限通过 {{ counts.pass }}</p>
        <p>{{ stale ? '布局已变化，下方仅保留旧报告；请重新检查当前布局。' : '仅按当前会场布局与声明尺寸计算，不代表实测核验、完整净宽或场地安全认证。' }}</p>
      </section>
      <p v-if="!canEdit" class="hint">当前活动只读，可查看最近报告。</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <ElButton v-if="phase === 'unknown'" :disabled="busy" @click="emit('retry')">使用原检查请求重试</ElButton>
      <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="emit('reload')">加载最新草稿并核对</ElButton>
      <template v-if="report">
        <p class="hint">检查基于修订 {{ report.baseRevision }}；当前修订 {{ currentRevision }}。{{ stale ? '结果为 STALE，不授权当前布局。' : '报告基线与当前修订一致。' }}</p>
        <details class="provenance"><summary>检查方法与固定输入来源</summary>
          <p>{{ report.checkVersion }} · {{ report.proxyVersion }} · {{ report.gridResolutionMeters }} 米四邻接网格</p>
          <p>房间：{{ sourceLabel[report.sources.room.kind] }}；{{ report.sources.room.detail }}</p>
          <p>空间要素：合成 {{ report.sources.syntheticFeatures }} · 待核验 {{ report.sources.unverifiedFeatures }} · 已记录核验 {{ report.sources.surveyedFeatures }}</p>
          <p>生成时间 {{ report.generatedAt }}<br>报告 {{ report.reportId }}<br>输入 SHA-256 {{ report.inputHash }}</p>
        </details>
        <article v-for="issue in report.issues" :key="issue.issueId" class="issue" :class="{ stale }"
          :data-check-id="issue.checkId" :data-check-status="issue.status" :data-located="locatedId === issue.issueId">
          <header><strong>{{ issue.title }}</strong><span :class="issue.status.toLowerCase()">{{ stale ? '旧结果 · ' : '' }}{{ spatialStatus[issue.status] }}</span></header>
          <p>{{ issue.detail }}</p>
          <p v-if="targets(issue).length" class="hint">涉及：{{ targets(issue).map(t => `${t.name}（${t.id.slice(0, 6)}）`).join('、') }}</p>
          <p v-if="issue.measured || issue.expected" class="hint">计算值 {{ issue.measured ?? '—' }} / 期望 {{ issue.expected ?? '—' }}</p>
          <details v-if="targets(issue).length"><summary>完整身份与报告来源</summary>
            <p v-for="target in targets(issue)" :key="target.id" class="hint">{{ target.name }} · {{ target.id }}<br>{{ sourceLabel[target.source.kind] }}；{{ target.source.detail }}</p>
          </details>
          <p class="hint">{{ issue.next }}</p>
          <ElButton v-if="issue.objectIds.length || issue.featureIds.length || (issue.x !== null && issue.z !== null)" size="small" :disabled="busy"
            @click="emit('locate', issue)">{{ stale ? '定位上次问题并查看属性' : '定位并查看属性' }}</ElButton>
          <template v-if="canEdit && !stale && phase === 'ready'">
            <ElButton v-for="kind in suggestions(issue)" :key="kind" size="small" :disabled="busy" @click="emit('input', kind)">补录{{ featureKinds[kind] }}</ElButton>
          </template>
        </article>
      </template>
    </div>
    <template #footer>
      <ElButton :disabled="busy" @click="emit('close')">返回画布</ElButton>
      <ElButton v-if="canEdit" type="primary" :disabled="busy || phase !== 'ready'" @click="emit('run')">{{ busy ? '正在读取检查…' : report ? '重新检查当前布局' : '执行基础检查' }}</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.report-scroll { max-height:calc(100dvh - 230px); min-height:160px; overflow:auto; padding-right:8px; color:#24334c; }
.overview { padding:12px; background:#f4f6fc; border:1px solid #dbe2ee; border-radius:6px; }
.overview:focus-visible { outline:2px solid #435ec7; outline-offset:2px; }
.report-scroll p { line-height:1.55; margin:8px 0; overflow-wrap:anywhere; }
.hint,summary { color:#52617b; font-size:13px; } summary { cursor:pointer; }
.provenance { margin:12px 0; }
.issue { padding:14px 0; border-top:1px solid #e0e5ee; }
.issue header { display:flex; gap:16px; justify-content:space-between; align-items:start; }
.issue header span { flex-shrink:0; font-size:13px; }
.fail,.error { color:#a32623; }.unknown { color:#88620c; }.pass { color:#276652; }
.issue.stale { color:#657087; }.issue.stale header span { color:#657087; }
.issue :deep(.el-button) { margin:4px 6px 0 0; }
</style>
