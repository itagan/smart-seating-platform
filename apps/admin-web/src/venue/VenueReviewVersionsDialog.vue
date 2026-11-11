<script setup lang="ts">
import { computed } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElInput } from '../ep';
import { sourceLabel, spatialStatus } from './venue-spatial-review';
import type { ReviewDetail, ReviewPhase, ReviewSummary } from './venue-review-version';

// 评审版本弹窗：只读展示固定的评审文档与当时空间报告。props 是唯一数据源（父会话持有网络、
// 草稿修订与命令状态）；本组件不访问 API、不生成几何或稳定 ID、不持有 props 副本，
// 创建、重试、刷新、选择等用户意图全部 emit 回父层，展示层不出现第二个可写业务事实。
const props = defineProps<{
  items: readonly ReviewSummary[]; detail?: ReviewDetail; currentRevision: number; name: string;
  canEdit: boolean; busy: boolean; phase: ReviewPhase; error: string; hasMore: boolean;
}>();
const emit = defineEmits<{
  close: []; create: []; retry: []; reload: []; refresh: []; more: []; select: [reviewId: string];
  'update:name': [value: string];
}>();

// 创建仅冻结当前已确认布局：名称空白、读取中或结果未知/冲突时禁止，避免在未确认状态下落盘评审。
const createDisabled = computed(() => props.busy || props.phase !== 'ready' || props.name.trim() === '');
// 只读当时固定的报告；未附带时明确说明，不用最新报告补位。
const spaceReport = computed(() => props.detail?.snapshot.spaceReport ?? null);
// 评审序号与草稿修订是两套编号：基线不同只作对照提示，不回写或影响当前草稿修订。
const staleBaseline = computed(() => !!props.detail && props.detail.summary.baseRevision !== props.currentRevision);

// 时间仅作展示：列表摘要格式化为本机时区易读文本，解析失败回退原文；业务事实仍以 ISO 原文为准（title 与详情元数据）。
const listTime = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});
const formatListTime = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : listTime.format(date);
};
</script>

<template>
  <!-- 弹窗始终由父层挂载即打开；关闭（含 Esc/右上角）只是 emit close，焦点恢复由父层负责。 -->
  <ElDialog class="venue-review-versions-dialog" :model-value="true" title="评审版本"
    width="min(1100px, calc(100vw - 40px))" append-to-body align-center
    :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy"
    @update:model-value="value => { if (!value) emit('close'); }">
    <div class="review-body">
      <!-- 创建表单仅对可编辑账户开放：保存动作只是冻结当前已确认布局，不增加草稿修订，也不是正式发布。 -->
      <form v-if="canEdit" class="create-row" @submit.prevent="emit('create')">
        <label for="venue-review-name">评审名称</label>
        <!-- 读取中或结果未知/冲突时输入一并禁用：unknown 重试期间原名称与新输入不混淆，名称仍由父层持有。 -->
        <ElInput id="venue-review-name" class="name-input" :model-value="name" :maxlength="80"
          :disabled="busy || phase !== 'ready'"
          placeholder="最多 80 字" @update:model-value="value => emit('update:name', value)" />
        <ElButton type="primary" native-type="submit" :disabled="createDisabled">保存当前确认态评审</ElButton>
        <span class="hint">冻结已确认布局，不增加草稿修订，不是正式发布。</span>
      </form>

      <div class="status-row">
        <!-- 错误原文展示，不吞掉网络/冲突细节；unknown/conflict 分别保留原请求重试与重载入口。 -->
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <ElButton v-if="phase === 'unknown'" :disabled="busy" @click="emit('retry')">使用原评审请求重试</ElButton>
        <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="emit('reload')">加载最新草稿并核对</ElButton>
        <p v-if="busy" class="hint" role="status">正在读取评审…</p>
      </div>

      <div class="review-grid">
        <!-- 左列独立滚动：列表来自父层的只读摘要，选择仅发出 reviewId，身份由数据源保证稳定。 -->
        <aside class="review-list" aria-label="已保存评审">
          <p class="list-heading">已保存评审</p>
          <ul v-if="items.length">
            <li v-for="item in items" :key="item.reviewId">
              <ElButton class="review-item" :aria-pressed="detail?.summary.reviewId === item.reviewId"
                :disabled="busy" @click="emit('select', item.reviewId)">
                <span>
                  <strong>评审 #{{ item.version }} · {{ item.name }}</strong>
                  <small :title="`创建时间 ${item.createdAt}`">基于修订 {{ item.baseRevision }} · {{ formatListTime(item.createdAt) }}</small>
                </span>
              </ElButton>
            </li>
          </ul>
          <!-- 加载失败时上方已保留错误与重试入口，这里不误报“没有版本”。 -->
          <p v-else-if="!busy && !error" class="hint">尚无评审版本</p>
          <div class="list-actions">
            <ElButton size="small" :disabled="busy" @click="emit('refresh')">刷新列表</ElButton>
            <ElButton v-if="hasMore" size="small" :disabled="busy" @click="emit('more')">加载更多评审</ElButton>
          </div>
        </aside>

        <section class="review-detail" aria-label="所选评审的固定布局">
          <template v-if="detail">
            <header class="detail-heading">
              <h3>{{ detail.summary.name }}</h3>
              <span>评审 #{{ detail.summary.version }}</span>
            </header>
            <p class="summary">基线修订 {{ detail.summary.baseRevision }} · 当前草稿修订 {{ currentRevision }}{{ staleBaseline ? '；评审基于旧修订，仅供对照。' : '' }}</p>
            <p class="summary">{{ detail.summary.objectCount }} 件物品 · {{ detail.summary.seatCount }} 席 · {{ detail.summary.featureCount }} 个空间要素</p>
            <p class="hint">固定只读布局；草稿后续修改不改变此版本。</p>
            <!-- 画布槽位由父层填充只读 2D/3D 视口（slot 不传数据）；本组件不构造几何。父层视口自带
                 min-height 384px，槽位以不低于 384px 的列式弹性容器承载，避免子视口溢出遮挡元数据；
                 元数据区为固定高度内部滚动，展开折叠不改变画布尺寸。 -->
            <div class="canvas-slot"><slot /></div>
            <div class="doc-scroll">
              <details class="meta">
                <summary>固定身份、时间与来源</summary>
                <!-- 身份与哈希按原文展示；长 ID/hash 换行，不横向溢出。 -->
                <dl>
                  <dt>评审 ID</dt><dd>{{ detail.summary.reviewId }}</dd>
                  <dt>创建时间</dt><dd>{{ detail.summary.createdAt }}</dd>
                  <dt>创建者</dt><dd>{{ detail.summary.createdBy }}</dd>
                  <dt>文档 SHA-256</dt><dd>{{ detail.summary.documentHash }}</dd>
                  <dt>房间来源</dt>
                  <dd>{{ sourceLabel[detail.snapshot.document.room.source.kind] }} · {{ detail.snapshot.document.room.source.detail }}</dd>
                </dl>
              </details>
              <template v-if="spaceReport">
                <!-- 只展示当时固定的报告与结论：不提供编辑、重检、补录动作，也不读最新报告替代。 -->
                <details class="report">
                  <summary>当时空间报告（基线修订 {{ spaceReport.baseRevision }}）</summary>
                  <p class="hint">报告 {{ spaceReport.reportId }} · 生成时间 {{ spaceReport.generatedAt }}</p>
                  <details v-if="spaceReport.issues.length">
                    <summary>检查项 {{ spaceReport.issues.length }} 项</summary>
                    <article v-for="issue in spaceReport.issues" :key="issue.issueId">
                      <header><strong>{{ issue.title }}</strong><span :class="issue.status.toLowerCase()">{{ spatialStatus[issue.status] }}</span></header>
                      <p>{{ issue.detail }}</p>
                    </article>
                  </details>
                  <p v-else class="hint">当时报告未包含检查项。</p>
                  <p class="hint">报告按固定输入计算，不代表场地认证；此处不读取最新报告替代。</p>
                </details>
              </template>
              <p v-else class="hint">此版本未附当前修订的空间报告。</p>
              <p class="hint">读取旧评审不覆盖当前草稿输入、选择、相机或候选。</p>
            </div>
          </template>
          <p v-else class="hint empty-detail">选择一个评审查看固定布局</p>
        </section>
      </div>
    </div>
    <template #footer>
      <!-- 未知结果允许返回草稿，但明确提示评审可能已保存，可稍后从列表找回。 -->
      <span v-if="phase === 'unknown'" class="footer-hint">请求可能已保存，稍后可从评审列表找回。</span>
      <ElButton :disabled="busy" @click="emit('close')">返回草稿</ElButton>
    </template>
  </ElDialog>
</template>

<style>
/* 高度链：弹窗给定确定高度（上限 100dvh - 40px，常规屏 820px），body 是纵向 flex 而不是隐藏滚动容器；
   逐层 min-height:0 把可用高度传到 review-grid，元数据展开只引起列内滚动，顶部表单与左列表不会被裁掉。 */
.el-dialog.venue-review-versions-dialog {
  display: flex;
  flex-direction: column;
  height: min(820px, calc(100dvh - 40px));
  max-height: calc(100dvh - 40px);
  margin: auto;
}
.venue-review-versions-dialog .el-dialog__header,
.venue-review-versions-dialog .el-dialog__footer { flex-shrink: 0; }
.venue-review-versions-dialog .el-dialog__body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
</style>

<style scoped>
.review-body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; color: #24334c; }
.create-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.create-row .name-input { flex: 0 1 300px; }
.status-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.status-row p { margin: 0; }
.hint, .summary { margin: 0; line-height: 1.55; }
.hint { color: #52617b; font-size: 13px; }
.error { color: #a32623; overflow-wrap: anywhere; }
/* 行轨道 minmax(0,1fr)：让网格行随可用高度收缩，滚动只发生在列内（list/detail 各自 overflow:auto）。 */
.review-grid { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: 200px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr); gap: 12px; }
.review-list { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 4px; }
.list-heading { margin: 0; font-weight: 600; }
.review-list ul { display: grid; gap: 6px; list-style: none; margin: 0; padding: 0; }
.review-item { width: 100%; min-height: 48px; height: auto; justify-content: start; text-align: left; }
.review-item[aria-pressed="true"] { color: #4054b8; border-color: #8796df; background: #eff2ff; }
.review-item :deep(span) { white-space: normal; overflow-wrap: anywhere; }
.review-item strong, .review-item small { display: block; line-height: 1.45; }
.review-item small { color: #52617b; }
.list-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.review-detail { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 10px;
  background: #f7f9fd; border: 1px solid #dbe3ef; border-radius: 8px; padding: 14px; }
.detail-heading { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
.detail-heading h3 { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
/* 画布槽位承载父层只读视口（其自身 min-height 384px）：列式弹性 + 不低于 384px 的基准高度，
   让子视口在流内拉伸而不是溢出容器覆盖下方元数据。 */
.canvas-slot { flex: 1 0 384px; min-height: 384px; min-width: 0; display: flex; flex-direction: column;
  background: #fff; border: 1px solid #dbe2ee; border-radius: 6px; }
/* 元数据与报告区固定高度、内部滚动：展开细节不挤压画布，也不把弹窗撑高。 */
.doc-scroll { flex: none; height: 176px; overflow: auto; display: grid; gap: 10px; align-content: start;
  border-top: 1px solid #e0e5ee; padding-top: 8px; }
.doc-scroll summary { color: #52617b; font-size: 13px; cursor: pointer; }
.doc-scroll p { margin: 6px 0 0; overflow-wrap: anywhere; }
.meta dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; margin: 6px 0 0; }
.meta dt { color: #52617b; }
.meta dd { margin: 0; overflow-wrap: anywhere; }
.report article { padding-top: 8px; border-top: 1px solid #e0e5ee; }
.report article header { display: flex; justify-content: space-between; gap: 12px; align-items: start; }
.report article header span { flex-shrink: 0; font-size: 13px; }
.fail { color: #a32623; }.unknown { color: #88620c; }.pass { color: #276652; }
.empty-detail { margin: auto; }
.footer-hint { margin-right: auto; color: #88620c; font-size: 13px; }
@media (max-width: 760px) {
  .review-grid { grid-template-columns: 1fr; grid-template-rows: none; }
  .review-list { max-height: 220px; }
}
</style>
