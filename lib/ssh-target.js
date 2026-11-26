import { discardOutput, terminateProcess, waitForProcessExit } from './process-lifecycle.js';

const unavailable = () => Object.assign(new Error('无法确认登录密码对应的 SSH 目标；跳板或代理认证请手动输入。'), { code: 'password_target_unavailable' });

/** Resolve OpenSSH aliases without opening a network connection or requesting a secret. */
export async function resolvePasswordTarget(subprocess, profile) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  timer.unref?.();
  let handle;
  try {
    const executable = await subprocess.resolveExecutable('wsl.exe');
    const args = ['-d', profile.wslDistro || 'Ubuntu-22.04', '--exec', 'ssh', '-G'];
    if (profile.port) args.push('-p', String(profile.port));
    if (profile.username) args.push('-l', profile.username);
    args.push('--', profile.host);
    handle = subprocess.spawn({
      argv: [executable, ...args], cwd: process.cwd(), env: {},
      stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' }, graceMs: 1000, signal: controller.signal,
    });
    const output = (async () => {
      let text = '';
      for await (const bytes of handle.stdout) {
        text += bytes.toString('utf8');
        if (text.length > 128 * 1024) throw unavailable();
      }
      const fields = new Map();
      for (const line of text.split(/\r?\n/)) {
        const match = /^(hostname|user|port|proxycommand|proxyjump)\s+(.+)$/i.exec(line);
        if (match) fields.set(match[1].toLowerCase(), match[2].trim());
      }
      text = '';
      return fields;
    })();
    output.catch(() => controller.abort());
    const stderr = discardOutput(handle.stderr);
    stderr.catch(() => controller.abort());
    const [outcome, fields] = await Promise.all([handle.done, output, stderr, waitForProcessExit(handle, controller.signal)]);
    const host = fields.get('hostname');
    const username = fields.get('user');
    const port = Number(fields.get('port'));
    if (controller.signal.aborted || outcome.exitCode !== 0 || !host || !username ||
        /[\s\x00-\x1f\x7f]/.test(host + username) || !Number.isInteger(port) || port < 1 || port > 65535 ||
        ['proxycommand', 'proxyjump'].some(key => fields.has(key) && fields.get(key).toLowerCase() !== 'none')) throw unavailable();
    return { ...profile, host, username, port };
  } catch {
    controller.abort();
    throw unavailable();
  } finally {
    clearTimeout(timer);
    if (controller.signal.aborted && handle) await terminateProcess(handle);
  }
}
