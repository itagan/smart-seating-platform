import {readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import type {QualificationProof} from './capacity-gates';
/** References are resolved relative to their owning manifest; all hashes cover file bytes. */
export function loadQualificationProofs(manifestPath:string):QualificationProof[]{
 const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
 const read=(ref:any,base:string)=>{
  try{const path=resolve(base,ref.path),bytes=readFileSync(path),verified=/^[a-f0-9]{64}$/.test(ref.SHA256)&&createHash('sha256').update(bytes).digest('hex')===ref.SHA256;
   const decoded=ref.compression==='gzip'?gunzipSync(bytes):bytes;
   return {path,SHA256:ref.SHA256,verified,data:ref.format==='bytes'?{byteLength:bytes.length}:JSON.parse(decoded.toString('utf8'))};
  }catch{return {path:'',SHA256:ref.SHA256,verified:false,data:null};}
 };
 return (manifest.proofs||[]).map((ref:any)=>{
  const artifact=read(ref,dirname(resolve(manifestPath))),body=artifact.data||{};
  const links=(body.evidence?.references||[]).map((link:any)=>({role:link.role,...read(link,dirname(artifact.path))}));
  // Inline "verified links" supplied by an artifact are never trusted.
  return {...body,evidence:{...body.evidence,links},artifactSHA256:artifact.SHA256,verified:artifact.verified};
 });
}

export function loadGateRecords(manifestPath:string):any[]{
 const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
 return (manifest.records||[]).map((ref:any)=>{const path=resolve(dirname(resolve(manifestPath)),ref.path),bytes=readFileSync(path);if(!/^[a-f0-9]{64}$/.test(ref.SHA256)||createHash('sha256').update(bytes).digest('hex')!==ref.SHA256)throw Error(`原始记录SHA不匹配：${path}`);return JSON.parse((ref.compression==='gzip'?gunzipSync(bytes):bytes).toString('utf8'));});
}
