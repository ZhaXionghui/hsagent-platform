import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WorkbenchService, createActionHandler } from '../lib/service.js';
import { toolDefinitions, apply } from '../index.js';

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'zxh-workbench-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const connections = {
    snapshots: () => [],
    connect: async profile => ({ id: profile.id, state: 'authentication_required', attemptId: 'attempt-1' }),
    status: async id => ({ id, state: 'connected' }),
    info: async id => ({ id, state: 'connected', info: { hostname: 'actual-test-host' } }),
    disconnect: async id => { calls.push(['disconnect', id]); return { id, state: 'disconnected' }; },
    cancel: async id => ({ id, state: 'disconnected' }),
    terminal: () => ({ output: 'Password:', cursor: 9 }),
    respond: async () => ({ state: 'authentication_required' }),
    dispose: async () => {},
  };
  return { dir, calls, connections, service: new WorkbenchService({ dataDir: dir, connections }) };
}

const profile = { name: '集群', host: 'my-cluster', port: 0 };

test('UI and tools share CRUD, connection and persistence, without exposing terminal tools', async t => {
  const { service, dir, calls, connections } = await setup(t);
  const tools = toolDefinitions(service);
  const result = await tools[0].execute({ action: 'save', server: profile });
  assert.equal(result.ok, true);
  const id = result.data.id;
  const handler = createActionHandler(service);
  const reply = await handler(new Request('http://localhost/api/zxh-workbench/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'list' }),
  }));
  assert.equal(reply.headers.get('cache-control'), 'no-store');
  assert.equal((await reply.json()).data.servers[0].id, id);
  assert.equal((await tools[1].execute({ action: 'connect', id })).data.state, 'authentication_required');
  assert.equal((await tools[1].execute({ action: 'info', id })).data.info.hostname, 'actual-test-host');
  const infoReply = await handler(new Request('http://localhost/api/zxh-workbench/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'info', id }),
  }));
  assert.equal((await infoReply.json()).data.info.hostname, 'actual-test-host');
  const restarted = new WorkbenchService({ dataDir: dir, connections });
  assert.equal((await restarted.run({ action: 'list' })).servers[0].id, id);
  assert.deepEqual(tools.map(tool => tool.name), ['zxh_workbench_servers', 'zxh_workbench_connection']);
  assert.equal((await tools[1].execute({ action: 'respond', id, input: 'secret' })).ok, false);
  await assert.rejects(service.run({ action: 'terminal', id }, { source: 'tool' }), { code: 'user_only' });
  await service.run({ action: 'save', server: { ...result.data, host: 'other-cluster' } });
  assert.deepEqual(calls, [['disconnect', id]]);
  await tools[0].execute({ action: 'remove', id });
  assert.equal((await service.run({ action: 'list' })).servers.length, 0);
  assert.equal((JSON.parse(await readFile(join(dir, 'servers.json')))).servers.length, 0);
});

test('configuration whitelist rejects secrets, option injection, invalid endpoints and duplicate persisted IDs', async t => {
  const { service, dir, connections } = await setup(t);
  for (const server of [
    { ...profile, password: 'do-not-store' }, { ...profile, otp: '123456' },
    { ...profile, host: '-oProxyCommand=bad' }, { ...profile, host: 'x;touch /tmp/x' },
    { ...profile, wslDistro: 'Ubuntu;cmd' }, { ...profile, port: 65536 },
    { ...profile, identityFile: 'C:secret' },
  ]) await assert.rejects(service.run({ action: 'save', server }), { code: 'invalid_request' });
  const server = await service.run({ action: 'save', server: profile });
  const disk = await readFile(join(dir, 'servers.json'), 'utf8');
  assert.ok(!disk.includes('do-not-store'));
  assert.ok(!disk.includes('actual-test-host'));
  await writeFile(join(dir, 'servers.json'), JSON.stringify({ version: 1, servers: [server, server] }));
  const invalid = new WorkbenchService({ dataDir: dir, connections });
  await assert.rejects(invalid.run({ action: 'save', server: profile }), { code: 'invalid_storage' });
  assert.equal((JSON.parse(await readFile(join(dir, 'servers.json')))).servers.length, 2);
});

test('concurrent saves do not lose profiles and name-only changes keep connections', async t => {
  const { service, calls } = await setup(t);
  const saved = await Promise.all(Array.from({ length: 12 }, (_, i) => service.run({ action: 'save', server: { ...profile, name: `server-${i}` } })));
  assert.equal((await service.run({ action: 'list' })).servers.length, 12);
  await service.run({ action: 'save', server: { ...saved[0], name: 'renamed' } });
  assert.equal(calls.length, 0);
});

test('sidebar preferences are UI-only, persist independently and reject unsupported parameters', async t => {
  const { dir, service, connections, calls } = await setup(t);
  assert.deepEqual(await service.run({ action: 'preferences-get' }), { sidebarEnabled: false });
  await assert.rejects(service.run({ action: 'preferences-get' }, { source: 'tool' }), { code: 'user_only' });
  await assert.rejects(service.run({ action: 'preferences-save', sidebarEnabled: true }, { source: 'tool' }), { code: 'user_only' });
  for (const request of [
    { action: 'preferences-save', sidebarEnabled: 'true' },
    { action: 'preferences-save', sidebarEnabled: true, password: 'synthetic' },
    { action: 'preferences-get', id: 'unexpected' },
  ]) await assert.rejects(service.run(request), { code: 'invalid_request' });
  await service.run({ action: 'preferences-save', sidebarEnabled: true });
  const restarted = new WorkbenchService({ dataDir: dir, connections });
  assert.deepEqual(await restarted.run({ action: 'preferences-get' }), { sidebarEnabled: true });
  await Promise.all([
    restarted.run({ action: 'preferences-save', sidebarEnabled: true }),
    restarted.run({ action: 'preferences-save', sidebarEnabled: false }),
  ]);
  assert.deepEqual(await restarted.run({ action: 'preferences-get' }), { sidebarEnabled: false });
  assert.deepEqual(calls, []);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'ui-preferences.json'), 'utf8')), { version: 1, sidebarEnabled: false });
});

test('corrupt server profiles do not block preference recovery and corrupt preferences remain intact', async t => {
  const { dir, connections } = await setup(t);
  await writeFile(join(dir, 'servers.json'), '{invalid server JSON');
  const service = new WorkbenchService({ dataDir: dir, connections });
  assert.deepEqual(await service.run({ action: 'preferences-save', sidebarEnabled: true }), { sidebarEnabled: true });
  await assert.rejects(service.run({ action: 'list' }), { code: 'invalid_storage' });
  await writeFile(join(dir, 'ui-preferences.json'), '{invalid preference JSON');
  const restarted = new WorkbenchService({ dataDir: dir, connections });
  const handler = createActionHandler(restarted);
  const response = await handler(new Request('http://localhost/api/zxh-workbench/action', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'preferences-save', sidebarEnabled: false }),
  }));
  const result = await response.json();
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'preferences_storage_unavailable');
  assert.equal(await readFile(join(dir, 'ui-preferences.json'), 'utf8'), '{invalid preference JSON');
});

test('failed preference writes keep the last effective state and permit retry', async t => {
  const { dir, service } = await setup(t);
  await service.run({ action: 'preferences-save', sidebarEnabled: true });
  const actualFile = service.preferences.file;
  service.preferences.file = join(dir, 'missing', 'ui-preferences.json');
  await assert.rejects(service.run({ action: 'preferences-save', sidebarEnabled: false }), { code: 'preferences_storage_unavailable' });
  assert.deepEqual(await service.run({ action: 'preferences-get' }), { sidebarEnabled: true });
  service.preferences.file = actualFile;
  assert.deepEqual(await service.run({ action: 'preferences-save', sidebarEnabled: false }), { sidebarEnabled: false });
});

test('legacy SSH profiles gain a default type and Teleport profiles keep no SSH identity or password', async t => {
  const { dir, calls, connections } = await setup(t);
  await writeFile(join(dir, 'servers.json'), JSON.stringify({ version: 1, servers: [{ ...profile, id: 'legacy' }] }));
  const removals = [];
  const service = new WorkbenchService({ dataDir: dir, connections, passwords: {
    savedIds: async () => [], remove: async id => { removals.push(id); return { id, saved: false }; },
    save: async () => { throw new Error('Teleport must never enter password storage.'); },
  } });
  const legacy = (await service.run({ action: 'list' })).servers[0];
  assert.equal(legacy.connectionType, 'ssh');
  const saved = await service.run({ action: 'save', server: {
    ...legacy, connectionType: 'tsh', host: 'cluster1-910B05', username: 'root', wslDistro: '', identityFile: 'C:\\Users\\example\\.ssh\\old-key',
  } });
  assert.equal(saved.connectionType, 'tsh');
  assert.equal(saved.wslDistro, 'Ubuntu-22.04');
  assert.ok(!Object.hasOwn(saved, 'identityFile'));
  assert.deepEqual(calls, [['disconnect', 'legacy']]);
  assert.deepEqual(removals, ['legacy']);
  await assert.rejects(service.run({ action: 'password-save', id: 'legacy', password: 'synthetic' }), { code: 'unsupported_authentication' });
  assert.equal((await new WorkbenchService({ dataDir: dir, connections }).run({ action: 'list' })).servers[0].connectionType, 'tsh');
  for (const server of [
    { ...profile, connectionType: 'unknown' },
    { ...profile, connectionType: 'tsh', username: '' },
  ]) await assert.rejects(service.run({ action: 'save', server }), { code: 'invalid_request' });
});

test('HTTP rejects malformed requests and suppresses internal error details', async t => {
  const { service, connections } = await setup(t);
  const handler = createActionHandler(service);
  const send = (body, type = 'application/json') => handler(new Request('http://localhost/api/zxh-workbench/action', {
    method: 'POST', headers: { 'content-type': type }, body,
  }));
  assert.equal((await send('{}', 'text/plain')).status, 415);
  assert.equal((await send('{')).status, 400);
  assert.equal((await send(JSON.stringify({ action: 'unknown' }))).status, 400);
  assert.equal((await send(JSON.stringify({ action: 'list', input: 'secret' }))).status, 400);
  const server = await service.run({ action: 'save', server: profile });
  connections.status = async () => { throw new Error('sensitive-internal-detail'); };
  const response = await send(JSON.stringify({ action: 'status', id: server.id }));
  assert.ok(!(await response.text()).includes('sensitive-internal-detail'));
});

test('cancel and list remain responsive while a connection is being prepared', async t => {
  const { service, connections } = await setup(t);
  const server = await service.run({ action: 'save', server: profile });
  let finish;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  connections.connect = () => { entered(); return new Promise(resolve => { finish = resolve; }); };
  let cancelled = false;
  connections.cancel = async () => { cancelled = true; return { state: 'disconnected' }; };
  const pending = service.run({ action: 'connect', id: server.id });
  await started;
  try {
    const result = await Promise.race([
      service.run({ action: 'cancel', id: server.id }),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 100)),
    ]);
    assert.notEqual(result, 'blocked');
    assert.equal(cancelled, true);
    assert.equal((await service.run({ action: 'list' })).servers.length, 1);
  } finally { finish({ state: 'disconnected' }); await pending; }
});

test('password operations are UI-only and ordinary profiles and tools never expose password data', async t => {
  const { service, connections } = await setup(t);
  const saved = new Set();
  const removed = [];
  let autoFill = 0;
  let forgotten = 0;
  connections.tryAutoFill = async () => { autoFill++; };
  connections.forgetSavedPassword = () => { forgotten++; };
  service.passwords = {
    savedIds: async profiles => profiles.filter(profile => saved.has(profile.id)).map(profile => profile.id),
    save: async (profile, password) => { assert.equal(password, 'synthetic-secret'); saved.add(profile.id); return { id: profile.id, saved: true }; },
    remove: async id => { removed.push(id); saved.delete(id); return { id, saved: false }; },
  };
  const server = await service.run({ action: 'save', server: profile });
  await assert.rejects(service.run({ action: 'password-save', id: server.id, password: 'synthetic-secret' }, { source: 'tool' }), { code: 'user_only' });
  await assert.rejects(service.run({ action: 'password-remove', id: server.id }, { source: 'tool' }), { code: 'user_only' });
  const response = await service.run({ action: 'password-save', id: server.id, password: 'synthetic-secret' });
  assert.deepEqual(response, { id: server.id, saved: true });
  assert.equal(autoFill, 1);
  assert.deepEqual((await service.run({ action: 'list' })).savedPasswords, [server.id]);
  const toolList = await service.run({ action: 'list' }, { source: 'tool' });
  assert.ok(!Object.hasOwn(toolList, 'savedPasswords'));
  assert.ok(!JSON.stringify(toolList).includes('synthetic-secret'));
  assert.ok(!(await readFile(service.file, 'utf8')).includes('synthetic-secret'));
  await service.run({ action: 'password-remove', id: server.id });
  assert.equal(forgotten, 1);
  assert.equal((await service.run({ action: 'list' })).servers.length, 1);
  await service.run({ action: 'password-save', id: server.id, password: 'synthetic-secret' });
  await service.run({ action: 'save', server: { ...server, host: 'changed.example' } });
  assert.equal(saved.size, 0);
  assert.ok(removed.includes(server.id));
});

// Saving a mac-ssh / linux-ssh profile expands ~/ against the host home, which
// must be a POSIX path; on Windows the validator correctly refuses instead.
const posixOnly = process.platform === 'win32' ? { skip: 'POSIX 专属：~/ 密钥展开依赖 POSIX 主目录' } : {};

test('mac-ssh and linux-ssh are selectable, keep POSIX keys, and never store a password', posixOnly, async t => {
  const { service, calls } = await setup(t);
  const tools = toolDefinitions(service);
  assert.deepEqual(tools[0].parameters.properties.server.properties.connectionType.enum, ['ssh', 'tsh', 'mac-ssh', 'linux-ssh']);
  const secret = 'synthetic-native-password';
  let writes = 0;
  service.passwords = { savedIds: async () => [], save: async () => { writes++; }, remove: async id => ({ id, saved: false }) };
  const linux = await service.run({ action: 'save', server: { ...profile, connectionType: 'linux-ssh', identityFile: '~/.ssh/id_ed25519', wslDistro: '' } });
  assert.equal(linux.connectionType, 'linux-ssh');
  assert.equal(linux.identityFile, '~/.ssh/id_ed25519');
  assert.equal(linux.wslDistro, 'Ubuntu-22.04');
  const mac = await service.run({ action: 'save', server: { ...linux, connectionType: 'mac-ssh', identityFile: '/Users/ada/.ssh/id_ed25519' } });
  assert.equal(mac.connectionType, 'mac-ssh');
  assert.equal(mac.identityFile, '/Users/ada/.ssh/id_ed25519');
  assert.deepEqual(calls, [['disconnect', linux.id]]);
  await assert.rejects(service.run({ action: 'password-save', id: mac.id, password: secret }), { code: 'unsupported_authentication' });
  assert.equal(writes, 0);
  assert.equal((await readFile(service.file, 'utf8')).includes(secret), false);
  for (const server of [
    { ...profile, connectionType: 'linux-ssh', identityFile: 'C:\\Users\\ada\\.ssh\\id' },
    { ...profile, connectionType: 'mac-ssh', identityFile: '~/.ssh/../../id_ed25519' },
    { ...profile, connectionType: 'win-ssh' },
  ]) await assert.rejects(service.run({ action: 'save', server }), { code: 'invalid_request' });
});

test('unavailable password storage does not hide servers or disclose internal error text', async t => {
  const { service } = await setup(t);
  await service.run({ action: 'save', server: profile });
  service.passwords = { savedIds: async () => { throw new Error('synthetic-internal-detail'); } };
  const result = await service.run({ action: 'list' });
  assert.equal(result.servers.length, 1);
  assert.deepEqual(result.savedPasswords, []);
  assert.ok(result.passwordStorageError);
  assert.ok(!JSON.stringify(result).includes('synthetic-internal-detail'));
});

test('Host mounts the exact authenticated route, both tools and an awaited disposer', async () => {
  const routes = [], tools = [], disposers = [], provided = [];
  apply({
    connection: { fetch: { register: route => routes.push(route) } },
    subprocess: {}, tools: { register: tool => tools.push(tool) },
    provide: (...args) => provided.push(args), effect: callback => disposers.push(callback()),
  });
  assert.deepEqual(routes.map(route => route.path), ['/api/zxh-workbench/action']);
  assert.equal(tools.length, 2);
  assert.equal(provided[0][0], 'zxhWorkbenchHost');
  await disposers[0]();
});
