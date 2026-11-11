import type { FeatureKind, VenueFeature } from './venue-features';

/** 与服务端报告逐字段对应；报告引用冻结输入，不从当前草稿补造旧名称或来源。 */
export type SpatialIssue = Readonly<{
  issueId: string; checkId: string; status: 'PASS' | 'FAIL' | 'UNKNOWN'; title: string; detail: string;
  objectIds: readonly string[]; featureIds: readonly string[]; x: number | null; z: number | null;
  measured: string | null; expected: string | null; next: string;
}>;
export type SpaceReport = Readonly<{
  reportId: string; baseRevision: number; inputHash: string; generatedAt: string;
  checkVersion: string; proxyVersion: string; gridResolutionMeters: number;
  sources: { room: VenueFeature['source']; syntheticFeatures: number; unverifiedFeatures: number; surveyedFeatures: number };
  targets: readonly { id: string; category: 'ENTITY' | 'FEATURE'; kind: string; name: string; x: number; z: number; source: VenueFeature['source'] }[];
  issues: readonly SpatialIssue[];
}>;
export type SpaceReportReply = Readonly<{ currentRevision: number; report: SpaceReport | null }>;
export type PendingSpaceReport = Readonly<{ eventId: string; draftId: string; commandId: string; baseRevision: number }>;
export const spatialStatus = { PASS: '受限通过', FAIL: '失败', UNKNOWN: '未知' } as const;
export const sourceLabel = { SYNTHETIC: '工程合成 · 非实测', USER_UNVERIFIED: '用户录入 · 待核验', SURVEYED: '已记录核验来源' } as const;
export const missingInputs: Readonly<Partial<Record<string, readonly FeatureKind[]>>> = {
  SP02: ['COLUMN', 'NO_PLACEMENT'], SP03: ['CHANNEL'], SP04: ['ENTRANCE', 'ZONE'],
};
