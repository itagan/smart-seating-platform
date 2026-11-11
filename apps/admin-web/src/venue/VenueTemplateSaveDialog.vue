<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import { ElButton, ElInput, ElOption, ElSelect } from "../ep";

/**
 * 模板保存弹窗（纯展示组件）：负责"未预览表单 / 已预览快照"两种形态的呈现与事件上报。
 * 本组件不调用 API、不保存或缓存输入、不显示 mock 结果；数据、网络请求、焦点返回与
 * 挂载/卸载均由父层控制，关闭仅上报 close 事件，真正的取消逻辑在父层执行。
 */
/** "保存方式"下拉中"另存新模板"选项的哨兵值；其余选项值为现有模板的 templateId。 */
const NEW_TEMPLATE = "__new__";

interface TemplateSaveInput { name: string; templateId: string | null }
interface TemplateChoice { templateId: string; name: string; latestVersion: number }
interface TemplateSavePreview {
  name: string; nextVersion: number; sourceRevision: number;
  objectCount: number; seatCount: number; featureCount: number;
}

const props = defineProps<{
  /** input.templateId 为 null 表示另存新模板，否则为所选现有模板；名称与保存方式只存于父层。 */
  input: TemplateSaveInput;
  choices: readonly TemplateChoice[];
  kind: "ROOM" | "TABLE";
  /** 预览快照：存在即进入"已预览"形态，内容是只读事实，不代表已写入模板库。 */
  preview?: TemplateSavePreview;
  busy: boolean;
  phase: "ready" | "conflict" | "unknown";
  error: string;
}>();
const emit = defineEmits<{
  update: [input: TemplateSaveInput];
  preview: []; confirm: []; back: []; close: []; reload: []; retry: [];
}>();

const isRoom = computed(() => props.kind === "ROOM");
/** 冲突时旧输入保留但不可编辑、不可确认，需先重载最新修订再重新预览。 */
const formDisabled = computed(() => props.busy || props.phase === "conflict");
/** 忙碌或结果未知时不可关闭（Esc 与右上角关闭一并禁用）；遮罩点击始终不关闭。 */
const closable = computed(() => !props.busy && props.phase !== "unknown");
const selectedChoice = computed(() => props.choices.find(choice => choice.templateId === props.input.templateId));
/** 名称校验只针对另存新模板；选现有模板时名称来自选择记录，仅校验该模板仍然存在。 */
const nameIssue = computed(() => {
  if (props.input.templateId === null) {
    const length = Array.from(props.input.name.trim()).length;
    if (length < 1) return "请输入新模板名称（1–80 字）。";
    if (length > 80) return "模板名称不能超过 80 字。";
    return "";
  }
  return selectedChoice.value ? "" : "所选模板已不存在，请重新选择保存方式。";
});
const previewHeading = ref<HTMLHeadingElement>();
const formPanel = ref<HTMLFormElement>();

// 表单与预览快照互斥：切换形态后移动焦点，避免键盘用户停留在刚消失/刚出现的控件之外。
watch(() => props.preview, async (next, previous) => {
  if (next === previous) return;
  await nextTick();
  if (next) previewHeading.value?.focus();
  else if (previous) formPanel.value?.querySelector<HTMLElement>("input")?.focus();
});

/**
 * 参数更新：切回"另存新模板"时名称置空由用户重新输入；选择现有模板时输出选择记录中的
 * name 并锁定（不读取任何界面残留名称），保证提交的名称与所选模板始终一致。
 */
function updateTarget(templateId: string) {
  if (templateId === NEW_TEMPLATE) { emit("update", { name: "", templateId: null }); return; }
  const choice = props.choices.find(item => item.templateId === templateId);
  if (choice) emit("update", { name: choice.name, templateId: choice.templateId });
}

/** 名称仅在"另存新模板"分支可编辑；现有模板名称锁定，禁用输入不会触发本函数。 */
function updateName(name: string) {
  if (props.input.templateId === null) emit("update", { ...props.input, name });
}

/** 名称为空/超限、所选模板缺失或处于冲突/忙碌时不可发起预览；其余边界由父层校验。 */
function submitPreview() {
  if (formDisabled.value || nameIssue.value) return;
  emit("preview");
}
</script>

<template>
  <ElDialog :model-value="true" :title="isRoom ? '保存场馆模板' : '保存桌型模板'"
            width="min(520px, calc(100vw - 40px))" align-center append-to-body
            :close-on-click-modal="false" :close-on-press-escape="closable" :show-close="closable"
            @update:model-value="value => { if (!value) emit('close'); }">
    <div class="save-body">
      <p class="intro">仅从已确认的草稿读取内容；保存为模板后，既有实例不会自动变化。</p>
      <form v-if="!preview" ref="formPanel" class="save-form" @submit.prevent="submitPreview">
        <div class="field">
          <label for="template-save-target">保存方式</label>
          <ElSelect id="template-save-target" :model-value="input.templateId ?? NEW_TEMPLATE"
                    :disabled="formDisabled" @change="updateTarget">
            <ElOption label="另存新模板" :value="NEW_TEMPLATE" />
            <ElOption v-for="choice in choices" :key="choice.templateId"
                      :label="choice.name + ' · v' + choice.latestVersion + '（保存新版）'"
                      :value="choice.templateId" />
            <!-- 输入仍指向已不存在的模板时保留占位项，让锁定名称有明确来源并阻断提交。 -->
            <ElOption v-if="input.templateId !== null && !selectedChoice" label="所选模板已不存在"
                      :value="input.templateId" disabled />
          </ElSelect>
        </div>
        <div class="field">
          <label for="template-save-name">模板名称</label>
          <ElInput v-if="input.templateId === null" id="template-save-name" :model-value="input.name"
                   :disabled="formDisabled"
                   @update:model-value="updateName" />
          <ElInput v-else id="template-save-name" :model-value="input.name" disabled />
          <p class="hint">{{ input.templateId === null ? '作为新模板的名称，1–80 字。' : '沿用所选模板名称，为它追加新的不可变版本。' }}</p>
        </div>
        <p v-if="nameIssue" class="issue" role="status">{{ nameIssue }}</p>
        <ElButton native-type="submit" type="primary" :disabled="formDisabled || !!nameIssue">
          {{ busy ? '正在生成预览…' : '预览保存' }}
        </ElButton>
      </form>
      <section v-else class="preview-panel" aria-label="模板保存预览">
        <header>
          <h3 ref="previewHeading" tabindex="-1">保存预览</h3>
          <span class="badge">未保存</span>
        </header>
        <dl>
          <div><dt>名称</dt><dd>{{ preview.name }}</dd></div>
          <div><dt>将生成版本</dt><dd>v{{ preview.nextVersion }}</dd></div>
          <div><dt>来源修订</dt><dd>r{{ preview.sourceRevision }}</dd></div>
          <div><dt>内容规模</dt><dd>物品 {{ preview.objectCount }} · 业务席位 {{ preview.seatCount }} · 空间要素 {{ preview.featureCount }}</dd></div>
        </dl>
        <p class="hint">以上为预览快照，尚未写入模板库；确认后才生成不可变版本，旧版本保持不变。</p>
        <p v-if="kind === 'ROOM'" class="hint">空间要素由活动单独维护，不保存到新场馆模板。</p>
      </section>
      <p v-if="error" class="issue" role="alert">{{ error }}</p>
      <ElButton v-if="phase === 'conflict'" :disabled="busy" @click="emit('reload')">加载最新修订并保留输入</ElButton>
      <ElButton v-if="phase === 'unknown'" :disabled="busy" @click="emit('retry')">使用原请求重试</ElButton>
    </div>
    <template #footer>
      <template v-if="preview">
        <!-- 结果未知时只能等待或重试，禁用返回与关闭，避免丢弃尚未确认成败的请求。 -->
        <ElButton :disabled="busy || phase === 'unknown'" @click="emit('back')">返回编辑</ElButton>
        <ElButton type="primary" :disabled="busy || phase !== 'ready'" @click="emit('confirm')">
          {{ busy ? '正在保存…' : '确认保存模板' }}
        </ElButton>
      </template>
      <ElButton v-else :disabled="!closable" @click="emit('close')">取消</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
/* 弹窗经 append-to-body 悬浮呈现，不改变主画布布局；内容超出笔记本 720px 高度时内部滚动。 */
.save-body { color:#24334c; display:grid; gap:12px; max-height:calc(100dvh - 190px); overflow:auto; padding:0 2px 3px; }
.intro, .hint, .issue { margin:0; }
.intro, .hint { color:#52617b; }
.save-form { display:grid; gap:12px; }
.field { display:grid; gap:5px; min-width:0; }
.issue { color:#a32623; }
.preview-panel { display:grid; gap:10px; border:1px solid #dbe3ef; border-radius:8px; padding:12px; background:#f7f9fd; }
.preview-panel header { display:flex; justify-content:space-between; align-items:center; gap:8px; }
.preview-panel h3 { margin:0; font-size:15px; }
.badge { border:1px solid #d8b060; background:#fdf3e3; color:#8a5a00; border-radius:999px; padding:1px 10px; font-size:12px; white-space:nowrap; }
.preview-panel dl { margin:0; display:grid; gap:4px; }
.preview-panel dl div { display:grid; grid-template-columns:5.5em minmax(0,1fr); gap:6px; }
.preview-panel dt { color:#52617b; }
.preview-panel dd { margin:0; overflow-wrap:anywhere; }
</style>
