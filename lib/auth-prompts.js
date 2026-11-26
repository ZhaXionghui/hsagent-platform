const identity = String.raw`[-\p{L}\p{N}_.@%+\[\]:\\]+`;
const keyboardInteractivePrefix = new RegExp(`^\\(${identity}@${identity}\\)\\s*`, 'u');
const passwordFor = new RegExp(`^password\\s+for\\s+${identity}\\s*[:：]$`, 'iu');
const possessivePassword = new RegExp(`^${identity}['’]s\\s+password\\s*[:：]$`, 'iu');
const chineseUserPassword = new RegExp(`^${identity}的密码\\s*[:：]$`, 'u');
const otpLabel = String.raw`(?:[th]?otp(?:\s+(?:code|token))?|passcode|token|(?:verification|authentication|security)\s+code|one[-\s]time\s+(?:password|passcode|code|token)|dynamic\s+(?:password|code|token)|验证码|校验码|验证代码|动态(?:密码|口令|密钥)|一次性(?:密码|口令|密钥))`;
const otpPrompt = new RegExp(`^(?:(?:please\\s+)?(?:enter|input)\\s+(?:your\\s+)?)?${otpLabel}(?:\\s+for\\s+${identity})?\\s*[:：]$`, 'iu');

/** Classify only an unfinished current line; earlier terminal text is not a challenge. */
export function classifyAuthPrompt(rawTail) {
  if (typeof rawTail !== 'string' || !rawTail) return null;
  if (rawTail.length > 65536) return 'unknown';
  const visible = rawTail
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  if (visible.includes('\x1b')) return 'unknown';
  const line = visible.split(/[\r\n]/).at(-1).trim();
  if (!line) return null;
  // Incomplete escapes, backspaces and other terminal controls are ambiguous.
  if (line.length > 640 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(line)) return 'unknown';
  if (/^Are you sure you want to continue connecting \(yes\/no(?:\/\[fingerprint\])?\)\?$/i.test(line)) return 'host_confirmation';

  const prompt = line.replace(keyboardInteractivePrefix, '');
  if (otpPrompt.test(prompt) || /^(?:请输入|请提供)?(?:验证码|校验码|动态(?:密码|口令|密钥)|一次性(?:密码|口令|密钥))\s*[:：]$/.test(prompt)) return 'otp';
  // Exclude key passphrases, OTP combinations and password-change operations.
  if (/passphrase|\b(?:otp|totp|hotp|token|passcode|verification|one[-\s]time|dynamic|mfa|2fa)\b|动态|验证码|校验码|一次性|密钥|组合/i.test(prompt)) return 'unknown';
  if (/^(?:(?:please\s+)?enter\s+(?:your\s+)?)?password\s*[:：]$/i.test(prompt) ||
      passwordFor.test(prompt) || possessivePassword.test(prompt) ||
      /^(?:请输入|请提供)?(?:(?:登录|用户|账户)密码|密码)\s*[:：]$/.test(prompt) ||
      chineseUserPassword.test(prompt)) return 'password';
  return 'unknown';
}
