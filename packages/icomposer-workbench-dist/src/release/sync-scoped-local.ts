/** Offline scoped source transition prototype; not registered with the Host. */
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseCodePath } from "./paths.ts";

type Move = typeof rename;
export type ScopedRoot = Readonly<{ recordUsage: "BusinessCore" | "BusinessRegion" | "Tenant"; group: string }>;
export type ScopedReview = Readonly<{ workspace: string; stage: string; roots: readonly Readonly<{ root: ScopedRoot; oldHash: string; stageHash: string }>[] }>;
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;

async function directory(path: string): Promise<boolean> {
  try {
    const stat=await lstat(path);
    if (stat.isSymbolicLink() || !stat.isDirectory() || await realpath(path) !== path) throw new Error("Unsafe source directory");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
async function rootDirectory(workspace: string, root: ScopedRoot): Promise<string> {
  if (await realpath(workspace)!==workspace || !["BusinessCore","BusinessRegion","Tenant"].includes(root.recordUsage) || !segment.test(root.group)) throw new Error("Invalid scoped source root");
  for (const path of [join(workspace,"src"),join(workspace,"src","dev"),join(workspace,"src","dev",root.recordUsage)]) {
    if (!await directory(path)) throw new Error("Scoped source parent is unavailable");
  }
  return join(workspace,"src","dev",root.recordUsage,root.group);
}
/**
 * A collocated `.metadata` directory is workspace data the user keeps next to
 * the source. It is never managed source: it does not contribute to the source
 * hash, it is never replaced, and it is preserved byte-for-byte across a group
 * switch. Only its safety is checked, never its contents.
 */
async function inspectMetadata(directory: string): Promise<void> {
  const stat = await lstat(directory);
  if (stat.isSymbolicLink()) throw new Error(`Local metadata is a link: ${directory}`);
  if (!stat.isDirectory()) throw new Error(`Local metadata is not a directory: ${directory}`);
  for (const name of await readdir(directory)) {
    const path = join(directory, name);
    const entry = await lstat(path);
    if (entry.isSymbolicLink()) throw new Error(`Local metadata contains a link: ${path}`);
    if (entry.isDirectory()) await inspectMetadata(path);
    else if (!entry.isFile()) throw new Error(`Local metadata contains an unsupported entry: ${path}`);
  }
}

/** Relative paths of every collocated `.metadata` directory inside one group. */
async function metadataDirectories(root: string): Promise<readonly string[]> {
  const found: string[] = [];
  const visit = async (directory: string, prefix: string): Promise<void> => {
    for (const name of (await readdir(directory)).sort()) {
      const path = join(directory, name);
      const stat = await lstat(path);
      if (stat.isSymbolicLink()) throw new Error(`Scoped source contains a link: ${path}`);
      if (!stat.isDirectory()) continue;
      const relative = `${prefix}/${name}`;
      if (name === '.metadata') { await inspectMetadata(path); found.push(relative); continue; }
      await visit(path, relative);
    }
  };
  if (await directory(root)) await visit(root, "");
  return found;
}

/** Hash file paths and contents without following any links. */
async function treeHash(root: string, scope: ScopedRoot): Promise<string> {
  if (!await directory(root)) return "missing";
  const hash=createHash("sha256"); let count=0, bytes=0;
  const visit=async (dir:string,prefix:string):Promise<void>=>{
    for (const name of (await readdir(dir)).sort()) {
      if (name === '.metadata') { await inspectMetadata(join(dir, name)); continue; }
      if (!segment.test(name) || ++count>30000) throw new Error("Unsafe or excessive scoped source entries");
      const path=join(dir,name); const stat=await lstat(path);
      if (stat.isSymbolicLink()) throw new Error("Scoped source contains a link");
      const relative=`${prefix}/${name}`;
      // Managed identity is the set of file paths and bytes; an empty directory
      // (for example one created only to hold local metadata) is not source.
      if (stat.isDirectory()) { await visit(path,relative); }
      else if (stat.isFile()) {
        if ("reason" in parseCodePath(`src/dev/${scope.recordUsage}/${scope.group}${relative}`)) throw new Error("Scoped source contains an unmanaged or unsupported file");
        const data=await readFile(path); bytes+=data.length; if(bytes>256*1024*1024) throw new Error("Scoped source exceeds byte limit"); hash.update(`f:${relative}:${data.length}\0`); hash.update(data);
      }
      else throw new Error("Scoped source contains an unsupported entry");
    }
  };
  await visit(root,""); return hash.digest("hex");
}
/** Review captures both live and staged trees for every fully attributed scope. */
export async function reviewScopedTransition(workspace:string, stage:string, roots:readonly ScopedRoot[]):Promise<ScopedReview> {
  if (!roots.length || new Set(roots.map(x=>JSON.stringify(x))).size!==roots.length) throw new Error("Select at least one unique eligible scope");
  if (dirname(stage)!==join(workspace,'src') || !/^\.sync-stage-[A-Za-z0-9]+$/u.test(stage.slice(dirname(stage).length+1)) || !await directory(stage)) throw new Error("Invalid staged source tree");
  const reviewed=[];
  for (const root of roots) {
    const live=await rootDirectory(workspace,root); const staged=join(stage,root.recordUsage,root.group);
    const stageHash=await treeHash(staged,root); if(stageHash==='missing') throw new Error("Selected source scope is absent from the pinned snapshot");
    reviewed.push({root,oldHash:await treeHash(live,root),stageHash});
  }
  return {workspace,stage,roots:reviewed};
}
/** Verify live source still equals the reviewed Git stage after the switch. */
export async function verifyInstalledScopedTransition(review: ScopedReview): Promise<void> {
  for (const item of review.roots) {
    const live = await rootDirectory(review.workspace, item.root);
    if (await treeHash(live, item.root) !== item.stageHash) throw new Error('Installed source differs from the reviewed Git snapshot');
  }
}

/** Switch only reviewed group roots, rollback already switched roots on failure. */
export async function applyScopedTransition(review:ScopedReview, move:Move=rename):Promise<{backup:string | null; changed:number; unchanged:number}> {
  // Validate the entire set before any rename; repeat immediately per root too.
  const check=async (item:ScopedReview['roots'][number])=>{
    const live=await rootDirectory(review.workspace,item.root); const staged=join(review.stage,item.root.recordUsage,item.root.group);
    if(await treeHash(live,item.root)!==item.oldHash || await treeHash(staged,item.root)!==item.stageHash) throw new Error("Scoped source changed after review");
    return {live,staged};
  };
  for(const item of review.roots) await check(item);
  const changed = review.roots.filter(item => item.oldHash !== item.stageHash).length;
  if (!changed) return { backup: null, changed: 0, unchanged: review.roots.length };
  const backup=await mkdtemp(join(review.workspace,'src','.sync-scoped-backup-'));
  const done:{live:string;staged:string;saved:string;hadOld:boolean;metadata:readonly string[]}[]=[];
  let currentRestoreFailed = false;
  // Move one preserved metadata directory back to the group the user still owns.
  const carry = async (from: string, to: string, relative: string) => {
    await mkdir(dirname(join(to, relative)), { recursive: true });
    if (await directory(join(from, relative))) await move(join(from, relative), join(to, relative));
  };
  try {
    for(const [index,item] of review.roots.entries()) {
      const {live,staged}=await check(item);
      if (item.oldHash === item.stageHash) continue;
      const saved=join(backup,String(index)); const hadOld=item.oldHash!=='missing';
      // Read the current metadata set now, so a concurrent edit is preserved as it is.
      const metadata = hadOld ? await metadataDirectories(live) : [];
      if(hadOld) await move(live,saved);
      try { await move(staged,live); }
      catch(error) {
        if(hadOld) { try { await move(saved,live); } catch { currentRestoreFailed = true; } }
        throw error;
      }
      // The staged tree carries no workspace metadata; restore the user's own.
      for (const relative of metadata) await carry(saved, live, relative);
      done.push({live,staged,saved,hadOld,metadata});
    }
  } catch {
    try {
      for(const item of done.reverse()) {
        // Return the preserved metadata to the original group before rolling back.
        for (const relative of item.metadata) if (await directory(join(item.live, relative))) await move(join(item.live, relative), join(item.saved, relative));
        await move(item.live,item.staged); if(item.hadOld) await move(item.saved,item.live);
      }
    } catch { throw new Error(`Scoped replacement failed; inspect recovery data at ${backup}`); }
    if (currentRestoreFailed) throw new Error(`Scoped replacement failed; inspect recovery data at ${backup}`);
    throw new Error('Scoped replacement failed; original source restored');
  }
  return {backup, changed, unchanged: review.roots.length - changed};
}
