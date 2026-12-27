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

  const spatialSummary = computed(() =>
    !options.spatial.report.value
      ? '尚未检查'
      : options.spatial.stale.value
        ? '上次报告已过期，请重检'
        : '已完成基础排布检查（现场项待核验）',
  );

  /**
   * 状态条上的短文案：完整说明保留在 aria-label 与 title，视觉上不再被固定宽度截断。
   * 文案只描述报告状态，不暗示“通过”，避免把受限检查说成场地认证。
   */
  const spatialBadge = computed(() =>
    !options.spatial.report.value
      ? '尚未检查'
      : options.spatial.stale.value
        ? '已过期·请重检'
        : '基础无碰撞·当前',
  );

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
    } else if (entity) {
      options.changeLayer(entityDisplayLayer(entity), true);
      options.selectObject(entity.entityId);
    }
    await nextTick();
    document.querySelector<HTMLElement>('.room-canvas')?.focus({ preventScroll: true });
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
