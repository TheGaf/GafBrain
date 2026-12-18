import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { buildExport, checksumFor, writePrivateExport } from '../app/Compiler/export-omp.mjs';

const store = '5dc3cb1c-03b5-4d13-9243-2e560cfb56f3';
const body = '  My example decision.\r\nNext line: café 🚀\n  ';
const selected = [{conversation_id:'synthetic-conv', message_id:'synthetic-turn'}];
const fixture = () => [{ id:'synthetic-conv', mapping:{
  node1:{message:{id:'synthetic-turn',author:{role:'user'},create_time:1700000000,content:{content_type:'text',parts:[body]}}},
  node2:{message:{id:'other-turn',author:{role:'assistant'},create_time:1700000001,content:{content_type:'text',parts:['excluded text']}}}
}}];
const output = (raw=fixture(), selection=selected) => buildExport(raw,selection,store,'2026-12-18T00:00:00Z');
test('selected text and original role; required manifest and memory fields', () => {
  const data = output(), m = data.memories[0];
  assert.equal(data.protocol_version,'0.6.1'); assert.equal(data.origin,'store:'+store);
  assert.equal(data.intent,'copy'); assert.equal(data.selection,'selection'); assert.deepEqual(data.tombstones,[]);
  assert.equal(data.memories.length,1); assert.equal(m.body,body);
  assert.equal(m['gafbrain.source_role'],'user'); assert.equal(m.media_type,'text/plain');
  assert.equal(m.created_at,'2023-11-14T22:13:20.000Z'); assert.match(m.identifier,/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(m.links[0].target,'urn:gafbrain:chatgpt:synthetic-conv:message:synthetic-turn');
  assert.equal(m.links[0].dangling,true);
  assert.equal(JSON.parse(JSON.stringify(data)).memories[0].body,body);
  assert.ok(!JSON.stringify(data).includes('excluded text'));
});
test('checksum agrees with spec byte order; IDs and revs stable across repeated exports', () => {
  const a=output().memories[0], b=output().memories[0];
  const expected='sha256:'+createHash('sha256').update(a.identifier+'\n'+a.created_at+'\n'+a.media_type+'\n'+body,'utf8').digest('hex');
  assert.equal(a.checksum,expected); assert.equal(checksumFor(a),expected);
  assert.equal(a.identifier,b.identifier); assert.equal(a.rev,b.rev);
  const raw=fixture(); raw[0].mapping.node1.message.content.parts=['changed'];
  const c=output(raw).memories[0]; assert.equal(a.identifier,c.identifier); assert.notEqual(a.rev,c.rev);
});
test('invalid, unsupported and unselected data fail closed', () => {
  assert.throws(()=>output(fixture(),[]),/selection/);
  assert.throws(()=>output(fixture(),[...selected,...selected]),/Duplicate/);
  assert.throws(()=>output(fixture(),[{conversation_id:'synthetic-conv',message_id:'missing'}]),/resolve/);
  const raw=fixture(), msg=raw[0].mapping.node1.message;
  msg.content.parts=['one','two']; assert.throws(()=>output(raw),/lossy/);
  msg.content.parts=['-----BEGIN PRIVATE KEY-----']; assert.throws(()=>output(raw),/credential/);
  msg.content.parts=[body]; msg.author.role='system'; assert.throws(()=>output(raw),/user\/assistant/);
});
test('private output, stable origin, no changes to raw input', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'gaf-omp-test-'));
  try {
    const raw=fixture(), original=JSON.stringify(raw);
    const a=writePrivateExport(root,raw,selected), b=writePrivateExport(root,raw,selected);
    const x=JSON.parse(fs.readFileSync(a.path)), y=JSON.parse(fs.readFileSync(b.path));
    assert.equal(x.origin,y.origin); assert.equal(x.memories[0].identifier,y.memories[0].identifier);
    assert.notEqual(a.path,b.path); assert.equal(JSON.stringify(raw),original);
    assert.equal(fs.statSync(a.path).mode & 0o777,0o600);
    assert.equal(fs.statSync(path.dirname(a.path)).mode & 0o777,0o700);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
