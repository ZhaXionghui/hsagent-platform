import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { WslConnectionManager } from '../lib/wsl-connection.js';

const profile = {
  id: 'server-one', name: 'Test server', host: 'login.example.test',
  username: 'researcher', port: 22, wslDistro: 'Ubuntu-22.04',
};

class FakeSubprocess {
  constructor() {
    this.spawns = [];
    this.terminals = [];
    this.active = false;
    this.identities = new Set();
    this.infoText = '__ZXH_SERVER_INFO_V1_BEGIN__\nhostname\tcompute-one\nos\tUbuntu 22.04\nkernel\t6.8\narchitecture\tx86_64\nusername\tresearcher\ncpuCount\t16\nmemoryTotalBytes\t17179869184\nmemoryAvailableBytes\t8589934592\ndiskTotalBytes\t1099511627776\ndiskAvailableBytes\t549755813888\nuptimeSeconds\t3600.25\n__ZXH_SERVER_INFO_V1_END__\n';
  }

  async resolveExecutable(name) {
    assert.equal(name, 'wsl.exe');
    if (this.unavailable) throw new Error('not found');
    return 'C:\\Windows\\System32\\wsl.exe';
  }

  spawn(spec) {
    this.spawns.push(spec);
    let text = '';
    let exitCode = 0;
    const script = spec.argv[6] ?? '';
    if (spec.argv[4] === 'wslpath') {
      text = '/mnt/' + spec.argv.at(-1)[0].toLowerCase() + spec.argv.at(-1).slice(2);
    } else if (script.includes('source=$1')) {
      const source = spec.argv.at(-2);
      const directory = spec.argv.at(-1);
      if (this.missingIdentity) exitCode = 66;
      else {
        text = directory ? `${directory}/identity` : source.replace(/^~\//, '/home/tester/');
        if (directory) this.identities.add(directory);
      }
    } else if (script.includes('rm -f -- "$1/identity"')) {
      this.identities.delete(spec.argv.at(-1));
    } else if (script.includes('readlink')) {
      text = `/home/tester/.cache/zxh-workbench/ssh/${spec.argv.at(-1)}`;
    } else if (script.includes('-O check')) {
      exitCode = this.active ? 0 : 1;
    } else if (script.includes('ProxyCommand=false')) {
      exitCode = this.infoExitCode ?? 0;
      text = this.infoText;
    }
    const handle = {
      done: Promise.resolve({ exitCode }),
      collected: { stdout: { readFrom: () => ({ text }) } },
      terminate() {},
      waitForExit: async () => true,
    };
    return handle;
  }

  async spawnTerminal(spec) {
    let resolveDone;
    const output = new PassThrough();
    const handle = {
      spec, output, writes: [], terminated: 0,
      done: new Promise(resolve => { resolveDone = resolve; }),
      write: async text => { handle.writes.push(text); },
      terminate: async () => {
        handle.terminated++;
        this.active = false;
        output.end();
        resolveDone({ exitCode: 0 });
      },
      exit: code => { output.end(); resolveDone({ exitCode: code }); },
    };
    this.terminals.push(handle);
    return handle;
  }
}

function fixture(t, options = {}) {
  const subprocess = new FakeSubprocess();
  const manager = new WslConnectionManager({ subprocess, pollIntervalMs: 60000, ...options });
  t.after(() => manager.dispose());
  return { subprocess, manager };
}

const flushOutput = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise(settle => { resolve = settle; });
  return { promise, resolve };
}

async function promptly(promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('cancellation did not settle promptly')), 1000); }),
    ]);
  } finally { clearTimeout(timer); }
}

test('launches WSL foreground ControlMaster and never native Windows SSH', async t => {
  const { manager, subprocess } = fixture(t);
  const result = await manager.connect(profile);
  assert.equal(result.state, 'authentication_required');
  const { argv } = subprocess.terminals[0].spec;
  assert.match(argv[0], /wsl\.exe$/);
  assert.deepEqual(argv.slice(1, 5), ['-d', 'Ubuntu-22.04', '--exec', 'ssh']);
  assert.ok(argv.includes('-M') && argv.includes('-N'));
  assert.ok(!argv.includes('-f'));
  assert.ok(argv.includes('ControlPersist=no'));
  assert.ok(argv.includes('StrictHostKeyChecking=ask'));
  assert.ok(argv.includes('ServerAliveInterval=30'));
  const socket = argv[argv.indexOf('-S') + 1];
  assert.match(socket, /^\/home\/tester\/\.cache\/zxh-workbench\/ssh\/[a-f0-9]{24}\.sock$/);
  assert.equal(subprocess.spawns[0].stdio.stdin, 'ignore');
});

test('concurrent connects reuse one attempt and one PTY', async t => {
  const { manager, subprocess } = fixture(t);
  const [first, second] = await Promise.all([manager.connect(profile), manager.connect(profile)]);
  assert.equal(first.attemptId, second.attemptId);
  assert.equal(subprocess.terminals.length, 1);
  assert.equal(manager.snapshots().length, 1);
});

test('supports multistep password/OTP and redacts echo across output chunks', async t => {
  const { manager, subprocess } = fixture(t);
  const connected = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flushOutput();
  assert.equal(manager.terminal(profile.id).output, 'Password: ');
  await manager.respond(profile.id, 'private-password', connected.attemptId);
  terminal.output.write('private-pass');
  await flushOutput();
  assert.ok(!manager.terminal(profile.id).output.includes('private-pass'));
  terminal.output.write('word\r\nOTP: ');
  await flushOutput();
  assert.equal(manager.terminal(profile.id).output, 'Password: [已隐藏]\r\nOTP: ');
  await manager.respond(profile.id, '093127', connected.attemptId);
  terminal.output.write('093');
  await flushOutput();
  assert.ok(!manager.terminal(profile.id).output.includes('093'));
  terminal.output.write('127\r\n');
  await flushOutput();
  assert.deepEqual(terminal.writes, ['private-password\r', '093127\r']);
  const output = manager.terminal(profile.id).output;
  assert.ok(!output.includes('private-password') && !output.includes('093127'));
  assert.ok(!JSON.stringify(manager.snapshot(profile.id)).includes('private-password'));
  subprocess.active = true;
  assert.equal((await manager.status(profile.id)).state, 'connected');
  assert.equal(manager.terminal(profile.id).output, '');
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
  terminal.output.write('post-login output is not retained');
  await flushOutput();
  assert.equal(manager.terminal(profile.id).output, '');
});

test('terminal output uses independent bounded cursors', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('first\n');
  await flushOutput();
  const first = manager.terminal(profile.id);
  terminal.output.write('second\n');
  await flushOutput();
  assert.equal(manager.terminal(profile.id, first.cursor).output, 'second\n');
  terminal.output.write('x'.repeat(80000));
  await flushOutput();
  const bounded = manager.terminal(profile.id, 0);
  assert.equal(bounded.output.length, 64 * 1024);
  assert.equal(bounded.truncated, true);
});

test('cancel closes PTY, clears credentials and rejects stale responses', async t => {
  const { manager, subprocess } = fixture(t);
  const first = await manager.connect(profile);
  await manager.respond(profile.id, 'fake-one-time-secret', first.attemptId);
  const result = await manager.cancel(profile.id);
  assert.equal(result.state, 'disconnected');
  assert.equal(subprocess.terminals[0].terminated, 1);
  assert.equal(manager.terminal(profile.id).output, '');
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
  const second = await manager.connect(profile);
  assert.notEqual(second.attemptId, first.attemptId);
  await assert.rejects(manager.respond(profile.id, 'unused', first.attemptId), { code: 'stale_authentication' });
  assert.equal(subprocess.terminals[1].writes.length, 0);
});

test('authentication timeout performs owned cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, subprocess } = fixture(t, { authTimeoutMs: 15 });
  await manager.connect(profile);
  t.mock.timers.tick(15015);
  await flushOutput();
  assert.equal(manager.snapshot(profile.id).state, 'error');
  assert.equal(subprocess.terminals[0].terminated, 1);
  assert.ok(subprocess.spawns.some(spec => spec.argv[6].includes('-O exit')));
});

test('unexpected exit sanitizes remaining echo and updates status', async t => {
  const { manager, subprocess } = fixture(t);
  const attempt = await manager.connect(profile);
  await manager.respond(profile.id, 'secret-on-exit', attempt.attemptId);
  subprocess.terminals[0].output.write('secret-on');
  subprocess.terminals[0].exit(255);
  await delay(10);
  assert.equal(manager.snapshot(profile.id).state, 'error');
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
  assert.ok(!manager.terminal(profile.id).output.includes('secret-on'));
});

test('invalid parameters and missing WSL do not fall back to Windows SSH', async t => {
  const { manager, subprocess } = fixture(t);
  await assert.rejects(manager.connect({ ...profile, host: '-oProxyCommand=bad' }), { code: 'invalid_server' });
  await assert.rejects(manager.connect({ ...profile, identityFile: 'C:relative-key' }), { code: 'invalid_server' });
  subprocess.unavailable = true;
  const result = await manager.connect(profile);
  assert.equal(result.state, 'error');
  assert.equal(subprocess.terminals.length, 0);
});

test('failed master check disconnects a formerly connected server', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  subprocess.active = true;
  assert.equal((await manager.status(profile.id)).state, 'connected');
  subprocess.active = false;
  assert.equal((await manager.status(profile.id)).state, 'error');
  assert.equal(subprocess.terminals[0].terminated, 1);
});

test('alias inherits user/port and Linux identity argument remains literal', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect({ ...profile, host: 'cluster-alias', username: '', port: 0, identityFile: '/home/tester/key with spaces' });
  const { argv } = subprocess.terminals[0].spec;
  assert.ok(!argv.includes('-p') && !argv.includes('-l'));
  assert.equal(argv[argv.indexOf('-i') + 1], '/home/tester/key with spaces');
  assert.deepEqual(argv.slice(-2), ['--', 'cluster-alias']);
});

test('failed terminal cleanup reports error and allows a later retry', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  const terminate = terminal.terminate;
  let first = true;
  terminal.terminate = async () => {
    if (first) { first = false; throw new Error('fixture termination failed'); }
    await terminate();
  };
  await assert.rejects(manager.disconnect(profile.id), { code: 'cleanup_failed' });
  assert.equal(manager.snapshot(profile.id).state, 'error');
  assert.equal((await manager.disconnect(profile.id)).state, 'disconnected');
  assert.equal(terminal.terminated, 1);
});

test('same-tick connect and cancel do not start WSL or leak a PTY', async t => {
  const { manager, subprocess } = fixture(t);
  const [connection, cancellation] = await promptly(Promise.all([
    manager.connect(profile), manager.cancel(profile.id),
  ]));
  assert.equal(connection.state, 'disconnected');
  assert.equal(cancellation.state, 'disconnected');
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.equal(subprocess.spawns.length, 0);
  assert.equal(subprocess.terminals.length, 0);
});

test('cancel aborts pending WSL socket setup before terminal allocation', async t => {
  const { manager, subprocess } = fixture(t);
  const started = deferred();
  const spawn = subprocess.spawn.bind(subprocess);
  let aborted = false;
  let terminated = 0;
  subprocess.spawn = spec => {
    const handle = spawn(spec);
    if (spec.argv[6].includes('readlink')) {
      handle.done = new Promise(resolve => {
        spec.signal.addEventListener('abort', () => {
          aborted = true;
          resolve({ exitCode: 1 });
        }, { once: true });
      });
      handle.terminate = () => { terminated++; };
      started.resolve();
    }
    return handle;
  };
  const connection = manager.connect(profile);
  await started.promise;
  const [cancellation] = await promptly(Promise.all([manager.cancel(profile.id), connection]));
  assert.equal(cancellation.state, 'disconnected');
  assert.equal(aborted, true);
  assert.equal(terminated, 1);
  assert.equal(subprocess.terminals.length, 0);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
});

test('WSL setup does not allocate the PTY before its ordinary process range has exited', async t => {
  const { manager, subprocess } = fixture(t);
  const spawn = subprocess.spawn.bind(subprocess);
  let release;
  subprocess.spawn = spec => {
    const handle = spawn(spec);
    if (spec.argv[6]?.includes('readlink')) handle.waitForExit = () => new Promise(resolve => { release = resolve; });
    return handle;
  };
  const pending = manager.connect(profile);
  await flushOutput();
  assert.equal(typeof release, 'function');
  assert.equal(subprocess.terminals.length, 0);
  release(true);
  assert.equal((await pending).state, 'authentication_required');
});

test('ordinary WSL operation timeout terminates then independently confirms cleanup', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, subprocess } = fixture(t);
  let terminated = 0;
  const signals = [];
  subprocess.spawn = () => ({
    done: new Promise(() => {}),
    terminate() { terminated++; },
    waitForExit(signal) {
      signals.push(signal);
      if (signals.length > 1) return Promise.resolve(true);
      return new Promise(resolve => signal.addEventListener('abort', () => resolve(false), { once: true }));
    },
  });
  const record = { wsl: 'wsl.exe', profile, controller: new AbortController() };
  const pending = manager._run(record, 'sh', [], record.controller.signal, 10);
  const rejected = assert.rejects(pending, { code: 'operation_cancelled' });
  t.mock.timers.tick(11);
  await rejected;
  assert.equal(terminated, 1);
  assert.equal(signals.length, 2);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
});

test('disconnect aborts pending PTY allocation and terminates a late handle', async t => {
  const { manager, subprocess } = fixture(t);
  const allocating = deferred();
  const spawnTerminal = subprocess.spawnTerminal.bind(subprocess);
  let aborted = false;
  subprocess.spawnTerminal = async spec => {
    const handle = await spawnTerminal(spec);
    const cancelled = new Promise(resolve => {
      spec.signal.addEventListener('abort', () => { aborted = true; resolve(); }, { once: true });
    });
    allocating.resolve();
    await cancelled;
    return handle;
  };
  const connection = manager.connect(profile);
  await allocating.promise;
  const [disconnection] = await promptly(Promise.all([manager.disconnect(profile.id), connection]));
  assert.equal(aborted, true);
  assert.equal(disconnection.state, 'disconnected');
  assert.equal(subprocess.terminals.length, 1);
  assert.equal(subprocess.terminals[0].terminated, 1);
  assert.equal(manager.records.get(profile.id).handle.spec.signal.aborted, true);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
});

test('a new connect after cancellation gets a fresh uncancelled attempt', async t => {
  const { manager, subprocess } = fixture(t);
  const [, cancelled, fresh] = await promptly(Promise.all([
    manager.connect(profile), manager.cancel(profile.id), manager.connect(profile),
  ]));
  assert.equal(cancelled.state, 'disconnected');
  assert.equal(fresh.state, 'authentication_required');
  assert.equal(subprocess.terminals.length, 1);
  assert.equal(subprocess.terminals[0].spec.signal.aborted, false);
});

test('Windows keys use wslpath and a private per-attempt copy removed after authentication', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect({ ...profile, identityFile: 'C:\\Users\\Test User\\.ssh\\cloud.pem' });
  const conversion = subprocess.spawns.find(spec => spec.argv[4] === 'wslpath');
  assert.equal(conversion.argv.at(-1), 'C:/Users/Test User/.ssh/cloud.pem');
  const preparation = subprocess.spawns.find(spec => spec.argv[6]?.includes('source=$1'));
  assert.equal(preparation.argv.at(-2), '/mnt/c/Users/Test User/.ssh/cloud.pem');
  assert.match(preparation.argv[6], /install -m 600/);
  assert.ok(!preparation.argv[6].includes('chmod 600'));
  const { argv } = subprocess.terminals[0].spec;
  const identity = argv[argv.indexOf('-i') + 1];
  assert.match(identity, /^\/home\/tester\/\.cache\/zxh-workbench\/ssh\/[a-f0-9]{24}\.sock\.key\/identity$/);
  assert.equal(subprocess.identities.size, 1);
  subprocess.active = true;
  await manager.status(profile.id);
  assert.equal(subprocess.identities.size, 0);
  assert.equal(manager.records.get(profile.id).identityDirectory, null);
  assert.ok(!JSON.stringify(manager.snapshot(profile.id)).includes(identity));
});

test('missing identity fails before SSH starts and cleans a Windows key attempt directory', async t => {
  const { manager, subprocess } = fixture(t);
  subprocess.missingIdentity = true;
  const result = await manager.connect({ ...profile, identityFile: 'C:\\Users\\tester\\missing.pem' });
  assert.equal(result.state, 'error');
  assert.match(result.message, /找不到或无法读取密钥/);
  assert.equal(subprocess.terminals.length, 0);
  assert.equal(subprocess.identities.size, 0);
  assert.equal(manager.records.get(profile.id).identityDirectory, null);
});

test('disconnect before authentication removes temporary Windows key material', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect({ ...profile, identityFile: 'C:\\Users\\tester\\key.pem' });
  assert.equal(subprocess.identities.size, 1);
  await manager.cancel(profile.id);
  assert.equal(subprocess.identities.size, 0);
});

test('cancellation during Windows key preparation removes the partially staged key', async t => {
  const { manager, subprocess } = fixture(t);
  const preparing = deferred();
  const spawn = subprocess.spawn.bind(subprocess);
  subprocess.spawn = spec => {
    const handle = spawn(spec);
    if (spec.argv[6]?.includes('source=$1')) {
      handle.done = new Promise(resolve => {
        spec.signal.addEventListener('abort', () => resolve({ exitCode: 1 }), { once: true });
      });
      preparing.resolve();
    }
    return handle;
  };
  const pending = manager.connect({ ...profile, identityFile: 'C:\\Users\\tester\\key.pem' });
  await preparing.promise;
  assert.equal(subprocess.identities.size, 1);
  const [result] = await promptly(Promise.all([manager.cancel(profile.id), pending]));
  assert.equal(result.state, 'disconnected');
  assert.equal(subprocess.identities.size, 0);
  assert.equal(subprocess.terminals.length, 0);
});

test('private key cleanup failure is visible and can be retried after stopping the PTY', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect({ ...profile, identityFile: 'C:\\Users\\tester\\key.pem' });
  const spawn = subprocess.spawn.bind(subprocess);
  let refuseCleanup = true;
  subprocess.spawn = spec => {
    if (refuseCleanup && spec.argv[6]?.includes('rm -f -- "$1/identity"')) {
      return { done: Promise.resolve({ exitCode: 1 }), collected: {}, terminate() {}, waitForExit: async () => true };
    }
    return spawn(spec);
  };
  await assert.rejects(manager.disconnect(profile.id), { code: 'cleanup_failed' });
  assert.equal(manager.snapshot(profile.id).state, 'error');
  assert.equal(subprocess.identities.size, 1);
  assert.equal(subprocess.terminals[0].terminated, 1);
  refuseCleanup = false;
  assert.equal((await manager.disconnect(profile.id)).state, 'disconnected');
  assert.equal(subprocess.identities.size, 0);
});

test('authentication success and disconnect share one private-key removal operation', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect({ ...profile, identityFile: 'C:\\Users\\tester\\key.pem' });
  const removalEntered = deferred();
  const finishRemoval = deferred();
  const spawn = subprocess.spawn.bind(subprocess);
  let removals = 0;
  subprocess.spawn = spec => {
    const handle = spawn(spec);
    if (spec.argv[6]?.includes('rm -f -- "$1/identity"')) {
      removals++;
      handle.done = finishRemoval.promise.then(() => ({ exitCode: 0 }));
      removalEntered.resolve();
    }
    return handle;
  };
  subprocess.active = true;
  const status = manager.status(profile.id);
  await removalEntered.promise;
  const disconnected = manager.disconnect(profile.id);
  await flushOutput();
  assert.equal(removals, 1);
  finishRemoval.resolve();
  await Promise.all([status, disconnected]);
  assert.equal(removals, 1);
  assert.equal(subprocess.identities.size, 0);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
});

test('late status cleanup failure cannot overwrite an already disconnected state', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect({ ...profile, identityFile: 'C:\\Users\\tester\\key.pem' });
  const removalEntered = deferred();
  let failStatusRemoval;
  const removeIdentity = manager._removeIdentity.bind(manager);
  let first = true;
  manager._removeIdentity = record => {
    if (!first) return removeIdentity(record);
    first = false;
    removalEntered.resolve();
    return new Promise((_resolve, reject) => { failStatusRemoval = reject; });
  };
  subprocess.active = true;
  const pendingStatus = manager.status(profile.id);
  await removalEntered.promise;
  await manager.disconnect(profile.id);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  failStatusRemoval(new Error('late synthetic cleanup failure'));
  await pendingStatus;
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.equal(subprocess.identities.size, 0);
});

test('profile controls establishment timeout and has bounded time fields', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect({ ...profile, connectTimeoutSeconds: 65, connectionDurationMinutes: 30 });
  assert.ok(subprocess.terminals[0].spec.argv.includes('ConnectTimeout=65'));
  for (const extra of [
    { connectTimeoutSeconds: 0 }, { connectTimeoutSeconds: 301 }, { connectTimeoutSeconds: 1.5 },
    { connectionDurationMinutes: -1 }, { connectionDurationMinutes: 10081 },
  ]) await assert.rejects(manager.connect({ ...profile, ...extra }), { code: 'invalid_server' });
});

test('connection lifetime starts after successful authentication and does not extend on reuse or checks', async t => {
  const { manager, subprocess } = fixture(t, { durationMinuteMs: 25 });
  await manager.connect({ ...profile, connectionDurationMinutes: 1 });
  assert.equal(manager.snapshot(profile.id).connectedAt, null);
  assert.equal(manager.snapshot(profile.id).expiresAt, null);
  subprocess.active = true;
  const first = await manager.status(profile.id);
  assert.ok(first.connectedAt);
  assert.equal(Date.parse(first.expiresAt) - Date.parse(first.connectedAt), 25);
  assert.equal((await manager.connect(profile)).expiresAt, first.expiresAt);
  assert.equal((await manager.status(profile.id)).expiresAt, first.expiresAt);
  await delay(60);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.match(manager.snapshot(profile.id).message, /有效时长已到/);
  assert.equal(subprocess.terminals[0].terminated, 1);
  assert.equal(manager.snapshot(profile.id).info, null);
});

test('slow private-key cleanup does not postpone the original connection expiry', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 9, 29) });
  const { manager, subprocess } = fixture(t, { durationMinuteMs: 1000 });
  await manager.connect({ ...profile, identityFile: 'C:\\Users\\tester\\key.pem', connectionDurationMinutes: 1 });
  const cleanupEntered = deferred();
  const finishCleanup = deferred();
  const spawn = subprocess.spawn.bind(subprocess);
  subprocess.spawn = spec => {
    const handle = spawn(spec);
    if (spec.argv[6]?.includes('rm -f -- "$1/identity"')) {
      handle.done = finishCleanup.promise.then(() => ({ exitCode: 0 }));
      cleanupEntered.resolve();
    }
    return handle;
  };
  subprocess.active = true;
  const connected = manager.status(profile.id);
  await cleanupEntered.promise;
  const firstConnectedAt = manager.snapshot(profile.id).connectedAt;
  t.mock.timers.tick(1500);
  finishCleanup.resolve();
  const delayed = await connected;
  assert.equal(delayed.connectedAt, firstConnectedAt);
  assert.equal(Date.parse(delayed.expiresAt) - Date.parse(firstConnectedAt), 1000);
  t.mock.timers.tick(0);
  await flushOutput();
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.match(manager.snapshot(profile.id).message, /有效时长已到/);
});

test('unlimited connection has no expiry and basic info uses only the existing socket', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  await assert.rejects(manager.info(profile.id), { code: 'not_connected' });
  subprocess.active = true;
  await manager.status(profile.id);
  const result = await manager.info(profile.id);
  assert.equal(result.expiresAt, null);
  assert.equal(result.info.hostname, 'compute-one');
  assert.equal(result.info.cpuCount, 16);
  assert.equal(result.info.memoryTotalBytes, 17179869184);
  assert.equal(result.info.uptimeSeconds, 3600.25);
  assert.equal(result.infoError, null);
  assert.ok(result.infoCheckedAt);
  const request = subprocess.spawns.find(spec => spec.argv[6]?.includes('ProxyCommand=false'));
  assert.match(request.argv[6], /\[ -S "\$1" \]/);
  assert.match(request.argv[6], /ControlMaster=no/);
  assert.match(request.argv[6], /BatchMode=yes/);
  assert.ok(request.argv.at(-1).includes('__ZXH_SERVER_INFO_V1_BEGIN__'));
  await manager.disconnect(profile.id);
  assert.equal(manager.snapshot(profile.id).info, null);
  assert.equal(manager.snapshot(profile.id).connectedAt, null);
});

test('info failures leave the authenticated SSH connection active', async t => {
  const { manager, subprocess } = fixture(t);
  subprocess.infoExitCode = 1;
  await manager.connect(profile);
  subprocess.active = true;
  await manager.status(profile.id);
  const failed = await manager.info(profile.id);
  assert.equal(failed.state, 'connected');
  assert.equal(failed.info, null);
  assert.match(failed.infoError, /SSH 连接仍保留/);
  assert.equal(subprocess.terminals[0].terminated, 0);
  subprocess.infoExitCode = 0;
  assert.equal((await manager.info(profile.id)).infoError, null);
});

test('simultaneous info requests coalesce and late info cannot update a disconnected attempt', async t => {
  const { manager, subprocess } = fixture(t);
  const infoStarted = deferred();
  const release = deferred();
  const spawn = subprocess.spawn.bind(subprocess);
  let reads = 0;
  subprocess.spawn = spec => {
    const handle = spawn(spec);
    if (spec.argv[6]?.includes('ProxyCommand=false')) {
      reads++;
      handle.done = release.promise.then(() => ({ exitCode: 0 }));
      infoStarted.resolve();
    }
    return handle;
  };
  await manager.connect(profile);
  subprocess.active = true;
  await manager.status(profile.id);
  await infoStarted.promise;
  const first = manager.info(profile.id);
  const second = manager.info(profile.id);
  await manager.disconnect(profile.id);
  release.resolve();
  await Promise.all([first, second]);
  assert.equal(reads, 1);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.equal(manager.snapshot(profile.id).info, null);
});

test('saved login password is filled once and the following OTP always stays manual', async t => {
  let reads = 0;
  const saved = 'synthetic-saved-password';
  const { manager, subprocess } = fixture(t, { getSavedPassword: async request => { reads++; assert.equal(request.id, profile.id); return saved; } });
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write("researcher@login.example.test's password: ");
  await flushOutput();
  await manager.tryAutoFill(profile.id);
  assert.deepEqual(terminal.writes, [saved + '\r']);
  assert.equal(reads, 1);
  assert.equal(manager.snapshot(profile.id).passwordAutoFillState, 'filled');
  terminal.output.write('synthetic-saved-pass');
  await flushOutput();
  assert.ok(!manager.terminal(profile.id).output.includes('synthetic-saved-pass'));
  terminal.output.write('word\r\nVerification code: ');
  await flushOutput();
  assert.equal(manager.snapshot(profile.id).authPromptKind, 'otp');
  await manager.tryAutoFill(profile.id);
  assert.equal(reads, 1);
  assert.equal(terminal.writes.length, 1);
  await manager.respond(profile.id, '012345', attempt.attemptId);
  assert.deepEqual(terminal.writes, [saved + '\r', '012345\r']);
  assert.ok(!JSON.stringify(manager.snapshot(profile.id)).includes(saved));
  assert.ok(!manager.terminal(profile.id).output.includes(saved));
  subprocess.active = true;
  await manager.status(profile.id);
  assert.equal(manager.records.get(profile.id).authTail, '');
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
});

test('password autofill observes fragmented terminal prompts without needing the UI to poll', async t => {
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => 'fragment-secret' });
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Pass');
  await flushOutput();
  assert.equal(terminal.writes.length, 0);
  terminal.output.write('word: ');
  await delay(90);
  assert.deepEqual(terminal.writes, ['fragment-secret\r']);
});

test('OTP-first authentication can fill only the later password challenge', async t => {
  let reads = 0;
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => { reads++; return 'later-password'; } });
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('One-time password: ');
  await flushOutput();
  assert.equal(manager.snapshot(profile.id).authPromptKind, 'otp');
  await manager.tryAutoFill(profile.id);
  assert.equal(reads, 0);
  await manager.respond(profile.id, '762104', attempt.attemptId);
  terminal.output.write('\r\nPassword: ');
  await flushOutput();
  await manager.tryAutoFill(profile.id);
  assert.deepEqual(terminal.writes, ['762104\r', 'later-password\r']);
});

test('host trust, key passphrases, banners and mixed prompts never receive the saved password', async t => {
  let reads = 0;
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => { reads++; return 'never-send-here'; } });
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  for (const prompt of [
    'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
    'Enter passphrase for key "/home/tester/id_ed25519": ',
    'Example: Password: ', 'Password + OTP: ', 'Password (verification code): ',
    '动态密码：', 'Passcode: ', '口令:', '请输入口令：', 'researcher的口令:',
  ]) {
    terminal.output.write('\r\n' + prompt);
    await flushOutput();
    await manager.tryAutoFill(profile.id);
  }
  assert.equal(reads, 0);
  assert.equal(terminal.writes.length, 0);
  // Also coalesce adjacent chunks that initially resemble an ordinary password.
  terminal.output.write('\r\nPassword:');
  terminal.output.write(' + OTP: ');
  await delay(90);
  assert.equal(reads, 0);
  assert.equal(terminal.writes.length, 0);
});

test('rejected saved password is not retried automatically during the same connection', async t => {
  let reads = 0;
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => { reads++; return 'old-password'; } });
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flushOutput();
  await manager.tryAutoFill(profile.id);
  terminal.output.write('\r\nPermission denied, please try again.\r\nPassword: ');
  await flushOutput();
  await manager.tryAutoFill(profile.id);
  assert.equal(reads, 1);
  assert.deepEqual(terminal.writes, ['old-password\r']);
  assert.equal(manager.snapshot(profile.id).passwordAutoFillState, 'failed');
  await manager.respond(profile.id, 'new-manual-password', attempt.attemptId);
  assert.deepEqual(terminal.writes, ['old-password\r', 'new-manual-password\r']);
});

test('saving a password can retry an unavailable store without retrying a submitted password', async t => {
  let saved = null;
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => saved });
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flushOutput();
  await manager.tryAutoFill(profile.id);
  assert.equal(manager.snapshot(profile.id).passwordAutoFillState, 'unavailable');
  assert.equal(terminal.writes.length, 0);
  saved = 'newly-saved-password';
  await manager.tryAutoFill(profile.id);
  assert.deepEqual(terminal.writes, ['newly-saved-password\r']);
  saved = 'replacement-password';
  await manager.tryAutoFill(profile.id);
  assert.deepEqual(terminal.writes, ['newly-saved-password\r']);
});

test('password-store failures retain a manual prompt and never expose failure details', async t => {
  const secretInError = 'sensitive-provider-detail';
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => { throw new Error(secretInError); } });
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flushOutput();
  await manager.tryAutoFill(profile.id);
  const snapshot = manager.snapshot(profile.id);
  assert.equal(snapshot.state, 'authentication_required');
  assert.equal(snapshot.passwordAutoFillState, 'unavailable');
  assert.ok(!JSON.stringify(snapshot).includes(secretInError));
  await manager.respond(profile.id, 'manual-after-store-failure', attempt.attemptId);
  assert.deepEqual(terminal.writes, ['manual-after-store-failure\r']);
});

test('pending password retrieval cannot submit after cancellation or a challenge changes to OTP', async t => {
  let pending = deferred();
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => pending.promise });
  await manager.connect(profile);
  const first = subprocess.terminals[0];
  first.output.write('Password: ');
  await flushOutput();
  const loading = manager.tryAutoFill(profile.id);
  await manager.cancel(profile.id);
  pending.resolve('cancelled-secret');
  await loading;
  assert.equal(first.writes.length, 0);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');

  pending = deferred();
  await manager.connect(profile);
  const second = subprocess.terminals[1];
  second.output.write('Password: ');
  await flushOutput();
  const changed = manager.tryAutoFill(profile.id);
  second.output.write('\r\nVerification code: ');
  await flushOutput();
  pending.resolve('stale-prompt-secret');
  await changed;
  assert.equal(second.writes.length, 0);
  assert.equal(manager.snapshot(profile.id).authPromptKind, 'otp');
});

test('manual response wins over a delayed saved-password read and duplicate reads coalesce', async t => {
  const waiting = deferred();
  let reads = 0;
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => { reads++; return waiting.promise; } });
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flushOutput();
  const first = manager.tryAutoFill(profile.id);
  const duplicate = manager.tryAutoFill(profile.id);
  await manager.respond(profile.id, 'chosen-manual-password', attempt.attemptId);
  waiting.resolve('stale-saved-password');
  await Promise.all([first, duplicate]);
  assert.equal(reads, 1);
  assert.deepEqual(terminal.writes, ['chosen-manual-password\r']);
});

test('manual response cannot overlap a saved-password write already in progress', async t => {
  const started = deferred();
  const finished = deferred();
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => 'saved-for-race' });
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.write = async input => { terminal.writes.push(input); started.resolve(); await finished.promise; };
  terminal.output.write('Password: ');
  await flushOutput();
  const automatic = manager.tryAutoFill(profile.id);
  await started.promise;
  const manual = manager.respond(profile.id, 'overlap-manual', attempt.attemptId);
  finished.resolve();
  await automatic;
  await assert.rejects(manual, { code: 'stale_authentication' });
  assert.deepEqual(terminal.writes, ['saved-for-race\r']);
});

test('forgetting a saved password invalidates a pending lookup without closing the connection', async t => {
  const waiting = deferred();
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => waiting.promise });
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flushOutput();
  const pending = manager.tryAutoFill(profile.id);
  manager.forgetSavedPassword(profile.id);
  waiting.resolve('forgotten-secret');
  await pending;
  assert.equal(terminal.writes.length, 0);
  assert.equal(terminal.terminated, 0);
  assert.equal(manager.snapshot(profile.id).state, 'authentication_required');
  assert.equal(manager.snapshot(profile.id).passwordAutoFillState, 'unavailable');
});

test('saving a replacement during a stale lookup retries the current password only', async t => {
  const stale = deferred();
  let reads = 0;
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => ++reads === 1 ? stale.promise : 'replacement-secret' });
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flushOutput();
  const previous = manager.tryAutoFill(profile.id);
  manager.forgetSavedPassword(profile.id);
  const replaced = manager.tryAutoFill(profile.id);
  stale.resolve('forgotten-secret');
  await Promise.all([previous, replaced]);
  await flushOutput();
  assert.equal(reads, 2);
  assert.deepEqual(terminal.writes, ['replacement-secret\r']);
});

test('a password attached to the profile is not retained, logged or placed on the ssh command', async t => {
  const { manager, subprocess } = fixture(t);
  const secret = 'synthetic-wsl-password';
  await manager.connect({ ...profile, password: secret, otp: '093127' });
  const blob = JSON.stringify({
    snapshot: manager.snapshot(profile.id),
    argv: subprocess.terminals.map(item => item.spec.argv),
    spawns: subprocess.spawns.map(item => item.argv),
    env: subprocess.terminals.map(item => item.spec.env),
    retained: manager.records.get(profile.id).profile,
  });
  assert.equal(blob.includes(secret), false);
  assert.equal(blob.includes('093127'), false);
  assert.equal(Object.hasOwn(manager.records.get(profile.id).profile, 'password'), false);
});
