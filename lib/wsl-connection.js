import { createHash, randomUUID } from 'node:crypto';
import { normalizeIdentityPath } from './key-path.js';
import { SERVER_INFO_COMMAND, parseServerInfo } from './server-info.js';
import { classifyAuthPrompt } from './auth-prompts.js';
import { terminateProcess, waitForProcessExit } from './process-lifecycle.js';

const MAX_OUTPUT = 64 * 1024;
const AUTO_FILL_DELAY_MS = 60;
const SETUP_SOCKET = `
set -eu
umask 077
dir="$HOME/.cache/zxh-workbench/ssh"
mkdir -p -- "$dir"
chmod 700 -- "$dir"
dir=$(readlink -f -- "$dir")
case "$dir" in /mnt/*) exit 78;; esac
printf '%s/%s' "$dir" "$1"
`;
const CHECK_SOCKET = '[ -S "$1" ] || exit 1; exec ssh -S "$1" -O check -o BatchMode=yes -o ConnectTimeout=5 -o ConnectionAttempts=1 -- "$2"';
const CLOSE_SOCKET = `
if [ -S "$1" ]; then ssh -S "$1" -O exit -o BatchMode=yes -o ConnectTimeout=5 -o ConnectionAttempts=1 -- "$2" >/dev/null 2>&1 || true; fi
rm -f -- "$1"
`;
const PREPARE_IDENTITY = `
set -eu
source=$1
case "$source" in '~/'*) source="$HOME/\${source#??}";; esac
[ -f "$source" ] && [ -r "$source" ] || exit 66
if [ -n "$2" ]; then
  umask 077
  mkdir -m 700 -- "$2"
  install -m 600 -- "$source" "$2/identity" || exit 73
  printf '%s' "$2/identity"
else
  printf '%s' "$source"
fi
`;
const REMOVE_IDENTITY = 'if [ -d "$1" ]; then rm -f -- "$1/identity"; rmdir -- "$1"; fi';
const READ_INFO = '[ -S "$1" ] || exit 1; exec ssh -T -S "$1" -o ControlMaster=no -o ProxyCommand=false -o BatchMode=yes -o ConnectTimeout=5 -o ConnectionAttempts=1 -- "$2" "$3"';

function transportError(code, message) {
  return Object.assign(new Error(message), { code });
}

// Drop unknown fields such as password or otp before the record retains the profile.
function retainedProfile(profile) {
  const kept = {
    id: profile.id, host: profile.host, username: profile.username, port: profile.port,
    wslDistro: profile.wslDistro, connectTimeoutSeconds: profile.connectTimeoutSeconds,
    connectionDurationMinutes: profile.connectionDurationMinutes,
  };
  if (profile.identityFile) kept.identityFile = profile.identityFile;
  if (profile.connectionType) kept.connectionType = profile.connectionType;
  return kept;
}

function validateProfile(profile) {
  if (!profile || typeof profile.id !== 'string' || !profile.id ||
      typeof profile.host !== 'string' || !/^[a-zA-Z0-9_\[\]][a-zA-Z0-9._:\[\]%-]*$/.test(profile.host)) {
    throw transportError('invalid_server', '服务器 ID 或地址无效。');
  }
  for (const value of [profile.username ?? '', profile.wslDistro ?? '', profile.identityFile ?? '']) {
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) {
      throw transportError('invalid_server', '连接参数包含无效字符。');
    }
  }
  if (!Number.isInteger(profile.port) || profile.port < 0 || profile.port > 65535) {
    throw transportError('invalid_server', 'SSH 端口必须为 0 至 65535 的整数。');
  }
  if (profile.identityFile) {
    try { normalizeIdentityPath(profile.identityFile); }
    catch { throw transportError('invalid_server', '密钥路径必须是 Windows 绝对路径或 WSL 的 /、~/ 路径。'); }
  }
  if (!Number.isInteger(profile.connectTimeoutSeconds ?? 15) || (profile.connectTimeoutSeconds ?? 15) < 1 || (profile.connectTimeoutSeconds ?? 15) > 300) {
    throw transportError('invalid_server', '建立连接超时必须为 1 至 300 秒的整数。');
  }
  if (!Number.isInteger(profile.connectionDurationMinutes ?? 0) || (profile.connectionDurationMinutes ?? 0) < 0 || (profile.connectionDurationMinutes ?? 0) > 10080) {
    throw transportError('invalid_server', '连接有效时长必须为 0 至 10080 分钟的整数。');
  }
}

/** Plugin-owned PTYs; no terminal session or credential is exposed to Agent tools. */
export class WslConnectionManager {
  constructor({ subprocess, pollIntervalMs = 1000, authTimeoutMs = 180000, processTimeoutMs = 10000, durationMinuteMs = 60000, getSavedPassword = async () => null }) {
    this.subprocess = subprocess;
    this.pollIntervalMs = pollIntervalMs;
    this.authTimeoutMs = authTimeoutMs;
    this.processTimeoutMs = processTimeoutMs;
    this.durationMinuteMs = durationMinuteMs;
    this.getSavedPassword = getSavedPassword;
    this.records = new Map();
    this.locks = new Map();
    this.cancelVersions = new Map();
    this.disposed = false;
  }

  snapshot(id) {
    const record = this.records.get(id);
    return record ? {
      id: record.id,
      attemptId: record.attemptId,
      state: record.state,
      checkedAt: record.checkedAt,
      message: record.message,
      connectedAt: record.connectedAt,
      expiresAt: record.expiresAt,
      info: record.info ? { ...record.info } : null,
      infoError: record.infoError,
      infoCheckedAt: record.infoCheckedAt,
      authPromptKind: record.authPromptKind,
      passwordAutoFillState: record.passwordAutoFillState,
    } : { id, attemptId: null, state: 'disconnected', checkedAt: null, message: '尚未连接。', connectedAt: null, expiresAt: null, info: null, infoError: null, infoCheckedAt: null, authPromptKind: null, passwordAutoFillState: 'idle' };
  }

  snapshots() {
    return [...this.records.keys()].map(id => this.snapshot(id));
  }

  _serial(id, operation) {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    this.locks.set(id, current);
    current.finally(() => {
      if (this.locks.get(id) === current) this.locks.delete(id);
    }).catch(() => {});
    return current;
  }

  _set(record, state, message) {
    record.state = state;
    record.message = message;
    record.checkedAt = new Date().toISOString();
  }

  _append(record, text) {
    if (!text || record.state === 'connected' || record.closing) return;
    this._trackPrompt(record, text);
    let safe = record.pendingEcho + text;
    record.pendingEcho = '';
    const secrets = [...record.redactions].sort((a, b) => b.length - a.length);
    for (const secret of secrets) safe = safe.split(secret).join('[已隐藏]');
    // Hold only suffixes that could become an echoed secret in the next chunk.
    let held = 0;
    for (const secret of record.redactions) {
      for (let size = Math.min(secret.length - 1, safe.length); size > held; size--) {
        if (safe.endsWith(secret.slice(0, size))) { held = size; break; }
      }
    }
    if (held) {
      record.pendingEcho = safe.slice(-held);
      safe = safe.slice(0, -held);
    }
    record.output += safe;
    record.cursor += safe.length;
    if (record.output.length > MAX_OUTPUT) record.output = record.output.slice(-MAX_OUTPUT);
  }

  _trackPrompt(record, text) {
    record.authTail = (record.authTail + text).slice(-4096);
    for (const secret of record.redactions) record.authTail = record.authTail.split(secret).join('[已隐藏]');
    const kind = classifyAuthPrompt(record.authTail);
    const line = record.authTail.replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split(/[\r\n]/).at(-1).trim();
    const signature = `${kind}:${line}`;
    if (signature === record.promptSignature) return;
    record.promptSignature = signature;
    record.promptRevision++;
    record.authPromptKind = kind;
    clearTimeout(record.autoFillTimer);
    if (kind !== 'password' || !record.autoFillEnabled) return;
    if (record.passwordAutoFillAttempted) {
      record.passwordAutoFillState = 'failed';
      record.message = '已自动填写过保存的密码，请手动输入或更新密码后重新连接。';
      return;
    }
    // Allow adjacent PTY chunks to finish a prompt before reading a secret.
    record.autoFillTimer = setTimeout(() => {
      this._tryAutoFill(record).catch(() => {});
    }, AUTO_FILL_DELAY_MS);
    record.autoFillTimer.unref?.();
  }

  _resetPrompt(record) {
    clearTimeout(record.autoFillTimer);
    record.authTail = '';
    record.promptSignature = '';
    record.authPromptKind = null;
    record.promptRevision++;
  }

  async tryAutoFill(id) {
    const record = this.records.get(id);
    if (record) record.autoFillEnabled = true;
    return record ? this._tryAutoFill(record, true) : this.snapshot(id);
  }

  forgetSavedPassword(id) {
    const record = this.records.get(id);
    if (!record) return;
    record.autoFillEnabled = false;
    record.passwordLookupVersion++;
    record.autoFillRetryRequested = false;
    clearTimeout(record.autoFillTimer);
    if (!record.passwordAutoFillAttempted) {
      record.passwordAutoFillState = 'unavailable';
      if (record.state === 'authentication_required') record.message = '已移除保存的密码，请手动输入密码。';
    }
  }

  async _tryAutoFill(record, force = false) {
    if (!this._isCurrent(record) || record.state !== 'authentication_required' ||
        record.authPromptKind !== 'password' || record.passwordAutoFillAttempted || !record.autoFillEnabled) return this.snapshot(record.id);
    if (record.autoFillTask) {
      if (force) record.autoFillRetryRequested = true;
      return record.autoFillTask;
    }
    const revision = record.promptRevision;
    const passwordVersion = record.passwordLookupVersion;
    if (!force && record.lastAutoFillRevision === revision) return this.snapshot(record.id);
    record.lastAutoFillRevision = revision;
    const task = (async () => {
      let password;
      try {
        password = await this.getSavedPassword({ ...record.profile });
        if (!this._isCurrent(record) || record.state !== 'authentication_required' ||
            record.authPromptKind !== 'password' || record.promptRevision !== revision ||
            !record.autoFillEnabled || record.passwordLookupVersion !== passwordVersion) return this.snapshot(record.id);
        if (password == null) {
          record.passwordAutoFillState = 'unavailable';
          return this.snapshot(record.id);
        }
        if (typeof password !== 'string' || !password || password.length > 4096 || /[\x00-\x1f\x7f]/.test(password)) throw new Error('invalid saved password');
        return await this._serial(record.id, async () => {
          if (!this._isCurrent(record) || record.state !== 'authentication_required' ||
              record.authPromptKind !== 'password' || record.promptRevision !== revision || record.passwordAutoFillAttempted ||
              !record.autoFillEnabled || record.passwordLookupVersion !== passwordVersion) return this.snapshot(record.id);
          record.passwordAutoFillAttempted = true;
          record.autoFillWriting = true;
          record.passwordAutoFillState = 'filled';
          record.message = '已自动填写保存的密码，请根据服务器提示输入动态口令。';
          try { await this._sendResponse(record, password); }
          catch {
            if (this._isCurrent(record) && record.state === 'authentication_required') {
              record.passwordAutoFillState = 'failed';
              record.message = '自动填写未完成，请手动输入或重新连接。';
            }
          } finally { record.autoFillWriting = false; }
          return this.snapshot(record.id);
        });
      } catch {
        if (this._isCurrent(record) && record.state === 'authentication_required' && record.promptRevision === revision &&
            record.autoFillEnabled && record.passwordLookupVersion === passwordVersion) {
          record.passwordAutoFillState = 'unavailable';
          record.message = '保存的密码暂不可用，请重新保存或手动输入。';
        }
        return this.snapshot(record.id);
      } finally { password = null; }
    })();
    record.autoFillTask = task;
    try { return await task; }
    finally {
      if (record.autoFillTask === task) record.autoFillTask = null;
      const retryRequested = record.autoFillRetryRequested;
      record.autoFillRetryRequested = false;
      if (this._isCurrent(record) && record.state === 'authentication_required' &&
          record.authPromptKind === 'password' && !record.passwordAutoFillAttempted && record.autoFillEnabled &&
          (record.promptRevision !== revision || retryRequested)) {
        this._tryAutoFill(record, retryRequested).catch(() => {});
      }
    }
  }

  async _sendResponse(record, input) {
    if (input) {
      record.redactions.add(input);
      record.output = record.output.split(input).join('[已隐藏]');
    }
    this._resetPrompt(record);
    try { await record.handle.write(input + '\r'); }
    catch { throw transportError('authentication_closed', '认证终端已关闭，请重新连接。'); }
  }

  _clearSecrets(record, clearOutput = false) {
    this._resetPrompt(record);
    if (record.pendingEcho) {
      record.output += '[已隐藏]';
      record.cursor += '[已隐藏]'.length;
    }
    record.pendingEcho = '';
    record.redactions.clear();
    if (clearOutput) record.output = '';
    else record.output = record.output.slice(-MAX_OUTPUT);
  }

  terminal(id, cursor = 0) {
    const record = this.records.get(id);
    if (!record) return { ...this.snapshot(id), output: '', cursor: 0, truncated: false };
    const base = record.cursor - record.output.length;
    const requested = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
    return {
      ...this.snapshot(id),
      output: record.output.slice(Math.max(0, Math.min(record.output.length, requested - base))),
      cursor: record.cursor,
      truncated: requested < base,
    };
  }

  async _run(record, command, args, signal = record.controller.signal, timeoutMs = this.processTimeoutMs) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const deadline = setTimeout(abort, timeoutMs);
    deadline.unref?.();
    let handle;
    try {
      handle = this.subprocess.spawn({
        argv: [record.wsl, '-d', record.profile.wslDistro || 'Ubuntu-22.04', '--exec', command, ...args],
        cwd: process.cwd(),
        env: {},
        stdio: { stdin: 'ignore', stdout: { maxBytes: 8192 }, stderr: { maxBytes: 8192 } },
        graceMs: 1000,
        signal: controller.signal,
      });
      const [outcome] = await Promise.all([handle.done, waitForProcessExit(handle, controller.signal)]);
      if (controller.signal.aborted) throw transportError('operation_cancelled', 'WSL 操作已取消或超时。');
      return { exitCode: outcome.exitCode, text: handle.collected.stdout?.readFrom(0).text ?? '' };
    } catch (error) {
      const cancelled = controller.signal.aborted;
      controller.abort();
      if (cancelled) throw transportError('operation_cancelled', 'WSL 操作已取消或超时。');
      throw error;
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort', abort);
      if (controller.signal.aborted && handle) await terminateProcess(handle);
    }
  }

  _isCurrent(record) {
    return this.records.get(record.id) === record && !record.closing;
  }

  async _prepareIdentity(record) {
    if (!record.profile.identityFile) return null;
    const identity = normalizeIdentityPath(record.profile.identityFile);
    if (!identity) return null;
    let source = identity.path;
    if (identity.kind === 'windows') {
      // WSL's Windows argv bridge can consume backslashes. Pass slash form to
      // wslpath, which also respects custom automount roots in the distro.
      const converted = await this._run(record, 'wslpath', ['-u', source.replace(/\\/g, '/')]);
      source = converted.text.trim();
      if (converted.exitCode !== 0 || !source.startsWith('/') || /[\x00-\x1f\x7f]/.test(source)) {
        throw transportError('missing_key_path', '无法转换 Windows 密钥路径，请检查路径与 WSL 驱动器挂载。');
      }
      // DrvFS files can report mode 777 even with a private Windows ACL. Never
      // chmod the user's original key; stage a 0600 copy only for this attempt.
      record.identityDirectory = `${record.socket}.key`;
    }
    const prepared = await this._run(record, 'sh', ['-c', PREPARE_IDENTITY, 'zxh-workbench', source, record.identityDirectory || '']);
    const path = prepared.text.trim();
    if (prepared.exitCode === 66) throw transportError('missing_key_path', '找不到或无法读取密钥文件，请检查 Windows / WSL 路径。');
    if (prepared.exitCode !== 0 || !path.startsWith('/') || /[\x00-\x1f\x7f]/.test(path) ||
        (record.identityDirectory && path !== `${record.identityDirectory}/identity`)) {
      throw transportError('identity_setup_failed', '无法为本次登录准备安全的密钥文件，请检查 WSL 用户目录权限。');
    }
    return path;
  }

  async _removeIdentity(record) {
    if (record.identityRemoval) return record.identityRemoval;
    if (!record.identityDirectory) return;
    const directory = record.identityDirectory;
    const removal = (async () => {
      const result = await this._run(record, 'sh', ['-c', REMOVE_IDENTITY, 'zxh-workbench', directory], null);
      if (result.exitCode !== 0) throw transportError('identity_cleanup_failed', '无法清理本次登录的临时密钥，请断开后重试。');
      if (record.identityDirectory === directory) record.identityDirectory = null;
    })();
    record.identityRemoval = removal;
    try { return await removal; }
    finally { if (record.identityRemoval === removal) record.identityRemoval = null; }
  }

  _scheduleExpiry(record) {
    const minutes = record.profile.connectionDurationMinutes ?? 0;
    if (!minutes) return;
    const duration = minutes * this.durationMinuteMs;
    record.expiresAt = new Date(Date.parse(record.connectedAt) + duration).toISOString();
    record.expiryTimer = setTimeout(() => {
      if (!this._isCurrent(record) || record.state !== 'connected') return;
      this.disconnect(record.id).then(() => {
        if (this.records.get(record.id) === record) this._set(record, 'disconnected', '连接有效时长已到，已自动断开。');
      }).catch(() => {});
    }, Math.max(0, Date.parse(record.expiresAt) - Date.now()));
    record.expiryTimer.unref?.();
  }

  async info(id) {
    const record = this.records.get(id);
    if (!record || !this._isCurrent(record) || record.state !== 'connected') {
      throw transportError('not_connected', '请先建立 SSH 连接，再读取服务器信息。');
    }
    if (record.infoPending) return record.infoPending;
    record.infoPending = (async () => {
      try {
        const result = await this._run(record, 'sh', ['-c', READ_INFO, 'zxh-workbench', record.socket, record.profile.host, SERVER_INFO_COMMAND], record.controller.signal, 20000);
        if (!this._isCurrent(record) || record.state !== 'connected') return this.snapshot(id);
        if (result.exitCode !== 0) throw transportError('info_failed', '服务器基础信息读取失败，请稍后重试。');
        record.info = parseServerInfo(result.text);
        record.infoError = null;
        record.infoCheckedAt = new Date().toISOString();
      } catch {
        if (this._isCurrent(record) && record.state === 'connected') {
          record.infoError = '服务器基础信息读取失败，SSH 连接仍保留，可点击刷新重试。';
          record.infoCheckedAt = new Date().toISOString();
        }
      }
      return this.snapshot(id);
    })();
    try { return await record.infoPending; }
    finally { record.infoPending = null; }
  }

  async connect(profile) {
    validateProfile(profile);
    const cancelVersion = this.cancelVersions.get(profile.id) ?? 0;
    return this._serial(profile.id, async () => {
      if (this.disposed) throw transportError('plugin_disposed', '工作台已停止。');
      if ((this.cancelVersions.get(profile.id) ?? 0) !== cancelVersion) return this.snapshot(profile.id);
      const existing = this.records.get(profile.id);
      if (existing && ['connecting', 'authentication_required', 'connected'].includes(existing.state) && !existing.closing) {
        return this.snapshot(profile.id);
      }
      if (existing) await this._cleanup(existing);
      if ((this.cancelVersions.get(profile.id) ?? 0) !== cancelVersion) return this.snapshot(profile.id);
      const record = {
        id: profile.id, profile: retainedProfile(profile), attemptId: randomUUID(),
        state: 'connecting', message: '正在准备 WSL 连接…', checkedAt: new Date().toISOString(),
        output: '', cursor: 0, pendingEcho: '', redactions: new Set(),
        controller: new AbortController(), handle: null, socket: null, closing: false,
        identityDirectory: null, connectedAt: null, expiresAt: null,
        info: null, infoError: null, infoCheckedAt: null,
        authTail: '', promptSignature: '', promptRevision: 0, authPromptKind: null,
        passwordAutoFillState: 'idle', passwordAutoFillAttempted: false,
        lastAutoFillRevision: -1, autoFillTask: null, autoFillWriting: false,
        passwordLookupVersion: 0, autoFillEnabled: true, autoFillRetryRequested: false,
      };
      this.records.set(record.id, record);
      try {
        record.wsl = await this.subprocess.resolveExecutable('wsl.exe');
        record.controller.signal.throwIfAborted();
        const socketName = createHash('sha256').update(record.id + record.attemptId).digest('hex').slice(0, 24) + '.sock';
        const setup = await this._run(record, 'sh', ['-c', SETUP_SOCKET, 'zxh-workbench', socketName]);
        const socket = setup.text.trim();
        if (setup.exitCode !== 0 || !socket.startsWith('/') || socket.startsWith('/mnt/') ||
            !socket.endsWith('/' + socketName) || /[\x00-\x1f\x7f]/.test(socket) || Buffer.byteLength(socket) > 100) {
          throw transportError('wsl_setup_failed', '无法在 WSL Linux 用户目录创建 SSH socket；请检查发行版与用户目录。');
        }
        record.socket = socket;
        const identityFile = await this._prepareIdentity(record);
        const sshArgs = [
          '-M', '-N', '-S', socket,
          '-o', 'ControlPersist=no', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3',
          '-o', 'StrictHostKeyChecking=ask', '-o', `ConnectTimeout=${profile.connectTimeoutSeconds ?? 15}`, '-o', 'ConnectionAttempts=1',
          '-o', 'BatchMode=no', '-o', 'NumberOfPasswordPrompts=3',
        ];
        if (profile.port) sshArgs.push('-p', String(profile.port));
        if (profile.username) sshArgs.push('-l', profile.username);
        if (identityFile) sshArgs.push('-i', identityFile);
        sshArgs.push('--', profile.host);
        record.handle = await this.subprocess.spawnTerminal({
          argv: [record.wsl, '-d', profile.wslDistro || 'Ubuntu-22.04', '--exec', 'ssh', ...sshArgs],
          cwd: process.cwd(), env: {}, cols: 100, rows: 30,
          terminalType: 'xterm-256color', shellActivity: false, graceMs: 1000,
          signal: record.controller.signal,
        });
        if (record.closing) { await this._cleanup(record); return this.snapshot(record.id); }
        this._set(record, 'authentication_required', '请在侧栏查看认证提示并完成登录。');
        record.outputTask = this._readOutput(record);
        record.handle.done.then(
          outcome => this._onExit(record, outcome),
          () => this._onExit(record, { exitCode: null }),
        ).catch(() => {});
        // SSH enforces network establishment separately. The overall ceiling
        // leaves the existing authentication budget after that allowance.
        const loginTimeoutMs = (profile.connectTimeoutSeconds ?? 15) * 1000 + this.authTimeoutMs;
        record.authDeadline = setTimeout(() => {
          this._serial(record.id, async () => {
            if (!this._isCurrent(record) || record.state === 'connected') return;
            this._set(record, 'error', `登录等待超过 ${Math.ceil(loginTimeoutMs / 1000)} 秒（含建立连接与认证），请重新连接。`);
            await this._cleanup(record);
          }).catch(() => {});
        }, loginTimeoutMs);
        record.authDeadline.unref?.();
        this._scheduleCheck(record, 100);
      } catch (error) {
        if (!record.closing) {
          this._set(record, 'error', ['wsl_setup_failed', 'missing_key_path', 'identity_setup_failed'].includes(error.code) ? error.message : 'WSL SSH 连接启动失败，请检查 WSL 发行版及 SSH 是否可用。');
        }
        await this._cleanup(record);
      }
      return this.snapshot(record.id);
    });
  }

  async _readOutput(record) {
    const decoder = new TextDecoder();
    try {
      for await (const bytes of record.handle.output) {
        this._append(record, typeof bytes === 'string' ? bytes : decoder.decode(bytes, { stream: true }));
      }
      this._append(record, decoder.decode());
    } catch {
      // The process completion path owns the public state and cleanup.
    }
  }

  async _onExit(record, outcome) {
    await record.outputTask;
    if (!this._isCurrent(record)) return;
    if (!['error', 'disconnected'].includes(record.state)) {
      const code = Number.isInteger(outcome.exitCode) ? `（退出码 ${outcome.exitCode}）` : '';
      this._set(record, 'error', `SSH 登录未完成或连接已断开${code}。请查看认证提示后重试。`);
    }
    record.closing = true;
    await this._serial(record.id, () => this._cleanup(record));
  }

  _scheduleCheck(record, delay = this.pollIntervalMs) {
    clearTimeout(record.checkTimer);
    if (!this._isCurrent(record) || !['authentication_required', 'connected'].includes(record.state)) return;
    record.checkTimer = setTimeout(async () => {
      try { await this.status(record.id); } catch { /* A later explicit check may retry. */ }
      this._scheduleCheck(record, record.state === 'connected' ? Math.max(5000, this.pollIntervalMs) : this.pollIntervalMs);
    }, delay);
    record.checkTimer.unref?.();
  }

  async status(id) {
    const record = this.records.get(id);
    if (!record || record.closing || !record.socket || !record.handle || !['connected', 'authentication_required'].includes(record.state)) {
      return this.snapshot(id);
    }
    if (record.checkPending) return record.checkPending;
    record.checkPending = (async () => {
      try {
        const result = await this._run(record, 'sh', ['-c', CHECK_SOCKET, 'zxh-workbench', record.socket, record.profile.host]);
        if (!this._isCurrent(record)) return this.snapshot(id);
        if (result.exitCode === 0) {
          const wasConnected = record.state === 'connected';
          this._set(record, 'connected', 'SSH 连接已建立，ControlMaster 检查通过。');
          clearTimeout(record.authDeadline);
          if (!wasConnected) {
            record.connectedAt = new Date().toISOString();
            this._clearSecrets(record, true);
            try { await this._removeIdentity(record); }
            catch {
              if (!this._isCurrent(record) || record.state !== 'connected') return this.snapshot(id);
              this._set(record, 'error', '临时密钥清理失败，连接正在关闭，请重新连接。');
              await this._serial(id, () => this._cleanup(record));
              return this.snapshot(id);
            }
            if (!this._isCurrent(record)) return this.snapshot(id);
            this._scheduleExpiry(record);
            this.info(id).catch(() => {});
          }
        } else if (record.state === 'connected') {
          this._set(record, 'error', 'SSH 连接已失效，请重新连接。');
          await this._serial(id, () => this._cleanup(record));
        }
      } catch {
        if (this._isCurrent(record) && record.state === 'connected') {
          this._set(record, 'error', '无法检查 WSL SSH 连接，请重新连接。');
          await this._serial(id, () => this._cleanup(record));
        }
      }
      return this.snapshot(id);
    })();
    try { return await record.checkPending; }
    finally { record.checkPending = null; }
  }

  async respond(id, input, attemptId) {
    const atCall = this.records.get(id);
    const promptRevision = atCall?.promptRevision;
    const duringAutoFill = atCall?.autoFillWriting;
    return this._serial(id, async () => {
      const record = this.records.get(id);
      if (!record || record.closing || record.state !== 'authentication_required' || record.attemptId !== attemptId) {
        throw transportError('stale_authentication', '本次认证已结束，请刷新连接状态。');
      }
      if (duringAutoFill || record !== atCall || record.promptRevision !== promptRevision) {
        throw transportError('stale_authentication', '认证提示已更新，请查看最新提示后再输入。');
      }
      if (typeof input !== 'string' || input.length > 4096 || /[\x00\r\n]/.test(input)) {
        throw transportError('invalid_response', '请输入单行认证响应（不超过 4096 个字符）。');
      }
      await this._sendResponse(record, input);
      return this.snapshot(id);
    });
  }

  async _cleanup(record) {
    if (record.cleanup) return record.cleanup;
    const cleanup = (async () => {
      record.closing = true;
      clearTimeout(record.checkTimer);
      clearTimeout(record.authDeadline);
      clearTimeout(record.expiryTimer);
      record.controller.abort();
      let identityCleanupFailed = false;
      try { await this._removeIdentity(record); }
      catch { identityCleanupFailed = true; }
      try {
        if (record.socket && record.wsl) {
          await this._run(record, 'sh', ['-c', CLOSE_SOCKET, 'zxh-workbench', record.socket, record.profile.host], null);
        }
      } catch { /* Terminating the owned foreground PTY remains mandatory. */ }
      try {
        if (record.handle) await record.handle.terminate();
        if (record.outputTask) await record.outputTask;
        if (identityCleanupFailed) throw transportError('identity_cleanup_failed', '临时密钥清理失败。');
      } catch {
        this._set(record, 'error', '未能确认 WSL 连接已清理，请再次断开连接。');
        throw transportError('cleanup_failed', '未能确认 WSL 连接已清理，请再次断开连接。');
      }
      finally {
        this._clearSecrets(record, record.clearOutputOnClose || record.state === 'disconnected');
        record.connectedAt = null;
        record.expiresAt = null;
        record.info = null;
        record.infoError = null;
        record.infoCheckedAt = null;
      }
    })();
    record.cleanup = cleanup;
    try { return await cleanup; }
    catch (error) {
      if (record.cleanup === cleanup) record.cleanup = null;
      throw error;
    }
  }

  disconnect(id) {
    // Cancel even a connect that is queued but has not published its record yet.
    this.cancelVersions.set(id, (this.cancelVersions.get(id) ?? 0) + 1);
    const active = this.records.get(id);
    if (active) { active.closing = true; active.controller.abort(); }
    return this._serial(id, async () => {
      const record = this.records.get(id);
      if (!record) return this.snapshot(id);
      record.clearOutputOnClose = true;
      await this._cleanup(record);
      this._set(record, 'disconnected', '连接已断开。');
      return this.snapshot(id);
    });
  }

  async cancel(id) {
    const result = await this.disconnect(id);
    const record = this.records.get(id);
    if (record) this._set(record, 'disconnected', '认证已取消。');
    return record ? this.snapshot(id) : result;
  }

  async dispose() {
    this.disposed = true;
    const results = await Promise.allSettled([...this.records.keys()].map(id => this.disconnect(id)));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw transportError('cleanup_failed', '部分 WSL 连接未能确认清理完成。');
  }
}
