import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const segment = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
const sha = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const maxBytes = 16 * 1024 * 1024;

function assetPath(path) {
  const parts = path.split('/');
  if (parts.length < 3 || !parts.every(part => segment.test(part))) throw new Error('Unsupported file in selected scope');
  return [`${parts[0]}/${parts[1]}`, parts.slice(2).join('/')];
}

function git(cwd, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  Object.assign(env, { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' });
  const result = spawnSync('git', ['-c', 'protocol.allow=never', ...args], {
    cwd, env, shell: false, windowsHide: true, encoding: 'buffer', maxBuffer: maxBytes, timeout: 10000,
  });
  if (result.status === 0) return result.stdout;
  throw new Error(`Local Git ${args[0]} failed. Check that the requested ref and its objects are available locally.`);
}

const decoder = new TextDecoder('utf-8', { fatal: true });
const decode = buffer => decoder.decode(buffer);
function scopeFiles(entries) {
  const assets = new Map();
  let bytes = 0;
  for (const [path, load] of entries) {
    const [asset, file] = assetPath(path);
    let files = assets.get(asset);
    if (!files) { files = new Map(); assets.set(asset, files); }
    if (files.has(file)) throw new Error('Duplicate scoped file');
    const raw = load();
    bytes += raw.length;
    if (bytes > maxBytes) throw new Error('Scoped snapshot exceeds 16 MiB');
    files.set(file, decode(raw));
  }
  return assets;
}

function sourceFiles(repo, commit, prefix) {
  const tree = git(repo, ['ls-tree', '-z', commit, '--', prefix]);
  if (!tree.length) return new Map();
  const row = /^040000 tree ([a-f0-9]+)\t[^\0]+\0$/.exec(decode(tree));
  if (!row || !sha.test(row[1])) throw new Error('Selected Git scope must be a regular tree');
  const rows = decode(git(repo, ['ls-tree', '-rz', row[1]])).split('\0').filter(Boolean);
  return scopeFiles(rows.map(entry => {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/.exec(entry);
    if (!match || !sha.test(match[1])) throw new Error('Unsupported Git entry in selected scope');
    return [match[2], () => git(repo, ['cat-file', 'blob', match[1]])];
  }));
}

function inventoryFiles(root, prefix) {
  let directory = realpathSync(root);
  for (const part of prefix.split('/')) {
    directory = join(directory, part);
    let info;
    try { info = lstatSync(directory); }
    catch (error) { if (error.code === 'ENOENT') return new Map(); throw error; }
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Inventory scope must use regular directories');
  }
  function* files(dir, relative = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = `${relative}${entry.name}`;
      const absolute = join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) yield* files(absolute, `${name}/`);
      else if (entry.isFile() && !entry.isSymbolicLink()) yield [name, () => {
        if (lstatSync(absolute).size > maxBytes) throw new Error('Inventory file exceeds 16 MiB');
        return readFileSync(absolute);
      }];
      else throw new Error('Unsupported inventory entry in selected scope');
    }
  }
  return scopeFiles(files(directory));
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function comparable(asset, files) {
  if (asset.startsWith('model/')) {
    const json = [...files].filter(([path]) => path.endsWith('.json'));
    if (json.length !== 1) return null;
    try {
      const schema = JSON.parse(json[0][1]);
      if (!schema || typeof schema !== 'object' || !('swagger' in schema || 'openapi' in schema)) return null;
      return new Map([['Swagger', JSON.stringify(canonical(schema), null, 2)]]);
    } catch { return null; }
  }
  if (!/^(api|function|hook|batch)\//.test(asset)) return null;
  const sources = [...files].filter(([path]) => path.endsWith('.groovy'));
  if (!sources.length) return null;
  return new Map(sources.map(([path, content]) => [path, content.replace(/\r\n?/g, '\n')]));
}

export function compareObserved({ repo, ref, subdirectory = '', inventory, level, module, group, details = false }) {
  const levels = ['Platform', 'BusinessCore', 'BusinessRegion', 'Tenant'];
  if (!repo || !inventory || !ref || ref.startsWith('-') || !levels.includes(level) || !segment.test(module ?? '') || !segment.test(group ?? '')
    || (subdirectory && !subdirectory.split('/').every(part => segment.test(part)))) throw new Error('Supply a local repo, ref, disposable inventory, level, module code and group code');
  const commit = decode(git(repo, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`])).trim();
  if (!sha.test(commit)) throw new Error('Invalid Git commit');
  const prefix = `src/dev/${level}/${group}`;
  const source = sourceFiles(repo, commit, subdirectory ? `${subdirectory}/${prefix}` : prefix);
  const environment = inventoryFiles(inventory, prefix);
  const rows = [];
  for (const asset of [...new Set([...source.keys(), ...environment.keys()])].sort()) {
    const left = source.has(asset) ? comparable(asset, source.get(asset)) : null;
    const right = environment.has(asset) ? comparable(asset, environment.get(asset)) : null;
    if (!left || !right || left.size !== right.size || [...left.keys()].some(path => !right.has(path))) {
      rows.push({ asset, status: 'unconfirmed', sourceObserved: source.has(asset), environmentObserved: environment.has(asset) });
      continue;
    }
    const changed = [...left.keys()].sort().filter(path => left.get(path) !== right.get(path));
    rows.push({ asset, status: changed.length ? 'observed-changed' : 'observed-equal', changedFiles: changed,
      ...(details && changed.length ? { files: changed.map(path => ({ path, git: left.get(path), environment: right.get(path) })) } : {}) });
  }
  return { commit, scope: { level, module, group }, completeness: 'unconfirmed', rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      repo: { type: 'string' }, ref: { type: 'string' }, subdirectory: { type: 'string' }, inventory: { type: 'string' },
      level: { type: 'string' }, module: { type: 'string' }, group: { type: 'string' }, details: { type: 'boolean' },
    } });
    console.log(JSON.stringify(compareObserved(values), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Observed comparison failed');
    process.exitCode = 1;
  }
}
