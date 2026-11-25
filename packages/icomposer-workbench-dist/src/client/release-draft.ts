import type { Context } from "@deepseek-ai/cordis";
import { createElement as h, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { postAction } from "../../../ui-insuremo-status/src/client/actions.ts";
import type { Draft, ReleasePreviewService } from "../release/service.ts";
import type { BranchLookup, Discovery } from "../release/git.ts";
import { repositoryAddress } from "../release/repository-address.ts";

type ReleaseContext = Awaited<ReturnType<ReleasePreviewService["context"]>>;
type Snapshot<T> = { subscribe(listener: () => void): () => void; getSnapshot(): T };
type WorkspaceList = { phase: string; items: readonly { workspaceId: string; path: string; sessionIds: readonly string[] }[] };
type ReleaseScope = { workspaceId: string; identity: string };
type View = { scope: ReleaseScope; context: ReleaseContext } | null;
type EligibleContext = Extract<ReleaseContext, { eligible: true }>;
type Summary = Awaited<ReturnType<ReleasePreviewService["prepare"]>>;
type Page = Awaited<ReturnType<ReleasePreviewService["page"]>>;
type Detail = Awaited<ReturnType<ReleasePreviewService["detail"]>>;

export function DiffPreview({ context, workspaceId, draft, branchReady = true, connecting = false }: {
  context: EligibleContext; workspaceId: string; draft: Draft; branchReady?: boolean; connecting?: boolean;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [page, setPage] = useState<Page | null>(null);
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const run = async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setBusy(true);
    try { await operation(controller.signal); }
    finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const readPage = async (planId: string, next: number, signal: AbortSignal) => {
    const result = await postAction<Page>("release-draft", { operation: "page", workspaceId, planId, offset: next }, signal);
    if (signal.aborted) return;
    if (result.ok) { setPage(result.result); setOffset(next); }
    else {
      if (result.error.code === "stale-preview") { setSummary(null); setPage(null); }
      setError(result.error.message);
    }
  };
  const generate = () => {
    // A branch lookup in flight may still change the saved branch.
    if (connecting) return;
    void run(async signal => {
    setSummary(null);
    setPage(null);
    setDetail(null);
    const result = await postAction<Summary>("release-draft", { operation: "prepare", workspaceId, target: context.target, revision: draft.revision }, signal);
    if (signal.aborted) return;
    if (!result.ok) { setError(result.error.message); return; }
    setSummary(result.result);
    await readPage(result.result.id, 0, signal);
    });
  };
  const changePage = (next: number) => void run(async signal => {
    if (!summary) return;
    setDetail(null);
    await readPage(summary.id, next, signal);
  });
  const showDetail = (asset: string) => void run(async signal => {
    if (!summary) return;
    setDetail(null);
    const result = await postAction<Detail>("release-draft", { operation: "detail", workspaceId, planId: summary.id, asset }, signal);
    if (signal.aborted) return;
    if (result.ok) setDetail(result.result);
    else {
      if (result.error.code === "stale-preview") { setSummary(null); setPage(null); }
      setError(result.error.message);
    }
  });
  const renderFiles = (label: string, files: Record<string, string> | undefined) => h("section", null,
    h("h4", null, label), files ? Object.entries(files).map(([path, text]) => h("pre", { key: path, style: { overflow: "auto" } }, `${path}\n${text}`)) : h("p", null, "No file"));
  const stored = context.draft;
  const saved = draft.revision > 0 && draft.revision === stored.revision && draft.repository === stored.repository
    && draft.branch === stored.branch && draft.subdirectory === stored.subdirectory
    && draft.scope.recordUsage === stored.scope.recordUsage && draft.scope.module === stored.scope.module && draft.scope.group === stored.scope.group;
  const anyScope = Object.values(draft.scope).some(value => value.trim());
  const scopeReady = Object.values(draft.scope).every(value => value.trim());
  /**
   * The first failing precondition, in the order the Release pane asks for it.
   * While a branch lookup is in flight the branch is undecided, not unconnected,
   * so the player is told to wait rather than to connect again.
   */
  const reason = !context.target ? (context.targetIssue?.message ?? "Select a Profile in the Profile Picker.")
    : anyScope && !scopeReady ? "Fill every Advanced override field, or clear them to compare all source scopes."
    : !saved ? "Save the draft to compare the pinned branch."
    : !connecting && (!branchReady || !draft.branch || !draft.repository) ? "Connect the repository and choose a branch."
    : connecting ? "Waiting for the branch check to finish."
    : "";
  return h("section", { "aria-label": "Release diff" },
    h("button", { type: "button", disabled: busy || reason !== "", onClick: generate },
      busy ? "Loading diff…" : error ? "Retry diff" : "Generate diff"),
    reason ? h("p", { role: "status" }, reason) : null,
    error ? h("p", { role: "alert" }, error) : null,
    summary ? h("div", null,
      h("p", null, `${summary.target.profile} · ${summary.target.environment} · ${summary.target.tenant}`),
      "scopes" in summary
        ? h("ul", { "aria-label": "Resolved scopes" }, ...summary.scopes.map(entry => h("li", { key: `${entry.recordUsage}/${entry.group}` },
            `${entry.recordUsage} / ${entry.group}${entry.module ? ` / ${entry.module}` : ""} — ${entry.state === "observed" ? `${entry.assets} assets` : `blocked: ${entry.reason}`}`)))
        : h("p", null, `Scope ${summary.scope.recordUsage} / ${summary.scope.module} / ${summary.scope.group}`),
      h("p", null, "Pinned commit ", h("code", null, summary.source.commit)),
      summary.observed ? h("p", { role: "status" }, "Observed comparison. Inventory completeness is unconfirmed. Only matching file sets contribute to changed and unchanged counts.") : null,
      h("ul", { "aria-label": "Diff totals" }, ...Object.entries(summary.totals)
        .filter(([category]) => !summary.observed || (category !== "added" && category !== "deleted"))
        .map(([category, count]) => h("li", { key: category }, `${summary.observed && category === "blocked" ? "unconfirmed" : category}: ${count}`))),
      page?.matched === 0 ? h("p", null, summary.observed ? "No assets were observed in this scope." : "No assets in this scope.") : null,
      !summary.observed && page?.matched && !summary.totals.added && !summary.totals.changed && !summary.totals.deleted && !summary.totals.blocked ? h("p", null, "No differences in this scope.") : null,
      page?.items.length ? h("ul", { "aria-label": "Compared assets" }, ...page.items.map(item => h("li", { key: item.key },
        h("button", { type: "button", disabled: busy, onClick: () => showDetail(item.key) }, `${summary.observed && item.category === "blocked" ? "unconfirmed" : item.category} · ${item.identity.kind} · ${item.identity.name}`),
        item.reason ? h("span", null, ` ${item.reason}`) : null))) : null,
      offset > 0 ? h("button", { type: "button", disabled: busy, onClick: () => changePage(Math.max(0, offset - 25)) }, "Previous assets") : null,
      page && page.next !== null ? h("button", { type: "button", disabled: busy, onClick: () => changePage(page.next!) }, "Next assets") : null,
      detail ? h("div", null, h("h3", null, detail.identity.name), detail.status === "too-large" ? h("p", null, "Asset content exceeds the display limit.")
        : h("div", null, renderFiles("Environment", detail.before), renderFiles("Pinned Git branch", detail.after))) : null) : null);
}
const kind = "icomposer-release";
const id = "@icomposer/workbench/release";
const title = () => "Release";

function resolveScope(session: string | undefined, workspaces: WorkspaceList): ReleaseScope | null {
  if (!session || workspaces.phase !== "ready") return null;
  const item = workspaces.items.find(row => row.sessionIds.includes(session));
  return item ? { workspaceId: item.workspaceId, identity: JSON.stringify([session, item.workspaceId, item.path]) } : null;
}

function DraftForm({ scope, context, refresh }: { scope: ReleaseScope; context: Extract<ReleaseContext, { eligible: true }>; refresh: () => void }) {
  const [draft, setDraft] = useState(context.draft);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [discovery, setDiscovery] = useState<Discovery>();
  const [discovering, setDiscovering] = useState(true);
  const [remote, setRemote] = useState("");
  const [url, setUrl] = useState(context.draft.repository);
  const [branchLookup, setBranchLookup] = useState<BranchLookup>();
  const [connecting, setConnecting] = useState(false);
  const pendingLookup = useRef<AbortController | null>(null);
  const { target } = context;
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
    const { revision, ...fields } = draft;
    const outcome = await postAction<Draft>("release-draft", { operation: "save", workspaceId: scope.workspaceId, revision, fields }, controller.signal);
    pendingSave.current = null;
    if (controller.signal.aborted) return;
    setBusy(false);
    if (outcome.ok) {
      setDraft(outcome.result);
      setMessage("Draft saved");
      refresh();
    } else setMessage(outcome.error.message);
  };
  const field = (label: string, value: string, change: (value: string) => void, maxLength = 255) =>
    h("label", { key: label, style: { display: "grid", gap: 4 } }, label,
      h("input", { value, maxLength, onChange: (event: FormEvent<HTMLInputElement>) => change(event.currentTarget.value) }));
  return h("form", { onSubmit: save, style: { display: "grid", gap: 10, padding: 12 } },
    h("h2", null, "Release configuration"),
    target ? h("p", null, `${target.profile} · ${target.environment} · ${target.tenant}`)
      : h("div", null,
          h("p", { role: "alert" }, context.targetIssue?.message ?? "Select a valid target in the Profile Picker."),
          h("button", { type: "button", onClick: refresh }, "Refresh target")),
    h("fieldset", { disabled: busy, style: { display: "grid", gap: 8 } },
      h("legend", null, "Source"),
      discovering ? h("p", { role: "status" }, "Checking workspace Git remotes…") : null,
      !discovering && (!discovery || discovery.state === "missing" || discovery.state === "unavailable") ? h("div", null,
        h("p", { role: "status" }, discovery?.state === "missing"
          ? "Git was not found on the Workbench host. Install Git or add it to the host PATH."
          : "Git remotes could not be checked. Verify Git and workspace access on the Workbench host."),
        h("button", { type: "button", onClick: () => void discover(draft) }, "Retry discovery")) : null,
      !discovering && discovery?.state === "configured" ? h("div", null,
        discovery.repositories.length === 1 ? h("p", null, `Git remote: ${discovery.repositories[0]!.name}`)
          : h("label", null, "Git remote", h("select", { value: remote,
            onChange: (event: FormEvent<HTMLSelectElement>) => selectRemote(event.currentTarget.value, discovery),
          }, h("option", { value: "", disabled: true }, "Choose a remote"), ...discovery.repositories.map(item =>
            h("option", { key: item.name, value: item.name }, item.address ? item.name : `${item.name} (unsupported)`)))),
        (remote ? !discovery.repositories.find(item => item.name === remote)?.address : !discovery.repositories.some(item => item.address))
          ? h("p", { role: "status" }, "Configured Git remote URL is unsupported. Use a credential-free HTTPS or ssh:// URL in your Git configuration.") : null,
        branchLookup && branchLookup.state !== "connected" && draft.repository
          ? h("button", { type: "button", onClick: () => void connect(draft.repository) }, "Retry connection") : null) : null,
      !discovering && discovery?.state === "unlinked" ? h("div", null,
        field("Git repository URL", url, value => { cancelLookup(); setUrl(value); }, 2048),
        h("button", { type: "button", disabled: !url || connecting, onClick: () => void connect(url) },
          branchLookup?.state === "auth-required" || branchLookup?.state === "failed" ? "Retry connection" : "Connect")) : null,
      connecting ? h("p", { role: "status" }, "Checking branches…") : null,
      branchLookup?.state === "auth-required" ? h("div", { role: "status" },
        h("p", null, "Git authentication is required. Run this command in an external terminal on the Workbench host as the same OS user, then retry the connection."),
        h("code", null, branchLookup.command),
        h("p", null, branchLookup.transport === "https"
          ? "Use your configured Git credential manager and its browser sign-in or native credential prompt. Keep credentials out of the repository URL and the Release pane."
          : "Use your configured SSH key or agent. Enter the key passphrase only at the native SSH prompt.")) : null,
      branchLookup?.state === "unsupported" ? h("p", { role: "status" }, "Enter a supported HTTPS or ssh:// Git URL without credentials or query parameters.") : null,
      branchLookup?.state === "missing" ? h("p", { role: "status" }, "Git was not found on the Workbench host. Check the host PATH and retry.") : null,
      branchLookup?.state === "unavailable" ? h("p", { role: "status" }, "Git could not complete the check. Check host Git settings and retry.") : null,
      branchLookup?.state === "failed" ? h("p", { role: "status" }, "Git could not read branches. Check repository access, the URL, and the host network.") : null,
      branchLookup?.state === "connected" ? (branchLookup.branches.length ? h("label", null, "Branch", h("select", {
        value: draft.branch,
        onChange: (event: FormEvent<HTMLSelectElement>) => {
          const branch = event.currentTarget.value;
          setDraft(current => ({ ...current, branch }));
        },
      }, h("option", { value: "", disabled: true }, "Choose a branch"), ...branchLookup.branches.map(branch => h("option", { key: branch, value: branch }, branch))))
        : h("p", { role: "status" }, "This repository has no branches.")) : null,
      h("details", null, h("summary", null, "Advanced overrides"),
        field("Source subdirectory", draft.subdirectory, subdirectory => setDraft(current => ({ ...current, subdirectory }))),
        ...(["recordUsage", "module", "group"] as const).map((key, index) => field(["Record usage", "Module", "Group"][index]!, draft.scope[key],
          value => setDraft(current => ({ ...current, scope: { ...current.scope, [key]: value } })))))),
    h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
      h("button", { type: "submit", disabled: busy || !canSave }, "Save draft")),
    h(DiffPreview, { key: JSON.stringify([context.target, context.draft.revision, draft, url, remote]), context, draft, workspaceId: scope.workspaceId, branchReady, connecting }),
    h("p", { role: "status" }, message));
}

type Sidebar = { mounted: Snapshot<string | undefined>; openTab(kind: string): void };
type Definition = { id: string; kind: string; title: () => string; canOpen(): boolean; guide?: readonly { id: string; order: number; title(): string }[] };
type SidebarTabs = { register(definition: Definition): () => void };
type SlotFace = { inject(name: string, register: () => () => void): () => void; register(entry: { name: string; key: string }, body: () => ReturnType<typeof h>): () => void };
type ReleaseClientContext = Context & { inject(keys: string[], apply: (ctx: Context) => void): unknown };

/** Keep the aggregate usable on hosts without the right sidebar extension seats. */
export function mountReleaseDraftClient(ctx: Context): void {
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
        return h(DraftForm, { key: current.scope.identity, scope: current.scope, context: current.context, refresh });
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
