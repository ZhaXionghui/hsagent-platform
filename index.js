import { homedir } from 'node:os';
import { join } from 'node:path';
import { WorkbenchService, createActionHandler, failure } from './lib/service.js';
import { WslConnectionManager } from './lib/wsl-connection.js';
import { SavedPasswordStore, WindowsPasswordProtector } from './lib/password-store.js';
import { resolvePasswordTarget } from './lib/ssh-target.js';
import { ConnectionManager } from './lib/connection-manager.js';
import { TshConnectionManager } from './lib/tsh-connection.js';

export const name = 'zxh-workbench';
export const inject = ['connection', 'subprocess', 'tools'];

export function dataDirectory(env = process.env) {
  const root = env.DSH_HOME || join(homedir(), '.dsh');
  const profile = env.DSH_PROFILE_DIR || join(root, 'profiles', env.DSH_PROFILE || 'desktop');
  return join(profile, 'data', 'zxh-workbench');
}

const serverSchema = {
  type: 'object', additionalProperties: false, required: ['name', 'host'],
  properties: {
    id: { type: 'string' }, name: { type: 'string' }, host: { type: 'string' },
    connectionType: { type: 'string', enum: ['ssh', 'tsh'], description: 'ssh 使用 WSL OpenSSH，tsh 使用 Windows 本机已登录的 Teleport；默认 ssh。' },
    username: { type: 'string' }, port: { type: 'integer', minimum: 0, maximum: 65535 },
    wslDistro: { type: 'string' }, identityFile: { type: 'string', description: '优先使用 Windows 本机绝对路径或 %USERPROFILE% 路径；~/ 明确表示 WSL 用户目录。' },
    connectTimeoutSeconds: { type: 'integer', minimum: 1, maximum: 300, description: '建立连接超时秒数，默认 15。' },
    connectionDurationMinutes: { type: 'integer', minimum: 0, maximum: 10080, description: '成功连接后的有效分钟数，默认 0 表示手动断开；到期自动断开。' },
  },
};

// The public registry accepts ToolDefinition with JSON Schema directly. Avoid a
// bare DSH package import so a linked, dependency-free bundle resolves reliably.
export function toolDefinitions(service) {
  const define = (toolName, actions, description, extra = {}) => ({
    name: toolName,
    description,
    parameters: {
      type: 'object', additionalProperties: false, required: ['action'],
      properties: { action: { type: 'string', enum: actions }, id: { type: 'string' }, ...extra },
    },
    output: {
      schema: {},
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    isConcurrencySafe: args => ['list', 'status', 'info'].includes(args.action),
    async execute(args, exec) {
      exec?.signal?.throwIfAborted();
      if (!actions.includes(args?.action)) return failure({ code: 'invalid_request' });
      try { return { ok: true, data: await service.run(args, { source: 'tool' }) }; }
      catch (error) { return failure(error); }
    },
  });
  return [
    define('zxh_workbench_servers', ['list', 'save', 'remove'],
      '管理 ZXH 工作台服务器配置。list 查看配置与连接状态；save 保存非秘密配置；remove 删除并关闭对应连接。不要传入密码、OTP 或密钥内容。',
      { server: serverSchema }),
    define('zxh_workbench_connection', ['connect', 'status', 'info', 'disconnect'],
      '连接、检查或断开工作台中的 SSH / Teleport 服务器，使用配置 ID。tsh 需用户先在本机 Teleport 登录。info 通过已建立的连接读取 Linux 主机基础信息。需要密码、OTP 或主机指纹确认时，请用户打开 ZXH 工作台完成；本工具不接收认证响应。'),
  ];
}

export function apply(ctx) {
  const dataDir = dataDirectory();
  const passwords = new SavedPasswordStore({
    dataDir, protector: new WindowsPasswordProtector({ subprocess: ctx.subprocess }),
    resolveTarget: profile => resolvePasswordTarget(ctx.subprocess, profile),
  });
  const service = new WorkbenchService({
    dataDir, passwords,
    connections: new ConnectionManager({
      ssh: new WslConnectionManager({ subprocess: ctx.subprocess, getSavedPassword: profile => passwords.read(profile) }),
      tsh: new TshConnectionManager({ subprocess: ctx.subprocess }),
    }),
  });
  ctx.effect(() => () => service.dispose());
  ctx.connection.fetch.register({
    path: '/api/zxh-workbench/action', methods: ['POST'], requestBody: 'buffered',
    fetch: createActionHandler(service),
  });
  for (const tool of toolDefinitions(service)) ctx.tools.register(tool);
  // Preset tool filters validate exact names. Publish readiness only after the
  // Host tools exist; no server needs to be configured or connected.
  ctx.provide('zxhWorkbenchHost', service);
}
