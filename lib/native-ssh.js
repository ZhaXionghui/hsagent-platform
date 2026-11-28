import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, stat } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';

// System OpenSSH only. A PATH or Homebrew ssh can be a wrapper that logs prompts.
export const SYSTEM_SSH = '/usr/bin/ssh';
export const NATIVE_SSH_TYPES = Object.freeze(['mac-ssh', 'linux-ssh']);
export const CONNECTION_TYPES = Object.freeze(['ssh', 'tsh', 'mac-ssh', 'linux-ssh']);

const socketNamePattern = /^[a-f0-9]{24}\.sock$/;

export function transportError(code, message) {
  return Object.assign(new Error(message), { code });
}

/** sockaddr_un.sun_path includes a trailing NUL: 104 on macOS, 108 on Linux. */
export function maxControlPathBytes(platform) {
  return platform === 'darwin' ? 103 : 107;
}

export function expectedPlatform(connectionType) {
  if (connectionType === 'mac-ssh') return 'darwin';
  if (connectionType === 'linux-ssh') return 'linux';
  return null;
}

export function controlSocketName(id, attemptId) {
  return createHash('sha256').update(`${id}\0${attemptId}`).digest('hex').slice(0, 24) + '.sock';
}

function usablePath(value) {
  return typeof value === 'string' && value.startsWith('/') && value.length < 4096 &&
    !/[\x00-\x1f\x7f]/.test(value) && !value.split('/').includes('..');
}

function safeSocketDir(value) {
  // OpenSSH expands % tokens in ControlPath. Spaces stay one argv, but keep
  // generated socket directories free of both so the path cannot be retokenized.
  return usablePath(value) && !/[% ]/.test(value);
}

/**
 * Prefer a private runtime dir, then the user cache, then a short /tmp path.
 * ControlPath is not percent-expanded by us; reject "%" so OpenSSH cannot retokenize it.
 * Skip paths with spaces so ControlPath stays a single ssh option token.
 */
export function socketDirectoryCandidates({ platform, uid, home, xdgRuntimeDir }) {
  const id = String(uid);
  if (!/^[0-9]{1,12}$/.test(id)) throw transportError('socket_setup_failed', '无法确定本机用户 ID，已取消创建控制套接字。');
  const dirs = [];
  if (platform === 'linux' && safeSocketDir(xdgRuntimeDir)) dirs.push(`${xdgRuntimeDir.replace(/\/+$/, '')}/zxh-workbench/ssh`);
  if (safeSocketDir(home)) dirs.push(`${home.replace(/\/+$/, '')}/.cache/zxh-workbench/ssh`);
  dirs.push(`/tmp/zxh-ssh-${id}`);
  return dirs;
}

export function chooseControlSocket(candidates, socketName, limit) {
  if (!socketNamePattern.test(socketName) || !Number.isInteger(limit) || limit < socketName.length + 2) return null;
  for (const directory of candidates) {
    if (!safeSocketDir(directory)) continue;
    const socket = `${directory}/${socketName}`;
    if (Buffer.byteLength(socket) <= limit) return { directory, socket };
  }
  return null;
}

export async function prepareSocketDirectory(directory, getuid = () => process.getuid?.()) {
  if (!safeSocketDir(directory)) throw transportError('socket_setup_failed', 'SSH 控制套接字目录无效。');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  let info = await lstat(directory);
  const uid = getuid();
  const owns = typeof uid !== 'number' || info.uid === uid;
  if (info.isSymbolicLink() || !info.isDirectory() || !owns) {
    throw transportError('socket_setup_failed', 'SSH 控制套接字目录不可用，请检查目录所有权。');
  }
  if ((info.mode & 0o077) !== 0) {
    await chmod(directory, 0o700);
    info = await lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory() || (typeof uid === 'number' && info.uid !== uid) || (info.mode & 0o077) !== 0) {
      throw transportError('socket_setup_failed', '无法将 SSH 控制套接字目录限制为仅当前用户可访问。');
    }
  }
  return directory;
}

/** Keep ~/ in stored profiles. Expand it only when building a local argv. */
export function normalizeNativeIdentityPath(input, home = homedir()) {
  if (typeof input !== 'string' || /[\x00-\x1f\x7f]/.test(input)) throw transportError('invalid_server', '密钥路径无效。');
  let value = input.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  if (!value) return null;
  if (/^[a-zA-Z]:[\\/]/.test(value) || value.includes('\\') || value.startsWith('-') || value.includes('..')) {
    throw transportError('invalid_server', 'macOS / Linux 密钥请使用绝对路径或 ~/ 路径。');
  }
  const stored = value;
  let path = stored;
  if (stored.startsWith('~/')) {
    if (!usablePath(home)) throw transportError('invalid_server', '无法解析当前用户主目录。');
    path = `${home.replace(/\/+$/, '')}/${stored.slice(2)}`;
  } else if (!stored.startsWith('/')) {
    throw transportError('invalid_server', 'macOS / Linux 密钥请使用绝对路径或 ~/ 路径。');
  }
  if (!usablePath(path)) throw transportError('invalid_server', '密钥路径无效。');
  return { stored, path };
}

export function validateNativeProfile(profile) {
  if (!profile || !NATIVE_SSH_TYPES.includes(profile.connectionType) || typeof profile.id !== 'string' || !profile.id ||
      typeof profile.host !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:%\[\]-]*$/.test(profile.host)) {
    throw transportError('invalid_server', '服务器 ID 或地址无效。');
  }
  const username = profile.username ?? '';
  if (typeof username !== 'string' || (username && !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(username)) || /[\x00-\x1f\x7f]/.test(username)) {
    throw transportError('invalid_server', 'SSH 用户名无效。');
  }
  if (!Number.isInteger(profile.port ?? 22) || (profile.port ?? 22) < 0 || (profile.port ?? 22) > 65535) {
    throw transportError('invalid_server', 'SSH 端口必须为 0 至 65535 的整数。');
  }
  const connectTimeoutSeconds = profile.connectTimeoutSeconds ?? 15;
  const connectionDurationMinutes = profile.connectionDurationMinutes ?? 0;
  if (!Number.isInteger(connectTimeoutSeconds) || connectTimeoutSeconds < 1 || connectTimeoutSeconds > 300 ||
      !Number.isInteger(connectionDurationMinutes) || connectionDurationMinutes < 0 || connectionDurationMinutes > 10080) {
    throw transportError('invalid_server', '建立连接超时须为 1 至 300 秒，有效时长须为 0 至 10080 分钟的整数。');
  }
  let identityFile = '';
  if (profile.identityFile) {
    const identity = normalizeNativeIdentityPath(profile.identityFile);
    identityFile = identity?.stored || '';
  }
  return {
    id: profile.id, connectionType: profile.connectionType, host: profile.host, username,
    port: profile.port ?? 22, identityFile, connectTimeoutSeconds, connectionDurationMinutes,
  };
}

/** Minimal environment. Secret-bearing variables and SSH_ASKPASS are never copied. */
export function buildSshEnv({ home, user, sourceEnv = {} }) {
  if (!usablePath(home) || typeof user !== 'string' || !user || /[\s\x00-\x1f\x7f]/.test(user)) {
    throw transportError('ssh_unavailable', '无法确定本机用户目录，已取消 SSH。');
  }
  const env = { HOME: home, USER: user, LOGNAME: user, LANG: 'C', LC_ALL: 'C', SSH_ASKPASS_REQUIRE: 'never' };
  const sock = sourceEnv.SSH_AUTH_SOCK;
  if (typeof sock === 'string' && usablePath(sock) && sock.length <= 200 && !sock.includes(' ')) env.SSH_AUTH_SOCK = sock;
  return env;
}

export function currentOsUser() {
  try { return userInfo().username; }
  catch { return process.env.USER || process.env.LOGNAME || ''; }
}

export function buildMasterArgv({ executable = SYSTEM_SSH, socket, profile, identityFile }) {
  const argv = [
    executable, '-M', '-N', '-S', socket,
    '-o', 'ControlMaster=yes',
    '-o', `ControlPath=${socket}`,
    '-o', 'ControlPersist=no',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'StrictHostKeyChecking=ask',
    '-o', `ConnectTimeout=${profile.connectTimeoutSeconds ?? 15}`,
    '-o', 'ConnectionAttempts=1',
    '-o', 'BatchMode=no',
    '-o', 'NumberOfPasswordPrompts=3',
    '-o', 'PreferredAuthentications=publickey,keyboard-interactive,password',
    '-o', 'KbdInteractiveAuthentication=yes',
    '-o', 'PasswordAuthentication=yes',
  ];
  if (profile.port) argv.push('-p', String(profile.port));
  if (profile.username) argv.push('-l', profile.username);
  if (identityFile) argv.push('-o', 'IdentitiesOnly=yes', '-i', identityFile);
  argv.push('--', profile.host);
  return argv;
}

/**
 * Slaves reuse the master with -S. BatchMode and ProxyCommand=false stop OpenSSH
 * from falling back to a new login that could prompt outside the auth PTY.
 */
export function buildReuseArgv({ executable = SYSTEM_SSH, socket, host, action, remoteCommand }) {
  const argv = [
    executable, '-S', socket,
    '-o', 'ControlMaster=no',
    '-o', `ControlPath=${socket}`,
    '-o', 'BatchMode=yes',
    '-o', 'NumberOfPasswordPrompts=0',
    '-o', 'ConnectTimeout=5',
    '-o', 'ConnectionAttempts=1',
    '-o', 'StrictHostKeyChecking=yes',
  ];
  if (action === 'check') argv.push('-O', 'check');
  else if (action === 'exit') argv.push('-O', 'exit');
  else argv.push('-T', '-o', 'RequestTTY=no', '-o', 'ProxyCommand=false');
  argv.push('--', host);
  if (action === 'exec') argv.push(remoteCommand);
  return argv;
}

export async function assertPrivateKey(file, statImpl = stat) {
  let info;
  try { info = await statImpl(file); }
  catch { throw transportError('missing_key_path', '找不到或无法读取密钥文件，请检查本机路径。'); }
  if (!info.isFile()) throw transportError('missing_key_path', '密钥路径不是普通文件。');
  if ((info.mode & 0o077) !== 0) {
    throw transportError('insecure_key_path', '密钥文件对其他用户可读，OpenSSH 会拒绝使用。请将权限改为仅所有者可读写。');
  }
}

export function isManagedSocket(directory, socket) {
  if (!safeSocketDir(directory) || typeof socket !== 'string') return false;
  const name = socket.slice(directory.length + 1);
  return socket === `${directory}/${name}` && socketNamePattern.test(name);
}
