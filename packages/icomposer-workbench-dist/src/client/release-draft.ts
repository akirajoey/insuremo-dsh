import type { Context } from "@deepseek-ai/cordis";
import { createElement as h, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { postAction } from "../../../ui-insuremo-status/src/client/actions.ts";
import { resolveCurrentWorkspace } from "../../../ui-insuremo-status/src/client/current-workspace.ts";
import { definitiveRefusal, type SyncRunController, type SyncStatusView } from "./sync-status.ts";
import type { Draft, ReleasePreviewService } from "../release/service.ts";
import type { BranchLookup, Discovery } from "../release/git.ts";
import { repositoryAddress } from "../release/repository-address.ts";
import css from "./release-draft.module.css";

type ReleaseContext = Awaited<ReturnType<ReleasePreviewService["context"]>>;
type Snapshot<T> = { subscribe(listener: () => void): () => void; getSnapshot(): T };
type WorkspaceList = { phase: string; items: readonly { workspaceId: string; path: string; sessionIds: readonly string[] }[] };
type ReleaseScope = { workspaceId: string; sessionId?: string; identity: string };
type View = { scope: ReleaseScope; context: ReleaseContext } | null;
type EligibleContext = Extract<ReleaseContext, { eligible: true }> & {
  syncStatus?: SyncStatus | null;
  /** Host-verified conversation that started the latest run; absent when unverifiable. */
  syncOrigin?: Readonly<{ sessionId: string }> | Readonly<{ reason: string }>;
};
type Summary = Awaited<ReturnType<ReleasePreviewService["prepare"]>>;
type Scope = Draft["scopes"][number];
/** Read-only environment options of the current target (module/group directory). */
type CatalogValue = Readonly<{
  modules: readonly { code: string; name: string; ambiguous?: true }[];
  groups: readonly { module: string; group: string; name: string; ambiguous?: true }[];
  conflicts?: readonly { kind: "module" | "group"; module: string; group?: string }[];
  environment: string; tenant: string; observedAt: string;
}>;
/** One lazy option read, keyed by the identity it belongs to. */
type Options<T> = Readonly<{ state: "idle" | "loading" | "ready" | "failed"; identity: string; value?: T; message?: string }>;
const SOURCE_LEVELS = ["Platform", "BusinessCore", "BusinessRegion", "Tenant"] as const;
const scopeKeyOf = (entry: { recordUsage: string; module: string; group: string }): string =>
  JSON.stringify([entry.recordUsage, entry.module, entry.group]);
const optionLabel = (entry: { recordUsage: string; module: string; group: string }): string =>
  `${entry.recordUsage} / ${entry.module} / ${entry.group}`;
type Page = Awaited<ReturnType<ReleasePreviewService["page"]>>;
type SyncPreview = Readonly<{ planId?: string; digest?: string; reviewKey?: string; commit: string; repository: string; branch: string;
  profile: string; tenant: string; scopes: readonly Scope[]; selectedFiles: number; pushFiles?: number;
  replaceLocal: number; removeLocal: number; batches: number; roots?: number; changedRoots?: number; unchangedRoots?: number;
  issues: readonly { path?: string; reason: string }[]; executable: boolean; blockedReason?: string;
  remote?: { create: readonly string[]; update: readonly string[]; unconfirmed: readonly {path: string; reason: string}[] };
  creation?: { metadata: "present" | "absent" | "invalid"; tracked: number; missing: readonly string[];
    issues: readonly { path: string; reason: string }[]; blocked: string } }>;
type SyncStatus = Readonly<{ planId: string; phase: "claimed" | "preflight" | "replacing" | "pushing" | "finished" | "blocked";
  replaced: number; replaceTotal: number; batches: number; batch: number; processed: number; pushTotal: number;
  succeeded: number; failed: number; unknown: number; skipped: number; elapsedMs: number;
  conflicts: readonly string[]; message?: string; origin?: Readonly<{ sessionId: string } | { reason: string }> }>;
/** Confirm-time deletion data, all read-only until the final confirm. */
type DeletionUnitView = Readonly<{ name: string; icmpGroup: string; path: string; files: readonly string[] }>;
type DeleteBlocked = Readonly<{ code: "ambiguous-owner" | "incomplete-asset" | "unsupported-kind" | "unmappable-path"; reason: string }>;
type DeleteContext = Readonly<{ environment: string; tenant: string; units: readonly (DeletionUnitView & { blocked?: DeleteBlocked })[];
  rejected: readonly { key: string; path: string; reason: string }[]; assets: number; selected: number; files: number;
  repositories: readonly { label: string; url: string }[]; repositoryIssue?: string }>;
type DeleteRun = Readonly<{ results: readonly { name: string; icmpGroup: string; owner: string;
  status: "deleted" | "failed" | "unconfirmed" | "skipped"; reason?: string; reply?: string; upstreamStatus?: number }[];
  deleted: number; failed: number; unconfirmed: number; skipped: number; requested: number;
  stopped: boolean; stoppedReason?: string; complete: boolean }>;
type ConfirmState =
  | Readonly<{ step: "loading"; planId: string }>
  | Readonly<{ step: "ready"; planId: string; context: DeleteContext; repositories: readonly { label: string; url: string }[] }>
  | Readonly<{ step: "running"; planId: string; context: DeleteContext }>
  | Readonly<{ step: "done"; planId: string; run: DeleteRun }>
  | Readonly<{ step: "failed"; planId: string; message: string; context?: DeleteContext }>;

/** Presentation helpers for the pane; no data shape changes. */
const fileNameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const commitLabel = (commit: string): string => commit.slice(0, 8);
const fetchedLabel = (iso: string): string => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : `${at.toISOString().slice(11, 19)} UTC`;
};
/** Same order as the Advanced overrides form and the draft payload: usage / module / group. */
const scopeLabel = (entry: { recordUsage: string; group: string; module?: string }): string =>
  [entry.recordUsage, entry.module, entry.group].filter((part): part is string => typeof part === "string" && part.length > 0).join(" / ");
const categoryLabel = (category: string): string => category === "unconfirmed" ? "unconfirmed" : category;
/** The server resolves the selection against its own current plan rows. */
const selectionPayload = (current: { all: boolean; keys: Set<string> }) =>
  current.all ? { kind: "all" as const, exceptions: [...current.keys] } : { kind: "keys" as const, keys: [...current.keys] };

/**
 * Read-only path-membership result. The list holds added and deleted
 * project-relative paths and their counts; there is no changed/unchanged
 * category and no code pane, because file contents are never compared.
 * Diagnostics (an incomplete scoped download, an ambiguous group) stay visible
 * above the path list so a missing deletion can never look like agreement, and
 * an empty list never claims more than the wider state proves.
 */
export function DiffPreview({ context, workspaceId, draft, originSessionId, controller, branchReady = true, connecting = false }: {
  context: EligibleContext; workspaceId: string; draft: Draft; originSessionId?: string; controller: SyncRunController;
  branchReady?: boolean; connecting?: boolean;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [syncPreview, setSyncPreview] = useState<SyncPreview | null>(null);
  const [syncRun, setSyncRun] = useState<SyncStatus | null>(null);
  // All-mode stores exclusions; individual-mode stores inclusions. The plan id
  // prevents selection from ever being applied to a different preview.
  const [selection, setSelection] = useState<{ planId: string; all: boolean; keys: Set<string> } | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [deleteRepository, setDeleteRepository] = useState("");
  const [deleteBranches, setDeleteBranches] = useState<Options<readonly string[]>>({ state: "idle", identity: "" });
  const [deleteBranch, setDeleteBranch] = useState("");
  const [deleteMessage, setDeleteMessage] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const step = 100;
  const run = async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (request.current) return;
    const abort = new AbortController();
    request.current = abort;
    setError("");
    setBusy(true);
    try { await operation(abort.signal); }
    finally {
      request.current = null;
      if (!abort.signal.aborted) setBusy(false);
    }
  };
  const readPage = async (planId: string, next: number, signal: AbortSignal) => {
    const result = await postAction<Page>("release-draft", { operation: "page", workspaceId, planId, offset: next, limit: step }, signal);
    if (signal.aborted) return;
    if (result.ok) { setPage(result.result); setOffset(next); }
    else {
      if (result.error.code === "stale-preview") { setSummary(null); setPage(null); setSelection(null); setConfirmState(null); }
      setError(result.error.message);
    }
  };
  const generate = () => {
    // A branch lookup in flight may still change the saved branch.
    if (connecting) return;
    void run(async signal => {
      setSummary(null);
      setPage(null);
      setSelection(null);
      setConfirmState(null);
      const result = await postAction<Summary>("release-draft", { operation: "prepare", workspaceId, target: context.target, revision: draft.revision }, signal);
      if (signal.aborted) return;
      if (!result.ok) { setError(result.error.message); return; }
      setSummary(result.result);
      await readPage(result.result.id, 0, signal);
    });
  };
  /**
   * Display is the app controller's snapshot for this run, so the pane, the card
   * in the originating chat and the terminal notice never disagree. The
   * controller polls by (workspaceId, planId) and outlives this pane.
   */
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, () => ({ entries: [] }));
  const tracked = snapshot.entries.find(entry => entry.workspaceId === workspaceId && entry.planId === syncPreview?.planId) ?? null;
  useEffect(() => { if (tracked?.status) setSyncRun(tracked.status); }, [tracked?.status]);
  useEffect(() => {
    const status = context.syncStatus;
    if (!status) return;
    setSyncRun(status);
    // The run's conversation comes from the Host, never from whichever chat is
    // mounted here; an unverified origin keeps the run in Release only.
    const verified = context.syncOrigin;
    controller.adopt({ workspaceId, planId: status.planId,
      originSessionId: verified !== undefined && 'sessionId' in verified ? verified.sessionId : null, status });
  }, [workspaceId, context.syncStatus?.planId]);
  const startSync = () => void run(async () => {
    if (!syncPreview?.planId || !syncPreview.digest || !syncPreview.reviewKey) return;
    const planId = syncPreview.planId;
    // Hand the confirmed start to the app controller before the Host answers, so
    // switching chats or unmounting while the request is pending loses nothing.
    // The origin is the conversation that confirmed, not whichever chat is shown
    // when the reply lands; `track` ignores a later origin for the same run.
    controller.track({ workspaceId, planId, originSessionId: originSessionId ?? '', status: null });
    const started = await postAction<SyncStatus>("release-draft", { operation: "sync-execute", workspaceId,
      planId, digest: syncPreview.digest, reviewKey: syncPreview.reviewKey,
      revision: draft.revision, target: context.target, ...(originSessionId ? { originSessionId } : {}) });
    if (!started.ok) {
      // Only a definitive refusal drops the run. A lost or aborted reply may hide
      // an accepted start, so the controller keeps reading status by plan id.
      if (definitiveRefusal(started.error.code)) { controller.drop(workspaceId, planId); }
      setError(started.error.message);
      return;
    }
    // Even when this response arrives after a chat switch or an abort, the status
    // is adopted by the run that is already tracked; nothing is sent again.
    controller.applyStartStatus(workspaceId, planId, started.result as SyncStatusView);
    setSyncRun(started.result);
  });
  const prepareSync = () => void run(async signal => {
    setSyncPreview(null);
    setSyncRun(null);
    const response = await postAction<SyncPreview>("release-draft", { operation: "sync-prepare", workspaceId,
      revision: draft.revision, target: context.target }, signal);
    if (signal.aborted) return;
    if (!response.ok) { setError(response.error.message); return; }
    setSyncPreview(response.result);
  });
  const changePage = (next: number) => void run(async signal => {
    if (!summary) return;
    await readPage(summary.id, next, signal);
  });
  /**
   * Confirm-time deletion. Until the user presses the final confirm button this
   * only reads the asset mapping and the repository/branch lists; no deletion
   * request exists in the flow before that.
   */
  const beginRemoval = async () => {
    if (!summary || !activeSelection || busy || reason) return;
    const planId = summary.id;
    const digest = summary.digest;
    setConfirmState({ step: "loading", planId });
    const mapped = await postAction<DeleteContext>("release-draft", { operation: "delete-context", workspaceId, planId, digest,
      selection: selectionPayload(activeSelection) });
    if (!mapped.ok) { setConfirmState({ step: "failed", planId, message: mapped.error.message }); return; }
    if (mapped.result.repositoryIssue !== undefined) {
      setConfirmState({ step: "failed", planId, message: mapped.result.repositoryIssue, context: mapped.result });
      return;
    }
    setDeleteMessage(`Delete ${mapped.result.assets} selected iComposer asset${mapped.result.assets === 1 ? "" : "s"} via Workbench`);
    setConfirmState({ step: "ready", planId, context: mapped.result, repositories: mapped.result.repositories });
  };
  const readyConfirm = confirmState?.step === "ready" ? confirmState : null;
  useEffect(() => {
    if (!readyConfirm || !deleteRepository) return;
    const controller = new AbortController();
    setDeleteBranches({ state: "loading", identity: deleteRepository });
    void postAction<{ branches: readonly string[] }>("release-draft", { operation: "delete-branches", workspaceId, repository: deleteRepository }, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result.ok) { setDeleteBranches({ state: "failed", identity: deleteRepository, message: result.error.message }); return; }
        setDeleteBranches({ state: "ready", identity: deleteRepository, value: result.result.branches });
        setDeleteBranch(current => result.result.branches.includes(current) ? current : result.result.branches[0] ?? "");
      });
    return () => controller.abort();
  }, [readyConfirm?.planId, deleteRepository, workspaceId]);
  const confirmDeletion = async () => {
    const ready = readyConfirm;
    if (!ready || deleting || !deleteRepository || !deleteBranch || !deleteMessage.trim()) return;
    if (!summary || !activeSelection) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const outcome = await postAction<DeleteRun>("release-draft", { operation: "delete-execute", workspaceId,
        planId: ready.planId, digest: summary.digest, selection: selectionPayload(activeSelection),
        repository: deleteRepository, branch: deleteBranch, commitMessage: deleteMessage.trim() });
      if (!outcome.ok) { setDeleteError(outcome.error.message); return; }
      finishRemoval(ready.planId, outcome.result);
      setDeleteRepository(""); setDeleteBranches({ state: "idle", identity: "" }); setDeleteBranch(""); setDeleteError("");
    } finally { setDeleting(false); }
  };
  const finishRemoval = (planId: string, run: DeleteRun) => {
    setConfirmState({ step: "done", planId, run });
    setSelection(null);
  };

  const stored = context.draft;
  const scopeList = draft.scopes ?? [];
  const storedScopes = stored.scopes ?? [];
  const sameScopes = scopeList.length === storedScopes.length
    && scopeList.every((entry, index) => scopeKeyOf(entry) === scopeKeyOf(storedScopes[index]!));
  const saved = draft.revision > 0 && draft.revision === stored.revision && draft.repository === stored.repository
    && draft.branch === stored.branch && draft.subdirectory === stored.subdirectory
    && sameScopes && draft.legacyScope === undefined && stored.legacyScope === undefined;
  /**
   * The first failing precondition, in the order the Release pane asks for it.
   * While a branch lookup is in flight the branch is undecided, not unconnected,
   * so the player is told to wait rather than to connect again.
   */
  const reason = !context.target ? (context.targetIssue?.message ?? "Select a Profile in the Profile Picker.")
    : draft.legacyScope ? "Repair the saved Advanced overrides: select complete scopes or clear them."
    : !saved ? "Save the draft to compare the fetched branch."
    : !connecting && (!branchReady || !draft.branch || !draft.repository) ? "Connect the repository and choose a branch."
    : connecting ? "Waiting for the branch check to finish."
    : "";
  const emptyText = summary && page && page.matched === 0
    ? summary.totals.unconfirmed > 0
      // A partial inventory proves no difference only among the paths it read.
      ? `No confirmed differences. ${summary.totals.unconfirmed} path${summary.totals.unconfirmed === 1 ? " is an unconfirmed addition" : "s are unconfirmed additions"}.`
      : summary.diagnostics.length > 0
        ? "No differences were found among the paths this read covered."
        : "No added or deleted paths in this scope."
    : "";
  const shown = page ? `${offset + 1}–${offset + page.items.length} of ${page.matched}` : "";
  const activeSelection = summary && selection?.planId === summary.id ? selection : null;
  const selectedCount = !summary || !activeSelection ? 0 : activeSelection.all
    ? Math.max(0, summary.totals.deleted - activeSelection.keys.size) : activeSelection.keys.size;
  const toggleDeleted = (key: string) => {
    if (!summary || busy || reason) return;
    setSelection(previous => {
      const current = previous?.planId === summary.id ? previous : { planId: summary.id, all: false, keys: new Set<string>() };
      const keys = new Set(current.keys);
      if (keys.has(key)) keys.delete(key); else keys.add(key);
      return { ...current, keys };
    });
    setConfirmState(null);
  };
  return h("section", { className: css.result, "aria-label": "Release comparison" },
    h("div", { className: css.actions },
      h("button", {
        type: "button", className: `${css.action} ${css.actionPrimary}`, disabled: busy || reason !== "",
        "aria-busy": busy ? "true" : undefined, onClick: generate,
      }, busy ? "Loading…" : error ? "Retry diff" : "Generate diff"),
      h("button", { type: "button", className: `${css.action} ${css.actionQuiet}`, disabled: busy || reason !== "", onClick: prepareSync }, "Prepare Sync")),
    syncPreview ? h("div", { className: css.section, role: "region", "aria-label": "Sync preview" },
      h("p", { className: css.sectionTitle }, syncPreview.executable ? "Sync preview · ready to confirm" : "Sync preview · execution unavailable"),
      h("p", { className: css.status }, `Commit ${syncPreview.commit}; ${syncPreview.profile} / ${syncPreview.tenant}`),
      h("p", { className: css.status }, `Scope: ${syncPreview.scopes.length ? syncPreview.scopes.map(scopeLabel).join("; ") : "All eligible non-Platform scopes"}. Platform excluded.`),
      h("p", { className: css.status }, "Native push metadata stays in the temporary project and is not copied to this workspace."),
      h("p", { className: css.status }, `${syncPreview.selectedFiles} Git files; ${syncPreview.replaceLocal} existing local paths to replace; ${syncPreview.removeLocal} local-only paths; ${syncPreview.batches} planned batches. Unselected local groups were not scanned.`),
      syncPreview.changedRoots !== undefined ? h("p", { className: css.status }, `${syncPreview.changedRoots} groups to replace; ${syncPreview.unchangedRoots ?? 0} identical groups kept in place. All eligible Git files remain in the remote plan.`) : null,
      syncPreview.remote ? h('div', { 'aria-label': 'Remote classification' },
        h('p', { className: css.status }, `Create in ${syncPreview.tenant}: ${syncPreview.remote.create.length} (creation unavailable); Update existing: ${syncPreview.remote.update.length}; Unconfirmed: ${syncPreview.remote.unconfirmed.length}.`),
        ...syncPreview.remote.update.map(path => h('p', { key: `update:${path}`, className: css.status }, `Update existing: ${path}`)),
        ...syncPreview.remote.unconfirmed.map(item => h('p', { key: `unconfirmed:${item.path}`, className: css.status }, `Unconfirmed: ${item.path} — ${item.reason}`))) : null,
      syncPreview.creation ? h('div', { 'aria-label': 'Creation metadata' },
        h('p', { className: css.status }, `Committed creation metadata: ${syncPreview.creation.metadata} (${syncPreview.creation.tracked} tracked). Missing required fields: ${syncPreview.creation.missing.length ? syncPreview.creation.missing.join(', ') : 'none'}.`),
        h('p', { className: css.status }, syncPreview.creation.blocked),
        ...syncPreview.creation.issues.map(item => h('p', { key: `metadata:${item.path}`, className: `${css.notice} ${css.alertNotice}` }, `${item.path}: ${item.reason}`))) : null,
      ...syncPreview.issues.map((issue, index) => h("p", { key: index, className: `${css.notice} ${css.alertNotice}` }, `${issue.path ? issue.path + ": " : ""}${issue.reason}`)),
      syncPreview.executable
        ? h("div", { className: css.actions },
            h("button", { type: "button", className: `${css.action} ${css.actionPrimary}`, disabled: busy || syncRun !== null && !["finished", "blocked"].includes(syncRun.phase),
              onClick: startSync }, "Sync now"))
        : h("p", { className: css.status }, syncPreview.blockedReason ?? "Resolve the listed blockers before Sync can run.")) : null,
    syncRun ? h("div", { className: css.section, role: "status", "aria-label": "Sync progress" },
      h("p", { className: css.sectionTitle }, `Sync ${syncRun.phase}`),
      h("p", { className: css.status }, `${syncRun.replaced}/${syncRun.replaceTotal} scope groups switched; batch ${syncRun.batch}/${syncRun.batches}; ${syncRun.processed}/${syncRun.pushTotal} files; ${Math.round(syncRun.elapsedMs / 1000)}s`),
      h("p", { className: css.status }, `${syncRun.succeeded} succeeded, ${syncRun.failed} failed, ${syncRun.unknown} unknown, ${syncRun.skipped} skipped`),
      syncRun.conflicts.length ? h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" },
        `${syncRun.conflicts.length} file(s) need a conflict strategy: ${syncRun.conflicts.slice(0, 5).join(", ")}${syncRun.conflicts.length > 5 ? " …" : ""}`) : null,
      syncRun.message ? h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" }, syncRun.message) : null,
      h("p", { className: css.status }, "API and Function push results require explicit save and compile evidence. Other unverified outcomes are reported as unknown."),
      h("p", { className: css.status }, syncRun.origin && 'sessionId' in syncRun.origin
        ? "Start and outcome were recorded in this chat's session."
        : `Chat status was not recorded (${syncRun.origin?.reason ?? 'no originating session'}).`)) : null,
    reason ? h("p", { className: css.status, role: "status" }, reason) : null,
    error ? h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" }, error) : null,
    summary ? h("div", { className: css.result },
      h("div", { className: css.provenance },
        h("span", { className: css.branchChip, title: summary.source.repository }, summary.source.branch),
        h("code", { className: css.sha, title: summary.source.commit }, commitLabel(summary.source.commit)),
        summary.source.fetchedAt ? h("span", { className: css.fetched }, `fetched ${fetchedLabel(summary.source.fetchedAt)}`) : null),
      h("ul", { className: css.counts, "aria-label": "Path totals" },
        h("li", { className: css.count, key: "added" },
          h("span", { className: css.dot, "data-tone": "added", "aria-hidden": "true" }),
          h("span", null, "added: "), h("span", { className: css.countValue }, String(summary.totals.added))),
        h("li", { className: css.count, key: "deleted" },
          h("span", { className: css.dot, "data-tone": "deleted", "aria-hidden": "true" }),
          h("span", null, "deleted: "), h("span", { className: css.countValue }, String(summary.totals.deleted))),
        summary.totals.unconfirmed > 0
          ? h("li", { className: css.count, key: "unconfirmed" },
              h("span", { className: css.dot, "data-tone": "unconfirmed", "aria-hidden": "true" }),
              h("span", null, "unconfirmed additions: "), h("span", { className: css.countValue }, String(summary.totals.unconfirmed)))
          : null),
      summary.diagnostics.length
        ? h("ul", { className: css.rows, "aria-label": "Diagnostics" }, ...summary.diagnostics.map((entry, index) => h("li", { key: `${entry.reason}-${index}`, className: css.notice },
            h("span", null, scopeLabel(entry.scope)),
            h("span", null, entry.reason))))
        : null,
      h("details", { className: css.meta },
        h("summary", { className: css.metaSummary }, "Details"),
        h("dl", { className: css.metaList },
          h("dt", { className: css.metaTerm }, "Repository"),
          h("dd", { className: css.metaValue }, h("code", null, summary.source.repository)),
          h("dt", { className: css.metaTerm }, "Branch"),
          h("dd", { className: css.metaValue }, summary.source.branch),
          h("dt", { className: css.metaTerm }, "Commit"),
          h("dd", { className: css.metaValue }, h("code", null, summary.source.commit)),
          summary.source.subdirectory
            ? h("dt", { className: css.metaTerm }, "Subdirectory") : null,
          summary.source.subdirectory
            ? h("dd", { className: css.metaValue }, summary.source.subdirectory) : null,
          h("dt", { className: css.metaTerm }, "Fetched"),
          h("dd", { className: css.metaValue }, summary.source.fetchedAt),
          h("dt", { className: css.metaTerm }, "Scope"),
          h("dd", { className: css.metaValue }, "scopes" in summary
            ? summary.scopes.map(entry => `${scopeLabel(entry)}${entry.reason ? ` — ${entry.reason}` : ""}`).join("; ")
            : scopeLabel(summary.scope)))),
      emptyText ? h("p", { className: css.empty }, emptyText) : null,
      summary.totals.deleted > 0 ? h("div", { className: css.deletionControls, role: "group", "aria-label": "Deletion selection" },
        h("span", { className: css.selectionCount, role: "status" }, `${selectedCount} selected`),
        h("button", { type: "button", className: `${css.action} ${css.actionQuiet} ${css.actionInline}`, disabled: busy || !!reason || confirmState !== null,
          onClick: () => { setSelection({ planId: summary.id, all: true, keys: new Set() }); setConfirmState(null); } }, "Select all"),
        h("button", { type: "button", className: `${css.action} ${css.actionQuiet} ${css.actionInline}`, disabled: busy || !!reason || selectedCount === 0 || confirmState !== null,
          onClick: () => { setSelection(null); setConfirmState(null); } }, "Clear selection"),
        h("button", { type: "button", className: `${css.action} ${css.actionQuiet} ${css.actionInline}`, disabled: busy || !!reason || selectedCount === 0 || confirmState !== null,
          onClick: () => void beginRemoval() }, "Remove")) : null,
      confirmState === null ? null
        : confirmState.step === "loading" ? h("p", { className: css.status, role: "status" }, "Reading assets, repositories and branches…")
        : confirmState.step === "failed" ? h("div", { className: css.actions },
            h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" }, confirmState.message),
            h("button", { type: "button", className: `${css.action} ${css.actionQuiet}`, onClick: () => setConfirmState(null) }, "Close"))
        : confirmState.step === "ready" ? (() => {
            const ready = confirmState;
            const context2 = ready.context;
            const ineligible = context2.units.filter(unit => unit.blocked !== undefined);
            const blocked = context2.rejected.length > 0 || ineligible.length > 0 || context2.assets === 0;
            return h("div", { className: css.confirm, role: "group", "aria-label": "Confirm deletion" },
              h("h4", { className: css.sectionTitle }, `${context2.assets} asset${context2.assets === 1 ? "" : "s"} will be deleted from ${context2.environment} / ${context2.tenant}`),
              h("ul", { className: css.rows, "aria-label": "Assets to delete" }, ...context2.units.map(unit => h("li", { key: `${unit.icmpGroup}/${unit.name}`, className: css.row, title: unit.path },
                h("span", { className: css.dot, "data-tone": "deleted", "aria-hidden": "true" }),
                h("span", { className: css.rowBody },
                  h("span", { className: css.rowName }, unit.name),
                  h("span", { className: css.rowPath }, `${unit.icmpGroup} · ${unit.files.length} file${unit.files.length === 1 ? "" : "s"} · ${unit.path}`))))),
              context2.rejected.length > 0 ? h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" },
                `${context2.rejected.length} selected row(s) cannot be mapped to an iComposer asset: ${context2.rejected.map(entry => entry.path).join(", ")}. Clear them from the selection to continue.`) : null,
              ineligible.length > 0 ? h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" },
                `${ineligible.length} of ${context2.selected} selected asset(s) cannot be deleted from here: ${ineligible[0]!.blocked!.reason}. Clear them from the selection to continue.`) : null,
              h("label", { className: css.field }, h("span", { className: css.fieldLabel }, "Repository"),
                h("select", { className: css.control, value: deleteRepository, disabled: deleting,
                  onChange: (event: FormEvent<HTMLSelectElement>) => { setDeleteRepository(event.currentTarget.value); setDeleteBranch(""); } },
                  h("option", { value: "" }, "Choose a repository"),
                  ...ready.repositories.map(item => h("option", { key: item.url, value: item.url }, item.label)))),
              deleteRepository === "" ? null : deleteBranches.state === "loading" ? h("p", { className: css.status, role: "status" }, "Reading branches…")
                : deleteBranches.state === "failed" ? h("div", { className: css.actions },
                    h("p", { className: css.notice, role: "alert" }, deleteBranches.message ?? "The branch list could not be read."),
                    h("button", { type: "button", className: `${css.action} ${css.actionQuiet}`,
                      onClick: () => setDeleteRepository(current => current ? `${current}` : " ") }, "Retry branches"))
                : h("label", { className: css.field }, h("span", { className: css.fieldLabel }, "Branch"),
                    h("select", { className: css.control, value: deleteBranch, disabled: deleting,
                      onChange: (event: FormEvent<HTMLSelectElement>) => setDeleteBranch(event.currentTarget.value) },
                      h("option", { value: "" }, "Choose a branch"), ...(deleteBranches.value ?? []).map(name => h("option", { key: name, value: name }, name)))),
              h("label", { className: css.field }, h("span", { className: css.fieldLabel }, "Commit message"),
                h("input", { className: css.control, value: deleteMessage, maxLength: 255, disabled: deleting,
                  onChange: (event: FormEvent<HTMLInputElement>) => setDeleteMessage(event.currentTarget.value) })),
              deleteError ? h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" }, deleteError) : null,
              h("div", { className: css.actions },
                h("button", { type: "button", className: `${css.action} ${css.actionQuiet}`, disabled: deleting, onClick: () => setConfirmState(null) }, "Cancel"),
                h("button", { type: "button", className: `${css.action} ${css.actionPrimary}`,
                  disabled: deleting || blocked || !deleteRepository || !deleteBranch || !deleteMessage.trim(), onClick: () => void confirmDeletion() },
                  deleting ? "Deleting…" : `Delete ${context2.assets} asset${context2.assets === 1 ? "" : "s"}`)));
          })()
        : h("div", { className: css.confirm, role: "group", "aria-label": "Deletion result" },
            h("h4", { className: css.sectionTitle }, confirmState.run.complete
              ? `${confirmState.run.deleted} removal request${confirmState.run.deleted === 1 ? "" : "s"} succeeded (upstream HTTP 200)`
              : `${confirmState.run.deleted} of ${confirmState.run.requested} removal requests succeeded (upstream HTTP 200)`),
            confirmState.run.complete ? null : h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" },
              confirmState.run.stoppedReason ?? (confirmState.run.unconfirmed > 0
                ? "Some removal requests did not return HTTP 200. Review their status before retrying."
                : "Some removal requests did not succeed. Review their status before retrying.")),
            h("ul", { className: css.rows, "aria-label": "Deletion results" }, ...confirmState.run.results.map(entry => h("li", { key: `${entry.icmpGroup}/${entry.name}`, className: css.row },
              h("span", { className: css.dot, "data-tone": entry.status === "deleted" ? "added" : "deleted", "aria-hidden": "true" }),
              h("span", { className: css.rowBody },
                h("span", { className: css.rowName }, entry.name),
                h("span", { className: css.rowPath }, `${entry.status === "deleted" ? "Removal request succeeded" : entry.status === "unconfirmed" && entry.upstreamStatus !== undefined && entry.upstreamStatus >= 200 && entry.upstreamStatus < 300 ? "Removal request acknowledged · outcome unconfirmed" : entry.status}${entry.upstreamStatus !== undefined ? ` · upstream HTTP ${entry.upstreamStatus}` : ""}${entry.reason ? ` · ${entry.reason}` : entry.reply ? ` · reply: ${entry.reply}` : ""}`))))),
            h("p", { className: css.status }, confirmState.run.complete
              ? "Each removal request returned upstream HTTP 200."
              : "Review the results before taking further action."),
            h("div", { className: css.actions },
              h("button", { type: "button", className: `${css.action} ${css.actionQuiet}`, onClick: () => setConfirmState(null) }, "Close"))),
      page?.items.length
        ? h("ul", { className: css.rows, "aria-label": "Compared paths" }, ...page.items.map(item => h("li", { key: item.key, className: css.row, title: item.path },
            item.category === "deleted"
              ? h("input", { type: "checkbox", className: css.deletionCheckbox, "aria-label": `Select deletion: ${item.path}`,
                  checked: activeSelection ? (activeSelection.all ? !activeSelection.keys.has(item.key) : activeSelection.keys.has(item.key)) : false,
                  disabled: busy || !!reason, onChange: () => toggleDeleted(item.key) })
              : h("span", { className: css.dot, "data-tone": item.category, "aria-hidden": "true" }),
            h("span", { className: css.rowBody },
              h("span", { className: css.rowName }, fileNameOf(item.path)),
              h("span", { className: css.rowPath }, item.path)),
            h("span", { className: css.rowTag }, categoryLabel(item.category)))))
        : null,
      page && page.matched > 0
        ? h("div", { className: css.pager },
            h("span", { className: css.pagerInfo }, shown),
            h("div", { className: css.pagerActions },
              offset > 0 ? h("button", { type: "button", className: `${css.action} ${css.actionQuiet} ${css.actionInline}`, disabled: busy, onClick: () => changePage(Math.max(0, offset - step)) }, "Previous paths") : null,
              page.next !== null ? h("button", { type: "button", className: `${css.action} ${css.actionQuiet} ${css.actionInline}`, disabled: busy, onClick: () => changePage(page.next!) }, "Next paths") : null))
        : null) : null);
}
const kind = "icomposer-release";
const id = "@icomposer/workbench/release";
const title = () => "Release";

/**
 * The Release scope is the shared current-workspace identity: the right
 * sidebar's on-screen Session, resolved by the same module the Profile Picker
 * uses, so a selection made in the Picker addresses the workspace this pane
 * reads. The pane has no main-view feed of its own, so the seat is the only
 * source here and no selection means no scope (Release is simply not offered).
 */
export function resolveScope(session: string | undefined, workspaces: WorkspaceList): ReleaseScope | null {
  const current = resolveCurrentWorkspace(session, undefined, workspaces);
  return current.kind === "workspace"
    ? { workspaceId: current.workspaceId, sessionId: current.sessionId, identity: JSON.stringify([current.sessionId, current.workspaceId, current.canonicalPath]) }
    : null;
}

function DraftForm({ scope, context, refresh, controller }: { scope: ReleaseScope; context: Extract<ReleaseContext, { eligible: true }>; refresh: () => void; controller: SyncRunController }) {
  const [draft, setDraft] = useState(context.draft);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [discovery, setDiscovery] = useState<Discovery>();
  const [discovering, setDiscovering] = useState(true);
  const [remote, setRemote] = useState("");
  const [url, setUrl] = useState(context.draft.repository);
  const [branchLookup, setBranchLookup] = useState<BranchLookup>();
  const [connecting, setConnecting] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [catalog, setCatalog] = useState<Options<CatalogValue>>({ state: "idle", identity: "" });
  const [directories, setDirectories] = useState<Options<{ directories: readonly string[]; commit: string }>>({ state: "idle", identity: "" });
  const [pickerLevel, setPickerLevel] = useState<string>("Tenant");
  const [pickerModule, setPickerModule] = useState("");
  const [pickerSearch, setPickerSearch] = useState("");
  const pendingLookup = useRef<AbortController | null>(null);
  const pendingOptions = useRef<AbortController | null>(null);
  const { target } = context;

  // Options are read lazily and re-keyed: a changed target or branch invalidates
  // the previous read instead of silently reusing stale directories.
  const catalogIdentity = JSON.stringify([scope.workspaceId, target?.profile, target?.revision, target?.environment, target?.tenant]);
  const directoriesIdentity = JSON.stringify([scope.workspaceId, draft.repository, draft.branch]);
  const readCatalog = async (identity: string) => {
    pendingOptions.current?.abort();
    const controller = new AbortController();
    pendingOptions.current = controller;
    setCatalog(previous => ({ state: "loading", identity, ...(previous.identity === identity && previous.value ? { value: previous.value } : {}) }));
    const outcome = await postAction<CatalogValue>("release-draft", { operation: "catalog", workspaceId: scope.workspaceId }, controller.signal);
    if (controller.signal.aborted) return;
    setCatalog(outcome.ok ? { state: "ready", identity, value: outcome.result }
      : { state: "failed", identity, message: outcome.error.message });
  };
  const readDirectories = async (identity: string) => {
    const controller = new AbortController();
    pendingOptions.current = controller;
    setDirectories({ state: "loading", identity });
    const outcome = await postAction<{ directories: readonly string[]; commit: string }>("release-draft",
      { operation: "directories", workspaceId: scope.workspaceId, repository: draft.repository, branch: draft.branch }, controller.signal);
    if (controller.signal.aborted) return;
    setDirectories(outcome.ok ? { state: "ready", identity, value: outcome.result }
      : { state: "failed", identity, message: outcome.error.message });
  };
  useEffect(() => () => pendingOptions.current?.abort(), []);
  useEffect(() => {
    if (!advancedOpen || target === null) return;
    if (catalog.state === "ready" && catalog.identity === catalogIdentity) return;
    if (catalog.state === "loading" && catalog.identity === catalogIdentity) return;
    void readCatalog(catalogIdentity);
  }, [advancedOpen, catalogIdentity]);
  useEffect(() => {
    if (!advancedOpen || !draft.repository || !draft.branch) return;
    if (directories.state === "ready" && directories.identity === directoriesIdentity) return;
    if (directories.state === "loading" && directories.identity === directoriesIdentity) return;
    void readDirectories(directoriesIdentity);
  }, [advancedOpen, directoriesIdentity]);

  const scopes = draft.scopes ?? [];
  const toggleScope = (level: string, module: string, group: string) => {
    const entry = { recordUsage: level, module, group };
    const key = scopeKeyOf(entry);
    setDraft(current => {
      const list = current.scopes ?? [];
      return { ...current, scopes: list.some(item => scopeKeyOf(item) === key)
        ? list.filter(item => scopeKeyOf(item) !== key) : [...list, entry] };
    });
  };
  const removeScope = (entry: { recordUsage: string; module: string; group: string }) => {
    const key = scopeKeyOf(entry);
    setDraft(current => ({ ...current, scopes: (current.scopes ?? []).filter(item => scopeKeyOf(item) !== key) }));
  };
  const clearScopes = () => setDraft(current => ({ ...current, scopes: [], legacyScope: undefined }));
  const issueFor = (entry: { recordUsage: string; module: string; group: string }): string | undefined => {
    if (catalog.state !== "ready" || catalog.value === undefined) return undefined;
    const catalogValue = catalog.value;
    const module = catalogValue.modules.find(candidate => candidate.code === entry.module);
    if (module === undefined) return "module not in this environment";
    if (module.ambiguous === true) return "module identity is ambiguous in this environment";
    const group = catalogValue.groups.find(candidate => candidate.module === entry.module && candidate.group === entry.group);
    if (group === undefined) return "group not in this environment";
    if (group.ambiguous === true) return "group identity is ambiguous in this environment";
    return undefined;
  };
  const cancelLookup = () => {
    pendingLookup.current?.abort();
    setConnecting(false);
    setBranchLookup(undefined);
    setMessage("");
  };
  const connect = async (repository: string) => {
    cancelLookup();
    const address = repositoryAddress(repository);
    if (!address) { setBranchLookup({ state: "unsupported" }); return; }
    const controller = new AbortController();
    pendingLookup.current = controller;
    setConnecting(true);
    const outcome = await postAction<BranchLookup>("release-draft", {
      operation: "branches", workspaceId: scope.workspaceId, repository: address,
    }, controller.signal);
    if (controller.signal.aborted) return;
    setConnecting(false);
    if (!outcome.ok) { setBranchLookup({ state: "unavailable" }); return; }
    setBranchLookup(outcome.result);
    const result = outcome.result;
    if (result.state === "connected") setDraft(current => ({ ...current, repository: address,
      branch: result.branches.includes(current.branch) ? current.branch : result.defaultBranch ?? "" }));
  };
  const selectRemote = (name: string, info: Discovery) => {
    cancelLookup();
    const address = info.repositories.find(item => item.name === name)?.address ?? "";
    setRemote(name);
    setDraft(current => ({ ...current, repository: address }));
    if (address) void connect(address);
  };
  const discover = async (saved: Draft) => {
    cancelLookup();
    setDiscovering(true);
    const controller = new AbortController();
    pendingLookup.current = controller;
    const outcome = await postAction<Discovery>("release-draft", { operation: "repositories", workspaceId: scope.workspaceId }, controller.signal);
    if (controller.signal.aborted) return;
    setDiscovering(false);
    if (!outcome.ok) { setDiscovery(undefined); return; }
    const info = outcome.result;
    setDiscovery(info);
    if (saved.revision === 0) setDraft(current => ({ ...current, subdirectory: info.subdirectory }));
    if (info.state === "configured") {
      const savedRemote = info.repositories.find(item => item.address && item.address === saved.repository);
      selectRemote(savedRemote?.name ?? info.defaultRemote ?? "", info);
    }
  };
  useEffect(() => {
    void discover(context.draft);
    return () => pendingLookup.current?.abort();
  }, [scope.workspaceId]);
  const pendingSave = useRef<AbortController | null>(null);
  useEffect(() => () => pendingSave.current?.abort(), []);
  const branchReady = branchLookup?.state === "connected" && branchLookup.branches.includes(draft.branch);
  const canSave = !discovering && !connecting && branchReady;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSave || pendingSave.current) return;
    const controller = new AbortController();
    pendingSave.current = controller;
    setBusy(true);
    setMessage("");
    const { revision, legacyScope, ...fields } = draft;
    const payload = { ...fields, scopes: fields.scopes ?? [], ...(legacyScope ? { legacyScope } : {}) };
    const outcome = await postAction<Draft>("release-draft", { operation: "save", workspaceId: scope.workspaceId, revision, fields: payload }, controller.signal);
    pendingSave.current = null;
    if (controller.signal.aborted) return;
    setBusy(false);
    if (outcome.ok) {
      setDraft(outcome.result);
      setMessage("Draft saved");
      refresh();
    } else setMessage(outcome.error.message);
  };
  const field = (label: string, value: string, change: (value: string) => void, maxLength = 255, key = label) =>
    h("label", { className: css.field, key }, h("span", { className: css.fieldLabel }, label),
      h("input", { className: css.control, value, maxLength, onChange: (event: FormEvent<HTMLInputElement>) => change(event.currentTarget.value) }));
  const notFound = discovery?.state === "missing" || discovery?.state === "unavailable";
  /** Branch selection, kept out of the argument list so its nesting stays readable. */
  const branchField = branchLookup?.state === "connected"
    ? (branchLookup.branches.length > 0
        ? h("label", { className: css.field },
            h("span", { className: css.fieldLabel }, "Branch"),
            h("select", {
              className: css.control, value: draft.branch,
              onChange: (event: FormEvent<HTMLSelectElement>) => {
                const branch = event.currentTarget.value;
                setDraft(current => ({ ...current, branch }));
              },
            },
              h("option", { value: "", disabled: true }, "Choose a branch"),
              ...branchLookup.branches.map(branch => h("option", { key: branch, value: branch }, branch))))
        : h("p", { className: css.status, role: "status" }, "This repository has no branches."))
    : null;
  return h("form", { className: css.root, onSubmit: save },
    // Target first: the environment the comparison runs against.
    target
      ? h("div", { className: css.target },
          h("div", { className: css.targetRow }, h("span", { className: css.targetLabel }, "Profile"), h("span", { className: css.targetValue }, target.profile)),
          h("div", { className: css.targetRow }, h("span", { className: css.targetLabel }, "Tenant"), h("span", { className: css.targetValue }, target.tenant)),
          h("div", { className: css.targetRow }, h("span", { className: css.targetLabel }, "Environment"), h("span", { className: css.targetValue }, target.environment)))
      : h("div", { className: css.actions },
          h("p", { className: `${css.notice} ${css.alertNotice}`, role: "alert" }, context.targetIssue?.message ?? "Select a valid target in the Profile Picker."),
          h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", onClick: refresh }, "Refresh target")),

    h("section", { className: css.section, "aria-label": "Source" },
      h("h3", { className: css.sectionTitle }, "Source"),
      discovering ? h("p", { className: css.status, role: "status" }, "Checking workspace Git remotes…") : null,
      !discovering && (!discovery || notFound)
        ? h("div", { className: css.actions },
            h("p", { className: css.notice, role: "status" }, discovery?.state === "missing"
              ? "Git was not found on the Workbench host. Install Git or add it to the host PATH."
              : "Git remotes could not be checked. Verify Git and workspace access on the Workbench host."),
            h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", onClick: () => void discover(draft) }, "Retry discovery"))
        : null,
      !discovering && discovery?.state === "configured"
        ? h("div", { className: css.section },
            discovery.repositories.length === 1
              ? h("p", { className: css.status }, `Git remote: ${discovery.repositories[0]!.name}`)
              : h("label", { className: css.field }, h("span", { className: css.fieldLabel }, "Git remote"),
                  h("select", { className: css.control, value: remote,
                    onChange: (event: FormEvent<HTMLSelectElement>) => selectRemote(event.currentTarget.value, discovery),
                  }, h("option", { value: "", disabled: true }, "Choose a remote"), ...discovery.repositories.map(item =>
                    h("option", { key: item.name, value: item.name }, item.address ? item.name : `${item.name} (unsupported)`)))),
            (remote ? !discovery.repositories.find(item => item.name === remote)?.address : !discovery.repositories.some(item => item.address))
              ? h("p", { className: css.notice, role: "status" }, "Configured Git remote URL is unsupported. Use a credential-free HTTPS or ssh:// URL in your Git configuration.") : null,
            branchLookup && branchLookup.state !== "connected" && draft.repository
              ? h("div", { className: css.actions },
                  h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", onClick: () => void connect(draft.repository) }, "Retry connection")) : null)
        : null,
      !discovering && discovery?.state === "unlinked"
        ? h("div", { className: css.section },
            field("Git repository URL", url, value => { cancelLookup(); setUrl(value); }, 2048),
            h("div", { className: css.actions },
              h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", disabled: !url || connecting, onClick: () => void connect(url) },
                branchLookup?.state === "auth-required" || branchLookup?.state === "failed" ? "Retry connection" : "Connect")))
        : null,
      connecting ? h("p", { className: css.status, role: "status" }, "Checking branches…") : null,
      branchLookup?.state === "auth-required"
        ? h("div", { className: css.actions, role: "status" },
            h("p", { className: css.notice }, "Git authentication is required. Run this command in an external terminal on the Workbench host as the same OS user, then retry the connection."),
            h("code", { className: `${css.rowPath} ${css.notice}` }, branchLookup.command),
            h("p", { className: css.status }, branchLookup.transport === "https"
              ? "Use your configured Git credential manager and its browser sign-in or native credential prompt. Keep credentials out of the repository URL and the Release pane."
              : "Use your configured SSH key or agent. Enter the key passphrase only at the native SSH prompt."))
        : null,
      branchLookup?.state === "unsupported" ? h("p", { className: css.status, role: "status" }, "Enter a supported HTTPS or ssh:// Git URL without credentials or query parameters.") : null,
      branchLookup?.state === "missing" ? h("p", { className: css.status, role: "status" }, "Git was not found on the Workbench host. Check the host PATH and retry.") : null,
      branchLookup?.state === "unavailable" ? h("p", { className: css.status, role: "status" }, "Git could not complete the check. Check host Git settings and retry.") : null,
      branchLookup?.state === "failed" ? h("p", { className: css.status, role: "status" }, "Git could not read branches. Check repository access, the URL, and the host network.") : null,
      branchField),
      h("details", { className: css.advanced, onToggle: (event: FormEvent<HTMLDetailsElement>) => setAdvancedOpen(event.currentTarget.open) },
        h("summary", { className: css.advancedSummary },
          h("span", null, "Advanced overrides"),
          h("span", { className: css.scopeBadge }, scopes.length === 0 ? "Automatic" : `${scopes.length} selected`)),
        h("div", { className: css.advancedBody },
          // Source subdirectory: one of the project directories the branch holds.
          h("label", { className: css.field },
            h("span", { className: css.fieldLabel }, "Source subdirectory"),
            directories.state === "ready" && directories.value !== undefined
              ? h("select", {
                  className: css.control, value: directories.value.directories.includes(draft.subdirectory) ? draft.subdirectory : "",
                  onChange: (event: FormEvent<HTMLSelectElement>) => {
                    // Read the value before the updater runs: React nulls currentTarget after the handler.
                    const subdirectory = event.currentTarget.value;
                    setDraft(current => ({ ...current, subdirectory }));
                  },
                },
                  ...directories.value.directories.map(directory => h("option", { key: directory || "root", value: directory },
                    directory === "" ? "Repository root" : directory)))
              : h("input", {
                  className: css.control, value: draft.subdirectory, maxLength: 255,
                  onChange: (event: FormEvent<HTMLInputElement>) => setDraft(current => ({ ...current, subdirectory: event.currentTarget.value })),
                })),
          directories.state === "loading" ? h("p", { className: css.status, role: "status" }, "Reading branch directories…") : null,
          directories.state === "failed" ? h("div", { className: css.actions },
            h("p", { className: css.notice, role: "alert" }, directories.message ?? "Branch directories could not be read."),
            h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", onClick: () => void readDirectories(directoriesIdentity) }, "Retry directories")) : null,
          directories.state === "ready" && directories.value !== undefined && !directories.value.directories.includes(draft.subdirectory)
            ? h("p", { className: css.notice, role: "status" }, "The saved subdirectory is not in this branch. Choose one above or keep it to see the mismatch when you generate the diff.") : null,

          // Scope picker: Record usage narrows the Git level, Module narrows the group list.
          h("div", { className: css.pickerGrid },
            h("label", { className: css.field },
              h("span", { className: css.fieldLabel }, "Record usage"),
              h("select", { className: css.control, value: pickerLevel,
                onChange: (event: FormEvent<HTMLSelectElement>) => setPickerLevel(event.currentTarget.value) },
                ...SOURCE_LEVELS.map(level => h("option", { key: level, value: level }, level)))),
            h("label", { className: css.field },
              h("span", { className: css.fieldLabel }, "Module"),
              h("select", { className: css.control, value: pickerModule, disabled: catalog.state !== "ready",
                onChange: (event: FormEvent<HTMLSelectElement>) => setPickerModule(event.currentTarget.value) },
                h("option", { value: "" }, catalog.state === "ready" ? "All modules" : "Modules unavailable"),
                ...(catalog.value?.modules ?? []).map(module => h("option", { key: module.code, value: module.code }, module.code))))),
          h("label", { className: css.field },
            h("span", { className: css.fieldLabel }, "Find a group"),
            h("input", { className: css.control, type: "search", value: pickerSearch, maxLength: 128, placeholder: "Filter by group or module code",
              onChange: (event: FormEvent<HTMLInputElement>) => setPickerSearch(event.currentTarget.value) })),
          catalog.state === "loading" ? h("p", { className: css.status, role: "status" }, "Reading environment modules and groups…") : null,
          catalog.state === "failed" ? h("div", { className: css.actions },
            h("p", { className: css.notice, role: "alert" }, catalog.message ?? "The environment catalog could not be read."),
            h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", onClick: () => void readCatalog(catalogIdentity) }, "Retry options")) : null,
          catalog.state === "ready" && catalog.value !== undefined ? (() => {
            const value = catalog.value!;
            const needle = pickerSearch.trim().toLowerCase();
            // A module whose own identity is contradictory makes every group under
            // it unusable, so those rows are shown but never offered as a choice.
            const ambiguousModules = new Set(value.modules.filter(module => module.ambiguous === true).map(module => module.code));
            const groups = value.groups.filter(group => (pickerModule === "" || group.module === pickerModule)
              && (needle === "" || group.group.toLowerCase().includes(needle) || group.name.toLowerCase().includes(needle)
                || group.module.toLowerCase().includes(needle)));
            return groups.length === 0
              ? h("p", { className: css.empty }, "No group matches this filter.")
              : h("ul", { className: css.groupList, "aria-label": "Available groups" }, ...groups.slice(0, 200).map(group => {
                  const key = scopeKeyOf({ recordUsage: pickerLevel, module: group.module, group: group.group });
                  const checked = scopes.some(item => scopeKeyOf(item) === key);
                  // A contradictory identity is shown so the directory stays
                  // discoverable, but it is not offered as a valid choice.
                  const ambiguous = group.ambiguous === true || ambiguousModules.has(group.module);
                  return h("li", { key, className: css.groupRow },
                    h("label", { className: css.groupLabel, "data-ambiguous": ambiguous ? "true" : undefined },
                      h("input", { type: "checkbox", checked, disabled: ambiguous,
                        onChange: () => { if (!ambiguous) toggleScope(pickerLevel, group.module, group.group); } }),
                      h("span", { className: css.groupName }, group.group),
                      h("span", { className: css.groupModule, title: group.module }, ambiguous ? `${group.module} · ambiguous` : group.module)));
                }));
          })() : null,
          scopes.length > 0
            ? h("div", { className: css.section },
                h("h4", { className: css.sectionTitle }, `${scopes.length} selected`),
                h("ul", { className: css.selectedList, "aria-label": "Selected scopes" }, ...scopes.map(entry => h("li", { key: scopeKeyOf(entry), className: css.selectedRow },
                  h("span", { className: css.selectedLabel }, optionLabel(entry)),
                  issueFor(entry) ? h("span", { className: css.selectedIssue }, issueFor(entry)) : null,
                  h("button", { className: `${css.action} ${css.actionQuiet} ${css.actionInline}`, type: "button",
                    "aria-label": `Remove ${optionLabel(entry)}`, onClick: () => removeScope(entry) }, "Remove")))),
                h("div", { className: css.actions },
                  h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", onClick: clearScopes }, "Clear all (automatic)")))
            : h("p", { className: css.empty }, catalog.state === "ready"
                ? "Nothing selected: Generate diff compares every scope the branch holds."
                : "Nothing selected yet."),
          draft.legacyScope
            ? h("div", { className: css.actions },
                h("p", { className: css.notice, role: "alert" }, `A saved scope is incomplete: ${optionLabel(draft.legacyScope)}. Select complete scopes above, or clear it to compare automatically.`),
                h("button", { className: `${css.action} ${css.actionQuiet}`, type: "button", onClick: clearScopes }, "Clear the saved scope"))
            : null)),

    // Save stays a quiet outline control; Generate diff is the pane's primary action.
    h("div", { className: css.actions },
      h("button", { className: `${css.action} ${css.actionQuiet}`, type: "submit", disabled: busy || !canSave }, "Save draft")),

    h(DiffPreview, { key: JSON.stringify([context.target, context.draft.revision, draft, url, remote]), context, draft, workspaceId: scope.workspaceId, originSessionId: scope.sessionId, controller, branchReady, connecting }),
    message ? h("p", { className: css.status, role: "status" }, message) : null);
}

type Sidebar = { mounted: Snapshot<string | undefined>; openTab(kind: string): void };
type Definition = { id: string; kind: string; title: () => string; canOpen(): boolean; guide?: readonly { id: string; order: number; title(): string }[] };
type SidebarTabs = { register(definition: Definition): () => void };
type SlotFace = { inject(name: string, register: () => () => void): () => void; register(entry: { name: string; key: string }, body: () => ReturnType<typeof h>): () => void };
type ReleaseClientContext = Context & { inject(keys: string[], apply: (ctx: Context) => void): unknown };

/** Keep the aggregate usable on hosts without the right sidebar extension seats. */
export function mountReleaseDraftClient(ctx: Context, controller: SyncRunController): void {
  (ctx as ReleaseClientContext).inject(["sidebarRightTabs", "sidebarRight", "workspaces", "slots"], child => {
    const tabs = child.get<SidebarTabs>("sidebarRightTabs")!;
    const sidebar = child.get<Sidebar>("sidebarRight")!;
    const workspaces = child.get<{ list: Snapshot<WorkspaceList> }>("workspaces")!;
    const slots = child.get<SlotFace>("slots")!;
    if (!sidebar.mounted?.getSnapshot || !workspaces.list?.getSnapshot) return;
    child.effect(() => {
      let view: View = null;
      let request: AbortController | undefined;
      let activeScope: ReleaseScope | null = null;
      let releaseType: (() => void) | undefined;
      let guideVisible: boolean | undefined;
      let throttle: number | undefined;
      let poll: number | undefined;
      let panes = 0;
      const listeners = new Set<() => void>();
      const eligible = () => view?.context.eligible === true && activeScope?.identity === view.scope.identity;
      const setView = (next: View) => {
        view = next;
        const guide = eligible();
        if (guide !== guideVisible) {
          releaseType?.();
          guideVisible = guide;
          releaseType = tabs.register({ id, kind, title, canOpen: eligible, ...(guide ? { guide: [{ id: "release", order: 60, title }] } : {}) });
        }
        for (const listener of listeners) listener();
      };
      const refresh = () => {
        const nextScope = resolveScope(sidebar.mounted.getSnapshot(), workspaces.list.getSnapshot());
        if (activeScope?.identity !== nextScope?.identity) {
          request?.abort();
          request = undefined;
          activeScope = nextScope;
          setView(null);
        }
        if (!nextScope || request) return;
        const controller = new AbortController();
        request = controller;
        void postAction<ReleaseContext>("release-draft", { operation: "context", workspaceId: nextScope.workspaceId }, controller.signal)
          .then(result => {
            if (request !== controller || controller.signal.aborted) return;
            setView(result.ok ? { scope: nextScope, context: result.result } : null);
          }).finally(() => { if (request === controller) request = undefined; });
      };
      const identityNow = () => resolveScope(sidebar.mounted.getSnapshot(), workspaces.list.getSnapshot())?.identity ?? null;
      /**
       * One context request per burst: a scope identity change refreshes at once,
       * any other store emission coalesces into a single trailing refresh.
       */
      const onStoreChange = () => {
        if (identityNow() !== (activeScope?.identity ?? null)) {
          if (throttle !== undefined) { window.clearTimeout(throttle); throttle = undefined; }
          refresh();
          return;
        }
        if (throttle !== undefined) return;
        throttle = window.setTimeout(() => {
          throttle = undefined;
          // A closed pane with a resolved view needs no background refresh.
          if (panes === 0 && view !== null) return;
          refresh();
        }, 250);
      };
      const startPolling = () => { if (poll === undefined) poll = window.setInterval(refresh, 15000); };
      const stopPolling = () => { if (poll !== undefined) { window.clearInterval(poll); poll = undefined; } };
      function ReleasePane() {
        const current = useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => view);
        // The open pane refreshes at once and polls; closing it stops the poll.
        useEffect(() => {
          panes += 1;
          if (panes === 1) { refresh(); startPolling(); }
          return () => { panes -= 1; if (panes === 0) stopPolling(); };
        }, []);
        if (!current?.context.eligible) return h("p", { role: "status" }, "Release is unavailable for this workspace.");
        return h(DraftForm, { key: current.scope.identity, scope: current.scope, context: current.context, refresh, controller });
      }
      setView(null);
      const releasePane = slots.inject("sidebar.right.pane.tab", () => slots.register({ name: "sidebar.right.pane.tab", key: id }, ReleasePane));
      const releaseSession = sidebar.mounted.subscribe(onStoreChange);
      const releaseWorkspace = workspaces.list.subscribe(onStoreChange);
      // Returning from the Profile Picker must retarget without a restart.
      const onVisible = () => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        refresh();
      };
      const canListen = typeof window !== "undefined" && typeof window.addEventListener === "function";
      if (canListen) window.addEventListener("focus", onVisible);
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") document.addEventListener("visibilitychange", onVisible);
      // Boot probe: resolves the scope identity so the guide entry can appear before the pane opens.
      refresh();
      return () => {
        stopPolling();
        if (throttle !== undefined) { window.clearTimeout(throttle); throttle = undefined; }
        request?.abort();
        if (canListen) window.removeEventListener("focus", onVisible);
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") document.removeEventListener("visibilitychange", onVisible);
        releaseWorkspace();
        releaseSession();
        releasePane();
        releaseType?.();
      };
    }, "Workbench release draft sidebar");
  });
}
