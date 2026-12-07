import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rename,rm,symlink,stat,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {reviewScopedTransition,applyScopedTransition} from '../src/release/sync-scoped-local.ts';
async function setup(t) {
 const root=await realpath(await mkdtemp(join(tmpdir(),'sync-scoped-'))); t.after(()=>rm(root,{recursive:true,force:true}));
 const workspace=join(root,'workspace'), src=join(workspace,'src');
 const file=async (p,text)=>{await mkdir(dirname(p),{recursive:true});await writeFile(p,text);};
 await file(join(src,'dev/Tenant/G1/api/A/A.groovy'),'dirty');
 await file(join(src,'dev/Tenant/G1/api/Old/Old.groovy'),'local-only');
 await file(join(src,'dev/Tenant/G2/api/B/B.groovy'),'unselected');
 await file(join(src,'dev/Platform/P/api/P/P.groovy'),'platform-local');
 await file(join(workspace,'outside.txt'),'outside');
 const stage=await mkdtemp(join(src,'.sync-stage-'));
 await file(join(stage,'Tenant/G1/api/A/A.groovy'),'git-content');
 await file(join(stage,'Tenant/G2/api/B/B.groovy'),'git-other');
 await file(join(stage,'Platform/P/api/P/P.groovy'),'platform-git');
 return {workspace,stage,file};
}
test('identical scope is not renamed and creates no backup',async t=>{
 const f=await setup(t), scope={recordUsage:'Tenant',group:'G2'};
 await f.file(join(f.stage,'Tenant/G2/api/B/B.groovy'),'unselected');
 const live=join(f.workspace,'src/dev/Tenant/G2'), before=await stat(live);
 const review=await reviewScopedTransition(f.workspace,f.stage,[scope]); let moves=0;
 const result=await applyScopedTransition(review,async()=>{moves++; throw Error('must not rename');});
 assert.deepEqual(result,{backup:null,changed:0,unchanged:1}); assert.equal(moves,0);
 assert.equal((await stat(live)).ino,before.ino);
 assert.equal((await readdir(join(f.workspace,'src'))).filter(n=>n.startsWith('.sync-scoped-backup-')).length,0);
});
test('mixed scopes switch only changed and preserve identical root',async t=>{
 const f=await setup(t);await f.file(join(f.stage,'Tenant/G2/api/B/B.groovy'),'unselected');
 const path=join(f.workspace,'src/dev/Tenant/G2'), before=(await stat(path)).ino;
 const review=await reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'G1'},{recordUsage:'Tenant',group:'G2'}]);
 let moves=0;const r=await applyScopedTransition(review,async(a,b)=>{moves++;await rename(a,b);});
 assert.equal(r.changed,1);assert.equal(r.unchanged,1);assert.equal(moves,2);assert.equal((await stat(path)).ino,before);
 await assert.rejects(readFile(join(f.workspace,'src/dev/Tenant/G1/api/Old/Old.groovy')),{code:'ENOENT'});
});
test('failed changed root restores it without moving an identical root',async t=>{
 const f=await setup(t);await f.file(join(f.stage,'Tenant/G2/api/B/B.groovy'),'unselected');
 const path=join(f.workspace,'src/dev/Tenant/G2'), before=(await stat(path)).ino;
 const review=await reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'G2'},{recordUsage:'Tenant',group:'G1'}]);
 let calls=0;await assert.rejects(applyScopedTransition(review,async(a,b)=>{if(++calls===2) throw Error('fixture');await rename(a,b);}),/original source restored/);
 assert.equal((await stat(path)).ino,before);assert.equal(await readFile(join(f.workspace,'src/dev/Tenant/G1/api/A/A.groovy'),'utf8'),'dirty');
});
test('identical review is rejected if source changes before apply',async t=>{
 const f=await setup(t);await f.file(join(f.stage,'Tenant/G2/api/B/B.groovy'),'unselected');
 const review=await reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'G2'}]);
 await f.file(join(f.workspace,'src/dev/Tenant/G2/api/B/B.groovy'),'edited');
 await assert.rejects(applyScopedTransition(review),/changed after review/);
});
test('switch selected scope only, preserving excluded bytes',async t=>{
 const f=await setup(t), root={recordUsage:'Tenant',group:'G1'};
 const review=await reviewScopedTransition(f.workspace,f.stage,[root]);
 const result=await applyScopedTransition(review);
 assert.equal(await readFile(join(f.workspace,'src/dev/Tenant/G1/api/A/A.groovy'),'utf8'),'git-content');
 await assert.rejects(readFile(join(f.workspace,'src/dev/Tenant/G1/api/Old/Old.groovy')),{code:'ENOENT'});
 assert.equal(await readFile(join(f.workspace,'src/dev/Tenant/G2/api/B/B.groovy'),'utf8'),'unselected');
 assert.equal(await readFile(join(f.workspace,'src/dev/Platform/P/api/P/P.groovy'),'utf8'),'platform-local');
 assert.equal(await readFile(join(f.workspace,'outside.txt'),'utf8'),'outside');
 assert.equal(await readFile(join(result.backup,'0/api/Old/Old.groovy'),'utf8'),'local-only');
});
test('stale local and staged bytes refuse before rename',async t=>{
 const f=await setup(t), roots=[{recordUsage:'Tenant',group:'G1'}];
 const review=await reviewScopedTransition(f.workspace,f.stage,roots);
 await f.file(join(f.workspace,'src/dev/Tenant/G1/api/A/A.groovy'),'changed after review');
 await assert.rejects(applyScopedTransition(review),/changed after review/);
 assert.equal(await readFile(join(f.workspace,'src/dev/Tenant/G1/api/A/A.groovy'),'utf8'),'changed after review');
});
test('second scope switch failure restores earlier group',async t=>{
 const f=await setup(t); const review=await reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'G1'},{recordUsage:'Tenant',group:'G2'}]);
 let n=0; await assert.rejects(applyScopedTransition(review,async(a,b)=>{if(++n===4) throw Error('fixture');await rename(a,b);}),/original source restored/);
 assert.equal(await readFile(join(f.workspace,'src/dev/Tenant/G1/api/A/A.groovy'),'utf8'),'dirty');
 assert.equal(await readFile(join(f.workspace,'src/dev/Tenant/G2/api/B/B.groovy'),'utf8'),'unselected');
});
test('unmanaged file, symlink, Platform and missing staged scope fail closed',async t=>{
 const f=await setup(t); await f.file(join(f.workspace,'src/dev/Tenant/G1/notes.txt'),'unmanaged');
 await assert.rejects(reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'G1'}]),/unmanaged/);
 await assert.rejects(reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Platform',group:'P'}]),/Invalid scoped/);
 await assert.rejects(reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'Missing'}]),/absent/);
 await symlink('/tmp',join(f.stage,'Tenant/G2/link')); await assert.rejects(reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'G2'}]),/link/);
});
test('failed immediate rollback reports recovery data instead of claiming success',async t=>{
 const f=await setup(t), review=await reviewScopedTransition(f.workspace,f.stage,[{recordUsage:'Tenant',group:'G1'}]); let n=0;
 await assert.rejects(applyScopedTransition(review,async(a,b)=>{if(++n>=2) throw Error('fixture');await rename(a,b);}),/inspect recovery data/);
});

const metaRel = (kind = 'api') => `${kind}/.metadata/${kind}/A.metadata.json`;
test('local metadata at a changed group is preserved byte-for-byte', async t => {
 const f = await setup(t);
 const metaPath = join(f.workspace, 'src/dev/Tenant/G1', metaRel());
 await f.file(metaPath, '{"api":{"Name":"A"}}');
 const before = await readFile(metaPath, 'utf8');
 const review = await reviewScopedTransition(f.workspace, f.stage, [{ recordUsage: 'Tenant', group: 'G1' }]);
 assert.equal(review.roots[0].oldHash === review.roots[0].stageHash, false, 'source differs so the group changes');
 const r = await applyScopedTransition(review);
 assert.equal(r.changed, 1);
 assert.equal(await readFile(metaPath, 'utf8'), before, 'local metadata must survive the switch');
 assert.equal(await readFile(join(f.workspace, 'src/dev/Tenant/G1/api/A/A.groovy'), 'utf8'), 'git-content');
 assert.equal(await readFile(join(f.workspace, 'src/dev/Tenant/G1/api/Old/Old.groovy'), 'utf8').catch(() => 'absent'), 'absent');
});

test('local-only metadata keeps its exact path even when its parent source is removed', async t => {
 const f = await setup(t);
 const nested = join(f.workspace, 'src/dev/Tenant/G1/function/Case/.metadata/icomposer/icomposer.json');
 await f.file(nested, '{"note":"local only"}');
 const review = await reviewScopedTransition(f.workspace, f.stage, [{ recordUsage: 'Tenant', group: 'G1' }]);
 await applyScopedTransition(review);
 assert.equal(await readFile(nested, 'utf8'), '{"note":"local only"}', 'nested local-only metadata survives');
 assert.equal(await readFile(join(f.workspace, 'src/dev/Tenant/G1/api/A/A.groovy'), 'utf8'), 'git-content');
});

test('identical source with local metadata is a no-op: no backup, same inode, metadata untouched', async t => {
 const f = await setup(t);
 await f.file(join(f.workspace, 'src/dev/Tenant/G1/api/A/A.groovy'), 'git-content');
 await rm(join(f.workspace, 'src/dev/Tenant/G1/api/Old'), { recursive: true, force: true });
 const metaPath = join(f.workspace, 'src/dev/Tenant/G1/api/.metadata/api/A.metadata.json');
 await f.file(metaPath, 'local meta');
 const live = join(f.workspace, 'src/dev/Tenant/G1'); const ino = (await stat(live)).ino;
 const review = await reviewScopedTransition(f.workspace, f.stage, [{ recordUsage: 'Tenant', group: 'G1' }]);
 assert.deepEqual(review.roots[0].oldHash, review.roots[0].stageHash, 'metadata never makes source differ');
 const r = await applyScopedTransition(review);
 assert.deepEqual({ backup: r.backup, changed: r.changed, unchanged: r.unchanged }, { backup: null, changed: 0, unchanged: 1 });
 assert.equal((await stat(live)).ino, ino);
 assert.equal(await readFile(metaPath, 'utf8'), 'local meta');
});

test('rollback restores original source and local metadata together', async t => {
 const f = await setup(t);
 const metaPath = join(f.workspace, 'src/dev/Tenant/G1', metaRel());
 await f.file(metaPath, 'original meta');
 const review = await reviewScopedTransition(f.workspace, f.stage, [{ recordUsage: 'Tenant', group: 'G1' }, { recordUsage: 'Tenant', group: 'G2' }]);
 let calls = 0;
 await assert.rejects(applyScopedTransition(review, async (a, b) => { if (++calls === 4) throw Error('fixture'); await rename(a, b); }), /original source restored/);
 assert.equal(await readFile(join(f.workspace, 'src/dev/Tenant/G1/api/A/A.groovy'), 'utf8'), 'dirty');
 assert.equal(await readFile(metaPath, 'utf8'), 'original meta', 'metadata returns to the original group');
});

test('unsafe local metadata blocks before any rename', async t => {
 const f = await setup(t);
 const metaDir = join(f.workspace, 'src/dev/Tenant/G1/api/.metadata');
 await mkdir(join(metaDir, 'api'), { recursive: true });
 await symlink('/tmp', join(metaDir, 'api', 'link'));
 await assert.rejects(reviewScopedTransition(f.workspace, f.stage, [{ recordUsage: 'Tenant', group: 'G1' }]), /Local metadata contains a link/);
 assert.equal(await readFile(join(f.workspace, 'src/dev/Tenant/G1/api/A/A.groovy'), 'utf8'), 'dirty');
});
