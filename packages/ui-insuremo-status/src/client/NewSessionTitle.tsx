import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { SessionSummary } from "@deepseek-ai/dsh-api-session-controller/client";
import type { AgentPresetRoster } from "@deepseek-ai/dsh-agent-preset-registry/types";
import css from "./NewSessionTitle.module.css";

/** Minimal public shapes used by the New Session title controller. */
export type NewSessionTitleSummary = Pick<SessionSummary, "id" | "blank" | "projectionValues">;

export interface NewSessionTitleSessionBinding {
  readonly session: {
    rename(title: string): Promise<
      | { readonly ok: true; readonly value: { readonly title: string } }
      | { readonly ok: false; readonly error?: { readonly message?: string } }
    >;
  };
}

export interface NewSessionTitleSessions {
  readonly list: {
    getSnapshot(): { readonly byId: Readonly<Record<string, NewSessionTitleSummary>> };
    subscribe(listener: () => void): () => void;
  };
  binding(id: string): NewSessionTitleSessionBinding | undefined;
}

export type NewSessionTitleRoster =
  | { readonly ok: true; readonly value: AgentPresetRoster }
  | { readonly ok: false; readonly error: { readonly message: string } };

interface Notice {
  readonly message: string;
  readonly seq: number;
}

/**
 * Per-apply staging controller. The hero component only stages a title while
 * the Session is blank; the controller applies it once the public Session list
 * reports blank=false (host accepted the first turn). It never renames on
 * component unmount, per keystroke, or after a failed prompt.
 */
export class NewSessionTitleController {
  #pending = new Map<string, string>();
  #applied = new Set<string>();
  #names = new Map<string, string>();
  #version = 0;
  #listeners = new Set<() => void>();
  #notice: Notice | null = null;
  #noticeSeq = 0;
  #noticeListeners = new Set<() => void>();
  #noticeTimer: ReturnType<typeof setTimeout> | undefined;
  #disposed = false;
  #unsubscribe: (() => void) | undefined;

  constructor(
    private readonly sessions: NewSessionTitleSessions,
    private readonly readRoster?: () => Promise<NewSessionTitleRoster | undefined>,
  ) {
    this.#unsubscribe = sessions.list.subscribe(() => { this.#apply(); });
    void this.#loadRoster();
  }

  /** Roster revision; the component subscribes so late names re-render. */
  readonly getVersion = (): number => this.#version;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  };

  /** Current failure notice, or null. */
  readonly getNotice = (): Notice | null => this.#notice;
  readonly subscribeNotice = (listener: () => void): (() => void) => {
    this.#noticeListeners.add(listener);
    return () => { this.#noticeListeners.delete(listener); };
  };

  /** Public roster display name, falling back to the public preset id. */
  presetName(id: string): string {
    return this.#names.get(id) ?? id;
  }

  /** Stage a title for this Session; an empty title clears the stage. */
  stage(sessionId: string, title: string): void {
    if (this.#disposed) return;
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      this.#pending.delete(sessionId);
      return;
    }
    if (this.#applied.has(sessionId)) return;
    this.#pending.set(sessionId, trimmed);
    this.#apply();
  }

  /** Explicit pre-send cancellation; no rename has happened at this point. */
  clear(sessionId: string): void {
    this.#pending.delete(sessionId);
  }

  /** Remove one displayed notice after its timer or an explicit dismissal. */
  dismissNotice(seq: number): void {
    if (this.#notice?.seq !== seq) return;
    this.#notice = null;
    if (this.#noticeTimer !== undefined) clearTimeout(this.#noticeTimer);
    this.#noticeTimer = undefined;
    this.#notifyNotice();
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    if (this.#noticeTimer !== undefined) clearTimeout(this.#noticeTimer);
    this.#noticeTimer = undefined;
    this.#pending.clear();
    this.#listeners.clear();
    this.#noticeListeners.clear();
  }

  async #loadRoster(): Promise<void> {
    if (this.readRoster === undefined) return;
    try {
      const roster = await this.readRoster();
      if (this.#disposed || roster === undefined || !roster.ok) return;
      for (const preset of roster.value.presets) this.#names.set(preset.id, preset.name ?? preset.id);
      this.#version += 1;
      for (const listener of [...this.#listeners]) listener();
    } catch {
      // Roster is optional; presetName() keeps the public id fallback.
    }
  }

  #apply(): void {
    if (this.#disposed) return;
    const byId = this.sessions.list.getSnapshot().byId;
    for (const sessionId of [...this.#applied]) {
      if (byId[sessionId] === undefined) this.#applied.delete(sessionId);
    }
    for (const [sessionId, title] of [...this.#pending]) {
      const summary = byId[sessionId];
      if (summary === undefined) {
        this.#pending.delete(sessionId);
        this.#applied.delete(sessionId);
        continue;
      }
      // blank=false is the public first-turn projection. A failed prompt leaves
      // it true, so the stage survives and is not consumed.
      if (summary === undefined || summary.blank !== false) continue;
      if (this.#applied.has(sessionId)) {
        this.#pending.delete(sessionId);
        continue;
      }
      const binding = this.sessions.binding(sessionId);
      if (binding === undefined) continue;
      this.#pending.delete(sessionId);
      this.#applied.add(sessionId);
      void binding.session.rename(title).then(result => {
        if (!result.ok) this.#showNotice(result.error?.message ?? "rename failed");
      }).catch((error: unknown) => {
        this.#showNotice(error instanceof Error ? error.message : String(error));
      });
    }
  }

  #showNotice(message: string): void {
    if (this.#disposed) return;
    this.#notice = { message, seq: ++this.#noticeSeq };
    if (this.#noticeTimer !== undefined) clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => {
      if (this.#notice !== null) this.dismissNotice(this.#notice.seq);
    }, 6000);
    this.#notifyNotice();
  }

  #notifyNotice(): void {
    for (const listener of [...this.#noticeListeners]) listener();
  }
}

interface NewSessionTitleProps {
  readonly sessionId: string;
  readonly useSessions: <T>(selector: (state: { readonly byId: Readonly<Record<string, NewSessionTitleSummary>> }) => T) => T;
  readonly controller: NewSessionTitleController;
  readonly t?: (key: string) => string;
}

/** Checkbox + title input in the official New Session options row. */
export function NewSessionTitle({ sessionId, useSessions, controller, t }: NewSessionTitleProps): ReactNode {
  useSyncExternalStore(controller.subscribe, controller.getVersion, controller.getVersion);
  const presetId = useSessions(state => state.byId[sessionId]?.projectionValues?.agentPreset);
  const presetName = typeof presetId === "string" && presetId.length > 0 ? controller.presetName(presetId) : undefined;
  const [checked, setChecked] = useState(false);
  const [draft, setDraft] = useState("");
  const effective = draft.trim().length > 0 ? draft.trim() : presetName;

  // Preset changes update an untouched/blank input; a typed title is preserved.
  useEffect(() => {
    if (!checked) {
      controller.clear(sessionId);
      return;
    }
    controller.stage(sessionId, effective ?? "");
  }, [checked, effective, sessionId, controller]);

  const toggle = (next: boolean): void => {
    setChecked(next);
    if (!next) controller.clear(sessionId);
    else controller.stage(sessionId, effective ?? "");
  };

  const change = (value: string): void => {
    setDraft(value);
    const next = value.trim().length > 0 ? value.trim() : presetName;
    if (checked) controller.stage(sessionId, next ?? "");
  };

  const label = t?.("newSession.titleCheckbox") ?? "Name this session";
  const placeholder = t?.("newSession.titlePlaceholder") ?? "Title (blank uses preset name)";
  return (
    <span className={css.root} data-icomposer-new-session-title="">
      <label className={css.check}>
        <input type="checkbox" checked={checked} onChange={event => { toggle(event.target.checked); }} aria-label={label} />
        <span>{label}</span>
      </label>
      {checked ? (
        <input
          className={css.input}
          type="text"
          value={draft}
          placeholder={presetName ?? placeholder}
          aria-label={label}
          onChange={event => { change(event.target.value); }}
        />
      ) : null}
    </span>
  );
}

interface NewSessionTitleNoticeProps {
  readonly controller: NewSessionTitleController;
  readonly t?: (key: string) => string;
}

/** Non-blocking failure notice; the original send is never intercepted. */
export function NewSessionTitleNotice({ controller, t }: NewSessionTitleNoticeProps): ReactNode {
  const notice = useSyncExternalStore(controller.subscribeNotice, controller.getNotice, controller.getNotice);
  if (notice === null) return null;
  return (
    <div className={css.notice} role="alert" data-icomposer-new-session-title-notice="">
      {t?.("newSession.titleRenameFailed") ?? "Session title could not be applied"}
      {notice.message.length > 0 ? `: ${notice.message}` : ""}
    </div>
  );
}
