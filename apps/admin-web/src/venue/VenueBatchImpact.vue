<script setup lang="ts">
import { computed } from "vue";

// 纯展示组件：只渲染父组件传入的批量候选影响，不发事件、不校验、不落任何状态。
// 边界约定：确认、取消与失败提示全部由父组件负责，本组件不渲染任何操作控件或占位入口，
// 避免出现无法兑现的按钮，也避免与父组件的提交路径形成第二套业务事实。
// 候选与已确认的区分：以下数值均为批量编辑的候选差值投影；按产品不变量，预览不写入
// 已确认状态，因此在父组件确认之前，已确认的物品/席位统计保持不变，本组件只声明这一点，
// 不重复展示已确认数字（由父组件的统计区负责）。
const props = defineProps<{
  modeLabel: string;
  affectedCount: number;
  objectDelta: number;
  seatDelta: number;
  affectedNames: readonly string[];
  overlapNames?: readonly string[];
}>();

// 候选差值必须带符号：+ 表示新增、- 表示减少；0 也显式渲染，零变化同样是需要核对的信息。
// 增减含义由符号独立表达，颜色仅作辅助，无色环境下不丢失信息。
function signedDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}
const objectDeltaLabel = computed(() => signedDelta(props.objectDelta));
const seatDeltaLabel = computed(() => signedDelta(props.seatDelta));

// 辅助色：正差值偏绿、负差值偏红、0 弱化；语义仍以符号为准，不依赖颜色区分。
const deltaTone = (delta: number) => (delta > 0 ? "delta-add" : delta < 0 ? "delta-remove" : "delta-zero");
const objectDeltaTone = computed(() => deltaTone(props.objectDelta));
const seatDeltaTone = computed(() => deltaTone(props.seatDelta));

// 名称列表的计数以其自身长度为准，不与受影响对象数（affectedCount）混用：
// 父组件可能传入抽样或截断后的名称，两个数字语义不同，折叠标题必须如实反映列表长度。
const nameCount = computed(() => props.affectedNames.length);
</script>

<template>
  <div class="venue-batch-impact">
    <dl class="impact-facts">
      <dt>批量模式</dt>
      <dd class="impact-mode">{{ modeLabel }}</dd>
      <dt>受影响对象</dt>
      <dd>{{ affectedCount }} 项</dd>
      <dt>物品增减</dt>
      <dd class="impact-delta" :class="objectDeltaTone">{{ objectDeltaLabel }}</dd>
      <dt>席位增减</dt>
      <dd class="impact-delta" :class="seatDeltaTone">{{ seatDeltaLabel }}</dd>
    </dl>
    <!-- 候选声明：以上为批量编辑预览的候选影响，尚未提交；预览不写入已确认状态，
         所以已确认统计未变化，提交或取消由父组件完成。 -->
    <p v-if="overlapNames?.length" class="impact-overlap" role="status">
      碰撞提醒：候选位置与「{{ overlapNames.slice(0, 3).join('、') }}」{{ overlapNames.length > 3 ? `等 ${overlapNames.length} 处` : '' }}存在重叠，请确认间距或取消后调整。
    </p>
    <p class="impact-note">
      以上为批量编辑的候选影响，尚未提交，已确认的物品与席位统计未变化。
    </p>
    <!-- 空名称列表整体省略该区块；长清单折叠在有界空间内滚动，避免撑高检查器。 -->
    <details v-if="nameCount > 0" class="impact-names">
      <summary>受影响名称（{{ nameCount }} 个）</summary>
      <ul class="impact-name-list">
        <!-- 只读快照列表：名称可能重复且不承载稳定身份，用下标作 key 即可。 -->
        <li v-for="(name, index) in affectedNames" :key="index">{{ name }}</li>
      </ul>
    </details>
  </div>
</template>

<style scoped>
/* 面向 272px 桌面检查器：小字号、紧凑行距；颜色全部复用全局 token。 */
.venue-batch-impact {
  font-size: 12px;
}
/* 覆盖全局 .app dl 的 85px 固定标签列：auto 列随标签自适应，把宽度留给数值。 */
.impact-facts {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 10px;
  margin: 0;
}
.impact-facts dd {
  color: #17233d;
  overflow-wrap: anywhere;
}
.impact-delta {
  font-weight: 600;
}
.delta-add {
  color: var(--green);
}
.delta-remove {
  color: var(--red);
}
.delta-zero {
  color: var(--muted);
}
.impact-overlap {
  margin: 8px 0 0;
  padding: 6px 8px;
  border-radius: 6px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  line-height: 1.5;
}
.impact-note {
  margin: 8px 0 0;
  color: var(--muted);
  line-height: 1.6;
}
.impact-names {
  margin-top: 8px;
}
.impact-names summary {
  cursor: pointer;
  color: var(--muted);
}
/* 与全局焦点样式保持一致，键盘展开名称列表时可见焦点。 */
.impact-names summary:focus-visible {
  outline: 3px solid #85b4ff;
  outline-offset: 3px;
}
/* 有界滚动：大量名称只在限高区域内滚动；长名称逐字换行，不撑破窄列。 */
.impact-name-list {
  margin: 6px 0 0;
  padding-left: 18px;
  max-height: 160px;
  overflow-y: auto;
}
.impact-name-list li {
  padding: 2px 0;
  overflow-wrap: anywhere;
}
</style>
