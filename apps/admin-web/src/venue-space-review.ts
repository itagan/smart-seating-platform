import type {SpaceCheckIssue,SpaceCheckReport} from './room-core';

export type SpaceMarkerStatus='FAIL'|'UNKNOWN';
export type SpaceMarkerState=`${'current'|'stale'}-${SpaceMarkerStatus}${''|'-located'}`;

export interface VenueSpaceMarker {
  key:string;
  checkId:SpaceCheckIssue['checkId'];
  title:string;
  x:number;
  z:number;
  status:SpaceMarkerStatus;
  state:SpaceMarkerState;
  located:boolean;
}

export function spaceIssueKey(issue:Pick<SpaceCheckIssue,'checkId'|'title'>) {
  return `${issue.checkId}:${issue.title}`;
}

export function deriveVenueSpaceMarkers(
  report:SpaceCheckReport|undefined,
  currentRevision:number,
  locatedIssueKey:string,
):VenueSpaceMarker[] {
  if(!report)return[];
  const stale=report.baseRevision!==currentRevision;
  return report.issues
    .filter((issue):issue is SpaceCheckIssue & {x:number;z:number;status:SpaceMarkerStatus} =>
      (issue.status==='FAIL'||issue.status==='UNKNOWN')&&issue.x!==undefined&&issue.z!==undefined)
    .map(issue=>{
      const key=spaceIssueKey(issue),located=locatedIssueKey===key;
      return {...issue,key,located,state:`${stale?'stale':'current'}-${issue.status}${located?'-located':''}` as SpaceMarkerState};
    });
}
