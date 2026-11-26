/* Explicit, read-only Aliyun v0.2 verification. Run only with the installed
 * Electron executable and ELECTRON_RUN_AS_NODE=1. Never loads a DSH profile or
 * reads private-key contents into JavaScript. Existing Windows host trust is
 * required; this diagnostic cannot approve a host or submit authentication.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const pluginDir = path.resolve(__dirname, '..');
const installation = process.argv[2] || 'D:\\program\\DeepSeek Harness';
const runtimeRoot = path.join(installation, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai');
// Target host is never committed: pass your own already-configured server as
// argv[3] or ZXH_VERIFY_TARGET, and its workbench server id as
// ZXH_VERIFY_SERVER_ID.
const target = process.argv[3] || process.env.ZXH_VERIFY_TARGET;
const expectedServerId = process.env.ZXH_VERIFY_SERVER_ID;
if (!target || !expectedServerId) {
  throw new Error('Usage: ZXH_VERIFY_SERVER_ID=<server-id> node verify-v02-live.cjs [installation-dir] <target-host>');
}
const windowsHome = process.env.USERPROFILE;
const reportFile = path.join(pluginDir, '.test-output', 'v02-live.json');
const report = {
  kind: 'v02-explicit-aliyun-readonly', testedAt: new Date().toISOString(),
  target: { host: target, port: 22 }, checks: {},
  limitations: ['Uses existing Windows known_hosts trust in the diagnostic only; the normal workbench retains its own WSL host-trust workflow.'],
};
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function checkpoint() {
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  await fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
}

async function until(predicate, label, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await pause(200);
  }
  throw new Error(`Timed out: ${label}`);
}

async function main() {
  assert.equal(process.platform, 'win32');
  assert.ok(process.versions.electron, 'Use installed Electron with ELECTRON_RUN_AS_NODE=1.');
  assert.ok(windowsHome && path.isAbsolute(windowsHome), 'Windows home must be explicit.');
  const profileFile = path.join(windowsHome, '.dsh', 'profiles', 'desktop', 'data', 'zxh-workbench', 'servers.json');
  const saved = JSON.parse(await fs.readFile(profileFile, 'utf8'));
  const original = saved.servers.find(server => server.id === expectedServerId);
  assert.equal(original?.host, target, 'Only the already configured Aliyun target may be verified.');
  assert.equal(original?.username, 'root', 'Do not change the intended remote account.');
  const identityFile = path.join(windowsHome, '.ssh', 'aliyun-new.pem');
  const knownHostsFile = path.join(windowsHome, '.ssh', 'known_hosts');
  const identityBefore = await fs.stat(identityFile);
  assert.ok(identityBefore.isFile() && identityBefore.size > 0);
  assert.ok((await fs.stat(knownHostsFile)).isFile());
  report.checks.windowsSourceExists = true;

  let providerFiber;
  let manager;
  let run;
  let wsl;
  let socket;
  let stagedIdentityDirectory;
  let liveId;
  try {
    const { Context } = await import(pathToFileURL(path.join(runtimeRoot, 'cordis', 'lib', 'index.js')).href);
    const { default: LocalSubprocessRuntime } = await import(pathToFileURL(path.join(runtimeRoot, 'dsh-subprocess-local', 'lib', 'index.js')).href);
    const ctx = new Context();
    providerFiber = ctx.plugin(LocalSubprocessRuntime);
    await providerFiber.await();
    const subprocess = ctx.get('subprocess');
    report.checks.officialProviderLoaded = true;
    wsl = await subprocess.resolveExecutable('wsl.exe');
    const distro = original.wslDistro || 'Ubuntu-22.04';
    run = async (command, args, { collect = true } = {}) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      let handle;
      try {
        handle = subprocess.spawn({
          argv: [wsl, '-d', distro, '--exec', command, ...args],
          cwd: pluginDir, env: {}, graceMs: 1000, signal: controller.signal,
          stdio: { stdin: 'ignore', stdout: collect ? { maxBytes: 4096 } : 'ignore', stderr: 'ignore' },
        });
        const result = await handle.done;
        assert.ok(!controller.signal.aborted, 'Diagnostic WSL operation timed out.');
        return { ...result, text: collect ? handle.collected.stdout?.readFrom(0).text || '' : '' };
      } finally {
        clearTimeout(timer);
        if (controller.signal.aborted && handle) await handle.terminate();
      }
    };
    const converted = await run('wslpath', ['-u', knownHostsFile.replace(/\\/g, '/')]);
    assert.equal(converted.exitCode, 0);
    const knownHosts = converted.text.trim();
    assert.ok(knownHosts.startsWith('/') && !/[\r\n\x00]/.test(knownHosts));
    const trust = await run('ssh-keygen', ['-F', target, '-f', knownHosts], { collect: false });
    assert.equal(trust.exitCode, 0, 'An existing Windows host-trust entry is required.');
    report.checks.preexistingWindowsTrustConfirmed = true;

    const guardedSubprocess = {
      resolveExecutable: (...args) => subprocess.resolveExecutable(...args),
      spawn: (...args) => subprocess.spawn(...args),
      spawnTerminal(spec) {
        const at = spec.argv.indexOf('ssh');
        assert.ok(at > 0);
        assert.equal(spec.argv.at(-1), target);
        const portAt = spec.argv.indexOf('-p');
        assert.equal(spec.argv[portAt + 1], '22');
        assert.ok(spec.argv.includes('ConnectTimeout=20'));
        const identityAt = spec.argv.indexOf('-i');
        assert.ok(identityAt > 0 && spec.argv[identityAt + 1].startsWith('/'));
        stagedIdentityDirectory = path.posix.dirname(spec.argv[identityAt + 1]);
        const argv = [...spec.argv];
        // First OpenSSH option wins. Require the user's already saved Windows
        // host key, disable all interactive authentication and configuration.
        argv.splice(at + 1, 0, '-F', '/dev/null',
          '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHosts}`,
          '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'BatchMode=yes',
          '-o', 'ProxyCommand=none', '-o', 'ProxyJump=none', '-o', 'IdentitiesOnly=yes');
        report.checks.windowsIdentityPreparedForWsl = true;
        report.checks.requestedConnectTimeoutApplied = true;
        return subprocess.spawnTerminal({ ...spec, argv });
      },
    };
    const { WslConnectionManager } = await import(pathToFileURL(path.join(pluginDir, 'lib', 'wsl-connection.js')).href);
    manager = new WslConnectionManager({ subprocess: guardedSubprocess, authTimeoutMs: 35000, pollIntervalMs: 300 });
    liveId = `v02-live-${randomUUID()}`;
    await manager.connect({
      ...original, id: liveId, name: 'Explicit read-only v0.2 verification',
      port: 22, identityFile, connectTimeoutSeconds: 20, connectionDurationMinutes: 1,
    });
    await until(() => {
      const current = manager.snapshot(liveId);
      if (current.state === 'error' || current.state === 'disconnected') {
        // Never include terminal output, key paths or challenge responses in
        // failure reports. The workbench owns any interactive troubleshooting.
        throw new Error('The trusted noninteractive Aliyun SSH attempt did not authenticate.');
      }
      return current.state === 'connected' && !!current.expiresAt;
    }, 'trusted noninteractive SSH authentication', 40000);
    report.checks.realAliyunAuthentication = true;
    const connected = manager.snapshot(liveId);
    socket = manager.records.get(liveId)?.socket;
    assert.ok(socket && socket.startsWith('/') && !socket.startsWith('/mnt/'));
    assert.equal(Date.parse(connected.expiresAt) - Date.parse(connected.connectedAt), 60000);
    report.connection = { connectedAt: connected.connectedAt, expiresAt: connected.expiresAt, durationMilliseconds: 60000 };
    report.checks.oneMinuteRealDurationScheduled = true;
    assert.equal(manager.records.get(liveId)?.identityDirectory, null);
    assert.ok(stagedIdentityDirectory?.startsWith('/'));
    const keyAbsent = await run('sh', ['-c', '[ ! -e "$1" ]', 'zxh-v02-check', stagedIdentityDirectory]);
    assert.equal(keyAbsent.exitCode, 0);
    report.checks.stagedPrivateKeyDeletedAfterAuthentication = true;
    const info = await manager.info(liveId);
    assert.equal(info.state, 'connected');
    assert.equal(info.infoError, null);
    assert.ok(info.info?.hostname && info.info.os && info.info.kernel && info.info.architecture && info.info.username);
    assert.ok(info.info.cpuCount > 0 && info.info.memoryTotalBytes > 0 && info.info.diskTotalBytes > 0);
    report.info = info.info;
    report.checks.realRemoteBasicInformation = true;
    const refreshed = await manager.status(liveId);
    assert.equal(refreshed.expiresAt, connected.expiresAt, 'A check must not extend lifetime.');
    report.checks.statusDoesNotExtendLifetime = true;
    report.phase = 'waiting-for-real-one-minute-expiry';
    await checkpoint();
    await until(() => manager.snapshot(liveId).state === 'disconnected', 'real connection expiry', 90000);
    const expired = manager.snapshot(liveId);
    assert.match(expired.message, /有效时长已到/);
    report.checks.realOneMinuteExpiryDisconnected = true;
    report.connection.disconnectedAt = new Date().toISOString();
    const socketAbsent = await run('sh', ['-c', '[ ! -S "$1" ] && [ ! -e "$2" ]', 'zxh-v02-check', socket, stagedIdentityDirectory]);
    assert.equal(socketAbsent.exitCode, 0);
    report.checks.expiredSocketAndPrivateKeyRemoved = true;
    const identityAfter = await fs.stat(identityFile);
    assert.equal(identityAfter.size, identityBefore.size);
    assert.equal(identityAfter.mtimeMs, identityBefore.mtimeMs);
    report.checks.originalWindowsKeyMetadataUnchanged = true;
    report.phase = 'complete';
    report.ok = true;
  } finally {
    if (manager) await manager.dispose();
    if (run && (socket || stagedIdentityDirectory)) {
      const result = await run('sh', ['-c', '[ ! -S "$1" ] && [ ! -e "$2" ]', 'zxh-v02-cleanup', socket || '/nonexistent-zxh-socket', stagedIdentityDirectory || '/nonexistent-zxh-key']);
      report.checks.finalExactResourceCleanup = result.exitCode === 0;
    }
    if (providerFiber) await providerFiber.dispose();
  }
}

main().catch(error => {
  report.ok = false;
  report.phase = 'failed';
  report.failure = { name: error.name, message: error.message };
  process.exitCode = 1;
}).finally(async () => {
  await checkpoint();
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(process.exitCode || 0);
});
