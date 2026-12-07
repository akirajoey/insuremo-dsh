import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyProfileMetadata, verifySelectedProfile } from '../src/release/native-inventory.ts';
import { targetFromProfile } from '../src/release/target.ts';
import { tmpdir } from 'node:os';

const base = { profile:'portal:tpsgsp', revision:7, environment:'aws_sg_insuremo_portal', tenant:'tpsgsp', gateway:'https://portal-gw.insuremo.com', credentialScope:'workspace' };
const metadata = (scope = 'global', gateway = base.gateway, env = base.environment) => `profile=${base.profile}\nenv=${env}\ntenant=${base.tenant}\ngateway=${gateway}\nscope=${scope}\n`;
test('identical tuple from a different credential scope fails closed', async () => {
  assert.equal(classifyProfileMetadata(base, metadata()).ok, false);
  const calls=[];
  const result=await verifySelectedProfile(tmpdir(), base, async (_cwd,args)=>{calls.push(args); return {ok:true,stdout:metadata()};});
  assert.equal(result.ok,false);
  assert.deepEqual(calls.map(a=>a[0]), ['auth']);
});
test('global match succeeds and missing scope fails', () => {
  assert.equal(classifyProfileMetadata({...base,credentialScope:'global'}, metadata()).ok,true);
  assert.equal(classifyProfileMetadata(base, metadata('').replace('scope=\n','')).ok,false);
  assert.equal(targetFromProfile({profileName:base.profile,env:base.environment,tenantCode:base.tenant,gateway:base.gateway},7).ok,false);
});
test('gateway path and query remain case-sensitive', () => {
  const t={...base,credentialScope:'global',gateway:'HTTPS://EXAMPLE.COM/Case?key=A'};
  assert.equal(classifyProfileMetadata(t,metadata('global','https://example.com/Case?key=A')).ok,true);
  assert.equal(classifyProfileMetadata(t,metadata('global','https://example.com/case?key=A')).ok,false);
  assert.equal(classifyProfileMetadata(t,metadata('global','https://example.com/Case?key=a')).ok,false);
});
test('canonical env_id wins over a CLI alias and unknown scope is refused', () => {
  const t={...base, credentialScope:'global', environment:'canonical_env'};
  assert.equal(classifyProfileMetadata(t, `profile=${t.profile}\nenv=alias\nenv_id=canonical_env\ntenant=${t.tenant}\ngateway=${t.gateway}/\nscope=global\n`).ok,true);
  assert.equal(classifyProfileMetadata(t, `profile=${t.profile}\nenv=canonical_env\ntenant=${t.tenant}\ngateway=${t.gateway}\nscope=unknown\n`).ok,false);
});
test('scope-only target change invalidates the old preview', async () => {
  const { ReleasePreviewService } = await import('../src/release/service.ts');
  let current={...base,credentialScope:'global'}; let saved;
  const service=new ReleasePreviewService({
    workspace:async id=>({id,canonicalPath:'/test',detectedIcomposer:true}), target:async()=>current,
    drafts:{get:async()=>saved,put:async(_key,value)=>{saved=value;}},
    auto:{source:async()=>({provenance:{repository:'https://example.com/repo.git',branch:'main',commit:'a'.repeat(40),subdirectory:'',fetchedAt:'2026-01-01T00:00:00Z'},buckets:[{scope:{recordUsage:'Tenant',module:'',group:'G'},paths:['src/dev/Tenant/G/function/F/F.groovy']}]}),
      baseline:async()=>({observed:true,scopes:[{scope:{recordUsage:'Tenant',module:'',group:'G'},module:'M',state:'observed',paths:[],complete:true}]})}
  });
  await service.saveDraft('w',0,{repository:'https://example.com/repo.git',branch:'main',subdirectory:'',scopes:[]});
  const preview=await service.prepare('w',1);
  current={...current,credentialScope:'workspace'};
  await assert.rejects(service.page('w',preview.id,{offset:0}),/stale/);
});
