import { describe, expect, it } from 'vitest';
import { buildPublishPreflight } from '../src/seating/publish-preflight';
import { projectSeatingState } from '../src/seating/seating-projection';
import type { PlanState, ReleaseSummary, RuleSetV1 } from '../src/seating/seating-types';

function makePlan(): PlanState {
  return {
    planId: 'plan-6a',
    name: '发布核对方案',
    draftId: 'draft-6a',
    draftRevision: 1,
    planRevision: 3,
    updatedAt: '2026-12-14T00:00:00Z',
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: 'scene-6a',
      coordinateSystem: 'Y_UP_METERS',
      origin: 'NORTHWEST_FLOOR',
      room: { roomId: 'r1', name: '主厅', width: 20, depth: 20, height: 5, source: { kind: 'SYNTHETIC', detail: '6a' } },
      entities: [
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: '01号桌',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 't-1',
          x: 5,
          z: 5,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: '1-1', x: -0.5, z: 0, seatId: 's-1', anchorId: 'a-1', locked: false },
          ],
        },
        {
          templateVersionId: 'round-10',
          kind: 'ROUND_TABLE',
          name: '02号桌',
          width: 2,
          depth: 2,
          height: 0.75,
          entityId: 't-2',
          x: 15,
          z: 5,
          rotationY: 0,
          assetVersionId: null,
          locked: false,
          anchors: [
            { slot: '1', code: '2-1', x: -0.5, z: 0, seatId: 's-2', anchorId: 'a-2', locked: false },
          ],
        },
      ],
      features: [],
    },
    people: [
      { personId: 'p-1', externalId: 'E1', name: '张一', department: '嘉宾组', title: '代表', vipLevel: 'VIP', status: 'CONFIRMED' },
      { personId: 'p-2', externalId: 'E2', name: '李二', department: '媒体组', title: '记者', vipLevel: 'NONE', status: 'CONFIRMED' },
    ],
    assignments: [{ personId: 'p-1', seatId: 's-1', locked: false }],
    seatStates: [],
  };
}

describe('发布前影响核对（6A）', () => {
  const emptyRules: RuleSetV1 = { schemaVersion: 1, rules: [] };

  it('首次发布且存在未排人员与过期校验时：仅作提醒，不升级为发布禁令', () => {
    const plan = makePlan();
    const res = buildPublishPreflight({
      plan,
      projection: projectSeatingState(plan),
      ruleSet: emptyRules,
      ruleRevision: 1,
      ruleBaselineReady: true,
      ruleSyncStatus: 'synced',
      validationStale: true,
    });
    expect(res.mode).toBe('FIRST_PUBLISH');
    expect(res.unassignedCount).toBe(1);
    expect(res.validationSource).toBe('SERVER_STALE');
    expect(res.blockers).toEqual([]);
    expect(res.warnings.map(w => w.code)).toEqual(['UNASSIGNED_PEOPLE', 'VALIDATION_STALE']);
    expect(res.canPublish).toBe(true);
  });

  it('同方案再发布与跨方案替换模式区分，硬规则冲突或规则未保存时阻断', () => {
    const plan = makePlan();
    const sameLive: ReleaseSummary = {
      releaseId: 'rel-1',
      versionNumber: 1,
      name: 'v1',
      planId: 'plan-6a',
      planRevision: 2,
      planVersionId: 'pv-1',
      seatCount: 2,
      assignedCount: 1,
      publishedBy: 'editor',
      publishedAt: '2026-12-14T00:00:00Z',
    };
    const repub = buildPublishPreflight({
      plan,
      projection: projectSeatingState(plan),
      liveRelease: sameLive,
      livePlanName: '发布核对方案',
      ruleSet: emptyRules,
      ruleRevision: 1,
      ruleBaselineReady: true,
      ruleSyncStatus: 'synced',
      serverValidationIssues: [],
      validationStale: false,
    });
    expect(repub.mode).toBe('REPUBLISH_SAME_PLAN');
    expect(repub.validationSource).toBe('SERVER_SYNCED');
    expect(repub.canPublish).toBe(true);

    const otherLive: ReleaseSummary = { ...sameLive, planId: 'plan-other' };
    const unsaved = buildPublishPreflight({
      plan,
      projection: projectSeatingState(plan),
      liveRelease: otherLive,
      livePlanName: '旧方案',
      ruleSet: emptyRules,
      ruleRevision: 1,
      ruleBaselineReady: true,
      ruleSyncStatus: 'dirty',
      validationStale: false,
    });
    expect(unsaved.mode).toBe('SWITCH_PLAN');
    expect(unsaved.validationSource).toBe('UNSAVED');
    expect(unsaved.blockers.map(b => b.code)).toContain('RULES_UNSAVED');
    expect(unsaved.canPublish).toBe(false);

    const hardConflict = buildPublishPreflight({
      plan,
      projection: projectSeatingState(plan),
      ruleSet: {
        schemaVersion: 1,
        rules: [{
          id: 'r-hard',
          name: '嘉宾固定到02桌',
          type: 'RESTRICT_DOMAIN',
          strength: 'HARD',
          enabled: true,
          priorityTier: 1,
          weight: 100,
          selector: { kind: 'PERSON', personId: 'p-1' },
          params: { allowedZoneIds: [], allowedEntityIds: ['t-2'] },
        }],
      },
      ruleRevision: 2,
      ruleBaselineReady: true,
      ruleSyncStatus: 'synced',
      validationStale: false,
    });
    expect(hardConflict.blockers.some(b => b.code === 'HARD_RULE_CONFLICT' && b.ruleId === 'r-hard')).toBe(true);
    expect(hardConflict.canPublish).toBe(false);
  });
});
