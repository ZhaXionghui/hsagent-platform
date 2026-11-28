import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { TshConnectionManager } from '../lib/tsh-connection.js';

const profile = { id: 'teleport-one', connectionType: 'tsh', host: 'node.example.test', username: 'researcher' };
const infoText = '__ZXH_SERVER_INFO_V1_BEGIN__\nhostname\tcompute-one\nos\tUbuntu\nkernel\t6.8\narchitecture\tx86_64\nusername\tresearcher\ncpuCount\t16\nmemoryTotalBytes\t17179869184\nuptimeSeconds\t3600.25\n__ZXH_SERVER_INFO_V1_END__\n';
const flush = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  const promise = new Promise(settle => { resolve = settle; });
  return { promise, resolve };
}

async function promptly(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('operation did not settle promptly')), 1000);
    })]);
  } finally { clearTimeout(timer); }
}

class FakeSubprocess {
  constructor() { this.terminals = []; this.autoInfo = true; this.autoPing = true; this.infoText = infoText; }

  async resolveExecutable(name) {
    assert.equal(name, 'tsh.exe');
    if (this.unavailable) throw new Error('not found');
    return 'C:\\Test Teleport\\tsh.exe';
  }

  spawn() { throw new Error('tsh must use only its owned foreground terminal'); }

  async spawnTerminal(spec) {
    let resolveDone;
    const output = new PassThrough();
    const handle = {
      spec, output, writes: [], terminated: 0,
      ready: spec.argv.at(-1).match(/__ZXH_TSH_READY_[a-f0-9]{32}__/)[0],
      done: new Promise(resolve => { resolveDone = resolve; }),
      write: async text => {
        handle.writes.push(text);
        const request = /^(info|ping) ([a-f0-9]{32})\r$/.exec(text);
        if (!request) return;
        const [, command, token] = request;
        if (command === 'info' && this.autoInfo) handle.reply(token, this.infoText);
        if (command === 'ping' && this.autoPing) handle.reply(token, 'pong\n');
      },
      reply: (token, text) => output.write(`__ZXH_TSH_${token}_BEGIN__\r\n${text}\r\n__ZXH_TSH_${token}_END__\r\n`),
      terminate: async () => { handle.terminated++; output.end(); resolveDone({ exitCode: 0 }); },
      exit: code => { output.end(); resolveDone({ exitCode: code }); },
    };
    this.terminals.push(handle);
    return handle;
  }
}

function fixture(t, options = {}) {
  const subprocess = new FakeSubprocess();
  const manager = new TshConnectionManager({ subprocess, pollIntervalMs: 60000, fileExists: () => false, ...options });
  t.after(() => manager.dispose());
  return { manager, subprocess };
}

async function connectReady(manager, subprocess, extra = {}) {
  await manager.connect({ ...profile, ...extra });
  const terminal = subprocess.terminals.at(-1);
  terminal.output.write(terminal.ready + '\r\n');
  await flush();
  return terminal;
}

function tokenFor(write) { return / ([a-f0-9]{32})\r$/.exec(write)[1]; }

test('native tsh starts a single foreground no-relogin session with a fixed remote protocol', async t => {
  let passwordReads = 0;
  const { manager, subprocess } = fixture(t, { getSavedPassword: async () => { passwordReads++; return 'unused'; } });
  const result = await manager.connect({ ...profile, port: 22, wslDistro: 'ignored', identityFile: 'ignored', tshPath: 'untrusted.exe' });
  assert.equal(result.state, 'authentication_required');
  const { argv, signal } = subprocess.terminals[0].spec;
  assert.deepEqual(argv.slice(0, -1), ['C:\\Test Teleport\\tsh.exe', 'ssh', '--no-tty', '--no-relogin', '--request-mode=off', '--', 'researcher@node.example.test']);
  assert.match(argv.at(-1), /^LC_ALL=C sh -c '/);
  assert.match(argv.at(-1), /while IFS= read -r line/);
  assert.match(argv.at(-1), /line=\$\{line%"\$cr"\}/);
  assert.match(argv.at(-1), /__ZXH_SERVER_INFO_V1_BEGIN__/);
  assert.ok(!argv.some(value => /ControlMaster|\.sock|wsl\.exe|untrusted\.exe/.test(value)));
  assert.ok(!argv.includes('login') && !argv.includes('-i') && !argv.includes('-p'));
  assert.equal(signal.aborted, false);
  assert.equal(passwordReads, 0);
  assert.equal(result.passwordAutoFillState, 'unavailable');
  assert.equal((await manager.status(profile.id)).state, 'authentication_required');
  assert.equal(subprocess.terminals[0].writes.length, 0);
});

test('fallback probes only the fixed Program Files executable and missing tsh fails safely', async t => {
  const probes = [];
  const { manager, subprocess } = fixture(t, { fileExists: path => { probes.push(path); return true; } });
  subprocess.unavailable = true;
  await manager.connect(profile);
  assert.equal(probes.length, 1);
  assert.match(probes[0], /\\Teleport Connect\\resources\\bin\\tsh\.exe$/);
  assert.equal(subprocess.terminals[0].spec.argv[0], probes[0]);
  await manager.disconnect(profile.id);
  manager.fileExists = () => false;
  const unavailable = await manager.connect(profile);
  assert.equal(unavailable.state, 'error');
  assert.equal(unavailable.errorCode, 'tsh_unavailable');
  assert.equal(subprocess.terminals.length, 1);
});

test('invalid ssh targets, controls and timeout ranges are rejected before allocation', async t => {
  const { manager, subprocess } = fixture(t);
  for (const extra of [
    { connectionType: 'wsl' }, { host: '-oProxyCommand=bad' }, { host: 'node; touch bad' },
    { username: '' }, { username: 'user@other-host' }, { username: 'user\ncommand' },
    { connectTimeoutSeconds: 0 }, { connectTimeoutSeconds: 301 }, { connectTimeoutSeconds: 1.1 },
    { connectionDurationMinutes: -1 }, { connectionDurationMinutes: 10081 },
  ]) await assert.rejects(manager.connect({ ...profile, ...extra }), { code: 'invalid_server' });
  assert.equal(subprocess.terminals.length, 0);
});

test('concurrent connects reuse the same attempt and never restart authentication', async t => {
  const { manager, subprocess } = fixture(t);
  const [first, second] = await Promise.all([manager.connect(profile), manager.connect(profile)]);
  assert.equal(first.attemptId, second.attemptId);
  assert.equal(subprocess.terminals.length, 1);
  assert.equal(manager.snapshots().length, 1);
});

test('only a complete exact attempt ready line establishes the connection', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('banner ' + terminal.ready + '\n__ZXH_TSH_READY_00000000000000000000000000000000__\n');
  await flush();
  assert.equal((await manager.status(profile.id)).state, 'authentication_required');
  terminal.output.write(terminal.ready.slice(0, 17));
  await flush();
  assert.equal(manager.snapshot(profile.id).state, 'authentication_required');
  terminal.output.write(terminal.ready.slice(17));
  await flush();
  assert.equal(manager.snapshot(profile.id).state, 'authentication_required');
  terminal.output.write('\r\n');
  await flush();
  assert.equal(manager.snapshot(profile.id).state, 'connected');
  assert.ok(manager.snapshot(profile.id).connectedAt);
  assert.equal(manager.terminal(profile.id).output, '');
  await assert.rejects(manager.respond(profile.id, 'uname -a', manager.snapshot(profile.id).attemptId), { code: 'stale_authentication' });
});

test('info and live ping use only framed fixed requests on the authenticated session', async t => {
  const { manager, subprocess } = fixture(t);
  await assert.rejects(manager.info(profile.id), { code: 'not_connected' });
  const terminal = await connectReady(manager, subprocess);
  const result = await manager.info(profile.id);
  assert.equal(result.info.hostname, 'compute-one');
  assert.equal(result.info.cpuCount, 16);
  assert.equal(result.info.uptimeSeconds, 3600.25);
  assert.equal(result.infoError, null);
  assert.equal((await manager.status(profile.id)).state, 'connected');
  assert.equal(subprocess.terminals.length, 1);
  assert.ok(terminal.writes.every(write => /^(?:info|ping) [a-f0-9]{32}\r$/.test(write)));
  assert.ok(terminal.writes.some(write => write.startsWith('ping ')));
  assert.equal(new Set(terminal.writes.map(tokenFor)).size, terminal.writes.length);
  assert.equal(manager.terminal(profile.id).output, '');
});

test('protocol requests serialize, coalesce info and ignore unrelated frame nonces', async t => {
  const { manager, subprocess } = fixture(t);
  subprocess.autoInfo = false;
  subprocess.autoPing = false;
  const terminal = await connectReady(manager, subprocess);
  const first = manager.info(profile.id);
  const duplicate = manager.info(profile.id);
  const status = manager.status(profile.id);
  await flush();
  assert.equal(terminal.writes.length, 1);
  assert.ok(terminal.writes[0].startsWith('info '));
  terminal.reply('00000000000000000000000000000000', 'not a real response');
  await flush();
  assert.equal(terminal.writes.length, 1);
  terminal.reply(tokenFor(terminal.writes[0]), infoText);
  await Promise.all([first, duplicate]);
  await flush();
  assert.equal(terminal.writes.length, 2);
  assert.ok(terminal.writes[1].startsWith('ping '));
  terminal.reply(tokenFor(terminal.writes[1]), 'pong\n');
  assert.equal((await status).state, 'connected');
});

test('malformed and oversized info remain bounded and can be refreshed on the same connection', async t => {
  const { manager, subprocess } = fixture(t);
  subprocess.infoText = 'unrecognized output';
  const terminal = await connectReady(manager, subprocess);
  let failed = await manager.info(profile.id);
  assert.equal(failed.state, 'connected');
  assert.equal(failed.info, null);
  assert.match(failed.infoError, /连接仍保留/);
  subprocess.infoText = ('x'.repeat(1000) + '\n').repeat(100);
  failed = await manager.info(profile.id);
  assert.equal(failed.state, 'connected');
  assert.ok(failed.infoError);
  assert.ok(manager.records.get(profile.id).line.length <= 64 * 1024);
  subprocess.infoText = infoText;
  assert.equal((await manager.info(profile.id)).info.hostname, 'compute-one');
  assert.equal(terminal.terminated, 0);
});

test('a live process without a ping response fails the connection check and is terminated', async t => {
  const { manager, subprocess } = fixture(t, { processTimeoutMs: 20 });
  const terminal = await connectReady(manager, subprocess);
  subprocess.autoPing = false;
  const result = await promptly(manager.status(profile.id));
  assert.equal(result.state, 'error');
  assert.equal(result.errorCode, 'connection_lost');
  assert.equal(terminal.terminated, 1);
  assert.equal(result.info, null);
});

test('info timeout does not accept a late response as a later request', async t => {
  const { manager, subprocess } = fixture(t, { infoTimeoutMs: 20 });
  subprocess.autoInfo = false;
  const terminal = await connectReady(manager, subprocess);
  const firstToken = tokenFor(terminal.writes[0]);
  const timedOut = await promptly(manager.info(profile.id));
  assert.equal(timedOut.state, 'connected');
  assert.ok(timedOut.infoError);
  subprocess.autoInfo = true;
  terminal.reply(firstToken, infoText.replace('compute-one', 'late-host'));
  const result = await manager.info(profile.id);
  assert.equal(result.info.hostname, 'compute-one');
  assert.equal(terminal.terminated, 0);
});

test('MFA remains manual, attempt-bound and secret echo is redacted across chunks', async t => {
  const { manager, subprocess } = fixture(t);
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flush();
  assert.equal(manager.snapshot(profile.id).authPromptKind, 'password');
  await manager.respond(profile.id, 'private-password', attempt.attemptId);
  terminal.output.write('private-pass');
  await flush();
  assert.ok(!manager.terminal(profile.id).output.includes('private-pass'));
  terminal.output.write('word\r\nVerification code: ');
  await flush();
  assert.equal(manager.snapshot(profile.id).authPromptKind, 'otp');
  await manager.respond(profile.id, '093127', attempt.attemptId);
  terminal.output.write('093');
  await flush();
  assert.ok(!manager.terminal(profile.id).output.includes('093'));
  terminal.output.write('127\r\n');
  await flush();
  assert.deepEqual(terminal.writes, ['private-password\r', '093127\r']);
  assert.equal(manager.terminal(profile.id).output, 'Password: [已隐藏]\r\nVerification code: [已隐藏]\r\n');
  assert.ok(!JSON.stringify(manager.snapshot(profile.id)).includes('private-password'));
  await assert.rejects(manager.respond(profile.id, 'invalid\ncommand', attempt.attemptId), { code: 'invalid_response' });
  await assert.rejects(manager.respond(profile.id, '\x1b[A', attempt.attemptId), { code: 'invalid_response' });
  terminal.output.write(terminal.ready + '\n');
  await flush();
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
  assert.equal(manager.terminal(profile.id).output, '');
});

test('authentication output has independent bounded cursors and cannot spoof ready after overflow', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('first\n');
  await flush();
  const first = manager.terminal(profile.id);
  terminal.output.write('second\n');
  await flush();
  assert.equal(manager.terminal(profile.id, first.cursor).output, 'second\n');
  terminal.output.write('x'.repeat(80000) + terminal.ready + '\n');
  await flush();
  const bounded = manager.terminal(profile.id);
  assert.equal(bounded.output.length, 64 * 1024);
  assert.equal(bounded.truncated, true);
  assert.equal(bounded.state, 'authentication_required');
});

test('clear login and expiry errors give a safe local login action without starting a login flow', async t => {
  const { manager, subprocess } = fixture(t);
  for (const message of ['ERROR: Not logged in. Please run tsh login.', 'ERROR: Your certificate has expired.']) {
    await manager.connect(profile);
    const terminal = subprocess.terminals.at(-1);
    terminal.output.write(message + '\r\n');
    terminal.exit(1);
    await flush();
    const result = manager.snapshot(profile.id);
    assert.equal(result.state, 'error');
    assert.equal(result.errorCode, 'tsh_login_required');
    assert.match(result.message, /本机.*tsh login/);
    assert.equal(manager.terminal(profile.id).output, '');
    assert.equal(terminal.terminated, 1);
    assert.equal(terminal.writes.length, 0);
  }
});

test('credential lock and arbitrary CLI errors are never misreported as a missing login', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  terminal.output.write('ERROR: credential lock access denied: sensitive-provider-detail\r\n');
  terminal.exit(1);
  await flush();
  const result = manager.snapshot(profile.id);
  assert.equal(result.state, 'error');
  assert.notEqual(result.errorCode, 'tsh_login_required');
  assert.ok(!JSON.stringify(result).includes('sensitive-provider-detail'));
});

test('cancel clears credentials, terminates once and rejects responses from old attempts', async t => {
  const { manager, subprocess } = fixture(t);
  const first = await manager.connect(profile);
  await manager.respond(profile.id, 'secret-on-cancel', first.attemptId);
  subprocess.terminals[0].output.write('secret-on');
  await flush();
  assert.equal((await manager.cancel(profile.id)).state, 'disconnected');
  assert.equal(subprocess.terminals[0].terminated, 1);
  assert.equal(manager.terminal(profile.id).output, '');
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
  const second = await manager.connect(profile);
  assert.notEqual(first.attemptId, second.attemptId);
  await assert.rejects(manager.respond(profile.id, 'unused', first.attemptId), { code: 'stale_authentication' });
  assert.equal(subprocess.terminals[1].writes.length, 0);
});

test('unexpected process exit hides a pending partial secret and clears session data', async t => {
  const { manager, subprocess } = fixture(t);
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  await manager.respond(profile.id, 'secret-on-exit', attempt.attemptId);
  terminal.output.write('secret-on');
  terminal.exit(255);
  await flush();
  assert.equal(manager.snapshot(profile.id).state, 'error');
  assert.ok(!manager.terminal(profile.id).output.includes('secret-on'));
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
  assert.equal(terminal.terminated, 1);
});

test('same-tick cancellation prevents allocation and a later connect starts fresh', async t => {
  const { manager, subprocess } = fixture(t);
  const [first, cancelled, fresh] = await promptly(Promise.all([
    manager.connect(profile), manager.cancel(profile.id), manager.connect(profile),
  ]));
  assert.equal(first.state, 'disconnected');
  assert.equal(cancelled.state, 'disconnected');
  assert.equal(fresh.state, 'authentication_required');
  assert.equal(subprocess.terminals.length, 1);
  assert.equal(subprocess.terminals[0].spec.signal.aborted, false);
});

test('cancellation settles before an ignored allocation returns and reclaims its late handle', async t => {
  const { manager, subprocess } = fixture(t);
  const allocating = deferred();
  const release = deferred();
  const spawn = subprocess.spawnTerminal.bind(subprocess);
  subprocess.spawnTerminal = async spec => {
    const handle = await spawn(spec);
    allocating.resolve();
    await release.promise;
    return handle;
  };
  const connection = manager.connect(profile);
  await allocating.promise;
  await promptly(Promise.all([connection, manager.cancel(profile.id)]));
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.equal(subprocess.terminals[0].spec.signal.aborted, true);
  assert.equal(subprocess.terminals[0].terminated, 0);
  release.resolve();
  await flush();
  assert.equal(subprocess.terminals[0].terminated, 1);
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
});

test('cancellation interrupts an unresolved executable lookup without allocating a terminal', async t => {
  const { manager, subprocess } = fixture(t);
  const entered = deferred();
  const release = deferred();
  subprocess.resolveExecutable = async () => { entered.resolve(); await release.promise; return 'tsh.exe'; };
  const connecting = manager.connect(profile);
  await entered.promise;
  await promptly(Promise.all([connecting, manager.disconnect(profile.id)]));
  release.resolve();
  await flush();
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.equal(subprocess.terminals.length, 0);
});

test('disconnect aborts info and queued ping immediately instead of waiting on protocol timeouts', async t => {
  const { manager, subprocess } = fixture(t);
  subprocess.autoInfo = false;
  const terminal = await connectReady(manager, subprocess);
  const info = manager.info(profile.id);
  const status = manager.status(profile.id);
  await promptly(Promise.all([info, status, manager.disconnect(profile.id)]));
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.equal(manager.snapshot(profile.id).info, null);
  assert.equal(terminal.terminated, 1);
  assert.equal(terminal.writes.length, 1);
});

test('disconnect interrupts a blocked authentication write', async t => {
  const { manager, subprocess } = fixture(t);
  const attempt = await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  const entered = deferred();
  const release = deferred();
  terminal.write = async () => { entered.resolve(); await release.promise; };
  const response = manager.respond(profile.id, 'synthetic-secret', attempt.attemptId);
  await entered.promise;
  const rejected = assert.rejects(response, { code: 'authentication_closed' });
  await promptly(Promise.all([rejected, manager.disconnect(profile.id)]));
  release.resolve();
  assert.equal(manager.snapshot(profile.id).state, 'disconnected');
  assert.equal(terminal.terminated, 1);
});

test('authentication and initial connection deadlines both close the owned process', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, subprocess } = fixture(t, { authTimeoutMs: 100 });
  await manager.connect({ ...profile, connectTimeoutSeconds: 1 });
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(manager.snapshot(profile.id).errorCode, 'connection_timeout');
  assert.equal(subprocess.terminals[0].terminated, 1);
  await manager.connect({ ...profile, connectTimeoutSeconds: 1 });
  subprocess.terminals[1].output.write('Verification code: ');
  await flush();
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(manager.snapshot(profile.id).state, 'authentication_required');
  t.mock.timers.tick(100);
  await flush();
  assert.equal(manager.snapshot(profile.id).errorCode, 'authentication_timeout');
  assert.equal(subprocess.terminals[1].terminated, 1);
});

test('expiry starts at ready and checks/reuse never extend the original lifetime', async t => {
  const { manager, subprocess } = fixture(t, { durationMinuteMs: 35 });
  await manager.connect({ ...profile, connectionDurationMinutes: 1 });
  assert.equal(manager.snapshot(profile.id).expiresAt, null);
  const terminal = subprocess.terminals[0];
  terminal.output.write(terminal.ready + '\n');
  await flush();
  const first = manager.snapshot(profile.id);
  assert.equal(Date.parse(first.expiresAt) - Date.parse(first.connectedAt), 35);
  assert.equal((await manager.status(profile.id)).expiresAt, first.expiresAt);
  assert.equal((await manager.connect(profile)).expiresAt, first.expiresAt);
  await delay(65);
  const expired = manager.snapshot(profile.id);
  assert.equal(expired.state, 'disconnected');
  assert.match(expired.message, /有效时长已到/);
  assert.equal(expired.info, null);
  assert.equal(terminal.terminated, 1);
});

test('failed cleanup reports a safe error and can be retried', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  const terminal = subprocess.terminals[0];
  const terminate = terminal.terminate;
  let first = true;
  terminal.terminate = async () => { if (first) { first = false; throw new Error('sensitive-provider-detail'); } await terminate(); };
  await assert.rejects(manager.disconnect(profile.id), { code: 'cleanup_failed' });
  assert.equal(manager.snapshot(profile.id).errorCode, 'cleanup_failed');
  assert.ok(!JSON.stringify(manager.snapshot(profile.id)).includes('sensitive-provider-detail'));
  assert.equal((await manager.disconnect(profile.id)).state, 'disconnected');
  assert.equal(terminal.terminated, 1);
});

test('dispose terminates all sessions and rejects new connections', async t => {
  const { manager, subprocess } = fixture(t);
  await manager.connect(profile);
  await manager.connect({ ...profile, id: 'second' });
  await manager.dispose();
  assert.ok(subprocess.terminals.every(terminal => terminal.terminated === 1));
  assert.ok(manager.snapshots().every(snapshot => snapshot.state === 'disconnected'));
  await assert.rejects(manager.connect(profile), { code: 'plugin_disposed' });
});

test('a password attached to the profile is not retained or passed to tsh', async t => {
  const { manager, subprocess } = fixture(t);
  const secret = 'synthetic-tsh-password';
  await manager.connect({ ...profile, password: secret, otp: '093127', tshPath: 'untrusted.exe' });
  const blob = JSON.stringify({
    snapshot: manager.snapshot(profile.id),
    argv: subprocess.terminals.map(item => item.spec.argv),
    env: subprocess.terminals.map(item => item.spec.env),
    retained: manager.records.get(profile.id).profile,
  });
  assert.equal(blob.includes(secret), false);
  assert.equal(blob.includes('093127'), false);
  assert.equal(blob.includes('untrusted.exe'), false);
  assert.equal(Object.hasOwn(manager.records.get(profile.id).profile, 'password'), false);
});
