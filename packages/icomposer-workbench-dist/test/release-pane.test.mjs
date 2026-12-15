import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import test from "node:test";

// Resolve React from this package's own node_modules (it is a declared devDependency),
// so the fixture runs identically on any platform and any checkout location.
const anchor = createRequire(import.meta.url);
const reactUrl = pathToFileURL(anchor.resolve("react")).href;
const cssStub = "data:text/javascript,export%20default%20new%20Proxy(%7B%7D%2C%20%7B%20get%3A%20(_%2C%20key)%20%3D%3E%20String(key)%20%7D)";
// CSS Modules are a build-time concern; the pane's stylesheet resolves to its class names here.
registerHooks({ resolve(name, context, next) {
  if (name === "react") return { shortCircuit: true, url: reactUrl };
  if (name.endsWith(".css")) return { shortCircuit: true, url: cssStub };
  return next(name, context);
} });
const React = anchor("react");
/** A real controller with an inert status read; the pane only displays runs it is given. */
const controllers = new Map();
const testController = () => {
  const key = "one";
  if (!controllers.has(key)) controllers.set(key, new SyncRunController(async () => undefined));
  return controllers.get(key);
};
const { DiffPreview, mountReleaseDraftClient } = await import("../src/client/release-draft.ts");
const { SyncRunController } = await import("../src/client/sync-status.ts");
// React 18 keeps the hook dispatcher in `ReactCurrentDispatcher.current`; React 19
// exports the shared internals under a renamed symbol and keeps it in `H`. Accept
// either so this fixture runs across the declared peer range.
const ReactInternals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  ?? React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
/** Install the fixture dispatcher for one direct render. */
const setDispatcher = (dispatcher) => {
  if (ReactInternals.ReactCurrentDispatcher !== undefined) ReactInternals.ReactCurrentDispatcher.current = dispatcher;
  else ReactInternals.H = dispatcher;
};

const target = { profile: "ptdev:gbsbaselineptdev", revision: 1, environment: "imo_kic_insuremo_ptdev", gateway: "gw", tenant: "gbsbaselineptdev" };
const scope = { recordUsage: "BusinessCore", module: "PUB", group: "Test_Group" };
const draft = { revision: 2, repository: "https://git.example/project.git", branch: "main", subdirectory: "", scopes: [scope] };
const nodes = tree => tree && typeof tree === "object" ? [tree, ...React.Children.toArray(tree.props.children).flatMap(nodes)] : [];

/** Minimal hook dispatcher: one instance per rendered component. */
function dispatcher() {
  const hooks = [];
  let cursor = 0;
  const effects = [];
  return {
    render(fn) {
      cursor = 0;
      setDispatcher({
        useState(initial) { const i = cursor++; if (!(i in hooks)) hooks[i] = initial; return [hooks[i], next => { hooks[i] = typeof next === "function" ? next(hooks[i]) : next; }]; },
        useRef(initial) { const i = cursor++; return hooks[i] ??= { current: initial }; },
        useEffect(effect, deps) { const i = cursor++; if (i in hooks && deps.every((value, j) => value === hooks[i].deps[j])) return; effects.push(() => { hooks[i]?.dispose?.(); hooks[i] = { deps, dispose: effect() }; }); },
        useSyncExternalStore(_subscribe, snapshot) { return snapshot(); },
      });
      try { return fn(); } finally { setDispatcher(null); for (const effect of effects.splice(0)) effect(); }
    },
    unmount() { for (const hook of hooks) hook?.dispose?.(); },
  };
}

test('a remounted pane renders the Host-owned completed Sync status', () => {
  const status = { planId:'p', phase:'finished', replaced:2, replaceTotal:2, batches:4, batch:4,
    processed:405, pushTotal:405, succeeded:405, failed:0, unknown:0, skipped:0, elapsedMs:3000, conflicts:[] };
  const instance = dispatcher();
  const render = () => instance.render(() => DiffPreview({ controller: testController(), context:{eligible:true,draft,target,syncStatus:status},workspaceId:'w',draft }));
  render();
  const text = nodes(render()).filter(node => typeof node.props?.children === 'string').map(node => node.props.children).join(' ');
  assert.match(text,/Sync finished/); assert.match(text,/405 succeeded/); assert.match(text,/batch 4\/4/);
  instance.unmount();
});

test("context is fetched once at boot, polled only while the pane is mounted, and bursts coalesce", async t => {
  const old = { window: globalThis.window, fetch: globalThis.fetch,
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  t.after(() => {
    globalThis.window = old.window; globalThis.fetch = old.fetch;
    globalThis.setTimeout = old.setTimeout; globalThis.clearTimeout = old.clearTimeout;
    globalThis.setInterval = old.setInterval; globalThis.clearInterval = old.clearInterval;
  });
  globalThis.window = globalThis;
  const realSetTimeout = globalThis.setTimeout;
  let nextId = 0;
  const timeouts = new Map();
  const intervals = new Map();
  globalThis.setTimeout = (fn, ms) => { const id = ++nextId; timeouts.set(id, { fn, ms }); return id; };
  globalThis.clearTimeout = id => { timeouts.delete(id); };
  globalThis.setInterval = (fn, ms) => { const id = ++nextId; intervals.set(id, { fn, ms }); return id; };
  globalThis.clearInterval = id => { intervals.delete(id); };
  t.after(() => { for (const id of [...timeouts.keys()]) timeouts.delete(id); for (const id of [...intervals.keys()]) intervals.delete(id); });

  const calls = [];
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    calls.push(request.operation);
    return { ok: true, json: async () => ({ ok: true, result: { eligible: true, target, draft, preview: null } }) };
  };
  const mounted = (() => {
    let value = "session-a";
    const listeners = new Set();
    return { getSnapshot: () => value, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      set(next) { value = next; for (const listener of listeners) listener(); } };
  })();
  const workspaces = (() => {
    const listeners = new Set();
    return { getSnapshot: () => ({ phase: "ready", items: [{ workspaceId: "ws-a", path: "/ws-a", sessionIds: ["session-a"] },
      { workspaceId: "ws-b", path: "/ws-b", sessionIds: ["session-b"] }] }), subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
      emit() { for (const listener of listeners) listener(); } };
  })();
  let paneRender;
  let dispose;
  const seats = {
    sidebarRight: { mounted }, workspaces: { list: workspaces },
    sidebarRightTabs: { register: () => () => {} },
    slots: { inject: (_name, register) => register(), register: (_entry, render) => { paneRender = render; return () => {}; } },
  };
  mountReleaseDraftClient({ inject: (_keys, apply) => apply({ get: key => seats[key], effect: effect => { dispose = effect(); } }) }, testController());

  // Boot probe resolves eligibility; no polling until the pane exists.
  assert.deepEqual(calls, ["context"]);
  assert.equal(intervals.size, 0, "no background interval before the pane is mounted");
  await new Promise(resolve => realSetTimeout(resolve, 0));

  const pane = dispatcher();
  pane.render(() => paneRender());
  assert.equal(calls.length, 2, "opening the pane refreshes at once");
  assert.equal(intervals.size, 1, "one poll while mounted");
  await new Promise(resolve => realSetTimeout(resolve, 0));

  // A burst of store emissions inside the coalescing window issues one request.
  workspaces.emit(); workspaces.emit(); workspaces.emit();
  assert.equal(timeouts.size, 1, "burst collapses into one trailing timer");
  assert.equal(calls.length, 2, "no request before the trailing timer fires");
  for (const { fn } of [...timeouts.values()]) fn();
  timeouts.clear();
  assert.equal(calls.length, 3, "burst produced exactly one request");
  await new Promise(resolve => realSetTimeout(resolve, 0));

  // A scope identity change still refreshes immediately, bypassing the delay.
  mounted.set("session-b");
  assert.equal(calls.length, 4, "identity change refreshes immediately");
  assert.equal(timeouts.size, 0, "identity change cancels the pending trailing refresh");

  // Closing the pane stops polling and the background refresh.
  pane.unmount();
  assert.equal(intervals.size, 0, "unmount stops polling");
  workspaces.emit();
  for (const { fn } of [...timeouts.values()]) fn();
  timeouts.clear();
  assert.equal(calls.length, 4, "closed pane issues no background refresh");

  dispose();
  assert.equal(intervals.size, 0);
});

test("a specific target issue wins over override guidance until a target exists", t => {
  const issue = { code: "profile-tenant-missing", message: "The selected Profile has no tenant code. Reselect it in the Profile Picker, or repair the CLI profile metadata." };
  const context = { eligible: true, draft, target };
  const render = props => {
    const instance = dispatcher();
    return instance.render(() => DiffPreview({ controller: testController(),  context, workspaceId: "ws-a", draft, ...props }));
  };
  const reasonOf = tree => nodes(tree).find(node => node.type === "p" && node.props.role === "status")?.props.children;
  const repairDraft = { ...draft, legacyScope: { ...scope, group: "" } };
  assert.equal(reasonOf(render({ context: { ...context, target: null, targetIssue: issue }, draft: repairDraft })), issue.message,
    "the target issue is shown verbatim, not the generic prompt");
  assert.equal(reasonOf(render({ draft: repairDraft })), "Repair the saved Advanced overrides: select complete scopes or clear them.",
    "a legacy tuple that needs repair is surfaced once the target resolves");
  assert.equal(reasonOf(render({ context: { ...context, target: null, targetIssue: null }, draft: repairDraft })), "Select a Profile in the Profile Picker.",
    "a missing issue falls back to the plain prompt");
});

test("returning focus re-reads the target without a restart", async t => {
  const old = { window: globalThis.window, fetch: globalThis.fetch };
  t.after(() => { globalThis.window = old.window; globalThis.fetch = old.fetch; });
  const handlers = new Map();
  globalThis.window = {
    addEventListener(type, handler) { handlers.set(type, handler); },
    removeEventListener(type) { handlers.delete(type); },
  };
  const calls = [];
  globalThis.fetch = async (_url, options) => {
    calls.push(JSON.parse(options.body).operation);
    return { ok: true, json: async () => ({ ok: true, result: { eligible: true, target, targetIssue: null, draft, preview: null } }) };
  };
  const mounted = { getSnapshot: () => "session-a", subscribe: () => () => {} };
  const workspaces = { list: {
    getSnapshot: () => ({ phase: "ready", items: [{ workspaceId: "ws-a", path: "/ws-a", sessionIds: ["session-a"] }] }),
    subscribe: () => () => {},
  } };
  const seats = {
    sidebarRight: { mounted }, workspaces,
    sidebarRightTabs: { register: () => () => {} },
    slots: { inject: (_name, register) => register(), register: () => () => {} },
  };
  let dispose;
  mountReleaseDraftClient({ inject: (_keys, apply) => apply({ get: key => seats[key], effect: effect => { dispose = effect(); } }) }, testController());
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ["context"]);
  assert.equal(typeof handlers.get("focus"), "function", "focus listener registered");
  handlers.get("focus")();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ["context", "context"], "focus triggers one retarget read");
  dispose();
  assert.equal(handlers.has("focus"), false, "listener removed on dispose");
});

test("Generate diff reports the first failing precondition and ignores clicks during a branch lookup", t => {
  const context = { eligible: true, draft, target };
  const render = props => {
    const instance = dispatcher();
    const tree = instance.render(() => DiffPreview({ controller: testController(),  context, workspaceId: "ws-a", draft, ...props }));
    return { tree, instance };
  };
  const reasonOf = tree => nodes(tree).find(node => node.type === "p" && node.props.role === "status")?.props.children;
  const generate = tree => nodes(tree).find(node => node.type === "button" && node.props.children === "Generate diff");

  assert.equal(reasonOf(render({ context: { ...context, target: null } }).tree), "Select a Profile in the Profile Picker.");
  assert.equal(reasonOf(render({ draft: { ...draft, legacyScope: { ...scope, group: "" } } }).tree),
    "Repair the saved Advanced overrides: select complete scopes or clear them.");
  const automatic = { ...draft, scopes: [] };
  assert.equal(reasonOf(render({ context: { ...context, draft: automatic }, draft: automatic }).tree), undefined,
    "empty overrides need no typing and enable the automatic comparison");
  assert.equal(reasonOf(render({ draft: { ...draft, branch: "other" } }).tree), "Save the draft to compare the fetched branch.");
  assert.equal(reasonOf(render({ branchReady: false }).tree), "Connect the repository and choose a branch.");
  assert.equal(reasonOf(render({ connecting: true }).tree), "Waiting for the branch check to finish.");
  assert.equal(reasonOf(render({}).tree), undefined, "a satisfied form shows no reason");
  assert.equal(generate(render({}).tree).props.disabled, false);

  let requests = 0;
  const oldFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = oldFetch; });
  globalThis.fetch = async () => { requests += 1; return { ok: true, json: async () => ({ ok: true, result: {} }) }; };
  const waiting = render({ connecting: true });
  assert.equal(generate(waiting.tree).props.disabled, true);
  generate(waiting.tree).props.onClick();
  assert.equal(requests, 0, "click during a branch lookup is ignored");
});

test('deletion selection spans pages, supports exclusions, clears and never calls removal API', async t => {
  const calls=[];
  const rows=Array.from({length:151},(_,i)=>({key:`delete-${i}`,path:`src/dev/Tenant/G/function/F${i}/F${i}.groovy`,category:'deleted'}));
  rows.splice(3,0,{key:'addition',path:'src/dev/Tenant/G/api/A/A.groovy',category:'added'});
  rows.splice(5,0,{key:'unknown',path:'src/dev/Tenant/G/api/U/U.groovy',category:'unconfirmed'});
  let plan=0;
  let stale=false;
  t.mock.method(globalThis,'fetch',async (_url,options)=>{
    const body=JSON.parse(options.body); calls.push(body);
    if(body.operation==='prepare') return {ok:true,json:async()=>({ok:true,result:{id:`plan-${++plan}`,target,source:{repository:draft.repository,branch:'main',commit:'a'.repeat(40),fetchedAt:'2026-01-01T00:00:00Z'},scope,totals:{added:1,deleted:151,unconfirmed:1},diagnostics:[]}})};
    if(body.operation==='page' && stale) return {ok:true,json:async()=>({ok:false,error:{code:'stale-preview',message:'Release preview is stale'}})};
    if(body.operation==='page') return {ok:true,json:async()=>({ok:true,result:{items:rows.slice(body.offset,body.offset+100),matched:rows.length,next:body.offset+100<rows.length?body.offset+100:null}})};
    if(body.operation==='delete-context') return {ok:true,json:async()=>({ok:true,result:{environment:'imo_kic_insuremo_ptdev',tenant:'gbsbaselineptdev',assets:150,selected:150,files:150,rejected:[],
      repositories:[{label:'repo',url:'https://gitlab/x/y'}],
      units:[{name:'F0',icmpGroup:'groovy-function',owner:'Tenant/G',path:'src/dev/Tenant/G/function/F0',files:['src/dev/Tenant/G/function/F0/F0.groovy']}]}})};
    if(body.operation==='delete-repositories') return {ok:true,json:async()=>({ok:true,result:{repositories:[{label:'repo',url:'https://gitlab/x/y'}]}})};
    throw new Error(`unexpected request ${body.operation}`);
  });
  const instance=dispatcher();
  const render=()=>instance.render(()=>DiffPreview({ controller: testController(), context:{eligible:true,draft,target},workspaceId:'w',draft}));
  const buttons=()=>nodes(render()).filter(n=>n.type==='button');
  const button=name=>buttons().find(n=>n.props.children===name);
  const boxes=()=>nodes(render()).filter(n=>n.type==='input' && n.props.type==='checkbox');
  const text=()=>nodes(render()).filter(n=>typeof n.props?.children==='string').map(n=>n.props.children).join(' ');
  const flush=async()=>{for(let i=0;i<5;i++) await new Promise(resolve=>setImmediate(resolve));};
  button('Generate diff').props.onClick(); await flush();
  assert.equal(boxes().length,98); assert.ok(boxes().every(b=>!b.props.checked));
  assert.equal(button('Remove').props.disabled,true);
  assert.equal(boxes()[0].props['aria-label'],`Select deletion: ${rows[0].path}`);
  boxes()[0].props.onChange(); assert.match(text(),/1 selected/);
  button('Select all').props.onClick(); assert.match(text(),/151 selected/);
  boxes()[0].props.onChange(); assert.match(text(),/150 selected/); assert.equal(boxes()[0].props.checked,false);
  button('Next paths').props.onClick(); await flush(); assert.ok(boxes().every(b=>b.props.checked));
  button('Previous paths').props.onClick(); await flush(); assert.equal(boxes()[0].props.checked,false);
  const ops=()=>calls.map(entry=>entry.operation);
  const before=ops().length; button('Remove').props.onClick(); await flush(); render(); await flush();
  assert.equal(ops().includes('delete-execute'),false,'Remove never issues a deletion by itself');
  assert.deepEqual(ops().slice(before),['delete-context'],'only the read-only mapping read is issued');
  assert.match(text(),/150 assets will be deleted from imo_kic_insuremo_ptdev \/ gbsbaselineptdev/);
  button('Cancel').props.onClick(); assert.match(text(),/150 selected/);
  assert.equal(ops().includes('delete-execute'),false,'cancelling keeps the selection and deletes nothing');
  button('Clear selection').props.onClick(); assert.match(text(),/0 selected/); assert.ok(boxes().every(b=>!b.props.checked));
  button('Select all').props.onClick(); button('Generate diff').props.onClick(); await flush(); assert.match(text(),/0 selected/); assert.ok(boxes().every(b=>!b.props.checked));
  button('Select all').props.onClick(); stale=true; button('Next paths').props.onClick(); await flush();
  assert.equal(boxes().length,0); assert.match(text(),/Release preview is stale/);
  stale=false; button('Retry diff').props.onClick(); await flush(); assert.match(text(),/0 selected/);
  assert.deepEqual([...new Set(ops())].sort(),['delete-context','page','prepare'],
    'only read-only deletion context/repository reads ever ran; no deletion was requested');
  instance.unmount();
});

test('removal confirms before deleting: reads, picks, then one delete call per asset', async t => {
  const calls=[];
  const rows=[
    {key:'del-api',path:'src/dev/Tenant/G/api/Submit/main.groovy',category:'deleted'},
    {key:'del-model-a',path:'src/dev/Tenant/G/model/Order/Order.groovy',category:'deleted'},
    {key:'del-model-b',path:'src/dev/Tenant/G/model/Order/Order.json',category:'deleted'},
    {key:'add',path:'src/dev/Tenant/G/api/New/main.groovy',category:'added'},
  ];
  let deletes=0;
  t.mock.method(globalThis,'fetch',async (_url,options)=>{
    const body=JSON.parse(options.body); calls.push(body.operation);
    if(body.operation==='prepare') return {ok:true,json:async()=>({ok:true,result:{id:'plan-d',digest:'sha256:'+ 'd'.repeat(64),target,source:{repository:draft.repository,branch:'main',commit:'a'.repeat(40),fetchedAt:'2026-01-01T00:00:00Z'},scope,totals:{added:1,deleted:3,unconfirmed:0},diagnostics:[]}})};
    if(body.operation==='page') return {ok:true,json:async()=>({ok:true,result:{items:rows,matched:rows.length,next:null}})};
    if(body.operation==='delete-context') return {ok:true,json:async()=>({ok:true,result:{environment:target.environment,tenant:target.tenant,assets:2,selected:2,files:3,rejected:[],
      repositories:[{label:'gbsbaseline-config-data-bizasset',url:'https://gitlab/x/y'}],
      units:[{name:'Order',owner:'Tenant/G',icmpGroup:'groovy-data-model',path:'src/dev/Tenant/G/model/Order',files:['src/dev/Tenant/G/model/Order/Order.groovy','src/dev/Tenant/G/model/Order/Order.json']},
             {name:'Submit',owner:'Tenant/G',icmpGroup:'groovy-restful',path:'src/dev/Tenant/G/api/Submit',files:['src/dev/Tenant/G/api/Submit/main.groovy']}]}})};
    if(body.operation==='delete-repositories') return {ok:true,json:async()=>({ok:true,result:{repositories:[{label:'gbsbaseline-config-data-bizasset',url:'https://gitlab/x/y'}]}})};
    if(body.operation==='delete-branches') return {ok:true,json:async()=>({ok:true,result:{branches:['main','p2']}})};
    if(body.operation==='delete-execute') { deletes++; expect=deletes; return {ok:true,json:async()=>({ok:true,result:{requested:2,deleted:0,failed:0,unconfirmed:2,skipped:0,stopped:true,complete:false,
      results:[{name:'Order',owner:'Tenant/G',icmpGroup:'groovy-data-model',status:'unconfirmed',upstreamStatus:202,reason:'the upstream response has no verified terminal result (an object with keys success)'},{name:'Submit',owner:'Tenant/G',icmpGroup:'groovy-restful',status:'unconfirmed',reason:'the request ended without an upstream response'}]}})}; }
    throw new Error(`unexpected ${body.operation}`);
  });
  const instance=dispatcher();
  const render=()=>instance.render(()=>DiffPreview({ controller: testController(), context:{eligible:true,draft,target},workspaceId:'w',draft}));
  const all=()=>nodes(render());
  const button=name=>all().find(n=>n.type==='button'&&n.props.children===name);
  const text=()=>all().filter(n=>typeof n.props?.children==='string').map(n=>n.props.children).join(' ');
  let expect=0;
  const flush=async()=>{for(let i=0;i<8;i++) await new Promise(resolve=>setImmediate(resolve));};
  button('Generate diff').props.onClick(); await flush();
  all().find(n=>n.type==='input'&&n.props['aria-label']==='Select deletion: src/dev/Tenant/G/api/Submit/main.groovy').props.onChange();
  const before=all().find(n=>n.type==='input'&&n.props['aria-label']==='Select deletion: src/dev/Tenant/G/model/Order/Order.json');
  before.props.onChange();
  button('Remove').props.onClick(); await flush(); render(); await flush();
  assert.equal(calls.includes('delete-execute'),false,'no deletion before the final confirm');
  assert.match(text(),/2 assets will be deleted from/);
  assert.match(text(),/Order/); assert.match(text(),/Submit/);
  const selectRepo=all().find(n=>n.type==='select');
  selectRepo.props.onChange({currentTarget:{value:'https://gitlab/x/y'}}); await flush(); render(); await flush();
  assert.equal(calls.includes('delete-branches'),true);
  const branchSelect=all().filter(n=>n.type==='select')[1];
  branchSelect.props.onChange({currentTarget:{value:'p2'}});
  const confirm=all().find(n=>n.type==='button'&&typeof n.props.children==='string'&&n.props.children.startsWith('Delete 2 asset'));
  assert.equal(confirm.props.disabled,false);
  confirm.props.onClick(); await flush(); render();
  assert.equal(deletes,1,'one delete request covers the confirmed assets');
  assert.match(text(),/Removal request acknowledged · outcome unconfirmed · upstream HTTP 202/);
  assert.match(text(),/the request ended without an upstream response/);
  assert.doesNotMatch(text(),/Deleted 1 of 2 assets/);
  assert.match(text(),/Review the results before taking further action/);
  assert.equal(calls.filter(name=>name==='delete-execute').length,1);
  instance.unmount();
});

test('removal failure states are shown and never leave a confirmable delete', async t => {
  const calls=[];
  const rows=[{key:'d',path:'src/dev/Tenant/G/api/Gone/main.groovy',category:'deleted'},
    {key:'a',path:'src/dev/Tenant/G/api/New/main.groovy',category:'added'}];
  let mode='repositories-fail';
  t.mock.method(globalThis,'fetch',async (_url,options)=>{
    const body=JSON.parse(options.body); calls.push(body.operation);
    if(body.operation==='prepare') return {ok:true,json:async()=>({ok:true,result:{id:'plan-f',digest:'sha256:'+'e'.repeat(64),target,source:{repository:draft.repository,branch:'main',commit:'a'.repeat(40),fetchedAt:'2026-01-01T00:00:00Z'},scope,totals:{added:1,deleted:1,unconfirmed:0},diagnostics:[]}})};
    if(body.operation==='page') return {ok:true,json:async()=>({ok:true,result:{items:rows,matched:rows.length,next:null}})};
    if(body.operation==='delete-context') {
      const base = {environment:target.environment,tenant:target.tenant,assets:1,selected:1,files:1,rejected:[],
        units:[{name:'Gone',owner:'Tenant/G',icmpGroup:'groovy-restful',path:'src/dev/Tenant/G/api/Gone',files:['src/dev/Tenant/G/api/Gone/main.groovy']}]};
      const result = mode==='repositories-fail'
        ? {...base, repositories:[], repositoryIssue:'The repository list could not be read from this environment. Check the Profile access and retry.'}
        : {...base, repositories:[{label:'repo',url:'https://gitlab/x/y'}]};
      return {ok:true,json:async()=>({ok:true,result})};
    }
    if(body.operation==='delete-repositories') return {ok:true,json:async()=>({ok:true,result:{repositories:[{label:'repo',url:'https://gitlab/x/y'}]}})};
    if(body.operation==='delete-branches') return {ok:true,json:async()=>({ok:false,error:{code:'delete-branches-unavailable',message:'The branch list could not be read for this repository. Check access and retry.'}})};
    if(body.operation==='delete-execute') return {ok:true,json:async()=>({ok:true,result:{requested:1,deleted:0,failed:1,stopped:false,complete:false,
      results:[{name:'Gone',icmpGroup:'groovy-restful',status:'failed',reason:'authorization was rejected'}]}})};
    throw new Error(`unexpected ${body.operation}`);
  });
  const instance=dispatcher();
  const render=()=>instance.render(()=>DiffPreview({ controller: testController(), context:{eligible:true,draft,target},workspaceId:'w',draft}));
  const all=()=>nodes(render());
  const button=name=>all().find(n=>n.type==='button'&&n.props.children===name);
  const text=()=>all().filter(n=>typeof n.props?.children==='string').map(n=>n.props.children).join(' ');
  const flush=async()=>{for(let i=0;i<8;i++) await new Promise(resolve=>setImmediate(resolve));};
  button('Generate diff').props.onClick(); await flush();
  all().find(n=>n.type==='input'&&n.props['aria-label']==='Select deletion: src/dev/Tenant/G/api/Gone/main.groovy').props.onChange();
  button('Remove').props.onClick(); await flush(); render(); await flush();
  assert.match(text(),/repository list could not be read/);
  assert.equal(all().some(n=>n.type==='button'&&typeof n.props.children==='string'&&n.props.children.startsWith('Delete 1 asset')),false,
    'a failed repository read leaves no confirmable delete button');
  assert.equal(calls.includes('delete-execute'),false);
  mode='branches-fail'; button('Close').props.onClick();
  button('Remove').props.onClick(); await flush(); render(); await flush();
  const repo=all().find(n=>n.type==='select');
  repo.props.onChange({currentTarget:{value:'https://gitlab/x/y'}}); await flush(); render(); await flush();
  assert.match(text(),/branch list could not be read/);
  const confirm=all().find(n=>n.type==='button'&&typeof n.props.children==='string'&&n.props.children.startsWith('Delete 1 asset'));
  assert.equal(confirm.props.disabled,true,'no branch means no confirmation');
  assert.equal(calls.includes('delete-execute'),false);
  instance.unmount();
});

test('a complete run reports a real BizAsset removal with its honest caveat', async t => {
  const rows=[{key:'d',path:'src/dev/Tenant/G/api/Gone/main.groovy',category:'deleted'}];
  t.mock.method(globalThis,'fetch',async (_url,options)=>{
    const body=JSON.parse(options.body);
    if(body.operation==='prepare') return {ok:true,json:async()=>({ok:true,result:{id:'plan-c',digest:'sha256:'+'c'.repeat(64),target,source:{repository:draft.repository,branch:'main',commit:'a'.repeat(40),fetchedAt:'2026-01-01T00:00:00Z'},scope,totals:{added:0,deleted:1,unconfirmed:0},diagnostics:[]}})};
    if(body.operation==='page') return {ok:true,json:async()=>({ok:true,result:{items:rows,matched:1,next:null}})};
    if(body.operation==='delete-context') return {ok:true,json:async()=>({ok:true,result:{environment:target.environment,tenant:target.tenant,assets:1,selected:1,files:1,rejected:[],
      repositories:[{label:'repo',url:'https://gitlab/x/y'}],
      units:[{name:'Gone',owner:'Tenant/G',icmpGroup:'groovy-restful',path:'src/dev/Tenant/G/api/Gone',files:['src/dev/Tenant/G/api/Gone/main.groovy']}]}})};
    if(body.operation==='delete-branches') return {ok:true,json:async()=>({ok:true,result:{branches:['main']}})};
    if(body.operation==='delete-execute') return {ok:true,json:async()=>({ok:true,result:{requested:1,deleted:1,failed:0,unconfirmed:0,skipped:0,stopped:false,complete:true,
      results:[{name:'Gone',owner:'Tenant/G',icmpGroup:'groovy-restful',status:'deleted'}]}})};
    throw new Error(`unexpected ${body.operation}`);
  });
  const instance=dispatcher();
  const render=()=>instance.render(()=>DiffPreview({ controller: testController(), context:{eligible:true,draft,target},workspaceId:'w',draft}));
  const all=()=>nodes(render());
  const button=name=>all().find(n=>n.type==='button'&&n.props.children===name);
  const text=()=>all().filter(n=>typeof n.props?.children==='string').map(n=>n.props.children).join(' ');
  const flush=async()=>{for(let i=0;i<8;i++) await new Promise(resolve=>setImmediate(resolve));};
  button('Generate diff').props.onClick(); await flush();
  all().find(n=>n.type==='input'&&n.props['aria-label']==='Select deletion: src/dev/Tenant/G/api/Gone/main.groovy').props.onChange();
  button('Remove').props.onClick(); await flush(); render(); await flush();
  all().find(n=>n.type==='select').props.onChange({currentTarget:{value:'https://gitlab/x/y'}}); await flush(); render(); await flush();
  all().filter(n=>n.type==='select')[1].props.onChange({currentTarget:{value:'main'}});
  all().find(n=>n.type==='button'&&typeof n.props.children==='string'&&n.props.children.startsWith('Delete 1 asset')).props.onClick();
  await flush(); render();
  assert.match(text(),/1 removal request succeeded \(upstream HTTP 200\)/);
  assert.match(text(),/Each removal request returned upstream HTTP 200/);

  instance.unmount();
});

test('Sync preview uses saved scope and displays read-only blockers', async t => {
 const calls=[];
 t.mock.method(globalThis,'fetch',async (_url,options)=>{const body=JSON.parse(options.body); calls.push(body);
  assert.equal(body.operation,'sync-prepare');
  return {ok:true,json:async()=>({ok:true,result:{commit:'a'.repeat(40),repository:draft.repository,branch:'main',profile:target.profile,tenant:target.tenant,scopes:[scope],selectedFiles:3,replaceLocal:2,removeLocal:1,preservedLocal:2,excludedPlatform:1,batches:0,issues:[{path:'src/dev/Tenant/G/model/M/M.json',reason:'requires verification'}],remote:{create:[],update:['src/dev/Tenant/G/api/A/A.groovy'],unconfirmed:[{path:'src/dev/Tenant/G/api/B/B.groovy',reason:'identity unknown'}]},executable:false}})};
 });
 const instance=dispatcher();
 const render=()=>instance.render(()=>DiffPreview({ controller: testController(), context:{eligible:true,draft,target},workspaceId:'w',draft}));
 const all=()=>nodes(render());
 const button=all().find(n=>n.type==='button'&&n.props.children==='Prepare Sync');
 assert.equal(button.props.disabled,false); button.props.onClick();
 for(let i=0;i<5;i++) await new Promise(resolve=>setImmediate(resolve));
 const text=all().filter(n=>typeof n.props?.children==='string').map(n=>n.props.children).join(' ');
 assert.match(text,/Sync preview · execution unavailable/); assert.match(text,/requires verification/);
 assert.match(text,/3 Git files; 2 existing local paths to replace; 1 local-only paths; 0 planned batches/);
 assert.match(text,/Unselected local groups were not scanned/);
 assert.match(text,/Create in .*: 0 \(creation unavailable\); Update existing: 1; Unconfirmed: 1/);
 assert.match(text,/Update existing: src\/dev\/Tenant\/G\/api\/A\/A\.groovy/);
 assert.match(text,/Unconfirmed: src\/dev\/Tenant\/G\/api\/B\/B\.groovy — identity unknown/);
 assert.equal(calls.length,1); assert.equal(calls[0].revision,draft.revision); assert.deepEqual(calls[0].target,target);
 instance.unmount();
});
