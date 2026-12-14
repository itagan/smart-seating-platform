import { describe, expect, it } from 'vitest';
import type { TrialIssue } from '../src/seating/rule-candidate';
import { compareUnseated, countByCategory, filterIssues } from '../src/seating/rule-trial-recovery';

function issue(personId:string, name:string, category:TrialIssue['category'], externalId = ''):TrialIssue {
  return {person:{personId,externalId,name,department:'',title:'',vipLevel:'NONE',status:'CONFIRMED'},
    reason:'',category,ruleIds:[],tableIds:[],seatIds:[],competitorIds:[]};
}

describe('未排人员筛选与前后对照（4A）', () => {
  const issues = [issue('p-1','王明','CONTENTION','E1'),issue('p-2','王明','SCOPE_FULL','E2'),issue('p-3','李华','CONTENTION','X9')];

  it('按类别与姓名/编号过滤，同名人员靠编号区分', () => {
    expect(filterIssues(issues,'ALL','').length).toBe(3);
    expect(filterIssues(issues,'CONTENTION','').map(i => i.person.personId)).toEqual(['p-1','p-3']);
    expect(filterIssues(issues,'ALL','王明').length).toBe(2);
    expect(filterIssues(issues,'ALL',' e2 ').map(i => i.person.personId)).toEqual(['p-2']);
    expect(filterIssues(issues,'SCOPE_FULL','李华')).toEqual([]);
  });

  it('类别计数保持固定顺序', () => {
    expect(countByCategory(issues)).toEqual([{category:'SCOPE_FULL',count:1},{category:'CONTENTION',count:2}]);
  });

  it('只按 personId 对照：改名、同名都不会误判已解决', () => {
    const before = [issue('p-1','王明','CONTENTION'),issue('p-2','王明','CONTENTION')];
    const after = [issue('p-2','王明（改）','CONTENTION'),issue('p-9','新人','SCOPE_FULL')];
    const result = compareUnseated(before,after);
    expect(result.resolved.map(p => p.personId)).toEqual(['p-1']);
    expect([...result.still]).toEqual(['p-2']);
    expect([...result.added]).toEqual(['p-9']);
    expect(compareUnseated(before,[]).resolved).toHaveLength(2);
  });
});
