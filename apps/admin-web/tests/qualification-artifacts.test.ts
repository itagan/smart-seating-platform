import {test,expect} from 'vitest';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {loadQualificationProofs,loadGateRecords} from '../src/qualification-artifacts';
test('parent hash cannot bless tampered children or supplied inline verified flags; gzip uses file hash',()=>{
 const dir=mkdtempSync(join(tmpdir(),'venue-proof-'));
 try{
  const bytes=gzipSync(JSON.stringify({mode:'gate_measurement',identity:['actual-raw-fixture']}));writeFileSync(join(dir,'run.json.gz'),bytes);const SHA256=createHash('sha256').update(bytes).digest('hex');
  const proof={id:'primary-device',status:'PASS',evidence:{schemaVersion:1,links:[{role:'forged',verified:true}],references:[{role:'run',path:'run.json.gz',compression:'gzip',SHA256}]}};
  const body=JSON.stringify(proof);writeFileSync(join(dir,'proof.json'),body);writeFileSync(join(dir,'manifest.json'),JSON.stringify({proofs:[{path:'proof.json',SHA256:createHash('sha256').update(body).digest('hex')}]}));
  writeFileSync(join(dir,'records.json'),JSON.stringify({records:[{path:'run.json.gz',compression:'gzip',SHA256}]}));expect(loadGateRecords(join(dir,'records.json'))[0].identity).toEqual(['actual-raw-fixture']);
  let result=loadQualificationProofs(join(dir,'manifest.json'))[0];expect(result.verified).toBe(true);expect(result.evidence?.links).toHaveLength(1);expect(result.evidence?.links?.[0]).toMatchObject({role:'run',verified:true,data:{identity:['actual-raw-fixture']}});
  writeFileSync(join(dir,'run.json.gz'),gzipSync(JSON.stringify({mode:'tampered'})));result=loadQualificationProofs(join(dir,'manifest.json'))[0];expect(result.verified).toBe(true);expect(result.evidence?.links?.[0].verified).toBe(false);expect(()=>loadGateRecords(join(dir,'records.json'))).toThrow('SHA不匹配');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
