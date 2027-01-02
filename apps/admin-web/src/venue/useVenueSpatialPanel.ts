import { computed, nextTick, ref, type Ref } from 'vue';
import type { DraftState, VenueEntity } from './venue-draft-api';
import type { FeatureKind } from './venue-features';
import { entityDisplayLayer } from './venue-display-state';
import type { SpaceReport, SpatialIssue } from './venue-spatial-review';
import type { VenueLayer } from '../venue-layers';

type SpaceFeatureItem = DraftState['document']['features'][number];

/**
 * 空间检查报告弹窗、问题定位与焦点恢复逻辑：
 * 状态栏与会场管理共享报告；关闭时把焦点还给本次触发者，
 * 若窗口变化让入口隐藏，则回退到工作区标题并保留原选择与画布。
 */
export function useVenueSpatialPanel(options: {
  spatial: {
    report: Readonly<Ref<SpaceReport | undefined>>;
    stale: Readonly<Ref<boolean>>;
    load: () => Promise<void>;
  };
  candidate: Readonly<Ref<unknown>>;
  state: Readonly<Ref<DraftState | undefined>>;
  getEntities: () => readonly VenueEntity[];
  getSceneManagement: () => HTMLElement | undefined;
  getWorkspaceHeading: () => HTMLElement | undefined;
  show2d: () => void;
  openInspector?: () => void;
  focusIssueTarget?: (target: { entityId?: string; feature?: SpaceFeatureItem }) => void;
  setPanelsForSpaces: () => void;
  toggleFeatureLayer: (kind: FeatureKind, value: boolean) => void;
  selectFeature: (featureId?: string) => void;
  changeLayer: (layer: VenueLayer, value: boolean) => void;
  selectObject: (entityId: string) => void;
  startFeature: (create: boolean) => Promise<void>;
  getFeatureMode: () => string | undefined;
  setFeatureKind: (kind: FeatureKind) => void;
}) {
  const reportView = ref(false);
  const locatedIssueId = ref<string>();
  let reportTrigger: HTMLElement | undefined;

  const spatialMarkers = computed(() =>
    options.candidate.value
      ? []
      : options.spatial.report.value?.issues.filter(i => i.status !== 'PASS' && i.x !== null && i.z !== null) ?? [],
  );

  const issueCounts = computed(() => {
    const issues = options.spatial.report.value?.issues ?? [];
    let failCount = 0;
    let unknownCount = 0;
    for (const item of issues) {
      if (item.status === 'FAIL') failCount += 1;
      else if (item.status === 'UNKNOWN') unknownCount += 1;
    }
    return { failCount, unknownCount };
  });

  const spatialSummary = computed(() => {
    if (!options.spatial.report.value) return '尚未检查';
    if (options.spatial.stale.value) return '上次报告已过期，请重检';
    const { failCount, unknownCount } = issueCounts.value;
    if (failCount > 0) return `发现 ${failCount} 项空间问题待处理`;
    if (unknownCount > 0) return `受限检查完成（${unknownCount} 项未知待现场核验）`;
    return '已完成受限基础检查（现场项待核验）';
  });

  /**
   * 状态条上的短文案：完整说明保留在 aria-label 与 title，视觉上不再被固定宽度截断。
   * 严格按报告 FAIL / UNKNOWN 如实表达，避免把受限检查或存在未知项说成“无碰撞”。
   */
  const spatialBadge = computed(() => {
    if (!options.spatial.report.value) return '尚未检查';
    if (options.spatial.stale.value) return '已过期·请重检';
    const { failCount, unknownCount } = issueCounts.value;
    if (failCount > 0) return `有 ${failCount} 项问题`;
    if (unknownCount > 0) return `${unknownCount} 项未知·待核验`;
    return '受限检查·当前';
  });

  async function openReport(click: MouseEvent) {
    reportTrigger = click.currentTarget instanceof HTMLElement ? click.currentTarget : undefined;
    reportView.value = true;
    await options.spatial.load();
  }

  async function closeReport() {
    reportView.value = false;
    await nextTick();
    const menu = options.getSceneManagement();
    const menuSummary = menu?.querySelector('summary') as HTMLElement | null | undefined;
    const target = reportTrigger?.getClientRects().length
      ? reportTrigger
      : reportTrigger && menuSummary && menu?.contains(reportTrigger)
        ? menuSummary
        : options.getWorkspaceHeading();
    reportTrigger = undefined;
    target?.focus({ preventScroll: true });
  }

  /**
   * 报告定位先恢复目标分类，再按稳定引用选择；不改变报告或场景修订。
   */
  async function locateIssue(issue: SpatialIssue) {
    options.show2d();
    reportView.value = false;
    locatedIssueId.value = issue.issueId;
    const entity = options.getEntities().find(item => issue.objectIds.includes(item.entityId));
    // 报告引用按“主目标、关联障碍”排列，不能被当前空间列表的顺序抢走定位。
    const feature = issue.featureIds
      .map(id => options.state.value?.document.features.find((item: SpaceFeatureItem) => item.featureId === id))
      .find(item => !!item);
    if (feature && (issue.checkId === 'SP03' || !entity)) {
      options.setPanelsForSpaces();
      options.toggleFeatureLayer(feature.kind, true);
      options.selectFeature(feature.featureId);
      options.openInspector?.();
      await nextTick();
      options.focusIssueTarget?.({ feature });
    } else if (entity) {
      options.changeLayer(entityDisplayLayer(entity), true);
      options.selectObject(entity.entityId);
      options.openInspector?.();
      await nextTick();
      options.focusIssueTarget?.({ entityId: entity.entityId });
    }
    await nextTick();
    document.querySelector<HTMLElement>('.inspector .object-title, .pixi-surface')?.focus({ preventScroll: true });
  }

  async function inputForReport(kind: FeatureKind) {
    reportView.value = false;
    options.setPanelsForSpaces();
    await options.startFeature(true);
    if (options.getFeatureMode() === 'create') {
      options.setFeatureKind(kind);
    }
  }

  return {
    reportView,
    locatedIssueId,
    spatialMarkers,
    spatialSummary,
    spatialBadge,
    openReport,
    closeReport,
    locateIssue,
    inputForReport,
  };
}
