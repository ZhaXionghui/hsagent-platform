import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { SERVER_INFO_COMMAND, parseServerInfo } from './server-info.js';
import { classifyAuthPrompt } from './auth-prompts.js';
import { terminateProcess, waitForProcessExit } from './process-lifecycle.js';
import {
  SYSTEM_SSH, assertPrivateKey, buildMasterArgv, buildReuseArgv, buildSshEnv, chooseControlSocket,
  controlSocketName, currentOsUser, expectedPlatform, isManagedSocket, maxControlPathBytes,
  normalizeNativeIdentityPath, prepareSocketDirectory, socketDirectoryCandidates, transportError,
  validateNativeProfile,
} from './native-ssh.js';

const MAX_OUTPUT = 64 * 1024;

function signatureOf(profile) {
  return JSON.stringify([
    profile.connectionType, profile.host, profile.username, profile.port, profile.identityFile,
    profile.connectTimeoutSeconds, profile.connectionDurationMinutes,
  ]);
}

/** Foreground OpenSSH ControlMaster on macOS or Linux. Slaves reuse it with ssh -S. */
export class NativeSshConnectionManager {
  constructor({
    subprocess, platform = process.platform, home = homedir(), user = '', uid = process.getuid?.() ?? 0,
    xdgRuntimeDir = process.env.XDG_RUNTIME_DIR, sourceEnv = process.env, fileExists = existsSync,
    pollIntervalMs = 1000, initialCheckDelayMs = 100, authTimeoutMs = 180000, processTimeoutMs = 10000,
    durationMinuteMs = 60000,
  } = {}) {
    this.subprocess = subprocess;
    this.platform = platform;
    this.home = home;
    this.user = user;
    this.uid = uid;
    this.xdgRuntimeDir = xdgRuntimeDir;
    this.sourceEnv = sourceEnv;
    this.fileExists = fileExists;
    this.pollIntervalMs = pollIntervalMs;
    this.initialCheckDelayMs = initialCheckDelayMs;
    this.authTimeoutMs = authTimeoutMs;
    this.processTimeoutMs = processTimeoutMs;
    this.durationMinuteMs = durationMinuteMs;
    this.records = new Map();
    this.locks = new Map();
    this.cancelVersions = new Map();
    this.disposed = false;
  }

  snapshot(id) {
    const record = this.records.get(id);
    return record ? {
      id: record.id, attemptId: record.attemptId, state: record.state, checkedAt: record.checkedAt,
      message: record.message, connectedAt: record.connectedAt, expiresAt: record.expiresAt,
      info: record.info ? { ...record.info } : null, infoError: record.infoError, infoCheckedAt: record.infoCheckedAt,
      authPromptKind: record.authPromptKind, passwordAutoFillState: 'idle',
    } : {
      id, attemptId: null, state: 'disconnected', checkedAt: null, message: '尚未连接。',
      connectedAt: null, expiresAt: null, info: null, infoError: null, infoCheckedAt: null,
      authPromptKind: null, passwordAutoFillState: 'idle',
    };
  }

  snapshots() { return [...this.records.keys()].map(id => this.snapshot(id)); }

  _serial(id, operation) {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    this.locks.set(id, current);
    current.finally(() => { if (this.locks.get(id) === current) this.locks.delete(id); }).catch(() => {});
    return current;
  }

  _isCurrent(record) { return this.records.get(record.id) === record && !record.closing; }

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
    let held = 0;
    for (const secret of record.redactions) {
      for (let size = Math.min(secret.length - 1, safe.length); size > held; size--) {
        if (safe.endsWith(secret.slice(0, size))) { held = size; break; }
      }
    }
    if (held) { record.pendingEcho = safe.slice(-held); safe = safe.slice(0, -held); }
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
  }

  _resetPrompt(record) {
    record.authTail = '';
    record.promptSignature = '';
    record.authPromptKind = null;
    record.promptRevision++;
  }

  async _sendResponse(record, input) {
    if (input) {
      record.redactions.add(input);
      record.output = record.output.split(input).join('[已隐藏]');
      record.authTail = record.authTail.split(input).join('[已隐藏]');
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
    record.output = clearOutput ? '' : record.output.slice(-MAX_OUTPUT);
  }

  terminal(id, cursor = 0) {
    const record = this.records.get(id);
    if (!record) return { ...this.snapshot(id), output: '', cursor: 0, truncated: false };
    const base = record.cursor - record.output.length;
    const requested = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
    return {
      ...this.snapshot(id),
      output: record.output.slice(Math.max(0, Math.min(record.output.length, requested - base))),
      cursor: record.cursor, truncated: requested < base,
    };
  }

  _env(home) {
    const user = this.user || currentOsUser();
    return buildSshEnv({ home, user, sourceEnv: this.sourceEnv });
  }

  async _run(record, argv, signal = record.controller.signal, timeoutMs = this.processTimeoutMs) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const deadline = setTimeout(abort, timeoutMs);
    deadline.unref?.();
    let handle;
    try {
      handle = this.subprocess.spawn({
        argv, cwd: record.home, env: record.env,
        stdio: { stdin: 'ignore', stdout: { maxBytes: 8192 }, stderr: { maxBytes: 8192 } },
        graceMs: 1000, signal: controller.signal,
      });
      const [outcome] = await Promise.all([handle.done, waitForProcessExit(handle, controller.signal)]);
      if (controller.signal.aborted) throw transportError('operation_cancelled', 'SSH 操作已取消或超时。');
      return { exitCode: outcome.exitCode, text: handle.collected?.stdout?.readFrom(0).text ?? '' };
    } catch (error) {
      const cancelled = controller.signal.aborted;
      controller.abort();
      if (cancelled) throw transportError('operation_cancelled', 'SSH 操作已取消或超时。');
      throw error;
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener('abort', abort);
      if (controller.signal.aborted && handle) await terminateProcess(handle);
    }
  }

  _scheduleExpiry(record) {
    const minutes = record.profile.connectionDurationMinutes ?? 0;
    if (!minutes) return;
    record.expiresAt = new Date(Date.parse(record.connectedAt) + minutes * this.durationMinuteMs).toISOString();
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
        const argv = buildReuseArgv({ executable: record.executable, socket: record.socket, host: record.profile.host, action: 'exec', remoteCommand: SERVER_INFO_COMMAND });
        const result = await this._run(record, argv, record.controller.signal, 20000);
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
    const clean = validateNativeProfile(profile);
    const version = this.cancelVersions.get(clean.id) ?? 0;
    return this._serial(clean.id, async () => {
      if (this.disposed) throw transportError('plugin_disposed', '工作台已停止。');
      if ((this.cancelVersions.get(clean.id) ?? 0) !== version) return this.snapshot(clean.id);
      const signature = signatureOf(clean);
      const existing = this.records.get(clean.id);
      if (existing && existing.signature === signature && !existing.closing && ['connecting', 'authentication_required', 'connected'].includes(existing.state)) {
        return this.snapshot(clean.id);
      }
      if (existing) {
        try { await this._cleanup(existing); }
        catch (error) {
          // A replaced non-socket must not be deleted, but it also must not
          // wedge the next attempt. A failed process terminate still surfaces.
          if (error?.code !== 'socket_cleanup_failed') throw error;
        }
      }
      if ((this.cancelVersions.get(clean.id) ?? 0) !== version) return this.snapshot(clean.id);
      const record = {
        id: clean.id, profile: clean, signature, attemptId: randomUUID(),
        state: 'connecting', message: '正在准备系统 OpenSSH 连接…', checkedAt: new Date().toISOString(),
        output: '', cursor: 0, pendingEcho: '', redactions: new Set(),
        controller: new AbortController(), handle: null, socket: null, directory: null, closing: false,
        connectedAt: null, expiresAt: null, info: null, infoError: null, infoCheckedAt: null,
        authTail: '', promptSignature: '', promptRevision: 0, authPromptKind: null,
        executable: SYSTEM_SSH, env: null, home: null,
      };
      this.records.set(record.id, record);
      const platform = expectedPlatform(clean.connectionType);
      if (platform !== this.platform) {
        this._set(record, 'error', clean.connectionType === 'mac-ssh'
          ? 'mac-ssh 只能在 macOS 上使用系统自带的 OpenSSH。'
          : 'linux-ssh 只能在 Linux 上使用系统自带的 OpenSSH。');
        return this.snapshot(record.id);
      }
      try {
        const home = this.home;
        record.home = home;
        record.env = this._env(home);
        const exists = this.fileExists(SYSTEM_SSH);
        if (!exists) throw transportError('ssh_unavailable', '找不到系统自带的 OpenSSH（/usr/bin/ssh）。');
        record.controller.signal.throwIfAborted();
        const socketName = controlSocketName(record.id, record.attemptId);
        const chosen = chooseControlSocket(
          socketDirectoryCandidates({ platform: this.platform, uid: this.uid, home, xdgRuntimeDir: this.xdgRuntimeDir }),
          socketName, maxControlPathBytes(this.platform),
        );
        if (!chosen) throw transportError('socket_setup_failed', 'SSH ControlPath 过长，无法建立可复用连接。');
        await prepareSocketDirectory(chosen.directory);
        record.directory = chosen.directory;
        record.socket = chosen.socket;
        let identityFile = '';
        if (clean.identityFile) {
          identityFile = normalizeNativeIdentityPath(clean.identityFile, home).path;
          await assertPrivateKey(identityFile);
        }
        const argv = buildMasterArgv({ executable: record.executable, socket: record.socket, profile: clean, identityFile });
        record.handle = await this.subprocess.spawnTerminal({
          argv, cwd: home, env: record.env, cols: 100, rows: 30,
          terminalType: 'xterm-256color', shellActivity: false, graceMs: 1000,
          signal: record.controller.signal,
        });
        if (record.closing) { await this._cleanup(record); return this.snapshot(record.id); }
        this._set(record, 'authentication_required', '请在侧栏完成登录。密码和动态口令只写入本机 ssh，不会进入 AI 对话。');
        record.outputTask = this._readOutput(record);
        record.handle.done.then(
          outcome => this._onExit(record, outcome),
          () => this._onExit(record, { exitCode: null }),
        ).catch(() => {});
        const loginTimeoutMs = clean.connectTimeoutSeconds * 1000 + this.authTimeoutMs;
        record.authDeadline = setTimeout(() => {
          this._serial(record.id, async () => {
            if (!this._isCurrent(record) || record.state === 'connected') return;
            this._set(record, 'error', `登录等待超过 ${Math.ceil(loginTimeoutMs / 1000)} 秒（含建立连接与认证），请重新连接。`);
            await this._cleanup(record);
          }).catch(() => {});
        }, loginTimeoutMs);
        record.authDeadline.unref?.();
        this._scheduleCheck(record, this.initialCheckDelayMs);
      } catch (error) {
        if (!record.closing) {
          const safe = ['ssh_unavailable', 'socket_setup_failed', 'missing_key_path', 'insecure_key_path'].includes(error.code)
            ? error.message : '系统 OpenSSH 连接启动失败，请检查 /usr/bin/ssh 是否可用。';
          this._set(record, 'error', safe);
        }
        await this._cleanup(record).catch(() => {});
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
    } catch { /* Process completion owns the public state. */ }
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
      try { await this.status(record.id); } catch { /* A later check may retry. */ }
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
        const argv = buildReuseArgv({ executable: record.executable, socket: record.socket, host: record.profile.host, action: 'check' });
        const result = await this._run(record, argv);
        if (!this._isCurrent(record)) return this.snapshot(id);
        if (result.exitCode === 0) {
          const wasConnected = record.state === 'connected';
          this._set(record, 'connected', 'SSH 连接已建立，ControlMaster 检查通过。');
          clearTimeout(record.authDeadline);
          if (!wasConnected) {
            record.connectedAt = new Date().toISOString();
            this._clearSecrets(record, true);
            this._scheduleExpiry(record);
            this.info(id).catch(() => {});
          }
        } else if (record.state === 'connected') {
          this._set(record, 'error', 'SSH 连接已失效，请重新连接。');
          await this._serial(id, () => this._cleanup(record));
        }
      } catch {
        if (this._isCurrent(record) && record.state === 'connected') {
          this._set(record, 'error', '无法检查 SSH 连接，请重新连接。');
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
    return this._serial(id, async () => {
      const record = this.records.get(id);
      if (!record || record.closing || record.state !== 'authentication_required' || record.attemptId !== attemptId ||
          record !== atCall || record.promptRevision !== promptRevision) {
        throw transportError('stale_authentication', '本次认证已结束或提示已更新，请查看最新提示后再输入。');
      }
      if (typeof input !== 'string' || input.length > 4096 || /[\x00\r\n]/.test(input)) {
        throw transportError('invalid_response', '请输入单行认证响应（不超过 4096 个字符）。');
      }
      await this._sendResponse(record, input);
      return this.snapshot(id);
    });
  }

  async _closeSocket(record) {
    if (!record.socket || !record.directory) return;
    const directory = record.directory;
    const socket = record.socket;
    if (!isManagedSocket(directory, socket)) throw transportError('socket_cleanup_failed', '控制套接字路径异常，已停止清理。');
    let info;
    try { info = await lstat(socket); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      throw transportError('socket_cleanup_failed', '无法检查控制套接字，请再次断开。');
    }
    if (info.isSymbolicLink()) {
      await unlink(socket);
      return;
    }
    if (!info.isSocket()) throw transportError('socket_cleanup_failed', '控制套接字路径异常，已停止清理。');
    try {
      const argv = buildReuseArgv({ executable: record.executable, socket, host: record.profile.host, action: 'exit' });
      await this._run(record, argv, null);
    } catch { /* The socket is still removed below. */ }
    await unlink(socket).catch(error => {
      if (error.code !== 'ENOENT') throw transportError('socket_cleanup_failed', '无法删除控制套接字，请再次断开。');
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
      let socketFailed = false;
      try { await this._closeSocket(record); }
      catch { socketFailed = true; }
      try {
        if (record.handle) await record.handle.terminate();
        if (record.outputTask) await record.outputTask;
        if (socketFailed) throw transportError('socket_cleanup_failed', '未能确认 SSH 控制连接已清理，请再次断开。');
      } catch (error) {
        this._set(record, 'error', '未能确认 SSH 连接已清理，请再次断开连接。');
        throw error?.code === 'socket_cleanup_failed' ? error : transportError('cleanup_failed', '未能确认 SSH 连接已清理，请再次断开连接。');
      } finally {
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
    if (results.some(result => result.status === 'rejected')) throw transportError('cleanup_failed', '部分 SSH 连接未能确认清理完成。');
  }
}
