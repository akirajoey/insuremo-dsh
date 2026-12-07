window.__ModuleLoader__.load({
	id: "@icomposer/workbench",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let react_jsx_runtime = require("react/jsx-runtime");
		let react_dom_client = require("react-dom/client");
		//#region ../ui-insuremo-settings/src/client/ChevronIcon.tsx
		/**
		* Down-chevron disclosure icon mirroring the platform's
		* `IconChevronDownOutline14` (14px outline chevron). Inlined so the card
		* bundle keeps zero non-platform dependencies; the CSS rotation animates
		* the open state exactly like the official PluginCard.
		*/
		function ChevronIcon(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				className: props.className,
				width: "14",
				height: "14",
				viewBox: "0 0 14 14",
				fill: "none",
				"aria-hidden": "true",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					d: "M3.5 5.25 7 8.75l3.5-3.5",
					stroke: "currentColor",
					strokeWidth: "1.4",
					strokeLinecap: "round",
					strokeLinejoin: "round"
				})
			});
		}
		//#endregion
		//#region ../ui-insuremo-settings/src/client/overview.ts
		const OVERVIEW_URL$1 = "/api/icomposer-workbench/insuremo/overview";
		const SKILL_CATALOG_URL = `${OVERVIEW_URL$1}/skill-catalog`;
		const MAX_CATALOG_ENTRIES = 133;
		/**
		* TASK-106: keep this in lock-step with the host parser's
		* SKILL_CATALOG_DESCRIPTION_MAX (4096). The earlier 500 bound predated
		* TASK-104's real 1.1.2 capture (max 1622) and rejected every wrapped
		* description; LF is the parser's paragraph separator and stays allowed.
		*/
		const MAX_CATALOG_DESCRIPTION = 4096;
		/** Rebuild a fresh view from only the allowlisted fields; `null` on garbage. */
		function parseOverview(value) {
			const root = obj(value);
			if (root === null) return null;
			const imo = obj(root.imo);
			const auth = obj(root.auth);
			const skills = obj(root.skills);
			const operations = obj(root.operations);
			const diagnostics = obj(root.diagnostics);
			if (imo === null || auth === null || skills === null || operations === null || diagnostics === null) return null;
			const iciRaw = obj(root.ici);
			const ici = iciRaw === null ? void 0 : {
				status: str(iciRaw.status, "warning"),
				embeddingUrl: str(iciRaw.embeddingUrl, ""),
				graphWorkspaces: num(iciRaw.graphWorkspaces),
				explainWorkspaces: num(iciRaw.explainWorkspaces)
			};
			return {
				schemaVersion: str(root.schemaVersion, "0"),
				generatedAt: str(root.generatedAt, ""),
				imo: {
					status: str(imo.status, "error"),
					...optStr("code", imo.code),
					available: bool(imo.available),
					...optStr("current", imo.current),
					...optStr("target", imo.target),
					updateAvailable: bool(imo.updateAvailable),
					...bool(imo.busy) ? { busy: true } : {}
				},
				auth: {
					status: str(auth.status, "error"),
					...optStr("code", auth.code),
					profiles: arr(auth.profiles).slice(0, 100).map((profile) => {
						const p = obj(profile);
						return {
							name: str(p?.name, ""),
							...optStr("env", p?.env),
							...optStr("tenantCode", p?.tenantCode),
							isDefault: bool(p?.isDefault),
							...bool(p?.isActive) ? { isActive: true } : {},
							...optBool("valid", p?.valid)
						};
					}),
					count: num(auth.count),
					...optStr("defaultProfile", auth.defaultProfile),
					...auth.activeProfileName === null ? { activeProfileName: null } : optStr("activeProfileName", auth.activeProfileName),
					...typeof auth.activeProfileRevision === "number" && Number.isFinite(auth.activeProfileRevision) ? { activeProfileRevision: Math.trunc(auth.activeProfileRevision) } : {},
					...optStr("activeProfileStatus", auth.activeProfileStatus)
				},
				skills: {
					status: str(skills.status, "error"),
					...optStr("code", skills.code),
					installed: num(skills.installed),
					valid: num(skills.valid),
					enabled: num(skills.enabled),
					disabled: num(skills.disabled),
					names: arr(skills.names).filter((name) => typeof name === "string").slice(0, 512),
					...arr(skills.entries).length > 0 ? { entries: arr(skills.entries).slice(0, 100).map((item) => {
						const e = obj(item);
						const diagnostic = parseSkillDiagnostic(e?.diagnostic);
						return {
							name: boundedSkillName(e?.name),
							description: boundedText(e?.description, 200),
							enabled: bool(e?.enabled),
							...diagnostic === void 0 ? {} : { diagnostic }
						};
					}).filter((e) => e.name.length > 0) } : {},
					formatInvalidCount: boundedCount(skills.formatInvalidCount),
					pathIssueCount: boundedCount(skills.pathIssueCount),
					diagnosticCount: boundedCount(skills.diagnosticCount),
					diagnostics: arr(skills.diagnostics).slice(0, 100).map(parseSkillDiagnostic).filter((item) => item !== void 0),
					diagnosticsTruncated: bool(skills.diagnosticsTruncated),
					...typeof skills.activationRevision === "number" && Number.isFinite(skills.activationRevision) ? { activationRevision: Math.trunc(skills.activationRevision) } : {}
				},
				operations: {
					status: str(operations.status, "error"),
					...optStr("code", operations.code),
					pending: num(operations.pending),
					approved: num(operations.approved),
					rejected: num(operations.rejected),
					recorded: num(operations.recorded),
					recent: arr(operations.recent).slice(0, 20).map((entry) => {
						const e = obj(entry);
						return {
							id: str(e?.id, ""),
							kind: str(e?.kind, ""),
							decision: str(e?.decision, ""),
							recorded: bool(e?.recorded),
							...optStr("createdAt", e?.createdAt)
						};
					})
				},
				diagnostics: {
					status: str(diagnostics.status, "error"),
					diagnostics: arr(diagnostics.diagnostics).slice(0, 50).map((item) => {
						const d = obj(item);
						return {
							id: str(d?.id, ""),
							severity: str(d?.severity, "info"),
							messageKey: str(d?.messageKey, "")
						};
					})
				},
				...ici === void 0 ? {} : { ici }
			};
		}
		/** Parse the explicit catalog-refresh response; unknown rows fail closed. */
		function parseSkillCatalog(value) {
			const root = obj(value);
			if (root === null) return null;
			const candidate = obj(root.result) ?? root;
			if (candidate.status !== "ready" && candidate.status !== "empty" || candidate.schemaVersion !== "1" || candidate.source !== "insuremo-skills") return null;
			const status = candidate.status === "empty" ? "empty" : "ready";
			const fetchedAt = candidate.fetchedAt;
			const expiresAt = candidate.expiresAt;
			if (typeof fetchedAt !== "string" || fetchedAt.length > 64 || typeof expiresAt !== "string" || expiresAt.length > 64) return null;
			const expiresAtMs = Date.parse(expiresAt);
			if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) return null;
			const rawEntries = arr(candidate.entries);
			if (rawEntries.length === 0 || rawEntries.length > MAX_CATALOG_ENTRIES) return null;
			const entries = [];
			const seen = /* @__PURE__ */ new Set();
			for (const raw of rawEntries) {
				const item = obj(raw);
				if (item === null || item.type !== "skill" && item.type !== "scenario") return null;
				const name = catalogName(item.name, item.type === "scenario");
				const description = catalogDescription(item.description);
				if (name === void 0 || description === void 0) return null;
				const key = `${item.type}:${name}`;
				if (seen.has(key)) return null;
				seen.add(key);
				const group = item.group === void 0 ? void 0 : boundedGroup(item.group);
				if (item.group !== void 0 && group === void 0) return null;
				entries.push({
					type: item.type,
					name,
					description,
					...group === void 0 ? {} : { group }
				});
			}
			const skillCount = entries.filter((entry) => entry.type === "skill").length;
			if (status === "empty" !== (skillCount === 0)) return null;
			return {
				schemaVersion: "1",
				status,
				source: "insuremo-skills",
				fetchedAt,
				expiresAt,
				entries
			};
		}
		function catalogDescription(value) {
			return typeof value === "string" && value.length > 0 && value.length <= MAX_CATALOG_DESCRIPTION && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value) ? value : void 0;
		}
		function catalogName(value, scenario) {
			if (typeof value !== "string" || value.length === 0 || value.length > 128) return void 0;
			if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)) return void 0;
			if (scenario && ![
				"icomposer-full-stack",
				"icomposer-coding-lite",
				"icomposer-api-design",
				"uic-developer",
				"ask-insuremo"
			].includes(value)) return void 0;
			return value;
		}
		function boundedGroup(value) {
			if (typeof value !== "string" || value.length === 0 || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9 ._&'()\\-]*$/u.test(value)) return void 0;
			return value;
		}
		function parseSkillDiagnostic(value) {
			const diagnostic = obj(value);
			const code = safeDiagnosticToken(diagnostic?.code);
			const skill = boundedSkillName(diagnostic?.skill);
			const source = safeSource(diagnostic?.source);
			const reason = safeDiagnosticToken(diagnostic?.reason);
			const contextImpact = diagnostic?.contextImpact;
			if (code === void 0 || skill.length === 0 || source === void 0 || reason === void 0 || contextImpact !== "source-unavailable" && contextImpact !== "source-may-be-unavailable" && contextImpact !== "disabled") return void 0;
			const line = safeLine(diagnostic?.line);
			return {
				code,
				skill,
				source,
				reason,
				...line === void 0 ? {} : { line },
				contextImpact
			};
		}
		function boundedSkillName(value) {
			if (typeof value !== "string") return "";
			const text = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
			return text.length > 0 && text.length <= 128 && !text.includes("/") && !text.includes("\\") ? text : "";
		}
		function boundedText(value, max) {
			if (typeof value !== "string") return "";
			const text = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
			return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
		}
		function safeSource(value) {
			const text = boundedText(value, 32);
			return text.length > 0 && !text.includes("/") && !text.includes("\\") && !text.startsWith("~") ? text : void 0;
		}
		function safeDiagnosticToken(value) {
			if (typeof value !== "string" || value.length === 0 || value.length > 96 || !/^[a-z0-9][a-z0-9-]*$/.test(value)) return void 0;
			return value;
		}
		function safeLine(value) {
			return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1e5 ? value : void 0;
		}
		function boundedCount(value) {
			return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(Math.trunc(value), 1e6) : 0;
		}
		function obj(value) {
			return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
		}
		function arr(value) {
			return Array.isArray(value) ? value : [];
		}
		function str(value, fallback) {
			return typeof value === "string" ? value : fallback;
		}
		function bool(value) {
			return typeof value === "boolean" && value;
		}
		function num(value) {
			return typeof value === "number" && Number.isFinite(value) ? value : 0;
		}
		function optStr(key, value) {
			return typeof value === "string" ? { [key]: value } : {};
		}
		function optBool(key, value) {
			return typeof value === "boolean" ? { [key]: value } : {};
		}
		//#endregion
		//#region ../ui-insuremo-settings/src/client/actions.ts
		const ACTIONS_PREFIX$1 = "/api/icomposer-workbench/insuremo/overview/actions";
		async function postAction$1(action, body, signal) {
			try {
				const response = await fetch(`${ACTIONS_PREFIX$1}/${action}`, {
					method: "POST",
					credentials: "same-origin",
					headers: {
						"Content-Type": "application/json",
						"X-Workbench-Action": "1",
						Accept: "application/json"
					},
					body: JSON.stringify(body ?? {}),
					signal
				});
				if (!response.ok) {
					const payload = await response.json().catch(() => null);
					if (payload !== null && payload.error !== void 0 && typeof payload.error.code === "string") return {
						ok: false,
						error: payload.error
					};
					return {
						ok: false,
						error: {
							code: "http-error",
							message: `HTTP ${response.status}`
						}
					};
				}
				const payload = await response.json();
				if (payload === null || typeof payload !== "object") return {
					ok: false,
					error: {
						code: "parse-error",
						message: "unexpected response shape"
					}
				};
				if (payload.ok === true && payload.result !== void 0) return {
					ok: true,
					result: payload.result
				};
				if (payload.ok === false && payload.error !== void 0) return {
					ok: false,
					error: payload.error
				};
				return {
					ok: false,
					error: {
						code: "parse-error",
						message: "unexpected response shape"
					}
				};
			} catch {
				return {
					ok: false,
					error: {
						code: "network",
						message: "network-unavailable"
					}
				};
			}
		}
		//#endregion
		//#region ../ui-insuremo-settings/src/client/diagnosis.ts
		/** Assemble the localized diagnosis text the user reviews and sends. */
		function buildDiagnosisText(diagnosis, t) {
			const scene = operationLabel(diagnosis.operation, t);
			const environment = [
				`node: ${diagnosis.nodeVersion}`,
				`os: ${diagnosis.platform} ${diagnosis.arch}`,
				...diagnosis.packageManager === void 0 ? [] : [`packageManager: ${diagnosis.packageManager}`],
				...diagnosis.registry === void 0 ? [] : [`registry: ${diagnosis.registry}`]
			].join("\n");
			return [
				diagnosis.kind === "imo-cli" ? t("diagTitleImo") : t("diagTitleSkill"),
				`${t("diagSceneLabel")}${scene}${t("diagParenOpen")}${diagnosis.operation}${t("diagParenClose")}`,
				`${t("diagOccurredAtLabel")}${diagnosis.occurredAt}`,
				"",
				t("diagCommandsLabel"),
				commandLines(diagnosis.commands, t),
				"",
				`exitCode: ${diagnosis.exitCode ?? t("diagNotRun")}`,
				...diagnosis.error === void 0 ? [] : [`${t("diagErrorLabel")}${diagnosis.error.code}: ${diagnosis.error.message}`],
				"",
				"stdout：",
				"```",
				diagnosis.stdout === "" ? t("diagEmpty") : diagnosis.stdout,
				"```",
				...diagnosis.stdoutTruncated ? [t("diagStdoutTruncated")] : [],
				"",
				"stderr：",
				"```",
				diagnosis.stderr === "" ? t("diagEmpty") : diagnosis.stderr,
				"```",
				...diagnosis.stderrTruncated ? [t("diagStderrTruncated")] : [],
				"",
				t("diagEnvironmentLabel"),
				environment,
				"",
				t("diagClosing")
			].join("\n");
		}
		/** Human label for an operation; scenario/source installs carry a suffix. */
		function operationLabel(operation, t) {
			if (operation === "imo-install") return t("diagOpImoInstall");
			if (operation === "imo-upgrade") return t("diagOpImoUpgrade");
			if (operation === "skill-update") return t("diagOpSkillUpdate");
			if (operation === "skill-install") return t("diagOpSkillInstall");
			if (operation.startsWith("skill-install:")) return t("diagOpSkillInstallSource");
			return operation;
		}
		/** One rendered command line with its step number. */
		function commandLines(commands, t) {
			if (commands.length === 0) return t("diagNoCommands");
			return commands.map((command, index) => `${index + 1}. ${command}`).join("\n");
		}
		const pendingPrefills = /* @__PURE__ */ new Map();
		const settledPrefills = /* @__PURE__ */ new Map();
		const prefillListeners = /* @__PURE__ */ new Set();
		function notifyPrefillListeners() {
			for (const listener of [...prefillListeners]) listener();
		}
		/** Subscribe to queue/settle changes; returns the disposer. */
		function subscribeDiagnosisPrefill(listener) {
			prefillListeners.add(listener);
			return () => {
				prefillListeners.delete(listener);
			};
		}
		/** Queue the first-send diagnosis text for one session (overwrites a prior queue for the same id) and wake subscribers. */
		function queueDiagnosisPrefill(sessionId, text) {
			pendingPrefills.set(sessionId, text);
			notifyPrefillListeners();
		}
		/**
		* Consume one session's queued diagnosis text. The text returns only when
		* the composer draft is empty; a non-empty draft (user typed first) consumes
		* and drops the queue entry so the user's own text is never overwritten, and
		* settles the outcome as "dropped" immediately.
		*/
		function takeDiagnosisPrefill(sessionId, draftIsEmpty) {
			const text = pendingPrefills.get(sessionId);
			if (text === void 0) return void 0;
			pendingPrefills.delete(sessionId);
			if (!draftIsEmpty) settledPrefills.set(sessionId, "dropped");
			notifyPrefillListeners();
			return draftIsEmpty ? text : void 0;
		}
		/** The entry records a successful `setDraft` write so the card can report the real outcome. */
		function settleDiagnosisPrefill(sessionId, outcome) {
			settledPrefills.set(sessionId, outcome);
			notifyPrefillListeners();
		}
		/**
		* Wait for one session's prefill outcome (or timeout). Never throws: a
		* timeout means the outcome is unknown — the caller falls back to the copy
		* hint instead of claiming a prefill that may not have landed.
		*/
		function waitForDiagnosisPrefill(sessionId, timeoutMs) {
			const settled = settledPrefills.get(sessionId);
			if (settled !== void 0) return Promise.resolve(settled);
			return new Promise((resolve) => {
				let done = false;
				let dispose;
				const finish = (outcome) => {
					if (done) return;
					done = true;
					clearTimeout(timer);
					dispose?.();
					resolve(outcome);
				};
				const timer = setTimeout(() => finish("timeout"), timeoutMs);
				dispose = subscribeDiagnosisPrefill(() => {
					const outcome = settledPrefills.get(sessionId);
					if (outcome !== void 0) finish(outcome);
				});
			});
		}
		/** In-flight workspace creation keyed by cwd, so concurrent clicks coalesce into one create. */
		const ensuringWorkspaces = /* @__PURE__ */ new Map();
		function findDiagnosisWorkspace(workspaces, cwd) {
			return workspaces.list.getSnapshot().items.find((item) => item.path === cwd)?.workspaceId;
		}
		/**
		* Resolve the dedicated install-diagnostics Workspace: reuse the workspace
		* already registered for `cwd` (restart reuse), else register it once.
		* Concurrent callers share one in-flight attempt; the Host's own create is
		* idempotent by path, so even a list-lag race cannot produce a duplicate.
		* The friendly title is applied once, best-effort, right after creation —
		* a reuse never renames, so a user's own title edit survives.
		*/
		async function ensureDiagnosisWorkspace(workspaces, cwd, title) {
			const existing = findDiagnosisWorkspace(workspaces, cwd);
			if (existing !== void 0) return existing;
			const inflight = ensuringWorkspaces.get(cwd);
			if (inflight !== void 0) return inflight;
			const attempt = (async () => {
				const created = await workspaces.create({ path: cwd });
				try {
					await workspaces.rename?.(created.workspaceId, title);
				} catch {}
				return created.workspaceId;
			})().finally(() => {
				ensuringWorkspaces.delete(cwd);
			});
			ensuringWorkspaces.set(cwd, attempt);
			return attempt;
		}
		/** Best-effort clipboard write; `false` means the user must rely on the visible copy button. */
		async function copyToClipboard(text) {
			try {
				await navigator.clipboard.writeText(text);
				return true;
			} catch {
				return false;
			}
		}
		/**
		* Open the dedicated diagnosis Workspace's session and queue the prefill.
		* Every step rides an unmodified official 0.2.1 seam; any failure falls back
		* to the clipboard WITHOUT creating or opening any session, so the user can
		* never be left in an inert Workspace-less composer. The target session id
		* is the value `connectWorkspace` RESOLVES (reuse or fresh — never guessed
		* from the current view). Never sends anything: the user reviews the
		* prefilled text, picks a model, and presses Enter.
		*/
		async function handOffDiagnosis(text, diagnosisCwd, faces, workspaceTitle) {
			const workspaces = faces?.workspaces;
			const navigation = faces?.uiWorkspace;
			if (workspaces === void 0 || navigation === void 0) return {
				kind: "clipboard-only",
				copied: await copyToClipboard(text),
				reason: "faces-unavailable"
			};
			let workspaceId;
			try {
				workspaceId = await ensureDiagnosisWorkspace(workspaces, diagnosisCwd, workspaceTitle);
			} catch {
				return {
					kind: "clipboard-only",
					copied: await copyToClipboard(text),
					reason: "workspace-failed"
				};
			}
			let sessionId;
			try {
				sessionId = await navigation.connectWorkspace(workspaceId);
			} catch {
				return {
					kind: "clipboard-only",
					copied: await copyToClipboard(text),
					reason: "connect-failed"
				};
			}
			queueDiagnosisPrefill(sessionId, text);
			navigation.openSession(sessionId);
			return {
				kind: "opened",
				sessionId
			};
		}
		//#endregion
		//#region \0dsh-css:asset
		const css$11 = ".hLDpQa_card{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);border-radius:12px;flex-direction:column;font-size:13px;transition:border-color .16s,background .16s;display:flex}.hLDpQa_card:hover{border-color:var(--dsw-alias-label-dimmed)}.hLDpQa_cardOpen{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}.hLDpQa_header{appearance:none;width:100%;font:inherit;color:inherit;text-align:left;cursor:pointer;background:0 0;border:0;border-radius:12px;align-items:center;gap:12px;padding:14px 16px;display:flex}.hLDpQa_header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}.hLDpQa_headText{flex-direction:column;flex:1;gap:4px;min-width:0;display:flex}.hLDpQa_name{color:var(--dsw-alias-label-primary);font-size:15px;font-weight:600;line-height:1.4}.hLDpQa_description{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1.5}.hLDpQa_chevron{color:var(--dsw-alias-label-tertiary);flex:none;transition:transform .16s}.hLDpQa_chevronOpen{transform:rotate(180deg)}.hLDpQa_pending{white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);border-radius:999px;flex:none;padding:1px 8px;font-size:11px;font-weight:500;line-height:17px}.hLDpQa_body{border-top:1px solid var(--dsw-alias-border-l2);flex-direction:column;gap:14px;margin:0 16px;padding:14px 0 8px;display:flex}.hLDpQa_footer{justify-content:flex-end;align-items:center;gap:8px;padding:4px 0;display:flex}.hLDpQa_refresh,.hLDpQa_action{appearance:none;border:1px solid var(--dsw-alias-border-l2);font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border-radius:8px;padding:5px 14px;font-size:13px;line-height:1.5}.hLDpQa_refresh:hover,.hLDpQa_action:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}.hLDpQa_refresh:focus-visible,.hLDpQa_action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}.hLDpQa_action:disabled{cursor:not-allowed;opacity:.55}.hLDpQa_controls{flex-wrap:wrap;align-items:center;gap:8px;margin:0;display:flex}.hLDpQa_catalog{flex-direction:column;gap:6px;display:flex}.hLDpQa_catalogTools{flex-wrap:wrap;align-items:center;gap:8px;display:flex}.hLDpQa_catalogSearch{align-items:center;gap:4px;min-width:min(100%,340px);display:inline-flex}.hLDpQa_catalogInput{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);min-width:150px;height:32px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;flex:220px;padding:0 10px;font-size:13px}.hLDpQa_catalogInput:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:none}.hLDpQa_catalogList{flex-direction:column;gap:4px;max-height:300px;margin:0;padding:0;display:flex;overflow-y:auto}.hLDpQa_catalogOption{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);width:100%;min-width:0;font:inherit;color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer;border-radius:8px;align-items:center;gap:8px;padding:6px 10px;display:flex}.hLDpQa_catalogOption:hover,.hLDpQa_catalogOptionSelected{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}.hLDpQa_catalogOption:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}.hLDpQa_catalogOption:disabled{cursor:not-allowed;opacity:.55}.hLDpQa_catalogOptionTop{flex-wrap:wrap;flex:auto;align-items:baseline;gap:2px 8px;min-width:0;display:flex}.hLDpQa_catalogOptionTop code{overflow-wrap:anywhere;min-width:0}.hLDpQa_select{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);min-width:220px;height:32px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:0 10px;font-size:13px}.hLDpQa_select:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:none}.hLDpQa_select:disabled{cursor:not-allowed;opacity:.55}.hLDpQa_region{flex-direction:column;gap:6px;display:flex}.hLDpQa_region h4{color:var(--dsw-alias-label-secondary);margin:0;font-size:13px;font-weight:600}.hLDpQa_list{flex-direction:column;gap:4px;margin:0;padding:0;list-style:none;display:flex}.hLDpQa_list li{flex-wrap:wrap;align-items:center;gap:8px;display:flex}.hLDpQa_toggle{appearance:none;color:inherit;cursor:pointer;background:0 0;border:0;border-radius:999px;flex:none;align-items:center;padding:2px 0;display:inline-flex}.hLDpQa_toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}.hLDpQa_toggle:disabled{cursor:not-allowed;opacity:.55}.hLDpQa_controlTrack{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);width:30px;height:18px;transition:background .12s var(--ds-ease-in-out), border-color .12s var(--ds-ease-in-out);border-radius:999px;align-items:center;display:inline-flex}.hLDpQa_toggle[aria-checked=true] .hLDpQa_controlTrack{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-state-business-primary)}.hLDpQa_controlThumb{background:var(--dsw-alias-bg-layer-1);width:14px;height:14px;transition:transform .12s var(--ds-ease-in-out);border-radius:50%;margin-left:1px;transform:translate(0)}.hLDpQa_toggle[aria-checked=true] .hLDpQa_controlThumb{transform:translate(12px)}.hLDpQa_meta{color:var(--dsw-alias-label-tertiary);font-size:12px}.hLDpQa_hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px}.hLDpQa_error{color:var(--dsw-alias-state-error-primary);font-size:12px}.hLDpQa_diagnostic{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere;flex:100%;font-size:12px;line-height:1.45}.hLDpQa_small{color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;padding:0 2px;font-size:13px}.hLDpQa_small:hover{color:var(--dsw-alias-state-error-primary)}";
		const tagId$11 = "@icomposer/workbench/InsuremoCard.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$11) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$11;
			tag.textContent = css$11;
			document.head.appendChild(tag);
		}
		var InsuremoCard_module_css_default = {
			"action": "hLDpQa_action",
			"body": "hLDpQa_body",
			"card": "hLDpQa_card",
			"cardOpen": "hLDpQa_cardOpen",
			"catalog": "hLDpQa_catalog",
			"catalogInput": "hLDpQa_catalogInput",
			"catalogList": "hLDpQa_catalogList",
			"catalogOption": "hLDpQa_catalogOption",
			"catalogOptionSelected": "hLDpQa_catalogOptionSelected",
			"catalogOptionTop": "hLDpQa_catalogOptionTop",
			"catalogSearch": "hLDpQa_catalogSearch",
			"catalogTools": "hLDpQa_catalogTools",
			"chevron": "hLDpQa_chevron",
			"chevronOpen": "hLDpQa_chevronOpen",
			"controlThumb": "hLDpQa_controlThumb",
			"controlTrack": "hLDpQa_controlTrack",
			"controls": "hLDpQa_controls",
			"description": "hLDpQa_description",
			"diagnostic": "hLDpQa_diagnostic",
			"error": "hLDpQa_error",
			"footer": "hLDpQa_footer",
			"headText": "hLDpQa_headText",
			"header": "hLDpQa_header",
			"hint": "hLDpQa_hint",
			"list": "hLDpQa_list",
			"meta": "hLDpQa_meta",
			"name": "hLDpQa_name",
			"pending": "hLDpQa_pending",
			"refresh": "hLDpQa_refresh",
			"region": "hLDpQa_region",
			"select": "hLDpQa_select",
			"small": "hLDpQa_small",
			"toggle": "hLDpQa_toggle"
		};
		//#endregion
		//#region ../ui-insuremo-settings/src/client/InsuremoCard.tsx
		/**
		* The InsureMO card inside the Plugins settings tab (TASK-041): collapsed by
		* default to a one-line summary (CLI version · default profile · skills
		* count); expanding reveals the IMO CLI / Skills / Code Intelligence regions.
		* The Auth region was removed — the sidebar ProfilePicker owns profile
		* switching. Data loads through the fast channel (`?fast=1`); the Refresh
		* button builds the full CLI-backed view.
		*/
		var InsuremoCard = class extends react.Component {
			state = {
				status: "loading",
				expanded: false
			};
			#controller;
			#autoUpgraded = false;
			componentDidMount() {
				this.load("fast");
			}
			componentWillUnmount() {
				this.#controller?.abort();
			}
			/** Silent refresh for post-action reloads: keeps regions mounted so child state is preserved. */
			async silentReload() {
				try {
					const response = await fetch(`${OVERVIEW_URL$1}?fast=0`, { headers: { Accept: "application/json" } });
					if (!response.ok) return;
					const view = parseOverview(await response.json());
					if (view !== null) this.setState((prev) => ({
						...prev,
						status: "ready",
						view
					}));
				} catch {}
			}
			async load(channel) {
				this.#controller?.abort();
				const controller = new AbortController();
				this.#controller = controller;
				if (channel === "full") this.setState({ status: "loading" });
				try {
					const response = await fetch(`${OVERVIEW_URL$1}?fast=${channel === "fast" ? "1" : "0"}`, {
						signal: controller.signal,
						headers: { Accept: "application/json" }
					});
					if (!response.ok) throw new Error(`overview fetch failed: ${response.status}`);
					const view = parseOverview(await response.json());
					if (view === null) throw new Error("overview payload was not recognized");
					if (!controller.signal.aborted) {
						this.setState((prev) => ({
							...prev,
							status: "ready",
							view
						}));
						if (channel === "fast" && !this.#autoUpgraded && [
							view.imo.code,
							view.skills.code,
							view.auth.code
						].includes("fast-uncached")) {
							this.#autoUpgraded = true;
							this.silentReload();
						}
					}
				} catch {
					if (!controller.signal.aborted && this.state.status !== "ready") this.setState({ status: "error" });
				}
			}
			t(key) {
				return this.props.t(key);
			}
			render() {
				const state = this.state;
				const t = this.t.bind(this);
				const imoCold = state.status === "ready" && state.view.imo.code === "fast-uncached";
				const skillsCold = state.status === "ready" && state.view.skills.code === "fast-uncached";
				const summary = state.status === "ready" ? `${state.view.imo.available ? state.view.imo.current ?? "—" : imoCold ? t("imoLoading") : state.view.imo.code === "not-found" ? t("imoUnavailable") : t("imoDetectFailed")} · ${state.view.auth.activeProfileName ?? "—"} · ${t("skillsTitle")} ${skillsCold ? "…" : `${state.view.skills.enabled}/${state.view.skills.installed}`}` : state.status === "loading" ? t("loading") : t("error");
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
					className: `${InsuremoCard_module_css_default.card}${state.expanded ? ` ${InsuremoCard_module_css_default.cardOpen}` : ""}`,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
						type: "button",
						className: InsuremoCard_module_css_default.header,
						"aria-expanded": state.expanded,
						"aria-label": `${t(state.expanded ? "collapse" : "expand")}: ${t("title")}`,
						onClick: () => this.setState((prev) => ({
							...prev,
							expanded: !prev.expanded
						})),
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
								className: InsuremoCard_module_css_default.headText,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: InsuremoCard_module_css_default.name,
									children: t("title")
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: InsuremoCard_module_css_default.description,
									"data-summary": "1",
									children: summary
								})]
							}),
							state.status === "ready" && state.view.imo.updateAvailable ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: InsuremoCard_module_css_default.pending,
								children: t("imoUpdateAvailable")
							}) : null,
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ChevronIcon, { className: `${InsuremoCard_module_css_default.chevron}${state.expanded ? ` ${InsuremoCard_module_css_default.chevronOpen}` : ""}` })
						]
					}), state.expanded ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: InsuremoCard_module_css_default.body,
						children: [
							state.status === "loading" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: InsuremoCard_module_css_default.hint,
								"data-skeleton": "1",
								"aria-busy": "true",
								children: t("loading")
							}) : null,
							state.status === "error" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: InsuremoCard_module_css_default.error,
								children: t("error")
							}) : null,
							state.status === "ready" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(ImoRegion, {
									t,
									imo: state.view.imo,
									onChanged: () => void this.silentReload(),
									faces: this.props.diagnosisFaces,
									closeSettings: this.props.close
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(SkillsRegion, {
									t,
									skills: state.view.skills,
									onChanged: () => void this.silentReload(),
									faces: this.props.diagnosisFaces,
									closeSettings: this.props.close
								}),
								state.view.ici !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IciRegion, {
									t,
									ici: state.view.ici
								}) : null
							] }) : null,
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: InsuremoCard_module_css_default.footer,
								children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: InsuremoCard_module_css_default.refresh,
									onClick: () => void this.load("full"),
									"aria-label": t("refresh"),
									children: t("refresh")
								})
							})
						]
					}) : null]
				});
			}
		};
		function ImoRegion(props) {
			const { t, imo } = props;
			if (imo.code === "fast-uncached") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: InsuremoCard_module_css_default.region,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("imoTitle") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: InsuremoCard_module_css_default.hint,
					"data-skeleton": "1",
					"aria-busy": "true",
					children: t("imoLoading")
				})]
			});
			const missing = !imo.available && imo.code === "not-found";
			const failed = !imo.available && !missing;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: InsuremoCard_module_css_default.region,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("imoTitle") }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", { children: [
						t("imoCurrent"),
						": ",
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
							"data-imo-state": imo.available ? "ok" : missing ? "missing" : "error",
							children: imo.available ? imo.current ?? "—" : missing ? t("imoUnavailable") : t("imoDetectFailed")
						}),
						imo.updateAvailable && imo.target !== void 0 ? ` → ${imo.target}` : ""
					] }),
					failed ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						role: "alert",
						"data-imo-state": "error",
						className: InsuremoCard_module_css_default.error,
						children: [
							t("imoDetectFailed"),
							": ",
							imo.code
						]
					}) : null,
					imo.available ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(UpgradeButton, {
						t,
						imo,
						onChanged: props.onChanged,
						faces: props.faces,
						closeSettings: props.closeSettings
					}) : null,
					missing ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(InstallButton, {
						t,
						onChanged: props.onChanged,
						faces: props.faces,
						closeSettings: props.closeSettings
					}) : null
				]
			});
		}
		/**
		* One-shot IMO CLI installer (TASK-076): rendered only while the overview
		* reports the CLI unavailable. The visible hint names both side effects —
		* the user-level @insuremo registry write and the global package install —
		* and the failure line explains why retrying without rollback is safe.
		*/
		var InstallButton = class extends react.Component {
			state = { install: { phase: "idle" } };
			async run() {
				this.setState({ install: { phase: "busy" } });
				const outcome = await postAction$1("imo-install", {});
				if (outcome.ok && outcome.result.status === "completed") {
					this.setState({ install: {
						phase: "done",
						message: outcome.result.currentVersion ?? "?"
					} });
					this.props.onChanged();
				} else if (outcome.ok) this.setState({ install: {
					phase: "failed",
					message: "post-install probe failed"
				} });
				else {
					const message = outcome.error.code === "network" ? this.props.t("errorNetwork") : `${outcome.error.code}: ${outcome.error.message}`;
					this.setState({ install: {
						phase: "failed",
						message
					} });
				}
			}
			render() {
				const { t } = this.props;
				const busy = this.state.install.phase === "busy";
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						disabled: busy,
						"aria-busy": busy,
						onClick: () => void this.run(),
						"aria-label": busy ? t("cliInstalling") : t("cliInstall"),
						children: busy ? t("cliInstalling") : t("cliInstall")
					}),
					this.state.install.phase === "done" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						role: "status",
						"data-install": "done",
						children: [
							t("cliInstalled"),
							": ",
							this.state.install.message
						]
					}) : null,
					this.state.install.phase === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						role: "alert",
						"data-install": "failed",
						className: InsuremoCard_module_css_default.error,
						children: [
							t("cliInstallFailed"),
							": ",
							this.state.install.message
						]
					}) : null
				] }), this.state.install.phase === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
					className: InsuremoCard_module_css_default.hint,
					"data-install-retry": "1",
					children: [
						t("cliInstallRetryHint"),
						" ",
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)(DiagnoseButton, {
							t,
							kind: "imo-cli",
							faces: this.props.faces,
							closeSettings: this.props.closeSettings
						})
					]
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
					className: InsuremoCard_module_css_default.hint,
					children: t("cliInstallHint")
				})] });
			}
		};
		/**
		* One failure state's 诊断 affordance (TASK-083/088): rendered only while
		* that install/update operation is failed. Clicking fetches the last
		* failure's full capture from the `imo-diagnosis` action, then hands off
		* through the dedicated persistent "install diagnostics" Workspace on
		* official rc.7 seams only (TASK-088): the target session id is what
		* `connectWorkspace` resolves, the prefill lands via the session-scope
		* `inputActions.setDraft` kit, and the status reflects the REAL outcome —
		* a dropped (user-first) or unconfirmed prefill never reports "prefilled".
		* A visible copy button is the always-available fallback. Never rendered on
		* success or without a captured failure; never auto-sends.
		*/
		var DiagnoseButton = class extends react.Component {
			state = {
				phase: "idle",
				lastText: null,
				copyFlash: false
			};
			async run() {
				this.setState({ phase: "busy" });
				const outcome = await postAction$1("imo-diagnosis", { kind: this.props.kind });
				if (!outcome.ok) {
					this.setState({ phase: "failed" });
					return;
				}
				if (!outcome.result.available || outcome.result.diagnosis === void 0 || outcome.result.diagnosisCwd === void 0) {
					this.setState({ phase: "no-data" });
					return;
				}
				try {
					const text = buildDiagnosisText(outcome.result.diagnosis, this.props.t);
					const handoff = await handOffDiagnosis(text, outcome.result.diagnosisCwd, this.props.faces, this.props.t("diagWorkspaceTitle"));
					if (handoff.kind === "clipboard-only") {
						this.setState({
							phase: "clipboard-only",
							lastText: text
						});
						return;
					}
					const prefill = await waitForDiagnosisPrefill(handoff.sessionId, 1500);
					if (prefill === "written") {
						this.setState({
							phase: "prefilled",
							lastText: text
						});
						this.props.closeSettings?.();
						return;
					}
					this.setState({
						phase: prefill === "dropped" ? "draft-occupied" : "copied",
						lastText: text
					});
				} catch {
					this.setState({ phase: "failed" });
				}
			}
			copyText() {
				const { lastText } = this.state;
				if (lastText === null) return;
				navigator.clipboard.writeText(lastText).then(() => {
					this.setState({ copyFlash: true });
					setTimeout(() => {
						this.setState({ copyFlash: false });
					}, 1500);
				}).catch(() => {});
			}
			render() {
				const { t } = this.props;
				const busy = this.state.phase === "busy";
				const showCopy = this.state.lastText !== null && (this.state.phase === "prefilled" || this.state.phase === "draft-occupied" || this.state.phase === "copied" || this.state.phase === "clipboard-only");
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
					"data-diagnosis": "1",
					children: [
						" ",
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: InsuremoCard_module_css_default.action,
							disabled: busy,
							"aria-busy": busy || void 0,
							onClick: () => void this.run(),
							"aria-label": busy ? t("diagBusy") : t("diagButton"),
							children: busy ? t("diagBusy") : t("diagButton")
						}),
						this.state.phase === "prefilled" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							role: "status",
							"data-diagnosis-state": "prefilled",
							className: InsuremoCard_module_css_default.hint,
							children: t("diagPrefilled")
						}) : null,
						this.state.phase === "draft-occupied" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							role: "status",
							"data-diagnosis-state": "draft-occupied",
							className: InsuremoCard_module_css_default.hint,
							children: t("diagDraftOccupied")
						}) : null,
						this.state.phase === "copied" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							role: "status",
							"data-diagnosis-state": "copied",
							className: InsuremoCard_module_css_default.hint,
							children: t("diagCopied")
						}) : null,
						this.state.phase === "clipboard-only" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							role: "status",
							"data-diagnosis-state": "clipboard-only",
							className: InsuremoCard_module_css_default.hint,
							children: t("diagClipboardOnly")
						}) : null,
						showCopy ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: InsuremoCard_module_css_default.action,
							"data-diagnosis-copy": "1",
							onClick: () => this.copyText(),
							"aria-label": t("diagCopy"),
							children: this.state.copyFlash ? t("diagCopyFlash") : t("diagCopy")
						}) : null,
						this.state.phase === "no-data" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							role: "alert",
							"data-diagnosis-state": "no-data",
							className: InsuremoCard_module_css_default.error,
							children: t("diagNoData")
						}) : null,
						this.state.phase === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							role: "alert",
							"data-diagnosis-state": "failed",
							className: InsuremoCard_module_css_default.error,
							children: t("diagActionFailed")
						}) : null
					]
				});
			}
		};
		var UpgradeButton = class extends react.Component {
			state = { upgrade: { phase: "idle" } };
			async run() {
				this.setState({ upgrade: { phase: "busy" } });
				const outcome = await postAction$1("imo-upgrade", {});
				if (outcome.ok) {
					this.setState({ upgrade: {
						phase: "done",
						message: `${this.props.imo.current ?? "?"} → ${outcome.result.currentVersion ?? "?"}`
					} });
					this.props.onChanged();
				} else {
					const message = outcome.error.code === "network" ? this.props.t("errorNetwork") : `${outcome.error.code}: ${outcome.error.message}`;
					this.setState({ upgrade: {
						phase: "failed",
						message
					} });
				}
			}
			render() {
				const { t, imo } = this.props;
				const busy = imo.busy === true || this.state.upgrade.phase === "busy";
				if (!imo.available || !imo.updateAvailable) return null;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						disabled: busy,
						onClick: () => void this.run(),
						"aria-label": busy ? t("cliUpdating") : t("cliUpdate"),
						children: busy ? t("cliUpdating") : t("cliUpdate")
					}),
					this.state.upgrade.phase === "done" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						role: "status",
						"data-upgrade": "done",
						children: [
							t("cliUpdated"),
							": ",
							this.state.upgrade.message
						]
					}) : null,
					this.state.upgrade.phase === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						role: "alert",
						"data-upgrade": "failed",
						className: InsuremoCard_module_css_default.error,
						children: [
							t("cliUpdateFailed"),
							": ",
							this.state.upgrade.message,
							" ",
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)(DiagnoseButton, {
								t,
								kind: "imo-cli",
								faces: this.props.faces,
								closeSettings: this.props.closeSettings
							})
						]
					}) : null
				] });
			}
		};
		/**
		* TASK-108: the picker row stays compact (type label + name only), so the
		* description moves into the row's native tooltip. Tooltips render on one
		* line, therefore paragraph LFs collapse to spaces and an over-long catalog
		* description is clipped with an ellipsis. Search still matches the FULL
		* description (see filteredCatalog) and the host parser keeps all 4096
		* characters, so nothing becomes unreachable -- only the row copy shrinks.
		*/
		const CATALOG_TOOLTIP_MAX = 400;
		/** Allowlisted server scenario ids (TASK-079): no arbitrary agent/source argv. */
		const SKILL_SCENARIOS = [
			"icomposer-full-stack",
			"icomposer-coding-lite",
			"icomposer-api-design",
			"uic-developer",
			"ask-insuremo"
		];
		const SCENARIO_DESCRIPTION_KEYS = {
			"icomposer-full-stack": "skillsCatalogDescriptionFullStack",
			"icomposer-coding-lite": "skillsCatalogDescriptionCodingLite",
			"icomposer-api-design": "skillsCatalogDescriptionApiDesign",
			"uic-developer": "skillsCatalogDescriptionUic",
			"ask-insuremo": "skillsCatalogDescriptionAsk"
		};
		function diffOf(result) {
			return {
				added: result.added ?? [],
				updated: result.updated ?? [],
				removed: result.removed ?? []
			};
		}
		function diffText(diff, t) {
			const parts = [];
			if (diff.added.length > 0) parts.push(`${t("skillsAdded")} ${diff.added.length}: ${diff.added.join(", ")}`);
			if (diff.updated.length > 0) parts.push(`${t("skillsUpdated")} ${diff.updated.length}: ${diff.updated.join(", ")}`);
			if (diff.removed.length > 0) parts.push(`${t("skillsRemoved")} ${diff.removed.length}: ${diff.removed.join(", ")}`);
			return parts.join(" · ");
		}
		function catalogKey(entry) {
			return `${entry.type}:${entry.name}`;
		}
		var SkillsRegion = class extends react.Component {
			state = {
				rows: {},
				updatingAll: false,
				scenario: SKILL_SCENARIOS[0],
				scenarioRun: { phase: "idle" },
				catalog: { phase: "idle" },
				catalogQuery: ""
			};
			#catalogController;
			#catalogRequest = 0;
			componentDidMount() {
				this.loadCatalog(false);
			}
			componentWillUnmount() {
				this.#catalogController?.abort();
			}
			commitCatalog(view, controller, request) {
				if (controller.signal.aborted || request !== this.#catalogRequest) return;
				const currentChoice = this.state.catalogChoice;
				const choice = currentChoice !== void 0 && view.entries.some((entry) => catalogKey(entry) === currentChoice) ? currentChoice : catalogKey(view.entries[0]);
				this.setState((prev) => ({
					...prev,
					catalog: {
						phase: "ready",
						view
					},
					catalogChoice: choice
				}));
			}
			async loadCatalog(force) {
				this.#catalogController?.abort();
				const controller = new AbortController();
				const request = ++this.#catalogRequest;
				this.#catalogController = controller;
				this.setState((prev) => ({
					...prev,
					catalog: { phase: "loading" }
				}));
				if (!force) {
					try {
						const response = await fetch(SKILL_CATALOG_URL, {
							signal: controller.signal,
							headers: { Accept: "application/json" }
						});
						if (response.ok) {
							const view = parseSkillCatalog(await response.json());
							if (view !== null) {
								this.commitCatalog(view, controller, request);
								return;
							}
						}
					} catch {}
					if (controller.signal.aborted || request !== this.#catalogRequest) return;
				}
				const outcome = await postAction$1("skill-catalog-refresh", { force }, controller.signal);
				if (controller.signal.aborted || request !== this.#catalogRequest) return;
				if (!outcome.ok) {
					this.setState((prev) => ({
						...prev,
						catalog: {
							phase: "unavailable",
							message: `${outcome.error.code}: ${outcome.error.message}`
						}
					}));
					return;
				}
				const view = parseSkillCatalog(outcome.result);
				if (view === null) {
					this.setState((prev) => ({
						...prev,
						catalog: {
							phase: "unavailable",
							message: this.props.t("skillsCatalogUnavailable")
						}
					}));
					return;
				}
				this.commitCatalog(view, controller, request);
			}
			catalogDescription(entry, t) {
				if (entry.type !== "scenario") return entry.description;
				const key = SCENARIO_DESCRIPTION_KEYS[entry.name];
				return key === void 0 ? entry.description : t(key);
			}
			/**
			* Single-line tooltip copy: LFs (the parser's paragraph separator) become
			* spaces, other whitespace runs collapse, and the result is bounded by
			* CATALOG_TOOLTIP_MAX. Returns undefined when there is nothing to show so
			* the row carries no empty title attribute.
			*/
			catalogTooltip(entry, t) {
				const normalized = this.catalogDescription(entry, t).replace(/\s+/gu, " ").trim();
				if (normalized.length === 0) return void 0;
				if (normalized.length <= CATALOG_TOOLTIP_MAX) return normalized;
				let end = 399;
				const last = normalized.charCodeAt(end - 1);
				if (last >= 55296 && last <= 56319) end -= 1;
				return `${normalized.slice(0, end).trimEnd()}\u2026`;
			}
			filteredCatalog(view, t) {
				const query = this.state.catalogQuery.trim().toLocaleLowerCase();
				if (query.length === 0) return view.entries;
				return view.entries.filter((entry) => {
					const typeLabel = entry.type === "scenario" ? t("skillsCatalogScenario") : t("skillsCatalogSkill");
					return `${entry.name} ${this.catalogDescription(entry, t)} ${entry.type} ${typeLabel} ${entry.group ?? ""}`.toLocaleLowerCase().includes(query);
				});
			}
			selectedCatalog(view, visible = view.entries) {
				const selected = view.entries.find((entry) => catalogKey(entry) === this.state.catalogChoice);
				return selected !== void 0 && visible.some((entry) => catalogKey(entry) === catalogKey(selected)) ? selected : visible[0];
			}
			componentDidUpdate() {
				const confirmed = new Set((this.props.skills.entries ?? []).filter((entry) => {
					const row = this.state.rows[entry.name];
					return row?.enabled !== void 0 && row.enabled === entry.enabled;
				}).map((entry) => entry.name));
				if (confirmed.size === 0) return;
				this.setState((prev) => {
					const rows = { ...prev.rows };
					for (const name of confirmed) {
						const row = rows[name];
						if (row === void 0 || row.enabled === void 0) continue;
						const { enabled: _enabled, ...rest } = row;
						rows[name] = rest;
					}
					return {
						...prev,
						rows
					};
				});
			}
			get #busy() {
				return this.state.updatingAll || this.state.scenarioRun.phase === "busy" || this.state.catalog.phase === "loading";
			}
			/** Last-write-wins (TASK-041): server commits on its own revision; no CAS storms. */
			async toggle(name, next, previous) {
				this.setState((prev) => ({ rows: {
					...prev.rows,
					[name]: {
						enabled: next,
						busy: true
					}
				} }));
				const outcome = await postAction$1("skill-activation", {
					name,
					enabled: next
				});
				if (outcome.ok) {
					this.setState((prev) => ({ rows: {
						...prev.rows,
						[name]: {
							enabled: next,
							busy: false
						}
					} }));
					this.props.onChanged();
				} else {
					const conflict = outcome.error.code === "revision-conflict";
					const message = outcome.error.code === "network" ? this.props.t("errorNetwork") : `${outcome.error.code}: ${outcome.error.message}`;
					this.setState((prev) => ({ rows: {
						...prev.rows,
						[name]: {
							enabled: previous,
							error: message,
							...conflict ? { retry: true } : {}
						}
					} }));
					if (conflict) this.props.onChanged();
				}
			}
			/** `imo skills update --all` equivalent: only already-installed sources. */
			async updateAll() {
				if (this.#busy) return;
				this.setState({
					updatingAll: true,
					updateError: void 0,
					updateResult: void 0
				});
				const outcome = await postAction$1("skill-update", {});
				if (outcome.ok) {
					const result = outcome.result;
					this.setState({
						updatingAll: false,
						updateResult: result,
						updateError: result.status === "completed" ? void 0 : `${result.status}`
					});
					this.props.onChanged();
				} else {
					const message = outcome.error.code === "network" ? this.props.t("errorNetwork") : `${outcome.error.code}: ${outcome.error.message}`;
					this.setState({
						updatingAll: false,
						updateError: message
					});
				}
			}
			/** Explicit install/sync of the selected scenario or exact catalog Skill. */
			async syncSelected() {
				if (this.#busy) return;
				const catalog = this.state.catalog;
				const selected = catalog.phase === "ready" ? this.selectedCatalog(catalog.view, this.filteredCatalog(catalog.view, (key) => this.props.t(key))) : void 0;
				const payload = selected === void 0 ? { scenario: this.state.scenario } : selected.type === "scenario" ? { scenario: selected.name } : { skill: selected.name };
				this.setState({ scenarioRun: { phase: "busy" } });
				const outcome = await postAction$1("skill-install", payload);
				if (outcome.ok) {
					const result = outcome.result;
					const diff = diffOf(result);
					this.setState({ scenarioRun: result.status === "completed" ? {
						phase: "done",
						diff
					} : {
						phase: "failed",
						message: result.status,
						diff
					} });
					this.props.onChanged();
				} else {
					const catalogFailure = outcome.error.code === "catalog-unavailable" || outcome.error.code === "catalog-selection-invalid";
					const message = outcome.error.code === "network" ? this.props.t("errorNetwork") : `${outcome.error.code}: ${outcome.error.message}`;
					this.setState((prev) => ({
						...prev,
						...catalogFailure ? { catalog: {
							phase: "unavailable",
							message: this.props.t("skillsCatalogUnavailable")
						} } : {},
						scenarioRun: {
							phase: "failed",
							message
						}
					}));
				}
			}
			renderCatalogPicker(t, busy) {
				const catalog = this.state.catalog;
				if (catalog.phase === "ready") {
					const filtered = this.filteredCatalog(catalog.view, t);
					const selected = this.selectedCatalog(catalog.view, filtered);
					const selectedKey = selected === void 0 ? void 0 : catalogKey(selected);
					return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: InsuremoCard_module_css_default.catalog,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: InsuremoCard_module_css_default.catalogTools,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
									className: InsuremoCard_module_css_default.catalogSearch,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: InsuremoCard_module_css_default.meta,
											children: t("skillsCatalogSearch")
										}),
										" ",
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
											type: "search",
											className: InsuremoCard_module_css_default.catalogInput,
											value: this.state.catalogQuery,
											placeholder: t("skillsCatalogSearchPlaceholder"),
											"aria-label": t("skillsCatalogSearch"),
											onChange: (event) => this.setState({ catalogQuery: event.target.value.slice(0, 256) })
										})
									]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									className: InsuremoCard_module_css_default.action,
									disabled: busy,
									onClick: () => void this.loadCatalog(true),
									"aria-label": t("skillsCatalogRefresh"),
									children: t("skillsCatalogRefresh")
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
								className: InsuremoCard_module_css_default.catalogList,
								role: "listbox",
								"aria-label": t("skillsCatalogTitle"),
								"aria-multiselectable": "false",
								children: filtered.map((entry, index) => {
									const key = catalogKey(entry);
									const isSelected = key === selectedKey;
									return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										role: "option",
										className: `${InsuremoCard_module_css_default.catalogOption}${isSelected ? ` ${InsuremoCard_module_css_default.catalogOptionSelected}` : ""}`,
										"aria-selected": isSelected,
										"aria-label": `${entry.type === "scenario" ? t("skillsCatalogScenario") : t("skillsCatalogSkill")}: ${entry.name}`,
										title: this.catalogTooltip(entry, t),
										"data-catalog-entry": key,
										disabled: busy,
										onClick: () => this.setState({
											catalogChoice: key,
											scenarioRun: { phase: "idle" }
										}),
										onKeyDown: (event) => {
											if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
											event.preventDefault();
											const nextIndex = event.key === "ArrowDown" ? Math.min(filtered.length - 1, index + 1) : Math.max(0, index - 1);
											const next = filtered[nextIndex];
											if (next !== void 0) this.setState({ catalogChoice: catalogKey(next) });
										},
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
											className: InsuremoCard_module_css_default.catalogOptionTop,
											children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: InsuremoCard_module_css_default.meta,
												children: entry.type === "scenario" ? t("skillsCatalogScenario") : t("skillsCatalogSkill")
											}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: entry.name })]
										})
									}, key);
								})
							}),
							catalog.view.status === "empty" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: InsuremoCard_module_css_default.hint,
								"data-catalog-state": "empty",
								children: t("skillsCatalogEmpty")
							}) : null,
							filtered.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: InsuremoCard_module_css_default.hint,
								children: t("skillsCatalogNoMatch")
							}) : null
						]
					});
				}
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: InsuremoCard_module_css_default.catalog,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: InsuremoCard_module_css_default.catalogTools,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", { children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: InsuremoCard_module_css_default.meta,
									children: t("skillsScenarioLabel")
								}),
								" ",
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
									className: InsuremoCard_module_css_default.select,
									value: this.state.scenario,
									disabled: busy,
									"aria-label": t("skillsScenarioLabel"),
									onChange: (event) => this.setState({
										scenario: event.target.value,
										scenarioRun: { phase: "idle" }
									}),
									children: SKILL_SCENARIOS.map((id) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: id,
										children: id
									}, id))
								})
							] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: InsuremoCard_module_css_default.action,
								disabled: catalog.phase === "loading" || busy,
								"aria-busy": catalog.phase === "loading" || void 0,
								onClick: () => void this.loadCatalog(true),
								"aria-label": catalog.phase === "loading" ? t("skillsCatalogLoading") : t("skillsCatalogRefresh"),
								children: catalog.phase === "loading" ? t("skillsCatalogLoading") : t("skillsCatalogRefresh")
							})]
						}),
						catalog.phase === "loading" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: InsuremoCard_module_css_default.hint,
							role: "status",
							"aria-busy": "true",
							children: t("skillsCatalogLoading")
						}) : null,
						catalog.phase === "unavailable" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: InsuremoCard_module_css_default.error,
							role: "alert",
							"data-catalog-state": "unavailable",
							children: [t("skillsCatalogUnavailable"), catalog.message === void 0 ? "" : ` · ${catalog.message}`]
						}) : null
					]
				});
			}
			render() {
				const { t, skills } = this.props;
				const entries = skills.entries ?? [];
				const cold = skills.code === "fast-uncached";
				const busy = this.#busy;
				const run = this.state.scenarioRun;
				const catalogView = this.state.catalog.phase === "ready" ? this.state.catalog.view : void 0;
				const visibleCatalog = catalogView === void 0 ? [] : this.filteredCatalog(catalogView, t);
				const selected = catalogView === void 0 ? void 0 : this.selectedCatalog(catalogView, visibleCatalog);
				const noCatalogMatch = catalogView !== void 0 && visibleCatalog.length === 0;
				const isSingleSelection = selected?.type === "skill";
				const installingLabel = selected === void 0 ? t("skillsScenarioInstall") : t("skillsCatalogInstall");
				const installingBusyLabel = selected === void 0 ? t("skillsScenarioInstalling") : t("skillsCatalogInstalling");
				const installingDoneLabel = isSingleSelection ? t("skillsCatalogDone") : t("skillsScenarioDone");
				const installingFailedLabel = isSingleSelection ? t("skillsCatalogFailed") : t("skillsScenarioFailed");
				const installingName = selected?.name ?? this.state.scenario;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: InsuremoCard_module_css_default.region,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("skillsTitle") }),
						skills.code === "scan-failed" || skills.code === "unavailable" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							role: "alert",
							"data-skills-scan": "failed",
							className: InsuremoCard_module_css_default.error,
							children: t("skillsScanFailed")
						}) : null,
						skills.diagnosticCount > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							role: "alert",
							"data-skills-diagnostics": "summary",
							className: InsuremoCard_module_css_default.error,
							children: [
								t("skillsDiagnosticsSummary"),
								": ",
								t("skillsFormatInvalidCount"),
								" ",
								skills.formatInvalidCount,
								" · ",
								t("skillsPathIssueCount"),
								" ",
								skills.pathIssueCount,
								skills.diagnosticsTruncated ? ` · ${t("skillsDiagnosticsVisible")} ${skills.diagnosticCount}` : ""
							]
						}) : null,
						this.renderCatalogPicker(t, busy),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: InsuremoCard_module_css_default.controls,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: InsuremoCard_module_css_default.action,
								disabled: busy || noCatalogMatch,
								"aria-busy": run.phase === "busy" || void 0,
								onClick: () => void this.syncSelected(),
								"aria-label": `${installingLabel}: ${installingName}`,
								children: run.phase === "busy" ? installingBusyLabel : installingLabel
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: InsuremoCard_module_css_default.action,
								disabled: busy,
								"aria-busy": this.state.updatingAll || void 0,
								onClick: () => void this.updateAll(),
								"aria-label": `${t("skillsUpdateAll")} · ${t("skillsScopeHint")}`,
								children: this.state.updatingAll ? t("skillsUpdatingAll") : t("skillsUpdateAll")
							})]
						}),
						run.phase === "done" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							role: "status",
							"data-scenario": "done",
							children: [installingDoneLabel, run.diff === void 0 ? "" : `: ${diffText(run.diff, t)}`]
						}) : null,
						run.phase === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							role: "alert",
							"data-scenario": "failed",
							className: InsuremoCard_module_css_default.error,
							children: [
								installingFailedLabel,
								": ",
								run.message,
								run.diff === void 0 ? "" : ` · ${diffText(run.diff, t)}`,
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(DiagnoseButton, {
									t,
									kind: "skill",
									faces: this.props.faces,
									closeSettings: this.props.closeSettings
								})
							]
						}) : null,
						this.state.updateResult !== void 0 && this.state.updateResult.status === "completed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							role: "status",
							"data-update": "done",
							children: [
								t("skillsUpdateDone"),
								": ",
								diffText(diffOf(this.state.updateResult), t) || "0"
							]
						}) : null,
						this.state.updateError !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							role: "alert",
							"data-update": "failed",
							className: InsuremoCard_module_css_default.error,
							children: [
								t("skillsUpdateFailed"),
								": ",
								this.state.updateError,
								this.state.updateResult !== void 0 && this.state.updateResult.status !== "completed" ? ` · ${diffText(diffOf(this.state.updateResult), t)}` : "",
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(DiagnoseButton, {
									t,
									kind: "skill",
									faces: this.props.faces,
									closeSettings: this.props.closeSettings
								})
							]
						}) : null,
						cold ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: InsuremoCard_module_css_default.hint,
							"data-skeleton": "1",
							"aria-busy": "true",
							children: t("skillsLoadingSlow")
						}) : entries.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", { children: [
							t("skillsNone"),
							" · ",
							t("skillsInstallFirstHint")
						] }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: InsuremoCard_module_css_default.list,
							children: entries.map((entry) => {
								const row = this.state.rows[entry.name] ?? {};
								const enabled = row.enabled ?? entry.enabled;
								const rowBusy = row.busy === true || busy;
								return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										role: "switch",
										className: InsuremoCard_module_css_default.toggle,
										"aria-checked": enabled,
										"aria-busy": row.busy === true || void 0,
										"aria-label": `${t("skillsToggle")}: ${entry.name}`,
										disabled: rowBusy,
										onClick: () => void this.toggle(entry.name, !enabled, entry.enabled),
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
											className: InsuremoCard_module_css_default.controlTrack,
											"aria-hidden": "true",
											children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { className: InsuremoCard_module_css_default.controlThumb })
										})
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: entry.name }),
									!enabled ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: InsuremoCard_module_css_default.meta,
										"data-skill-state": "disabled",
										children: t("skillsDisabledState")
									}) : null,
									entry.diagnostic !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(SkillDiagnosticView, {
										t,
										diagnostic: entry.diagnostic
									}) : null,
									row.error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										role: "alert",
										className: InsuremoCard_module_css_default.error,
										children: [row.error, row.retry === true ? ` · ${t("skillsRetryHint")}` : ""]
									}) : null
								] }, entry.name);
							})
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: InsuremoCard_module_css_default.hint,
							children: t("skillsScopeHint")
						})
					]
				});
			}
		};
		function SkillDiagnosticView(props) {
			const { t, diagnostic } = props;
			const format = isFormatDiagnostic(diagnostic.reason);
			const reason = skillReasonLabel(diagnostic.reason, t);
			const impact = diagnostic.contextImpact === "disabled" ? t("skillsDiagnosticImpactDisabled") : diagnostic.contextImpact === "source-unavailable" ? t("skillsDiagnosticImpactUnavailable") : t("skillsDiagnosticImpactMaybe");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				role: "alert",
				className: InsuremoCard_module_css_default.diagnostic,
				"data-skill-diagnostic": diagnostic.skill,
				"data-skill-diagnostic-code": diagnostic.code,
				children: [
					format ? t("skillsDiagnosticFormat") : t("skillsDiagnosticPath"),
					" · ",
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: diagnostic.code }),
					" · ",
					t("skillsDiagnosticSource"),
					": ",
					diagnostic.source,
					" · ",
					t("skillsDiagnosticReason"),
					": ",
					reason,
					diagnostic.line === void 0 ? "" : ` · ${t("skillsDiagnosticLine")} ${diagnostic.line}`,
					" · ",
					impact
				]
			});
		}
		function isFormatDiagnostic(reason) {
			return reason.startsWith("frontmatter-") || reason === "skill-file-too-large";
		}
		function skillReasonLabel(reason, t) {
			return t({
				"frontmatter-unclosed": "skillsReasonFrontmatterUnclosed",
				"frontmatter-too-large": "skillsReasonFrontmatterTooLarge",
				"frontmatter-yaml-invalid": "skillsReasonFrontmatterYaml",
				"frontmatter-root-invalid": "skillsReasonFrontmatterRoot",
				"frontmatter-field-type-invalid": "skillsReasonFieldType",
				"frontmatter-field-too-large": "skillsReasonFieldTooLarge",
				"skill-file-too-large": "skillsReasonFileTooLarge",
				"outside-allowed-root": "skillsReasonPathOutside",
				"missing-directory": "skillsReasonMissingDirectory",
				"path-unreadable": "skillsReasonPathUnreadable",
				"not-directory": "skillsReasonNotDirectory",
				"missing-skill-md": "skillsReasonManifestMissing",
				"skill-md-unreadable": "skillsReasonManifestUnreadable"
			}[reason] ?? "skillsReasonUnknown");
		}
		function IciRegion(props) {
			const { t, ici } = props;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: InsuremoCard_module_css_default.region,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h4", { children: t("iciTitle") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", { children: [
					t("iciGraphWorkspaces"),
					": ",
					ici.graphWorkspaces,
					" · ",
					t("iciExplainWorkspaces"),
					": ",
					ici.explainWorkspaces
				] })]
			});
		}
		//#endregion
		//#region ../ui-insuremo-settings/src/client/prefill-slot.tsx
		/** Session-scope prefill entry (TASK-088): registered on the official
		* `conversation.session.header.actions` list slot, it renders nothing and
		* exists only to consume the diagnosis hand-off's queued text through the
		* framework standard kit — every session-scope slot component receives
		* `useInput` and `inputActions` from ui-conversation's `sessions.provide`
		* (official rc.7 seam, no DSH patch). Delivery rules: write only while the
		* composer draft is empty (user-first — a draft the user already typed is
		* never overwritten; the queued text is dropped and the visible copy button
		* covers that case), consume at most once, and key strictly by session id so
		* switching sessions can never leak one session's diagnosis text into
		* another. Never submits: the user picks a model and presses Enter. */
		/**
		* Consume the queued diagnosis prefill for the current session. Two triggers
		* make consumption independent of mount timing: the effect after EVERY
		* render (the map lookup is the guard, so an empty map is a cheap no-op),
		* and a subscription to the registry that re-renders the entry when a queue
		* or settle lands — an ALREADY-MOUNTED entry consumes without waiting for
		* any unrelated render. Delivery rules: write only while the composer draft
		* is empty (user-first), consume at most once, settle the real outcome so
		* the card never claims a prefill that did not land.
		*/
		function DiagnosisPrefillEntry({ sessionId, useInput, inputActions }) {
			const draft = useInput((state) => state.draft);
			const [, bump] = (0, react.useReducer)((count) => count + 1, 0);
			(0, react.useEffect)(() => subscribeDiagnosisPrefill(bump), [bump]);
			(0, react.useEffect)(() => {
				if (inputActions === void 0) return;
				const text = takeDiagnosisPrefill(sessionId, draft === "");
				if (text === void 0) return;
				try {
					inputActions.setDraft(text);
					settleDiagnosisPrefill(sessionId, "written");
				} catch {}
			});
			return null;
		}
		/**
		* Register the silent prefill entry once per client apply. The inject/register
		* pair mirrors the official ui-agent-preset header-actions registration. The
		* slot is `conversation.input.dock` (NOT `conversation.session.header.actions`):
		* rc.7 hides the whole session header (`ConversationSessionHeader`
		* `hideChrome`) while a fresh session is blank, so a header-actions entry can
		* never mount to prefill a NEW diagnosis session — while `input.dock` renders
		* for every current session, blank/HERO included.
		*/
		function registerDiagnosisPrefillSlot(ctx) {
			ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
				name: "conversation.input.dock",
				id: "insuremo-diagnosis-prefill",
				order: 900
			}, DiagnosisPrefillEntry));
		}
		//#endregion
		//#region ../ui-insuremo-settings/src/client/locales.ts
		/** Copy for the InsureMO Settings section (read-only overview). */
		const zh$2 = {
			nav: "InsureMO",
			title: "InsureMO 概览",
			loading: "正在读取 InsureMO 概览…",
			expand: "展开",
			collapse: "收起",
			error: "无法读取 InsureMO 概览",
			errorHint: "请检查 IMO CLI 配置或稍后重试。",
			refresh: "刷新",
			yes: "是",
			no: "否",
			status: "InsureMO 概览状态",
			imoTitle: "IMO CLI",
			imoLoading: "正在检测 IMO CLI…",
			imoDetectFailed: "IMO CLI 检测失败",
			imoUnavailable: "未检测到 IMO CLI",
			imoCurrent: "当前版本",
			imoTarget: "可用版本",
			imoUpToDate: "已是最新版本",
			imoUpdateAvailable: "有可用更新",
			authTitle: "认证",
			authColumn: "配置",
			envColumn: "环境",
			tenantColumn: "租户",
			validColumn: "有效性",
			authProfiles: "配置数",
			authDefault: "默认配置",
			authNone: "无",
			authValid: "有效",
			authInvalid: "无效",
			skillsTitle: "Skills",
			skillsInstalled: "已安装",
			skillsValid: "有效",
			skillsEnabled: "已启用",
			skillsDisabled: "已禁用",
			skillsNames: "列表",
			skillsNone: "未安装",
			skillsLoadingSlow: "正在扫描 Skills 清单…",
			skillsDiagnosticsSummary: "Skills 异常",
			skillsFormatInvalidCount: "格式异常",
			skillsPathIssueCount: "路径异常",
			skillsDiagnosticsVisible: "仅显示当前可见诊断；总数",
			skillsScanFailed: "Skills 扫描失败，无法判断单个 Skill 状态",
			skillsDiagnosticFormat: "格式问题：此来源的 Skill 无法加载，无法提供上下文",
			skillsDiagnosticPath: "路径问题：此来源的 Skill 无法加载，无法提供上下文",
			skillsDiagnosticSource: "来源",
			skillsDiagnosticReason: "原因",
			skillsDiagnosticLine: "行",
			skillsDiagnosticImpactUnavailable: "上下文影响：此来源的 Skill 无法加载/无法提供上下文",
			skillsDiagnosticImpactMaybe: "上下文影响：此来源的 Skill 可能无法加载/提供上下文",
			skillsDiagnosticImpactDisabled: "上下文影响：当前已禁用，未进入新的上下文",
			skillsDisabledState: "已禁用",
			skillsReasonFrontmatterUnclosed: "frontmatter 未闭合",
			skillsReasonFrontmatterTooLarge: "frontmatter 超出大小限制",
			skillsReasonFrontmatterYaml: "frontmatter YAML 无效",
			skillsReasonFrontmatterRoot: "frontmatter 顶层类型无效",
			skillsReasonFieldType: "canonical 字段类型无效",
			skillsReasonFieldTooLarge: "canonical 字段超出大小限制",
			skillsReasonFileTooLarge: "SKILL.md 超出大小限制",
			skillsReasonPathOutside: "路径不在允许范围内",
			skillsReasonMissingDirectory: "Skill 目录不存在",
			skillsReasonPathUnreadable: "Skill 路径不可读",
			skillsReasonNotDirectory: "Skill 路径不是目录",
			skillsReasonManifestMissing: "SKILL.md 不存在",
			skillsReasonManifestUnreadable: "SKILL.md 不可读",
			skillsReasonUnknown: "无法分类的加载问题",
			operationsTitle: "操作记录",
			operationsPending: "待审批",
			operationsApproved: "已批准",
			operationsRejected: "已拒绝",
			operationsRecorded: "已记录结果",
			operationsNone: "暂无",
			diagnosticsTitle: "诊断",
			diagnosticsNone: "无诊断项",
			roleSummary: "InsureMO 健康概览",
			"overview.diagnostic.cancelled": "概览读取已取消",
			"overview.diagnostic.imoUnavailable": "IMO CLI 不可用",
			"overview.diagnostic.imoUpdateAvailable": "IMO CLI 有可用更新，可前往升级",
			"overview.diagnostic.authUnavailable": "认证信息不可用",
			"overview.diagnostic.authNoDefault": "尚无默认认证配置",
			"overview.diagnostic.skillsUnavailable": "Skills 信息不可用",
			"overview.diagnostic.skillsScanFailed": "Skills 扫描失败",
			"overview.diagnostic.skillsIncomplete": "Skills 清单不完整",
			"overview.diagnostic.operationsPending": "存在待审批操作",
			"overview.diagnostic.unknown": "诊断信息",
			iciTitle: "代码智能",
			iciEmbeddingEndpoint: "Embedding 端点",
			iciEmbeddingHint: "经认证 Profile 调用，无需单独 key；修改请在 profile 的 cordis.patch.yml 或安装包 config 中配置 embeddingUrl。",
			iciGraphWorkspaces: "已构建图谱的工作区",
			iciExplainWorkspaces: "已生成业务解释的工作区",
			cliUpdate: "更新",
			cliUpdating: "进行中…",
			cliUpdated: "已更新",
			cliUpdateFailed: "更新失败",
			cliInstall: "一键安装 IMO CLI",
			cliInstalling: "安装中…",
			cliInstalled: "已安装",
			cliInstallFailed: "安装失败",
			cliInstallHint: "将配置 @insuremo registry（写入用户级 .npmrc）并全局安装 @insuremo/imo；全局安装可能需要数分钟。",
			cliInstallRetryHint: "@insuremo registry 配置可能已写入用户级 .npmrc；直接重试即可（幂等），无需先回退。",
			authSetDefault: "设为默认",
			authCliHint: "新增或登录 profile 请使用 imo auth login CLI",
			skillsToggle: "启用/停用",
			skillsCatalogTitle: "可安装 Skills",
			skillsCatalogSearch: "搜索",
			skillsCatalogSearchPlaceholder: "按名称、说明或类型筛选",
			skillsCatalogRefresh: "可用 Skills：刷新",
			skillsCatalogLoading: "正在读取可用 Skills…",
			skillsCatalogUnavailable: "单个 Skill 清单暂不可用；请点击“可用 Skills：刷新”后重试。",
			skillsCatalogEmpty: "当前没有可安装的单个 Skill；仍可选择场景。",
			skillsCatalogDescriptionFullStack: "完整 iComposer 开发工具包（设计、编码、部署、搜索与配置）",
			skillsCatalogDescriptionCodingLite: "轻量 iComposer 开发工具包（编码与部署）",
			skillsCatalogDescriptionApiDesign: "API 设计与研究工具包",
			skillsCatalogDescriptionUic: "UI Connector 开发工具包",
			skillsCatalogDescriptionAsk: "InsureMO 知识搜索工具包",
			skillsCatalogNoMatch: "没有匹配的 Skill 或场景。",
			skillsCatalogScenario: "场景",
			skillsCatalogSkill: "单个 Skill",
			skillsCatalogInstall: "安装",
			skillsCatalogInstalling: "安装中…",
			skillsCatalogDone: "Skill 已安装",
			skillsCatalogFailed: "Skill 安装失败",
			skillsScenarioLabel: "场景",
			skillsScenarioInstall: "Install",
			skillsScenarioInstalling: "Installing…",
			skillsScenarioDone: "场景已同步",
			skillsScenarioFailed: "场景同步失败",
			skillsInstallFirstHint: "选择场景并同步即可完成首次安装。",
			skillsUpdateAll: "Update",
			skillsUpdatingAll: "Updating…",
			skillsUpdateDone: "已更新",
			skillsUpdateFailed: "更新失败",
			skillsScopeHint: "更新仅拉取已安装的 Skill 来源；场景同步可安装或补齐场景成员。",
			skillsAdded: "新增",
			skillsUpdated: "更新",
			skillsRemoved: "移除",
			skillsRetryHint: "状态已变化，已刷新，请重试",
			errorNetwork: "无法连接",
			diagButton: "诊断",
			diagBusy: "正在生成诊断…",
			diagNoData: "暂无诊断数据：请先复现一次失败，再点击诊断。",
			diagPrefilled: "已打开安装诊断会话并预填：请选择模型后手动发送。",
			diagDraftOccupied: "诊断会话输入框已有内容，未覆盖；请用「复制诊断文本」后粘贴发送。",
			diagCopied: "诊断文本已复制：如输入框未预填，请粘贴后发送。",
			diagClipboardOnly: "未能打开诊断会话；诊断文本已复制，可粘贴到任意会话发送。",
			diagCopy: "复制诊断文本",
			diagCopyFlash: "已复制",
			diagActionFailed: "诊断生成失败",
			diagTitleImo: "IMO CLI安装/更新失败诊断",
			diagTitleSkill: "Skills安装/更新失败诊断",
			diagSceneLabel: "场景：",
			diagParenOpen: "（",
			diagParenClose: "）",
			diagOccurredAtLabel: "发生时间：",
			diagCommandsLabel: "执行的命令：",
			diagNoCommands: "（无已执行命令记录）",
			diagNotRun: "（未运行）",
			diagEmpty: "（空）",
			diagStdoutTruncated: "（stdout 已截断）",
			diagStderrTruncated: "（stderr 已截断）",
			diagErrorLabel: "错误：",
			diagEnvironmentLabel: "环境信息：",
			diagWorkspaceTitle: "安装诊断",
			diagClosing: "请分析失败原因并给出修复步骤。",
			diagOpImoInstall: "IMO CLI 一键安装",
			diagOpImoUpgrade: "IMO CLI 更新",
			diagOpSkillUpdate: "Skills 全量更新",
			diagOpSkillInstall: "Skills 安装",
			diagOpSkillInstallSource: "Skills 场景/来源安装"
		};
		const en$2 = {
			nav: "InsureMO",
			title: "InsureMO Overview",
			loading: "Loading InsureMO overview…",
			expand: "Expand",
			collapse: "Collapse",
			error: "Could not load the InsureMO overview",
			errorHint: "Check the IMO CLI configuration or try again.",
			refresh: "Refresh",
			yes: "Yes",
			no: "No",
			status: "InsureMO overview status",
			imoTitle: "IMO CLI",
			imoLoading: "Detecting the IMO CLI…",
			imoDetectFailed: "IMO CLI detection failed",
			imoUnavailable: "IMO CLI not detected",
			imoCurrent: "Current version",
			imoTarget: "Available version",
			imoUpToDate: "Up to date",
			imoUpdateAvailable: "Update available",
			authTitle: "Authentication",
			authColumn: "Profile",
			envColumn: "Environment",
			tenantColumn: "Tenant",
			validColumn: "Validity",
			authProfiles: "Profiles",
			authDefault: "Default profile",
			authNone: "None",
			authValid: "Valid",
			authInvalid: "Invalid",
			skillsTitle: "Skills",
			skillsInstalled: "Installed",
			skillsValid: "Valid",
			skillsEnabled: "Enabled",
			skillsDisabled: "Disabled",
			skillsNames: "Names",
			skillsNone: "None installed",
			skillsLoadingSlow: "Scanning skills inventory…",
			skillsDiagnosticsSummary: "Skills issues",
			skillsFormatInvalidCount: "Format issues",
			skillsPathIssueCount: "Path issues",
			skillsDiagnosticsVisible: "Only visible diagnostics are shown; total",
			skillsScanFailed: "Skills scan failed; individual Skill status is unavailable",
			skillsDiagnosticFormat: "Format issue: this source's Skill cannot load or provide context",
			skillsDiagnosticPath: "Path issue: this source's Skill cannot load or provide context",
			skillsDiagnosticSource: "Source",
			skillsDiagnosticReason: "Reason",
			skillsDiagnosticLine: "Line",
			skillsDiagnosticImpactUnavailable: "Context impact: this source's Skill cannot load or provide context",
			skillsDiagnosticImpactMaybe: "Context impact: this source's Skill may not load or provide context",
			skillsDiagnosticImpactDisabled: "Context impact: disabled; it is not entering a new context",
			skillsDisabledState: "Disabled",
			skillsReasonFrontmatterUnclosed: "Frontmatter is not closed",
			skillsReasonFrontmatterTooLarge: "Frontmatter exceeds the size limit",
			skillsReasonFrontmatterYaml: "Frontmatter YAML is invalid",
			skillsReasonFrontmatterRoot: "Frontmatter root type is invalid",
			skillsReasonFieldType: "A canonical field has an invalid type",
			skillsReasonFieldTooLarge: "A canonical field exceeds the size limit",
			skillsReasonFileTooLarge: "SKILL.md exceeds the size limit",
			skillsReasonPathOutside: "The path is outside the allowed root",
			skillsReasonMissingDirectory: "The Skill directory is missing",
			skillsReasonPathUnreadable: "The Skill path is unreadable",
			skillsReasonNotDirectory: "The Skill path is not a directory",
			skillsReasonManifestMissing: "SKILL.md is missing",
			skillsReasonManifestUnreadable: "SKILL.md is unreadable",
			skillsReasonUnknown: "An unclassified loading issue",
			operationsTitle: "Operations",
			operationsPending: "Pending approval",
			operationsApproved: "Approved",
			operationsRejected: "Rejected",
			operationsRecorded: "Recorded",
			operationsNone: "None",
			diagnosticsTitle: "Diagnostics",
			diagnosticsNone: "No diagnostics",
			roleSummary: "InsureMO health overview",
			"overview.diagnostic.cancelled": "Overview read was cancelled",
			"overview.diagnostic.imoUnavailable": "IMO CLI is unavailable",
			"overview.diagnostic.imoUpdateAvailable": "An IMO CLI update is available; upgrade on the CLI page",
			"overview.diagnostic.authUnavailable": "Authentication information is unavailable",
			"overview.diagnostic.authNoDefault": "No default authentication profile",
			"overview.diagnostic.skillsUnavailable": "Skills information is unavailable",
			"overview.diagnostic.skillsScanFailed": "Skills scan failed",
			"overview.diagnostic.skillsIncomplete": "The Skills inventory is incomplete",
			"overview.diagnostic.operationsPending": "Operations are pending approval",
			"overview.diagnostic.unknown": "Diagnostic information",
			iciTitle: "Code Intelligence",
			iciEmbeddingEndpoint: "Embedding endpoint",
			iciEmbeddingHint: "Called through the authenticated profile — no separate key. To change it, set embeddingUrl in the profile's cordis.patch.yml or the installed bundle config.",
			iciGraphWorkspaces: "Workspaces with a built graph",
			iciExplainWorkspaces: "Workspaces with generated explanations",
			cliUpdate: "Update",
			cliUpdating: "In progress…",
			cliUpdated: "Updated",
			cliUpdateFailed: "Update failed",
			cliInstall: "Install IMO CLI",
			cliInstalling: "Installing…",
			cliInstalled: "Installed",
			cliInstallFailed: "Install failed",
			cliInstallHint: "Configures the @insuremo registry (writes the user-level .npmrc) and installs @insuremo/imo globally; the global install may take a few minutes.",
			cliInstallRetryHint: "The @insuremo registry entry may already be in the user-level .npmrc; retrying is safe and idempotent — no rollback needed.",
			authSetDefault: "Set default",
			authCliHint: "Add or log in to profiles via the imo auth login CLI",
			skillsToggle: "Enable/disable",
			skillsCatalogTitle: "Available Skills",
			skillsCatalogSearch: "Search",
			skillsCatalogSearchPlaceholder: "Filter by name, description, or type",
			skillsCatalogRefresh: "Available Skills: refresh",
			skillsCatalogLoading: "Loading available Skills…",
			skillsCatalogUnavailable: "Individual Skill catalog unavailable; click “Available Skills: refresh” to retry.",
			skillsCatalogEmpty: "No individual Skills are currently available; scenarios remain selectable.",
			skillsCatalogDescriptionFullStack: "Complete iComposer toolkit for design, coding, deployment, search, and configuration",
			skillsCatalogDescriptionCodingLite: "Lightweight iComposer toolkit for coding and deployment",
			skillsCatalogDescriptionApiDesign: "API design and research toolkit",
			skillsCatalogDescriptionUic: "UI Connector development toolkit",
			skillsCatalogDescriptionAsk: "InsureMO knowledge-search toolkit",
			skillsCatalogNoMatch: "No matching Skill or scenario.",
			skillsCatalogScenario: "Scenario",
			skillsCatalogSkill: "Single Skill",
			skillsCatalogInstall: "Install",
			skillsCatalogInstalling: "Installing…",
			skillsCatalogDone: "Skill installed",
			skillsCatalogFailed: "Skill install failed",
			skillsScenarioLabel: "Scenario",
			skillsScenarioInstall: "Install",
			skillsScenarioInstalling: "Installing…",
			skillsScenarioDone: "Scenario synced",
			skillsScenarioFailed: "Scenario sync failed",
			skillsInstallFirstHint: "Pick a scenario and sync to install your first skills.",
			skillsUpdateAll: "Update",
			skillsUpdatingAll: "Updating…",
			skillsUpdateDone: "Updated",
			skillsUpdateFailed: "Update failed",
			skillsScopeHint: "Update only pulls already-installed sources; scenario sync can install or reconcile members.",
			skillsAdded: "Added",
			skillsUpdated: "Updated",
			skillsRemoved: "Removed",
			skillsRetryHint: "State changed; refreshed — please retry",
			errorNetwork: "Cannot connect",
			diagButton: "Diagnose",
			diagBusy: "Preparing diagnosis…",
			diagNoData: "No diagnosis captured yet: reproduce a failure first, then click Diagnose.",
			diagPrefilled: "Diagnosis session opened and prefilled: pick a model, then send manually.",
			diagDraftOccupied: "The diagnosis composer already had content — nothing was overwritten. Use “Copy diagnosis text” to copy and paste it.",
			diagCopied: "Diagnosis text copied: if the composer was not prefilled, paste and send.",
			diagClipboardOnly: "Could not open a diagnosis session; the text was copied — paste it into any session.",
			diagCopy: "Copy diagnosis text",
			diagCopyFlash: "Copied",
			diagActionFailed: "Could not prepare the diagnosis",
			diagTitleImo: "IMO CLI install/update failure diagnosis",
			diagTitleSkill: "Skills install/update failure diagnosis",
			diagSceneLabel: "Scenario: ",
			diagParenOpen: " (",
			diagParenClose: ")",
			diagOccurredAtLabel: "Occurred at: ",
			diagCommandsLabel: "Executed commands:",
			diagNoCommands: "(no executed commands recorded)",
			diagNotRun: "(not run)",
			diagEmpty: "(empty)",
			diagStdoutTruncated: "(stdout truncated)",
			diagStderrTruncated: "(stderr truncated)",
			diagErrorLabel: "Error: ",
			diagEnvironmentLabel: "Environment:",
			diagWorkspaceTitle: "Install Diagnostics",
			diagClosing: "Please analyze the cause of the failure and provide fix steps.",
			diagOpImoInstall: "IMO CLI one-click install",
			diagOpImoUpgrade: "IMO CLI update",
			diagOpSkillUpdate: "Skills full update",
			diagOpSkillInstall: "Skills install",
			diagOpSkillInstallSource: "Skills scenario/source install"
		};
		//#endregion
		//#region ../ui-insuremo-settings/src/client/index.ts
		/** Locale namespace contributed by the InsureMO settings card. */
		const NS$2 = "settings.insuremo";
		/** Settings uses the pure Workspace Controller and the UI navigation service. */
		const inject$3 = [
			"slots",
			"locale",
			"workspaces",
			"uiWorkspace"
		];
		/** Register the existing card as an independent Settings section and draft prefill. */
		function apply$3(ctx) {
			ctx.effect(() => ctx.locale.register(NS$2, {
				zh: zh$2,
				en: en$2
			}), "ui-insuremo-settings: dictionaries");
			registerDiagnosisPrefillSlot(ctx);
			const t = ctx.locale.bind(NS$2);
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "insuremo",
				locale: NS$2,
				order: 50,
				label: () => t("nav")
			}, function InsuremoCardWithRuntime(props) {
				const source = ctx;
				const diagnosisFaces = {
					workspaces: source.workspaces,
					uiWorkspace: source.uiWorkspace
				};
				return (0, react.createElement)(InsuremoCard, {
					...props,
					diagnosisFaces
				});
			}));
		}
		//#endregion
		//#region \0dsh-css:asset
		const css$10 = ".v-pSSq_bubble{z-index:60;background:var(--dsw-alias-bg-elevated,#1f2328);max-width:min(320px,100vw - 24px);color:var(--dsw-alias-label-primary,#fff);border:1px solid var(--dsw-alias-border-secondary,#ffffff29);pointer-events:none;white-space:normal;overflow-wrap:anywhere;border-radius:6px;padding:4px 8px;font-size:12px;line-height:1.35;position:fixed;box-shadow:0 4px 12px #0000003d}";
		const tagId$10 = "@icomposer/workbench/Tooltip.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$10) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$10;
			tag.textContent = css$10;
			document.head.appendChild(tag);
		}
		var Tooltip_module_css_default = { "bubble": "v-pSSq_bubble" };
		//#endregion
		//#region ../ui-insuremo-status/src/client/primitives/Tooltip.tsx
		/**
		* Plugin-owned Tooltip (TASK-168a). No Harness Client value imports: the
		* bubble is positioned with fixed coordinates and clamped to the viewport, so
		* an ancestor's `overflow: hidden` cannot clip it and no body portal (and thus
		* no extra `react-dom` use) is introduced.
		*
		* Behaviour: hover/focus triggers, delayed show with cancellation, Escape and
		* outside pointer dismissal, `role="tooltip"` + `aria-describedby`, and full
		* listener/timer cleanup on hide/unmount.
		*/
		const VIEWPORT_MARGIN = 12;
		const GAP$1 = 8;
		/** Show a small bubble for an anchor element (pointer and keyboard focus). */
		function Tooltip({ label, side = "right", delayMs = 0, children }) {
			const id = (0, react.useId)();
			const anchorRef = (0, react.useRef)(null);
			const bubbleRef = (0, react.useRef)(null);
			const timer = (0, react.useRef)(null);
			const [open, setOpen] = (0, react.useState)(false);
			const [position, setPosition] = (0, react.useState)(null);
			const cancelShow = (0, react.useCallback)(() => {
				if (timer.current === null) return;
				clearTimeout(timer.current);
				timer.current = null;
			}, []);
			const hide = (0, react.useCallback)(() => {
				cancelShow();
				setOpen(false);
				setPosition(null);
			}, [cancelShow]);
			const show = (0, react.useCallback)((delay) => {
				cancelShow();
				if (delay <= 0) {
					setOpen(true);
					return;
				}
				timer.current = setTimeout(() => {
					timer.current = null;
					setOpen(true);
				}, delay);
			}, [cancelShow]);
			(0, react.useEffect)(() => cancelShow, [cancelShow]);
			(0, react.useEffect)(() => {
				if (!open) return;
				const onKeyDown = (event) => {
					if (event.key === "Escape") hide();
				};
				document.addEventListener("keydown", onKeyDown);
				return () => document.removeEventListener("keydown", onKeyDown);
			}, [hide, open]);
			(0, react.useLayoutEffect)(() => {
				if (!open) return;
				const place = () => {
					const anchor = anchorRef.current;
					const bubble = bubbleRef.current;
					if (anchor === null || bubble === null) return;
					const rect = anchor.getBoundingClientRect();
					const width = bubble.offsetWidth;
					const height = bubble.offsetHeight;
					let nextSide = side;
					let left = side === "right" ? rect.right + GAP$1 : rect.left + rect.width / 2 - width / 2;
					let top = side === "right" ? rect.top + rect.height / 2 - height / 2 : side === "top" ? rect.top - GAP$1 - height : rect.bottom + GAP$1;
					const fitsBelow = rect.bottom + GAP$1 + height <= window.innerHeight - VIEWPORT_MARGIN;
					const fitsAbove = rect.top - GAP$1 - height >= VIEWPORT_MARGIN;
					if (nextSide === "bottom" && !fitsBelow && fitsAbove) nextSide = "top";
					else if (nextSide === "top" && !fitsAbove && fitsBelow) nextSide = "bottom";
					if (nextSide === "top") top = rect.top - GAP$1 - height;
					else if (nextSide === "bottom") top = rect.bottom + GAP$1;
					left = Math.min(Math.max(left, VIEWPORT_MARGIN), Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN));
					top = Math.min(Math.max(top, VIEWPORT_MARGIN), Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN));
					setPosition({
						left,
						top,
						side: nextSide
					});
				};
				place();
				window.addEventListener("scroll", place, true);
				window.addEventListener("resize", place);
				let observer = null;
				const bubble = bubbleRef.current;
				if (typeof ResizeObserver !== "undefined" && bubble !== null) {
					observer = new ResizeObserver(place);
					observer.observe(bubble);
				}
				return () => {
					observer?.disconnect();
					window.removeEventListener("scroll", place, true);
					window.removeEventListener("resize", place);
				};
			}, [open, side]);
			const childRef = children.ref;
			const mergedRef = (0, react.useCallback)((element) => {
				anchorRef.current = element;
				if (typeof childRef === "function") childRef(element);
				else if (childRef != null && typeof childRef === "object") childRef.current = element;
			}, [childRef]);
			const anchor = (0, react.cloneElement)(children, {
				ref: mergedRef,
				"aria-describedby": open ? id : void 0,
				onMouseEnter: (event) => {
					children.props.onMouseEnter?.(event);
					show(delayMs);
				},
				onMouseLeave: (event) => {
					children.props.onMouseLeave?.(event);
					hide();
				},
				onFocus: (event) => {
					children.props.onFocus?.(event);
					show(0);
				},
				onBlur: (event) => {
					children.props.onBlur?.(event);
					hide();
				},
				onClick: (event) => {
					children.props.onClick?.(event);
					hide();
				}
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [anchor, open ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				ref: bubbleRef,
				id,
				role: "tooltip",
				className: Tooltip_module_css_default.bubble,
				"data-side": position?.side ?? side,
				style: position === null ? {
					visibility: "hidden",
					left: 0,
					top: 0
				} : {
					left: position.left,
					top: position.top
				},
				children: typeof label === "function" ? label() : label
			}) : null] });
		}
		//#endregion
		//#region ../ui-insuremo-status/src/client/HealthGlyphs.tsx
		/**
		* Consistent 16×16 inline health glyphs (TASK-044 A). All three share the
		* same viewBox and stroke style, use `currentColor` so the CSS state tokens
		* (`--dsw-alias-state-*` / `--dsw-alias-label-*`) color them, and are never
		* opaque squares/dots.
		*/
		function baseProps() {
			return {
				width: "16",
				height: "16",
				viewBox: "0 0 16 16",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.3",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true"
			};
		}
		/** iComposer: rounded hexagonal ring with a lowercase "i" code mark. */
		function IcomposerGlyph(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				...baseProps(),
				className: props.className,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 1.7l5.3 3.05c.35.2.56.57.56.96v4.58c0 .4-.21.77-.56.96L8 14.3l-5.3-3.05C2.35 11.05 2.14 10.68 2.14 10.3V5.7c0-.4.21-.77.56-.96L8 1.7z" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 5.4v5" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 4.4h.01" })
				]
			});
		}
		/** Graph: three nodes with two connecting edges. */
		function GraphGlyph(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				...baseProps(),
				className: props.className,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "4",
						cy: "4",
						r: "1.5"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "12",
						cy: "4",
						r: "1.5"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "9.5",
						cy: "11.5",
						r: "1.5"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M5.2 4.9l1.5.8" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M10.6 5.2l1 .6" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M9 6.6 8.4 9.9" })
				]
			});
		}
		/** Intelligence: spark/orbit, not a plain dot. */
		function IntelligenceGlyph(props) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				...baseProps(),
				className: props.className,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ellipse", {
						cx: "8",
						cy: "8",
						rx: "5.6",
						ry: "3.4",
						transform: "rotate(-20 8 8)"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M8 1.2l1 2.2 2.2.9-2.2 1-1 2.2-1-2.2-2.2-1 2.2-.9z" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
						cx: "4.4",
						cy: "10.8",
						r: "1"
					})
				]
			});
		}
		//#endregion
		//#region \0dsh-css:asset
		const css$9 = ".NzCjtG_driver{display:none}.NzCjtG_rowIcons{flex:none;align-items:center;gap:4px;margin-left:auto;display:inline-flex}.NzCjtG_rowIcons .NzCjtG_icon{width:16px;height:16px;color:var(--dsw-alias-label-tertiary);border-radius:4px;flex:none;justify-content:center;align-items:center;display:inline-flex;position:relative}.NzCjtG_rowIcons .NzCjtG_icon svg{display:block}.NzCjtG_rowIcons .NzCjtG_icon:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:2px}.NzCjtG_rowIcons .NzCjtG_icon[data-state=detected]{color:var(--dsw-alias-brand-primary);background:color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent)}.NzCjtG_rowIcons .NzCjtG_icon[data-state=on]{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent)}.NzCjtG_rowIcons .NzCjtG_icon[data-state=off]{color:var(--dsw-alias-label-tertiary);opacity:.32}";
		const tagId$9 = "@icomposer/workbench/WorkspaceHealth.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$9) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$9;
			tag.textContent = css$9;
			document.head.appendChild(tag);
		}
		var WorkspaceHealth_module_css_default = {
			"driver": "NzCjtG_driver",
			"icon": "NzCjtG_icon",
			"rowIcons": "NzCjtG_rowIcons"
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/WorkspaceHealth.tsx
		const WORKSPACES_STATUS_URL = "/api/icomposer-workbench/insuremo/overview/workspaces/status";
		function parseWorkspaceHealthRows(value) {
			if (typeof value !== "object" || value === null) return null;
			const list = value.workspaces;
			if (!Array.isArray(list)) return null;
			const rows = [];
			for (const item of list.slice(0, 100)) {
				if (typeof item !== "object" || item === null) continue;
				const row = item;
				if (typeof row.workspaceId !== "string") continue;
				const state = row.autoBindState === "bound" || row.autoBindState === "pending" ? row.autoBindState : "none";
				rows.push({
					workspaceId: row.workspaceId,
					displayName: typeof row.displayName === "string" && row.displayName.length > 0 ? row.displayName : row.workspaceId,
					detected: row.detected === true,
					autoBindState: state,
					graphReady: row.graphReady === true,
					explainReady: row.explainReady === true
				});
			}
			return rows;
		}
		/** The plugin-owned marker attribute on an injected inline host. */
		const HOST_ATTR = "data-icomposer-workspace-health";
		function Glyphs(props) {
			if (!props.row.detected) return null;
			const iComposerLabel = props.t("health.iComposer");
			const graphLabel = props.row.graphReady ? props.t("health.graphReady") : props.t("health.graphNotReady");
			const explainLabel = props.row.explainReady ? props.t("health.explainReady") : props.t("health.explainNotReady");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: WorkspaceHealth_module_css_default.rowIcons,
				"data-icomposer-workspace-health-icons": "",
				onClick: (event) => event.stopPropagation(),
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Tooltip, {
						label: iComposerLabel,
						side: "top",
						delayMs: 400,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: WorkspaceHealth_module_css_default.icon,
							"data-state": "detected",
							role: "img",
							tabIndex: 0,
							"aria-label": iComposerLabel,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IcomposerGlyph, {})
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Tooltip, {
						label: graphLabel,
						side: "top",
						delayMs: 400,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: WorkspaceHealth_module_css_default.icon,
							"data-state": props.row.graphReady ? "on" : "off",
							role: "img",
							tabIndex: 0,
							"aria-label": graphLabel,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(GraphGlyph, {})
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Tooltip, {
						label: explainLabel,
						side: "top",
						delayMs: 400,
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: WorkspaceHealth_module_css_default.icon,
							"data-state": props.row.explainReady ? "on" : "off",
							role: "img",
							tabIndex: 0,
							"aria-label": explainLabel,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(IntelligenceGlyph, {})
						})
					})
				]
			});
		}
		/**
		* TASK-043 (A): the health strip rides the footer slot only as a hidden,
		* zero-size driver; the visible glyphs are injected INLINE into each native
		* Workspaces tree row (between the title text and the row actions) via a
		* MutationObserver + React portals. Cleanup is total: rows that disappear,
		* re-render, or rename lose their hosts; unmount removes every host.
		*/
		var WorkspaceHealth = class extends react.Component {
			state = { rows: [] };
			#controller;
			#timer;
			#observer;
			/** workspaceId → portal root mounted into that row's host element. */
			#ports = /* @__PURE__ */ new Map();
			#occurrenceCounter = /* @__PURE__ */ new Map();
			/** DOM row → workspace identity, retained across duplicate-title filters/reorders. */
			#rowIds = /* @__PURE__ */ new WeakMap();
			#driverRef = null;
			#mounted = false;
			componentDidMount() {
				this.#mounted = true;
				this.load();
				this.#timer = setInterval(() => void this.load(), 6e4);
				this.#observer = new MutationObserver(() => this.syncRows());
				if (this.#driverRef?.ownerDocument !== void 0) this.#observer.observe(this.#driverRef.ownerDocument.body, {
					childList: true,
					subtree: true
				});
				this.syncRows();
			}
			componentWillUnmount() {
				this.#mounted = false;
				this.#controller?.abort();
				if (this.#timer !== void 0) clearInterval(this.#timer);
				this.#observer?.disconnect();
				for (const id of [...this.#ports.keys()]) this.dropPort(id);
			}
			dropPort(id) {
				const port = this.#ports.get(id);
				if (port === void 0) return;
				port.root.unmount();
				port.host.remove();
				this.#ports.delete(id);
			}
			async load() {
				this.#controller?.abort();
				const controller = new AbortController();
				this.#controller = controller;
				try {
					const response = await fetch(WORKSPACES_STATUS_URL, {
						signal: controller.signal,
						headers: { Accept: "application/json" }
					});
					if (!response.ok) return;
					const rows = parseWorkspaceHealthRows(await response.json());
					if (rows !== null && !controller.signal.aborted) this.setState({ rows }, () => this.syncRows());
				} catch {}
			}
			syncRows() {
				if (!this.#mounted) return;
				const driver = this.#driverRef;
				if (driver === null) return;
				const doc = driver.ownerDocument;
				if (doc === void 0) return;
				const rowsInOrder = this.state.rows;
				const seenIds = /* @__PURE__ */ new Set();
				const treeitems = Array.from(doc.querySelectorAll("[role=\"treeitem\"][aria-expanded]"));
				for (const treeitem of treeitems) {
					const label = (treeitem.querySelector("[class*=\"projectText\"]")?.textContent ?? "").trim();
					if (label.length === 0) continue;
					const candidates = rowsInOrder.filter((candidate) => candidate.displayName === label);
					if (candidates.length === 0) continue;
					const occurrence = this.#occurrenceCounter.get(label) ?? 0;
					this.#occurrenceCounter.set(label, occurrence + 1);
					const existingHost = treeitem.querySelector(`[${HOST_ATTR}]`);
					const existingId = this.#rowIds.get(treeitem) ?? existingHost?.getAttribute("data-icomposer-workspace-id");
					const preserved = existingId === void 0 || existingId === null ? void 0 : candidates.find((candidate) => candidate.workspaceId === existingId);
					const available = candidates.filter((candidate) => !seenIds.has(candidate.workspaceId));
					const row = preserved !== void 0 && !seenIds.has(preserved.workspaceId) ? preserved : available[occurrence % Math.max(available.length, 1)];
					if (row === void 0) continue;
					const id = row.workspaceId;
					this.#rowIds.set(treeitem, id);
					if (!row.detected) {
						const staleId = existingHost?.getAttribute("data-icomposer-workspace-id");
						const stalePort = staleId === void 0 || staleId === null ? void 0 : this.#ports.get(staleId);
						if (staleId !== void 0 && staleId !== null && stalePort?.host === existingHost) this.dropPort(staleId);
						else existingHost?.remove();
						continue;
					}
					seenIds.add(id);
					const hostId = existingHost?.getAttribute("data-icomposer-workspace-id");
					if (hostId !== void 0 && hostId !== null && hostId !== id) {
						if (this.#ports.has(hostId)) this.dropPort(hostId);
						else existingHost?.remove();
					}
					let port = this.#ports.get(id);
					if (port !== void 0 && !port.host.isConnected) {
						this.dropPort(id);
						port = void 0;
					}
					if (port !== void 0 && port.host.parentElement !== treeitem) treeitem.appendChild(port.host);
					if (port === void 0 && treeitem.querySelector(`[${HOST_ATTR}]`) === null) {
						const host = doc.createElement("span");
						host.setAttribute(HOST_ATTR, "");
						host.setAttribute("data-icomposer-workspace-id", id);
						for (const type of [
							"click",
							"mousedown",
							"keydown"
						]) host.addEventListener(type, (event) => event.stopPropagation());
						const anchor = treeitem.querySelector("[class*=\"rowActions\"]") ?? treeitem.lastElementChild;
						if (anchor !== null && anchor.parentElement === treeitem) treeitem.insertBefore(host, anchor);
						else treeitem.appendChild(host);
						port = {
							host,
							root: (0, react_dom_client.createRoot)(host)
						};
						this.#ports.set(id, port);
					}
					if (port !== void 0) port.root.render(/* @__PURE__ */ (0, react_jsx_runtime.jsx)(Glyphs, {
						t: this.props.t,
						row
					}));
				}
				this.#occurrenceCounter.clear();
				for (const [id, port] of this.#ports.entries()) if (!seenIds.has(id) || !port.host.isConnected) this.dropPort(id);
			}
			render() {
				const { t } = this.props;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(react_jsx_runtime.Fragment, { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					ref: (element) => {
						this.#driverRef = element;
					},
					className: WorkspaceHealth_module_css_default.driver,
					role: "status",
					"aria-label": t("health.strip"),
					"data-icomposer-workspace-health-driver": ""
				}) });
			}
		};
		//#endregion
		//#region \0dsh-css:asset
		const css$8 = ".KV1jOa_button{font:inherit;cursor:pointer;color:var(--dsw-alias-label-primary,inherit);background:0 0;border:1px solid #0000;border-radius:8px;justify-content:center;align-items:center;gap:6px;transition:background-color .12s,border-color .12s;display:inline-flex}.KV1jOa_button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#6b6ff0);outline-offset:2px}.KV1jOa_button:disabled{cursor:not-allowed;opacity:.55}.KV1jOa_md{border-radius:12px;height:36px;padding:0 12px}.KV1jOa_sm{height:28px;padding:0 8px}.KV1jOa_ghost:hover:not(:disabled){background:var(--dsw-alias-bg-hover,#7f7f7f1f)}.KV1jOa_outline{border-color:var(--dsw-alias-border-secondary,#7f7f7f4d)}.KV1jOa_outline:hover:not(:disabled){background:var(--dsw-alias-bg-hover,#7f7f7f1f)}.KV1jOa_primary{background:var(--dsw-alias-button-primary-fill,#4f55d8);color:var(--dsw-alias-button-primary-label,#fff)}.KV1jOa_toolbar{border-radius:6px}.KV1jOa_icon{align-items:center;display:inline-flex}";
		const tagId$8 = "@icomposer/workbench/Button.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$8) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$8;
			tag.textContent = css$8;
			document.head.appendChild(tag);
		}
		var Button_module_css_default = {
			"button": "KV1jOa_button",
			"ghost": "KV1jOa_ghost",
			"icon": "KV1jOa_icon",
			"md": "KV1jOa_md",
			"outline": "KV1jOa_outline",
			"primary": "KV1jOa_primary",
			"sm": "KV1jOa_sm",
			"toolbar": "KV1jOa_toolbar"
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/primitives/Button.tsx
		/** Plugin-owned button atom (TASK-168a): no Harness Client value imports. */
		/** Token-styled button; always `type="button"` unless the caller overrides it. */
		const Button = (0, react.forwardRef)(function Button({ variant = "ghost", size = "md", icon, className, children, ...rest }, ref) {
			const classes = [
				Button_module_css_default.button,
				Button_module_css_default[variant],
				Button_module_css_default[size],
				className
			].filter((part) => typeof part === "string" && part.length > 0).join(" ");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
				...rest,
				ref,
				type: "button",
				className: classes,
				children: [icon != null && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: Button_module_css_default.icon,
					"aria-hidden": "true",
					children: icon
				}), children]
			});
		});
		//#endregion
		//#region ../ui-insuremo-status/src/client/actions.ts
		const ACTIONS_PREFIX = "/api/icomposer-workbench/insuremo/overview/actions";
		const OVERVIEW_URL = "/api/icomposer-workbench/insuremo/overview";
		async function postAction(action, body, signal) {
			try {
				const response = await fetch(`${ACTIONS_PREFIX}/${action}`, {
					method: "POST",
					credentials: "same-origin",
					headers: {
						"Content-Type": "application/json",
						"X-Workbench-Action": "1",
						Accept: "application/json"
					},
					body: JSON.stringify(body ?? {}),
					signal
				});
				if (!response.ok) {
					const payload = await response.json().catch(() => null);
					if (payload?.error !== void 0 && typeof payload.error.code === "string") return {
						ok: false,
						error: payload.error
					};
					return {
						ok: false,
						error: {
							code: "http-error",
							message: `HTTP ${response.status}`
						}
					};
				}
				const payload = await response.json();
				if (payload?.ok === true && payload.result !== void 0) return {
					ok: true,
					result: payload.result
				};
				if (payload?.ok === false && payload.error !== void 0) return {
					ok: false,
					error: payload.error
				};
				return {
					ok: false,
					error: {
						code: "parse-error",
						message: "unexpected response"
					}
				};
			} catch {
				return {
					ok: false,
					error: {
						code: "network",
						message: "network-unavailable"
					}
				};
			}
		}
		//#endregion
		//#region ../ui-insuremo-status/src/client/current-workspace.ts
		/**
		* Pick the Session whose workspace is current: the on-screen Session when the
		* right sidebar names one, otherwise the main-view selection.
		*/
		function resolveCurrentSession(onScreen, sessions) {
			if (onScreen !== void 0) return onScreen;
			if (sessions === void 0) return void 0;
			for (const [key, row] of Object.entries(sessions.byId)) if ((row.retainedBy?.mainView ?? 0) > 0) return row.id ?? key;
		}
		/**
		* Resolve the current workspace, or the reason there is not one yet. A Session
		* outside every workspace stays `global` — the deliberately ungrouped key.
		*/
		function resolveCurrentWorkspace(onScreen, sessions, workspaces) {
			const sessionId = resolveCurrentSession(onScreen, sessions);
			if (sessionId === void 0) return { kind: "global" };
			if (workspaces.phase !== "ready") return { kind: "unavailable" };
			const item = workspaces.items.find((row) => row.sessionIds.includes(sessionId));
			if (item === void 0) return { kind: "global" };
			return {
				kind: "workspace",
				sessionId,
				workspaceId: item.workspaceId,
				canonicalPath: item.path
			};
		}
		/**
		* Derive the Picker's auth target. `onScreen` is the right sidebar's on-screen
		* Session, optional so legacy hosts and direct callers keep the main-view rule.
		*/
		function resolveProfileTarget(sessions, workspaces, onScreen) {
			const current = resolveCurrentWorkspace(onScreen, sessions, workspaces);
			if (current.kind !== "workspace") return { kind: current.kind };
			return {
				kind: "workspace",
				workspaceId: current.workspaceId,
				canonicalPath: current.canonicalPath
			};
		}
		/**
		* Mirror of the right sidebar's on-screen Session, delivered to the Picker
		* through its slot inject face. One per plugin fiber; `follow` swaps the seat
		* when the service appears and `dispose` restores the fallback.
		*/
		var CurrentWorkspaceSource = class {
			#session;
			#listeners = /* @__PURE__ */ new Set();
			#detach;
			subscribe = (listener) => {
				this.#listeners.add(listener);
				return () => {
					this.#listeners.delete(listener);
				};
			};
			getSnapshot = () => this.#session;
			/** Follow one seat snapshot; `undefined` clears it back to the fallback. */
			follow(source) {
				this.#detach?.();
				this.#detach = void 0;
				if (source === void 0) {
					this.#publish(void 0);
					return;
				}
				this.#detach = source.subscribe(() => {
					this.#publish(source.getSnapshot());
				});
				this.#publish(source.getSnapshot());
			}
			dispose() {
				this.#detach?.();
				this.#detach = void 0;
				this.#listeners.clear();
			}
			#publish(next) {
				if (this.#session === next) return;
				this.#session = next;
				for (const listener of this.#listeners) listener();
			}
		};
		//#endregion
		//#region \0dsh-css:asset
		const css$7 = ".C0Hq4G_trigger{width:100%;min-width:0;overflow:hidden}.C0Hq4G_trigger[data-wide=false]{border-radius:var(--dsw-radius-md);width:36px;height:36px;padding:0}.C0Hq4G_triggerContent{flex:auto;align-items:center;gap:7px;min-width:0;display:inline-flex;overflow:hidden}.C0Hq4G_trigger[data-wide=false] .C0Hq4G_triggerContent{flex:none;justify-content:center}.C0Hq4G_dot{background:var(--dsw-alias-state-warn-primary);border-radius:50%;flex:none;width:7px;height:7px}.C0Hq4G_label{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}.C0Hq4G_picker{flex-direction:column;flex:auto;gap:1px;min-width:0;padding:2px 0;display:flex}.C0Hq4G_overlayFrame{pointer-events:none;position:absolute;inset:0}.C0Hq4G_railPanel{pointer-events:auto;z-index:100;box-sizing:border-box;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);width:260px;max-width:calc(100% - 24px);max-height:min(420px,100% - 24px);box-shadow:var(--dsw-elevation-prominent);flex-direction:column;gap:1px;padding:4px;display:flex;position:absolute;overflow:auto}.C0Hq4G_railPanel:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}.C0Hq4G_expandSidebarNotice{overflow-wrap:anywhere;width:36px;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:12px;display:block}.C0Hq4G_pickerHeader{width:100%;min-width:0;overflow:hidden}.C0Hq4G_closeMark{color:var(--dsw-alias-label-tertiary);flex:none;margin-left:auto;padding-left:6px}.C0Hq4G_list{flex-direction:column;gap:1px;margin:0;padding:0;list-style:none;display:flex}.C0Hq4G_groupLabel{color:var(--dsw-alias-label-tertiary);padding:6px 8px 3px;font-size:11px;line-height:15px;display:block}.C0Hq4G_row{box-sizing:border-box;border-radius:var(--dsw-radius-md);width:100%;min-height:30px;color:var(--dsw-alias-label-secondary);text-align:left;cursor:pointer;background:0 0;border:none;align-items:center;gap:6px;padding:4px 8px;font-size:13px;line-height:20px;display:flex;overflow:hidden}.C0Hq4G_row:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}.C0Hq4G_row:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}.C0Hq4G_row:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}.C0Hq4G_row:disabled{cursor:not-allowed;opacity:.4}.C0Hq4G_row[data-active=\"1\"]{color:var(--dsw-alias-label-primary)}.C0Hq4G_rowName{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}.C0Hq4G_rowMark{color:var(--dsw-alias-state-success-primary);flex:none;margin-left:auto}.C0Hq4G_hint{color:var(--dsw-alias-label-tertiary);margin:0;padding:4px 8px;font-size:12px;line-height:18px}.C0Hq4G_error{color:var(--dsw-alias-state-error-primary);padding:4px 8px;font-size:12px;line-height:18px}";
		const tagId$7 = "@icomposer/workbench/ProfilePicker.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$7) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$7;
			tag.textContent = css$7;
			document.head.appendChild(tag);
		}
		var ProfilePicker_module_css_default = {
			"closeMark": "C0Hq4G_closeMark",
			"dot": "C0Hq4G_dot",
			"error": "C0Hq4G_error",
			"expandSidebarNotice": "C0Hq4G_expandSidebarNotice",
			"groupLabel": "C0Hq4G_groupLabel",
			"hint": "C0Hq4G_hint",
			"label": "C0Hq4G_label",
			"list": "C0Hq4G_list",
			"overlayFrame": "C0Hq4G_overlayFrame",
			"picker": "C0Hq4G_picker",
			"pickerHeader": "C0Hq4G_pickerHeader",
			"railPanel": "C0Hq4G_railPanel",
			"row": "C0Hq4G_row",
			"rowMark": "C0Hq4G_rowMark",
			"rowName": "C0Hq4G_rowName",
			"trigger": "C0Hq4G_trigger",
			"triggerContent": "C0Hq4G_triggerContent"
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/ProfilePicker.tsx
		function tooltipOf(profile, fallback) {
			const parts = [
				profile.env,
				profile.tenantCode,
				profile.account
			].filter((part) => typeof part === "string" && part.length > 0);
			return parts.length > 0 ? parts.join(" · ") : fallback;
		}
		/**
		* Row tooltip: the whole profile name *and* its metadata. A long name is only
		* ellipsized on screen, so the title is the one place the full value survives.
		*/
		function rowTitleOf(profile) {
			return [
				profile.name,
				profile.env,
				profile.tenantCode,
				profile.account
			].filter((part) => typeof part === "string" && part.length > 0).join(" · ");
		}
		function targetKey(target) {
			if (target.kind === "workspace") return `workspace:${target.workspaceId ?? ""}:${target.canonicalPath ?? ""}`;
			return target.kind;
		}
		function targetQuery(target) {
			if (target.kind !== "workspace" || target.workspaceId === void 0) return "";
			return `&workspaceId=${encodeURIComponent(target.workspaceId)}`;
		}
		function sourceRank(scope) {
			return scope === "workspace" ? 0 : scope === "global" ? 1 : 2;
		}
		function sourceScopeOf(item) {
			if (item.sourceScope === "workspace" || item.sourceScope === "global") return item.sourceScope;
			if (item.scope === "workspace" || item.scope === "global") return item.scope;
		}
		function mergeProfileRows(rows) {
			const byName = /* @__PURE__ */ new Map();
			for (const row of rows) {
				const previous = byName.get(row.name);
				if (previous === void 0 || sourceRank(row.sourceScope) < sourceRank(previous.sourceScope)) byName.set(row.name, row);
			}
			return [...byName.values()].sort((left, right) => sourceRank(left.sourceScope) - sourceRank(right.sourceScope) || left.name.localeCompare(right.name));
		}
		const noOverlaySubscription = (_listener) => () => {};
		const noOverlaySnapshot = () => false;
		const noSessionSnapshot = () => void 0;
		/**
		* Global slot wrapper: hooks are consumed here, while the stateful panel below
		* remains a class so the existing picker interaction and DOM stay stable.
		* Legacy direct callers without the injected face get the same safe fallback.
		*
		* `currentWorkspace` mirrors the right sidebar's on-screen Session, the same
		* identity the Release pane resolves, so a Picker selection lands on the key
		* Release reads. Without that face (a host with no right sidebar seat) the
		* wrapper keeps the main-view rule.
		*/
		function WorkspaceAwareProfilePicker(props) {
			const sessions = props.useSessions((state) => state);
			const workspaces = props.useWorkspaces((state) => state);
			const overlayAvailable = (0, react.useSyncExternalStore)(props.pickerOverlay?.subscribeAvailability ?? noOverlaySubscription, props.pickerOverlay?.getAvailable ?? noOverlaySnapshot, props.pickerOverlay?.getAvailable ?? noOverlaySnapshot);
			const onScreen = (0, react.useSyncExternalStore)(props.currentWorkspace?.subscribe ?? noOverlaySubscription, props.currentWorkspace?.getSnapshot ?? noSessionSnapshot, props.currentWorkspace?.getSnapshot ?? noSessionSnapshot);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(ProfilePicker, {
				...props,
				overlayAvailable,
				target: resolveProfileTarget(sessions, workspaces, onScreen)
			});
		}
		/** Sidebar Active Profile selector with workspace-scoped reads and selection. */
		var ProfilePicker = class extends react.Component {
			state = {
				phase: "collapsed",
				targetKey: targetKey(this.props.target ?? { kind: "global" })
			};
			#generation = 0;
			#controller;
			/** The rail trigger stays mounted while the floating panel is open, as its anchor. */
			triggerRef = (0, react.createRef)();
			/** Collapse the panel; also the single close path for the header, Esc, and outside clicks. */
			close = () => {
				this.props.pickerOverlay?.clear(this);
				this.cancelRequest();
				this.setState({
					phase: "collapsed",
					targetKey: targetKey(this.currentTarget()),
					profiles: this.state.profiles,
					activeName: this.state.activeName
				});
			};
			dismissRail = (restoreFocus) => {
				this.close();
				if (restoreFocus && this.triggerRef.current?.isConnected) this.triggerRef.current.focus();
			};
			syncOverlay() {
				const controller = this.props.pickerOverlay;
				if (controller === void 0) return;
				if (this.props.wide || this.state.phase !== "open") {
					controller.clear(this);
					return;
				}
				if (!this.props.overlayAvailable) return;
				controller.show({
					owner: this,
					anchorRef: this.triggerRef,
					label: this.props.t("picker.label"),
					content: this.renderPanel(false),
					onDismiss: this.dismissRail
				});
			}
			currentTarget() {
				return this.props.target ?? { kind: "global" };
			}
			componentDidMount() {
				this.warmActive(this.currentTarget());
			}
			componentDidUpdate(previousProps) {
				const previousKey = targetKey(previousProps.target ?? { kind: "global" });
				const nextKey = targetKey(this.currentTarget());
				if (previousProps.pickerOverlay !== this.props.pickerOverlay) previousProps.pickerOverlay?.clear(this);
				if (previousKey !== nextKey) {
					this.props.pickerOverlay?.clear(this);
					this.cancelRequest();
					this.setState({
						phase: "collapsed",
						targetKey: nextKey
					});
					this.warmActive(this.currentTarget());
					return;
				}
				if (!this.props.wide && this.state.phase === "open" && !this.props.overlayAvailable) {
					this.close();
					return;
				}
				this.syncOverlay();
			}
			componentWillUnmount() {
				this.props.pickerOverlay?.clear(this);
				this.cancelRequest();
			}
			cancelRequest() {
				this.#generation += 1;
				this.#controller?.abort();
				this.#controller = void 0;
			}
			beginRequest() {
				this.cancelRequest();
				const controller = new AbortController();
				this.#controller = controller;
				return {
					generation: this.#generation,
					signal: controller.signal,
					targetKey: targetKey(this.currentTarget())
				};
			}
			isCurrent(generation, key, signal) {
				return !signal.aborted && generation === this.#generation && key === targetKey(this.currentTarget()) && this.#controller?.signal === signal;
			}
			overviewUrl(target) {
				return `${OVERVIEW_URL}?fast=1${targetQuery(target)}`;
			}
			async waitBeforeRetry(signal) {
				await new Promise((resolve, reject) => {
					const timer = setTimeout(() => {
						signal.removeEventListener("abort", abort);
						resolve();
					}, 300);
					const abort = () => {
						clearTimeout(timer);
						reject(/* @__PURE__ */ new Error("cancelled"));
					};
					signal.addEventListener("abort", abort, { once: true });
				});
			}
			/** One retry after a short delay; aborts cleanly when target changes. */
			async fetchFastRetry(target, signal) {
				const first = await fetch(this.overviewUrl(target), {
					headers: { Accept: "application/json" },
					signal
				}).catch((error) => {
					if (signal.aborted) throw error;
				});
				if (first !== void 0 && first.ok) return first;
				await this.waitBeforeRetry(signal);
				const second = await fetch(this.overviewUrl(target), {
					headers: { Accept: "application/json" },
					signal
				}).catch((error) => {
					if (signal.aborted) throw error;
				});
				if (second !== void 0) return second;
				if (first !== void 0) return first;
				throw new Error("overview");
			}
			async warmActive(target) {
				if (target.kind === "unavailable") return;
				const request = this.beginRequest();
				try {
					const response = await this.fetchFastRetry(target, request.signal);
					if (!response.ok) return;
					const parsed = this.parseProfiles(await response.json());
					if (!this.isCurrent(request.generation, request.targetKey, request.signal)) return;
					if (this.state.phase === "collapsed" && this.state.targetKey === request.targetKey) this.setState({
						phase: "collapsed",
						targetKey: request.targetKey,
						profiles: parsed.profiles,
						activeName: parsed.activeName
					});
				} catch {} finally {
					if (this.#controller?.signal === request.signal) this.#controller = void 0;
				}
			}
			parseProfiles(payload) {
				if (typeof payload !== "object" || payload === null) throw new Error("shape");
				const auth = payload.auth;
				if (typeof auth !== "object" || auth === null) throw new Error("shape");
				const raw = auth.profiles;
				if (!Array.isArray(raw)) throw new Error("shape");
				const profiles = mergeProfileRows(raw.map((item) => typeof item === "object" && item !== null ? item : null).filter((item) => item !== null && typeof item.name === "string").slice(0, 100).map((item) => ({
					name: String(item.name),
					env: typeof item.env === "string" ? item.env : void 0,
					tenantCode: typeof item.tenantCode === "string" ? item.tenantCode : void 0,
					account: typeof item.account === "string" ? item.account : void 0,
					sourceScope: sourceScopeOf(item),
					isActive: item.isActive === true
				})));
				const authRecord = auth;
				return {
					profiles,
					activeName: typeof authRecord.activeProfileName === "string" ? authRecord.activeProfileName : void 0
				};
			}
			async open() {
				if (this.state.phase === "open") return;
				const target = this.currentTarget();
				const key = targetKey(target);
				const previous = this.state.activeName;
				if (target.kind === "unavailable") {
					this.setState({
						phase: "open",
						targetKey: key,
						profiles: [],
						activeName: previous,
						busy: false,
						error: "workspace"
					});
					return;
				}
				const request = this.beginRequest();
				this.setState({
					phase: "open",
					targetKey: key,
					profiles: [],
					activeName: previous,
					busy: true
				});
				try {
					const response = await this.fetchFastRetry(target, request.signal);
					if (!response.ok) throw new Error("overview");
					const parsed = this.parseProfiles(await response.json());
					if (!this.isCurrent(request.generation, request.targetKey, request.signal)) return;
					this.setState({
						phase: "open",
						targetKey: request.targetKey,
						profiles: parsed.profiles,
						activeName: parsed.activeName,
						busy: false
					});
				} catch {
					if (!this.isCurrent(request.generation, request.targetKey, request.signal)) return;
					this.setState((prev) => prev.phase === "open" ? {
						...prev,
						busy: false,
						error: "network"
					} : prev);
				} finally {
					if (this.#controller?.signal === request.signal) this.#controller = void 0;
				}
			}
			async pick(name) {
				if (this.state.phase !== "open" || this.state.busy) return;
				const target = this.currentTarget();
				const key = targetKey(target);
				if (this.state.targetKey !== key || target.kind === "unavailable") return;
				const request = this.beginRequest();
				this.setState((prev) => prev.phase === "open" ? {
					...prev,
					busy: true,
					error: void 0
				} : prev);
				const body = target.kind === "workspace" && target.workspaceId !== void 0 ? {
					profile: name,
					workspaceId: target.workspaceId
				} : { profile: name };
				try {
					const outcome = await postAction("active-profile", body, request.signal);
					if (!this.isCurrent(request.generation, request.targetKey, request.signal)) return;
					if (outcome.ok) {
						let nextActive = name;
						let nextProfiles;
						try {
							const refreshed = await this.fetchFastRetry(target, request.signal);
							if (refreshed.ok) {
								const parsed = this.parseProfiles(await refreshed.json());
								if (!this.isCurrent(request.generation, request.targetKey, request.signal)) return;
								nextActive = parsed.activeName ?? name;
								nextProfiles = parsed.profiles;
							}
						} catch {}
						if (!this.isCurrent(request.generation, request.targetKey, request.signal)) return;
						this.setState((prev) => prev.phase === "open" ? {
							phase: "collapsed",
							targetKey: request.targetKey,
							profiles: nextProfiles ?? prev.profiles,
							activeName: nextActive
						} : prev, () => {
							if (!this.props.wide && this.triggerRef.current?.isConnected) this.triggerRef.current.focus();
						});
					} else {
						const error = outcome.error.code === "network" ? "network" : outcome.error.code;
						this.setState((prev) => prev.phase === "open" ? {
							...prev,
							busy: false,
							error
						} : prev);
					}
				} catch {
					if (!this.isCurrent(request.generation, request.targetKey, request.signal)) return;
					this.setState((prev) => prev.phase === "open" ? {
						...prev,
						busy: false,
						error: "network"
					} : prev);
				} finally {
					if (this.#controller?.signal === request.signal) this.#controller = void 0;
				}
			}
			errorText(error) {
				return error === "workspace" ? this.props.t("picker.workspaceUnavailable") : this.props.t("picker.error");
			}
			renderTrigger(open) {
				const { t, wide } = this.props;
				const current = this.state.activeName ?? "";
				const currentRow = this.state.profiles?.find((profile) => profile.name === current);
				const baseTitle = currentRow !== void 0 ? tooltipOf(currentRow, current) : current.length > 0 ? current : t("label");
				const needsSidebar = !wide && !this.props.overlayAvailable;
				const title = needsSidebar ? `${baseTitle} · ${t("picker.expandSidebar")}` : baseTitle;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
					ref: this.triggerRef,
					variant: "ghost",
					size: "sm",
					className: ProfilePicker_module_css_default.trigger,
					"data-wide": wide ? "true" : "false",
					"aria-haspopup": "listbox",
					"aria-expanded": open,
					title,
					"aria-label": `${current.length > 0 ? `${t("label")} · ${current}` : t("label")}${needsSidebar ? ` · ${t("picker.expandSidebar")}` : ""}`,
					onClick: () => {
						if (open) this.close();
						else if (needsSidebar) this.setState((prev) => prev.phase === "collapsed" ? {
							...prev,
							expandSidebarNotice: true
						} : prev);
						else this.open();
					},
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: ProfilePicker_module_css_default.triggerContent,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ProfilePicker_module_css_default.dot,
							"aria-hidden": "true"
						}), wide ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: ProfilePicker_module_css_default.label,
							children: current.length > 0 ? current : t("label")
						}) : null]
					})
				});
			}
			/**
			* Panel contents shared by both forms. `withHeader` is the wide-only row that
			* replaces the trigger there; the rail keeps the trigger mounted beside its
			* floating panel, so repeating that header would duplicate the same label
			* and the same close affordance (and cost the keyboard one stop before the
			* first profile). Esc, an outside pointer, and the trigger itself all close.
			*/
			renderPanel(withHeader) {
				const { t } = this.props;
				const state = this.state;
				if (state.phase !== "open") return null;
				let lastScope;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					withHeader ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Button, {
						variant: "ghost",
						size: "sm",
						className: ProfilePicker_module_css_default.pickerHeader,
						onClick: this.close,
						"aria-label": t("picker.close"),
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
							className: ProfilePicker_module_css_default.triggerContent,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: ProfilePicker_module_css_default.dot,
									"aria-hidden": "true"
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: ProfilePicker_module_css_default.label,
									children: t("picker.label")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: ProfilePicker_module_css_default.closeMark,
									"aria-hidden": "true",
									children: "×"
								})
							]
						})
					}) : null,
					state.busy && state.profiles.length === 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ProfilePicker_module_css_default.hint,
						children: t("picker.loading")
					}) : null,
					state.profiles.length === 0 && !state.busy && state.error === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: ProfilePicker_module_css_default.hint,
						children: t("picker.empty")
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
						className: ProfilePicker_module_css_default.list,
						role: "listbox",
						"aria-label": t("picker.label"),
						children: state.profiles.map((profile) => {
							const heading = profile.sourceScope !== void 0 && profile.sourceScope !== lastScope;
							lastScope = profile.sourceScope;
							const selected = profile.name === state.activeName || state.activeName === void 0 && profile.isActive === true;
							return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", { children: [heading ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								role: "presentation",
								className: ProfilePicker_module_css_default.groupLabel,
								children: profile.sourceScope === "workspace" ? t("picker.project") : t("picker.global")
							}) : null, /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								role: "option",
								"aria-selected": selected,
								disabled: state.busy,
								title: rowTitleOf(profile),
								"data-active": selected ? "1" : void 0,
								"data-source-scope": profile.sourceScope,
								onClick: () => void this.pick(profile.name),
								className: ProfilePicker_module_css_default.row,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: ProfilePicker_module_css_default.rowName,
									children: profile.name
								}), selected ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
									className: ProfilePicker_module_css_default.rowMark,
									"aria-hidden": "true",
									children: "✓"
								}) : null]
							})] }, profile.name);
						})
					}),
					state.error !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						role: "alert",
						className: ProfilePicker_module_css_default.error,
						children: this.errorText(state.error)
					}) : null
				] });
			}
			render() {
				const open = this.state.phase === "open";
				if (!this.props.wide) return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [this.renderTrigger(open), !this.props.overlayAvailable && this.state.phase === "collapsed" && this.state.expandSidebarNotice ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: ProfilePicker_module_css_default.expandSidebarNotice,
					role: "status",
					children: this.props.t("picker.expandSidebar")
				}) : null] });
				if (!open) return this.renderTrigger(false);
				return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: ProfilePicker_module_css_default.picker,
					role: "group",
					"aria-label": this.props.t("picker.label"),
					children: this.renderPanel(true)
				});
			}
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/PickerOverlayController.ts
		/**
		* Per-client-apply bridge. Registration alone is not availability: the actual
		* overlay component must commit for the current declaration generation.
		* Snapshots have stable identity between changes for useSyncExternalStore.
		*/
		var PickerOverlayController = class {
			panelListeners = /* @__PURE__ */ new Set();
			availabilityListeners = /* @__PURE__ */ new Set();
			panel = null;
			generation = 0;
			declared = false;
			mounted = /* @__PURE__ */ new Map();
			disposed = false;
			getPanel = () => this.panel;
			getAvailable = () => !this.disposed && this.declared && [...this.mounted.values()].some((generation) => generation === this.generation);
			subscribePanel = (listener) => {
				this.panelListeners.add(listener);
				return () => {
					this.panelListeners.delete(listener);
				};
			};
			subscribeAvailability = (listener) => {
				this.availabilityListeners.add(listener);
				return () => {
					this.availabilityListeners.delete(listener);
				};
			};
			notify(listeners) {
				for (const listener of [...listeners]) listener();
			}
			/** Called only during the real slot's declaration lifetime. */
			declare() {
				if (this.disposed) return () => {};
				this.generation += 1;
				const generation = this.generation;
				this.declared = true;
				this.notify(this.availabilityListeners);
				let released = false;
				return () => {
					if (released || this.generation !== generation) return;
					released = true;
					this.declared = false;
					this.invalidatePanel();
					this.notify(this.availabilityListeners);
				};
			}
			/** Commit acknowledgement from the actual rendered overlay component. */
			mount() {
				if (this.disposed || !this.declared) return () => {};
				const token = {};
				const generation = this.generation;
				this.mounted.set(token, generation);
				this.notify(this.availabilityListeners);
				return () => {
					if (!this.mounted.delete(token)) return;
					if (this.generation === generation && !this.getAvailable()) this.invalidatePanel();
					this.notify(this.availabilityListeners);
				};
			}
			/** Replace only this apply's surface; a different owner is first dismissed. */
			show(panel) {
				if (!this.getAvailable()) return false;
				if (this.panel !== null && this.panel.owner !== panel.owner) this.invalidatePanel();
				this.panel = panel;
				this.notify(this.panelListeners);
				return true;
			}
			clear(owner) {
				if (this.panel?.owner !== owner) return;
				this.panel = null;
				this.notify(this.panelListeners);
			}
			invalidatePanel() {
				const panel = this.panel;
				if (panel === null) return;
				this.panel = null;
				this.notify(this.panelListeners);
				panel.onDismiss(false);
			}
			/** Plugin-fiber teardown cannot leave an active Picker or subscription. */
			dispose() {
				if (this.disposed) return;
				this.disposed = true;
				this.declared = false;
				this.invalidatePanel();
				this.notify(this.availabilityListeners);
				this.mounted.clear();
				this.panelListeners.clear();
				this.availabilityListeners.clear();
			}
		};
		//#endregion
		//#region \0dsh-css:asset
		const css$6 = ".vU0AOq_surface{border:1px solid var(--dsw-alias-border-secondary,#7f7f7f47);background:var(--dsw-alias-bg-elevated,#fff);max-height:min(420px,100vh - 48px);color:var(--dsw-alias-label-primary,inherit);border-radius:10px;flex-direction:column;display:flex;overflow:auto;box-shadow:0 10px 30px #0003}.vU0AOq_compact{border-radius:8px}";
		const tagId$6 = "@icomposer/workbench/MenuSurface.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$6) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$6;
			tag.textContent = css$6;
			document.head.appendChild(tag);
		}
		var MenuSurface_module_css_default = {
			"compact": "vU0AOq_compact",
			"surface": "vU0AOq_surface"
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/primitives/MenuSurface.tsx
		/** Plugin-owned menu surface (TASK-168a). No portal/backing: the caller owns placement. */
		/** Rounded menu material with optional compact geometry. */
		const MenuSurface = (0, react.forwardRef)(function MenuSurface({ compact = false, className, children, ...props }, ref) {
			const classes = [
				MenuSurface_module_css_default.surface,
				compact ? MenuSurface_module_css_default.compact : void 0,
				className
			].filter((part) => typeof part === "string" && part.length > 0).join(" ");
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				...props,
				ref,
				className: classes,
				children
			});
		});
		//#endregion
		//#region ../ui-insuremo-status/src/client/primitives/anchored-position.ts
		/**
		* Plugin-owned anchored placement: only the caller's anchor, panel and optional
		* overlay wrapper are measured. With a wrapper, client coordinates are
		* clamped to the visible frame and converted to wrapper-local CSS coordinates.
		*/
		/** Coordinates relative to the wrapper, or viewport coordinates without one. */
		function useAnchoredPosition(options) {
			const { open, anchorRef, panelRef, wrapperRef, onAnchorLost, side = "bottom", align = "start", gap, margin } = options;
			const [position, setPosition] = (0, react.useState)(null);
			(0, react.useLayoutEffect)(() => {
				if (!open) {
					setPosition(null);
					return;
				}
				let active = true;
				let lost = false;
				let frame = 0;
				const place = () => {
					if (!active) return;
					const anchor = anchorRef.current;
					if (anchor === null || onAnchorLost !== void 0 && !anchor.isConnected) {
						if (!lost && onAnchorLost !== void 0) {
							lost = true;
							onAnchorLost();
						}
						return;
					}
					const panel = panelRef.current;
					const wrapper = wrapperRef?.current;
					if (panel === null || wrapperRef !== void 0 && wrapper == null) return;
					const bounds = wrapper?.getBoundingClientRect();
					if (bounds !== void 0 && (bounds.width <= 0 || bounds.height <= 0)) return;
					const scaleX = bounds !== void 0 && wrapper && wrapper.offsetWidth > 0 ? bounds.width / wrapper.offsetWidth : 1;
					const scaleY = bounds !== void 0 && wrapper && wrapper.offsetHeight > 0 ? bounds.height / wrapper.offsetHeight : 1;
					const frameLeft = Math.max(0, bounds?.left ?? 0);
					const frameTop = Math.max(0, bounds?.top ?? 0);
					const frameRight = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth);
					const frameBottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight);
					if (frameRight <= frameLeft || frameBottom <= frameTop) return;
					const rect = anchor.getBoundingClientRect();
					const measuredPanel = panel.getBoundingClientRect();
					const maxWidth = Math.max(0, (frameRight - frameLeft - 2 * margin) / scaleX);
					const maxHeight = Math.max(0, Math.min(420, (frameBottom - frameTop - 2 * margin) / scaleY));
					const width = Math.min(measuredPanel.width || panel.offsetWidth * scaleX, maxWidth * scaleX);
					const height = Math.min(measuredPanel.height || panel.offsetHeight * scaleY, maxHeight * scaleY);
					let left = align === "end" ? rect.right - width : rect.left;
					let top = side === "top" ? rect.top - gap - height : rect.bottom + gap;
					if (width > 0) left = Math.min(Math.max(left, frameLeft + margin), Math.max(frameLeft + margin, frameRight - width - margin));
					if (height > 0) top = Math.min(Math.max(top, frameTop + margin), Math.max(frameTop + margin, frameBottom - height - margin));
					left = (left - (bounds?.left ?? 0)) / scaleX;
					top = (top - (bounds?.top ?? 0)) / scaleY;
					const next = wrapperRef === void 0 ? {
						left,
						top
					} : {
						left,
						top,
						maxWidth,
						maxHeight
					};
					setPosition((previous) => previous?.left === next.left && previous.top === next.top && previous.maxWidth === next.maxWidth && previous.maxHeight === next.maxHeight ? previous : next);
				};
				place();
				window.addEventListener("scroll", place, true);
				window.addEventListener("resize", place);
				let observer = null;
				if (typeof ResizeObserver !== "undefined") {
					observer = new ResizeObserver(place);
					if (panelRef.current !== null) observer.observe(panelRef.current);
					if (anchorRef.current !== null) observer.observe(anchorRef.current);
					if (wrapperRef?.current != null) observer.observe(wrapperRef.current);
				}
				const checkAnchor = () => {
					if (!active) return;
					if (anchorRef.current === null || !anchorRef.current.isConnected) {
						place();
						return;
					}
					frame = requestAnimationFrame(checkAnchor);
				};
				if (onAnchorLost !== void 0) frame = requestAnimationFrame(checkAnchor);
				return () => {
					active = false;
					if (frame !== 0) cancelAnimationFrame(frame);
					observer?.disconnect();
					window.removeEventListener("scroll", place, true);
					window.removeEventListener("resize", place);
				};
			}, [
				open,
				anchorRef,
				panelRef,
				wrapperRef,
				onAnchorLost,
				side,
				align,
				gap,
				margin
			]);
			return position;
		}
		//#endregion
		//#region ../ui-insuremo-status/src/client/primitives/dismiss.ts
		/** Plugin-owned dismissal (TASK-168a): outside pointer + Escape, with cleanup. */
		/**
		* Close an open surface when a pointerdown lands outside the root/portal, or
		* when Escape is pressed. Listeners detach with the effect.
		*/
		function useDismissOnOutsidePointer(root, open, onDismiss, portal) {
			(0, react.useEffect)(() => {
				if (!open) return;
				const onPointerDown = (event) => {
					if (event.target instanceof Node && root.current?.contains(event.target) !== true && portal?.current?.contains(event.target) !== true) onDismiss();
				};
				const onKeyDown = (event) => {
					if (event.key !== "Escape") return;
					event.preventDefault();
					onDismiss();
				};
				document.addEventListener("pointerdown", onPointerDown);
				document.addEventListener("keydown", onKeyDown);
				return () => {
					document.removeEventListener("pointerdown", onPointerDown);
					document.removeEventListener("keydown", onKeyDown);
				};
			}, [
				root,
				open,
				onDismiss,
				portal
			]);
		}
		//#endregion
		//#region ../ui-insuremo-status/src/client/PickerOverlay.tsx
		const GAP = 8;
		const MARGIN = 12;
		const MEASURE_STYLE = {
			visibility: "hidden",
			left: 0,
			top: 0
		};
		function RailPanel({ panel, wrapperRef }) {
			const panelRef = (0, react.useRef)(null);
			const anchorLost = (0, react.useCallback)(() => {
				panel.onDismiss(false);
			}, [panel.onDismiss]);
			const dismiss = (0, react.useCallback)(() => {
				panel.onDismiss(true);
			}, [panel.onDismiss]);
			const position = useAnchoredPosition({
				open: true,
				anchorRef: panel.anchorRef,
				panelRef,
				wrapperRef,
				onAnchorLost: anchorLost,
				side: "top",
				align: "start",
				gap: GAP,
				margin: MARGIN
			});
			useDismissOnOutsidePointer(panel.anchorRef, true, dismiss, panelRef);
			const focused = (0, react.useRef)(false);
			(0, react.useLayoutEffect)(() => {
				if (focused.current || position === null || panelRef.current === null) return;
				focused.current = true;
				panelRef.current.focus();
			}, [position]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)(MenuSurface, {
				ref: panelRef,
				compact: true,
				tabIndex: -1,
				role: "group",
				"aria-label": panel.label,
				"data-icomposer-picker-panel": "rail",
				className: ProfilePicker_module_css_default.railPanel,
				style: position === null ? MEASURE_STYLE : position,
				children: panel.content
			});
		}
		/** Stable slot component: acknowledgement occurs only after its wrapper commits. */
		function PickerOverlay({ pickerOverlay }) {
			const wrapperRef = (0, react.useRef)(null);
			const panel = (0, react.useSyncExternalStore)(pickerOverlay.subscribePanel, pickerOverlay.getPanel, pickerOverlay.getPanel);
			(0, react.useLayoutEffect)(() => {
				if (!wrapperRef.current?.isConnected) return;
				return pickerOverlay.mount();
			}, [pickerOverlay]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
				ref: wrapperRef,
				className: ProfilePicker_module_css_default.overlayFrame,
				style: { pointerEvents: "none" },
				"data-icomposer-picker-overlay": "",
				children: panel === null ? null : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(RailPanel, {
					panel,
					wrapperRef
				})
			});
		}
		//#endregion
		//#region \0dsh-css:asset
		const css$5 = ".d_oizW_root{align-items:center;gap:8px;min-width:0;display:inline-flex}.d_oizW_check{color:var(--dsw-alias-label-secondary);white-space:nowrap;align-items:center;gap:4px;font-size:12px;line-height:18px;display:inline-flex}.d_oizW_check input{margin:0}.d_oizW_input{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-base);width:180px;max-width:min(180px,30vw);height:26px;color:var(--dsw-alias-label-primary);font:inherit;padding:2px 8px;font-size:12px}.d_oizW_input:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-1px}.d_oizW_notice{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-elevated);max-width:min(420px,100vw - 32px);color:var(--dsw-alias-state-error-primary);pointer-events:auto;box-shadow:var(--dsw-elevation-prominent);padding:8px 12px;font-size:12px;line-height:18px;position:absolute;bottom:16px;right:16px}";
		const tagId$5 = "@icomposer/workbench/NewSessionTitle.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$5) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$5;
			tag.textContent = css$5;
			document.head.appendChild(tag);
		}
		var NewSessionTitle_module_css_default = {
			"check": "d_oizW_check",
			"input": "d_oizW_input",
			"notice": "d_oizW_notice",
			"root": "d_oizW_root"
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/NewSessionTitle.tsx
		/**
		* Per-apply staging controller. The hero component only stages a title while
		* the Session is blank; the controller applies it once the public Session list
		* reports blank=false (host accepted the first turn). It never renames on
		* component unmount, per keystroke, or after a failed prompt.
		*/
		var NewSessionTitleController = class {
			sessions;
			readRoster;
			#pending = /* @__PURE__ */ new Map();
			#applied = /* @__PURE__ */ new Set();
			#names = /* @__PURE__ */ new Map();
			#version = 0;
			#listeners = /* @__PURE__ */ new Set();
			#notice = null;
			#noticeSeq = 0;
			#noticeListeners = /* @__PURE__ */ new Set();
			#noticeTimer;
			#disposed = false;
			#unsubscribe;
			constructor(sessions, readRoster) {
				this.sessions = sessions;
				this.readRoster = readRoster;
				this.#unsubscribe = sessions.list.subscribe(() => {
					this.#apply();
				});
				this.#loadRoster();
			}
			/** Roster revision; the component subscribes so late names re-render. */
			getVersion = () => this.#version;
			subscribe = (listener) => {
				this.#listeners.add(listener);
				return () => {
					this.#listeners.delete(listener);
				};
			};
			/** Current failure notice, or null. */
			getNotice = () => this.#notice;
			subscribeNotice = (listener) => {
				this.#noticeListeners.add(listener);
				return () => {
					this.#noticeListeners.delete(listener);
				};
			};
			/** Public roster display name, falling back to the public preset id. */
			presetName(id) {
				return this.#names.get(id) ?? id;
			}
			/** Stage a title for this Session; an empty title clears the stage. */
			stage(sessionId, title) {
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
			clear(sessionId) {
				this.#pending.delete(sessionId);
			}
			/** Remove one displayed notice after its timer or an explicit dismissal. */
			dismissNotice(seq) {
				if (this.#notice?.seq !== seq) return;
				this.#notice = null;
				if (this.#noticeTimer !== void 0) clearTimeout(this.#noticeTimer);
				this.#noticeTimer = void 0;
				this.#notifyNotice();
			}
			dispose() {
				if (this.#disposed) return;
				this.#disposed = true;
				this.#unsubscribe?.();
				this.#unsubscribe = void 0;
				if (this.#noticeTimer !== void 0) clearTimeout(this.#noticeTimer);
				this.#noticeTimer = void 0;
				this.#pending.clear();
				this.#listeners.clear();
				this.#noticeListeners.clear();
			}
			async #loadRoster() {
				if (this.readRoster === void 0) return;
				try {
					const roster = await this.readRoster();
					if (this.#disposed || roster === void 0 || !roster.ok) return;
					for (const preset of roster.value.presets) this.#names.set(preset.id, preset.name ?? preset.id);
					this.#version += 1;
					for (const listener of [...this.#listeners]) listener();
				} catch {}
			}
			#apply() {
				if (this.#disposed) return;
				const byId = this.sessions.list.getSnapshot().byId;
				for (const sessionId of [...this.#applied]) if (byId[sessionId] === void 0) this.#applied.delete(sessionId);
				for (const [sessionId, title] of [...this.#pending]) {
					const summary = byId[sessionId];
					if (summary === void 0) {
						this.#pending.delete(sessionId);
						this.#applied.delete(sessionId);
						continue;
					}
					if (summary === void 0 || summary.blank !== false) continue;
					if (this.#applied.has(sessionId)) {
						this.#pending.delete(sessionId);
						continue;
					}
					const binding = this.sessions.binding(sessionId);
					if (binding === void 0) continue;
					this.#pending.delete(sessionId);
					this.#applied.add(sessionId);
					binding.session.rename(title).then((result) => {
						if (!result.ok) this.#showNotice(result.error?.message ?? "rename failed");
					}).catch((error) => {
						this.#showNotice(error instanceof Error ? error.message : String(error));
					});
				}
			}
			#showNotice(message) {
				if (this.#disposed) return;
				this.#notice = {
					message,
					seq: ++this.#noticeSeq
				};
				if (this.#noticeTimer !== void 0) clearTimeout(this.#noticeTimer);
				this.#noticeTimer = setTimeout(() => {
					if (this.#notice !== null) this.dismissNotice(this.#notice.seq);
				}, 6e3);
				this.#notifyNotice();
			}
			#notifyNotice() {
				for (const listener of [...this.#noticeListeners]) listener();
			}
		};
		/** Checkbox + title input in the official New Session options row. */
		function NewSessionTitle({ sessionId, useSessions, controller, t }) {
			(0, react.useSyncExternalStore)(controller.subscribe, controller.getVersion, controller.getVersion);
			const presetId = useSessions((state) => state.byId[sessionId]?.projectionValues?.agentPreset);
			const presetName = typeof presetId === "string" && presetId.length > 0 ? controller.presetName(presetId) : void 0;
			const [checked, setChecked] = (0, react.useState)(false);
			const [draft, setDraft] = (0, react.useState)("");
			const effective = draft.trim().length > 0 ? draft.trim() : presetName;
			(0, react.useEffect)(() => {
				if (!checked) {
					controller.clear(sessionId);
					return;
				}
				controller.stage(sessionId, effective ?? "");
			}, [
				checked,
				effective,
				sessionId,
				controller
			]);
			const toggle = (next) => {
				setChecked(next);
				if (!next) controller.clear(sessionId);
				else controller.stage(sessionId, effective ?? "");
			};
			const change = (value) => {
				setDraft(value);
				const next = value.trim().length > 0 ? value.trim() : presetName;
				if (checked) controller.stage(sessionId, next ?? "");
			};
			const label = t?.("newSession.titleCheckbox") ?? "Name this session";
			const placeholder = t?.("newSession.titlePlaceholder") ?? "Title (blank uses preset name)";
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: NewSessionTitle_module_css_default.root,
				"data-icomposer-new-session-title": "",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
					className: NewSessionTitle_module_css_default.check,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
						type: "checkbox",
						checked,
						onChange: (event) => {
							toggle(event.target.checked);
						},
						"aria-label": label
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: label })]
				}), checked ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
					className: NewSessionTitle_module_css_default.input,
					type: "text",
					value: draft,
					placeholder: presetName ?? placeholder,
					"aria-label": label,
					onChange: (event) => {
						change(event.target.value);
					}
				}) : null]
			});
		}
		/** Non-blocking failure notice; the original send is never intercepted. */
		function NewSessionTitleNotice({ controller, t }) {
			const notice = (0, react.useSyncExternalStore)(controller.subscribeNotice, controller.getNotice, controller.getNotice);
			if (notice === null) return null;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: NewSessionTitle_module_css_default.notice,
				role: "alert",
				"data-icomposer-new-session-title-notice": "",
				children: [t?.("newSession.titleRenameFailed") ?? "Session title could not be applied", notice.message.length > 0 ? `: ${notice.message}` : ""]
			});
		}
		//#endregion
		//#region ../ui-insuremo-status/assets/insuremo-globe.png
		var insuremo_globe_default = "./assets/insuremo-globe.png";
		//#endregion
		//#region ../ui-insuremo-status/assets/insuremo-wordmark-dark.png
		var insuremo_wordmark_dark_default = "./assets/insuremo-wordmark-dark.png";
		//#endregion
		//#region ../ui-insuremo-status/assets/insuremo-wordmark-light.png
		var insuremo_wordmark_light_default = "./assets/insuremo-wordmark-light.png";
		//#endregion
		//#region \0dsh-css:asset
		const css$4 = ".uF5hCW_wordmark{flex:none;width:99px;height:24px;display:block}.uF5hCW_wordmark img{object-fit:contain;image-rendering:auto;width:99px;height:24px;display:block}.uF5hCW_wordmarkDark{display:none!important}body[data-ds-dark-theme] .uF5hCW_wordmarkLight{display:none!important}body[data-ds-dark-theme] .uF5hCW_wordmarkDark{display:block!important}";
		const tagId$4 = "@icomposer/workbench/InsuremoBrand.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$4) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$4;
			tag.textContent = css$4;
			document.head.appendChild(tag);
		}
		var InsuremoBrand_module_css_default = {
			"wordmark": "uF5hCW_wordmark",
			"wordmarkDark": "uF5hCW_wordmarkDark",
			"wordmarkLight": "uF5hCW_wordmarkLight"
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/InsuremoBrand.tsx
		/** Same-origin brand assets served by the host-side brand-assets-server. */
		const BRAND_ASSET_URL = "/api/icomposer-workbench/ui/assets";
		const noopSubscribe = () => () => {};
		const alwaysFalse = () => false;
		/**
		* Per-apply brand signal shared by the mark and name slots through their real
		* inject faces. The name occupant (wide sidebar) marks itself mounted, so the
		* mark occupant stays empty and the wide row shows only the complete logo.
		* Without a mounted name (collapsed rail) the mark draws the standalone globe.
		*
		* Limitation: with more than one SidebarRoot at once, any mounted name hides
		* every mark from the same apply. The real App has one sidebar; this is
		* documented rather than solved with host DOM or outlet identity assumptions.
		*/
		var BrandSignal = class {
			#names = 0;
			#listeners = /* @__PURE__ */ new Set();
			getSnapshot = () => this.#names > 0;
			subscribe = (listener) => {
				this.#listeners.add(listener);
				return () => {
					this.#listeners.delete(listener);
				};
			};
			/** Called by the name occupant from a layout effect; returns its disposer. */
			mountName() {
				this.#names += 1;
				this.#emit();
				let live = true;
				return () => {
					if (!live) return;
					live = false;
					this.#names -= 1;
					this.#emit();
				};
			}
			/** Plugin-fiber teardown: no mounted name may outlive the apply. */
			dispose() {
				this.#names = 0;
				this.#emit();
				this.#listeners.clear();
			}
			#emit() {
				for (const listener of [...this.#listeners]) listener();
			}
		};
		/** The globe raster, scaled to the caller's square edge (65:62 source). */
		function Globe({ size }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
				src: `${BRAND_ASSET_URL}/insuremo-globe.png`,
				alt: "",
				width: size,
				height: Math.round(size * 62 / 65),
				decoding: "async",
				"data-emitted-brand-asset": insuremo_globe_default
			});
		}
		/**
		* `sidebar.brand.mark` occupant. It draws the standalone globe only while the
		* name occupant is not mounted (collapsed rail); in the wide row the complete
		* wordmark owns the identity and this slot stays empty. Legacy direct callers
		* without the shared signal keep the globe.
		*/
		function InsuremoBrandMark({ size = 24, brandSignal }) {
			const nameMounted = (0, react.useSyncExternalStore)(brandSignal?.subscribe ?? noopSubscribe, brandSignal?.getSnapshot ?? alwaysFalse, brandSignal?.getSnapshot ?? alwaysFalse);
			const [settled, setSettled] = (0, react.useState)(false);
			(0, react.useLayoutEffect)(() => {
				if (brandSignal === void 0 || nameMounted) {
					setSettled(false);
					return;
				}
				const timer = setTimeout(() => {
					setSettled(true);
				}, 0);
				return () => {
					clearTimeout(timer);
				};
			}, [brandSignal, nameMounted]);
			if (brandSignal === void 0 || settled && !nameMounted) return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				"data-icomposer-brand-mark": "",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Globe, { size })
			});
			return null;
		}
		/**
		* `conversation.hero.brand.mark` occupant: the blank-session hero fish slot is
		* a non-interactive span that never holds the wordmark, so it keeps the
		* standalone globe.
		*/
		function InsuremoHeroBrandMark({ size = 34 }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(Globe, { size }) });
		}
		/**
		* `sidebar.brand.name` occupant: the complete combined wordmark. It marks the
		* shared signal as mounted while it is rendered, which suppresses the mark
		* slot in the same wide row. Light/dark assets switch through local CSS.
		*/
		function InsuremoBrandName({ brandSignal }) {
			(0, react.useLayoutEffect)(() => brandSignal?.mountName(), [brandSignal]);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
				className: InsuremoBrand_module_css_default.wordmark,
				"data-icomposer-brand-asset": "wordmark",
				"data-emitted-brand-assets": `${insuremo_wordmark_light_default}|${insuremo_wordmark_dark_default}`,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
					className: InsuremoBrand_module_css_default.wordmarkLight,
					src: `${BRAND_ASSET_URL}/insuremo-wordmark-light.png`,
					alt: "",
					width: 312,
					height: 76,
					decoding: "async"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("img", {
					className: InsuremoBrand_module_css_default.wordmarkDark,
					src: `${BRAND_ASSET_URL}/insuremo-wordmark-dark.png`,
					alt: "",
					width: 312,
					height: 76,
					decoding: "async"
				})]
			});
		}
		//#endregion
		//#region ../ui-insuremo-status/src/client/locales.ts
		/** Copy for the InsureMO sidebar status + workspace health strip. */
		const zh$1 = {
			label: "InsureMO · 未配置",
			"health.strip": "工作区健康状态",
			"health.iComposer": "iComposer",
			"health.iComposerBound": "iComposer · 已关联",
			"health.iComposerPending": "iComposer · 待关联",
			"health.iComposerPendingHint": "已检测 iComposer 项目；本地 ICI 已可用，binding 仅用于远程写操作",
			"health.graphReady": "ICI Graph · 就绪",
			"health.graphNotReady": "ICI Graph · 未就绪",
			"health.explainReady": "ICI Explain · 就绪",
			"health.explainNotReady": "ICI Explain · 未就绪",
			"picker.label": "选择 Active Profile",
			"picker.close": "收起",
			"picker.loading": "加载中…",
			"picker.empty": "无可用 Profile",
			"picker.error": "无法连接",
			"picker.workspaceUnavailable": "当前工作区不可用",
			"picker.expandSidebar": "请手动展开侧栏后选择 Profile",
			"picker.project": "项目 Profile",
			"picker.global": "全局 Profile",
			"newSession.titleCheckbox": "命名新会话",
			"newSession.titlePlaceholder": "标题（留空使用 preset 名称）",
			"newSession.titleRenameFailed": "会话标题未能应用"
		};
		const en$1 = {
			label: "InsureMO · Not configured",
			"health.strip": "Workspace health",
			"health.iComposer": "iComposer",
			"health.iComposerBound": "iComposer · Bound",
			"health.iComposerPending": "iComposer · Pending",
			"health.iComposerPendingHint": "iComposer project detected; local ICI is ready. Binding is only required for remote write operations",
			"health.graphReady": "ICI Graph · Ready",
			"health.graphNotReady": "ICI Graph · Not ready",
			"health.explainReady": "ICI Explain · Ready",
			"health.explainNotReady": "ICI Explain · Not ready",
			"picker.label": "Select Active Profile",
			"picker.close": "Collapse",
			"picker.loading": "Loading…",
			"picker.empty": "No profiles available",
			"picker.error": "Cannot connect",
			"picker.workspaceUnavailable": "Workspace unavailable",
			"picker.expandSidebar": "Expand the sidebar manually to select a Profile",
			"picker.project": "Project Profiles",
			"picker.global": "Global Profiles",
			"newSession.titleCheckbox": "Name this session",
			"newSession.titlePlaceholder": "Title (blank uses preset name)",
			"newSession.titleRenameFailed": "Session title could not be applied"
		};
		//#endregion
		//#region ../ui-insuremo-status/src/client/index.ts
		/** Locale namespace contributed by the InsureMO sidebar status. */
		const NS$1 = "sidebar.insuremo";
		/** Services used by the client-side sidebar contribution. */
		const inject$2 = [
			"slots",
			"locale",
			"sessions"
		];
		/** Register the static localized status badge in the sidebar footer. */
		function apply$2(ctx) {
			const pickerOverlay = new PickerOverlayController();
			const currentWorkspace = new CurrentWorkspaceSource();
			const pickerFace = () => ({
				pickerOverlay,
				currentWorkspace
			});
			ctx.effect(() => () => {
				pickerOverlay.dispose();
			}, "ui-insuremo-status: picker controller");
			ctx.effect(() => () => {
				currentWorkspace.dispose();
			}, "ui-insuremo-status: current workspace source");
			const optionalInject = ctx.inject;
			if (typeof optionalInject === "function") optionalInject.call(ctx, ["sidebarRight"], (child) => {
				const seat = child.get("sidebarRight");
				currentWorkspace.follow(seat?.mounted);
				child.effect(() => () => {
					currentWorkspace.follow(void 0);
				}, "ui-insuremo-status: current workspace seat");
			});
			const brandSignal = new BrandSignal();
			const brandFace = () => ({ brandSignal });
			ctx.effect(() => () => {
				brandSignal.dispose();
			}, "ui-insuremo-status: brand signal");
			const newSessionTitle = new NewSessionTitleController(ctx.sessions, async () => {
				const remote = ctx.remote;
				if (remote?.agentPresets === void 0) return void 0;
				try {
					return await remote.agentPresets.list();
				} catch {
					return;
				}
			});
			ctx.effect(() => () => {
				newSessionTitle.dispose();
			}, "ui-insuremo-status: new session title");
			ctx.effect(() => ctx.locale.register(NS$1, {
				zh: zh$1,
				en: en$1
			}), "ui-insuremo-status: dictionaries");
			ctx.slots.inject("sidebar.brand.name", () => ctx.slots.inject("conversation.hero.brand.mark", function* () {
				yield ctx.slots.register({
					name: "sidebar.brand.mark",
					priority: -1,
					inject: brandFace
				}, InsuremoBrandMark);
				yield ctx.slots.register({
					name: "sidebar.brand.name",
					priority: -1,
					inject: brandFace
				}, InsuremoBrandName);
				yield ctx.slots.register({
					name: "conversation.hero.brand.mark",
					priority: -1
				}, InsuremoHeroBrandMark);
			}));
			const t = ctx.locale.bind(NS$1);
			ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
				name: "sidebar.footer.action",
				id: "insuremo-status",
				order: 10,
				locale: NS$1,
				label: () => t("label"),
				inject: pickerFace
			}, WorkspaceAwareProfilePicker));
			ctx.slots.inject("conversation.hero.options", () => ctx.slots.register({
				name: "conversation.hero.options",
				id: "insuremo-new-session-title",
				order: 10,
				locale: NS$1,
				inject: () => ({ controller: newSessionTitle })
			}, NewSessionTitle));
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "insuremo-new-session-title-notice",
				locale: NS$1,
				inject: () => ({ controller: newSessionTitle })
			}, NewSessionTitleNotice));
			ctx.slots.inject("shell.overlay", () => {
				const releaseDeclaration = pickerOverlay.declare();
				try {
					const unregister = ctx.slots.register({
						name: "shell.overlay",
						id: "insuremo-profile-picker",
						inject: pickerFace
					}, PickerOverlay);
					return () => {
						releaseDeclaration();
						unregister();
					};
				} catch (error) {
					releaseDeclaration();
					throw error;
				}
			});
			ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
				name: "sidebar.footer.action",
				id: "insuremo-workspace-health",
				order: 11,
				locale: NS$1,
				label: () => t("health.strip")
			}, WorkspaceHealth));
		}
		//#endregion
		//#region ../ui-workbench-jobs/src/client/primitives/icons.tsx
		/** Outline API glyph; decorative, sized by the caller. */
		function IconApiOutlineRegular({ size = 16, ...props }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				...props,
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.8",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": props["aria-hidden"] ?? true,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("rect", {
					x: "4",
					y: "4",
					width: "16",
					height: "16",
					rx: "3"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M9 9h6v6H9z" })]
			});
		}
		//#endregion
		//#region \0dsh-css:asset
		const css$3 = ".CRHfKq_dot{background:var(--dsw-alias-label-tertiary,#8a8f98);border-radius:50%;flex:none;display:inline-block}.CRHfKq_dot[data-state=done]{background:var(--dsw-alias-state-success-primary,#2f9e44)}.CRHfKq_dot[data-state=warning]{background:var(--dsw-alias-state-warning-primary,#e8a33d)}.CRHfKq_dot[data-state=error]{background:var(--dsw-alias-state-error-primary,#d64545)}.CRHfKq_dot[data-state=idle]{background:var(--dsw-alias-label-tertiary,#8a8f98)}.CRHfKq_spinner{flex:none;display:inline-block}.CRHfKq_spinnerTrack{fill:none;stroke:var(--dsw-alias-border-secondary,#7f7f7f59);stroke-width:2.5px}.CRHfKq_spinnerArc{fill:none;stroke:var(--dsw-alias-label-secondary,#6b7280);stroke-width:2.5px;stroke-linecap:round;stroke-dasharray:16 44;transform-origin:12px 12px;animation:1s linear infinite CRHfKq_spin}@keyframes CRHfKq_spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.CRHfKq_spinnerArc{animation:none}}";
		const tagId$3 = "@icomposer/workbench/StateDot.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$3) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$3;
			tag.textContent = css$3;
			document.head.appendChild(tag);
		}
		var StateDot_module_css_default = {
			"dot": "CRHfKq_dot",
			"spin": "CRHfKq_spin",
			"spinner": "CRHfKq_spinner",
			"spinnerArc": "CRHfKq_spinnerArc",
			"spinnerTrack": "CRHfKq_spinnerTrack"
		};
		//#endregion
		//#region ../ui-workbench-jobs/src/client/primitives/StateDot.tsx
		/** Plugin-owned state dot (TASK-168a): token colours plus a text/aria signal. */
		/**
		* Decorative dot; callers pair it with text (never colour alone). The
		* `data-state` attribute carries the semantic for styling and tests.
		*/
		function StateDot({ state, size, className }) {
			const edge = size ?? (state === "ongoing" ? 14 : 10);
			const classes = [StateDot_module_css_default.dot, className].filter((part) => typeof part === "string" && part.length > 0).join(" ");
			if (state === "ongoing") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("svg", {
				className: [StateDot_module_css_default.spinner, className].filter(Boolean).join(" "),
				"data-state": "ongoing",
				width: edge,
				height: edge,
				viewBox: "0 0 24 24",
				"aria-hidden": "true",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					className: StateDot_module_css_default.spinnerTrack,
					cx: "12",
					cy: "12",
					r: "9.5"
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("circle", {
					className: StateDot_module_css_default.spinnerArc,
					cx: "12",
					cy: "12",
					r: "9.5"
				})]
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
				className: classes,
				"data-state": state,
				style: {
					width: edge,
					height: edge
				},
				"aria-hidden": "true"
			});
		}
		//#endregion
		//#region \0dsh-css:asset
		const css$2 = ".ScmNCq_row{box-sizing:border-box;width:100%;min-height:36px;color:var(--dsw-alias-label-primary);border-radius:8px;align-items:center;gap:8px;padding:7px 12px;font-size:13px;line-height:20px;display:flex}.ScmNCq_row:hover{background:var(--dsw-alias-interactive-bg-hover)}.ScmNCq_icon{color:var(--dsw-alias-label-secondary);flex:none}.ScmNCq_kind{min-width:0;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;overflow:hidden}.ScmNCq_status{border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap;border-radius:999px;flex:none;margin-left:auto;padding:1px 6px;font-size:11px;line-height:16px}.ScmNCq_digest{max-width:180px;color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap;flex:none;overflow:hidden}";
		const tagId$2 = "@icomposer/workbench/JobNode.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$2) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$2;
			tag.textContent = css$2;
			document.head.appendChild(tag);
		}
		var JobNode_module_css_default = {
			"digest": "ScmNCq_digest",
			"icon": "ScmNCq_icon",
			"kind": "ScmNCq_kind",
			"row": "ScmNCq_row",
			"status": "ScmNCq_status"
		};
		//#endregion
		//#region ../ui-workbench-jobs/src/client/JobNode.tsx
		function dotState(status) {
			switch (status) {
				case "queued": return "warning";
				case "running": return "ongoing";
				case "done": return "done";
				case "failed": return "error";
			}
		}
		/** Render one read-only Workbench job row in the conversation flow. */
		function JobNode({ node, t }) {
			const data = node.data;
			const status = t(`status.${data.status}`);
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: JobNode_module_css_default.row,
				"data-job-id": data.jobId,
				"data-job-status": data.status,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(IconApiOutlineRegular, {
						className: JobNode_module_css_default.icon,
						size: 14,
						"aria-hidden": "true"
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: JobNode_module_css_default.kind,
						children: data.kindLabel
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
						className: JobNode_module_css_default.status,
						role: "status",
						"aria-label": status,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(StateDot, { state: dotState(data.status) }), status]
					}),
					data.progressDigest !== void 0 && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: JobNode_module_css_default.digest,
						children: data.progressDigest
					})
				]
			});
		}
		//#endregion
		//#region \0dsh-css:asset
		const css$1 = ".SUCU3W_card{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);width:100%;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3);border-radius:10px;padding:12px;font-size:13px}.SUCU3W_header{align-items:center;gap:8px;min-height:24px;display:flex}.SUCU3W_status{color:var(--dsw-alias-label-secondary);margin-left:auto;font-size:12px}.SUCU3W_summary,.SUCU3W_hint,.SUCU3W_consent,.SUCU3W_progress,.SUCU3W_done,.SUCU3W_error{margin:8px 0}.SUCU3W_hint{color:var(--dsw-alias-label-tertiary)}.SUCU3W_consent{color:var(--dsw-alias-label-secondary)}.SUCU3W_fieldset{border:1px solid var(--dsw-alias-border-l2);border-radius:6px;gap:6px;margin:8px 0;padding:8px;display:grid}.SUCU3W_fieldset legend{color:var(--dsw-alias-label-secondary)}.SUCU3W_selectedReference{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;margin:0}.SUCU3W_referenceActions{flex-wrap:wrap;gap:8px;display:flex}.SUCU3W_field{align-items:center;gap:8px;margin:8px 0;display:flex}.SUCU3W_field span{min-width:76px;color:var(--dsw-alias-label-secondary)}.SUCU3W_field select{min-width:150px;max-width:100%}.SUCU3W_actions{gap:8px;margin-top:10px;display:flex}.SUCU3W_actions button,.SUCU3W_referenceActions button,.SUCU3W_card>button{border:1px solid var(--dsw-alias-border-l2);min-height:28px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);cursor:pointer;border-radius:6px;padding:4px 12px}.SUCU3W_actions button:first-child{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-active)}button:disabled,select:disabled,input:disabled{cursor:not-allowed;opacity:.55}.SUCU3W_error,.SUCU3W_errorText{color:var(--dsw-alias-state-error-primary)}.SUCU3W_done{color:var(--dsw-alias-state-success-primary);overflow-wrap:anywhere}.SUCU3W_runMeta{color:var(--dsw-alias-label-tertiary);margin:4px 0;font-size:12px}.SUCU3W_session{cursor:pointer;user-select:all}.SUCU3W_batchJobRow{overflow-wrap:anywhere;margin:4px 0}.SUCU3W_scheduler{border:1px solid var(--dsw-alias-border-l2);border-radius:6px;gap:4px;margin:8px 0;padding:8px;display:grid}.SUCU3W_scheduler .SUCU3W_field{margin:0}.SUCU3W_scheduler input[type=number]{width:5.5em;min-width:0}.SUCU3W_jobLine{overflow-wrap:anywhere;flex-wrap:wrap;align-items:baseline;gap:4px;display:flex}.SUCU3W_jobName{overflow-wrap:anywhere;word-break:break-word}.SUCU3W_detailsToggle{border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border-radius:4px;margin-left:6px;padding:0 6px;font-size:12px}.SUCU3W_detailsBody{border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;margin:4px 0 6px 12px;padding:4px 8px;font-size:12px}.SUCU3W_detailsBody p{overflow-wrap:anywhere;word-break:break-word;margin:2px 0}.SUCU3W_path{overflow-wrap:anywhere;word-break:break-word}.SUCU3W_pagination{align-items:center;gap:8px;margin:6px 0;display:flex}.SUCU3W_pagination button{border:1px solid var(--dsw-alias-border-l2);min-height:24px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);cursor:pointer;border-radius:6px;padding:2px 10px}.SUCU3W_pagination span{color:var(--dsw-alias-label-tertiary);font-size:12px}.SUCU3W_batchStats{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;margin:4px 0;font-size:12px}";
		const tagId$1 = "@icomposer/workbench/IciExplainToolview.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$1) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId$1;
			tag.textContent = css$1;
			document.head.appendChild(tag);
		}
		var IciExplainToolview_module_css_default = {
			"actions": "SUCU3W_actions",
			"batchJobRow": "SUCU3W_batchJobRow",
			"batchStats": "SUCU3W_batchStats",
			"card": "SUCU3W_card",
			"consent": "SUCU3W_consent",
			"detailsBody": "SUCU3W_detailsBody",
			"detailsToggle": "SUCU3W_detailsToggle",
			"done": "SUCU3W_done",
			"error": "SUCU3W_error",
			"errorText": "SUCU3W_errorText",
			"field": "SUCU3W_field",
			"fieldset": "SUCU3W_fieldset",
			"header": "SUCU3W_header",
			"hint": "SUCU3W_hint",
			"jobLine": "SUCU3W_jobLine",
			"jobName": "SUCU3W_jobName",
			"pagination": "SUCU3W_pagination",
			"path": "SUCU3W_path",
			"progress": "SUCU3W_progress",
			"referenceActions": "SUCU3W_referenceActions",
			"runMeta": "SUCU3W_runMeta",
			"scheduler": "SUCU3W_scheduler",
			"selectedReference": "SUCU3W_selectedReference",
			"session": "SUCU3W_session",
			"status": "SUCU3W_status",
			"summary": "SUCU3W_summary"
		};
		//#endregion
		//#region ../ui-workbench-jobs/src/client/IciExplainToolview.tsx
		/** TASK-111: what the user asked for (one API / a list / a group / the whole workspace). */
		function selectorLabel(batch, t) {
			if (batch?.selector?.kind === void 0) return "";
			const label = batch?.selector?.label;
			return label === void 0 || label === "" ? t("explain.selectorLabel") : label;
		}
		function blockedTargetsOf(block) {
			const text = resultText(block);
			const rows = [];
			for (const line of text.split("\n")) {
				const match = /^blocked=job-active api=(\S+) old_job=([a-f0-9]{16}) status=(\S+) created=(\S+)$/.exec(line.trim());
				if (match === null) continue;
				rows.push({
					apiName: match[1],
					jobId: match[2],
					status: match[3],
					createdAt: match[4]
				});
			}
			return rows;
		}
		function blockedMoreOf(block) {
			const match = resultText(block).match(/\bblocked_more=(\d+)\b/);
			return match ? Number(match[1]) : 0;
		}
		/** TASK-114 (legacy-only): targets that belong to another task card. They are never cancellable here. */
		/** TASK-116: the selector this call was made with, so the host can re-resolve the blockers. */
		function selectorOf(block) {
			const args = callArgs(block);
			if (args === void 0) return void 0;
			if (typeof args.query === "string" && args.query.trim().length > 0) return {
				kind: "api",
				query: args.query
			};
			if (Array.isArray(args.queries) && args.queries.length >= 1 && args.queries.every((item) => typeof item === "string" && item.trim().length > 0)) return {
				kind: "queries",
				queries: args.queries
			};
			if (typeof args.group === "string" && args.group.trim().length > 0) return {
				kind: "group",
				group: args.group
			};
			if (args.all === true) return { kind: "all" };
		}
		function batchFailuresOf(value) {
			return Array.isArray(value) ? value.filter((row) => typeof row === "object" && row !== null) : [];
		}
		function memberConflictsOf(block) {
			const match = resultText(block).match(/\bmember_conflict=(\d+)\b/);
			return match ? Number(match[1]) : 0;
		}
		const PREFIX = "/api/icomposer-workbench/ici/explain";
		const PAGE_SIZE = 5;
		const CONCURRENCY_MIN = 1;
		const CONCURRENCY_MAX = 32;
		const MAX_POLL_FAILURES = 5;
		const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		const ACTIVE = /* @__PURE__ */ new Set([
			"awaiting-input",
			"scheduled",
			"confirmed",
			"running"
		]);
		const RUNNING = /* @__PURE__ */ new Set([
			"scheduled",
			"confirmed",
			"running"
		]);
		const RETRYABLE = /* @__PURE__ */ new Set([
			"failed",
			"cancelled",
			"interrupted"
		]);
		/** TASK-123: fallback budget for a Host that does not report one (the Host value always wins; 1 MiB default). */
		const MAX_PROMPT_BYTES = 1048576;
		const TEXT_EXTENSIONS = /* @__PURE__ */ new Set([
			".md",
			".txt",
			".json",
			".yaml",
			".yml",
			".csv",
			".log"
		]);
		function resultText(block) {
			return "kind" in block ? block.content.filter((item) => item.type === "text").map((item) => item.text ?? "").join("") : "";
		}
		function jobIdOf(block) {
			return resultText(block).match(/\bjob=([a-f0-9]{16})\b/)?.[1];
		}
		function batchIdOf(block) {
			return resultText(block).match(/\bbatch=([a-f0-9]{16})\b/)?.[1];
		}
		function defaultModelOf(block) {
			const match = resultText(block).match(/\bdefault=([^/\s]+)\/([^\s]+?)(?=(?:\.\s|[\s,;]|$))/);
			return match ? {
				provider: match[1],
				model: match[2]
			} : {};
		}
		/** Arguments of the call: the settled node backfills them, the running node still carries them. */
		function callArgs(block) {
			const raw = "kind" in block ? block.call?.argsRaw : block.argsRaw ?? block.call?.argsRaw;
			if (typeof raw !== "string" || raw === "") return void 0;
			try {
				const parsed = JSON.parse(raw);
				return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : void 0;
			} catch {
				return;
			}
		}
		/** TASK-111: every target this call declared, so the preparing card can list what it is preparing. */
		function declaredTargets(block) {
			const args = callArgs(block);
			if (args === void 0) return void 0;
			if (Array.isArray(args.queries)) {
				const queries = args.queries.filter((item) => typeof item === "string" && item.trim().length > 0);
				return queries.length > 0 ? queries : void 0;
			}
			return typeof args.query === "string" && args.query.trim().length > 0 ? [args.query] : void 0;
		}
		function declaredConcurrency(block) {
			const value = callArgs(block)?.concurrency;
			return typeof value === "number" && Number.isInteger(value) && value >= CONCURRENCY_MIN && value <= CONCURRENCY_MAX ? value : void 0;
		}
		/**
		* TASK-111: a settled call that produced no task card must say so. The Host synthesizes
		* an empty interrupted result when a turn is aborted, and a failed prepare carries only
		* an `icomposer tools error:` text, so both are detected here instead of leaving the card
		* in a permanent "preparing" state.
		*/
		function settledFailure(block) {
			if (!("kind" in block)) return void 0;
			const text = resultText(block);
			const parsed = text.match(/icomposer tools error:\s*([A-Za-z0-9._-]+)/)?.[1];
			const code = typeof block.error?.code === "string" && block.error.code.length > 0 ? block.error.code : parsed;
			if (code !== void 0) return code;
			if (block.isError === true) return "model-failed";
			if (text.trim() === "") return "interrupted";
		}
		function statusLabel(status, t) {
			return typeof t === "function" ? t(`status.${status}`) : status;
		}
		function sessionShort(sessionId) {
			return typeof sessionId === "string" && SESSION_RE.test(sessionId) ? sessionId.slice(0, 8) : "";
		}
		function formatTime(value) {
			if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return "";
			try {
				return new Date(value).toLocaleString(void 0, {
					month: "2-digit",
					day: "2-digit",
					hour: "2-digit",
					minute: "2-digit"
				});
			} catch {
				return "";
			}
		}
		function copySession(sessionId) {
			if (!sessionId) return;
			try {
				navigator.clipboard?.writeText(sessionId);
			} catch {}
		}
		/** TASK-123: MiB-scale values (the 1 MiB default budget) read better in MiB, not 1024.0 KiB. */
		function byteSize(value) {
			if (value >= 1048576) return `${(value / 1048576).toFixed(1)} MiB`;
			return `${(value / 1024).toFixed(value >= 1024 ? 1 : 0)} KiB`;
		}
		function validRelativePath(path) {
			return typeof path === "string" && path.length <= 512 && !path.startsWith("/") && !path.includes("\\") && !path.includes("\0") && !path.split("/").some((part) => part === ".." || part === ".") && !path.startsWith(".metadata/");
		}
		function validReferenceTarget(value) {
			if (typeof value !== "object" || value === null) return false;
			const target = value;
			if (Object.keys(target).length !== 2) return false;
			if (target.kind === "none") return target.path === "";
			if (!validRelativePath(target.path)) return false;
			if (target.kind === "directory") return true;
			if (target.kind !== "file") return false;
			const dot = target.path.lastIndexOf(".");
			return dot > 0 && TEXT_EXTENSIONS.has(target.path.slice(dot).toLowerCase());
		}
		function targetLabel(target, t) {
			return target.kind === "none" ? t("explain.noReference") : target.kind === "file" ? t("explain.referenceFile") : t("explain.referenceDirectory");
		}
		const NONE_REFERENCE = {
			path: "",
			kind: "none"
		};
		function targetPath(target, t) {
			return target.kind === "none" ? "—" : target.path || t("explain.workspaceRoot");
		}
		/**
		* TASK-121: map every code the workbench actions can answer with to actionable copy. The
		* picker wording is reserved for real picker/reference failures; anything else must never be
		* reported as "the native file picker failed to open" (a stale snapshot used to look like that).
		*/
		function errorLabel(code, t) {
			switch (code) {
				case "picker-cancelled": return t("explain.pickerCancel");
				case "picker-unavailable": return t("explain.pickerUnavailable");
				case "picker-failed": return t("explain.pickerFailed");
				case "picker-aborted": return t("explain.pickerAborted");
				case "reference-outside-workspace": return t("explain.referenceOutsideWorkspace");
				case "reference-symlink": return t("explain.referenceSymlink");
				case "reference-unsupported": return t("explain.referenceUnsupported");
				case "stale-snapshot": return t("explain.errorStaleSnapshot");
				case "prepare-invalidated": return t("explain.errorPrepareInvalid");
				case "source-changed":
				case "folder-changed": return t("explain.errorSourceChanged");
				case "revision-conflict": return t("explain.errorRevisionConflict");
				case "job-missing": return t("explain.errorJobMissing");
				case "storage-error": return t("explain.errorStorage");
				case "network": return t("explain.errorNetwork");
				case "no-targets":
				case "no-match":
				case "ambiguous-target": return t("explain.errorNoTargets");
				case "confirmation-invalid":
				case "invalid-input": return t("explain.errorInvalidInput");
				default: return t("explain.errorGeneric");
			}
		}
		/** TASK-121: the raw code is always echoed, so a failure can never be mis-attributed. */
		function errorText(code, t) {
			const label = errorLabel(code, t);
			return code === void 0 || code === "" ? label : `${label} · code=${code}`;
		}
		async function readJson(url, signal) {
			try {
				const response = await fetch(url, {
					signal,
					headers: { Accept: "application/json" }
				});
				if (response.status === 404) return { kind: "missing" };
				if (!response.ok) return { kind: "failed" };
				const body = await response.json();
				return body.ok === true && body.result !== void 0 ? {
					kind: "ok",
					value: body.result
				} : { kind: "failed" };
			} catch {
				return { kind: "failed" };
			}
		}
		async function getStatus(jobId, signal) {
			return readJson(`${PREFIX}/jobs/${jobId}/status`, signal);
		}
		async function getBatchStatus(batchId, page, signal) {
			return readJson(`${PREFIX}/batches/${batchId}/status?page=${page}&size=${PAGE_SIZE}`, signal);
		}
		async function postPath(path, body, signal) {
			try {
				const value = await (await fetch(path, {
					method: "POST",
					credentials: "same-origin",
					headers: {
						"Content-Type": "application/json",
						"X-Workbench-Action": "1",
						Accept: "application/json"
					},
					body: JSON.stringify(body),
					...signal === void 0 ? {} : { signal }
				})).json().catch(() => null);
				return value?.ok === true ? {
					ok: true,
					result: value.result
				} : {
					ok: false,
					code: value?.error?.code ?? "network"
				};
			} catch {
				return {
					ok: false,
					code: "network"
				};
			}
		}
		var IciExplainToolview = class extends react.Component {
			state;
			#controller;
			#poll;
			#pollKey;
			#initializedJob;
			#initializedBatch;
			/** TASK-111: consecutive failed status reads; a persisted gap stops the poll instead of hiding it. */
			#failures = 0;
			#capInitialized = false;
			#capEdited = false;
			/** Monotonic edit stamp: a reply that lands after a newer keystroke must not replace the draft. */
			#capEditStamp = 0;
			/** TASK-102 P2-03: card identity epoch + settings request ownership, so a late reply never lands on another card. */
			#epoch = 0;
			#settingsController;
			#defaults;
			constructor(props) {
				super(props);
				const jobId = jobIdOf(props.block);
				const batchId = batchIdOf(props.block);
				const defaults = defaultModelOf(props.block);
				this.#defaults = defaults;
				this.state = {
					jobId,
					batchId,
					referenceTarget: NONE_REFERENCE,
					provider: defaults.provider ?? "",
					model: defaults.model ?? "",
					notBefore: "",
					busy: false,
					page: 0,
					details: {},
					capDraft: "",
					capBusy: false,
					phase: "live",
					blockedDone: {},
					batchAttempt: 0,
					lastBatchSplit: void 0
				};
			}
			componentDidMount() {
				this.syncPolling();
			}
			componentDidUpdate(previousProps) {
				const previousJobId = jobIdOf(previousProps.block);
				const previousBatchId = batchIdOf(previousProps.block);
				const nextJobId = jobIdOf(this.props.block);
				const nextBatchId = batchIdOf(this.props.block);
				if (nextJobId !== previousJobId || nextBatchId !== previousBatchId) {
					this.#defaults = defaultModelOf(this.props.block);
					this.#initializedJob = void 0;
					this.#initializedBatch = void 0;
					this.#epoch += 1;
					this.#settingsController?.abort();
					this.#settingsController = void 0;
					this.#capInitialized = false;
					this.#capEdited = false;
					this.#failures = 0;
					this.setState({
						jobId: nextJobId,
						batchId: nextBatchId,
						snapshot: void 0,
						batchSnapshot: void 0,
						referenceTarget: NONE_REFERENCE,
						provider: this.#defaults.provider ?? "",
						model: this.#defaults.model ?? "",
						notBefore: "",
						busy: false,
						localError: void 0,
						page: 0,
						details: {},
						capDraft: "",
						capBusy: false,
						capError: void 0,
						capSaved: void 0,
						phase: "live",
						blockedConfirm: void 0,
						blockedBusy: void 0,
						blockedDone: {},
						batchConfirm: void 0,
						batchBusy: void 0,
						batchError: void 0,
						batchResult: void 0,
						batchAttempt: 0,
						lastBatchSplit: void 0
					}, this.syncPolling);
					return;
				}
				this.syncPolling();
			}
			componentWillUnmount() {
				this.#epoch += 1;
				this.#settingsController?.abort();
				this.#settingsController = void 0;
				this.stopPolling();
			}
			text(key) {
				return typeof this.props.t === "function" ? this.props.t(key) : key;
			}
			tpl(key, value) {
				const copy = this.text(key);
				return copy.includes("{}") ? copy.replace("{}", String(value)) : `${copy} ${value}`;
			}
			isActive() {
				if (this.state.phase !== "live") return false;
				if (this.state.batchId) return this.state.batchSnapshot?.jobs.some((job) => ACTIVE.has(job.status)) ?? true;
				return this.state.snapshot ? ACTIVE.has(this.state.snapshot.job.status) : true;
			}
			pollingKey() {
				return this.state.batchId ? `batch:${this.state.batchId}` : this.state.jobId ? `job:${this.state.jobId}` : void 0;
			}
			syncPolling = () => {
				const key = this.pollingKey();
				if (!key || !this.isActive()) {
					this.stopPolling();
					return;
				}
				if (this.#pollKey !== key) {
					this.stopPolling();
					this.#pollKey = key;
					this.refresh();
				}
				this.startPolling();
			};
			startPolling() {
				if (this.#poll !== void 0) return;
				this.#poll = setInterval(() => {
					if (this.isActive()) this.refresh();
				}, 1e3);
			}
			stopPolling() {
				if (this.#poll !== void 0) {
					clearInterval(this.#poll);
					this.#poll = void 0;
				}
				this.#pollKey = void 0;
				this.#controller?.abort();
				this.#controller = void 0;
			}
			beginRefresh(force = false) {
				if (this.#controller !== void 0 && !this.#controller.signal.aborted) {
					if (!force) return void 0;
					this.#controller.abort();
				}
				const controller = new AbortController();
				this.#controller = controller;
				return controller;
			}
			async refresh(force = false) {
				if (this.state.batchId) return this.refreshBatchStatus(force);
				return this.refreshJobStatus(force);
			}
			/** Mark a card that can no longer be read: a missing record and a silent Host are both terminal for polling. */
			degrade(phase) {
				this.stopPolling();
				if (this.state.phase !== phase) this.setState({ phase });
			}
			noteReadFailure(phase, resume) {
				this.#failures += 1;
				if (this.#failures >= MAX_POLL_FAILURES) this.degrade(phase);
				else if (resume) this.startPolling();
			}
			noteReadSuccess() {
				this.#failures = 0;
				if (this.state.phase !== "live") this.setState({ phase: "live" });
			}
			/** Manual re-check after a degraded card: clear the counters, resume the loop and refresh at once. */
			reconnect = () => {
				this.#failures = 0;
				this.setState({ phase: "live" }, () => {
					this.refresh(true);
					this.syncPolling();
				});
			};
			async refreshJobStatus(force = false) {
				const jobId = this.state.jobId;
				if (!jobId) return;
				const controller = this.beginRefresh(force);
				if (!controller) return;
				try {
					const outcome = await getStatus(jobId, controller.signal);
					if (controller.signal.aborted || this.state.jobId !== jobId) return;
					if (outcome.kind === "missing") {
						this.degrade("missing");
						return;
					}
					if (outcome.kind === "failed") {
						this.noteReadFailure("unreachable", false);
						return;
					}
					const next = outcome.value;
					this.noteReadSuccess();
					const first = this.#initializedJob !== jobId;
					this.#initializedJob = jobId;
					const capInit = this.initCapDraft(next.scheduler);
					this.setState((previous) => {
						const candidate = next.job.referenceTarget ?? next.referenceTarget;
						const selectedTarget = validReferenceTarget(candidate) ? candidate : typeof next.job.folderPath === "string" && next.job.folderPath !== "" && validReferenceTarget({
							path: next.job.folderPath,
							kind: "directory"
						}) ? {
							path: next.job.folderPath,
							kind: "directory"
						} : NONE_REFERENCE;
						const initialProvider = next.job.provider ?? (previous.provider || next.providers[0]?.id || "");
						const catalog = next.providers.find((item) => item.id === initialProvider)?.models ?? [];
						const initialModel = next.job.model ?? (catalog.some((item) => item.id === previous.model) ? previous.model : catalog[0]?.id ?? previous.model ?? "");
						return {
							...previous,
							...capInit,
							snapshot: next,
							...first ? {
								referenceTarget: selectedTarget,
								provider: initialProvider,
								model: initialModel,
								notBefore: next.job.notBefore ? new Date(next.job.notBefore).toISOString().slice(0, 16) : ""
							} : {}
						};
					});
				} finally {
					if (this.#controller === controller) this.#controller = void 0;
				}
			}
			async refreshBatchStatus(force = false) {
				const batchId = this.state.batchId;
				if (!batchId) return;
				const controller = this.beginRefresh(force);
				if (!controller) return;
				try {
					const outcome = await getBatchStatus(batchId, this.state.page + 1, controller.signal);
					if (controller.signal.aborted || this.state.batchId !== batchId) return;
					if (outcome.kind === "missing") {
						this.degrade("missing");
						return;
					}
					if (outcome.kind === "failed") {
						this.noteReadFailure("unreachable", false);
						return;
					}
					const next = outcome.value;
					this.noteReadSuccess();
					const first = this.#initializedBatch !== batchId;
					this.#initializedBatch = batchId;
					const capInit = this.initCapDraft(next.scheduler, next.batch.maxConcurrent);
					this.setState((previous) => {
						const seeded = previous.provider || this.#defaults.provider || "";
						const initialProvider = next.jobs.find((job) => job.provider)?.provider ?? (seeded || next.providers[0]?.id || "");
						const catalog = next.providers.find((item) => item.id === initialProvider)?.models ?? [];
						const initialModel = next.jobs.find((job) => job.provider === initialProvider && job.model)?.model ?? (catalog.some((item) => item.id === previous.model) ? previous.model : catalog[0]?.id ?? previous.model ?? "");
						return {
							...previous,
							...capInit,
							batchSnapshot: next,
							...first ? {
								provider: initialProvider,
								model: initialModel
							} : {}
						};
					});
				} finally {
					if (this.#controller === controller) this.#controller = void 0;
				}
			}
			chooseProvider(provider) {
				const model = (this.state.snapshot?.providers ?? this.state.batchSnapshot?.providers ?? []).find((item) => item.id === provider)?.models[0]?.id ?? (provider === this.#defaults.provider ? this.#defaults.model ?? "" : "");
				this.setState({
					provider,
					model
				});
			}
			async pickReference(kind) {
				const id = this.state.jobId ?? this.state.batchId;
				const scope = this.state.batchId ? "batches" : "jobs";
				if (!id || this.state.busy) return;
				this.setState({
					busy: true,
					localError: void 0
				});
				const outcome = await postPath(`${PREFIX}/${scope}/${id}/native-pick`, { kind });
				if (!outcome.ok) {
					this.setState({
						busy: false,
						...outcome.code === "picker-cancelled" ? { localError: void 0 } : { localError: outcome.code ?? "picker-failed" }
					});
					return;
				}
				const target = validReferenceTarget(outcome.result) ? outcome.result : void 0;
				if (!target) {
					this.setState({
						busy: false,
						localError: "picker-failed"
					});
					return;
				}
				this.setState({
					busy: false,
					referenceTarget: target,
					localError: void 0
				});
			}
			async confirm() {
				const { jobId, batchId, provider, model, referenceTarget, notBefore, snapshot, batchSnapshot } = this.state;
				const batchAwaiting = batchSnapshot?.jobs.filter((job) => job.status === "awaiting-input") ?? [];
				const budget = snapshot?.scheduler?.maxPromptBytes ?? batchSnapshot?.scheduler?.maxPromptBytes ?? MAX_PROMPT_BYTES;
				const overBudget = batchId ? batchAwaiting.filter((job) => (job.promptBaseBytes ?? 0) > budget) : [];
				const promptTooLarge = batchId ? batchAwaiting.length > 0 && overBudget.length === batchAwaiting.length : (snapshot?.summary.promptBaseBytes ?? snapshot?.summary.sourceBytes ?? 0) > budget;
				const id = jobId ?? batchId;
				if (!id || !provider || !model || promptTooLarge || (batchId ? !batchSnapshot : !snapshot)) return;
				this.setState({
					busy: true,
					localError: void 0
				});
				let when;
				try {
					when = notBefore ? new Date(notBefore).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
				} catch {
					this.setState({
						busy: false,
						localError: "confirmation-invalid"
					});
					return;
				}
				const outcome = await postPath(`${PREFIX}/${batchId ? "batches" : "jobs"}/${id}/confirm`, {
					provider,
					model,
					referenceTarget,
					docs: [],
					notBefore: when,
					consent: true
				});
				if (!outcome.ok) {
					this.setState({
						busy: false,
						localError: outcome.code
					});
					return;
				}
				if (batchId) {
					const skipped = Array.isArray(outcome.result?.skipped) ? outcome.result.skipped : [];
					const skippedMore = typeof outcome.result?.skippedMore === "number" ? outcome.result.skippedMore : 0;
					const scheduledIds = new Set((Array.isArray(outcome.result?.applied) ? outcome.result.applied : []).map((entry) => entry.jobId));
					this.setState((previous) => ({
						...previous,
						busy: false,
						lastBatchSplit: {
							scheduled: scheduledIds.size,
							skipped,
							skippedMore
						},
						batchSnapshot: previous.batchSnapshot ? {
							...previous.batchSnapshot,
							jobs: previous.batchSnapshot.jobs.map((job) => scheduledIds.has(job.jobId) && job.status === "awaiting-input" ? {
								...job,
								status: "scheduled",
								provider,
								model,
								notBefore: when
							} : job)
						} : void 0
					}));
				} else this.setState((previous) => ({
					...previous,
					busy: false,
					snapshot: previous.snapshot ? {
						...previous.snapshot,
						job: {
							...previous.snapshot.job,
							status: "scheduled",
							provider,
							model,
							folderPath: referenceTarget.path,
							referenceTarget,
							notBefore: outcome.result.notBefore
						}
					} : void 0
				}));
			}
			/**
			* TASK-114: cancel ONE blocking legacy job. The click is the user's explicit
			* authorization (the request carries the same-origin workbench action header) and the
			* card asks for confirmation first because the action cannot be undone. The task itself
			* is never re-issued automatically: the card only tells the user they may run it again.
			*/
			async cancelBlocked(jobId) {
				if (this.state.blockedBusy !== void 0) return;
				this.setState({
					blockedBusy: jobId,
					blockedConfirm: void 0
				});
				const outcome = await postPath(`${PREFIX}/jobs/${jobId}/cancel`, {});
				if (this.state.blockedBusy !== jobId) return;
				if (outcome.ok || outcome.result?.alreadyCancelled === true) {
					this.setState((previous) => ({
						...previous,
						blockedBusy: void 0,
						blockedDone: {
							...previous.blockedDone,
							[jobId]: "cancelled"
						}
					}));
					return;
				}
				const member = outcome.code === "task-member";
				const gone = outcome.code === "revision-conflict" || outcome.code === "job-missing";
				this.setState((previous) => ({
					...previous,
					blockedBusy: void 0,
					blockedDone: {
						...previous.blockedDone,
						[jobId]: member ? "member" : gone ? "gone" : "failed"
					}
				}));
			}
			/**
			* TASK-116: cancel every legacy blocker of this call's selector in ONE request. The host
			* re-resolves the selector against the current catalog/graph, so the scope shown here is
			* what the server recalculated — never a claim that it equals the original task list.
			*/
			async cancelBlockedBatch() {
				const selector = selectorOf(this.props.block);
				const workspaceId = callArgs(this.props.block)?.workspace_id;
				if (selector === void 0 || typeof workspaceId !== "string" || workspaceId === "" || this.state.batchBusy === true) return;
				this.setState({
					batchBusy: true,
					batchConfirm: void 0,
					batchError: void 0,
					batchAttempt: this.state.batchAttempt + 1
				});
				const outcome = await postPath(`${PREFIX}/blocked-cancel`, {
					workspace_id: workspaceId,
					selector
				});
				if (this.state.batchBusy !== true) return;
				if (!outcome.ok) {
					this.setState({
						batchBusy: false,
						batchError: outcome.code ?? "storage-error"
					});
					return;
				}
				const result = outcome.result ?? {};
				this.setState({
					batchBusy: false,
					batchError: void 0,
					batchResult: {
						requested: result.requested,
						cancelled: result.cancelled,
						alreadyCancelled: result.alreadyCancelled,
						failed: batchFailuresOf(result.failed),
						failedMore: typeof result.failedMore === "number" ? result.failedMore : 0,
						recomputedTargets: result.recomputedTargets,
						unresolved: result.unresolved
					}
				});
			}
			/** TASK-114: the failure surface for a task that is blocked by an earlier waiting card. */
			renderBlocked(t, failure, blockers, more, members) {
				const confirm = this.state.blockedConfirm;
				const total = blockers.length + more;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Card, {
					title: t("explain.title"),
					status: "failed",
					t,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.error,
							role: "alert",
							"data-testid": "ici-explain-prepare-failed",
							children: [
								t("explain.prepareFailed"),
								" · ",
								t("explain.errorCode"),
								" ",
								failure
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": "ici-explain-blocked-intro",
							children: t("explain.blockedIntro")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": "ici-explain-blockers",
							children: blockers.map((row) => {
								const done = this.state.blockedDone[row.jobId];
								return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
									className: IciExplainToolview_module_css_default.batchJobRow,
									"data-testid": `ici-explain-blocker-${row.jobId}`,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
										className: IciExplainToolview_module_css_default.jobLine,
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", {
												className: IciExplainToolview_module_css_default.jobName,
												children: row.apiName
											}),
											" · ",
											row.status,
											" · ",
											t("explain.blockedCreated"),
											" ",
											formatTime(row.createdAt) || row.createdAt,
											" · ",
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: row.jobId })
										]
									}), done === "cancelled" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: IciExplainToolview_module_css_default.done,
										role: "status",
										children: t("explain.blockedCancelled")
									}) : done === "member" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: IciExplainToolview_module_css_default.hint,
										role: "status",
										children: t("explain.memberConflictIntro")
									}) : done === "gone" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: IciExplainToolview_module_css_default.hint,
										role: "status",
										children: t("explain.blockedGone")
									}) : done === "failed" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: IciExplainToolview_module_css_default.error,
										role: "alert",
										children: t("explain.blockedCancelFailed")
									}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: IciExplainToolview_module_css_default.actions,
										children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
											type: "button",
											disabled: this.state.blockedBusy === row.jobId,
											onClick: () => this.setState({ blockedConfirm: row.jobId }),
											children: t("explain.blockedCancelAction")
										})
									})]
								}, row.jobId);
							})
						}),
						more > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: [
								t("explain.blockedMore"),
								" ",
								more
							]
						}) : null,
						total > 0 && selectorOf(this.props.block) !== void 0 && callArgs(this.props.block)?.workspace_id ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: IciExplainToolview_module_css_default.actions,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("button", {
								type: "button",
								disabled: this.state.batchBusy === true,
								"data-testid": "ici-explain-cancel-all",
								onClick: () => this.setState({ batchConfirm: true }),
								children: [
									t("explain.blockedCancelAll"),
									" (",
									total,
									")"
								]
							})
						}) : null,
						selectorOf(this.props.block) === void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: t("explain.blockedNoSelector")
						}) : null,
						this.state.batchConfirm === true ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: IciExplainToolview_module_css_default.fieldset,
							"data-testid": "ici-explain-cancel-all-confirm",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: IciExplainToolview_module_css_default.consent,
									role: "alert",
									children: this.tpl("explain.blockedBatchConfirmTitle", total)
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: IciExplainToolview_module_css_default.hint,
									children: t("explain.blockedBatchConfirmBody")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: IciExplainToolview_module_css_default.actions,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										disabled: this.state.batchBusy === true,
										onClick: () => void this.cancelBlockedBatch(),
										children: t("explain.blockedBatchConfirmYes")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => this.setState({ batchConfirm: void 0 }),
										children: t("explain.blockedBatchConfirmNo")
									})]
								})
							]
						}) : null,
						this.state.batchError !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.error,
							role: "alert",
							children: t("explain.blockedBatchFailed")
						}) : null,
						this.state.batchResult !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							"data-testid": "ici-explain-batch-result",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
									className: IciExplainToolview_module_css_default.hint,
									children: [
										t("explain.blockedBatchResultCancelled"),
										" ",
										this.state.batchResult.cancelled ?? 0,
										" · ",
										t("explain.blockedBatchResultAlready"),
										" ",
										this.state.batchResult.alreadyCancelled ?? 0,
										" · ",
										t("explain.blockedBatchResultFailed"),
										" ",
										(this.state.batchResult.failed?.length ?? 0) + (this.state.batchResult.failedMore ?? 0)
									]
								}),
								typeof this.state.batchResult.recomputedTargets === "number" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
									className: IciExplainToolview_module_css_default.hint,
									children: [this.tpl("explain.blockedBatchRecomputed", this.state.batchResult.recomputedTargets), this.state.batchResult.unresolved ? ` · ${this.tpl("explain.blockedBatchUnresolved", this.state.batchResult.unresolved)}` : ""]
								}) : null,
								(this.state.batchResult.failed ?? []).map((row) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
									className: IciExplainToolview_module_css_default.errorText,
									children: [
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: row.jobId ?? "—" }),
										" · ",
										row.apiName ?? "",
										" · ",
										row.code ?? ""
									]
								}, row.jobId ?? row.apiName ?? "failed")),
								(this.state.batchResult.failed?.length ?? 0) + (this.state.batchResult.failedMore ?? 0) > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
									className: IciExplainToolview_module_css_default.actions,
									children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										disabled: this.state.batchBusy === true,
										onClick: () => void this.cancelBlockedBatch(),
										children: t("explain.blockedBatchRetryRemaining")
									})
								}) : null
							]
						}) : null,
						members > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": "ici-explain-member-conflicts",
							children: [
								t("explain.memberConflictIntro"),
								" · ",
								members
							]
						}) : null,
						confirm !== void 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: IciExplainToolview_module_css_default.fieldset,
							"data-testid": "ici-explain-blocked-confirm",
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: IciExplainToolview_module_css_default.consent,
									role: "alert",
									children: t("explain.blockedConfirmTitle")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
									className: IciExplainToolview_module_css_default.hint,
									children: [
										t("explain.blockedConfirmBody"),
										": ",
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: blockers.find((row) => row.jobId === confirm)?.apiName ?? "" }),
										" · ",
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: confirm })
									]
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: IciExplainToolview_module_css_default.actions,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										disabled: this.state.blockedBusy !== void 0,
										onClick: () => void this.cancelBlocked(confirm),
										children: t("explain.blockedConfirmYes")
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										onClick: () => this.setState({ blockedConfirm: void 0 }),
										children: t("explain.blockedConfirmNo")
									})]
								})
							]
						}) : null,
						Object.values(this.state.blockedDone).some((state) => state === "cancelled") ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							role: "status",
							children: t("explain.blockedRetryHint")
						}) : null
					]
				});
			}
			async cancel() {
				const id = this.state.jobId ?? this.state.batchId;
				if (!id || this.state.busy) return;
				this.setState({ busy: true });
				const scope = this.state.batchId ? "batches" : "jobs";
				const outcome = await postPath(`${PREFIX}/${scope}/${id}/cancel`, {});
				if (!outcome.ok) {
					this.setState({
						busy: false,
						localError: outcome.code
					});
					return;
				}
				if (this.state.batchId) this.setState((previous) => ({
					...previous,
					busy: false,
					batchSnapshot: previous.batchSnapshot ? {
						...previous.batchSnapshot,
						jobs: previous.batchSnapshot.jobs.map((job) => ACTIVE.has(job.status) ? {
							...job,
							status: "cancelled"
						} : job)
					} : void 0
				}));
				else this.setState((previous) => ({
					...previous,
					busy: false,
					snapshot: previous.snapshot ? {
						...previous.snapshot,
						job: {
							...previous.snapshot.job,
							status: "cancelled"
						}
					} : void 0
				}));
			}
			async retry() {
				const id = this.state.jobId ?? this.state.batchId;
				if (!id || this.state.busy) return;
				this.setState({
					busy: true,
					localError: void 0
				});
				const scope = this.state.batchId ? "batches" : "jobs";
				const outcome = await postPath(`${PREFIX}/${scope}/${id}/retry`, {});
				if (!outcome.ok) {
					this.setState({
						busy: false,
						localError: outcome.code ?? "network"
					});
					return;
				}
				if (this.state.batchId) {
					this.setState({ busy: false }, () => {
						this.refresh(true);
					});
					return;
				}
				if (typeof outcome.result?.jobId !== "string") {
					this.setState({
						busy: false,
						localError: "network"
					});
					return;
				}
				this.#initializedJob = void 0;
				this.setState({
					busy: false,
					jobId: outcome.result.jobId,
					snapshot: void 0,
					referenceTarget: NONE_REFERENCE,
					provider: "",
					model: "",
					notBefore: "",
					localError: void 0
				}, this.syncPolling);
			}
			providers() {
				return this.state.snapshot?.providers ?? this.state.batchSnapshot?.providers ?? [];
			}
			renderRunMeta(t, meta) {
				const parts = [];
				if (meta.provider && meta.model) parts.push(`${meta.provider}/${meta.model}`);
				const started = formatTime(meta.startedAt);
				const finished = formatTime(meta.finishedAt);
				if (started) parts.push(`${t("explain.startedAt")} ${started}`);
				if (finished) parts.push(`${t("explain.finishedAt")} ${finished}`);
				const short = sessionShort(meta.childSessionId);
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
					className: IciExplainToolview_module_css_default.runMeta,
					children: [parts.join(" · "), short ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [" · ", /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("code", {
						className: IciExplainToolview_module_css_default.session,
						title: meta.childSessionId,
						onClick: () => copySession(meta.childSessionId),
						children: [
							t("explain.session"),
							" ",
							short
						]
					})] }) : null]
				});
			}
			/** Initialize the task concurrency draft once; polling never overwrites a user draft. */
			initCapDraft(scheduler, taskMaxConcurrent) {
				if (this.#capInitialized || this.#capEdited) return {};
				const value = typeof taskMaxConcurrent === "number" ? taskMaxConcurrent : scheduler?.hostMaxConcurrent ?? scheduler?.maxConcurrent;
				if (typeof value !== "number") return {};
				this.#capInitialized = true;
				return { capDraft: String(value) };
			}
			/** Server pages are the only paging: the card asks for the page it shows. */
			totalPages(snapshot) {
				if (snapshot === void 0) return 1;
				if (typeof snapshot.page?.totalPages === "number") return Math.max(1, snapshot.page.totalPages);
				const total = typeof snapshot.batch.jobCount === "number" ? snapshot.batch.jobCount : snapshot.jobs.length;
				return Math.max(1, Math.ceil(total / PAGE_SIZE));
			}
			gotoPage(next, snapshot) {
				const clamped = Math.max(1, Math.min(next, this.totalPages(snapshot))) - 1;
				if (clamped === this.state.page) return;
				this.setState({ page: clamped }, () => {
					this.refresh(true);
				});
			}
			toggleDetails(key) {
				this.setState((previous) => ({ details: {
					...previous.details,
					[key]: !previous.details[key]
				} }));
			}
			elapsedText(job) {
				if (typeof job.startedAt !== "string" || Number.isNaN(Date.parse(job.startedAt))) return "";
				const end = typeof job.finishedAt === "string" && !Number.isNaN(Date.parse(job.finishedAt)) ? Date.parse(job.finishedAt) : Date.now();
				const seconds = Math.max(0, Math.round((end - Date.parse(job.startedAt)) / 1e3));
				const minutes = Math.floor(seconds / 60);
				return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
			}
			/**
			* TASK-111: the task-level `batch` setting. It writes only this task's record, so
			* another task's setting and the durable Host ceiling are never touched; lowering
			* it cannot revoke jobs that already run and only gates the next starts.
			*/
			async applyConcurrency() {
				const batchId = this.state.batchId;
				if (!batchId) return;
				const draft = this.state.capDraft.trim();
				const value = /^\d+$/u.test(draft) ? Number(draft) : NaN;
				if (!Number.isInteger(value) || value < CONCURRENCY_MIN || value > CONCURRENCY_MAX) {
					this.setState({
						capError: "invalid",
						capSaved: false
					});
					return;
				}
				const epoch = this.#epoch;
				const editStamp = this.#capEditStamp;
				const controller = new AbortController();
				this.#settingsController?.abort();
				this.#settingsController = controller;
				const owns = () => this.#epoch === epoch && !controller.signal.aborted;
				this.setState({
					capBusy: true,
					capError: void 0,
					capSaved: false
				});
				const outcome = await postPath(`${PREFIX}/batches/${batchId}/settings`, { maxConcurrent: value }, controller.signal);
				if (!owns()) return;
				if (this.#settingsController === controller) this.#settingsController = void 0;
				if (!outcome.ok) {
					this.setState({
						capBusy: false,
						capError: outcome.code ?? "storage-error",
						capSaved: false
					});
					return;
				}
				const applied = typeof outcome.result?.maxConcurrent === "number" ? outcome.result.maxConcurrent : value;
				if (this.#capEditStamp !== editStamp) this.setState({
					capBusy: false,
					capError: void 0,
					capSaved: true
				});
				else this.setState({
					capBusy: false,
					capDraft: String(applied),
					capError: void 0,
					capSaved: true
				});
				this.refresh(true);
			}
			/** Editable task row: how many targets of THIS task may be analyzed at once. */
			renderTaskConcurrency(t, batch, scheduler) {
				const host = scheduler?.hostMaxConcurrent ?? scheduler?.maxConcurrent;
				const taskMax = scheduler?.taskMaxConcurrent ?? batch.maxConcurrent ?? host;
				const inTask = scheduler?.taskInFlight ?? 0;
				const over = typeof taskMax === "number" && inTask > taskMax;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: IciExplainToolview_module_css_default.scheduler,
					"data-testid": "ici-explain-task-concurrency",
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
							className: IciExplainToolview_module_css_default.field,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("explain.taskConcurrency") }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									type: "number",
									min: CONCURRENCY_MIN,
									max: CONCURRENCY_MAX,
									step: 1,
									value: this.state.capDraft,
									disabled: this.state.capBusy,
									onChange: (event) => {
										this.#capEdited = true;
										this.#capEditStamp += 1;
										this.setState({
											capDraft: event.target.value,
											capSaved: false
										});
									}
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									disabled: this.state.capBusy,
									onClick: () => void this.applyConcurrency(),
									children: t("explain.concurrencyApply")
								})
							]
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": "ici-explain-task-concurrency-hint",
							children: this.tpl("explain.taskConcurrencyHint", typeof host === "number" ? host : "—")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: [
								t("explain.taskInFlight"),
								" ",
								inTask,
								typeof taskMax === "number" ? ` / ${t("explain.limit")} ${taskMax}` : "",
								typeof host === "number" ? ` · ${t("explain.hostLimit")} ${host}` : ""
							]
						}),
						over ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							role: "status",
							children: t("explain.overCapacity")
						}) : null,
						this.state.capError ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.error,
							role: "alert",
							children: this.state.capError === "invalid" ? t("explain.concurrencyInvalid") : t("explain.concurrencyFailed")
						}) : null,
						this.state.capSaved ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							role: "status",
							children: t("explain.concurrencySaved")
						}) : null
					]
				});
			}
			/** TASK-111: a single-API job has no task of its own; its Host ceiling is read-only. */
			renderHostConcurrency(t, scheduler) {
				const host = scheduler?.hostMaxConcurrent ?? scheduler?.maxConcurrent;
				const inFlight = scheduler?.inFlight ?? 0;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: IciExplainToolview_module_css_default.scheduler,
					"data-testid": "ici-explain-host-concurrency",
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: IciExplainToolview_module_css_default.hint,
						children: [
							t("explain.concurrency"),
							" · ",
							t("explain.hostLimit"),
							" ",
							typeof host === "number" ? host : "—",
							" · ",
							t("explain.inFlight"),
							" ",
							inFlight
						]
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: IciExplainToolview_module_css_default.hint,
						children: t("explain.concurrencyHint")
					})]
				});
			}
			renderPagination(t, snapshot) {
				const total = this.totalPages(snapshot);
				if (total <= 1) return null;
				const current = Math.min(this.state.page, total - 1) + 1;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: IciExplainToolview_module_css_default.pagination,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							disabled: current <= 1,
							onClick: () => this.gotoPage(current - 1, snapshot),
							children: t("explain.prevPage")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
							t("explain.pageLabel"),
							" ",
							current,
							"/",
							total
						] }),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							disabled: current >= total,
							onClick: () => this.gotoPage(current + 1, snapshot),
							children: t("explain.nextPage")
						})
					]
				});
			}
			renderBatchStats(t, jobs, snapshot) {
				const byStatus = snapshot?.summary.countsByStatus;
				const at = (status) => byStatus === void 0 ? jobs.filter((job) => job.status === status).length : byStatus[status] ?? 0;
				const jobTotal = typeof snapshot?.summary.jobCount === "number" ? snapshot.summary.jobCount : jobs.length;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
					className: IciExplainToolview_module_css_default.batchStats,
					"data-testid": "ici-explain-batch-stats",
					children: [
						t("explain.jobTotal"),
						" ",
						jobTotal,
						" · ",
						t("explain.statFinal"),
						" ",
						at("final"),
						" · ",
						t("explain.statRunning"),
						" ",
						at("running"),
						" · ",
						t("explain.statWaiting"),
						" ",
						at("scheduled") + at("confirmed"),
						" · ",
						statusLabel("awaiting-input", t),
						" ",
						at("awaiting-input"),
						" · ",
						t("explain.statFailed"),
						" ",
						at("failed"),
						" · ",
						t("explain.statCancelled"),
						" ",
						at("cancelled") + at("interrupted")
					]
				});
			}
			renderBatchJobRow(t, job) {
				const key = `job:${job.jobId}`;
				const open = this.state.details[key] === true;
				const elapsed = this.elapsedText(job);
				const shortError = job.error === void 0 ? "" : job.error.length > 60 ? `${job.error.slice(0, 60)}…` : job.error;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("li", {
					className: IciExplainToolview_module_css_default.batchJobRow,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: IciExplainToolview_module_css_default.jobLine,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", {
								className: IciExplainToolview_module_css_default.jobName,
								children: job.apiName
							}),
							" · ",
							statusLabel(job.status, t),
							elapsed ? ` · ${t("explain.elapsed")} ${elapsed}` : "",
							shortError ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [" · ", /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: IciExplainToolview_module_css_default.errorText,
								title: job.error,
								children: shortError
							})] }) : null,
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								className: IciExplainToolview_module_css_default.detailsToggle,
								onClick: () => this.toggleDetails(key),
								children: open ? t("explain.hideDetails") : t("explain.details")
							})
						]
					}), open ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: IciExplainToolview_module_css_default.detailsBody,
						children: [
							this.renderRunMeta(t, job),
							job.artifactPath ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: IciExplainToolview_module_css_default.path,
								children: [
									t("explain.complete"),
									": ",
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: job.artifactPath })
								]
							}) : null,
							job.error ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: IciExplainToolview_module_css_default.error,
								children: job.error
							}) : null
						]
					}) : null]
				}, job.jobId);
			}
			clearReference() {
				if (this.state.busy) return;
				this.setState({
					referenceTarget: NONE_REFERENCE,
					localError: void 0
				});
			}
			renderConfirmation(t, batch) {
				const { referenceTarget, provider, model, notBefore, busy, localError, snapshot, batchSnapshot } = this.state;
				const providers = this.providers();
				const models = providers.find((item) => item.id === provider)?.models ?? [];
				const promptBytes = batch ? batchSnapshot?.summary.promptBaseBytes ?? 0 : snapshot?.summary.promptBaseBytes ?? snapshot?.summary.sourceBytes ?? 0;
				const awaiting = batchSnapshot?.jobs.filter((job) => job.status === "awaiting-input") ?? [];
				const budget = snapshot?.scheduler?.maxPromptBytes ?? batchSnapshot?.scheduler?.maxPromptBytes ?? MAX_PROMPT_BYTES;
				const overBudget = batch ? awaiting.filter((job) => (job.promptBaseBytes ?? 0) > budget) : [];
				const maxJobBytes = batch ? awaiting.reduce((max, job) => Math.max(max, job.promptBaseBytes ?? 0), 0) : promptBytes;
				const promptTooLarge = batch ? awaiting.length > 0 && overBudget.length === awaiting.length : promptBytes > budget;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: IciExplainToolview_module_css_default.consent,
						children: t("explain.consent")
					}),
					batch ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: IciExplainToolview_module_css_default.hint,
						children: t("explain.appliesToTask")
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("fieldset", {
						className: IciExplainToolview_module_css_default.fieldset,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("legend", { children: t("explain.referenceTarget") }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: IciExplainToolview_module_css_default.selectedReference,
								children: [
									t("explain.selectedReference"),
									": ",
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: targetPath(referenceTarget, t) }),
									" · ",
									targetLabel(referenceTarget, t)
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: IciExplainToolview_module_css_default.hint,
								children: t("explain.workspaceOnlyHint")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: IciExplainToolview_module_css_default.referenceActions,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										disabled: busy || referenceTarget.kind === "none",
										onClick: () => this.clearReference(),
										children: t("explain.noReference")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										disabled: busy,
										onClick: () => void this.pickReference("file"),
										children: t("explain.chooseFile")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
										type: "button",
										disabled: busy,
										onClick: () => void this.pickReference("directory"),
										children: t("explain.chooseDirectory")
									})
								]
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: IciExplainToolview_module_css_default.field,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("explain.provider") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							value: provider,
							disabled: busy,
							onChange: (event) => this.chooseProvider(event.target.value),
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: t("explain.choose")
							}), providers.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: item.id,
								children: item.id
							}, item.id))]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: IciExplainToolview_module_css_default.field,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("explain.model") }), models.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
							value: model,
							disabled: busy,
							onChange: (event) => this.setState({ model: event.target.value }),
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
								value: "",
								children: t("explain.choose")
							}), models.map((item) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("option", {
								value: item.id,
								children: [
									item.name,
									" · ",
									item.id
								]
							}, item.id))]
						}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							value: model,
							disabled: busy,
							onChange: (event) => this.setState({ model: event.target.value })
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
							className: IciExplainToolview_module_css_default.hint,
							children: t("explain.customModelHint")
						})] })]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: IciExplainToolview_module_css_default.field,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("explain.earliest") }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
								type: "datetime-local",
								value: notBefore,
								disabled: busy,
								onChange: (event) => this.setState({ notBefore: event.target.value })
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								disabled: busy,
								onClick: () => this.setState({ notBefore: "" }),
								children: t("explain.now")
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: IciExplainToolview_module_css_default.hint,
						children: [
							t("explain.notBeforeHint"),
							" · ",
							Intl.DateTimeFormat().resolvedOptions().timeZone
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: IciExplainToolview_module_css_default.usage,
						"data-testid": "ici-explain-budget",
						children: [
							batch ? `${t("explain.budgetMaxJob")} ${byteSize(maxJobBytes)} / ${byteSize(budget)}` : `${t("explain.usage")} ${byteSize(promptBytes)} / ${byteSize(budget)}`,
							batch && overBudget.length > 0 ? ` · ${t("explain.budgetOverLimit")} ${overBudget.length}` : "",
							batch ? ` · ${t("explain.budgetBatchTotal")} ${byteSize(promptBytes)}` : "",
							" · ",
							t("explain.budgetEffective"),
							" ",
							byteSize(budget),
							promptTooLarge ? ` · ${t("explain.inputTooLarge")}` : ""
						]
					}),
					promptTooLarge ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: IciExplainToolview_module_css_default.error,
						role: "alert",
						children: t(batch ? "explain.batchTooLarge" : "explain.promptTooLarge")
					}) : null,
					this.state.lastBatchSplit ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
						className: IciExplainToolview_module_css_default.hint,
						role: "status",
						"data-testid": "ici-explain-confirm-split",
						children: [
							t("explain.resultScheduled"),
							" ",
							this.state.lastBatchSplit.scheduled,
							this.state.lastBatchSplit.skipped.length + this.state.lastBatchSplit.skippedMore > 0 ? ` · ${t("explain.resultSkipped")} ${this.state.lastBatchSplit.skipped.length + this.state.lastBatchSplit.skippedMore}${this.state.lastBatchSplit.skipped.length > 0 ? ` (${this.state.lastBatchSplit.skipped.map((entry) => entry.apiName ?? "").filter((name) => name !== "").slice(0, 3).join(", ")})` : ""}` : ""
						]
					}) : null,
					overBudget.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						"data-testid": "ici-explain-over-budget",
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: IciExplainToolview_module_css_default.errorText,
								role: "alert",
								children: [
									t("explain.skippedTitle"),
									" ",
									overBudget.length
								]
							}),
							overBudget.slice(0, 5).map((job) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: IciExplainToolview_module_css_default.hint,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: job.apiName }),
									" · ",
									byteSize(job.promptBaseBytes ?? 0),
									" · ",
									t("explain.budgetOverLimit")
								]
							}, job.jobId)),
							overBudget.length > 5 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
								className: IciExplainToolview_module_css_default.hint,
								children: [
									t("explain.skippedMore"),
									" ",
									overBudget.length - 5
								]
							}) : null
						]
					}) : null,
					localError ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: IciExplainToolview_module_css_default.error,
						role: "alert",
						"data-testid": "ici-explain-action-error",
						children: errorText(localError, t)
					}) : null,
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: IciExplainToolview_module_css_default.actions,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							title: promptTooLarge ? t(batch ? "explain.batchTooLarge" : "explain.promptTooLarge") : void 0,
							disabled: busy || !provider || !model || promptTooLarge,
							onClick: () => void this.confirm(),
							children: snapshot?.job.status === "scheduled" && !batch ? t("explain.update") : batch && overBudget.length > 0 ? `${t("explain.startSkippingOver")} ${overBudget.length}` : t("explain.start")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							disabled: busy,
							onClick: () => void this.cancel(),
							children: t(batch ? "explain.batchCancelAll" : "explain.cancel")
						})]
					})
				] });
			}
			renderBatch(t) {
				const batch = this.state.batchSnapshot;
				const jobs = batch?.jobs ?? [];
				const status = batch ? batchStatus(jobs) : "preparing";
				const confirmable = jobs.filter((job) => job.status === "awaiting-input").length > 0 && jobs.every((job) => job.status === "awaiting-input" || job.status === "final");
				const retryable = jobs.some((job) => RETRYABLE.has(job.status)) && !jobs.some((job) => RUNNING.has(job.status));
				const pageJobs = jobs;
				const requested = batch?.batch.requestedCount;
				const selector = selectorLabel(batch?.batch, t);
				const totalTargets = typeof batch?.batch.jobCount === "number" ? batch.batch.jobCount : jobs.length;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Card, {
					title: `${t("explain.batchTitle")} · ${totalTargets} ${t("explain.batchApis")}`,
					status,
					t,
					children: [
						batch?.batch.selector ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": "ici-explain-task-selector",
							children: [
								t("explain.taskSelector"),
								": ",
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: batch.batch.selector.kind }),
								selector ? ` · ${selector}` : ""
							]
						}) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.summary,
							children: [
								t("explain.batchList"),
								": ",
								jobs.length,
								" ",
								t("explain.batchApis"),
								typeof requested === "number" && requested > jobs.length ? ` · ${t("explain.targetsTotal")} ${requested} · ${t("explain.uniqueTargets")} ${jobs.length}` : ""
							]
						}),
						batch ? this.renderBatchStats(t, jobs, batch) : null,
						batch ? this.renderTaskConcurrency(t, batch.batch, batch.scheduler) : null,
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": "ici-explain-batch-jobs",
							children: pageJobs.map((job) => this.renderBatchJobRow(t, job))
						}),
						this.renderPagination(t, batch),
						batch ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: t("explain.batchOpsScope")
						}) : null,
						batch && confirmable ? this.renderConfirmation(t, true) : null,
						batch && !confirmable && !retryable && RUNNING.has(status) ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.progress,
							role: "status",
							children: status === "scheduled" ? `${statusLabel(status, t)} · ${t("explain.waitingIdle")}` : `${statusLabel(status, t)} · ${t("explain.runningNow")}`
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							disabled: this.state.busy,
							onClick: () => void this.cancel(),
							children: t("explain.batchCancelAll")
						})] }) : null,
						batch && status === "final" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.done,
							role: "status",
							children: t("explain.complete")
						}) : null,
						batch && retryable ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.error,
							role: "alert",
							children: t("explain.batchFailed")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							disabled: this.state.busy,
							onClick: () => void this.retry(),
							children: t("explain.batchRetryFailed")
						})] }) : null,
						!batch ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.progress,
							children: t("explain.prepareWaiting")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: t("explain.loadingTask")
						})] }) : null
					]
				});
			}
			/** Running call: say what is being prepared and which targets, never "waiting for confirmation". */
			renderPreparing(t) {
				const targets = declaredTargets(this.props.block) ?? [];
				const concurrency = declaredConcurrency(this.props.block);
				const targetPages = Math.max(1, Math.ceil(targets.length / PAGE_SIZE));
				const page = Math.min(this.state.page + 1, targetPages) - 1;
				const pageTargets = targets.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
				const title = targets.length > 0 ? `${t("explain.batchTitle")} · ${targets.length} ${t("explain.batchApis")}` : t("explain.title");
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Card, {
					title,
					status: "preparing",
					t,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.progress,
							"data-testid": "ici-explain-preparing",
							children: this.tpl("explain.preparingCount", targets.length)
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: t("explain.prepareWaiting")
						}),
						targets.length > 0 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("ul", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": "ici-explain-preparing-targets",
							children: pageTargets.map((name) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("li", {
								className: IciExplainToolview_module_css_default.batchJobRow,
								children: name
							}, name))
						}), targetPages > 1 ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: IciExplainToolview_module_css_default.pagination,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									disabled: page <= 0,
									onClick: () => this.setState({ page: page - 1 }),
									children: t("explain.prevPage")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
									t("explain.pageLabel"),
									" ",
									page + 1,
									"/",
									targetPages
								] }),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
									type: "button",
									disabled: page >= targetPages - 1,
									onClick: () => this.setState({ page: page + 1 }),
									children: t("explain.nextPage")
								})
							]
						}) : null] }) : null,
						typeof concurrency === "number" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: [
								t("explain.taskConcurrency"),
								" ",
								concurrency,
								" · ",
								t("explain.concurrencyHint")
							]
						}) : null
					]
				});
			}
			renderDegraded(t, phase) {
				const title = this.state.batchId || this.state.jobId ? t("explain.batchTitle") : t("explain.title");
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Card, {
					title,
					status: "failed",
					t,
					children: [
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.error,
							role: "alert",
							children: phase === "missing" ? t("explain.recordMissing") : t("explain.unreachable")
						}),
						/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: phase === "missing" ? t("explain.recordMissingHint") : t("explain.unreachableHint")
						}),
						phase === "unreachable" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
							className: IciExplainToolview_module_css_default.actions,
							children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
								type: "button",
								onClick: this.reconnect,
								children: t("explain.reconnect")
							})
						}) : null
					]
				});
			}
			render() {
				const t = this.text.bind(this);
				const failure = settledFailure(this.props.block);
				if (failure !== void 0) {
					const blockers = blockedTargetsOf(this.props.block);
					const memberConflicts = memberConflictsOf(this.props.block);
					if (blockers.length > 0 || memberConflicts > 0 || failure === "job-active") return this.renderBlocked(t, failure, blockers, blockedMoreOf(this.props.block), memberConflicts);
					return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Card, {
						title: t("explain.title"),
						status: "failed",
						t,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.error,
							role: "alert",
							"data-testid": "ici-explain-prepare-failed",
							children: [
								t("explain.prepareFailed"),
								" · ",
								t("explain.errorCode"),
								" ",
								failure
							]
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							"data-testid": failure === "ambiguous-target" ? "ici-explain-full-name-hint" : void 0,
							children: failure === "ambiguous-target" ? t("explain.useFullApiName") : t("explain.prepareFailedHint")
						})]
					});
				}
				if (this.state.phase !== "live") return this.renderDegraded(t, this.state.phase);
				if (this.state.batchId) return this.renderBatch(t);
				const { snapshot, jobId } = this.state;
				if (!jobId) return this.renderPreparing(t);
				const status = snapshot?.job.status ?? "preparing";
				const metaOpen = this.state.details["job:meta"] === true;
				return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(Card, {
					title: snapshot?.job.apiName ?? t("explain.title"),
					status,
					t,
					children: [
						snapshot ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.summary,
							children: [
								snapshot.summary.nodes,
								" ",
								t("explain.nodes"),
								" · ",
								snapshot.summary.sourceFiles,
								" ",
								t("explain.sources"),
								" · ",
								snapshot.summary.readableSources,
								" ",
								t("explain.readable")
							]
						}) : null,
						snapshot ? this.renderHostConcurrency(t, snapshot.scheduler) : null,
						snapshot ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							className: IciExplainToolview_module_css_default.detailsToggle,
							onClick: () => this.toggleDetails("job:meta"),
							children: metaOpen ? t("explain.hideDetails") : t("explain.details")
						}) : null,
						snapshot && metaOpen ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: IciExplainToolview_module_css_default.detailsBody,
							children: [
								this.renderRunMeta(t, snapshot.job),
								snapshot.job.artifactPath ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
									className: IciExplainToolview_module_css_default.path,
									children: [
										t("explain.complete"),
										": ",
										/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", { children: snapshot.job.artifactPath })
									]
								}) : null,
								snapshot.job.error ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
									className: IciExplainToolview_module_css_default.error,
									children: snapshot.job.error
								}) : null
							]
						}) : null,
						snapshot?.summary.truncated ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.hint,
							children: t("explain.truncated")
						}) : null,
						status === "awaiting-input" || status === "scheduled" ? this.renderConfirmation(t, false) : null,
						status === "confirmed" || status === "running" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.progress,
							role: "status",
							children: status === "confirmed" ? `${statusLabel(status, t)} · ${t("explain.waitingIdle")}` : `${statusLabel(status, t)} · ${t("explain.runningNow")}`
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							disabled: this.state.busy,
							onClick: () => void this.cancel(),
							children: t("explain.cancel")
						})] }) : null,
						status === "final" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("p", {
							className: IciExplainToolview_module_css_default.done,
							role: "status",
							children: [
								t("explain.complete"),
								": ",
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)("code", {
									className: IciExplainToolview_module_css_default.path,
									children: snapshot?.job.artifactPath ?? "—"
								})
							]
						}) : null,
						status === "failed" || status === "cancelled" || status === "interrupted" ? /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: IciExplainToolview_module_css_default.error,
							role: "alert",
							children: this.state.localError ?? snapshot?.job.error ?? statusLabel(status, t)
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
							type: "button",
							disabled: this.state.busy,
							onClick: () => void this.retry(),
							children: t("explain.retry")
						})] }) : null
					]
				});
			}
		};
		function batchStatus(jobs) {
			if (jobs.some((job) => job.status === "running")) return "running";
			if (jobs.some((job) => job.status === "scheduled" || job.status === "confirmed")) return "scheduled";
			if (jobs.some((job) => job.status === "failed")) return "failed";
			if (jobs.some((job) => job.status === "interrupted")) return "interrupted";
			if (jobs.some((job) => job.status === "awaiting-input")) return "awaiting-input";
			if (jobs.some((job) => job.status === "cancelled")) return "cancelled";
			return "final";
		}
		function Card({ title, status, t, children }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: IciExplainToolview_module_css_default.card,
				"data-job-status": status,
				"data-testid": "ici-explain-card",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
					className: IciExplainToolview_module_css_default.header,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("strong", { children: title }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: IciExplainToolview_module_css_default.status,
						children: statusLabel(status, t)
					})]
				}), children]
			});
		}
		//#endregion
		//#region ../ui-workbench-jobs/src/client/locales.ts
		/** Copy for the Workbench job conversation node. */
		const zh = {
			"status.queued": "排队中",
			"status.running": "运行中",
			"status.done": "已完成",
			"status.failed": "失败",
			"status.awaiting-input": "等待确认",
			"status.scheduled": "已计划",
			"status.confirmed": "已确认",
			"status.final": "已完成",
			"status.cancelled": "已取消",
			"status.interrupted": "已中断",
			"explain.title": "ICI 业务解释",
			"explain.nodes": "个节点",
			"explain.sources": "个源码文件",
			"explain.truncated": "调用链已截断",
			"explain.consent": "开始后，所选模型将收到列出的源码片段和选中的参考文档。",
			"explain.provider": "Provider",
			"explain.model": "模型",
			"explain.choose": "请选择",
			"explain.noModels": "没有可用模型",
			"explain.customModelHint": "该 Provider 可直接输入可路由的 model ID",
			"explain.chooseReference": "选择 Workspace 文件或文件夹",
			"explain.referenceTarget": "参考资料范围",
			"explain.chooseFile": "选择 Workspace 文件…",
			"explain.chooseDirectory": "选择 Workspace 文件夹…",
			"explain.workspaceOnlyHint": "只能选择当前 Workspace 内的文件或文件夹",
			"explain.selectedReference": "已选择",
			"explain.referenceDirectory": "文件夹",
			"explain.referenceFile": "文件",
			"explain.selectCurrentDirectory": "选择当前文件夹",
			"explain.select": "选择",
			"explain.pickerSelection": "当前选择",
			"explain.pickerCancel": "取消",
			"explain.pickerConfirm": "确认选择",
			"explain.promptTooLarge": "输入超出预算，请重新构建 ICI 图谱或缩小范围",
			"explain.start": "开始",
			"explain.update": "更新计划",
			"explain.cancel": "取消",
			"explain.retry": "重试",
			"explain.complete": "完成，产物",
			"explain.prepareFailed": "准备失败",
			"explain.prepareWaiting": "正在准备解释卡片…",
			"explain.readable": "可读",
			"explain.folder": "参考资料目录",
			"explain.useFolder": "选择此目录",
			"explain.folderUnavailable": "目录不存在、不可读或不在工作区内",
			"explain.pickerUnavailable": "当前宿主没有可用的原生文件选择器",
			"explain.pickerFailed": "原生文件选择器打开失败",
			"explain.pickerAborted": "原生文件选择已中止",
			"explain.referenceOutsideWorkspace": "所选路径不在当前 Workspace 内",
			"explain.referenceSymlink": "不允许选择符号链接路径",
			"explain.referenceUnsupported": "只能选择支持的文本文件或常规文件夹",
			"explain.workspaceRoot": "工作区根目录",
			"explain.folderHint": "仅允许工作区内目录；后台 AI 只读浏览该目录并自主选择文本资料",
			"explain.unsupportedFiles": "已隐藏不支持的文件：",
			"explain.earliest": "最早开始时间",
			"explain.now": "立即",
			"explain.notBeforeHint": "这是 not-before，不保证准点；到时后将在所属 Agent 下一次 idle 运行",
			"explain.scheduledAt": "计划最早开始",
			"explain.waitingIdle": "等待 Agent idle",
			"explain.usage": "预计输入",
			"explain.inputTooLarge": "超出输入预算",
			"explain.batchTitle": "批量业务解释",
			"explain.batchApis": "个 API",
			"explain.batchList": "任务列表",
			"explain.batchUsage": "批内预计输入",
			"explain.batchPerJobLimit": "每个任务不超过 256 KiB",
			"explain.batchTooLarge": "批内有任务超出输入预算",
			"explain.batchCancelAll": "取消整批",
			"explain.batchRetryFailed": "重试失败任务",
			"explain.batchFailed": "批内部分任务失败",
			"explain.session": "会话",
			"explain.startedAt": "开始",
			"explain.finishedAt": "结束",
			"explain.noReference": "不使用参考资料",
			"explain.concurrency": "最大并发",
			"explain.concurrencyHint": "Host 全局上限（1–32）：本 Host 的全部 ICI Explain 任务共享，卡片里只读；每个任务自己的并发在任务卡里设置。",
			"explain.concurrencyApply": "应用",
			"explain.concurrencyInvalid": "请输入 1–32 的整数",
			"explain.concurrencySaved": "已应用",
			"explain.concurrencyFailed": "保存失败，未生效",
			"explain.inFlight": "在途",
			"explain.limit": "上限",
			"explain.overCapacity": "正在收窄并发：在途任务完成后不再补位",
			"explain.pageLabel": "页码",
			"explain.prevPage": "上一页",
			"explain.nextPage": "下一页",
			"explain.details": "详情",
			"explain.hideDetails": "收起",
			"explain.elapsed": "用时",
			"explain.statFinal": "完成",
			"explain.statRunning": "运行",
			"explain.statWaiting": "等待",
			"explain.statFailed": "失败",
			"explain.statCancelled": "取消",
			"explain.batchOpsScope": "确认、取消整批与重试失败任务始终作用于全部批次任务，与当前页无关",
			"explain.runningNow": "解释中…",
			"explain.jobTotal": "共",
			"status.preparing": "准备中",
			"explain.preparingCount": "正在准备 {} 个目标…",
			"explain.prepareFailedHint": "这次调用没有创建任务卡：请重新发起 ici_explain，并把全部目标放在同一次调用里。",
			"explain.errorCode": "错误码",
			"explain.recordMissing": "任务记录已不存在（可能已被清理，或不属于当前 Host）",
			"explain.recordMissingHint": "已停止刷新，避免无提示轮询；请重新发起这个任务。",
			"explain.unreachable": "无法获取任务状态",
			"explain.unreachableHint": "已暂停自动刷新；可手动重试连接。",
			"explain.reconnect": "重试连接",
			"explain.loadingTask": "正在读取任务记录…",
			"explain.taskSelector": "任务目标",
			"explain.selectorLabel": "整批",
			"explain.taskConcurrency": "本任务并发（batch）",
			"explain.taskConcurrencyHint": "同一时间最多分析几个目标；Host 全局上限 {} 仍然生效。调低不会撤销已在途的任务，只限制后续启动。",
			"explain.taskInFlight": "本任务在途",
			"explain.hostLimit": "Host 上限",
			"explain.targetsTotal": "目标",
			"explain.uniqueTargets": "去重后",
			"explain.appliesToTask": "模型、参考资料与最早开始时间对整个任务只设置一次，会应用到全部目标。",
			"explain.blockedIntro": "本任务被更早的一张等待确认的旧卡阻塞；取消该旧卡后即可重新发起本任务。",
			"explain.blockedCreated": "创建于",
			"explain.blockedCancelAction": "取消这个旧任务",
			"explain.blockedConfirmTitle": "确认取消这个旧任务？该操作不可撤销。",
			"explain.blockedConfirmBody": "将取消的旧任务",
			"explain.blockedConfirmYes": "确认取消",
			"explain.blockedConfirmNo": "返回",
			"explain.blockedCancelled": "已取消（本卡不会自动重跑任务）",
			"explain.blockedGone": "该旧任务已结束，无法取消；请刷新后重试。",
			"explain.blockedCancelFailed": "取消失败（可能审计不可用）；未做任何变更。",
			"explain.blockedRetryHint": "阻塞已清除，可重新发起本任务（需要你再次发起，不会自动执行）。",
			"explain.blockedMore": "另有未列出的阻塞任务：",
			"explain.memberConflictIntro": "其中的 API 已属于另一张任务卡：请到那张卡处理（确认或取消），本卡不能取消它的成员。",
			"explain.blockedCancelAll": "取消全部阻塞旧卡",
			"explain.blockedBatchConfirmTitle": "确认取消 {} 张 legacy 旧卡？该操作不可撤销。",
			"explain.blockedBatchConfirmBody": "仅取消这些等待确认的旧卡（不含其它任务卡内的成员），不会自动重跑你的任务。",
			"explain.blockedBatchConfirmYes": "确认全部取消",
			"explain.blockedBatchConfirmNo": "返回",
			"explain.blockedBatchResultCancelled": "已取消",
			"explain.blockedBatchResultAlready": "先前已取消",
			"explain.blockedBatchResultFailed": "失败",
			"explain.blockedBatchRetryRemaining": "重试剩余",
			"explain.blockedBatchFailed": "批量取消失败（可能审计不可用）；未做任何变更。",
			"explain.blockedBatchRecomputed": "按当前目录重算：目标 {} 个",
			"explain.blockedBatchUnresolved": "其中 {} 个已无法解析",
			"explain.blockedNoSelector": "本卡无法确定完整目标集，只能逐个取消。",
			"explain.useFullApiName": "目标解析需要完整 API 名（不做子串猜测）：请用候选列表中的完整名称重新发起。",
			"explain.errorStaleSnapshot": "图或准备产物已过期/无效：请重新构建 ICI 图，然后重新发起本任务。",
			"explain.errorPrepareInvalid": "准备产物无效或不可读：请重新发起本任务。",
			"explain.errorSourceChanged": "准备后源码或参考资料发生变化：请重新发起本任务。",
			"explain.errorRevisionConflict": "任务已被其它操作修改：请刷新卡片后重试。",
			"explain.errorJobMissing": "任务记录不存在：请刷新卡片或重新发起本任务。",
			"explain.errorStorage": "宿主存储异常：请重试。",
			"explain.errorNetwork": "无法连接宿主服务：请确认服务在线后重试。",
			"explain.errorNoTargets": "目标未解析出可执行任务：请用完整 API 名重新发起。",
			"explain.errorInvalidInput": "提交内容不符合要求：请检查模型/参考范围/时间后重试。",
			"explain.errorGeneric": "操作失败",
			"explain.budgetMaxJob": "批内最大单任务",
			"explain.budgetBatchTotal": "批内合计",
			"explain.budgetOverLimit": "超限",
			"explain.budgetEffective": "生效预算",
			"explain.startSkippingOver": "仅运行未超限成员（跳过",
			"explain.skippedTitle": "以下成员超出预算、不会随本批运行：",
			"explain.skippedMore": "另有未列出：",
			"explain.resultScheduled": "已排入",
			"explain.resultSkipped": "已跳过"
		};
		const en = {
			"status.queued": "Queued",
			"status.running": "Running",
			"status.done": "Done",
			"status.failed": "Failed",
			"status.awaiting-input": "Waiting for confirmation",
			"status.scheduled": "Scheduled",
			"status.confirmed": "Confirmed",
			"status.final": "Complete",
			"status.cancelled": "Cancelled",
			"status.interrupted": "Interrupted",
			"explain.title": "ICI explanation",
			"explain.nodes": "nodes",
			"explain.sources": "source files",
			"explain.truncated": "Call chain truncated",
			"explain.consent": "The selected model will receive the listed source excerpts and selected reference documents.",
			"explain.provider": "Provider",
			"explain.model": "Model",
			"explain.choose": "Choose",
			"explain.noModels": "No models available",
			"explain.customModelHint": "This provider accepts a routable model ID directly",
			"explain.chooseReference": "Select Workspace file or folder",
			"explain.referenceTarget": "Reference scope",
			"explain.chooseFile": "Select Workspace file…",
			"explain.chooseDirectory": "Select Workspace folder…",
			"explain.workspaceOnlyHint": "Only files or folders inside the current Workspace may be selected",
			"explain.selectedReference": "Selected",
			"explain.referenceDirectory": "Folder",
			"explain.referenceFile": "File",
			"explain.selectCurrentDirectory": "Select current folder",
			"explain.select": "Select",
			"explain.pickerSelection": "Current selection",
			"explain.pickerCancel": "Cancel",
			"explain.pickerConfirm": "Confirm selection",
			"explain.promptTooLarge": "Input exceeds the budget; rebuild the ICI graph or narrow the scope",
			"explain.start": "Start",
			"explain.update": "Update schedule",
			"explain.cancel": "Cancel",
			"explain.retry": "Retry",
			"explain.complete": "Complete, artifact",
			"explain.prepareFailed": "Preparation failed",
			"explain.prepareWaiting": "Preparing the explanation card…",
			"explain.readable": "readable",
			"explain.folder": "Reference directory",
			"explain.useFolder": "Use this directory",
			"explain.folderUnavailable": "Directory is missing, unreadable, or outside the workspace",
			"explain.pickerUnavailable": "No native file picker is available on this host",
			"explain.pickerFailed": "The native file picker failed to open",
			"explain.pickerAborted": "The native file selection was aborted",
			"explain.referenceOutsideWorkspace": "The selected path is outside this Workspace",
			"explain.referenceSymlink": "Symbolic-link paths cannot be selected",
			"explain.referenceUnsupported": "Select a supported text file or regular folder",
			"explain.workspaceRoot": "Workspace root",
			"explain.folderHint": "Only workspace-relative directories are allowed; the background AI reads text material from this directory only",
			"explain.unsupportedFiles": "Unsupported files hidden:",
			"explain.earliest": "Earliest start",
			"explain.now": "Now",
			"explain.notBeforeHint": "This is not-before, not an exact appointment; it runs on the owning Agent's next idle after the time",
			"explain.scheduledAt": "Earliest scheduled start",
			"explain.waitingIdle": "Waiting for Agent idle",
			"explain.usage": "Estimated input",
			"explain.inputTooLarge": "Input budget exceeded",
			"explain.batchTitle": "Batch explanation",
			"explain.batchApis": "APIs",
			"explain.batchList": "Jobs",
			"explain.batchUsage": "Estimated batch input",
			"explain.batchPerJobLimit": "each job must stay within 256 KiB",
			"explain.batchTooLarge": "One or more batch jobs exceed the input budget",
			"explain.batchCancelAll": "Cancel batch",
			"explain.batchRetryFailed": "Retry failed jobs",
			"explain.batchFailed": "Some batch jobs failed",
			"explain.session": "Session",
			"explain.startedAt": "started",
			"explain.finishedAt": "finished",
			"explain.noReference": "No reference",
			"explain.concurrency": "Max concurrency",
			"explain.concurrencyHint": "Host-wide ceiling (1–32): shared by every ICI Explain task on this Host, read-only in the card; each task sets its own concurrency on its task card.",
			"explain.concurrencyApply": "Apply",
			"explain.concurrencyInvalid": "Enter an integer from 1 to 32",
			"explain.concurrencySaved": "Applied",
			"explain.concurrencyFailed": "Save failed; not applied",
			"explain.inFlight": "In flight",
			"explain.limit": "Limit",
			"explain.overCapacity": "Throttling down: no new jobs start until in-flight drops to the new limit",
			"explain.pageLabel": "Page",
			"explain.prevPage": "Previous",
			"explain.nextPage": "Next",
			"explain.details": "Details",
			"explain.hideDetails": "Hide",
			"explain.elapsed": "elapsed",
			"explain.statFinal": "Completed",
			"explain.statRunning": "Running",
			"explain.statWaiting": "Waiting",
			"explain.statFailed": "Failed",
			"explain.statCancelled": "Cancelled",
			"explain.batchOpsScope": "Confirmation, cancel-batch, and retry-failed always act on the whole batch, not the current page",
			"explain.runningNow": "Explaining…",
			"explain.jobTotal": "Total",
			"status.preparing": "Preparing",
			"explain.preparingCount": "Preparing {} targets…",
			"explain.prepareFailedHint": "This call created no task card: run ici_explain again and pass every target in that single call.",
			"explain.errorCode": "Error code",
			"explain.recordMissing": "Task record is gone (cleaned up, or owned by another Host)",
			"explain.recordMissingHint": "Refresh stopped instead of polling silently; start the task again.",
			"explain.unreachable": "Task status is unreachable",
			"explain.unreachableHint": "Automatic refresh is paused; you can retry the connection.",
			"explain.reconnect": "Retry connection",
			"explain.loadingTask": "Loading the task record…",
			"explain.taskSelector": "Task targets",
			"explain.selectorLabel": "whole set",
			"explain.taskConcurrency": "Task concurrency (batch)",
			"explain.taskConcurrencyHint": "How many targets of this task may be analyzed at once; the Host-wide ceiling of {} still applies. Lowering it cannot revoke in-flight jobs and only limits later starts.",
			"explain.taskInFlight": "In flight in this task",
			"explain.hostLimit": "Host ceiling",
			"explain.targetsTotal": "Targets",
			"explain.uniqueTargets": "after dedupe",
			"explain.appliesToTask": "Model, reference target, and earliest start are chosen once for the whole task and apply to every target.",
			"explain.blockedIntro": "This task is blocked by an earlier card that is still waiting for confirmation; cancel that card and run this task again.",
			"explain.blockedCreated": "created",
			"explain.blockedCancelAction": "Cancel this old task",
			"explain.blockedConfirmTitle": "Cancel this old task? This cannot be undone.",
			"explain.blockedConfirmBody": "The old task to cancel",
			"explain.blockedConfirmYes": "Cancel it",
			"explain.blockedConfirmNo": "Back",
			"explain.blockedCancelled": "Cancelled (this card never re-runs your task on its own)",
			"explain.blockedGone": "That old task already finished and cannot be cancelled; refresh and try again.",
			"explain.blockedCancelFailed": "Cancellation failed (audit may be unavailable); nothing was changed.",
			"explain.blockedRetryHint": "The blocker is gone: run this task again when you are ready (it is never started automatically).",
			"explain.blockedMore": "Further blocking tasks not listed:",
			"explain.memberConflictIntro": "Some of these APIs already belong to another task card: open that card and confirm or cancel it there — this card cannot cancel its members.",
			"explain.blockedCancelAll": "Cancel all blocking old cards",
			"explain.blockedBatchConfirmTitle": "Cancel {} legacy old card(s)? This cannot be undone.",
			"explain.blockedBatchConfirmBody": "Only these waiting legacy cards are cancelled (never a member of another task card), and your task is never re-run automatically.",
			"explain.blockedBatchConfirmYes": "Cancel all of them",
			"explain.blockedBatchConfirmNo": "Back",
			"explain.blockedBatchResultCancelled": "Cancelled",
			"explain.blockedBatchResultAlready": "Already cancelled",
			"explain.blockedBatchResultFailed": "Failed",
			"explain.blockedBatchRetryRemaining": "Retry the remaining ones",
			"explain.blockedBatchFailed": "Batch cancellation failed (the audit may be unavailable); nothing was changed.",
			"explain.blockedBatchRecomputed": "Re-resolved against the current catalog: {} target(s)",
			"explain.blockedBatchUnresolved": "{} of them no longer resolve",
			"explain.blockedNoSelector": "This card cannot determine the full target set, so only per-card cancellation is available.",
			"explain.useFullApiName": "Target resolution needs the exact API name (no substring guessing): pick one of the candidates and run the task again.",
			"explain.errorStaleSnapshot": "The graph or the prepared artifacts are stale/invalid: rebuild the ICI graph, then run this task again.",
			"explain.errorPrepareInvalid": "The prepared artifact is invalid or unreadable: run this task again.",
			"explain.errorSourceChanged": "Sources or reference material changed after preparation: run this task again.",
			"explain.errorRevisionConflict": "This task was changed by another action: refresh the card and retry.",
			"explain.errorJobMissing": "The task record no longer exists: refresh the card or run the task again.",
			"explain.errorStorage": "Host storage error: please retry.",
			"explain.errorNetwork": "Cannot reach the Host service: make sure it is running, then retry.",
			"explain.errorNoTargets": "No runnable target was resolved: use the exact API name and run again.",
			"explain.errorInvalidInput": "The submission is not acceptable: check model, reference scope, and time, then retry.",
			"explain.errorGeneric": "The action failed",
			"explain.budgetMaxJob": "Largest job in this batch",
			"explain.budgetBatchTotal": "Batch total",
			"explain.budgetOverLimit": "over budget",
			"explain.budgetEffective": "effective budget",
			"explain.startSkippingOver": "Run only the members within budget (skip",
			"explain.skippedTitle": "These members exceed the budget and will NOT run with this batch:",
			"explain.skippedMore": "more not listed:",
			"explain.resultScheduled": "Scheduled",
			"explain.resultSkipped": "Skipped"
		};
		//#endregion
		//#region ../ui-workbench-jobs/src/client/index.ts
		/** Locale namespace contributed by the Workbench job conversation node. */
		const NS = "conversation.workbenchJob";
		/**
		* Runtime services required by the keyed render contribution. The current
		* phase consumes future node data through props; sessions remains an explicit
		* dependency so the jobs mirror is available when host node assembly lands.
		*/
		const inject$1 = [
			"slots",
			"locale",
			"sessions"
		];
		/** Register dictionaries plus the generic Job node and interactive ICI toolview. */
		function apply$1(ctx) {
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "ui-workbench-jobs: dictionaries");
			ctx.slots.inject("conversation.chat.node", () => ctx.slots.register({
				name: "conversation.chat.node",
				key: "workbench-job",
				locale: NS
			}, JobNode));
			ctx.slots.inject("tool.call.toolview", () => ctx.slots.register({
				name: "tool.call.toolview",
				key: "ici_explain",
				locale: NS
			}, IciExplainToolview));
		}
		//#endregion
		//#region src/client/sync-status.ts
		/**
		* App-owned Sync run controller and its in-conversation status surfaces.
		*
		* The controller is created once per client plugin (inside `mountSyncStatusClient`),
		* not at module scope: it owns every timer and listener for the plugin's lifetime
		* and stops them on disposal. The Release pane only *hands a confirmed start to
		* the controller before it awaits the Host*; from then on the controller, not the
		* pane, keeps the run and its originating conversation. Switching chats, closing
		* the sidebar or losing the start response therefore cannot lose the run.
		*
		* The Host remains the only executor and status authority: the controller never
		* starts, retries or replays a run, and it only ever reads `sync-status`.
		*/
		const terminalPhase = (phase) => phase === "finished" || phase === "blocked";
		/** Stable snapshot object so a store read never allocates during render. */
		const EMPTY = { entries: [] };
		var SyncRunController = class {
			runs = /* @__PURE__ */ new Map();
			snapshot = EMPTY;
			listeners = /* @__PURE__ */ new Set();
			pending = /* @__PURE__ */ new Map();
			failures = /* @__PURE__ */ new Map();
			disposed = false;
			timers = /* @__PURE__ */ new Set();
			read;
			intervalMs;
			maxPolls;
			constructor(read, intervalMs = 700, maxPolls = 900) {
				this.read = read;
				this.intervalMs = intervalMs;
				this.maxPolls = maxPolls;
			}
			/** Reference-stable while nothing changed. */
			getSnapshot = () => this.snapshot;
			subscribe = (listener) => {
				this.listeners.add(listener);
				return () => {
					this.listeners.delete(listener);
				};
			};
			/**
			* Hand a confirmed start to the controller. Synchronous and idempotent per
			* `(workspaceId, planId)`: the first caller owns the run and its origin, so a
			* remount, a second click or a different chat can never replace them.
			*/
			track(input) {
				if (this.disposed) return;
				const key = `${input.workspaceId}:${input.planId}`;
				const existing = this.runs.get(key);
				if (existing !== void 0) {
					if (input.status !== void 0 && input.status !== null && !existing.terminal) this.apply(key, input.status);
					return;
				}
				const settled = input.status !== void 0 && input.status !== null && terminalPhase(input.status.phase);
				this.commit({
					runId: input.planId,
					planId: input.planId,
					workspaceId: input.workspaceId,
					originSessionId: input.originSessionId === "" ? null : input.originSessionId,
					status: input.status ?? null,
					terminal: settled,
					degraded: false,
					noticeDismissed: false
				});
				if (settled) {
					this.settle(key);
					return;
				}
				this.schedule(key);
			}
			/**
			* Adopt a run the Host already holds (fresh client, remount, reload). The
			* origin must come from the Host, never from the mounted chat; `null` keeps the
			* run visible in Release without attributing it to any conversation.
			*/
			adopt(input) {
				if (this.disposed) return;
				const key = `${input.workspaceId}:${input.planId}`;
				if (this.runs.has(key)) return;
				this.track({
					workspaceId: input.workspaceId,
					planId: input.planId,
					originSessionId: input.originSessionId ?? "",
					status: input.status
				});
			}
			/** The start response arrived late; only the status is adopted, never a new run. */
			applyStartStatus(workspaceId, planId, status) {
				if (this.disposed) return;
				const key = `${workspaceId}:${planId}`;
				if (!this.runs.has(key)) return;
				this.apply(key, status);
			}
			/** Restart status reads for a degraded run; never touches the Host write path. */
			retry(workspaceId, planId) {
				if (this.disposed) return;
				const key = `${workspaceId}:${planId}`;
				const entry = this.runs.get(key);
				if (entry === void 0 || entry.terminal) return;
				this.failures.set(key, 0);
				this.commit({
					...entry,
					degraded: false
				});
				this.schedule(key);
			}
			/** Forget a run whose start was refused, so no card claims a run that never began. */
			drop(workspaceId, planId) {
				const key = `${workspaceId}:${planId}`;
				if (!this.runs.delete(key)) return;
				this.pending.delete(key);
				this.failures.delete(key);
				this.snapshot = { entries: [...this.runs.values()] };
				for (const listener of [...this.listeners]) listener();
			}
			/** Close the app notice only: the originating conversation keeps its card. */
			dismiss(workspaceId, planId) {
				const key = `${workspaceId}:${planId}`;
				const entry = this.runs.get(key);
				if (entry === void 0) return;
				this.commit({
					...entry,
					noticeDismissed: true
				});
			}
			/** Runs visible in one conversation: only those that started there. */
			forSession(sessionId) {
				return this.snapshot.entries.filter((entry) => entry.originSessionId === sessionId);
			}
			/** Undismissed terminal runs, oldest first: the app notice reads this. */
			terminal() {
				return this.snapshot.entries.filter((entry) => entry.terminal && !entry.noticeDismissed);
			}
			entry(workspaceId, planId) {
				return this.runs.get(`${workspaceId}:${planId}`);
			}
			/** Stop every timer and ignore late replies; used by plugin disposal. */
			dispose() {
				this.disposed = true;
				for (const timer of this.timers) clearTimeout(timer);
				this.timers.clear();
				this.pending.clear();
				this.listeners.clear();
			}
			commit(entry) {
				this.runs.set(`${entry.workspaceId}:${entry.planId}`, entry);
				this.snapshot = { entries: [...this.runs.values()] };
				for (const listener of [...this.listeners]) listener();
			}
			apply(key, status) {
				const entry = this.runs.get(key);
				if (entry === void 0 || entry.terminal) return;
				const terminal = terminalPhase(status.phase);
				this.commit({
					...entry,
					status,
					terminal,
					degraded: false
				});
				if (terminal) this.settle(key);
			}
			settle(key) {
				const pending = this.pending.get(key);
				this.pending.delete(key);
				pending?.catch(() => void 0);
				this.failures.delete(key);
			}
			/** One in-flight read loop per run; repeated calls never start a second. */
			schedule(key) {
				if (this.disposed || this.pending.has(key)) return;
				const task = this.loop(key).finally(() => {
					this.pending.delete(key);
				});
				this.pending.set(key, task);
			}
			async loop(key) {
				if (this.runs.get(key) === void 0) return;
				for (let poll = 0; poll < this.maxPolls; poll += 1) {
					await new Promise((resolve) => {
						const handle = setTimeout(() => {
							this.timers.delete(handle);
							resolve();
						}, this.intervalMs);
						this.timers.add(handle);
					});
					if (this.disposed) return;
					const current = this.runs.get(key);
					if (current === void 0 || current.terminal) return;
					const read = await this.read(current.workspaceId, current.planId).catch(() => void 0);
					if (this.disposed) return;
					if (read === void 0 || read.status === null) {
						const misses = (this.failures.get(key) ?? 0) + 1;
						this.failures.set(key, misses);
						if (misses >= 5 && !current.degraded) this.commit({
							...current,
							degraded: true
						});
						continue;
					}
					this.failures.set(key, 0);
					this.apply(key, read.status);
					if (this.runs.get(key)?.terminal === true) return;
				}
				const last = this.runs.get(key);
				if (last !== void 0 && !last.terminal && !last.degraded) this.commit({
					...last,
					degraded: true
				});
			}
		};
		/** Human-readable line shared by the card, the notice and the pane. */
		function describeSyncStatus(entry) {
			const status = entry.status;
			if (status === null) return entry.degraded ? "status unavailable — retry read" : "starting";
			const counts = `${status.succeeded} succeeded, ${status.failed} failed, ${status.unknown} unknown, ${status.skipped} skipped`;
			return `${status.phase} · batch ${status.batch}/${status.batches} · ${status.processed}/${status.pushTotal} files · ${counts}${status.message ? ` · ${status.message}` : ""}`;
		}
		/** Full-width card above the composer of the originating conversation. */
		function SyncStatusDock({ sessionId, controller }) {
			const entries = (0, react.useSyncExternalStore)(controller.subscribe, controller.getSnapshot, () => EMPTY).entries.filter((entry) => entry.originSessionId === sessionId);
			if (entries.length === 0) return null;
			return (0, react.createElement)("div", {
				role: "status",
				"aria-label": "Release Sync status"
			}, ...entries.map((entry) => (0, react.createElement)("div", {
				key: entry.runId,
				"data-run": entry.runId
			}, (0, react.createElement)("strong", null, entry.terminal ? `Sync ${entry.status?.phase === "finished" ? "finished" : "stopped"} · run ${entry.runId.slice(0, 8)}` : `Sync ${entry.status?.phase ?? "running"} · run ${entry.runId.slice(0, 8)}`), (0, react.createElement)("p", null, describeSyncStatus(entry)), entry.degraded && !entry.terminal ? (0, react.createElement)("button", {
				type: "button",
				onClick: () => controller.retry(entry.workspaceId, entry.planId)
			}, "Retry status read") : null)));
		}
		/** One dismissible terminal notice per run; it never steals focus by itself. */
		function SyncStatusNotice({ controller, onOpenSession }) {
			const latest = (0, react.useSyncExternalStore)(controller.subscribe, controller.getSnapshot, () => EMPTY).entries.filter((entry) => entry.terminal && !entry.noticeDismissed).at(-1);
			if (latest === void 0) return null;
			const succeeded = latest.status?.phase === "finished";
			return (0, react.createElement)("div", {
				role: "status",
				"aria-label": "Release Sync finished",
				"data-run": latest.runId
			}, (0, react.createElement)("p", null, succeeded ? `Release Sync finished: ${latest.status?.succeeded ?? 0} of ${latest.status?.pushTotal ?? 0} files.` : `Release Sync stopped: ${latest.status?.failed ?? 0} failed, ${latest.status?.unknown ?? 0} unknown, ${latest.status?.skipped ?? 0} skipped.`), onOpenSession !== void 0 ? (0, react.createElement)("button", {
				type: "button",
				onClick: () => onOpenSession(latest.originSessionId)
			}, "View in chat") : null, (0, react.createElement)("button", {
				type: "button",
				onClick: () => controller.dismiss(latest.workspaceId, latest.planId)
			}, "Dismiss"));
		}
		/**
		* Register the controller, the session-scoped card and the single app notice.
		* `read` is the Host status read; nothing here can execute a Sync.
		*/
		function mountSyncStatusClient(ctx, read) {
			const controller = new SyncRunController(read);
			const openSession = (sessionId) => {
				(ctx.get?.("uiWorkspace"))?.openSession?.(sessionId);
			};
			ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
				name: "conversation.input.dock",
				id: "workbench-sync-status",
				order: 30,
				inject: (sessionId) => ({
					sessionId,
					controller
				})
			}, SyncStatusDock));
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "workbench-sync-notice",
				inject: () => ({
					controller,
					onOpenSession: openSession
				})
			}, SyncStatusNotice));
			ctx.effect(() => () => {
				controller.dispose();
			}, "workbench-sync-status: controller disposal");
			return controller;
		}
		/** Transport ambiguity is not a refusal: the Host may have accepted the start. */
		function definitiveRefusal(code) {
			return /^(sync-busy|sync-not-held|sync-expired|sync-review-mismatch|sync-digest-mismatch|invalid-release-draft|profile-required|release-workspace-unavailable)$/u.test(code);
		}
		//#endregion
		//#region src/release/repository-address.ts
		/** Shared by the pane and Host so credential-bearing input is rejected before a request. */
		function repositoryAddress(value) {
			if (value.length > 2048 || /[\x00-\x20\x7f]/.test(value) || !/^(?:https:\/\/|ssh:\/\/(?:git@)?)(?:[A-Za-z0-9.-]+|\[[A-Fa-f0-9:]+\])(?::[0-9]+)?\/[A-Za-z0-9._~/-]+$/i.test(value)) return null;
			try {
				const url = new URL(value);
				return url.pathname === "/" ? null : url.toString();
			} catch {
				return null;
			}
		}
		//#endregion
		//#region \0dsh-css:asset
		const css = "._a2L8a_root{scrollbar-gutter:stable;overscroll-behavior:contain;min-width:0;min-height:0;color:var(--dsw-alias-label-primary);flex:auto;gap:14px;margin-right:2px;padding:12px 12px 20px;font-size:13px;line-height:18px;display:grid;overflow:hidden auto}._a2L8a_root::-webkit-scrollbar-track{margin:2px}._a2L8a_target{gap:3px;min-width:0;display:grid}._a2L8a_targetRow{grid-template-columns:minmax(64px,max-content) minmax(0,1fr);align-items:baseline;gap:10px;min-width:0;display:grid}._a2L8a_targetLabel{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:16px}._a2L8a_targetValue{overflow-wrap:anywhere;min-width:0}._a2L8a_section{gap:8px;min-width:0;display:grid}._a2L8a_sectionTitle{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;font-weight:500;line-height:16px}._a2L8a_field{gap:4px;min-width:0;display:grid}._a2L8a_fieldLabel{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:16px}._a2L8a_control{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);width:100%;min-width:0;height:28px;color:var(--dsw-alias-label-primary);font:inherit;padding:0 8px;font-size:12px;line-height:18px}select._a2L8a_control{padding-right:4px}._a2L8a_control:focus-visible{outline-offset:1px}._a2L8a_control:disabled{cursor:not-allowed;opacity:.4}._a2L8a_advanced{min-width:0}._a2L8a_advancedSummary{min-height:24px;color:var(--dsw-alias-label-secondary);cursor:pointer;align-items:center;gap:6px;font-size:12px;line-height:16px;list-style:none;display:flex}._a2L8a_advancedSummary::-webkit-details-marker{display:none}._a2L8a_advancedSummary:before{content:\"\";width:5px;height:5px;transition:transform var(--ds-transition-duration-fast) var(--ds-ease-in-out,ease);border-bottom:1px solid;border-right:1px solid;transform:rotate(-45deg)}._a2L8a_advanced[open]>._a2L8a_advancedSummary:before{transform:rotate(45deg)}._a2L8a_advancedSummary:focus-visible{outline-offset:2px;border-radius:var(--dsw-radius-sm)}._a2L8a_advancedBody{gap:8px;padding:8px 0 0 11px;display:grid}._a2L8a_scopeBadge{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);white-space:nowrap;margin-left:auto;padding:0 6px;font-size:12px;line-height:18px}._a2L8a_pickerGrid{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;min-width:0;display:grid}._a2L8a_groupList,._a2L8a_selectedList{gap:1px;min-width:0;margin:0;padding:0;list-style:none;display:grid}._a2L8a_groupRow{min-width:0}._a2L8a_groupLabel{border-radius:var(--dsw-radius-sm);cursor:pointer;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:2px 8px;min-height:24px;padding:2px 4px;display:grid}._a2L8a_groupLabel:hover{background:var(--dsw-alias-interactive-bg-hover)}._a2L8a_groupLabel input{grid-row:1/span 2;margin:3px 0 0}._a2L8a_groupLabel[data-ambiguous=true]{cursor:not-allowed}._a2L8a_groupName{overflow-wrap:anywhere;min-width:0}._a2L8a_groupModule{min-width:0;max-width:100%;color:var(--dsw-alias-label-secondary);font-family:var(--ds-font-family-code);text-align:left;overflow-wrap:anywhere;grid-area:2/2;font-size:12px;line-height:16px}._a2L8a_selectedRow{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:2px 8px;min-width:0;padding:6px 4px;display:grid}._a2L8a_selectedLabel{overflow-wrap:anywhere;grid-area:1/1;min-width:0;font-size:12px;line-height:16px}._a2L8a_selectedIssue{min-width:0;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary));overflow-wrap:anywhere;grid-area:2/1;font-size:12px;line-height:16px}._a2L8a_selectedRow>button{grid-area:1/2/span 2;align-self:center}._a2L8a_actions{gap:8px;min-width:0;display:grid}._a2L8a_action{box-sizing:border-box;border-radius:var(--dsw-radius-sm);width:100%;height:28px;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;background:0 0;border:none;justify-content:center;align-items:center;padding:0 12px;font-size:12px;font-weight:500;line-height:18px;display:inline-flex}._a2L8a_action:disabled{cursor:not-allowed;opacity:.4}._a2L8a_actionPrimary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}._a2L8a_actionPrimary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}._a2L8a_actionQuiet{border:.5px solid var(--dsw-alias-border-l3)}._a2L8a_actionInline{flex:none;width:auto}._a2L8a_actionQuiet:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}._a2L8a_status{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;line-height:16px}._a2L8a_notice{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);box-shadow:inset 1px 0 0 var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;gap:2px;margin:0;padding:7px 10px;font-size:12px;line-height:16px;display:grid}._a2L8a_alertNotice{box-shadow:inset 1px 0 0 var(--dsw-alias-state-error-primary)}._a2L8a_result{gap:10px;min-width:0;display:grid}._a2L8a_provenance{flex-wrap:wrap;align-items:center;gap:6px 8px;min-width:0;font-size:12px;line-height:16px;display:flex}._a2L8a_branchChip{border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);min-width:0;max-width:100%;color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap;align-items:center;padding:0 6px;display:inline-flex;overflow:hidden}._a2L8a_sha{color:var(--dsw-alias-label-secondary);font-family:var(--ds-font-family-code);font-size:12px}._a2L8a_fetched{color:var(--dsw-alias-label-secondary)}._a2L8a_counts{flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none;display:flex}._a2L8a_count{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);min-width:0;color:var(--dsw-alias-label-secondary);align-items:center;gap:6px;padding:1px 8px;font-size:12px;line-height:18px;display:inline-flex}._a2L8a_countValue{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;font-weight:500}._a2L8a_dot{corner-shape:round;border-radius:50%;flex:none;width:7px;height:7px}._a2L8a_dot[data-tone=added]{background:var(--dsw-alias-state-success-primary)}._a2L8a_dot[data-tone=deleted]{background:var(--dsw-alias-state-error-primary)}._a2L8a_dot[data-tone=unconfirmed]{background:var(--dsw-alias-state-warn-primary)}._a2L8a_dot[data-tone=neutral]{background:var(--dsw-alias-state-idle-primary)}._a2L8a_meta{min-width:0}._a2L8a_metaSummary{min-height:24px;color:var(--dsw-alias-label-secondary);cursor:pointer;align-items:center;gap:6px;font-size:12px;line-height:16px;list-style:none;display:flex}._a2L8a_metaSummary::-webkit-details-marker{display:none}._a2L8a_metaSummary:focus-visible{outline-offset:2px;border-radius:var(--dsw-radius-sm)}._a2L8a_metaList{grid-template-columns:minmax(64px,max-content) minmax(0,1fr);gap:3px 10px;margin:4px 0 0;font-size:12px;line-height:16px;display:grid}._a2L8a_metaTerm{color:var(--dsw-alias-label-secondary)}._a2L8a_metaValue{min-width:0;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;margin:0}._a2L8a_metaValue code{font-family:var(--ds-font-family-code)}._a2L8a_confirm{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);gap:8px;min-width:0;padding:8px;display:grid}._a2L8a_deletionControls{flex-wrap:wrap;align-items:center;gap:6px;min-width:0;display:flex}._a2L8a_selectionCount{color:var(--dsw-alias-label-secondary);margin-right:auto;font-size:12px}._a2L8a_deletionCheckbox{accent-color:var(--dsw-alias-brand-primary);margin:3px 0 0}._a2L8a_deletionCheckbox:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}._a2L8a_rows{min-width:0;margin:0;padding:0;list-style:none;display:grid}._a2L8a_row{border-radius:var(--dsw-radius-sm);grid-template-columns:auto minmax(0,1fr) auto;align-items:start;gap:8px;min-width:0;padding:6px 8px;display:grid}._a2L8a_row+._a2L8a_row{box-shadow:inset 0 .5px 0 var(--dsw-alias-border-l1)}._a2L8a_row:hover{background:var(--dsw-alias-interactive-bg-hover)}._a2L8a_row ._a2L8a_dot{margin-top:5px}._a2L8a_rowBody{gap:1px;min-width:0;display:grid}._a2L8a_rowName{min-width:0;color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap;overflow:hidden}._a2L8a_rowPath{color:var(--dsw-alias-label-secondary);font-family:var(--ds-font-family-code);overflow-wrap:anywhere;font-size:12px;line-height:16px}._a2L8a_rowTag{color:var(--dsw-alias-label-secondary);white-space:nowrap;font-size:12px;line-height:16px}._a2L8a_empty{color:var(--dsw-alias-label-secondary);margin:0;font-size:12px;line-height:16px}._a2L8a_pager{justify-content:space-between;align-items:center;gap:8px;min-width:0;display:flex}._a2L8a_pagerInfo{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;font-size:12px;line-height:16px}._a2L8a_pagerActions{gap:6px;display:flex}@media (prefers-reduced-motion:reduce){._a2L8a_advancedSummary:before{transition:none}}";
		const tagId = "@icomposer/workbench/release-draft.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@icomposer/workbench";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		var release_draft_module_css_default = {
			"action": "_a2L8a_action",
			"actionInline": "_a2L8a_actionInline",
			"actionPrimary": "_a2L8a_actionPrimary",
			"actionQuiet": "_a2L8a_actionQuiet",
			"actions": "_a2L8a_actions",
			"advanced": "_a2L8a_advanced",
			"advancedBody": "_a2L8a_advancedBody",
			"advancedSummary": "_a2L8a_advancedSummary",
			"alertNotice": "_a2L8a_alertNotice",
			"branchChip": "_a2L8a_branchChip",
			"confirm": "_a2L8a_confirm",
			"control": "_a2L8a_control",
			"count": "_a2L8a_count",
			"countValue": "_a2L8a_countValue",
			"counts": "_a2L8a_counts",
			"deletionCheckbox": "_a2L8a_deletionCheckbox",
			"deletionControls": "_a2L8a_deletionControls",
			"dot": "_a2L8a_dot",
			"empty": "_a2L8a_empty",
			"fetched": "_a2L8a_fetched",
			"field": "_a2L8a_field",
			"fieldLabel": "_a2L8a_fieldLabel",
			"groupLabel": "_a2L8a_groupLabel",
			"groupList": "_a2L8a_groupList",
			"groupModule": "_a2L8a_groupModule",
			"groupName": "_a2L8a_groupName",
			"groupRow": "_a2L8a_groupRow",
			"meta": "_a2L8a_meta",
			"metaList": "_a2L8a_metaList",
			"metaSummary": "_a2L8a_metaSummary",
			"metaTerm": "_a2L8a_metaTerm",
			"metaValue": "_a2L8a_metaValue",
			"notice": "_a2L8a_notice",
			"pager": "_a2L8a_pager",
			"pagerActions": "_a2L8a_pagerActions",
			"pagerInfo": "_a2L8a_pagerInfo",
			"pickerGrid": "_a2L8a_pickerGrid",
			"provenance": "_a2L8a_provenance",
			"result": "_a2L8a_result",
			"root": "_a2L8a_root",
			"row": "_a2L8a_row",
			"rowBody": "_a2L8a_rowBody",
			"rowName": "_a2L8a_rowName",
			"rowPath": "_a2L8a_rowPath",
			"rowTag": "_a2L8a_rowTag",
			"rows": "_a2L8a_rows",
			"scopeBadge": "_a2L8a_scopeBadge",
			"section": "_a2L8a_section",
			"sectionTitle": "_a2L8a_sectionTitle",
			"selectedIssue": "_a2L8a_selectedIssue",
			"selectedLabel": "_a2L8a_selectedLabel",
			"selectedList": "_a2L8a_selectedList",
			"selectedRow": "_a2L8a_selectedRow",
			"selectionCount": "_a2L8a_selectionCount",
			"sha": "_a2L8a_sha",
			"status": "_a2L8a_status",
			"target": "_a2L8a_target",
			"targetLabel": "_a2L8a_targetLabel",
			"targetRow": "_a2L8a_targetRow",
			"targetValue": "_a2L8a_targetValue"
		};
		//#endregion
		//#region src/client/release-draft.ts
		const SOURCE_LEVELS = [
			"Platform",
			"BusinessCore",
			"BusinessRegion",
			"Tenant"
		];
		const scopeKeyOf = (entry) => JSON.stringify([
			entry.recordUsage,
			entry.module,
			entry.group
		]);
		const optionLabel = (entry) => `${entry.recordUsage} / ${entry.module} / ${entry.group}`;
		/** Presentation helpers for the pane; no data shape changes. */
		const fileNameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
		const commitLabel = (commit) => commit.slice(0, 8);
		const fetchedLabel = (iso) => {
			const at = new Date(iso);
			return Number.isNaN(at.getTime()) ? iso : `${at.toISOString().slice(11, 19)} UTC`;
		};
		/** Same order as the Advanced overrides form and the draft payload: usage / module / group. */
		const scopeLabel = (entry) => [
			entry.recordUsage,
			entry.module,
			entry.group
		].filter((part) => typeof part === "string" && part.length > 0).join(" / ");
		const categoryLabel = (category) => category === "unconfirmed" ? "unconfirmed" : category;
		/** The server resolves the selection against its own current plan rows. */
		const selectionPayload = (current) => current.all ? {
			kind: "all",
			exceptions: [...current.keys]
		} : {
			kind: "keys",
			keys: [...current.keys]
		};
		/**
		* Read-only path-membership result. The list holds added and deleted
		* project-relative paths and their counts; there is no changed/unchanged
		* category and no code pane, because file contents are never compared.
		* Diagnostics (an incomplete scoped download, an ambiguous group) stay visible
		* above the path list so a missing deletion can never look like agreement, and
		* an empty list never claims more than the wider state proves.
		*/
		function DiffPreview({ context, workspaceId, draft, originSessionId, controller, branchReady = true, connecting = false }) {
			const [summary, setSummary] = (0, react.useState)(null);
			const [page, setPage] = (0, react.useState)(null);
			const [offset, setOffset] = (0, react.useState)(0);
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)("");
			const [syncPreview, setSyncPreview] = (0, react.useState)(null);
			const [syncRun, setSyncRun] = (0, react.useState)(null);
			const [selection, setSelection] = (0, react.useState)(null);
			const [confirmState, setConfirmState] = (0, react.useState)(null);
			const [deleteRepository, setDeleteRepository] = (0, react.useState)("");
			const [deleteBranches, setDeleteBranches] = (0, react.useState)({
				state: "idle",
				identity: ""
			});
			const [deleteBranch, setDeleteBranch] = (0, react.useState)("");
			const [deleteMessage, setDeleteMessage] = (0, react.useState)("");
			const [deleting, setDeleting] = (0, react.useState)(false);
			const [deleteError, setDeleteError] = (0, react.useState)("");
			const request = (0, react.useRef)(null);
			(0, react.useEffect)(() => () => request.current?.abort(), []);
			const step = 100;
			const run = async (operation) => {
				if (request.current) return;
				const abort = new AbortController();
				request.current = abort;
				setError("");
				setBusy(true);
				try {
					await operation(abort.signal);
				} finally {
					request.current = null;
					if (!abort.signal.aborted) setBusy(false);
				}
			};
			const readPage = async (planId, next, signal) => {
				const result = await postAction("release-draft", {
					operation: "page",
					workspaceId,
					planId,
					offset: next,
					limit: step
				}, signal);
				if (signal.aborted) return;
				if (result.ok) {
					setPage(result.result);
					setOffset(next);
				} else {
					if (result.error.code === "stale-preview") {
						setSummary(null);
						setPage(null);
						setSelection(null);
						setConfirmState(null);
					}
					setError(result.error.message);
				}
			};
			const generate = () => {
				if (connecting) return;
				run(async (signal) => {
					setSummary(null);
					setPage(null);
					setSelection(null);
					setConfirmState(null);
					const result = await postAction("release-draft", {
						operation: "prepare",
						workspaceId,
						target: context.target,
						revision: draft.revision
					}, signal);
					if (signal.aborted) return;
					if (!result.ok) {
						setError(result.error.message);
						return;
					}
					setSummary(result.result);
					await readPage(result.result.id, 0, signal);
				});
			};
			const tracked = (0, react.useSyncExternalStore)(controller.subscribe, controller.getSnapshot, () => ({ entries: [] })).entries.find((entry) => entry.workspaceId === workspaceId && entry.planId === syncPreview?.planId) ?? null;
			(0, react.useEffect)(() => {
				if (tracked?.status) setSyncRun(tracked.status);
			}, [tracked?.status]);
			(0, react.useEffect)(() => {
				const status = context.syncStatus;
				if (!status) return;
				setSyncRun(status);
				const verified = context.syncOrigin;
				controller.adopt({
					workspaceId,
					planId: status.planId,
					originSessionId: verified !== void 0 && "sessionId" in verified ? verified.sessionId : null,
					status
				});
			}, [workspaceId, context.syncStatus?.planId]);
			const startSync = () => void run(async () => {
				if (!syncPreview?.planId || !syncPreview.digest || !syncPreview.reviewKey) return;
				const planId = syncPreview.planId;
				controller.track({
					workspaceId,
					planId,
					originSessionId: originSessionId ?? "",
					status: null
				});
				const started = await postAction("release-draft", {
					operation: "sync-execute",
					workspaceId,
					planId,
					digest: syncPreview.digest,
					reviewKey: syncPreview.reviewKey,
					revision: draft.revision,
					target: context.target,
					...originSessionId ? { originSessionId } : {}
				});
				if (!started.ok) {
					if (definitiveRefusal(started.error.code)) controller.drop(workspaceId, planId);
					setError(started.error.message);
					return;
				}
				controller.applyStartStatus(workspaceId, planId, started.result);
				setSyncRun(started.result);
			});
			const prepareSync = () => void run(async (signal) => {
				setSyncPreview(null);
				setSyncRun(null);
				const response = await postAction("release-draft", {
					operation: "sync-prepare",
					workspaceId,
					revision: draft.revision,
					target: context.target
				}, signal);
				if (signal.aborted) return;
				if (!response.ok) {
					setError(response.error.message);
					return;
				}
				setSyncPreview(response.result);
			});
			const changePage = (next) => void run(async (signal) => {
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
				setConfirmState({
					step: "loading",
					planId
				});
				const mapped = await postAction("release-draft", {
					operation: "delete-context",
					workspaceId,
					planId,
					digest,
					selection: selectionPayload(activeSelection)
				});
				if (!mapped.ok) {
					setConfirmState({
						step: "failed",
						planId,
						message: mapped.error.message
					});
					return;
				}
				if (mapped.result.repositoryIssue !== void 0) {
					setConfirmState({
						step: "failed",
						planId,
						message: mapped.result.repositoryIssue,
						context: mapped.result
					});
					return;
				}
				setDeleteMessage(`Delete ${mapped.result.assets} selected iComposer asset${mapped.result.assets === 1 ? "" : "s"} via Workbench`);
				setConfirmState({
					step: "ready",
					planId,
					context: mapped.result,
					repositories: mapped.result.repositories
				});
			};
			const readyConfirm = confirmState?.step === "ready" ? confirmState : null;
			(0, react.useEffect)(() => {
				if (!readyConfirm || !deleteRepository) return;
				const controller = new AbortController();
				setDeleteBranches({
					state: "loading",
					identity: deleteRepository
				});
				postAction("release-draft", {
					operation: "delete-branches",
					workspaceId,
					repository: deleteRepository
				}, controller.signal).then((result) => {
					if (controller.signal.aborted) return;
					if (!result.ok) {
						setDeleteBranches({
							state: "failed",
							identity: deleteRepository,
							message: result.error.message
						});
						return;
					}
					setDeleteBranches({
						state: "ready",
						identity: deleteRepository,
						value: result.result.branches
					});
					setDeleteBranch((current) => result.result.branches.includes(current) ? current : result.result.branches[0] ?? "");
				});
				return () => controller.abort();
			}, [
				readyConfirm?.planId,
				deleteRepository,
				workspaceId
			]);
			const confirmDeletion = async () => {
				const ready = readyConfirm;
				if (!ready || deleting || !deleteRepository || !deleteBranch || !deleteMessage.trim()) return;
				if (!summary || !activeSelection) return;
				setDeleting(true);
				setDeleteError("");
				try {
					const outcome = await postAction("release-draft", {
						operation: "delete-execute",
						workspaceId,
						planId: ready.planId,
						digest: summary.digest,
						selection: selectionPayload(activeSelection),
						repository: deleteRepository,
						branch: deleteBranch,
						commitMessage: deleteMessage.trim()
					});
					if (!outcome.ok) {
						setDeleteError(outcome.error.message);
						return;
					}
					finishRemoval(ready.planId, outcome.result);
					setDeleteRepository("");
					setDeleteBranches({
						state: "idle",
						identity: ""
					});
					setDeleteBranch("");
					setDeleteError("");
				} finally {
					setDeleting(false);
				}
			};
			const finishRemoval = (planId, run) => {
				setConfirmState({
					step: "done",
					planId,
					run
				});
				setSelection(null);
			};
			const stored = context.draft;
			const scopeList = draft.scopes ?? [];
			const storedScopes = stored.scopes ?? [];
			const sameScopes = scopeList.length === storedScopes.length && scopeList.every((entry, index) => scopeKeyOf(entry) === scopeKeyOf(storedScopes[index]));
			const saved = draft.revision > 0 && draft.revision === stored.revision && draft.repository === stored.repository && draft.branch === stored.branch && draft.subdirectory === stored.subdirectory && sameScopes && draft.legacyScope === void 0 && stored.legacyScope === void 0;
			/**
			* The first failing precondition, in the order the Release pane asks for it.
			* While a branch lookup is in flight the branch is undecided, not unconnected,
			* so the player is told to wait rather than to connect again.
			*/
			const reason = !context.target ? context.targetIssue?.message ?? "Select a Profile in the Profile Picker." : draft.legacyScope ? "Repair the saved Advanced overrides: select complete scopes or clear them." : !saved ? "Save the draft to compare the fetched branch." : !connecting && (!branchReady || !draft.branch || !draft.repository) ? "Connect the repository and choose a branch." : connecting ? "Waiting for the branch check to finish." : "";
			const emptyText = summary && page && page.matched === 0 ? summary.totals.unconfirmed > 0 ? `No confirmed differences. ${summary.totals.unconfirmed} path${summary.totals.unconfirmed === 1 ? " is an unconfirmed addition" : "s are unconfirmed additions"}.` : summary.diagnostics.length > 0 ? "No differences were found among the paths this read covered." : "No added or deleted paths in this scope." : "";
			const shown = page ? `${offset + 1}–${offset + page.items.length} of ${page.matched}` : "";
			const activeSelection = summary && selection?.planId === summary.id ? selection : null;
			const selectedCount = !summary || !activeSelection ? 0 : activeSelection.all ? Math.max(0, summary.totals.deleted - activeSelection.keys.size) : activeSelection.keys.size;
			const toggleDeleted = (key) => {
				if (!summary || busy || reason) return;
				setSelection((previous) => {
					const current = previous?.planId === summary.id ? previous : {
						planId: summary.id,
						all: false,
						keys: /* @__PURE__ */ new Set()
					};
					const keys = new Set(current.keys);
					if (keys.has(key)) keys.delete(key);
					else keys.add(key);
					return {
						...current,
						keys
					};
				});
				setConfirmState(null);
			};
			return (0, react.createElement)("section", {
				className: release_draft_module_css_default.result,
				"aria-label": "Release comparison"
			}, (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionPrimary}`,
				disabled: busy || reason !== "",
				"aria-busy": busy ? "true" : void 0,
				onClick: generate
			}, busy ? "Loading…" : error ? "Retry diff" : "Generate diff"), (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				disabled: busy || reason !== "",
				onClick: prepareSync
			}, "Prepare Sync")), syncPreview ? (0, react.createElement)("div", {
				className: release_draft_module_css_default.section,
				role: "region",
				"aria-label": "Sync preview"
			}, (0, react.createElement)("p", { className: release_draft_module_css_default.sectionTitle }, syncPreview.executable ? "Sync preview · ready to confirm" : "Sync preview · execution unavailable"), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `Commit ${syncPreview.commit}; ${syncPreview.profile} / ${syncPreview.tenant}`), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `Scope: ${syncPreview.scopes.length ? syncPreview.scopes.map(scopeLabel).join("; ") : "All eligible non-Platform scopes"}. Platform excluded.`), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, "Native push metadata stays in the temporary project and is not copied to this workspace."), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `${syncPreview.selectedFiles} Git files; ${syncPreview.replaceLocal} existing local paths to replace; ${syncPreview.removeLocal} local-only paths; ${syncPreview.batches} planned batches. Unselected local groups were not scanned.`), syncPreview.changedRoots !== void 0 ? (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `${syncPreview.changedRoots} groups to replace; ${syncPreview.unchangedRoots ?? 0} identical groups kept in place. All eligible Git files remain in the remote plan.`) : null, syncPreview.remote ? (0, react.createElement)("div", { "aria-label": "Remote classification" }, (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `Create in ${syncPreview.tenant}: ${syncPreview.remote.create.length} (creation unavailable); Update existing: ${syncPreview.remote.update.length}; Unconfirmed: ${syncPreview.remote.unconfirmed.length}.`), ...syncPreview.remote.update.map((path) => (0, react.createElement)("p", {
				key: `update:${path}`,
				className: release_draft_module_css_default.status
			}, `Update existing: ${path}`)), ...syncPreview.remote.unconfirmed.map((item) => (0, react.createElement)("p", {
				key: `unconfirmed:${item.path}`,
				className: release_draft_module_css_default.status
			}, `Unconfirmed: ${item.path} — ${item.reason}`))) : null, syncPreview.creation ? (0, react.createElement)("div", { "aria-label": "Creation metadata" }, (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `Committed creation metadata: ${syncPreview.creation.metadata} (${syncPreview.creation.tracked} tracked). Missing required fields: ${syncPreview.creation.missing.length ? syncPreview.creation.missing.join(", ") : "none"}.`), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, syncPreview.creation.blocked), ...syncPreview.creation.issues.map((item) => (0, react.createElement)("p", {
				key: `metadata:${item.path}`,
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`
			}, `${item.path}: ${item.reason}`))) : null, ...syncPreview.issues.map((issue, index) => (0, react.createElement)("p", {
				key: index,
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`
			}, `${issue.path ? issue.path + ": " : ""}${issue.reason}`)), syncPreview.executable ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionPrimary}`,
				disabled: busy || syncRun !== null && !["finished", "blocked"].includes(syncRun.phase),
				onClick: startSync
			}, "Sync now")) : (0, react.createElement)("p", { className: release_draft_module_css_default.status }, syncPreview.blockedReason ?? "Resolve the listed blockers before Sync can run.")) : null, syncRun ? (0, react.createElement)("div", {
				className: release_draft_module_css_default.section,
				role: "status",
				"aria-label": "Sync progress"
			}, (0, react.createElement)("p", { className: release_draft_module_css_default.sectionTitle }, `Sync ${syncRun.phase}`), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `${syncRun.replaced}/${syncRun.replaceTotal} scope groups switched; batch ${syncRun.batch}/${syncRun.batches}; ${syncRun.processed}/${syncRun.pushTotal} files; ${Math.round(syncRun.elapsedMs / 1e3)}s`), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `${syncRun.succeeded} succeeded, ${syncRun.failed} failed, ${syncRun.unknown} unknown, ${syncRun.skipped} skipped`), syncRun.conflicts.length ? (0, react.createElement)("p", {
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
				role: "alert"
			}, `${syncRun.conflicts.length} file(s) need a conflict strategy: ${syncRun.conflicts.slice(0, 5).join(", ")}${syncRun.conflicts.length > 5 ? " …" : ""}`) : null, syncRun.message ? (0, react.createElement)("p", {
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
				role: "alert"
			}, syncRun.message) : null, (0, react.createElement)("p", { className: release_draft_module_css_default.status }, "API and Function push results require explicit save and compile evidence. Other unverified outcomes are reported as unknown."), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, syncRun.origin && "sessionId" in syncRun.origin ? "Start and outcome were recorded in this chat's session." : `Chat status was not recorded (${syncRun.origin?.reason ?? "no originating session"}).`)) : null, reason ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, reason) : null, error ? (0, react.createElement)("p", {
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
				role: "alert"
			}, error) : null, summary ? (0, react.createElement)("div", { className: release_draft_module_css_default.result }, (0, react.createElement)("div", { className: release_draft_module_css_default.provenance }, (0, react.createElement)("span", {
				className: release_draft_module_css_default.branchChip,
				title: summary.source.repository
			}, summary.source.branch), (0, react.createElement)("code", {
				className: release_draft_module_css_default.sha,
				title: summary.source.commit
			}, commitLabel(summary.source.commit)), summary.source.fetchedAt ? (0, react.createElement)("span", { className: release_draft_module_css_default.fetched }, `fetched ${fetchedLabel(summary.source.fetchedAt)}`) : null), (0, react.createElement)("ul", {
				className: release_draft_module_css_default.counts,
				"aria-label": "Path totals"
			}, (0, react.createElement)("li", {
				className: release_draft_module_css_default.count,
				key: "added"
			}, (0, react.createElement)("span", {
				className: release_draft_module_css_default.dot,
				"data-tone": "added",
				"aria-hidden": "true"
			}), (0, react.createElement)("span", null, "added: "), (0, react.createElement)("span", { className: release_draft_module_css_default.countValue }, String(summary.totals.added))), (0, react.createElement)("li", {
				className: release_draft_module_css_default.count,
				key: "deleted"
			}, (0, react.createElement)("span", {
				className: release_draft_module_css_default.dot,
				"data-tone": "deleted",
				"aria-hidden": "true"
			}), (0, react.createElement)("span", null, "deleted: "), (0, react.createElement)("span", { className: release_draft_module_css_default.countValue }, String(summary.totals.deleted))), summary.totals.unconfirmed > 0 ? (0, react.createElement)("li", {
				className: release_draft_module_css_default.count,
				key: "unconfirmed"
			}, (0, react.createElement)("span", {
				className: release_draft_module_css_default.dot,
				"data-tone": "unconfirmed",
				"aria-hidden": "true"
			}), (0, react.createElement)("span", null, "unconfirmed additions: "), (0, react.createElement)("span", { className: release_draft_module_css_default.countValue }, String(summary.totals.unconfirmed))) : null), summary.diagnostics.length ? (0, react.createElement)("ul", {
				className: release_draft_module_css_default.rows,
				"aria-label": "Diagnostics"
			}, ...summary.diagnostics.map((entry, index) => (0, react.createElement)("li", {
				key: `${entry.reason}-${index}`,
				className: release_draft_module_css_default.notice
			}, (0, react.createElement)("span", null, scopeLabel(entry.scope)), (0, react.createElement)("span", null, entry.reason)))) : null, (0, react.createElement)("details", { className: release_draft_module_css_default.meta }, (0, react.createElement)("summary", { className: release_draft_module_css_default.metaSummary }, "Details"), (0, react.createElement)("dl", { className: release_draft_module_css_default.metaList }, (0, react.createElement)("dt", { className: release_draft_module_css_default.metaTerm }, "Repository"), (0, react.createElement)("dd", { className: release_draft_module_css_default.metaValue }, (0, react.createElement)("code", null, summary.source.repository)), (0, react.createElement)("dt", { className: release_draft_module_css_default.metaTerm }, "Branch"), (0, react.createElement)("dd", { className: release_draft_module_css_default.metaValue }, summary.source.branch), (0, react.createElement)("dt", { className: release_draft_module_css_default.metaTerm }, "Commit"), (0, react.createElement)("dd", { className: release_draft_module_css_default.metaValue }, (0, react.createElement)("code", null, summary.source.commit)), summary.source.subdirectory ? (0, react.createElement)("dt", { className: release_draft_module_css_default.metaTerm }, "Subdirectory") : null, summary.source.subdirectory ? (0, react.createElement)("dd", { className: release_draft_module_css_default.metaValue }, summary.source.subdirectory) : null, (0, react.createElement)("dt", { className: release_draft_module_css_default.metaTerm }, "Fetched"), (0, react.createElement)("dd", { className: release_draft_module_css_default.metaValue }, summary.source.fetchedAt), (0, react.createElement)("dt", { className: release_draft_module_css_default.metaTerm }, "Scope"), (0, react.createElement)("dd", { className: release_draft_module_css_default.metaValue }, "scopes" in summary ? summary.scopes.map((entry) => `${scopeLabel(entry)}${entry.reason ? ` — ${entry.reason}` : ""}`).join("; ") : scopeLabel(summary.scope)))), emptyText ? (0, react.createElement)("p", { className: release_draft_module_css_default.empty }, emptyText) : null, summary.totals.deleted > 0 ? (0, react.createElement)("div", {
				className: release_draft_module_css_default.deletionControls,
				role: "group",
				"aria-label": "Deletion selection"
			}, (0, react.createElement)("span", {
				className: release_draft_module_css_default.selectionCount,
				role: "status"
			}, `${selectedCount} selected`), (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet} ${release_draft_module_css_default.actionInline}`,
				disabled: busy || !!reason || confirmState !== null,
				onClick: () => {
					setSelection({
						planId: summary.id,
						all: true,
						keys: /* @__PURE__ */ new Set()
					});
					setConfirmState(null);
				}
			}, "Select all"), (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet} ${release_draft_module_css_default.actionInline}`,
				disabled: busy || !!reason || selectedCount === 0 || confirmState !== null,
				onClick: () => {
					setSelection(null);
					setConfirmState(null);
				}
			}, "Clear selection"), (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet} ${release_draft_module_css_default.actionInline}`,
				disabled: busy || !!reason || selectedCount === 0 || confirmState !== null,
				onClick: () => void beginRemoval()
			}, "Remove")) : null, confirmState === null ? null : confirmState.step === "loading" ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Reading assets, repositories and branches…") : confirmState.step === "failed" ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("p", {
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
				role: "alert"
			}, confirmState.message), (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				onClick: () => setConfirmState(null)
			}, "Close")) : confirmState.step === "ready" ? (() => {
				const ready = confirmState;
				const context2 = ready.context;
				const ineligible = context2.units.filter((unit) => unit.blocked !== void 0);
				const blocked = context2.rejected.length > 0 || ineligible.length > 0 || context2.assets === 0;
				return (0, react.createElement)("div", {
					className: release_draft_module_css_default.confirm,
					role: "group",
					"aria-label": "Confirm deletion"
				}, (0, react.createElement)("h4", { className: release_draft_module_css_default.sectionTitle }, `${context2.assets} asset${context2.assets === 1 ? "" : "s"} will be deleted from ${context2.environment} / ${context2.tenant}`), (0, react.createElement)("ul", {
					className: release_draft_module_css_default.rows,
					"aria-label": "Assets to delete"
				}, ...context2.units.map((unit) => (0, react.createElement)("li", {
					key: `${unit.icmpGroup}/${unit.name}`,
					className: release_draft_module_css_default.row,
					title: unit.path
				}, (0, react.createElement)("span", {
					className: release_draft_module_css_default.dot,
					"data-tone": "deleted",
					"aria-hidden": "true"
				}), (0, react.createElement)("span", { className: release_draft_module_css_default.rowBody }, (0, react.createElement)("span", { className: release_draft_module_css_default.rowName }, unit.name), (0, react.createElement)("span", { className: release_draft_module_css_default.rowPath }, `${unit.icmpGroup} · ${unit.files.length} file${unit.files.length === 1 ? "" : "s"} · ${unit.path}`))))), context2.rejected.length > 0 ? (0, react.createElement)("p", {
					className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
					role: "alert"
				}, `${context2.rejected.length} selected row(s) cannot be mapped to an iComposer asset: ${context2.rejected.map((entry) => entry.path).join(", ")}. Clear them from the selection to continue.`) : null, ineligible.length > 0 ? (0, react.createElement)("p", {
					className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
					role: "alert"
				}, `${ineligible.length} of ${context2.selected} selected asset(s) cannot be deleted from here: ${ineligible[0].blocked.reason}. Clear them from the selection to continue.`) : null, (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Repository"), (0, react.createElement)("select", {
					className: release_draft_module_css_default.control,
					value: deleteRepository,
					disabled: deleting,
					onChange: (event) => {
						setDeleteRepository(event.currentTarget.value);
						setDeleteBranch("");
					}
				}, (0, react.createElement)("option", { value: "" }, "Choose a repository"), ...ready.repositories.map((item) => (0, react.createElement)("option", {
					key: item.url,
					value: item.url
				}, item.label)))), deleteRepository === "" ? null : deleteBranches.state === "loading" ? (0, react.createElement)("p", {
					className: release_draft_module_css_default.status,
					role: "status"
				}, "Reading branches…") : deleteBranches.state === "failed" ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("p", {
					className: release_draft_module_css_default.notice,
					role: "alert"
				}, deleteBranches.message ?? "The branch list could not be read."), (0, react.createElement)("button", {
					type: "button",
					className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
					onClick: () => setDeleteRepository((current) => current ? `${current}` : " ")
				}, "Retry branches")) : (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Branch"), (0, react.createElement)("select", {
					className: release_draft_module_css_default.control,
					value: deleteBranch,
					disabled: deleting,
					onChange: (event) => setDeleteBranch(event.currentTarget.value)
				}, (0, react.createElement)("option", { value: "" }, "Choose a branch"), ...(deleteBranches.value ?? []).map((name) => (0, react.createElement)("option", {
					key: name,
					value: name
				}, name)))), (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Commit message"), (0, react.createElement)("input", {
					className: release_draft_module_css_default.control,
					value: deleteMessage,
					maxLength: 255,
					disabled: deleting,
					onChange: (event) => setDeleteMessage(event.currentTarget.value)
				})), deleteError ? (0, react.createElement)("p", {
					className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
					role: "alert"
				}, deleteError) : null, (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
					type: "button",
					className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
					disabled: deleting,
					onClick: () => setConfirmState(null)
				}, "Cancel"), (0, react.createElement)("button", {
					type: "button",
					className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionPrimary}`,
					disabled: deleting || blocked || !deleteRepository || !deleteBranch || !deleteMessage.trim(),
					onClick: () => void confirmDeletion()
				}, deleting ? "Deleting…" : `Delete ${context2.assets} asset${context2.assets === 1 ? "" : "s"}`)));
			})() : (0, react.createElement)("div", {
				className: release_draft_module_css_default.confirm,
				role: "group",
				"aria-label": "Deletion result"
			}, (0, react.createElement)("h4", { className: release_draft_module_css_default.sectionTitle }, confirmState.run.complete ? `${confirmState.run.deleted} removal request${confirmState.run.deleted === 1 ? "" : "s"} succeeded (upstream HTTP 200)` : `${confirmState.run.deleted} of ${confirmState.run.requested} removal requests succeeded (upstream HTTP 200)`), confirmState.run.complete ? null : (0, react.createElement)("p", {
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
				role: "alert"
			}, confirmState.run.stoppedReason ?? (confirmState.run.unconfirmed > 0 ? "Some removal requests did not return HTTP 200. Review their status before retrying." : "Some removal requests did not succeed. Review their status before retrying.")), (0, react.createElement)("ul", {
				className: release_draft_module_css_default.rows,
				"aria-label": "Deletion results"
			}, ...confirmState.run.results.map((entry) => (0, react.createElement)("li", {
				key: `${entry.icmpGroup}/${entry.name}`,
				className: release_draft_module_css_default.row
			}, (0, react.createElement)("span", {
				className: release_draft_module_css_default.dot,
				"data-tone": entry.status === "deleted" ? "added" : "deleted",
				"aria-hidden": "true"
			}), (0, react.createElement)("span", { className: release_draft_module_css_default.rowBody }, (0, react.createElement)("span", { className: release_draft_module_css_default.rowName }, entry.name), (0, react.createElement)("span", { className: release_draft_module_css_default.rowPath }, `${entry.status === "deleted" ? "Removal request succeeded" : entry.status === "unconfirmed" && entry.upstreamStatus !== void 0 && entry.upstreamStatus >= 200 && entry.upstreamStatus < 300 ? "Removal request acknowledged · outcome unconfirmed" : entry.status}${entry.upstreamStatus !== void 0 ? ` · upstream HTTP ${entry.upstreamStatus}` : ""}${entry.reason ? ` · ${entry.reason}` : entry.reply ? ` · reply: ${entry.reply}` : ""}`))))), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, confirmState.run.complete ? "Each removal request returned upstream HTTP 200." : "Review the results before taking further action."), (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				onClick: () => setConfirmState(null)
			}, "Close"))), page?.items.length ? (0, react.createElement)("ul", {
				className: release_draft_module_css_default.rows,
				"aria-label": "Compared paths"
			}, ...page.items.map((item) => (0, react.createElement)("li", {
				key: item.key,
				className: release_draft_module_css_default.row,
				title: item.path
			}, item.category === "deleted" ? (0, react.createElement)("input", {
				type: "checkbox",
				className: release_draft_module_css_default.deletionCheckbox,
				"aria-label": `Select deletion: ${item.path}`,
				checked: activeSelection ? activeSelection.all ? !activeSelection.keys.has(item.key) : activeSelection.keys.has(item.key) : false,
				disabled: busy || !!reason,
				onChange: () => toggleDeleted(item.key)
			}) : (0, react.createElement)("span", {
				className: release_draft_module_css_default.dot,
				"data-tone": item.category,
				"aria-hidden": "true"
			}), (0, react.createElement)("span", { className: release_draft_module_css_default.rowBody }, (0, react.createElement)("span", { className: release_draft_module_css_default.rowName }, fileNameOf(item.path)), (0, react.createElement)("span", { className: release_draft_module_css_default.rowPath }, item.path)), (0, react.createElement)("span", { className: release_draft_module_css_default.rowTag }, categoryLabel(item.category))))) : null, page && page.matched > 0 ? (0, react.createElement)("div", { className: release_draft_module_css_default.pager }, (0, react.createElement)("span", { className: release_draft_module_css_default.pagerInfo }, shown), (0, react.createElement)("div", { className: release_draft_module_css_default.pagerActions }, offset > 0 ? (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet} ${release_draft_module_css_default.actionInline}`,
				disabled: busy,
				onClick: () => changePage(Math.max(0, offset - step))
			}, "Previous paths") : null, page.next !== null ? (0, react.createElement)("button", {
				type: "button",
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet} ${release_draft_module_css_default.actionInline}`,
				disabled: busy,
				onClick: () => changePage(page.next)
			}, "Next paths") : null)) : null) : null);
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
		function resolveScope(session, workspaces) {
			const current = resolveCurrentWorkspace(session, void 0, workspaces);
			return current.kind === "workspace" ? {
				workspaceId: current.workspaceId,
				sessionId: current.sessionId,
				identity: JSON.stringify([
					current.sessionId,
					current.workspaceId,
					current.canonicalPath
				])
			} : null;
		}
		function DraftForm({ scope, context, refresh, controller }) {
			const [draft, setDraft] = (0, react.useState)(context.draft);
			const [busy, setBusy] = (0, react.useState)(false);
			const [message, setMessage] = (0, react.useState)("");
			const [discovery, setDiscovery] = (0, react.useState)();
			const [discovering, setDiscovering] = (0, react.useState)(true);
			const [remote, setRemote] = (0, react.useState)("");
			const [url, setUrl] = (0, react.useState)(context.draft.repository);
			const [branchLookup, setBranchLookup] = (0, react.useState)();
			const [connecting, setConnecting] = (0, react.useState)(false);
			const [advancedOpen, setAdvancedOpen] = (0, react.useState)(false);
			const [catalog, setCatalog] = (0, react.useState)({
				state: "idle",
				identity: ""
			});
			const [directories, setDirectories] = (0, react.useState)({
				state: "idle",
				identity: ""
			});
			const [pickerLevel, setPickerLevel] = (0, react.useState)("Tenant");
			const [pickerModule, setPickerModule] = (0, react.useState)("");
			const [pickerSearch, setPickerSearch] = (0, react.useState)("");
			const pendingLookup = (0, react.useRef)(null);
			const pendingOptions = (0, react.useRef)(null);
			const { target } = context;
			const catalogIdentity = JSON.stringify([
				scope.workspaceId,
				target?.profile,
				target?.revision,
				target?.environment,
				target?.tenant
			]);
			const directoriesIdentity = JSON.stringify([
				scope.workspaceId,
				draft.repository,
				draft.branch
			]);
			const readCatalog = async (identity) => {
				pendingOptions.current?.abort();
				const controller = new AbortController();
				pendingOptions.current = controller;
				setCatalog((previous) => ({
					state: "loading",
					identity,
					...previous.identity === identity && previous.value ? { value: previous.value } : {}
				}));
				const outcome = await postAction("release-draft", {
					operation: "catalog",
					workspaceId: scope.workspaceId
				}, controller.signal);
				if (controller.signal.aborted) return;
				setCatalog(outcome.ok ? {
					state: "ready",
					identity,
					value: outcome.result
				} : {
					state: "failed",
					identity,
					message: outcome.error.message
				});
			};
			const readDirectories = async (identity) => {
				const controller = new AbortController();
				pendingOptions.current = controller;
				setDirectories({
					state: "loading",
					identity
				});
				const outcome = await postAction("release-draft", {
					operation: "directories",
					workspaceId: scope.workspaceId,
					repository: draft.repository,
					branch: draft.branch
				}, controller.signal);
				if (controller.signal.aborted) return;
				setDirectories(outcome.ok ? {
					state: "ready",
					identity,
					value: outcome.result
				} : {
					state: "failed",
					identity,
					message: outcome.error.message
				});
			};
			(0, react.useEffect)(() => () => pendingOptions.current?.abort(), []);
			(0, react.useEffect)(() => {
				if (!advancedOpen || target === null) return;
				if (catalog.state === "ready" && catalog.identity === catalogIdentity) return;
				if (catalog.state === "loading" && catalog.identity === catalogIdentity) return;
				readCatalog(catalogIdentity);
			}, [advancedOpen, catalogIdentity]);
			(0, react.useEffect)(() => {
				if (!advancedOpen || !draft.repository || !draft.branch) return;
				if (directories.state === "ready" && directories.identity === directoriesIdentity) return;
				if (directories.state === "loading" && directories.identity === directoriesIdentity) return;
				readDirectories(directoriesIdentity);
			}, [advancedOpen, directoriesIdentity]);
			const scopes = draft.scopes ?? [];
			const toggleScope = (level, module, group) => {
				const entry = {
					recordUsage: level,
					module,
					group
				};
				const key = scopeKeyOf(entry);
				setDraft((current) => {
					const list = current.scopes ?? [];
					return {
						...current,
						scopes: list.some((item) => scopeKeyOf(item) === key) ? list.filter((item) => scopeKeyOf(item) !== key) : [...list, entry]
					};
				});
			};
			const removeScope = (entry) => {
				const key = scopeKeyOf(entry);
				setDraft((current) => ({
					...current,
					scopes: (current.scopes ?? []).filter((item) => scopeKeyOf(item) !== key)
				}));
			};
			const clearScopes = () => setDraft((current) => ({
				...current,
				scopes: [],
				legacyScope: void 0
			}));
			const issueFor = (entry) => {
				if (catalog.state !== "ready" || catalog.value === void 0) return void 0;
				const catalogValue = catalog.value;
				const module = catalogValue.modules.find((candidate) => candidate.code === entry.module);
				if (module === void 0) return "module not in this environment";
				if (module.ambiguous === true) return "module identity is ambiguous in this environment";
				const group = catalogValue.groups.find((candidate) => candidate.module === entry.module && candidate.group === entry.group);
				if (group === void 0) return "group not in this environment";
				if (group.ambiguous === true) return "group identity is ambiguous in this environment";
			};
			const cancelLookup = () => {
				pendingLookup.current?.abort();
				setConnecting(false);
				setBranchLookup(void 0);
				setMessage("");
			};
			const connect = async (repository) => {
				cancelLookup();
				const address = repositoryAddress(repository);
				if (!address) {
					setBranchLookup({ state: "unsupported" });
					return;
				}
				const controller = new AbortController();
				pendingLookup.current = controller;
				setConnecting(true);
				const outcome = await postAction("release-draft", {
					operation: "branches",
					workspaceId: scope.workspaceId,
					repository: address
				}, controller.signal);
				if (controller.signal.aborted) return;
				setConnecting(false);
				if (!outcome.ok) {
					setBranchLookup({ state: "unavailable" });
					return;
				}
				setBranchLookup(outcome.result);
				const result = outcome.result;
				if (result.state === "connected") setDraft((current) => ({
					...current,
					repository: address,
					branch: result.branches.includes(current.branch) ? current.branch : result.defaultBranch ?? ""
				}));
			};
			const selectRemote = (name, info) => {
				cancelLookup();
				const address = info.repositories.find((item) => item.name === name)?.address ?? "";
				setRemote(name);
				setDraft((current) => ({
					...current,
					repository: address
				}));
				if (address) connect(address);
			};
			const discover = async (saved) => {
				cancelLookup();
				setDiscovering(true);
				const controller = new AbortController();
				pendingLookup.current = controller;
				const outcome = await postAction("release-draft", {
					operation: "repositories",
					workspaceId: scope.workspaceId
				}, controller.signal);
				if (controller.signal.aborted) return;
				setDiscovering(false);
				if (!outcome.ok) {
					setDiscovery(void 0);
					return;
				}
				const info = outcome.result;
				setDiscovery(info);
				if (saved.revision === 0) setDraft((current) => ({
					...current,
					subdirectory: info.subdirectory
				}));
				if (info.state === "configured") {
					const savedRemote = info.repositories.find((item) => item.address && item.address === saved.repository);
					selectRemote(savedRemote?.name ?? info.defaultRemote ?? "", info);
				}
			};
			(0, react.useEffect)(() => {
				discover(context.draft);
				return () => pendingLookup.current?.abort();
			}, [scope.workspaceId]);
			const pendingSave = (0, react.useRef)(null);
			(0, react.useEffect)(() => () => pendingSave.current?.abort(), []);
			const branchReady = branchLookup?.state === "connected" && branchLookup.branches.includes(draft.branch);
			const canSave = !discovering && !connecting && branchReady;
			const save = async (event) => {
				event.preventDefault();
				if (!canSave || pendingSave.current) return;
				const controller = new AbortController();
				pendingSave.current = controller;
				setBusy(true);
				setMessage("");
				const { revision, legacyScope, ...fields } = draft;
				const payload = {
					...fields,
					scopes: fields.scopes ?? [],
					...legacyScope ? { legacyScope } : {}
				};
				const outcome = await postAction("release-draft", {
					operation: "save",
					workspaceId: scope.workspaceId,
					revision,
					fields: payload
				}, controller.signal);
				pendingSave.current = null;
				if (controller.signal.aborted) return;
				setBusy(false);
				if (outcome.ok) {
					setDraft(outcome.result);
					setMessage("Draft saved");
					refresh();
				} else setMessage(outcome.error.message);
			};
			const field = (label, value, change, maxLength = 255, key = label) => (0, react.createElement)("label", {
				className: release_draft_module_css_default.field,
				key
			}, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, label), (0, react.createElement)("input", {
				className: release_draft_module_css_default.control,
				value,
				maxLength,
				onChange: (event) => change(event.currentTarget.value)
			}));
			const notFound = discovery?.state === "missing" || discovery?.state === "unavailable";
			/** Branch selection, kept out of the argument list so its nesting stays readable. */
			const branchField = branchLookup?.state === "connected" ? branchLookup.branches.length > 0 ? (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Branch"), (0, react.createElement)("select", {
				className: release_draft_module_css_default.control,
				value: draft.branch,
				onChange: (event) => {
					const branch = event.currentTarget.value;
					setDraft((current) => ({
						...current,
						branch
					}));
				}
			}, (0, react.createElement)("option", {
				value: "",
				disabled: true
			}, "Choose a branch"), ...branchLookup.branches.map((branch) => (0, react.createElement)("option", {
				key: branch,
				value: branch
			}, branch)))) : (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "This repository has no branches.") : null;
			return (0, react.createElement)("form", {
				className: release_draft_module_css_default.root,
				onSubmit: save
			}, target ? (0, react.createElement)("div", { className: release_draft_module_css_default.target }, (0, react.createElement)("div", { className: release_draft_module_css_default.targetRow }, (0, react.createElement)("span", { className: release_draft_module_css_default.targetLabel }, "Profile"), (0, react.createElement)("span", { className: release_draft_module_css_default.targetValue }, target.profile)), (0, react.createElement)("div", { className: release_draft_module_css_default.targetRow }, (0, react.createElement)("span", { className: release_draft_module_css_default.targetLabel }, "Tenant"), (0, react.createElement)("span", { className: release_draft_module_css_default.targetValue }, target.tenant)), (0, react.createElement)("div", { className: release_draft_module_css_default.targetRow }, (0, react.createElement)("span", { className: release_draft_module_css_default.targetLabel }, "Environment"), (0, react.createElement)("span", { className: release_draft_module_css_default.targetValue }, target.environment))) : (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("p", {
				className: `${release_draft_module_css_default.notice} ${release_draft_module_css_default.alertNotice}`,
				role: "alert"
			}, context.targetIssue?.message ?? "Select a valid target in the Profile Picker."), (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				onClick: refresh
			}, "Refresh target")), (0, react.createElement)("section", {
				className: release_draft_module_css_default.section,
				"aria-label": "Source"
			}, (0, react.createElement)("h3", { className: release_draft_module_css_default.sectionTitle }, "Source"), discovering ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Checking workspace Git remotes…") : null, !discovering && (!discovery || notFound) ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("p", {
				className: release_draft_module_css_default.notice,
				role: "status"
			}, discovery?.state === "missing" ? "Git was not found on the Workbench host. Install Git or add it to the host PATH." : "Git remotes could not be checked. Verify Git and workspace access on the Workbench host."), (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				onClick: () => void discover(draft)
			}, "Retry discovery")) : null, !discovering && discovery?.state === "configured" ? (0, react.createElement)("div", { className: release_draft_module_css_default.section }, discovery.repositories.length === 1 ? (0, react.createElement)("p", { className: release_draft_module_css_default.status }, `Git remote: ${discovery.repositories[0].name}`) : (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Git remote"), (0, react.createElement)("select", {
				className: release_draft_module_css_default.control,
				value: remote,
				onChange: (event) => selectRemote(event.currentTarget.value, discovery)
			}, (0, react.createElement)("option", {
				value: "",
				disabled: true
			}, "Choose a remote"), ...discovery.repositories.map((item) => (0, react.createElement)("option", {
				key: item.name,
				value: item.name
			}, item.address ? item.name : `${item.name} (unsupported)`)))), (remote ? !discovery.repositories.find((item) => item.name === remote)?.address : !discovery.repositories.some((item) => item.address)) ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.notice,
				role: "status"
			}, "Configured Git remote URL is unsupported. Use a credential-free HTTPS or ssh:// URL in your Git configuration.") : null, branchLookup && branchLookup.state !== "connected" && draft.repository ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				onClick: () => void connect(draft.repository)
			}, "Retry connection")) : null) : null, !discovering && discovery?.state === "unlinked" ? (0, react.createElement)("div", { className: release_draft_module_css_default.section }, field("Git repository URL", url, (value) => {
				cancelLookup();
				setUrl(value);
			}, 2048), (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				disabled: !url || connecting,
				onClick: () => void connect(url)
			}, branchLookup?.state === "auth-required" || branchLookup?.state === "failed" ? "Retry connection" : "Connect"))) : null, connecting ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Checking branches…") : null, branchLookup?.state === "auth-required" ? (0, react.createElement)("div", {
				className: release_draft_module_css_default.actions,
				role: "status"
			}, (0, react.createElement)("p", { className: release_draft_module_css_default.notice }, "Git authentication is required. Run this command in an external terminal on the Workbench host as the same OS user, then retry the connection."), (0, react.createElement)("code", { className: `${release_draft_module_css_default.rowPath} ${release_draft_module_css_default.notice}` }, branchLookup.command), (0, react.createElement)("p", { className: release_draft_module_css_default.status }, branchLookup.transport === "https" ? "Use your configured Git credential manager and its browser sign-in or native credential prompt. Keep credentials out of the repository URL and the Release pane." : "Use your configured SSH key or agent. Enter the key passphrase only at the native SSH prompt.")) : null, branchLookup?.state === "unsupported" ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Enter a supported HTTPS or ssh:// Git URL without credentials or query parameters.") : null, branchLookup?.state === "missing" ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Git was not found on the Workbench host. Check the host PATH and retry.") : null, branchLookup?.state === "unavailable" ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Git could not complete the check. Check host Git settings and retry.") : null, branchLookup?.state === "failed" ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Git could not read branches. Check repository access, the URL, and the host network.") : null, branchField), (0, react.createElement)("details", {
				className: release_draft_module_css_default.advanced,
				onToggle: (event) => setAdvancedOpen(event.currentTarget.open)
			}, (0, react.createElement)("summary", { className: release_draft_module_css_default.advancedSummary }, (0, react.createElement)("span", null, "Advanced overrides"), (0, react.createElement)("span", { className: release_draft_module_css_default.scopeBadge }, scopes.length === 0 ? "Automatic" : `${scopes.length} selected`)), (0, react.createElement)("div", { className: release_draft_module_css_default.advancedBody }, (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Source subdirectory"), directories.state === "ready" && directories.value !== void 0 ? (0, react.createElement)("select", {
				className: release_draft_module_css_default.control,
				value: directories.value.directories.includes(draft.subdirectory) ? draft.subdirectory : "",
				onChange: (event) => {
					const subdirectory = event.currentTarget.value;
					setDraft((current) => ({
						...current,
						subdirectory
					}));
				}
			}, ...directories.value.directories.map((directory) => (0, react.createElement)("option", {
				key: directory || "root",
				value: directory
			}, directory === "" ? "Repository root" : directory))) : (0, react.createElement)("input", {
				className: release_draft_module_css_default.control,
				value: draft.subdirectory,
				maxLength: 255,
				onChange: (event) => setDraft((current) => ({
					...current,
					subdirectory: event.currentTarget.value
				}))
			})), directories.state === "loading" ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Reading branch directories…") : null, directories.state === "failed" ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("p", {
				className: release_draft_module_css_default.notice,
				role: "alert"
			}, directories.message ?? "Branch directories could not be read."), (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				onClick: () => void readDirectories(directoriesIdentity)
			}, "Retry directories")) : null, directories.state === "ready" && directories.value !== void 0 && !directories.value.directories.includes(draft.subdirectory) ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.notice,
				role: "status"
			}, "The saved subdirectory is not in this branch. Choose one above or keep it to see the mismatch when you generate the diff.") : null, (0, react.createElement)("div", { className: release_draft_module_css_default.pickerGrid }, (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Record usage"), (0, react.createElement)("select", {
				className: release_draft_module_css_default.control,
				value: pickerLevel,
				onChange: (event) => setPickerLevel(event.currentTarget.value)
			}, ...SOURCE_LEVELS.map((level) => (0, react.createElement)("option", {
				key: level,
				value: level
			}, level)))), (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Module"), (0, react.createElement)("select", {
				className: release_draft_module_css_default.control,
				value: pickerModule,
				disabled: catalog.state !== "ready",
				onChange: (event) => setPickerModule(event.currentTarget.value)
			}, (0, react.createElement)("option", { value: "" }, catalog.state === "ready" ? "All modules" : "Modules unavailable"), ...(catalog.value?.modules ?? []).map((module) => (0, react.createElement)("option", {
				key: module.code,
				value: module.code
			}, module.code))))), (0, react.createElement)("label", { className: release_draft_module_css_default.field }, (0, react.createElement)("span", { className: release_draft_module_css_default.fieldLabel }, "Find a group"), (0, react.createElement)("input", {
				className: release_draft_module_css_default.control,
				type: "search",
				value: pickerSearch,
				maxLength: 128,
				placeholder: "Filter by group or module code",
				onChange: (event) => setPickerSearch(event.currentTarget.value)
			})), catalog.state === "loading" ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, "Reading environment modules and groups…") : null, catalog.state === "failed" ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("p", {
				className: release_draft_module_css_default.notice,
				role: "alert"
			}, catalog.message ?? "The environment catalog could not be read."), (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				onClick: () => void readCatalog(catalogIdentity)
			}, "Retry options")) : null, catalog.state === "ready" && catalog.value !== void 0 ? (() => {
				const value = catalog.value;
				const needle = pickerSearch.trim().toLowerCase();
				const ambiguousModules = new Set(value.modules.filter((module) => module.ambiguous === true).map((module) => module.code));
				const groups = value.groups.filter((group) => (pickerModule === "" || group.module === pickerModule) && (needle === "" || group.group.toLowerCase().includes(needle) || group.name.toLowerCase().includes(needle) || group.module.toLowerCase().includes(needle)));
				return groups.length === 0 ? (0, react.createElement)("p", { className: release_draft_module_css_default.empty }, "No group matches this filter.") : (0, react.createElement)("ul", {
					className: release_draft_module_css_default.groupList,
					"aria-label": "Available groups"
				}, ...groups.slice(0, 200).map((group) => {
					const key = scopeKeyOf({
						recordUsage: pickerLevel,
						module: group.module,
						group: group.group
					});
					const checked = scopes.some((item) => scopeKeyOf(item) === key);
					const ambiguous = group.ambiguous === true || ambiguousModules.has(group.module);
					return (0, react.createElement)("li", {
						key,
						className: release_draft_module_css_default.groupRow
					}, (0, react.createElement)("label", {
						className: release_draft_module_css_default.groupLabel,
						"data-ambiguous": ambiguous ? "true" : void 0
					}, (0, react.createElement)("input", {
						type: "checkbox",
						checked,
						disabled: ambiguous,
						onChange: () => {
							if (!ambiguous) toggleScope(pickerLevel, group.module, group.group);
						}
					}), (0, react.createElement)("span", { className: release_draft_module_css_default.groupName }, group.group), (0, react.createElement)("span", {
						className: release_draft_module_css_default.groupModule,
						title: group.module
					}, ambiguous ? `${group.module} · ambiguous` : group.module)));
				}));
			})() : null, scopes.length > 0 ? (0, react.createElement)("div", { className: release_draft_module_css_default.section }, (0, react.createElement)("h4", { className: release_draft_module_css_default.sectionTitle }, `${scopes.length} selected`), (0, react.createElement)("ul", {
				className: release_draft_module_css_default.selectedList,
				"aria-label": "Selected scopes"
			}, ...scopes.map((entry) => (0, react.createElement)("li", {
				key: scopeKeyOf(entry),
				className: release_draft_module_css_default.selectedRow
			}, (0, react.createElement)("span", { className: release_draft_module_css_default.selectedLabel }, optionLabel(entry)), issueFor(entry) ? (0, react.createElement)("span", { className: release_draft_module_css_default.selectedIssue }, issueFor(entry)) : null, (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet} ${release_draft_module_css_default.actionInline}`,
				type: "button",
				"aria-label": `Remove ${optionLabel(entry)}`,
				onClick: () => removeScope(entry)
			}, "Remove")))), (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				onClick: clearScopes
			}, "Clear all (automatic)"))) : (0, react.createElement)("p", { className: release_draft_module_css_default.empty }, catalog.state === "ready" ? "Nothing selected: Generate diff compares every scope the branch holds." : "Nothing selected yet."), draft.legacyScope ? (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("p", {
				className: release_draft_module_css_default.notice,
				role: "alert"
			}, `A saved scope is incomplete: ${optionLabel(draft.legacyScope)}. Select complete scopes above, or clear it to compare automatically.`), (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "button",
				onClick: clearScopes
			}, "Clear the saved scope")) : null)), (0, react.createElement)("div", { className: release_draft_module_css_default.actions }, (0, react.createElement)("button", {
				className: `${release_draft_module_css_default.action} ${release_draft_module_css_default.actionQuiet}`,
				type: "submit",
				disabled: busy || !canSave
			}, "Save draft")), (0, react.createElement)(DiffPreview, {
				key: JSON.stringify([
					context.target,
					context.draft.revision,
					draft,
					url,
					remote
				]),
				context,
				draft,
				workspaceId: scope.workspaceId,
				originSessionId: scope.sessionId,
				controller,
				branchReady,
				connecting
			}), message ? (0, react.createElement)("p", {
				className: release_draft_module_css_default.status,
				role: "status"
			}, message) : null);
		}
		/** Keep the aggregate usable on hosts without the right sidebar extension seats. */
		function mountReleaseDraftClient(ctx, controller) {
			ctx.inject([
				"sidebarRightTabs",
				"sidebarRight",
				"workspaces",
				"slots"
			], (child) => {
				const tabs = child.get("sidebarRightTabs");
				const sidebar = child.get("sidebarRight");
				const workspaces = child.get("workspaces");
				const slots = child.get("slots");
				if (!sidebar.mounted?.getSnapshot || !workspaces.list?.getSnapshot) return;
				child.effect(() => {
					let view = null;
					let request;
					let activeScope = null;
					let releaseType;
					let guideVisible;
					let throttle;
					let poll;
					let panes = 0;
					const listeners = /* @__PURE__ */ new Set();
					const eligible = () => view?.context.eligible === true && activeScope?.identity === view.scope.identity;
					const setView = (next) => {
						view = next;
						const guide = eligible();
						if (guide !== guideVisible) {
							releaseType?.();
							guideVisible = guide;
							releaseType = tabs.register({
								id,
								kind,
								title,
								canOpen: eligible,
								...guide ? { guide: [{
									id: "release",
									order: 60,
									title
								}] } : {}
							});
						}
						for (const listener of listeners) listener();
					};
					const refresh = () => {
						const nextScope = resolveScope(sidebar.mounted.getSnapshot(), workspaces.list.getSnapshot());
						if (activeScope?.identity !== nextScope?.identity) {
							request?.abort();
							request = void 0;
							activeScope = nextScope;
							setView(null);
						}
						if (!nextScope || request) return;
						const controller = new AbortController();
						request = controller;
						postAction("release-draft", {
							operation: "context",
							workspaceId: nextScope.workspaceId
						}, controller.signal).then((result) => {
							if (request !== controller || controller.signal.aborted) return;
							setView(result.ok ? {
								scope: nextScope,
								context: result.result
							} : null);
						}).finally(() => {
							if (request === controller) request = void 0;
						});
					};
					const identityNow = () => resolveScope(sidebar.mounted.getSnapshot(), workspaces.list.getSnapshot())?.identity ?? null;
					/**
					* One context request per burst: a scope identity change refreshes at once,
					* any other store emission coalesces into a single trailing refresh.
					*/
					const onStoreChange = () => {
						if (identityNow() !== (activeScope?.identity ?? null)) {
							if (throttle !== void 0) {
								window.clearTimeout(throttle);
								throttle = void 0;
							}
							refresh();
							return;
						}
						if (throttle !== void 0) return;
						throttle = window.setTimeout(() => {
							throttle = void 0;
							if (panes === 0 && view !== null) return;
							refresh();
						}, 250);
					};
					const startPolling = () => {
						if (poll === void 0) poll = window.setInterval(refresh, 15e3);
					};
					const stopPolling = () => {
						if (poll !== void 0) {
							window.clearInterval(poll);
							poll = void 0;
						}
					};
					function ReleasePane() {
						const current = (0, react.useSyncExternalStore)((listener) => {
							listeners.add(listener);
							return () => listeners.delete(listener);
						}, () => view);
						(0, react.useEffect)(() => {
							panes += 1;
							if (panes === 1) {
								refresh();
								startPolling();
							}
							return () => {
								panes -= 1;
								if (panes === 0) stopPolling();
							};
						}, []);
						if (!current?.context.eligible) return (0, react.createElement)("p", { role: "status" }, "Release is unavailable for this workspace.");
						return (0, react.createElement)(DraftForm, {
							key: current.scope.identity,
							scope: current.scope,
							context: current.context,
							refresh,
							controller
						});
					}
					setView(null);
					const releasePane = slots.inject("sidebar.right.pane.tab", () => slots.register({
						name: "sidebar.right.pane.tab",
						key: id
					}, ReleasePane));
					const releaseSession = sidebar.mounted.subscribe(onStoreChange);
					const releaseWorkspace = workspaces.list.subscribe(onStoreChange);
					const onVisible = () => {
						if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
						refresh();
					};
					const canListen = typeof window !== "undefined" && typeof window.addEventListener === "function";
					if (canListen) window.addEventListener("focus", onVisible);
					if (typeof document !== "undefined" && typeof document.addEventListener === "function") document.addEventListener("visibilitychange", onVisible);
					refresh();
					return () => {
						stopPolling();
						if (throttle !== void 0) {
							window.clearTimeout(throttle);
							throttle = void 0;
						}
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
		//#endregion
		//#region src/client/index.ts
		/**
		* Union of the three sub-plugins' client injects, derived from each
		* sub-plugin's own declaration so a new service requirement never drifts:
		* the loader provides every listed service up front and cordis guards any
		* undeclared ctx property access at runtime.
		*/
		const inject = [.../* @__PURE__ */ new Set([
			...inject$3,
			...inject$2,
			...inject$1
		])];
		/** Register dictionaries + slot contributions for all three UI blocks. */
		function apply(ctx) {
			apply$3(ctx);
			apply$2(ctx);
			apply$1(ctx);
			mountReleaseDraftClient(ctx, mountSyncStatusClient(ctx, async (workspaceId, planId) => {
				const read = await postAction("release-draft", {
					operation: "sync-status",
					workspaceId,
					planId
				});
				return read.ok ? { status: read.result.status } : void 0;
			}));
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map