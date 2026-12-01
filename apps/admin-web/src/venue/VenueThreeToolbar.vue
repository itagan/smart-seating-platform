<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElOption, ElSelect } from "../ep";
import type { ThreeTheme } from "./venue-three-environment";

/**
 * 3D 观察工具栏（纯展示 + 事件转发）。
 * 契约边界：所有状态（视角、画质、近墙、席号显隐）都由父组件持有并经 props 回显，
 * 本组件不调 API、不缓存状态副本、不写场景；每次用户动作只 emit 一次意图，
 * 由父组件决定是否以及何时生效，避免出现第二套业务事实。
 * 视角语义与 RoomView3D 的观察定位一一对应：全场=框住整个房间、舞台=聚焦舞台对象、
 * 所选对象=定位当前选择、入口人眼=入口要素位置 1.6 米高度朝舞台方向（无入口用示意位置）。
 */

/** 与 RoomView3D 的 ViewMode 对齐：free 表示用户已自由拖动相机，只由相机侧产生。 */
type ToolbarView = "room" | "stage" | "selected" | "eye" | "free";
/** 工具栏只允许请求前四种定位；free 不在 emit 范围内，防止工具栏“宣布”自由视角。 */
type ViewRequest = Exclude<ToolbarView, "free">;
/** 画质档位：标准/低配。低配只降渲染（1x 像素、不渲染席号标签），不改业务事实。 */
type ToolbarQuality = "standard" | "low";

// 仅回显、不持有：以下 props 全部由父组件拥有，本组件不写本地副本。
const props = defineProps<{
  /** 机位与观察偏好分行展示；父层继续持有同一份相机和显示状态。 */
  part: "camera" | "preferences";
  /** 当前画质档位：仅回显；切换通过 quality 事件交由父组件落状态。 */
  quality: ToolbarQuality;
  /** 正式工作台使用快捷切换；固定评审维持明确档位选择。 */
  qualityToggle?: boolean;
  /** 是否已隐藏近侧墙：显示偏好，不是场景事实。 */
  hideNearWall: boolean;
  /** 是否已隐藏席号标签：仅标准画质有效；低配一律不渲染席号，按钮禁用。 */
  hideSeatLabels: boolean;
  /** 3D 观察氛围主题：纯前端显示偏好，不影响业务事实。 */
  theme?: ThreeTheme;
  /** 当前观察定位；为 free 时四个定位按钮都不处于按下态。 */
  view: ToolbarView;
  /** 场景中是否存在舞台对象：无舞台时“舞台”按钮禁用并说明原因。 */
  hasStage: boolean;
  /** 是否存在可定位的所选对象：无选择时“所选对象”按钮禁用并说明原因。 */
  hasSelection: boolean;
  /** 是否存在入口要素：决定人眼按钮文案（入口人眼/示意人眼），两种都可点击。 */
  hasEntrance: boolean;
  /** 全局禁用：禁用一切改变观察状态的动作，回显与只读说明不受影响。 */
  disabled: boolean;
  /** 浏览器报告的渲染后端原文：仅在说明中展示，不据此做设备资格或性能宣称。 */
  backend: string;
  /** 当前可见观察对象与浏览器报告的后端提示，仅工作台显示。 */
  selectionLabel?: string;
  softwareBackend?: boolean;
}>();

/**
 * 观察摘要保留在固定工具行；只在标准画质且识别到软件后端时提示低配入口。
 */
const observationHint = computed(() => [
  "观察只读 · 拖动移动相机",
  props.softwareBackend && props.quality === "standard" ? "软件后端，建议低配" : "",
  props.selectionLabel,
].filter(Boolean).join(" · "));

const emit = defineEmits<{
  /** 请求切换观察定位；不携带 free，自由视角只能来自相机拖动。 */
  view: [value: ViewRequest];
  /** 请求切换画质档位；仅影响本机渲染负载，不触发检查或修订。 */
  quality: [value: ToolbarQuality];
  /** 请求翻转近墙显示；不带目标值，父组件持有唯一状态源。 */
  wall: [];
  /** 请求翻转席号标签显示；仅标准画质可达。 */
  labels: [];
  /** 请求切换 3D 观察氛围主题；仅影响本机显示，不写草稿。 */
  theme: [value: ThreeTheme];
}>();

/**
 * Esc 关闭说明浮层并把焦点还给 summary：键盘用户不因浮层关闭而丢失位置。
 * .stop 防止 Esc 冒泡到外层工作台的“取消编辑”快捷键——关说明绝不能顺带取消候选。
 */
const observeDetails = ref<HTMLDetailsElement>();
function closeDetails() {
  if (!observeDetails.value) return;
  observeDetails.value.open = false;
  observeDetails.value.querySelector("summary")?.focus();
}
</script>

<template>
  <!-- 单行 flex、gap 4、nowrap：父层另放 2D/3D 切换，本栏在任何回显/禁用/展开状态下
       都不换行、不改变高度，画布尺寸因此稳定。说明浮层绝对定位，展开也不挤画布。 -->
  <div v-if="part === 'camera'" class="venue-three-toolbar view-actions" role="group" aria-label="3D观察定位">
      <ElButton :aria-pressed="view === 'room'" :disabled="disabled" title="框住整个房间" @click="emit('view', 'room')">全场</ElButton>
      <ElButton :aria-pressed="view === 'stage'" :disabled="disabled || !hasStage"
                :title="hasStage ? '聚焦舞台对象' : '场景中没有舞台，无法聚焦舞台'" @click="emit('view', 'stage')">舞台</ElButton>
      <ElButton :aria-pressed="view === 'selected'" :disabled="disabled || !hasSelection"
                :title="hasSelection ? '定位当前所选对象' : '当前没有可定位的所选对象'" @click="emit('view', 'selected')">所选对象</ElButton>
      <ElButton :aria-pressed="view === 'eye'" :disabled="disabled"
                :title="hasEntrance ? '从入口位置以人眼高度朝舞台方向观察' : '未配置入口：使用示意人眼位置观察'"
                @click="emit('view', 'eye')">{{ hasEntrance ? '入口人眼' : '示意人眼' }}</ElButton>
  </div>
  <div v-else class="venue-three-toolbar" role="group" aria-label="3D观察工具">
    <ElButton :aria-pressed="hideNearWall" :disabled="disabled"
              title="仅改变近侧墙面显示；不删除空间要素或检查事实" @click="emit('wall')">
      {{ hideNearWall ? '显示全部墙面' : '隐藏近侧墙' }}
    </ElButton>
    <!-- 画质下拉固定 84px：受控回显 props.quality，change 只上报所选档位，
         不在本地保存副本；父组件负责实际降级与席号联动。 -->
    <ElButton v-if="qualityToggle" :disabled="disabled" :title="quality === 'low' ? '当前为低配画质' : '当前为标准画质'"
              @click="emit('quality', quality === 'low' ? 'standard' : 'low')">
      {{ quality === 'low' ? '切换标准' : '切换低配' }}
    </ElButton>
    <ElSelect v-else class="quality-select" aria-label="3D画质" :model-value="quality" :disabled="disabled"
              @change="value => emit('quality', value)">
      <ElOption value="standard" label="标准" />
      <ElOption value="low" label="低配" />
    </ElSelect>
    <ElSelect class="theme-select" aria-label="3D氛围主题" :model-value="theme ?? 'daylight'" :disabled="disabled"
              @change="value => emit('theme', value)">
      <ElOption value="daylight" label="日间明亮" />
      <ElOption value="conference" label="深蓝会务" />
      <ElOption value="banquet" label="暖色宴会" />
    </ElSelect>
    <ElButton :aria-pressed="hideSeatLabels" :disabled="disabled || quality === 'low'"
              :title="quality === 'low' ? '低配画质不渲染席号标签；切回标准后可隐藏或显示' : '仅改变席号标签显示；业务席位不变'"
              @click="emit('labels')">
      {{ hideSeatLabels ? '显示席号' : '隐藏席号' }}
    </ElButton>
    <span class="observe-hint" :title="observationHint">{{ observationHint }}</span>
    <!-- 只读说明：默认折叠，展开为浮层；内容不承载任何动作或资格/性能宣称。
         disabled 只禁用动作，帮助说明始终可读。 -->
    <details ref="observeDetails" class="three-notes" @keydown.esc.stop.prevent="closeDetails">
      <summary>观察状态与操作说明</summary>
      <div class="three-notes-body">
        <p class="backend-line">浏览器报告的渲染后端（原文）：{{ backend }}</p>
        <p>软件渲染或未知后端都不等于设备资格通过；此处不做设备资格或持续性能宣称。</p>
        <p>相机仅用于观察：拖动环视、滚轮缩放；点选只同步选择身份，不改变布局。</p>
        <p>画质与近墙显隐只影响显示，不改变场景修订、业务席位或空间检查结果；低配不渲染席号标签。</p>
      </div>
    </details>
  </div>
</template>

<style scoped>
/* 白面板 + 细边框，继承全局系统中文字体；目标 1280×720 与 1440×900：
   六个紧凑按钮 + 84px 下拉 + 说明入口合计约 560px，在约 600px 的可用宽度内单行容纳。 */
.venue-three-toolbar {
  position: relative; /* 说明浮层的定位锚点 */
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
  padding: 4px 8px;
  box-sizing: border-box;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid #dce5f2;
  border-radius: 10px;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
  font-size: 12px;
}
.view-actions {
  display: flex;
  flex-wrap: nowrap;
  gap: 4px;
  flex-shrink: 0;
}
/* 紧凑 30px 工具：统一高度与圆角，禁止被压缩换行。 */
.venue-three-toolbar :deep(.el-button) {
  flex-shrink: 0;
  height: 30px;
  padding: 0 8px;
  border-radius: 8px;
  font-size: 12px;
}
/* 相邻按钮间距统一交给外层 gap，关闭 Element Plus 的默认兄弟外边距。 */
.venue-three-toolbar :deep(.el-button + .el-button) { margin-left: 0; }
.quality-select { width: 84px; flex-shrink: 0; }
.theme-select { width: 108px; flex-shrink: 0; }
.observe-hint { flex:1 1 180px; min-width:0; overflow:hidden; text-overflow:ellipsis; color:#52617b; font-size:11px; white-space:nowrap; }
.three-notes { position:relative; flex-shrink:0; margin-left:auto; }
/* 保留默认 list-item 显示以维持展开三角；inside 让标记不悬出到 flex 间隙中。 */
.three-notes summary {
  min-height: 30px;
  box-sizing: border-box;
  padding: 5px 6px;
  border-radius: 8px;
  color: #415372;
  font-size: 11.5px;
  cursor: pointer;
  list-style-position: inside;
  white-space: nowrap;
}
.three-notes summary:hover { background: #edf3ff; }
/* 与全局焦点样式一致：键盘聚焦说明入口时可见。 */
.three-notes summary:focus-visible { outline: 3px solid #85b4ff; outline-offset: 2px; }
/* 展开浮层锚定在 summary 正下方并向左伸展：summary 始终留在工具行内，
   展开不占流、不改变画布高度；最大 360×220，超出部分内部滚动。 */
.three-notes-body {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 20;
  width: max-content;
  max-width: 360px;
  max-height: 220px;
  overflow: auto;
  padding: 10px 12px;
  box-sizing: border-box;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(10px);
  border: 1px solid #dce5f2;
  border-radius: 12px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
}
.three-notes-body p {
  margin: 0 0 6px;
  color: #415372;
  font-size: 12px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.three-notes-body p:last-child { margin-bottom: 0; }
/* 后端原文可能是很长的硬件串：逐字换行完整可读，不截断也不撑破浮层。 */
.three-notes-body .backend-line { color: #17233d; }
</style>
