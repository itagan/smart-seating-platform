<script setup lang="ts">
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton } from '../ep';

// 纯说明弹窗：只展示键盘微调迭代已冻结的正式编辑快捷键，不监听任何按键、不持有业务状态、
// 不调用 API。canEdit 是唯一输入且来自父层的活动状态（权限来源在父层，本组件不做权限判断）：
// false 时仅追加只读提示，列表内容不变；编辑类条目用“仅编辑账户”文字标注，也不代表组件内执行判断。
// 挂载即打开；关闭（Esc、右上角、底部按钮）统一 emit close，焦点循环交给 ElDialog，关闭后焦点返回由父层负责。
defineProps<{ canEdit: boolean }>();
const emit = defineEmits<{ close: [] }>();

// 条目为静态文案，与当前已实现的正式编辑行为一一对应；不照抄原型中尚未迁移的能力
// （如复制拖动）。chords 每个元素是一组按键/手势组合，
// 组间是“或”；组合内按“+”拆成多个键帽，仅用于展示。
interface ShortcutEntry {
  id: string;
  chords: readonly string[];
  detail: string;
  /** 仅编辑账户执行的条目；只读活动中不执行，但选择与观察类仍可用。 */
  editOnly: boolean;
}
interface ShortcutSection {
  id: string;
  heading: string;
  entries: readonly ShortcutEntry[];
}

const sections: readonly ShortcutSection[] = [
  {
    id: 'rotation', heading: '旋转手柄', entries: [
      { id: 'rotate-drag', chords: ['拖动旋转手柄', 'Shift+拖动旋转手柄'], editOnly: true,
        detail: '可编辑单选物品显示旋转手柄；自由旋转精确到0.1度，Shift将目标角度吸附到15度。按住只预览，松手一次保存、一次撤销；Esc或撤销快捷键取消当前手势，失焦/尺寸/选择/视图变化也取消。' },
      { id: 'rotate-key', chords: ['手柄焦点+Enter', '手柄焦点+空格'], editOnly: true,
        detail: '旋转+15度，长按不重复提交；多选、锁定、隐藏、只读、测量、平移或候选状态不提供手柄。旋转后的物品与席位占地仍须通过服务校验。' },
    ],
  },
  {
    id: 'nudge',
    heading: '键盘微调',
    entries: [
      {
        id: 'nudge-arrow',
        chords: ['方向键'],
        editOnly: true,
        detail: '焦点在 2D 画布且无其他候选或表单输入时，以 0.1 米微调当前单选或多选；首次按方向键时同时按 Shift，则本次步长为 1 米。同方向按住只是候选，松键一次保存、一次撤销；中途按 Shift 不改变已冻结步长。',
      },
      {
        id: 'nudge-cancel',
        chords: ['Esc'],
        editOnly: true,
        detail: '焦点离开、窗口失焦、窗口尺寸变化或视图改变时取消键盘手势，晚到的松键不保存；越界或任一选择被锁定时整次拒绝。输入框、可见弹窗或 3D 视图内不执行微调。',
      },
    ],
  },
  {
    id: 'selection',
    heading: '选择',
    entries: [
      {
        id: 'select-toggle',
        chords: ['Ctrl/⌘+点击'],
        editOnly: false,
        detail: '加选或取消选择。',
      },
      {
        id: 'select-box',
        chords: ['空白拖动'],
        editOnly: false,
        detail: '空白处拖动框选，普通框选要求对象完整包含在框内。',
      },
      {
        id: 'select-box-intersect',
        chords: ['Ctrl/⌘+空白拖动'],
        editOnly: false,
        detail: '使用相交选择，碰到即选。',
      },
      {
        id: 'select-all',
        chords: ['Ctrl/⌘+A'],
        editOnly: false,
        detail: '在画布工作区非输入焦点下，全选当前可见物品（自动跳过隐藏分类）。',
      },
    ],
  },
  {
    id: 'clipboard',
    heading: '复制与粘贴',
    entries: [
      {
        id: 'copy',
        chords: ['Ctrl/⌘+C'],
        editOnly: true,
        detail: '保留当前确认修订中的未锁定选择；来源后续修改或删除不改变已复制内容。',
      },
      {
        id: 'paste',
        chords: ['Ctrl/⌘+V'],
        editOnly: true,
        detail: '以2D指针位置对齐群组中心；无有效指针时偏移半米。打开复制参数，预览后确认才保存；切换草稿清空。',
      },
      { id: 'cut', chords: ['Ctrl/⌘+X'], editOnly: true,
        detail: '先保留快照，再打开删除候选；取消或删除失败仍可粘贴。包含锁定物品时不剪切。' },
      { id: 'duplicate', chords: ['Ctrl/⌘+D'], editOnly: true,
        detail: '以半米偏移打开当前选择的复制参数，不覆盖已有剪贴板。' },
    ],
  },
  {
    id: 'history',
    heading: '删除与历史',
    entries: [
      {
        id: 'delete',
        chords: ['Delete', 'Backspace'],
        editOnly: true,
        detail: '预览删除（非输入焦点下生效）；锁定与引用保护校验仍生效。',
      },
      {
        id: 'undo',
        chords: ['Ctrl/⌘+Z'],
        editOnly: true,
        detail: '撤销。',
      },
      {
        id: 'redo',
        chords: ['Ctrl/⌘+Shift+Z', 'Ctrl/⌘+Y'],
        editOnly: true,
        detail: '重做。',
      },
    ],
  },
  {
    id: 'viewport',
    heading: '拖动与视图',
    entries: [
      {
        id: 'view-2d-zoom', chords: ['2D 滚轮'], editOnly: false,
        detail: '以指针位置缩放观察；按钮缩放以视口中心为准。适应全场恢复 100%，定位所选框住桌组、设备或可见空间要素；均不写业务历史。',
      },
      {
        id: 'view-2d-pan', chords: ['空格+拖动', '中键拖动'], editOnly: false,
        detail: '焦点在 2D 画布时按住空格拖动，或使用中键、平移工具拖动；只改变观察位置，Esc 取消当前平移并返回选择。输入框内的空格仍用于文字。',
      },
      {
        id: 'drag-2d',
        chords: ['2D 拖动'],
        editOnly: true,
        detail: '拖动对象，松手保存。',
      },
      {
        id: 'view-3d-drag',
        chords: ['3D 拖动'],
        editOnly: false,
        detail: '环视观察，不改变草稿。',
      },
      {
        id: 'view-3d-zoom',
        chords: ['3D 滚轮'],
        editOnly: false,
        detail: '缩放观察，不改变草稿。',
      },
    ],
  },
  {
    id: 'pending',
    heading: '候选与保存确认',
    entries: [
      {
        id: 'cancel-candidate',
        chords: ['Esc'],
        editOnly: true,
        detail: '取消当前候选。',
      },
      {
        id: 'save-pending',
        chords: ['保存待确认'],
        editOnly: true,
        detail: '保存结果待确认时，先查回或使用原请求重试；取消不等同于回滚。',
      },
    ],
  },
];
</script>

<template>
  <!-- 挂载即打开的受控弹窗：遮罩点击不关闭；Esc 与右上角关闭触发的 update:model-value 也只是 emit close。 -->
  <ElDialog class="venue-shortcut-dialog" :model-value="true" title="会场编辑快捷键"
    width="min(700px, calc(100vw - 40px))" append-to-body align-center
    :close-on-click-modal="false" :close-on-press-escape="true"
    @update:model-value="value => { if (!value) emit('close'); }">
    <div class="shortcut-body">
      <!-- 只读活动只说明差异，不隐藏条目：编辑类快捷键不执行，选择与观察仍可用。 -->
      <p v-if="!canEdit" class="readonly-hint" role="note">当前活动只读；编辑类快捷键不执行，可选择与观察。</p>
      <section v-for="section in sections" :key="section.id" class="shortcut-section">
        <h3>{{ section.heading }}</h3>
        <dl>
          <div v-for="entry in section.entries" :key="entry.id" class="shortcut-entry">
            <dt>
              <template v-for="(chord, chordIndex) in entry.chords" :key="chord">
                <span v-if="chordIndex" class="chord-alt">或</span>
                <span class="chord">
                  <template v-for="(keyName, keyIndex) in chord.split('+')" :key="keyIndex">
                    <span v-if="keyIndex" class="key-plus">+</span><kbd>{{ keyName }}</kbd>
                  </template>
                </span>
              </template>
              <span v-if="entry.editOnly" class="edit-tag">仅编辑账户</span>
            </dt>
            <dd>{{ entry.detail }}</dd>
          </div>
        </dl>
      </section>
    </div>
    <template #footer>
      <!-- 底部关闭固定在弹窗 footer，不随正文滚动，任何内容高度下都可达。 -->
      <ElButton @click="emit('close')">关闭快捷键说明</ElButton>
    </template>
  </ElDialog>
</template>

<style>
/* 高度链与 VenueReviewVersionsDialog 同一做法：弹窗给定确定高度（上限 100dvh - 40px），
   header/footer 不收缩，body 是唯一滚动区——正文再长也不会裁掉标题或底部关闭按钮，
   不依赖百分比高度或隐藏滚动。append-to-body 后弹窗在组件作用域之外，需用全局类名覆盖。 */
.el-dialog.venue-shortcut-dialog {
  display: flex;
  flex-direction: column;
  height: min(620px, calc(100dvh - 40px));
  max-height: calc(100dvh - 40px);
  margin: auto;
}
.venue-shortcut-dialog .el-dialog__header,
.venue-shortcut-dialog .el-dialog__footer { flex-shrink: 0; }
.venue-shortcut-dialog .el-dialog__body { flex: 1 1 auto; min-height: 0; overflow: auto; }
</style>

<style scoped>
.shortcut-body { color: #24334c; }
.readonly-hint { margin: 0 0 12px; padding: 10px 12px; background: #f4f6fc; border: 1px solid #dbe2ee;
  border-radius: 6px; color: #4054b8; line-height: 1.55; }
.shortcut-section h3 { margin: 0 0 6px; font-size: 13px; font-weight: 600; color: #52617b; }
.shortcut-section + .shortcut-section { margin-top: 14px; }
/* 键名列固定轨道、说明列 minmax(0,1fr)：键帽再长也只是换行，说明文字不会被挤压成窄列。 */
.shortcut-entry { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 4px 14px;
  padding: 8px 0; border-top: 1px solid #e8ecf4; }
.shortcut-entry dt { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-weight: 600; }
.shortcut-entry dd { margin: 0; line-height: 1.55; overflow-wrap: anywhere; }
.chord { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.chord-alt, .key-plus { font-size: 12px; font-weight: 400; color: #52617b; }
kbd { display: inline-block; min-width: 20px; padding: 1px 6px; border: 1px solid #c9d2e0;
  border-bottom-width: 2px; border-radius: 5px; background: #f4f6fc; font-family: inherit;
  font-size: 12px; line-height: 1.5; text-align: center; color: #24334c; }
.edit-tag { padding: 0 5px; border: 1px solid #dbe2ee; border-radius: 4px; font-size: 12px;
  font-weight: 400; color: #52617b; white-space: nowrap; }
@media (max-width: 620px) {
  .shortcut-entry { grid-template-columns: 1fr; }
}
</style>
