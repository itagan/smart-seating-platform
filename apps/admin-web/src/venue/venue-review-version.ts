import type { DraftState } from './venue-draft-api';
import type { SpaceReport } from './venue-spatial-review';

/** 序号、业务修订、文档版本各有独立语义；旧评审只读取固定文档，不与当前草稿混合。 */
export type ReviewSummary = Readonly<{
  reviewId: string; version: number; name: string; baseRevision: number; createdAt: string; createdBy: string;
  documentHash: string; objectCount: number; seatCount: number; featureCount: number;
}>;
export type ReviewDetail = Readonly<{
  summary: ReviewSummary;
  snapshot: { formatVersion: 1; document: DraftState['document']; spaceReport: SpaceReport | null };
}>;
export type ReviewReply = Readonly<{ currentRevision: number; version: ReviewDetail }>;
export type ReviewPage = Readonly<{ items: readonly ReviewSummary[]; nextBeforeVersion: number | null }>;
export type PendingReview = Readonly<{
  eventId: string; draftId: string; commandId: string; baseRevision: number; name: string;
}>;
export type ReviewPhase = 'ready' | 'unknown' | 'conflict';
/** 用例只依赖三个评审端口，便于独立验证竞态与失联恢复；不授予几何写入能力。 */
export type ReviewApi = {
  reviewVersions: (eventId: string, draftId: string, before?: number) => Promise<ReviewPage>;
  reviewVersion: (eventId: string, draftId: string, reviewId: string) => Promise<ReviewReply>;
  createReview: (request: PendingReview) => Promise<ReviewReply>;
};
