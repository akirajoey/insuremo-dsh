/**
 * The one current-workspace identity the Workbench surfaces share.
 *
 * The Release pane resolves its workspace from the right sidebar's on-screen
 * Session (`sidebarRight.mounted`) and reads the Active Profile from
 * `workspace:<id>`. The Profile Picker used to guess that identity from its own
 * `retainedBy.mainView` feed only, so whenever that feed carried no main-view
 * marker — or named a different retained Session than the one on screen — the
 * Picker wrote `global` while Release kept reading `workspace:<id>`. Selection
 * and read then disagreed and the pane stayed at "Select a Profile".
 *
 * Both surfaces now resolve through this module: the right sidebar's on-screen
 * Session is the authority, and the main-view selection is only the fallback
 * for a host without that seat. Existing workspace isolation is untouched — a
 * workspace without a record still bootstraps its own key and never reads the
 * legacy `global` row.
 */

/** The Session feed the Picker receives through its slot props. */
export type ProfileSessionFeed = {
  readonly byId: Readonly<Record<string, {
    readonly id?: string;
    readonly retainedBy?: { readonly mainView?: number };
  }>>;
};

/** The Workspace feed both the Picker and the Release pane receive. */
export type ProfileWorkspaceFeed = {
  readonly items: ReadonlyArray<{
    readonly workspaceId: string;
    readonly path: string;
    readonly sessionIds: ReadonlyArray<string>;
  }>;
  readonly phase: string;
};

/** The selection-storage target a Picker interaction is addressed to. */
export interface ProfilePickerTarget {
  readonly kind: "global" | "workspace" | "unavailable";
  /** Sent to the server only after registry validation; never a cwd. */
  readonly workspaceId?: string;
  /** Registry path is a stale-response guard and is never sent to the server. */
  readonly canonicalPath?: string;
}

/** One resolved current workspace, with the Session identity it came from. */
export type CurrentWorkspace =
  | { readonly kind: "global" }
  | { readonly kind: "unavailable" }
  | {
    readonly kind: "workspace";
    readonly sessionId: string;
    readonly workspaceId: string;
    readonly canonicalPath: string;
  };

/** A followed Session snapshot: the right sidebar seat's on-screen Session. */
export type OnScreenSession = {
  getSnapshot(): string | undefined;
  subscribe(listener: () => void): () => void;
};

/**
 * Pick the Session whose workspace is current: the on-screen Session when the
 * right sidebar names one, otherwise the main-view selection.
 */
export function resolveCurrentSession(
  onScreen: string | undefined,
  sessions: ProfileSessionFeed | undefined,
): string | undefined {
  if (onScreen !== undefined) return onScreen;
  if (sessions === undefined) return undefined;
  for (const [key, row] of Object.entries(sessions.byId)) {
    if ((row.retainedBy?.mainView ?? 0) > 0) return row.id ?? key;
  }
  return undefined;
}

/**
 * Resolve the current workspace, or the reason there is not one yet. A Session
 * outside every workspace stays `global` — the deliberately ungrouped key.
 */
export function resolveCurrentWorkspace(
  onScreen: string | undefined,
  sessions: ProfileSessionFeed | undefined,
  workspaces: ProfileWorkspaceFeed,
): CurrentWorkspace {
  const sessionId = resolveCurrentSession(onScreen, sessions);
  if (sessionId === undefined) return { kind: "global" };
  if (workspaces.phase !== "ready") return { kind: "unavailable" };
  const item = workspaces.items.find(row => row.sessionIds.includes(sessionId));
  if (item === undefined) return { kind: "global" };
  return { kind: "workspace", sessionId, workspaceId: item.workspaceId, canonicalPath: item.path };
}

/**
 * Derive the Picker's auth target. `onScreen` is the right sidebar's on-screen
 * Session, optional so legacy hosts and direct callers keep the main-view rule.
 */
export function resolveProfileTarget(
  sessions: ProfileSessionFeed,
  workspaces: ProfileWorkspaceFeed,
  onScreen?: string | undefined,
): ProfilePickerTarget {
  const current = resolveCurrentWorkspace(onScreen, sessions, workspaces);
  if (current.kind !== "workspace") return { kind: current.kind };
  return { kind: "workspace", workspaceId: current.workspaceId, canonicalPath: current.canonicalPath };
}

/**
 * Mirror of the right sidebar's on-screen Session, delivered to the Picker
 * through its slot inject face. One per plugin fiber; `follow` swaps the seat
 * when the service appears and `dispose` restores the fallback.
 */
export class CurrentWorkspaceSource {
  #session: string | undefined;
  readonly #listeners = new Set<() => void>();
  #detach: (() => void) | undefined;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  };

  readonly getSnapshot = (): string | undefined => this.#session;

  /** Follow one seat snapshot; `undefined` clears it back to the fallback. */
  follow(source: OnScreenSession | undefined): void {
    this.#detach?.();
    this.#detach = undefined;
    if (source === undefined) {
      this.#publish(undefined);
      return;
    }
    this.#detach = source.subscribe(() => { this.#publish(source.getSnapshot()); });
    this.#publish(source.getSnapshot());
  }

  dispose(): void {
    this.#detach?.();
    this.#detach = undefined;
    this.#listeners.clear();
  }

  #publish(next: string | undefined): void {
    if (this.#session === next) return;
    this.#session = next;
    for (const listener of this.#listeners) listener();
  }
}
