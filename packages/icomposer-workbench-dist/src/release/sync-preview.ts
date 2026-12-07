import { lstat, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Scope } from "./plan.ts";

/** Read-only bounded enumeration. Refuse links rather than following them. */
export async function scanSyncLocal(workspace: string, scopes: readonly Scope[] = []): Promise<readonly string[]> {
  if (await realpath(workspace) !== workspace) throw new Error("Workspace path is not canonical");
  const src = join(workspace, "src"); const root = join(src, "dev");
  for (const path of [src, root]) {
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(path) !== path) throw new Error("Managed source root is unavailable or unsafe");
  }
  const found: string[] = []; let visited = 0;
  const visit = async (dir: string, prefix: string, depth: number): Promise<void> => {
    if (depth > 16) throw new Error("Managed source nesting exceeds the limit");
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      // A collocated `.metadata` directory is workspace data, not managed source;
      // its safety is validated during the scoped review instead.
      if (entry.name === '.metadata' && entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (++visited > 30000 || entry.isSymbolicLink()) throw new Error("Managed source contains a link or exceeds the limit");
      const path = join(dir, entry.name); const name = `${prefix}/${entry.name}`; const stat = await lstat(path);
      if (stat.isSymbolicLink()) throw new Error("Managed source contains a link");
      if (stat.isDirectory()) await visit(path, name, depth + 1);
      else if (stat.isFile()) found.push(name);
      else throw new Error("Managed source contains an unsupported entry");
    }
  };
  // Platform is never in the deployable set. For explicit filters, inspect
  // only the named level/group roots; never traverse an excluded symlink.
  const levels = ["BusinessCore", "BusinessRegion", "Tenant"] as const;
  const configured = scopes.length > 0;
  for (const level of levels) {
    const allowed = scopes.filter(scope => scope.recordUsage === level);
    if (configured && !allowed.length) continue;
    const levelPath = join(root, level);
    let levelStat;
    try { levelStat = await lstat(levelPath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    if (!levelStat.isDirectory() || levelStat.isSymbolicLink()) throw new Error("Managed source contains an unsafe selected level");
    for (const entry of await readdir(levelPath, { withFileTypes: true })) {
      if (configured && !allowed.some(scope => scope.group === entry.name)) continue;
      if (entry.isSymbolicLink() || !entry.isDirectory()) throw new Error("Managed source contains an unsafe selected group");
      await visit(join(levelPath, entry.name), `src/dev/${level}/${entry.name}`, 0);
    }
  }
  return found.sort();
}
