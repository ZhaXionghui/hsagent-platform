import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';
import { SERVER_INFO_COMMAND, parseServerInfo } from './server-info.js';
import { classifyAuthPrompt } from './auth-prompts.js';

const MAX_OUTPUT = 64 * 1024;
const INSTALLED_TSH = win32.join(process.env.ProgramFiles || 'C:\\Program Files', 'Teleport Connect', 'resources', 'bin', 'tsh.exe');
const nonce = () => randomUUID().replace(/-/g, '');
const quote = value => `'${value.replace(/'/g, `'\\''`)}'`;

function transportError(code, message) {
  return Object.assign(new Error(message), { code });
}

function retainedProfile(profile) {
  return {
    id: profile.id, connectionType: profile.connectionType, host: profile.host, username: profile.username,
    connectTimeoutSeconds: profile.connectTimeoutSeconds, connectionDurationMinutes: profile.connectionDurationMinutes,
  };
}

function validateProfile(profile) {
  if (!profile || profile.connectionType !== 'tsh' || typeof profile.id !== 'string' || !profile.id ||
      typeof profile.host !== 'string' || !/^[a-zA-Z0-9_\[][a-zA-Z0-9._:\[\]%-]*$/.test(profile.host) ||
      typeof profile.username !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*\$?$/.test(profile.username)) {
    throw transportError('invalid_server', 'Teleport 服务器地址或 SSH 用户名无效。');
  }
  if (!Number.isInteger(profile.connectTimeoutSeconds ?? 15) || (profile.connectTimeoutSeconds ?? 15) < 1 || (profile.connectTimeoutSeconds ?? 15) > 300 ||
      !Number.isInteger(profile.connectionDurationMinutes ?? 0) || (profile.connectionDurationMinutes ?? 0) < 0 || (profile.connectionDurationMinutes ?? 0) > 10080) {
    throw transportError('invalid_server', '建立连接超时须为 1 至 300 秒，有效时长须为 0 至 10080 分钟的整数。');
  }
}

function remoteCommand(ready) {
  // The input is a small fixed protocol, never a shell command supplied by a user.
  const script = `
printf '%s\\n' '${ready}'
cr=$(printf '\\r')
while IFS= read -r line; do
  line=\${line%"$cr"}
  command=\${line%% *}
  token=\${line#* }
  case "$token" in ''|*[!a-f0-9]*) exit 64;; esac
  [ "\${#token}" -eq 32 ] || exit 64
  case "$command" in
    ping)
      printf '__ZXH_TSH_%s_BEGIN__\\npong\\n__ZXH_TSH_%s_END__\\n' "$token" "$token"
      ;;
    info)
      printf '__ZXH_TSH_%s_BEGIN__\\n' "$token"
      ${SERVER_INFO_COMMAND} </dev/null
      printf '\\n__ZXH_TSH_%s_END__\\n' "$token"
      ;;
    quit) exit 0;;
    *) exit 64;;
  esac
done
`;
  return `LC_ALL=C sh -c ${quote(script)}`;
}

/** One foreground native tsh process owns one authenticated remote protocol. */
export class TshConnectionManager {
  constructor({ subprocess, pollIntervalMs = 5000, authTimeoutMs = 180000, processTimeoutMs = 10000, infoTimeoutMs = 20000, durationMinuteMs = 60000, fileExists = existsSync }) {
    this.subprocess = subprocess;
    this.pollIntervalMs = pollIntervalMs;
    this.authTimeoutMs = authTimeoutMs;
    this.processTimeoutMs = processTimeoutMs;
    this.infoTimeoutMs = infoTimeoutMs;
    this.durationMinuteMs = durationMinuteMs;
    this.fileExists = fileExists;
    this.records = new Map();
    this.locks = new Map();
    this.cancelVersions = new Map();
    this.disposed = false;
  }

  snapshot(id) {
    const record = this.records.get(id);
    return {
      id, attemptId: record?.attemptId ?? null, state: record?.state ?? 'disconnected',
      checkedAt: record?.checkedAt ?? null, message: record?.message ?? '尚未连接。',
      errorCode: record?.errorCode ?? null,
      connectedAt: record?.connectedAt ?? null, expiresAt: record?.expiresAt ?? null,
      info: record?.info ? { ...record.info } : null, infoError: record?.infoError ?? null,
      infoCheckedAt: record?.infoCheckedAt ?? null, authPromptKind: record?.authPromptKind ?? null,
      passwordAutoFillState: 'unavailable',
    };
  }

  snapshots() { return [...this.records.keys()].map(id => this.snapshot(id)); }

  _serial(id, operation) {
    const current = (this.locks.get(id) ?? Promise.resolve()).catch(() => {}).then(operation);
    this.locks.set(id, current);
    current.finally(() => { if (this.locks.get(id) === current) this.locks.delete(id); }).catch(() => {});
    return current;
  }

  _isCurrent(record) { return this.records.get(record.id) === record && !record.closing; }

  _set(record, state, message, errorCode = null) {
    record.state = state;
    record.message = message;
    record.errorCode = errorCode;
    record.checkedAt = new Date().toISOString();
  }

  _untilCancelled(record, promise) {
    const signal = record.controller.signal;
    if (signal.aborted) return Promise.reject(transportError('operation_cancelled', '连接操作已取消。'));
    return new Promise((resolve, reject) => {
      const abort = () => reject(transportError('operation_cancelled', '连接操作已取消。'));
      signal.addEventListener('abort', abort, { once: true });
      Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort)).catch(() => {});
    });
  }

  _appendAuthentication(record, text) {
    if (!text || record.closing || record.state === 'connected') return;
    record.authTail = (record.authTail + text).slice(-4096);
    for (const secret of record.redactions) record.authTail = record.authTail.split(secret).join('[已隐藏]');
    record.authPromptKind = classifyAuthPrompt(record.authTail);
    if (record.authPromptKind) clearTimeout(record.connectDeadline);
    if (/not logged in|please (?:re-?)?login|please run[^\r\n]*tsh login|(?:certificate|credentials?|session)[^\r\n]{0,80}(?:has |have |is |are )?expired|expired[^\r\n]{0,80}(?:certificate|credentials?)/i.test(record.authTail)) record.loginRequired = true;
    let safe = record.pendingEcho + text;
    record.pendingEcho = '';
    for (const secret of [...record.redactions].sort((a, b) => b.length - a.length)) safe = safe.split(secret).join('[已隐藏]');
    let held = 0;
    for (const secret of record.redactions) {
      for (let size = Math.min(secret.length - 1, safe.length); size > held; size--) {
        if (safe.endsWith(secret.slice(0, size))) { held = size; break; }
      }
    }
    if (held) { record.pendingEcho = safe.slice(-held); safe = safe.slice(0, -held); }
    record.output = (record.output + safe).slice(-MAX_OUTPUT);
    record.cursor += safe.length;
  }

  _clearAuthentication(record, clearOutput) {
    if (record.pendingEcho && !clearOutput) {
      record.output += '[已隐藏]';
      record.cursor += '[已隐藏]'.length;
    }
    record.pendingEcho = '';
    record.redactions.clear();
    record.authTail = '';
    record.authPromptKind = null;
    record.responseRevision++;
    record.output = clearOutput ? '' : record.output.slice(-MAX_OUTPUT);
  }

  terminal(id, cursor = 0) {
    const record = this.records.get(id);
    if (!record) return { ...this.snapshot(id), output: '', cursor: 0, truncated: false };
    const base = record.cursor - record.output.length;
    const requested = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
    return { ...this.snapshot(id), output: record.output.slice(Math.max(0, Math.min(record.output.length, requested - base))), cursor: record.cursor, truncated: requested < base };
  }

  _consume(record, text) {
    if (!this._isCurrent(record)) return;
    this._appendAuthentication(record, text);
    for (let start = 0; start < text.length;) {
      const end = text.indexOf('\n', start);
      const piece = text.slice(start, end < 0 ? text.length : end);
      if (record.line.length + piece.length > MAX_OUTPUT) { record.line = ''; record.lineOverflow = true; }
      if (!record.lineOverflow) record.line += piece;
      if (end < 0) break;
      if (!record.lineOverflow) this._line(record, record.line.replace(/\r$/, ''));
      record.line = '';
      record.lineOverflow = false;
      start = end + 1;
    }
  }

  _line(record, line) {
    if (!this._isCurrent(record)) return;
    if (record.state !== 'connected') {
      if (line !== record.ready) return;
      clearTimeout(record.connectDeadline);
      clearTimeout(record.authDeadline);
      this._set(record, 'connected', 'Teleport SSH 连接已建立。');
      record.connectedAt = new Date().toISOString();
      this._clearAuthentication(record, true);
      this._scheduleExpiry(record);
      this._scheduleCheck(record);
      this.info(record.id).catch(() => {});
      return;
    }
    const request = record.activeRequest;
    if (!request) return;
    if (line === request.begin) { request.started = true; return; }
    if (!request.started) return;
    if (line === request.end) { this._settleRequest(record, null, request.output); return; }
    if (request.output.length + line.length + 1 > MAX_OUTPUT) {
      this._settleRequest(record, transportError('invalid_response', 'Teleport 响应超过允许范围。'));
      return;
    }
    request.output += line + '\n';
  }

  async _readOutput(record) {
    const decoder = new TextDecoder();
    try {
      for await (const bytes of record.handle.output) this._consume(record, typeof bytes === 'string' ? bytes : decoder.decode(bytes, { stream: true }));
      this._consume(record, decoder.decode());
    } catch { /* The process exit and request deadlines own the public failure state. */ }
  }

  _settleRequest(record, error, result) {
    const request = record.activeRequest;
    if (!request) return;
    record.activeRequest = null;
    clearTimeout(request.timer);
    if (error) request.reject(error);
    else request.resolve(result);
  }

  _request(record, command, timeoutMs) {
    const operation = record.protocolQueue.catch(() => {}).then(() => {
      if (!this._isCurrent(record) || record.state !== 'connected') throw transportError('not_connected', 'Teleport 连接已关闭。');
      return new Promise((resolve, reject) => {
        const token = nonce();
        const request = { begin: `__ZXH_TSH_${token}_BEGIN__`, end: `__ZXH_TSH_${token}_END__`, output: '', started: false, resolve, reject };
        record.activeRequest = request;
        request.timer = setTimeout(() => this._settleRequest(record, transportError('request_timeout', 'Teleport 响应等待超时。')), timeoutMs);
        request.timer.unref?.();
        Promise.resolve().then(() => {
          if (record.activeRequest === request && this._isCurrent(record)) return record.handle.write(`${command} ${token}\r`);
        }).catch(() => {
          if (record.activeRequest === request) this._settleRequest(record, transportError('connection_closed', 'Teleport 通道已关闭。'));
        });
      });
    });
    record.protocolQueue = operation;
    return operation;
  }

  async info(id) {
    const record = this.records.get(id);
    if (!record || !this._isCurrent(record) || record.state !== 'connected') throw transportError('not_connected', '请先建立 Teleport 连接，再读取服务器信息。');
    if (record.infoPending) return record.infoPending;
    const pending = (async () => {
      try {
        const text = await this._request(record, 'info', this.infoTimeoutMs);
        if (!this._isCurrent(record) || record.state !== 'connected') return this.snapshot(id);
        record.info = parseServerInfo(text);
        record.infoError = null;
        record.infoCheckedAt = new Date().toISOString();
      } catch {
        if (this._isCurrent(record) && record.state === 'connected') {
          record.infoError = '服务器基础信息读取失败，Teleport 连接仍保留，可点击刷新重试。';
          record.infoCheckedAt = new Date().toISOString();
        }
      }
      return this.snapshot(id);
    })();
    record.infoPending = pending;
    try { return await pending; }
    finally { if (record.infoPending === pending) record.infoPending = null; }
  }

  async status(id) {
    const record = this.records.get(id);
    if (!record || !this._isCurrent(record) || record.state !== 'connected') return this.snapshot(id);
    if (record.checkPending) return record.checkPending;
    const pending = (async () => {
      try {
        if ((await this._request(record, 'ping', this.processTimeoutMs)).trim() !== 'pong') throw transportError('invalid_response', '无效的连接检查响应。');
        if (this._isCurrent(record)) this._set(record, 'connected', 'Teleport SSH 连接检查通过。');
      } catch {
        if (this._isCurrent(record) && record.state === 'connected') {
          this._set(record, 'error', 'Teleport SSH 连接已失效，请重新连接。', 'connection_lost');
          await this._serial(id, () => this._cleanup(record));
        }
      }
      return this.snapshot(id);
    })();
    record.checkPending = pending;
    try { return await pending; }
    finally { if (record.checkPending === pending) record.checkPending = null; }
  }

  _scheduleCheck(record) {
    clearTimeout(record.checkTimer);
    if (!this._isCurrent(record) || record.state !== 'connected') return;
    record.checkTimer = setTimeout(async () => {
      try { await this.status(record.id); } catch { /* Explicit status may retry cleanup. */ }
      this._scheduleCheck(record);
    }, this.pollIntervalMs);
    record.checkTimer.unref?.();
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

  async _resolveExecutable(record) {
    try {
      const resolved = await this._untilCancelled(record, this.subprocess.resolveExecutable('tsh.exe'));
      if (resolved) return resolved;
    } catch (error) { if (record.controller.signal.aborted) throw error; }
    if (this.fileExists(INSTALLED_TSH)) return INSTALLED_TSH;
    throw transportError('tsh_unavailable', '找不到本机 tsh.exe，请先安装 Teleport Connect。');
  }

  async connect(profile) {
    validateProfile(profile);
    const version = this.cancelVersions.get(profile.id) ?? 0;
    return this._serial(profile.id, async () => {
      if (this.disposed) throw transportError('plugin_disposed', '工作台已停止。');
      if ((this.cancelVersions.get(profile.id) ?? 0) !== version) return this.snapshot(profile.id);
      const previous = this.records.get(profile.id);
      if (previous && this._isCurrent(previous) && ['connecting', 'authentication_required', 'connected'].includes(previous.state)) return this.snapshot(profile.id);
      if (previous) await this._cleanup(previous);
      if ((this.cancelVersions.get(profile.id) ?? 0) !== version) return this.snapshot(profile.id);
      const record = {
        id: profile.id, profile: retainedProfile(profile), attemptId: randomUUID(), ready: `__ZXH_TSH_READY_${nonce()}__`,
        controller: new AbortController(), handle: null, closing: false, output: '', cursor: 0,
        redactions: new Set(), pendingEcho: '', authTail: '', authPromptKind: null, responseRevision: 0,
        connectedAt: null, expiresAt: null, line: '', lineOverflow: false, protocolQueue: Promise.resolve(),
      };
      this.records.set(record.id, record);
      this._set(record, 'connecting', '正在启动本机 Teleport 连接…');
      const expire = (message, code) => {
        if (!this._isCurrent(record) || record.state === 'connected') return;
        this._set(record, 'error', message, code);
        this._cleanup(record).catch(() => {});
      };
      record.connectDeadline = setTimeout(() => expire('Teleport 建立连接超时，请检查网络及本机登录状态。', 'connection_timeout'), (profile.connectTimeoutSeconds ?? 15) * 1000);
      record.connectDeadline.unref?.();
      record.authDeadline = setTimeout(() => expire('Teleport 认证等待超时，请在本机完成登录后重试。', 'authentication_timeout'), (profile.connectTimeoutSeconds ?? 15) * 1000 + this.authTimeoutMs);
      record.authDeadline.unref?.();
      try {
        const executable = await this._resolveExecutable(record);
        record.controller.signal.throwIfAborted();
        const allocation = Promise.resolve(this.subprocess.spawnTerminal({
          argv: [executable, 'ssh', '--no-tty', '--no-relogin', '--request-mode=off', '--', `${profile.username}@${profile.host}`, remoteCommand(record.ready)],
          cwd: process.cwd(), env: {}, cols: 100, rows: 30, terminalType: 'xterm-256color', shellActivity: false,
          graceMs: 1000, signal: record.controller.signal,
        })).then(async handle => {
          record.handle = handle;
          if (record.closing) {
            try { await this._terminate(record); }
            catch {
              if (this.records.get(record.id) === record) this._set(record, 'error', '未能确认 Teleport 进程已关闭，请再次断开。', 'cleanup_failed');
            }
          }
          return handle;
        });
        await this._untilCancelled(record, allocation);
        if (!this._isCurrent(record)) return this.snapshot(record.id);
        this._set(record, 'authentication_required', '正在等待 Teleport 认证；如有二次认证提示，请在侧栏完成。');
        record.outputTask = this._readOutput(record);
        record.handle.done.then(() => this._onExit(record), () => this._onExit(record)).catch(() => {});
      } catch (error) {
        if (!record.closing) this._set(record, 'error', error.code === 'tsh_unavailable' ? error.message : '本机 Teleport 连接启动失败，请检查 Teleport Connect。', error.code === 'tsh_unavailable' ? error.code : 'tsh_start_failed');
        await this._cleanup(record);
      }
      return this.snapshot(record.id);
    });
  }

  async _onExit(record) {
    await record.outputTask;
    if (!this._isCurrent(record)) return;
    if (record.loginRequired && record.state !== 'connected') {
      this._set(record, 'error', '请先在本机 Teleport Connect 或终端完成 tsh login，再返回工作台连接。', 'tsh_login_required');
      record.clearOutputOnClose = true;
    } else this._set(record, 'error', 'Teleport SSH 登录未完成或连接已断开，请检查本机 Teleport 状态后重试。', 'connection_lost');
    await this._serial(record.id, () => this._cleanup(record));
  }

  async respond(id, input, attemptId) {
    const atCall = this.records.get(id);
    const revision = atCall?.responseRevision;
    return this._serial(id, async () => {
      const record = this.records.get(id);
      if (!record || !this._isCurrent(record) || record.state !== 'authentication_required' || record.attemptId !== attemptId || record !== atCall || record.responseRevision !== revision) {
        throw transportError('stale_authentication', '本次认证已结束或提示已更新，请刷新连接状态。');
      }
      if (typeof input !== 'string' || input.length > 4096 || /[\x00-\x1f\x7f-\x9f]/.test(input)) throw transportError('invalid_response', '请输入单行认证响应（不超过 4096 个字符）。');
      if (input) { record.redactions.add(input); record.output = record.output.split(input).join('[已隐藏]'); }
      record.authTail = '';
      record.authPromptKind = null;
      record.responseRevision++;
      try { await this._untilCancelled(record, record.handle.write(input + '\r')); }
      catch { throw transportError('authentication_closed', '认证终端已关闭，请重新连接。'); }
      return this.snapshot(id);
    });
  }

  async _terminate(record) {
    if (!record.handle || record.terminated) return;
    if (record.termination) return record.termination;
    const task = (async () => {
      let timer;
      try {
        await Promise.race([
          (async () => { await record.handle.terminate(); await record.handle.done; if (record.outputTask) await record.outputTask; })(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(transportError('cleanup_failed', 'Teleport 关闭等待超时。')), this.processTimeoutMs); }),
        ]);
        record.terminated = true;
      } finally { clearTimeout(timer); }
    })();
    record.termination = task;
    try { await task; }
    finally { if (record.termination === task) record.termination = null; }
  }

  async _cleanup(record) {
    if (record.cleanup) return record.cleanup;
    record.closing = true;
    clearTimeout(record.connectDeadline);
    clearTimeout(record.authDeadline);
    clearTimeout(record.checkTimer);
    clearTimeout(record.expiryTimer);
    record.controller.abort();
    this._settleRequest(record, transportError('operation_cancelled', '连接已关闭。'));
    const cleanup = (async () => {
      try { await this._terminate(record); }
      catch {
        if (this.records.get(record.id) === record) this._set(record, 'error', '未能确认 Teleport 进程已关闭，请再次断开。', 'cleanup_failed');
        throw transportError('cleanup_failed', '未能确认 Teleport 进程已关闭，请再次断开。');
      } finally {
        this._clearAuthentication(record, record.clearOutputOnClose || record.state === 'disconnected');
        record.line = '';
        record.connectedAt = null;
        record.expiresAt = null;
        record.info = null;
        record.infoError = null;
        record.infoCheckedAt = null;
      }
    })();
    record.cleanup = cleanup;
    try { return await cleanup; }
    catch (error) { if (record.cleanup === cleanup) record.cleanup = null; throw error; }
  }

  disconnect(id) {
    this.cancelVersions.set(id, (this.cancelVersions.get(id) ?? 0) + 1);
    const active = this.records.get(id);
    if (active) { active.closing = true; active.controller.abort(); this._settleRequest(active, transportError('operation_cancelled', '连接已关闭。')); }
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
    if (results.some(result => result.status === 'rejected')) throw transportError('cleanup_failed', '部分 Teleport 连接未能确认清理完成。');
  }
}
