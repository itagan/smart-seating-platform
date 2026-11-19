<script setup lang="ts">
import { computed } from 'vue';
import { ElButton } from '../ep';

// 状态归属：3D 视图的载入/就绪/失败由父层判定并经 mode 传入；本组件只做呈现，
// 不调用 API、不缓存状态副本，重试与返回均以事件交回父层执行。
const props = defineProps<{
  /** 当前 3D 视图状态，三态互斥，由父层拥有并切换。 */
  mode: 'loading' | 'ready' | 'failed';
  /** 正式工作台已独立显示确认统计，摘要仅保留当前候选状态。 */
  compactReady?: boolean;
  /** true 表示正在观察未提交候选，计数属于显示候选而不是确认统计。 */
  preview: boolean;
  /** 当前显示集合对应的草稿修订号。 */
  revision: number;
  /** 物品数量，按父层传入的显示集合计数。 */
  objectCount: number;
  /** 席位数量，按父层传入的显示集合计数。 */
  seatCount: number;
  /** 空间要素数量，按父层传入的显示集合计数。 */
  featureCount: number;
  /** 数据来源说明，按父层原文呈现；过长时单行省略、完整原文经 title 可读，为空时整段省略。 */
  sourceLabel: string;
  /** 失败原因原文，仅 failed 态展示。 */
  failure?: string;
}>();

// 只转发用户意图；按钮点击本身不做重试、导航或任何副作用。
const emit = defineEmits<{ back: []; retry: [] }>();

// 就绪态固定为单行紧凑摘要；数字只描述当前显示集合，不声称实测、性能或确认统计。
const readySummary = computed(() =>
  `3D观察 · 修订 ${props.revision} · ${props.objectCount} 件物品 / ${props.seatCount} 席 / ${props.featureCount} 要素`);

// 失败必须可读：父层未提供原因时给出兜底文案，避免呈现空白的 alert 区域。
const failureText = computed(() => props.failure?.trim() || '3D 载入失败，原因未提供。');
</script>

<template>
  <!-- 摆放位置与宽度由父层决定；自身不使用 fixed/absolute，也不占整页高度。 -->
  <section class="three-status" :data-mode="mode">
    <!-- 载入中：只播报进行中状态，不展示编造的百分比或进度。 -->
    <p v-if="mode === 'loading'" class="line" role="status">正在载入3D…</p>

    <!-- 就绪：单行状态条，载入完成与计数更新经 role=status 播报；
         来源过长时单行省略，完整原文与候选语义经 title 可读，不撑破单行布局。 -->
    <div v-else-if="mode === 'ready'" class="line" role="status">
      <span
        v-if="!compactReady" class="summary"
        :title="preview ? '当前为候选预览；计数属于显示候选，不是确认统计。' : '计数按当前显示集合统计，不代表实测核验或安全认证。'"
      >{{ readySummary }}</span>
      <span v-if="preview" class="draft" title="候选尚未保存；计数属于显示候选，不是确认统计。">候选未保存</span>
      <span v-if="sourceLabel && !compactReady" class="source" :title="sourceLabel">{{ sourceLabel }}</span>
    </div>

    <!-- 失败：原文呈现失败原因并说明几何/候选/输入保留；按钮只 emit 对应事件。 -->
    <div v-else class="failed" role="alert">
      <p class="failure">{{ failureText }}</p>
      <p class="keep">3D 视图未就绪；当前几何、候选与输入均已保留，可返回 2D 或重试。</p>
      <div class="actions">
        <ElButton size="small" @click="emit('back')">返回2D</ElButton>
        <ElButton size="small" @click="emit('retry')">重试3D</ElButton>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 白面板、细边框；字体继承全局系统中文栈，目标 1280×720 与 1440×900 视口。 */
.three-status {
  box-sizing: border-box;
  padding: 5px 10px;
  background: #fff;
  border: 1px solid #dbe2ee;
  border-radius: 6px;
  color: #24334c;
  font-size: 13px;
  line-height: 1.5;
}

/* 载入/就绪：单行布局；摘要不换行，剩余宽度交给来源文本吸收。 */
.line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.summary {
  flex-shrink: 0;
  white-space: nowrap;
}

/* 候选标记用轻量浅底徽标，不引入大号标签或强调色块。 */
.draft {
  flex-shrink: 0;
  padding: 0 6px;
  border: 1px solid #e6d5a8;
  border-radius: 4px;
  background: #fdf7e7;
  color: #88620c;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}

/* 来源保持单行：过长以省略号截断、完整原文经 title 可读；摘要与候选标记优先保留，
   来源吸收剩余宽度并可收缩到 0，约 600px 容器内不横向溢出、不改变状态条高度。 */
.source {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #52617b;
}

/* 失败态：错误原文可换行、120px 内滚动；说明与按钮保持紧凑两行布局。 */
.failed .failure {
  max-height: 120px;
  overflow-y: auto;
  overflow-wrap: anywhere;
  margin: 0;
  color: #a32623;
}
.failed .keep {
  margin: 4px 0 8px;
  color: #52617b;
}
.failed .actions {
  display: flex;
  gap: 8px;
}
</style>
