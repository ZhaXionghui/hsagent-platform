import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { NativeSshConnectionManager } from '../lib/native-ssh-connection.js';
import { SERVER_INFO_COMMAND } from '../lib/server-info.js';
import { WorkbenchService } from '../lib/service.js';
import { toolDefinitions } from '../index.js';

const secret = 'synthetic-native-password';
const otp = '093127';
const profile = {
  id: 'native-one', name: 'Lab', connectionType: 'linux-ssh', host: 'login.example.test',
  username: 'researcher', port: 2200, identityFile: '', connectTimeoutSeconds: 15, connectionDurationMinutes: 0,
};

class FakeSubprocess {
  constructor() {
    this.spawns = [];
    this.terminals = [];
    this.active = false;
    this.infoText = '__ZXH_SERVER_INFO_V1_BEGIN__\nhostname\tcompute-one\nos\tUbuntu 22.04\nkernel\t6.8\narchitecture\tx86_64\nusername\tresearcher\ncpuCount\t16\nmemoryTotalBytes\t17179869184\nmemoryAvailableBytes\t8589934592\ndiskTotalBytes\t1099511627776\ndiskAvailableBytes\t549755813888\nuptimeSeconds\t3600.25\n__ZXH_SERVER_INFO_V1_END__\n';
  }

  spawn(spec) {
    this.spawns.push(spec);
    const argv = spec.argv;
    const operation = argv[argv.indexOf('-O') + 1];
    let text = '';
    let exitCode = 0;
    if (operation === 'check') exitCode = this.active ? 0 : 1;
    else if (operation === 'exit') exitCode = 0;
    else if (argv.includes('-T')) {
      text = this.infoText;
      exitCode = this.infoExitCode ?? 0;
    }
    return {
      done: Promise.resolve({ exitCode }),
      collected: { stdout: { readFrom: () => ({ text }) }, stderr: { readFrom: () => ({ text: secret }) } },
      terminate() {},
      waitForExit: async () => true,
    };
  }

  async spawnTerminal(spec) {
    let resolveDone;
    const output = new PassThrough();
    const handle = {
      spec, output, writes: [], terminated: 0,
      done: new Promise(resolve => { resolveDone = resolve; }),
      write: async text => { handle.writes.push(text); },
      terminate: async () => { handle.terminated++; this.active = false; output.end(); resolveDone({ exitCode: 0 }); },
      exit: code => { output.end(); resolveDone({ exitCode: code }); },
    };
    this.terminals.push(handle);
    return handle;
  }
}

const flush = () => new Promise(resolve => setImmediate(resolve));

// These cases assert POSIX filesystem semantics (mode bits, unix sockets,
// symlinks); Windows cannot honor them, so they run on macOS / Linux only.
const posixOnly = process.platform === 'win32' ? { skip: 'POSIX 专属：依赖文件权限位、Unix socket 与 symlink' } : {};

function spyConsole(t) {
  const lines = [];
  const methods = ['log', 'debug', 'info', 'warn', 'error', 'trace'];
  const original = new Map(methods.map(method => [method, console[method]]));
  for (const method of methods) {
    console[method] = (...args) => {
      lines.push(args.map(item => { try { return typeof item === 'string' ? item : JSON.stringify(item); } catch { return String(item); } }).join(' '));
    };
  }
  t.after(() => { for (const [method, fn] of original) console[method] = fn; });
  return lines;
}

async function fixture(t, options = {}) {
  const home = await mkdtemp(join(tmpdir(), 'zxh-native-ssh-'));
  const subprocess = new FakeSubprocess();
  const logs = spyConsole(t);
  const manager = new NativeSshConnectionManager({
    subprocess, home, user: 'tester', platform: 'linux', xdgRuntimeDir: '',
    pollIntervalMs: 60000, initialCheckDelayMs: 60000,
    fileExists: path => path === '/usr/bin/ssh',
    sourceEnv: {
      SSH_ASKPASS: '/tmp/askpass.sh', SSH_ASKPASS_REQUIRE: 'force', AWS_SECRET_ACCESS_KEY: secret,
      PASSWORD: secret, SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
    },
    ...options,
  });
  t.after(async () => {
    await manager.dispose().catch(() => {});
    await rm(home, { recursive: true, force: true });
  });
  return { home, subprocess, manager, logs };
}

function publicBlob(manager, subprocess) {
  return JSON.stringify({
    snapshot: manager.snapshot(profile.id),
    snapshots: manager.snapshots(),
    terminal: manager.terminal(profile.id),
    profile: manager.records.get(profile.id)?.profile,
    argv: [
      ...subprocess.terminals.map(item => item.spec.argv),
      ...subprocess.spawns.map(item => item.argv),
    ],
    env: [
      ...subprocess.terminals.map(item => item.spec.env),
      ...subprocess.spawns.map(item => item.env),
    ],
  });
}

test('linux master uses system ssh, then check and info reuse that socket with -S', posixOnly, async t => {
  const { manager, subprocess } = await fixture(t);
  const started = await manager.connect({ ...profile, password: secret, otp, command: 'uname' });
  assert.equal(started.state, 'authentication_required');
  const master = subprocess.terminals[0].spec;
  assert.equal(master.argv[0], '/usr/bin/ssh');
  assert.equal(master.argv.includes('-M'), true);
  assert.equal(master.argv.includes('ControlPersist=no'), true);
  const socket = master.argv[master.argv.indexOf('-S') + 1];
  assert.match(socket, /\/\.cache\/zxh-workbench\/ssh\/[a-f0-9]{24}\.sock$/);
  assert.equal(master.argv.includes(`ControlPath=${socket}`), true);
  assert.equal(master.env.SSH_ASKPASS, undefined);
  assert.equal(master.env.SSH_ASKPASS_REQUIRE, 'never');
  assert.equal(master.env.SSH_AUTH_SOCK, '/tmp/ssh-agent.sock');
  assert.equal(master.stdio, undefined);
  const directory = await stat(socket.slice(0, socket.lastIndexOf('/')));
  assert.equal(directory.mode & 0o777, 0o700);

  subprocess.active = true;
  const connected = await manager.status(profile.id);
  assert.equal(connected.state, 'connected');
  assert.match(connected.message, /ControlMaster/);
  await flush();
  const check = subprocess.spawns.find(spec => spec.argv[spec.argv.indexOf('-O') + 1] === 'check');
  const info = subprocess.spawns.find(spec => spec.argv.includes('-T'));
  assert.equal(check.argv.includes('-M'), false);
  assert.equal(check.argv[check.argv.indexOf('-S') + 1], socket);
  assert.equal(check.argv.includes('BatchMode=yes'), true);
  assert.equal(check.stdio.stdin, 'ignore');
  assert.equal(info.argv[info.argv.indexOf('-S') + 1], socket);
  assert.equal(info.argv.includes('ProxyCommand=false'), true);
  assert.equal(info.argv.at(-1), SERVER_INFO_COMMAND);
  assert.equal(info.argv.includes(secret), false);
  assert.equal((await manager.info(profile.id)).info.hostname, 'compute-one');
  assert.equal(publicBlob(manager, subprocess).includes(secret), false);
});

test('macOS falls back to a short ControlPath and refuses the wrong operating system', posixOnly, async t => {
  const longHome = `/Users/${'n'.repeat(90)}`;
  const { manager, subprocess } = await fixture(t, { platform: 'darwin', home: longHome, uid: 501 });
  const started = await manager.connect({ ...profile, connectionType: 'mac-ssh' });
  assert.equal(started.state, 'authentication_required');
  const socket = subprocess.terminals[0].spec.argv[subprocess.terminals[0].spec.argv.indexOf('-S') + 1];
  assert.equal(socket.startsWith('/tmp/zxh-ssh-501/'), true);
  assert.ok(Buffer.byteLength(socket) <= 103);
  const wrong = await manager.connect({ ...profile, id: 'other', connectionType: 'linux-ssh' });
  assert.equal(wrong.state, 'error');
  assert.match(wrong.message, /只能在 Linux/);
  assert.equal(subprocess.terminals.length, 1);
});

test('password and OTP stay on the pty and out of snapshots, argv, env and logs', posixOnly, async t => {
  const { manager, subprocess, logs } = await fixture(t);
  const started = await manager.connect({ ...profile, password: secret, otp });
  const terminal = subprocess.terminals[0];
  terminal.output.write('Password: ');
  await flush();
  await manager.respond(profile.id, secret, started.attemptId);
  terminal.output.write(secret.slice(0, 8));
  await flush();
  assert.equal(manager.terminal(profile.id).output.includes(secret.slice(0, 8)), false);
  terminal.output.write(`${secret.slice(8)}\r\nVerification code: `);
  await flush();
  assert.equal(manager.snapshot(profile.id).authPromptKind, 'otp');
  await manager.respond(profile.id, otp, started.attemptId);
  terminal.output.write(`${otp}\r\n`);
  await flush();
  assert.deepEqual(terminal.writes, [`${secret}\r`, `${otp}\r`]);
  const revealed = publicBlob(manager, subprocess);
  assert.equal(revealed.includes(secret), false);
  assert.equal(revealed.includes(otp), false);
  assert.equal(logs.some(line => line.includes(secret) || line.includes(otp)), false);
  assert.equal(Object.hasOwn(manager.records.get(profile.id).profile, 'password'), false);
  subprocess.active = true;
  await manager.status(profile.id);
  assert.equal(manager.terminal(profile.id).output, '');
  assert.equal(manager.records.get(profile.id).redactions.size, 0);
  assert.equal(publicBlob(manager, subprocess).includes(secret), false);
});

test('tool results and renders cannot carry the login transcript or a saved secret', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zxh-native-tool-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { manager } = await fixture(t);
  const service = new WorkbenchService({
    dataDir: dir,
    connections: { snapshots: () => manager.snapshots(), connect: profile => manager.connect(profile), status: id => manager.status(id), info: id => manager.info(id), disconnect: async id => manager.disconnect(id), cancel: async id => manager.cancel(id), terminal: () => { throw new Error(secret); }, respond: () => { throw new Error(secret); }, dispose: async () => {} },
  });
  const tools = toolDefinitions(service);
  assert.deepEqual(tools[0].parameters.properties.server.properties.connectionType.enum, ['ssh', 'tsh', 'mac-ssh', 'linux-ssh']);
  const saved = await tools[0].execute({ action: 'save', server: { ...profile, password: secret, otp } });
  assert.equal(saved.ok, false);
  assert.equal(JSON.stringify(saved).includes(secret), false);
  const server = await service.run({ action: 'save', server: profile });
  await manager.connect(server);
  manager.records.get(server.id).output = secret;
  const status = await tools[1].execute({ action: 'status', id: server.id });
  assert.equal(status.ok, true);
  assert.equal(Object.hasOwn(status.data, 'output'), false);
  assert.equal(JSON.stringify(status).includes(secret), false);
  const rendered = tools[1].output.render({ action: 'status', password: secret }, { ok: true, data: { output: secret, password: secret, state: 'authentication_required' } });
  assert.equal(rendered[0].text.includes(secret), false);
  const refused = await tools[1].execute({ action: 'respond', id: server.id, input: secret });
  assert.equal(refused.ok, false);
  assert.equal(JSON.stringify(refused).includes(secret), false);
});

test('missing ssh, loose keys and unsafe socket replacements do not expose or delete user files', posixOnly, async t => {
  const unavailable = await fixture(t, { fileExists: () => false });
  const missing = await unavailable.manager.connect(profile);
  assert.equal(missing.state, 'error');
  assert.match(missing.message, /\/usr\/bin\/ssh/);
  assert.equal(unavailable.subprocess.terminals.length, 0);

  const { home, manager, subprocess } = await fixture(t);
  const loose = join(home, 'loose-key');
  await writeFile(loose, 'not-a-key-body', { mode: 0o644 });
  const looseResult = await manager.connect({ ...profile, identityFile: loose });
  assert.equal(looseResult.state, 'error');
  assert.match(looseResult.message, /权限/);
  assert.equal((await stat(loose)).mode & 0o777, 0o644);
  assert.equal(subprocess.terminals.length, 0);

  const key = join(home, 'id_ed25519');
  await writeFile(key, 'private-key-fixture', { mode: 0o600 });
  const started = await manager.connect({ ...profile, id: 'with-key', identityFile: key });
  assert.equal(started.state, 'authentication_required');
  const argv = subprocess.terminals[0].spec.argv;
  assert.equal(argv[argv.indexOf('-i') + 1], key);
  assert.equal(argv.includes('private-key-fixture'), false);
  const socket = argv[argv.indexOf('-S') + 1];
  const precious = join(home, 'precious.txt');
  await writeFile(precious, 'keep');
  await symlink(precious, socket);
  assert.equal((await manager.disconnect('with-key')).state, 'disconnected');
  assert.equal(await readFile(precious, 'utf8'), 'keep');
  await assert.rejects(stat(socket), { code: 'ENOENT' });

  await manager.connect({ ...profile, id: 'with-key', identityFile: key });
  const replaced = subprocess.terminals.at(-1).spec.argv[subprocess.terminals.at(-1).spec.argv.indexOf('-S') + 1];
  await writeFile(replaced, 'not-a-socket');
  await assert.rejects(manager.disconnect('with-key'), { code: 'socket_cleanup_failed' });
  assert.equal(await readFile(replaced, 'utf8'), 'not-a-socket');
  assert.equal(manager.snapshot('with-key').state, 'error');
  const retried = await manager.connect({ ...profile, id: 'with-key', identityFile: key });
  assert.equal(retried.state, 'authentication_required');
  assert.equal(await readFile(replaced, 'utf8'), 'not-a-socket');
  assert.equal(subprocess.terminals.at(-1).spec.argv.includes(replaced), false);
});

test('a real control socket is removed on disconnect', posixOnly, async t => {
  const { manager, subprocess } = await fixture(t);
  await manager.connect(profile);
  const socket = subprocess.terminals[0].spec.argv[subprocess.terminals[0].spec.argv.indexOf('-S') + 1];
  const server = net.createServer();
  await new Promise(resolve => server.listen(socket, resolve));
  assert.equal((await stat(socket)).isSocket(), true);
  assert.equal((await manager.disconnect(profile.id)).state, 'disconnected');
  await assert.rejects(stat(socket), { code: 'ENOENT' });
  server.close();
});

test('~/ keys expand inside the managed home and Windows paths never start ssh', posixOnly, async t => {
  const { home, manager, subprocess } = await fixture(t);
  await mkdir(join(home, '.ssh'));
  const key = join(home, '.ssh', 'id_ed25519');
  await writeFile(key, 'fixture', { mode: 0o600 });
  const started = await manager.connect({ ...profile, identityFile: '~/.ssh/id_ed25519' });
  assert.equal(started.state, 'authentication_required');
  const argv = subprocess.terminals[0].spec.argv;
  assert.equal(argv[argv.indexOf('-i') + 1], key);
  await assert.rejects(manager.connect({ ...profile, id: 'win', identityFile: 'C:\\Users\\alice\\.ssh\\id' }), { code: 'invalid_server' });
  assert.equal(subprocess.terminals.length, 1);
});
