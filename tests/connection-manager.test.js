import assert from 'node:assert/strict';
import test from 'node:test';
import { ConnectionManager } from '../lib/connection-manager.js';

function transport() {
  const records = new Map();
  const calls = [];
  return {
    calls,
    snapshot: id => records.get(id) || { id, state: 'disconnected' },
    snapshots: () => [...records.values()],
    async connect(profile) { calls.push(['connect', profile.id]); const value = { id: profile.id, state: 'connected' }; records.set(profile.id, value); return value; },
    async disconnect(id) { calls.push(['disconnect', id]); const value = { id, state: 'disconnected' }; records.set(id, value); return value; },
    async cancel(id) { return this.disconnect(id); },
    async status(id) { calls.push(['status', id]); return this.snapshot(id); },
    async info(id) { calls.push(['info', id]); return this.snapshot(id); },
    terminal(id) { return { ...this.snapshot(id), output: '', cursor: 0 }; },
    async respond(id) { return this.snapshot(id); },
    async tryAutoFill(id) { calls.push(['autofill', id]); },
    forgetSavedPassword(id) { calls.push(['forget', id]); },
    async dispose() { calls.push(['dispose']); },
  };
}

test('transport switching keeps a single public snapshot and routes operations to the selected manager', async () => {
  const ssh = transport(), tsh = transport();
  const manager = new ConnectionManager({ ssh, tsh });
  await manager.connect({ id: 'one' });
  await manager.connect({ id: 'one', connectionType: 'tsh' });
  assert.deepEqual(ssh.calls, [['connect', 'one'], ['disconnect', 'one']]);
  await manager.info('one'); await manager.status('one');
  assert.deepEqual(tsh.calls, [['connect', 'one'], ['info', 'one'], ['status', 'one']]);
  assert.deepEqual(manager.snapshots(), [{ id: 'one', state: 'connected' }]);
  await manager.disconnect('one');
  assert.equal(manager.snapshot('one').state, 'disconnected');
});

test('cancel during transport switching prevents a delayed new connection', async () => {
  const ssh = transport(), tsh = transport();
  const manager = new ConnectionManager({ ssh, tsh });
  await manager.connect({ id: 'one' });
  let release;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  ssh.disconnect = () => { entered(); return new Promise(resolve => { release = resolve; }); };
  const connecting = manager.connect({ id: 'one', connectionType: 'tsh' });
  await started;
  ssh.cancel = async () => ({ id: 'one', state: 'disconnected' });
  await manager.cancel('one');
  release({ id: 'one', state: 'disconnected' });
  await connecting;
  assert.ok(!tsh.calls.some(([action]) => action === 'connect'));
});

test('disposing attempts both transports and prevents future connections', async () => {
  const ssh = transport(), tsh = transport();
  const manager = new ConnectionManager({ ssh, tsh });
  ssh.dispose = async () => { throw new Error('synthetic cleanup failure'); };
  await assert.rejects(manager.dispose(), /synthetic cleanup failure/);
  assert.deepEqual(tsh.calls, [['dispose']]);
  await assert.rejects(manager.connect({ id: 'one' }), { code: 'service_disposed' });
});

test('concurrent transport switches close the intermediate connection before reopening SSH', async () => {
  const ssh = transport(), tsh = transport();
  const manager = new ConnectionManager({ ssh, tsh });
  await manager.connect({ id: 'one' });
  let release;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const disconnect = ssh.disconnect.bind(ssh);
  ssh.disconnect = async id => { entered(); await new Promise(resolve => { release = resolve; }); return disconnect(id); };
  const toTeleport = manager.connect({ id: 'one', connectionType: 'tsh' });
  await started;
  const backToSsh = manager.connect({ id: 'one', connectionType: 'ssh' });
  release();
  await Promise.all([toTeleport, backToSsh]);
  assert.equal(manager.snapshot('one').state, 'connected');
  assert.equal(ssh.snapshot('one').state, 'connected');
  assert.equal(tsh.snapshot('one').state, 'disconnected');
  assert.deepEqual(tsh.calls, [['connect', 'one'], ['disconnect', 'one']]);
});

test('mac-ssh and linux-ssh share the native transport and still close WSL or tsh first', async () => {
  const ssh = transport(), tsh = transport(), native = transport();
  const manager = new ConnectionManager({ ssh, tsh, native });
  await manager.connect({ id: 'one', connectionType: 'linux-ssh' });
  await manager.connect({ id: 'one', connectionType: 'mac-ssh' });
  assert.deepEqual(native.calls, [['connect', 'one'], ['connect', 'one']]);
  assert.deepEqual(ssh.calls, []);
  await manager.connect({ id: 'one', connectionType: 'tsh' });
  assert.deepEqual(native.calls, [['connect', 'one'], ['connect', 'one'], ['disconnect', 'one']]);
  assert.deepEqual(tsh.calls, [['connect', 'one']]);
  await manager.dispose();
  assert.equal(ssh.calls.at(-1)[0], 'dispose');
  assert.equal(tsh.calls.at(-1)[0], 'dispose');
  assert.equal(native.calls.at(-1)[0], 'dispose');
});
