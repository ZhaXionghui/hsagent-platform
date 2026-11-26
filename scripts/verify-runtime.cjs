/* Run with the installed Electron executable and ELECTRON_RUN_AS_NODE=1.
 * Isolated runtime smoke: never boots a DSH profile or reads its credentials.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const pluginDir = path.resolve(__dirname, '..');
const installation = process.argv[2] || 'D:\\program\\DeepSeek Harness';
const distro = process.argv[3] || 'Ubuntu-22.04';
const runtimeRoot = path.join(installation, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai');
const reportFile = path.join(pluginDir, '.test-output', 'installed-runtime.json');
const report = { kind: 'installed-runtime-smoke', testedAt: new Date().toISOString(), distro, checks: {} };
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function until(predicate, label, milliseconds = 15000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await pause(50);
  }
  throw new Error(`Timed out: ${label}`);
}

async function main() {
  assert.equal(process.platform, 'win32', 'This smoke targets the installed Windows desktop runtime.');
  assert.ok(process.versions.electron, 'Run using installed Electron with ELECTRON_RUN_AS_NODE=1.');
  report.runtime = { node: process.versions.node, electron: process.versions.electron };
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  const temporary = await fs.mkdtemp(path.join(pluginDir, '.test-output', 'runtime-'));
  // Force the plugin's data path into this disposable workspace directory.
  process.env.DSH_HOME = temporary;
  process.env.DSH_PROFILE_DIR = path.join(temporary, 'profile');
  process.env.DSH_PROFILE = 'runtime-smoke';

  let providerFiber;
  let hostFiber;
  let terminal;
  let manager;
  try {
    const { Context } = await import(pathToFileURL(path.join(runtimeRoot, 'cordis', 'lib', 'index.js')).href);
    const { default: LocalSubprocessRuntime } = await import(pathToFileURL(path.join(runtimeRoot, 'dsh-subprocess-local', 'lib', 'index.js')).href);
    const ctx = new Context();
    providerFiber = ctx.plugin(LocalSubprocessRuntime);
    await providerFiber.await();
    const subprocess = ctx.get('subprocess');
    assert.ok(subprocess);
    report.checks.officialProviderLoaded = true;

    const wsl = await subprocess.resolveExecutable('wsl.exe');
    const run = async argv => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      let handle;
      try {
        handle = subprocess.spawn({
          argv, cwd: pluginDir, env: {}, graceMs: 1000, signal: controller.signal,
          stdio: { stdin: 'ignore', stdout: { maxBytes: 8192 }, stderr: { maxBytes: 8192 } },
        });
        const outcome = await handle.done;
        return {
          ...outcome,
          stdout: handle.collected.stdout?.readFrom(0).text || '',
          stderr: handle.collected.stderr?.readFrom(0).text || '',
        };
      } finally {
        clearTimeout(timeout);
        if (controller.signal.aborted && handle) await handle.terminate();
      }
    };

    const version = await run([wsl, '-d', distro, '--exec', 'ssh', '-V']);
    assert.equal(version.exitCode, 0);
    assert.match(version.stderr + version.stdout, /OpenSSH_/);
    report.checks.realWslOpenSsh = true;
    report.openSsh = (version.stderr + version.stdout).trim().split(/[\r\n]/)[0];

    // Actual ConPTY -> WSL terminal transport with synthetic, non-secret input.
    terminal = await subprocess.spawnTerminal({
      argv: [wsl, '-d', distro, '--exec', 'sh', '-c',
        'stty -echo; printf "ZXH_SMOKE_PROMPT>"; IFS= read -r answer; stty echo; printf "\\nZXH_SMOKE_OK:%s\\n" "$answer"; exec sleep 30'],
      cwd: pluginDir, env: {}, cols: 100, rows: 30,
      terminalType: 'xterm-256color', shellActivity: false, graceMs: 1000,
    });
    let output = '';
    const decoder = new TextDecoder();
    const outputTask = (async () => {
      for await (const chunk of terminal.output) {
        output = (output + decoder.decode(chunk, { stream: true })).slice(-8192);
      }
    })();
    await until(() => output.includes('ZXH_SMOKE_PROMPT>'), 'WSL PTY prompt');
    report.checks.realPtyPrompt = true;
    await terminal.write('zxh-synthetic-response\r');
    await until(() => output.includes('ZXH_SMOKE_OK:zxh-synthetic-response'), 'WSL PTY response');
    report.checks.realPtyInput = true;
    await terminal.resize(80, 24);
    report.checks.realPtyResize = true;
    await terminal.terminate();
    await terminal.done;
    await outputTask;
    terminal = null;
    report.checks.realPtyCleanup = true;

    // Load our Host in the real Cordis runtime, with an isolated route registry
    // and tool registry. No Gateway, browser cookies or production profile load.
    const routes = new Map();
    const tools = new Map();
    ctx.provide('connection', { fetch: { register(route) {
      routes.set(route.path, route);
      return () => routes.delete(route.path);
    } } });
    ctx.provide('tools', { register(tool) {
      tools.set(tool.name, tool);
      return () => tools.delete(tool.name);
    } });
    const host = await import(pathToFileURL(path.join(pluginDir, 'index.js')).href);
    hostFiber = ctx.plugin(host);
    await hostFiber.await();
    const route = routes.get('/api/zxh-workbench/action');
    assert.ok(route);
    assert.equal(tools.size, 2);
    const response = await route.fetch(new Request('http://127.0.0.1/api/zxh-workbench/action', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'list' }),
    }));
    const initial = await response.json();
    assert.equal(initial.ok, true);
    assert.deepEqual(initial.data.servers, []);
    report.checks.realCordisHostActivation = true;
    report.checks.hostRouteAndToolRegistration = true;

    // Optional real manager refusal on local loopback only. Explicitly ignore
    // all user SSH configuration, proxy commands and known-host files.
    const ephemeral = await run([wsl, '-d', distro, '--exec', 'python3', '-c',
      'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()']);
    assert.equal(ephemeral.exitCode, 0);
    const port = Number(ephemeral.stdout.trim());
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const { WslConnectionManager } = await import(pathToFileURL(path.join(pluginDir, 'lib', 'wsl-connection.js')).href);
    const safeSubprocess = {
      resolveExecutable: (...args) => subprocess.resolveExecutable(...args),
      spawn: (...args) => subprocess.spawn(...args),
      spawnTerminal(spec) {
        const at = spec.argv.indexOf('ssh');
        assert.ok(at > 0);
        const argv = [...spec.argv];
        argv.splice(at + 1, 0, '-F', '/dev/null',
          '-o', 'ProxyCommand=none', '-o', 'ProxyJump=none',
          '-o', 'UserKnownHostsFile=/dev/null', '-o', 'GlobalKnownHostsFile=/dev/null');
        return subprocess.spawnTerminal({ ...spec, argv });
      },
    };
    manager = new WslConnectionManager({ subprocess: safeSubprocess, authTimeoutMs: 10000, pollIntervalMs: 100, processTimeoutMs: 10000 });
    const id = 'installed-runtime-smoke';
    await manager.connect({ id, name: 'Synthetic loopback failure', host: '127.0.0.1', username: 'zxh-smoke', port, wslDistro: distro });
    await until(() => manager.snapshot(id).state === 'error', 'loopback SSH refusal', 15000);
    const socket = manager.records.get(id)?.socket;
    assert.ok(socket?.startsWith('/') && !socket.startsWith('/mnt/'));
    await manager.disconnect(id);
    const absent = await run([wsl, '-d', distro, '--exec', 'sh', '-c', '[ ! -S "$1" ]', 'zxh-smoke', socket]);
    assert.equal(absent.exitCode, 0);
    assert.equal(manager.snapshot(id).state, 'disconnected');
    report.checks.realManagerLoopbackFailure = true;
    report.checks.realManagerSocketCleanup = true;
    report.limitations = ['Synthetic terminal transport and loopback refusal only; no successful SSH authentication or production HPC connection.'];
    report.ok = true;
  } finally {
    if (manager) await manager.dispose();
    if (terminal) await terminal.terminate();
    if (hostFiber) await hostFiber.dispose();
    if (providerFiber) await providerFiber.dispose();
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

main().catch(error => {
  report.ok = false;
  report.failure = { name: error.name, message: error.message };
  process.exitCode = 1;
}).finally(async () => {
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  await fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  // This one-shot diagnostic imports desktop native modules. Explicitly end its
  // process only after main() has awaited teardown and the report is on disk;
  // native runtime handles must not leave this helper waiting indefinitely.
  process.exit(process.exitCode || 0);
});
