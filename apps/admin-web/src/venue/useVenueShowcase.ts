import { ref, type Ref } from 'vue';
import type { EventSummary, ShowcaseCase } from './venue-draft-api';

/**
 * 典型百至万人案例弹窗与切换逻辑：
 * 封装案例目录懒加载、生成草稿以及切换到对应演示活动/草稿的异步状态。
 */
export function useVenueShowcase(options: {
  events: Ref<readonly EventSummary[]>;
  drafts: Ref<readonly { draftId: string }[]>;
  lockedNavigation: Ref<boolean>;
  loadShowcaseCases: () => Promise<readonly ShowcaseCase[]>;
  createShowcaseDraft: (caseKey: string) => Promise<boolean>;
  chooseEvent: (eventId: string) => Promise<void>;
  openDraft: (draftId: string) => Promise<void>;
}) {
  const showcaseDialogOpen = ref(false);
  const showcaseCases = ref<readonly ShowcaseCase[]>([]);
  const showcaseBusy = ref(false);

  async function openShowcaseDialog() {
    showcaseDialogOpen.value = true;
    if (!showcaseCases.value.length) {
      try {
        showcaseCases.value = await options.loadShowcaseCases();
      } catch {
        showcaseCases.value = [];
      }
    }
  }

  async function generateShowcase(item: ShowcaseCase) {
    if (showcaseBusy.value) return;
    showcaseBusy.value = true;
    try {
      const ok = await options.createShowcaseDraft(item.caseKey);
      if (ok) showcaseDialogOpen.value = false;
    } finally {
      showcaseBusy.value = false;
    }
  }

  async function switchToShowcaseEvent(item: ShowcaseCase) {
    if (!options.events.value.some(ev => ev.eventId === item.eventId) || options.lockedNavigation.value) return;
    showcaseDialogOpen.value = false;
    await options.chooseEvent(item.eventId);
    const targetDraft = options.drafts.value[0];
    if (targetDraft) await options.openDraft(targetDraft.draftId);
  }

  return {
    showcaseDialogOpen,
    showcaseCases,
    showcaseBusy,
    openShowcaseDialog,
    generateShowcase,
    switchToShowcaseEvent,
  };
}
