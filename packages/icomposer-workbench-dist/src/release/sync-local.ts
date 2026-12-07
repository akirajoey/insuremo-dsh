/** Offline-capable Git snapshot staging and recoverable source switch primitives.
 * These are not wired to the Release Host. The caller supplies a bounded,
 * noninteractive, binary-safe Git executor and owns the scratch lifetime. */
import { lstat, mkdir, mkdtemp, readdir, realpath, rename, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { repositoryAddress } from "./repository-address.ts";

export type BinaryGit = (cwd: string, args: readonly string[]) => Promise<{ code: number; stdout: Uint8Array }>;
export type PinnedSnapshot = Readonly<{ repository: string; branch: string; commit: string; gitDir: string; subdirectory: string }>;
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/u;
/** `.metadata` is the one committed hidden directory source trees may carry. */
const safeParts = (s: string) => s.split('/').every(part => (segment.test(part) || part === '.metadata') && part.toLowerCase() !== '.git');
async function checked(git: BinaryGit, cwd: string, args: readonly string[]): Promise<Buffer> {
  const result = await git(cwd, args);
  if (result.code !== 0) throw new Error('Git snapshot operation failed');
  return Buffer.from(result.stdout);
}

/** Fetch once and retain its bare repository for byte materialization. */
export async function fetchPinnedSyncSnapshot(git: BinaryGit, scratchRoot: string,
  input: { repository: string; branch: string; subdirectory: string }): Promise<PinnedSnapshot> {
  const repository = repositoryAddress(input.repository);
  if (!repository) throw new Error('Unsupported Git repository address');
  if (!input.branch || input.branch.startsWith('-') || input.branch.length > 255 || /[\x00-\x20\x7f]/u.test(input.branch)) throw new Error('Invalid Git branch');
  if (input.subdirectory && !safeParts(input.subdirectory)) throw new Error('Invalid Git source subdirectory');
  const gitDir = await mkdtemp(join(scratchRoot, 'sync-git-'));
  await checked(git, gitDir, ['init', '--bare']);
  const ref = `refs/heads/${input.branch}`;
  await checked(git, gitDir, ['check-ref-format', ref]);
  await checked(git, gitDir, ['fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', '--', repository, ref]);
  const commit = (await checked(git, gitDir, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}'])).toString('utf8').trim();
  if (!sha.test(commit)) throw new Error('Invalid Git commit');
  return { repository, branch: input.branch, commit, gitDir, subdirectory: input.subdirectory };
}

/** Validate each tree record before reading blobs; reject links and gitlinks. */
export function parseSyncTree(data: Uint8Array, snapshot: PinnedSnapshot): readonly { path: string; oid: string }[] {
  const buf = Buffer.from(data);
  if (buf.length > 16 * 1024 * 1024) throw new Error('Git tree exceeds the size limit');
  if (buf.length && buf.at(-1) !== 0) throw new Error('Truncated Git tree');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  const prefix = `${snapshot.subdirectory ? snapshot.subdirectory + '/' : ''}src/dev/`;
  const result: { path: string; oid: string }[] = [];
  const seen = new Set<string>();
  for (const record of text.split('\0')) {
    if (!record) continue;
    const match = /^(\d{6}) (\w+) ([a-f0-9]{40}|[a-f0-9]{64})\t(.+)$/u.exec(record);
    if (!match) throw new Error('Invalid Git tree record');
    const [, mode, type, oid, full] = match;
    if (!full!.startsWith(prefix)) continue;
    const path = full!.slice(prefix.length);
    if (mode !== '100644' || type !== 'blob') throw new Error('Unsupported managed source file mode');
    if (!path || path.length > 4096 || !safeParts(path) || seen.has(path)) throw new Error('Unsafe or duplicate managed source path');
    seen.add(path); result.push({ path, oid: oid! });
    if (result.length > 20000) throw new Error('Managed source exceeds the file limit');
  }
  if (!result.length) throw new Error('Pinned snapshot has no managed source files');
  return result.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** Validate workspace roots and source tree ancestry without following symlinks. */
async function checkRoots(workspace: string): Promise<string> {
  if (!isAbsolute(workspace) || await realpath(workspace) !== workspace) throw new Error('Workspace path is not canonical');
  const src = join(workspace, 'src');
  const dev = join(src, 'dev');
  const srcStat = await lstat(src); const devStat = await lstat(dev);
  if (!srcStat.isDirectory() || srcStat.isSymbolicLink() || !devStat.isDirectory() || devStat.isSymbolicLink()) throw new Error('Managed source roots must be directories');
  if (await realpath(src) !== src || await realpath(dev) !== dev) throw new Error('Managed source root changed');
  return src;
}

/** Stage tracked bytes using Git blobs rather than checkout filters or hooks. */
export async function stagePinnedSyncSnapshot(git: BinaryGit, snapshot: PinnedSnapshot, workspace: string,
  progress?: (done: number, total: number) => void): Promise<{ stage: string; paths: readonly string[] }> {
  if (!sha.test(snapshot.commit)) throw new Error('Invalid Git commit');
  const src = await checkRoots(workspace);
  const entries = parseSyncTree(await checked(git, snapshot.gitDir, ['ls-tree', '-r', '-z', '--full-tree', snapshot.commit]), snapshot);
  const stage = await mkdtemp(join(src, '.sync-stage-'));
  let totalBytes = 0;
  for (const [index, entry] of entries.entries()) {
    // Committed metadata is evidence for planning, never part of the switched source.
    if (entry.path.split('/').includes('.metadata')) { progress?.(index + 1, entries.length); continue; }
    const target = join(stage, ...entry.path.split('/'));
    const rel = relative(stage, target);
    if (!rel || rel.startsWith('..'+sep) || isAbsolute(rel)) throw new Error('Staged path escapes source root');
    await mkdir(dirname(target), { recursive: true });
    const bytes = await checked(git, snapshot.gitDir, ['cat-file', 'blob', entry.oid]);
    totalBytes += bytes.length;
    if (bytes.length > 32 * 1024 * 1024 || totalBytes > 256 * 1024 * 1024) throw new Error('Managed source exceeds the byte limit');
    await writeFile(target, bytes, { flag: 'wx', mode: 0o644 });
    progress?.(index + 1, entries.length);
  }
  return { stage, paths: entries.filter(entry => !entry.path.split('/').includes('.metadata')).map(entry => `src/dev/${entry.path}`) };
}

/**
 * Switch a complete prepared tree into place; preserve the old tree at a unique backup path.
 * This unregistered primitive replaces all src/dev, including Platform. Do not wire
 * it to Sync until the replacement boundary for filters is explicitly resolved.
 * On failure installing stage, restore original; if restore also fails, report
 * the exact recovery path. Caller must retain backup until it is safe to remove.
 */
export async function switchStagedSyncTree(workspace: string, stage: string,
  move: typeof rename = rename): Promise<{ backup: string }> {
  const src = await checkRoots(workspace);
  if (dirname(stage) !== src || !/^\.sync-stage-[A-Za-z0-9]+$/u.test(stage.slice(src.length + 1))) throw new Error('Invalid staged tree location');
  const stat = await lstat(stage);
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(stage) !== stage) throw new Error('Invalid staged tree');
  const inspect = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!segment.test(entry.name) || entry.isSymbolicLink()) throw new Error('Invalid staged tree entry');
      const path = join(directory, entry.name);
      const info = await lstat(path);
      if (info.isSymbolicLink()) throw new Error('Invalid staged tree entry');
      if (info.isDirectory()) await inspect(path);
      else if (!info.isFile()) throw new Error('Invalid staged tree entry');
    }
  };
  await inspect(stage);
  const holder = await mkdtemp(join(src, '.sync-backup-'));
  const backup = join(holder, 'dev'); const dev = join(src, 'dev');
  await move(dev, backup);
  try { await move(stage, dev); }
  catch {
    try { await move(backup, dev); } catch { throw new Error(`Source replacement failed; restore from ${backup}`); }
    throw new Error('Source replacement failed; original source restored');
  }
  return { backup };
}

/** Read committed `.metadata` documents from the pinned tree, without staging them. */
export async function readCommittedMetadata(git: BinaryGit, snapshot: PinnedSnapshot): Promise<ReadonlyMap<string, string>> {
  const entries = parseSyncTree(await checked(git, snapshot.gitDir, ['ls-tree', '-r', '-z', '--full-tree', snapshot.commit]), snapshot);
  const documents = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.path.split('/').includes('.metadata')) continue;
    const bytes = await checked(git, snapshot.gitDir, ['cat-file', 'blob', entry.oid]);
    if (bytes.length > 1024 * 1024) continue; // a metadata document is small; a large one is not trusted
    documents.set(`src/dev/${entry.path}`, new TextDecoder('utf-8', { fatal: false }).decode(bytes));
  }
  return documents;
}
