import {describe,expect,it} from 'vitest';
import {deriveVenueSpaceMarkers,spaceIssueKey} from '../src/venue-space-review';

describe('venue space review markers',()=>{
 it('keeps current, unknown, stale and located states derived from the report',()=>{
   const issues=[
     {checkId:'SP03' as const,title:'SP03 主通道冲突：测试通道',status:'FAIL',objectIds:['object-1'],featureIds:['feature-1'],x:4,z:3,detail:'',measured:'1m',expected:'2m'},
     {checkId:'SP03' as const,title:'SP03 主通道无法判定：测试通道',status:'UNKNOWN',objectIds:[],featureIds:['feature-2'],x:8,z:6,detail:''},
   ];
   const report={checkVersion:'v1',baseRevision:7,generatedAt:'',sourceStatus:'',gridResolutionMeters:.25,issues} as never;
   const current=deriveVenueSpaceMarkers(report,7,spaceIssueKey(issues[0]));
   expect(current.map(marker=>marker.state)).toEqual(['current-FAIL-located','current-UNKNOWN']);
   const stale=deriveVenueSpaceMarkers(report,8,spaceIssueKey(issues[0]));
   expect(stale.map(marker=>marker.state)).toEqual(['stale-FAIL-located','stale-UNKNOWN']);
 });
});
