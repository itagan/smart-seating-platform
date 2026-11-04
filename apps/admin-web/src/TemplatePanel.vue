<script setup lang="ts">
import { configurationLabel } from "./table-configuration";
import { ElSelect, ElOption } from "./ep";
import { computed, ref, watch } from "vue";
import {
  bindingSummary,
  describeOverrides,
  type TemplateWorkspace,
  type TemplateIntent,
} from "./template-core";
import type { RoomState } from "./room-core";
const props = defineProps<{
  workspace: TemplateWorkspace;
  state: RoomState;
  selected: string;
  busy: boolean;
  canEdit: boolean;
}>();
const emit = defineEmits<{ preview: [TemplateIntent]; protect: [string] }>();
const selectedVersion = ref(""),
  bindingId = ref(""),
  templateName = ref("会场布局模板"),
  saveKind = ref<"VENUE" | "TABLE">("VENUE"),
  activityName = ref("模板活动 B"),
  x = ref(5),
  z = ref(5);
const version = computed(() =>
  props.workspace.templates.find((v) => v.versionId === selectedVersion.value),
);
const binding = computed(() =>
  props.state.bindings.find((b) => b.id === bindingId.value),
);
const tableSelected = computed(() =>
  ["圆桌", "长桌", "U 型", "课桌式", "剧院式"].includes(
    props.state.objects.find((o) => o.entityId === props.selected)?.entity
      ?.kind || "",
  ),
);
const sourceName = (id: string) =>
  props.workspace.templates.find((v) => v.versionId === id)?.name || "来源缺失";
watch(
  () => props.workspace.templates.at(-1)?.versionId,
  (id) => {
    if (id) selectedVersion.value = id;
  },
  { immediate: true },
);
watch(version, (v) => {
  if (v) templateName.value = v.name;
});
watch(
  () => [props.state.bindings, props.selected],
  () => {
    const chosen = props.state.bindings.find((b) =>
      b.keys.some((key) => b.itemIds[key] === props.selected),
    );
    if (chosen) bindingId.value = chosen.id;
    else if (!props.state.bindings.some((b) => b.id === bindingId.value))
      bindingId.value = props.state.bindings[0]?.id || "";
  },
  { immediate: true },
);
function save(existing: boolean) {
  const kind = existing ? version.value!.kind : saveKind.value,
    templateId = existing ? version.value!.templateId : crypto.randomUUID();
  emit("preview", {
    type: "SaveTemplate",
    templateId,
    versionId: crypto.randomUUID(),
    expectedVersion: existing
      ? Math.max(
          ...props.workspace.templates
            .filter((v) => v.templateId === templateId)
            .map((v) => v.version),
        )
      : 0,
    kind,
    name: templateName.value,
    entityId: props.selected,
  });
}
function create() {
  if (!version.value) return;
  emit("preview", {
    type: "CreateActivity",
    versionId: version.value.versionId,
    activityIdNew: crypto.randomUUID(),
    roomId: crypto.randomUUID(),
    entityIds: Object.fromEntries(
      version.value.items.map((i) => [i.key, crypto.randomUUID()]),
    ),
    name: activityName.value,
  });
}
function place() {
  if (version.value)
    emit("preview", {
      type: "PlaceTable",
      versionId: version.value.versionId,
      entityId: crypto.randomUUID(),
      x: x.value,
      z: z.value,
    });
}
function upgrade() {
  if (!version.value || !binding.value) return;
  emit("preview", {
    type: "UpgradeTemplate",
    bindingId: binding.value.id,
    versionId: version.value.versionId,
    entityIds: Object.fromEntries(
      version.value.items
        .filter(
          (i) =>
            !binding.value!.itemIds[i.key] &&
            !(
              binding.value!.scope === "VENUE" &&
              props.state.objects.some((o) => o.entityId === i.key)
            ),
        )
        .map((i) => [i.key, crypto.randomUUID()]),
    ),
  });
}
</script>
<template>
  <aside id="room-templates" class="template-panel" aria-label="会话内模板库">
    <h3>模板库 <span>仅本次会话</span></h3>
    <p>刷新清空。保存已确认配置，不包含未确认预览、人员、分配、锁定或权限。</p>
    <details :open="!workspace.templates.length">
      <summary>保存当前配置</summary>
      <fieldset :disabled="busy || !canEdit">
        <label
          >新模板类别<ElSelect aria-label="新模板类别" v-model="saveKind">
            <ElOption value="VENUE" label="场馆布局" />
            <ElOption value="TABLE" label="桌型配置" />
          </ElSelect></label
        ><label
          >模板名称<input
            aria-label="模板名称"
            v-model="templateName"
            maxlength="80"
        /></label>
        <p v-if="saveKind === 'TABLE'">
          先在对象编排或2D/3D选中一个桌组；圆桌/长桌保存尺寸、边席数和编号；其他桌型保持固定。名称与朝向一并保存，放置位置另填。
        </p>
        <button
          class="primary full"
          :disabled="!state.room || (saveKind === 'TABLE' && !tableSelected)"
          @click="save(false)"
        >
          预览另存为新模板</button
        ><button
          class="full"
          :disabled="
            !version ||
            !state.room ||
            (version.kind === 'TABLE' && !tableSelected)
          "
          @click="save(true)"
        >
          预览保存所选模板新版本
        </button>
      </fieldset>
    </details>
    <h3>固定版本 · {{ workspace.templates.length }}</h3>
    <label
      >选择模板版本<ElSelect
        aria-label="模板版本"
        v-model="selectedVersion"
        :disabled="busy"
      >
        <ElOption value="" label="请选择固定版本" />
        <ElOption
          v-for="v in workspace.templates"
          :key="v.versionId"
          :value="v.versionId"
          :label="`${v.kind === 'VENUE' ? '场馆' : '桌型'} · ${v.name} · v${v.version}`"
        />
      </ElSelect></label
    >
    <p v-if="!workspace.templates.length">
      暂无模板。先确认房间或桌组，再保存第一个版本。
    </p>
    <template v-if="version"
      ><p>
        {{ version.name }} · 固定 v{{ version.version }} ·
        {{ version.items.length }} 对象
      </p>
      <p v-if="version.room">
        {{ version.room.width }} × {{ version.room.depth }} ×
        {{ version.room.height }} 米 ·
        {{ version.room.source === "SYNTHETIC" ? "合成尺寸" : "尺寸待核验" }}
      </p>
      <fieldset :disabled="busy || !canEdit">
        <template v-if="version.kind === 'VENUE'"
          ><label
            >新活动名称<input
              aria-label="新活动名称"
              v-model="activityName"
              maxlength="80" /></label
          ><button class="primary full" @click="create">
            预览从模板新建活动
          </button>
          <p>保留当前活动，新实例使用新身份，人员分配为0。</p></template
        ><template v-else
          ><label
            >放置 X（米）<input
              aria-label="模板桌组 X"
              type="number"
              step=".1"
              v-model.number="x" /></label
          ><label
            >放置 Z（米）<input
              aria-label="模板桌组 Z"
              type="number"
              step=".1"
              v-model.number="z" /></label
          ><button class="primary full" :disabled="!state.room" @click="place">
            预览放置桌型模板
          </button></template
        >
      </fieldset>
      <details>
        <summary>只读版本内容</summary>
        <p v-for="item in version.items" :key="item.key">
          {{ item.name }} · {{ item.kind }} · X{{ item.x }} / Z{{ item.z }} ·
          {{ Number(((item.rotationY * 180) / Math.PI).toFixed(1)) }}°<br />{{
            item.presetVersionId
          }}<br />{{ item.tableConfiguration ? configurationLabel(item.tableConfiguration) : '旧版/其他类型固定预设' }}
        </p>
      </details></template
    >
    <h3>实例来源与覆盖</h3>
    <p v-if="!state.bindings.length">
      当前配置未绑定模板。保存不会自动改变当前来源；从模板创建实例后可管理覆盖。
    </p>
    <template v-else
      ><label
        >操作来源<ElSelect
          aria-label="实例模板来源"
          v-model="bindingId"
          :disabled="busy"
        >
          <ElOption
            v-for="b in state.bindings"
            :key="b.id"
            :value="b.id"
            :label="`${sourceName(b.versionId)} · ${bindingSummary(b)}${b.scope === 'TABLE' ? ` · ${state.objects.find(o => o.entityId === b.itemIds[b.keys[0]])?.entity?.name || '已删除实例'}（${b.itemIds[b.keys[0]]?.slice(0, 6)}）` : ''}`"
          />
        </ElSelect></label
      >
      <template v-if="binding"
        ><p>
          {{ sourceName(binding.versionId) }} · 固定来源 v{{
            binding.version
          }}。覆盖优先，不自动跟随最新版本。
        </p>
        <details>
          <summary>查看局部覆盖</summary>
          <p
            v-if="
              !Object.keys(binding.overrides.room).length &&
              !Object.keys(binding.overrides.items).length
            "
          >
            暂无覆盖。
          </p>
          <p v-for="line in describeOverrides(binding, state)" :key="line">
            {{ line }}
          </p>
        </details>
        <button
          class="full"
          :disabled="busy || !canEdit"
          @click="
            emit('preview', { type: 'ResetOverrides', bindingId: binding.id })
          "
        >
          预览重置当前来源覆盖</button
        ><button
          class="full"
          :disabled="
            busy ||
            !canEdit ||
            !version ||
            version.templateId !== binding.templateId ||
            version.version <= binding.version
          "
          @click="upgrade"
        >
          预览升级到所选版本
        </button>
        <p>
          升级保留覆盖和本地新增对象；删除有覆盖对象需先重置，删除占用/锁定对象仍被阻断。
        </p>
        <details>
          <summary>保护验证样例（本地）</summary>
          <p>
            为当前来源的一席添加合成人员与锁定，用于验证危险升级。不是名单/排座功能；需重置全部样例清除。
          </p>
          <button
            class="full"
            :disabled="busy || !canEdit || !!state.assignments.length"
            @click="emit('protect', binding.id)"
          >
            载入来源席位保护样例
          </button>
        </details>
      </template></template
    >
    <p v-if="!canEdit">当前为只读演示，可浏览固定版本，不能保存或应用。</p>
  </aside>
</template>
<style scoped>
.template-panel {
  padding: 12px;
  overflow: auto;
  border-right: 1px solid #dde5ef;
  min-height: 0;
  font-size: 12px;
}
.template-panel h3 {
  font-size: 14px;
  margin: 16px 0 8px;
}
.template-panel h3:first-child {
  margin-top: 4px;
}
.template-panel h3 span {
  font-size: 11px;
  font-weight: 400;
  color: #56647a;
}
.template-panel p {
  line-height: 1.65;
  color: #56647a;
  overflow-wrap: anywhere;
  margin: 8px 0;
}
.template-panel fieldset {
  border: 0;
  padding: 0;
  margin: 10px 0;
}
.template-panel label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 10px 0;
}
.template-panel input,
.template-panel select {
  min-width: 0;
  width: 100%;
  padding: 6px 8px;
  min-height: 32px;
  font-size: 12px;
}
.template-panel button {
  font-size: 12px;
  min-height: 32px;
  margin: 4px 0;
}
.template-panel summary {
  cursor: pointer;
  line-height: 1.7;
}
.template-panel details {
  margin: 10px 0;
}
@media (max-width: 760px) {
  .template-panel {
    max-height: 520px;
    border-right: 0;
    border-bottom: 1px solid #dde5ef;
  }
}
</style>
