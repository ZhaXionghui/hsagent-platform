import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeIdentityPath } from './key-path.js';
import { CONNECTION_TYPES, NATIVE_SSH_TYPES, normalizeNativeIdentityPath } from './native-ssh.js';
import { passwordBinding } from './password-store.js';
import { WorkbenchPreferences } from './preferences.js';

export class WorkbenchError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const invalid = message => { throw new WorkbenchError('invalid_request', message); };
const profileFields = new Set(['id', 'name', 'host', 'username', 'port', 'wslDistro', 'identityFile', 'connectTimeoutSeconds', 'connectionDurationMinutes', 'connectionType']);
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function validateProfile(value, { generateId = true } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('服务器配置必须是对象。');
  if (Object.keys(value).some(key => !profileFields.has(key))) invalid('服务器配置包含不支持的字段；密码请通过专用表单保存，OTP 不可保存。');
  const text = (key, max, fallback = '') => {
    const item = value[key] ?? fallback;
    if (typeof item !== 'string' || item.length > max || /[\x00-\x1f\x7f]/.test(item)) invalid(`服务器字段 ${key} 无效。`);
    return item.trim();
  };
  const id = text('id', 64) || (generateId ? randomUUID() : '');
  if (!idPattern.test(id)) invalid('服务器 ID 无效。');
  const name = text('name', 128);
  const host = text('host', 253);
  const username = text('username', 128);
  const connectionType = text('connectionType', 16, 'ssh');
  if (!CONNECTION_TYPES.includes(connectionType)) invalid('连接类型必须为 ssh、tsh、mac-ssh 或 linux-ssh。');
  let wslDistro = text('wslDistro', 128, 'Ubuntu-22.04');
  if (connectionType !== 'ssh') wslDistro = 'Ubuntu-22.04';
  let identityFile = text('identityFile', 1024);
  const port = value.port ?? 22;
  const connectTimeoutSeconds = value.connectTimeoutSeconds ?? 15;
  const connectionDurationMinutes = value.connectionDurationMinutes ?? 0;
  if (!name) invalid('请填写服务器名称。');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:%\[\]-]*$/.test(host)) invalid('请填写主机地址或 WSL SSH 别名，不要填写 SSH 命令。');
  if (username && !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(username)) invalid('SSH 用户名无效。');
  if (connectionType === 'tsh' && !username) invalid('Teleport 连接需要填写远程用户名。');
  if (!Number.isInteger(port) || port < 0 || port > 65535) invalid('端口必须是 0–65535 的整数，0 表示继承 SSH 配置。');
  if (connectionType === 'ssh' && !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(wslDistro)) invalid('WSL 发行版名称无效。');
  if (!Number.isInteger(connectTimeoutSeconds) || connectTimeoutSeconds < 1 || connectTimeoutSeconds > 300) invalid('建立连接超时必须为 1–300 秒的整数。');
  if (!Number.isInteger(connectionDurationMinutes) || connectionDurationMinutes < 0 || connectionDurationMinutes > 10080) invalid('连接有效时长必须为 0–10080 分钟的整数，0 表示手动断开。');
  if (connectionType === 'tsh') identityFile = '';
  else if (NATIVE_SSH_TYPES.includes(connectionType)) {
    if (identityFile) {
      try { identityFile = normalizeNativeIdentityPath(identityFile).stored; }
      catch (error) { invalid(error.message); }
    }
  } else if (identityFile) {
    try { identityFile = normalizeIdentityPath(identityFile).path; }
    catch (error) { invalid(error.message); }
  }
  return { id, name, host, username, port, wslDistro, connectionType, connectTimeoutSeconds, connectionDurationMinutes, ...(identityFile ? { identityFile } : {}) };
}

export class WorkbenchService {
  constructor({ dataDir, connections, passwords = null }) {
    this.file = join(dataDir, 'servers.json');
    this.dataDir = dataDir;
    this.connections = connections;
    this.passwords = passwords;
    this.preferences = new WorkbenchPreferences({ dataDir });
    this.servers = [];
    this.queue = Promise.resolve();
    this.ready = this.load();
    // Retain load failure for callers without producing an unhandled rejection.
    this.ready.catch(() => {});
  }

  async load() {
    let raw;
    try { raw = await readFile(this.file, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      throw new WorkbenchError('storage_unavailable', '无法读取服务器配置，请检查用户数据目录权限。');
    }
    try {
      const parsed = JSON.parse(raw);
      if (parsed.version !== 1 || !Array.isArray(parsed.servers) || parsed.servers.length > 1000) throw new Error();
      const servers = parsed.servers.map(server => validateProfile(server, { generateId: false }));
      if (new Set(servers.map(server => server.id)).size !== servers.length) throw new Error();
      this.servers = servers;
    } catch {
      throw new WorkbenchError('invalid_storage', '服务器配置文件无效，已保留原文件，请修复后重新加载插件。');
    }
  }

  async persist(servers) {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify({ version: 1, servers }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
      await rename(temporary, this.file);
    } catch {
      throw new WorkbenchError('storage_unavailable', '无法保存服务器配置，请检查用户数据目录权限。');
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  find(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) invalid('服务器 ID 无效。');
    const server = this.servers.find(item => item.id === id);
    if (!server) throw new WorkbenchError('not_found', '服务器不存在，请刷新列表。');
    return server;
  }

  run(request, { source = 'ui' } = {}) {
    if (['preferences-get', 'preferences-save'].includes(request?.action)) return this.perform(request, source);
    const invoke = async () => {
      await this.ready;
      return this.perform(request, source);
    };
    if (['save', 'remove', 'password-save', 'password-remove'].includes(request?.action)) {
      const operation = this.queue.then(invoke);
      this.queue = operation.catch(() => {});
      return operation;
    }
    // Connection cancellation must reach the PTY while setup is still pending.
    // Only new connects wait for configuration writes; the transport owns its
    // per-server lifecycle lock, while list/status/auth remain responsive.
    return request?.action === 'connect' ? this.queue.then(invoke) : invoke();
  }

  async perform(request, source) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) invalid('请求必须是对象。');
    const { action } = request;
    const fields = {
      list: ['action'], save: ['action', 'server'], remove: ['action', 'id'],
      connect: ['action', 'id'], status: ['action', 'id'], disconnect: ['action', 'id'], info: ['action', 'id'],
      terminal: ['action', 'id', 'cursor'], respond: ['action', 'id', 'input', 'attemptId'],
      cancel: ['action', 'id'],
      'password-save': ['action', 'id', 'password'], 'password-remove': ['action', 'id'],
      'preferences-get': ['action'], 'preferences-save': ['action', 'sidebarEnabled'],
    }[action];
    if (!Array.isArray(fields) || Object.keys(request).some(key => !fields.includes(key))) invalid('不支持的操作或参数。');
    if (source !== 'ui' && ['terminal', 'respond', 'cancel', 'password-save', 'password-remove', 'preferences-get', 'preferences-save'].includes(action)) {
      throw new WorkbenchError('user_only', '该操作仅可由用户在工作台界面完成。');
    }
    if (action === 'preferences-get') return this.preferences.read();
    if (action === 'preferences-save') {
      if (typeof request.sidebarEnabled !== 'boolean') invalid('右侧栏设置必须为布尔值。');
      return this.preferences.save(request.sidebarEnabled);
    }
    if (action === 'list') {
      const result = { servers: this.servers.map(item => ({ ...item })), connections: this.connections.snapshots() };
      if (source === 'ui') {
        try { result.savedPasswords = this.passwords ? await this.passwords.savedIds(this.servers) : []; }
        catch { result.savedPasswords = []; result.passwordStorageError = '本地密码存储不可用，仍可手动登录；请检查密码存储文件。'; }
      }
      return result;
    }
    if (action === 'save') {
      const server = validateProfile(request.server);
      const previous = this.servers.find(item => item.id === server.id);
      if (!previous && this.servers.length >= 1000) invalid('服务器数量已达到上限。');
      const connectionFields = ['host', 'username', 'port', 'wslDistro', 'identityFile', 'connectTimeoutSeconds', 'connectionDurationMinutes', 'connectionType'];
      if (previous && connectionFields.some(key => previous[key] !== server[key])) await this.connections.disconnect(server.id);
      if (previous && (previous.connectionType !== server.connectionType || passwordBinding(previous) !== passwordBinding(server))) await this.passwords?.remove(server.id);
      const next = previous ? this.servers.map(item => item.id === server.id ? server : item) : [...this.servers, server];
      await this.persist(next);
      this.servers = next;
      return { ...server };
    }
    const server = this.find(request.id);
    if (action === 'password-save' || action === 'password-remove') {
      if (action === 'password-save' && server.connectionType === 'tsh') throw new WorkbenchError('unsupported_authentication', 'Teleport 使用本机登录状态，请先在 Teleport Connect 或 tsh 中登录；无需保存 SSH 密码。');
      if (action === 'password-save' && NATIVE_SSH_TYPES.includes(server.connectionType)) throw new WorkbenchError('unsupported_authentication', 'macOS / Linux 的密码和动态口令只在认证面板输入，不会保存，也不会交给 AI。');
      if (!this.passwords) throw new WorkbenchError('password_storage_unavailable', '当前环境不支持保存密码，请手动登录。');
      if (action === 'password-remove') {
        this.connections.forgetSavedPassword?.(server.id);
        return this.passwords.remove(server.id);
      }
      if (typeof request.password !== 'string' || !request.password.length || request.password.length > 4096 || /[\x00-\x1f\x7f]/.test(request.password)) invalid('请输入有效的单行登录密码，不超过 4096 个字符。');
      const result = await this.passwords.save(server, request.password);
      try { await this.connections.tryAutoFill?.(server.id); }
      catch { /* Saving succeeded; authentication can still proceed manually. */ }
      return result;
    }
    if (action === 'remove') {
      await this.connections.disconnect(server.id);
      await this.passwords?.remove(server.id);
      const next = this.servers.filter(item => item.id !== server.id);
      await this.persist(next);
      this.servers = next;
      return { id: server.id, removed: true };
    }
    if (action === 'connect') return this.connections.connect({ ...server });
    if (action === 'status') return this.connections.status(server.id);
    if (action === 'info') return this.connections.info(server.id);
    if (action === 'disconnect') return this.connections.disconnect(server.id);
    if (action === 'cancel') return this.connections.cancel(server.id);
    if (action === 'terminal') {
      const cursor = request.cursor ?? 0;
      if (!Number.isSafeInteger(cursor) || cursor < 0) invalid('终端读取位置无效。');
      return this.connections.terminal(server.id, cursor);
    }
    if (typeof request.input !== 'string' || request.input.length > 4096 || /[\x00-\x1f\x7f]/.test(request.input)) invalid('认证响应必须为单行文本。');
    if (typeof request.attemptId !== 'string' || !idPattern.test(request.attemptId)) invalid('认证尝试标识无效。');
    return this.connections.respond(server.id, request.input, request.attemptId);
  }

  async dispose() {
    await this.queue;
    await this.preferences.queue;
    await this.connections.dispose();
  }
}

export function failure(error) {
  const publicMessages = {
    password_storage_unavailable: '本地密码存储不可用，请检查密码存储文件，或使用手动登录。',
    password_protection_unavailable: 'Windows 密码加密服务不可用，请手动登录或稍后重试。',
    password_target_unavailable: '无法确认登录密码对应的 SSH 目标；跳板或代理认证请手动输入。',
    stale_authentication: '本次认证已结束或提示已更新，请查看最新提示后再输入。',
    invalid_response: '请输入单行认证响应（不超过 4096 个字符）。',
    authentication_closed: '认证终端已关闭，请重新连接。',
    preferences_storage_unavailable: '无法读取或保存工作台界面设置，请检查用户数据目录。',
    cleanup_failed: '未能确认连接或辅助进程已完全退出，请稍后重试。',
  };
  return {
    ok: false,
    error: {
      code: typeof error.code === 'string' && /^[a-z_]+$/.test(error.code) ? error.code : 'operation_failed',
      message: error instanceof WorkbenchError ? error.message : publicMessages[error.code] || '操作未完成，请查看工作台连接状态并重试。',
    },
  };
}

export function createActionHandler(service) {
  return async request => {
    const respond = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      return respond({ ok: false, error: { code: 'unsupported_media_type', message: '请使用 JSON 请求。' } }, 415);
    }
    let args;
    try { args = await request.json(); }
    catch { return respond({ ok: false, error: { code: 'invalid_json', message: 'JSON 请求无效。' } }, 400); }
    try { return respond({ ok: true, data: await service.run(args) }); }
    catch (error) { return respond(failure(error), error.code === 'not_found' ? 404 : error.code === 'invalid_request' ? 400 : 409); }
  };
}
