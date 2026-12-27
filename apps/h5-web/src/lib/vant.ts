/**
 * Vant 4.10.2 按需组件导出入口（移动端 H5 统一 UI 组件库）。
 * 统一导入官方基础样式，配合 App.vue 的 VanConfigProvider 自动适配浅色/深色主题。
 */
import "vant/lib/index.css";
import {
  ActionSheet as VanActionSheet,
  Button as VanButton,
  Cell as VanCell,
  CellGroup as VanCellGroup,
  ConfigProvider as VanConfigProvider,
  Dialog as VanDialog,
  Empty as VanEmpty,
  Field as VanField,
  Icon as VanIcon,
  NoticeBar as VanNoticeBar,
  Popup as VanPopup,
  Search as VanSearch,
  Tab as VanTab,
  Tabs as VanTabs,
  Tag as VanTag,
} from "vant";

export {
  VanActionSheet,
  VanButton,
  VanCell,
  VanCellGroup,
  VanConfigProvider,
  VanDialog,
  VanEmpty,
  VanField,
  VanIcon,
  VanNoticeBar,
  VanPopup,
  VanSearch,
  VanTab,
  VanTabs,
  VanTag,
};
