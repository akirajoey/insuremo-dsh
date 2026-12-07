/**
 * Chat-scoped Sync status recording.
 *
 * The installed Harness exposes exactly one Conversation view definition per
 * target (`uiConversation.views.register` rejects a second `chat` target), and
 * Chat owns that target, so a plugin cannot inject a new transcript node kind.
 * What the runtime does support is an owner-bound `plugin:` session record:
 * `Session.append('plugin:…', data)` is durable, scoped to one Session, and
 * needs no model turn. This module builds that record and validates that the
 * originating Session really belongs to the bound workspace.
 */
export type OriginSessionInput = Readonly<{
  sessionId: string | undefined;
  /** Session ids currently attached to the bound workspace. */
  workspaceSessionIds: readonly string[];
  /** Whether the runtime still holds that Session. */
  hasSession: (sessionId: string) => boolean;
}>;
export type OriginSessionResolution =
  | Readonly<{ ok: true; sessionId: string }>
  | Readonly<{ ok: false; reason: "no-origin-session" | "session-not-in-workspace" | "session-unavailable" }>;

export function resolveOriginSession(input: OriginSessionInput): OriginSessionResolution {
  const id = input.sessionId;
  if (typeof id !== "string" || id.length === 0 || id.length > 128) return { ok: false, reason: "no-origin-session" };
  if (!input.workspaceSessionIds.includes(id)) return { ok: false, reason: "session-not-in-workspace" };
  if (!input.hasSession(id)) return { ok: false, reason: "session-unavailable" };
  return { ok: true, sessionId: id };
}

export type SyncStatusRecord = Readonly<{
  runId: string; planId: string; workspaceId: string;
  phase: "started" | "finished" | "blocked";
  batches: number; processed: number; pushTotal: number;
  succeeded: number; failed: number; unknown: number; skipped: number;
  message?: string;
}>;

/** One immutable status fact; `started` and one terminal record per run. */
export function syncStatusRecord(input: SyncStatusRecord): SyncStatusRecord {
  return { ...input, ...(input.message === undefined ? {} : { message: input.message.slice(0, 500) }) };
}

/** A terminal record is written at most once per run id. */
export function shouldRecordTerminal(recorded: ReadonlySet<string>, runId: string): boolean {
  return !recorded.has(runId);
}
