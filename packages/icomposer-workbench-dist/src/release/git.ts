import { mkdtemp, rm } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { fingerprint } from "./plan.ts";

import { repositoryAddress } from "./repository-address.ts";
export { repositoryAddress } from "./repository-address.ts";

export type GitDiagnostic = "missing" | "unavailable" | "not-worktree" | "auth-required";
export type Git = (cwd: string, args: readonly string[]) => Promise<{ code: number; stdout: string; diagnostic?: GitDiagnostic }>;
export type Repository = Readonly<{ name: string; address: string | null }>;
export type Discovery = Readonly<{
  state: "configured" | "unlinked" | "missing" | "unavailable";
  repositories: readonly Repository[];
  subdirectory: string;
  defaultRemote: string | null;
}>;
export type BranchLookup =
  | { state: "connected"; branches: string[]; defaultBranch: string | null }
  | { state: "auth-required"; command: string; transport: "ssh" | "https" }
  | { state: "unsupported" | "missing" | "unavailable" | "failed" };
const worktreeSubdir = (root: string, cwd: string) => relative(root, cwd).split(sep).join("/");

/** Only fixed categories cross the subprocess boundary. Bare 403/404 can mean denied access or a missing repo. */
export function classifyGitFailure(stderr: string, operation: string | undefined): GitDiagnostic | undefined {
  if (operation === "rev-parse" && /^fatal: not a git repository(?:\s|$)/m.test(stderr)) return "not-worktree";
  if (operation === "ls-remote" && (
    /^fatal: could not read (?:Username|Password) for [^\r\n]+: terminal prompts disabled\r?$/m.test(stderr)
    || /^fatal: Authentication failed for /m.test(stderr)
    || /^fatal: unable to access [^\r\n]+: The requested URL returned error: 401\r?$/m.test(stderr)
    || /^[^\s@]+@[^\s:]+: Permission denied \((?:publickey|password|keyboard-interactive)(?:,[a-z-]+)*\)\.\r?$/m.test(stderr)
  )) return "auth-required";
  return undefined;
}

async function call(git: Git, cwd: string, args: readonly string[], message: string): Promise<string> {
  try {
    const result = await git(cwd, args);
    if (result.code === 0) return result.stdout;
    if (result.diagnostic === "auth-required") message = "Git authentication is required. Reconnect the repository and retry.";
  } catch { /* Raw Git diagnostics can contain credentials. */ }
  throw new Error(message);
}

export async function discoverRepositories(git: Git, cwd: string): Promise<Discovery> {
  const result = await git(cwd, ["rev-parse", "--show-toplevel"]);
  const empty = { repositories: [], subdirectory: "", defaultRemote: null };
  if (result.code !== 0) return { ...empty, state: result.diagnostic === "missing" ? "missing"
    : result.diagnostic === "not-worktree" ? "unlinked" : "unavailable" };
  const root = result.stdout.trim();
  const subdirectory = worktreeSubdir(root, cwd);
  if (!isAbsolute(root) || subdirectory === ".." || subdirectory.startsWith("../") || isAbsolute(subdirectory)
    || subdirectory.length > 255 || (subdirectory && !safePath(subdirectory))) return { ...empty, state: "unavailable" };
  const remotes = await git(root, ["remote"]);
  if (remotes.code !== 0) return { ...empty, state: "unavailable" };
  const names = remotes.stdout.split(/\r?\n/).filter(Boolean);
  if (!names.length) return { ...empty, state: "unlinked", subdirectory };
  // Never turn an unrepresentable configured name into a manual URL fallback.
  if (names.length > 64 || names.some(name => !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(name))) {
    return { ...empty, state: "unavailable" };
  }
  const repositories: Repository[] = [];
  for (const name of names) {
    const remote = await git(root, ["remote", "get-url", "--", name]);
    if (remote.code !== 0) return { ...empty, state: "unavailable" };
    repositories.push({ name, address: repositoryAddress(remote.stdout.trim()) });
  }
  const suitable = repositories.filter(item => item.address);
  const defaultRemote = suitable.find(item => item.name === "origin")?.name ?? (suitable.length === 1 ? suitable[0]!.name : null);
  return { state: "configured", repositories, subdirectory, defaultRemote };
}

const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export async function listBranches(git: Git, cwd: string, repository: string): Promise<BranchLookup> {
  const address = repositoryAddress(repository);
  if (!address) return { state: "unsupported" };
  const result = await git(cwd, ["ls-remote", "--symref", "--", address, "HEAD", "refs/heads/*"]);
  if (result.code !== 0) {
    if (result.diagnostic === "auth-required") return {
      state: "auth-required", transport: address.startsWith("ssh:") ? "ssh" : "https",
      command: `git ls-remote --symref -- "${address}" HEAD "refs/heads/*"`,
    };
    return { state: result.diagnostic === "missing" || result.diagnostic === "unavailable" ? result.diagnostic : "failed" };
  }
  const branches = new Set<string>();
  let head: string | undefined;
  for (const line of result.stdout.split(/\r?\n/)) {
    const [commit, ref, extra] = line.split("\t");
    if (extra !== undefined || !ref || !commit) continue;
    if (ref === "HEAD" && commit.startsWith("ref: refs/heads/")) head = commit.slice(16);
    if (sha.test(commit) && ref.startsWith("refs/heads/")) {
      const branch = ref.slice(11);
      if (branch.length > 0 && branch.length <= 255 && !/[\x00-\x20\x7f]/.test(branch)) branches.add(branch);
    }
  }
  return { state: "connected", branches: [...branches].sort(), defaultBranch: head && branches.has(head) ? head : null };
}

function safePath(path: string): boolean {
  return path.split("/").every(part => !!part && part !== "." && part !== ".." && !/^[.]git$/i.test(part)
    && !/[\\:\x00-\x1f]/.test(part));
}

/** Pin FETCH_HEAD and read regular blobs by immutable object ID without checking out files. */
export async function prepareGitTree(git: Git, root: string, input: { repository: string; branch: string; subdirectory: string }, include?: (path: string) => boolean) {
  const address = repositoryAddress(input.repository);
  if (!address) throw new Error("Unsupported Git repository address");
  if (!input.branch || input.branch.startsWith("-") || input.branch.length > 255 || /[\x00-\x20]/.test(input.branch)) throw new Error("Invalid Git branch");
  if (input.subdirectory && !safePath(input.subdirectory)) throw new Error("Invalid Git source subdirectory");
  const cwd = await mkdtemp(join(root, "source-"));
  try {
    await call(git, cwd, ["init", "--bare"], "Cannot initialize source snapshot");
    const ref = `refs/heads/${input.branch}`;
    await call(git, cwd, ["check-ref-format", ref], "Invalid Git branch");
    await call(git, cwd, ["fetch", "--no-tags", "--no-recurse-submodules", "--depth=1", "--", address, ref], "Cannot fetch Git branch");
    const commit = (await call(git, cwd, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], "Cannot pin Git commit")).trim();
    if (!sha.test(commit)) throw new Error("Invalid Git commit");
    const tree = input.subdirectory ? `${commit}:${input.subdirectory}` : commit;
    const listing = await call(git, cwd, ["ls-tree", "-rz", "--full-tree", tree], "Git source subdirectory is missing or invalid");
    const files: [string, string][] = [];
    let bytes = 0;
    for (const entry of listing.split("\0").filter(Boolean)) {
      const separator = entry.indexOf("\t");
      if (separator < 0) throw new Error("Invalid Git tree response");
      if (include && !include(entry.slice(separator + 1))) continue;
      const match = /^(100644|100755) blob ([a-f0-9]+)\t(.+)$/s.exec(entry);
      if (!match || !sha.test(match[2]!) || !safePath(match[3]!)) throw new Error("Git source contains an unsupported path or entry");
      if (files.length >= 10000) throw new Error("Git source file limit exceeded");
      const text = await call(git, cwd, ["cat-file", "blob", match[2]!], "Cannot read source blob");
      bytes += Buffer.byteLength(text);
      if (bytes > 32 * 1024 * 1024 || text.includes("\ufffd") || text.includes("\0")) throw new Error("Git source contains unsupported content");
      files.push([match[3]!, text]);
    }
    const content = Object.fromEntries(files);
    return { repository: address, branch: input.branch, commit, content, digest: fingerprint(content) };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
