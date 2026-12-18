import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Experimental, export-only projection of explicit raw text turns.
export const VERSION = '0.6.1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha256 = s => createHash('sha256').update(s, 'utf8').digest('hex');
const nonempty = s => typeof s === 'string' && s.length > 0;
const quoteId = s => encodeURIComponent(s);
const credentialPattern = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|Bearer\s+[A-Za-z0-9._~-]{16,})\b/i;
function uuidV5(namespace, name) {
  const bytes = createHash('sha1').update(Buffer.from(namespace.replaceAll('-', ''), 'hex')).update(name, 'utf8').digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const s = bytes.toString('hex');
  return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
}
function isoTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) throw new Error('Selected message lacks a valid original timestamp');
  return new Date(seconds * 1000).toISOString();
}
function conversationsFrom(raw) {
  const list = Array.isArray(raw) ? raw : raw?.conversations ?? raw?.items;
  if (!Array.isArray(list)) throw new Error('Unsupported ChatGPT conversation export');
  return list;
}
export function checksumFor(memory) {
  const fields = [memory.identifier];
  if (memory.version !== undefined) fields.push(String(memory.version));
  fields.push(memory.created_at);
  if (memory.updated_at !== undefined) fields.push(memory.updated_at);
  fields.push(memory.media_type);
  return 'sha256:' + sha256(fields.join('\n') + '\n' + memory.body);
}
export function buildExport(raw, selection, storeId, exportedAt = new Date().toISOString()) {
  if (!UUID.test(storeId)) throw new Error('Invalid private store UUID');
  if (!Array.isArray(selection) || !selection.length) throw new Error('Explicit nonempty selection required');
  const conversations = conversationsFrom(raw);
  const byId = new Map();
  for (const conv of conversations) {
    const id = conv?.id ?? conv?.conversation_id;
    if (!nonempty(id)) continue;
    if (byId.has(id)) throw new Error('Duplicate conversation ID in input');
    byId.set(id, conv);
  }
  const seen = new Set();
  const memories = [];
  for (const entry of selection) {
    const { conversation_id: cid, message_id: mid } = entry ?? {};
    if (!nonempty(cid) || !nonempty(mid)) throw new Error('Each selection needs conversation_id and message_id');
    const key = JSON.stringify([cid,mid]);
    if (seen.has(key)) throw new Error('Duplicate selected message');
    seen.add(key);
    const conv = byId.get(cid);
    if (!conv) throw new Error('Selected conversation not found');
    const nodes = Object.values(conv.mapping ?? {}).filter(n => n?.message?.id === mid);
    if (nodes.length !== 1) throw new Error('Selected original message ID must resolve exactly once');
    const msg = nodes[0].message;
    const parts = msg.content?.parts;
    if (msg.content?.content_type !== 'text' || !Array.isArray(parts) || parts.length !== 1 || typeof parts[0] !== 'string') {
      throw new Error('Selected message is not a single plain-text part; refusing lossy conversion');
    }
    const body = parts[0]; // whitespace is intentional; no trim/normalization
    // Reject ill-formed UTF-16 instead of silently replacing bytes during UTF-8 encoding.
    if (Buffer.from(body, 'utf8').toString('utf8') !== body) throw new Error('Selected message is not valid Unicode text');
    if (credentialPattern.test(body)) throw new Error('Potential credential found; remove it from the export selection');
    const role = msg.author?.role;
    if (!['user','assistant'].includes(role)) throw new Error('Only explicitly selected user/assistant turns are supported');
    const identifier = uuidV5(storeId, key);
    const created_at = isoTime(msg.create_time);
    const memory = {
      identifier, protocol_version: VERSION, media_type: 'text/plain',
      created_at, body,
      'gafbrain.source_role': role,
      links: [{
        rel: 'supported_by', type: 'transcript',
        target: 'urn:gafbrain:chatgpt:' + quoteId(cid) + ':message:' + quoteId(mid),
        dangling: true
      }]
    };
    memory.checksum = checksumFor(memory);
    // Stable for identical source revisions. No historical supersession is asserted.
    memory.rev = sha256(JSON.stringify(memory));
    memories.push(memory);
  }
  return { protocol_version: VERSION, origin: 'store:' + storeId, exported_at: exportedAt,
    selection: 'selection', intent: 'copy', media_types: ['text/plain'], tombstones: [], memories };
}

export function writePrivateExport(root, raw, selection) {
  // Private workspace is already excluded from the GafBrain repository.
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  if (fs.realpathSync(workspace) !== path.join(fs.realpathSync(root), 'workspace')) throw new Error('Workspace symlink is not supported');
  const folder = path.join(workspace, 'OMP');
  fs.mkdirSync(folder, { mode: 0o700, recursive: true });
  if (fs.realpathSync(folder) !== path.join(fs.realpathSync(workspace), 'OMP')) throw new Error('OMP directory symlink is not supported');
  fs.chmodSync(folder, 0o700);
  const originFile = path.join(folder, 'origin.json');
  try { fs.writeFileSync(originFile, JSON.stringify({ store_id: randomUUID() }) + '\n', { flag: 'wx', mode: 0o600 }); }
  catch (err) { if (err.code !== 'EEXIST') throw err; }
  if (!fs.lstatSync(originFile).isFile()) throw new Error('Invalid origin file');
  const storeId = JSON.parse(fs.readFileSync(originFile,'utf8')).store_id;
  const result = buildExport(raw, selection, storeId);
  const serialized = JSON.stringify(result, null, 2) + '\n';
  if (Buffer.byteLength(serialized, 'utf8') > 1024 * 1024) throw new Error('Inline selection exceeds 1 MiB; split the selection (bundle export is not implemented)');
  const name = 'selection-' + randomUUID() + '.json';
  const destination = path.join(folder, name);
  const staging = destination + '.tmp';
  try {
    fs.writeFileSync(staging, serialized, { flag: 'wx', mode: 0o600 });
    fs.renameSync(staging, destination);
  } catch (error) { try { fs.unlinkSync(staging); } catch {} throw error; }
  return { path: destination, count: result.memories.length };
}

function main(args) {
  if (args.length !== 3 || args[2] !== '--confirm-private-export') {
    throw new Error('Usage: node app/Compiler/export-omp.mjs RAW_CONVERSATIONS_JSON SELECTION_JSON --confirm-private-export');
  }
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const raw = JSON.parse(fs.readFileSync(args[0], 'utf8'));
  const selection = JSON.parse(fs.readFileSync(args[1], 'utf8'));
  const result = writePrivateExport(root, raw, selection);
  console.log('Exported ' + result.count + ' selected messages to private workspace: ' + path.relative(root,result.path));
  console.log('Review privately before sharing. No network requests made.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error('OMP export stopped: ' + (error instanceof SyntaxError ? 'Invalid JSON input' : error.message)); process.exitCode = 1; }
}
