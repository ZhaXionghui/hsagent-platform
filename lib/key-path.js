import { homedir } from 'node:os';
import { win32 } from 'node:path';

/** Normalize a source path, without opening or copying private-key contents. */
export function normalizeIdentityPath(input, { windowsHome = homedir() } = {}) {
  if (typeof input !== 'string' || /[\x00-\x1f\x7f]/.test(input)) throw new Error('密钥路径无效。');
  let value = input.trim();
  if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  if (!value) return null;
  value = value.replace(/^%USERPROFILE%(?=[\\/]|$)/i, windowsHome);
  if (/^[a-zA-Z]:[\\/]/.test(value)) return { kind: 'windows', path: win32.normalize(value) };
  if ((value.startsWith('/') || value.startsWith('~/')) && !value.includes('\\')) return { kind: 'wsl', path: value };
  throw new Error('密钥路径请使用 Windows 绝对路径、%USERPROFILE% 路径，或 WSL 的 /、~/ 路径。');
}
