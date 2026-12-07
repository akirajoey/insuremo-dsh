import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fetchPinnedSyncSnapshot, stagePinnedSyncSnapshot, switchStagedSyncTree } from '../src/release/sync-local.ts';

const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0'};
const git=(cwd,args)=>execFileSync('git',args,{cwd,env,encoding:'buffer',stdio:['ignore','pipe','pipe']});
async function fixture(t) {
  const root=await realpath(await mkdtemp(join(tmpdir(),'sync-local-test-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const repo=join(root,'repo'), work=join(root,'work'); await mkdir(repo); await mkdir(join(work,'src','dev'),{recursive:true});
  git(repo,['init','-b','main']); git(repo,['config','user.name','Fixture']); git(repo,['config','user.email','fixture@example.invalid']);
  const file='src/dev/Tenant/G/api/A/A.groovy'; await mkdir(join(repo,'src/dev/Tenant/G/api/A'),{recursive:true});
  const bytes=Buffer.from([0x00,0x7f,0xff,0x0a,0x42]); await writeFile(join(repo,file),bytes);
  git(repo,['add','.']); git(repo,['commit','-m','fixture']); const commit=git(repo,['rev-parse','HEAD']).toString().trim();
  await mkdir(join(work,'src/dev/Tenant/G/api/A'),{recursive:true}); await writeFile(join(work,file),'dirty old');
  await writeFile(join(work,'src/dev/local-only.txt'),'local'); await writeFile(join(work,'outside.txt'),'keep');
  const runner=async(cwd,args)=>{ const a=[...args]; if(a[0]==='fetch') a[a.indexOf('--')+1]=repo; try{return {code:0,stdout:git(cwd,a)};} catch{return {code:1,stdout:Buffer.alloc(0)};} };
  return {root,repo,work,file,bytes,commit,runner};
}

test('pinned snapshot stages exact Git bytes and swaps only managed source', async t=>{
  const f=await fixture(t);
  const snapshot=await fetchPinnedSyncSnapshot(f.runner,f.root,{repository:'https://fixture.invalid/repo.git',branch:'main',subdirectory:''});
  assert.equal(snapshot.commit,f.commit);
  await writeFile(join(f.repo,f.file),'new later commit'); git(f.repo,['add','.']); git(f.repo,['commit','-m','later']);
  const progress=[]; const staged=await stagePinnedSyncSnapshot(f.runner,snapshot,f.work,(done,total)=>progress.push([done,total]));
  assert.deepEqual(await readFile(join(staged.stage,'Tenant/G/api/A/A.groovy')),f.bytes);
  assert.deepEqual(progress,[[1,1]]);
  const result=await switchStagedSyncTree(f.work,staged.stage);
  assert.deepEqual(await readFile(join(f.work,f.file)),f.bytes);
  assert.equal(await readFile(join(result.backup,'local-only.txt'),'utf8'),'local');
  assert.equal(await readFile(join(f.work,'outside.txt'),'utf8'),'keep');
  assert.equal(await readFile(join(result.backup,'Tenant/G/api/A/A.groovy'),'utf8'),'dirty old');
});

test('failed second rename restores original source', async t=>{
  const f=await fixture(t); const snapshot=await fetchPinnedSyncSnapshot(f.runner,f.root,{repository:'https://fixture.invalid/repo.git',branch:'main',subdirectory:''});
  const staged=await stagePinnedSyncSnapshot(f.runner,snapshot,f.work); let moves=0;
  await assert.rejects(switchStagedSyncTree(f.work,staged.stage,async (a,b)=>{moves++; if(moves===2) throw Error('injected'); await rename(a,b);}),/original source restored/);
  assert.equal(await readFile(join(f.work,f.file),'utf8'),'dirty old');
  assert.equal(await readFile(join(f.work,'src/dev/local-only.txt'),'utf8'),'local');
});

test('rejects Git symlinks under the managed tree', async t=>{
  const f=await fixture(t); await symlink('A.groovy',join(f.repo,'src/dev/Tenant/G/api/A/link.groovy'));
  git(f.repo,['add','.']); git(f.repo,['commit','-m','symlink']);
  const snapshot=await fetchPinnedSyncSnapshot(f.runner,f.root,{repository:'https://fixture.invalid/repo.git',branch:'main',subdirectory:''});
  await assert.rejects(stagePinnedSyncSnapshot(f.runner,snapshot,f.work),/file mode/);
  assert.equal(await readFile(join(f.work,f.file),'utf8'),'dirty old');
});

test('a symlink inserted into stage is rejected before switching', async t=>{
  const f=await fixture(t); const snapshot=await fetchPinnedSyncSnapshot(f.runner,f.root,{repository:'https://fixture.invalid/repo.git',branch:'main',subdirectory:''});
  const staged=await stagePinnedSyncSnapshot(f.runner,snapshot,f.work);
  await symlink('/tmp',join(staged.stage,'escape'));
  await assert.rejects(switchStagedSyncTree(f.work,staged.stage),/Invalid staged tree entry/);
  assert.equal(await readFile(join(f.work,f.file),'utf8'),'dirty old');
});

test('a failed rollback reports a recoverable backup path', async t=>{
  const f=await fixture(t); const snapshot=await fetchPinnedSyncSnapshot(f.runner,f.root,{repository:'https://fixture.invalid/repo.git',branch:'main',subdirectory:''});
  const staged=await stagePinnedSyncSnapshot(f.runner,snapshot,f.work); let moves=0; let backup;
  await assert.rejects(switchStagedSyncTree(f.work,staged.stage,async (a,b)=>{moves++; if(moves===1) { backup=b; await rename(a,b); } else throw Error('injected');}),/restore from/);
  assert.equal(await readFile(join(backup,'Tenant/G/api/A/A.groovy'),'utf8'),'dirty old');
});
