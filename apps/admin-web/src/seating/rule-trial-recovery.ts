import type { TrialIssue, TrialIssueCategory } from './rule-candidate';
import type { PersonSummary } from './seating-types';

/** 类别名称与下一步建议只服务于展示，业务判断一律使用 category 与 ID。 */
export const ISSUE_CATEGORY_LABELS: Readonly<Record<TrialIssueCategory,string>> = {
  ELIGIBILITY: '名单资格',
  FIXED_SEAT_UNAVAILABLE: '固定席不可用',
  SCOPE_DISJOINT: '范围无交集',
  SCOPE_FULL: '范围内无空席',
  NO_VACANCY: '全场无空席',
  CONTENTION: '席位争用',
  SAME_TABLE: '同桌条件',
  BATCH_LIMIT: '批量上限',
  CAPACITY_FULL: '空席用尽',
  PREFERENCE: '偏好未满足',
};

export const ISSUE_NEXT_STEPS: Readonly<Record<TrialIssueCategory,string>> = {
  ELIGIBILITY: '到名单核对该人的参会状态；该状态下系统不会自动安排座位。',
  FIXED_SEAT_UNAVAILABLE: '核对该固定席的禁用、锁定和占用，或改选其他席位。',
  SCOPE_DISJOINT: '这些规则的允许范围没有共同桌台，请放宽其中一条。',
  SCOPE_FULL: '范围内席位都已被禁用、锁定、占用或保留，请解锁、扩大范围或补桌。',
  NO_VACANCY: '全场没有可分配的空席，请核对停用与锁定状态或增加席位。',
  CONTENTION: '范围内的空席已被本次候选的其他人占满，可放宽任一方的范围后重试。',
  SAME_TABLE: '同桌避让或严格同桌条件排除了范围内的桌台，请调整条件或范围。',
  BATCH_LIMIT: '已达单次批量上限，请确认应用后再补排剩余人员。',
  CAPACITY_FULL: '本次候选已用尽全部空席，请增加席位或检查原分配。',
  PREFERENCE: '该偏好未满足不阻止入座，可调整优先级或范围。',
};

/** 搜索只匹配姓名与编号，不解析提示文字；同名人员由编号区分。 */
export function filterIssues(issues:readonly TrialIssue[], category:TrialIssueCategory | 'ALL', query:string) {
  const text = query.trim().toLowerCase();
  return issues.filter(item => (category === 'ALL' || item.category === category)
    && (!text || [item.person.name,item.person.externalId,item.person.personId]
      .some(value => value.toLowerCase().includes(text))));
}

/** 统计各类别人数，用于筛选按钮；保持枚举声明顺序，避免按钮因数据顺序跳动。 */
export function countByCategory(issues:readonly TrialIssue[]) {
  const counts = new Map<TrialIssueCategory,number>();
  for (const item of issues) counts.set(item.category,(counts.get(item.category) ?? 0) + 1);
  return (Object.keys(ISSUE_CATEGORY_LABELS) as TrialIssueCategory[])
    .filter(category => counts.has(category)).map(category => ({category,count:counts.get(category)!}));
}

export type UnseatedComparison = Readonly<{
  resolved: readonly PersonSummary[];
  /** 本次与上次都未排的 personId。 */
  still: ReadonlySet<string>;
  /** 本次新增未排的 personId。 */
  added: ReadonlySet<string>;
}>;

/**
 * 以稳定 personId 对照两次试排的未排人员，不用姓名或顺序。
 * resolved 取上一次的人员快照，因为此人本次可能已不在名单中。
 */
export function compareUnseated(previous:readonly TrialIssue[], current:readonly TrialIssue[]):UnseatedComparison {
  const before = new Map(previous.map(item => [item.person.personId,item.person]));
  const now = new Set(current.map(item => item.person.personId));
  return {
    resolved:[...before.values()].filter(person => !now.has(person.personId)),
    still:new Set(current.filter(item => before.has(item.person.personId)).map(item => item.person.personId)),
    added:new Set(current.filter(item => !before.has(item.person.personId)).map(item => item.person.personId)),
  };
}
