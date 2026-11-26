import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyAuthPrompt } from '../lib/auth-prompts.js';

test('explicit current server-password prompts are recognized, including OpenSSH PAM prefix', () => {
  for (const prompt of [
    'Password: ', 'password：', ' Password : ', 'Password for researcher:',
    "researcher@login.example.test's password: ", 'researcher@host’s password:',
    '(researcher@login.example.test) Password: ', '(root@[2001:db8::1]) Password:',
    'Enter password:', 'Please enter your password:',
    '密码：', '请输入密码： ', '登录密码：', '用户密码:', 'researcher的密码：',
  ]) assert.equal(classifyAuthPrompt(prompt), 'password', prompt);
});

test('OTP labels remain manual even when they contain the word password', () => {
  for (const prompt of [
    'OTP:', 'TOTP code: ', 'HOTP token:', 'Passcode:', 'Token:',
    'Verification code: ', 'Authentication code:', 'Security code:',
    'One-time password:', 'One time password:', 'Dynamic password:',
    'Enter your OTP:', 'Please enter verification code:', 'OTP for researcher:',
    '(researcher@login.example.test) Verification code: ',
    '验证码：', '动态密码：', '请输入动态口令：', '一次性密钥：',
  ]) assert.equal(classifyAuthPrompt(prompt), 'otp', prompt);
});

test('SSH host trust confirmation is distinct from authentication secrets', () => {
  for (const prompt of [
    'Are you sure you want to continue connecting (yes/no/[fingerprint])? ',
    'Are you sure you want to continue connecting (yes/no)?',
    "The authenticity of host 'host' can't be established.\r\nED25519 key fingerprint is SHA256:public.\r\nAre you sure you want to continue connecting (yes/no/[fingerprint])? ",
  ]) assert.equal(classifyAuthPrompt(prompt), 'host_confirmation');
});

test('unqualified Chinese passcode labels stay manual because they may request an OTP', () => {
  for (const prompt of [
    '口令:', '口令：', '请输入口令:', '请提供口令：', 'researcher的口令:',
    '(researcher@login.example.test) 口令:',
  ]) assert.equal(classifyAuthPrompt(prompt), 'unknown', prompt);
});

test('only the final unfinished line matters across challenges and carriage-return rewrites', () => {
  assert.equal(classifyAuthPrompt('Welcome\r\nPassword: '), 'password');
  assert.equal(classifyAuthPrompt('OTP:\r\nPassword: '), 'password');
  assert.equal(classifyAuthPrompt('Password:\r\nVerification code: '), 'otp');
  assert.equal(classifyAuthPrompt('Password: \rNew password: '), 'unknown');
  assert.equal(classifyAuthPrompt('Password: \r\n'), null);
  assert.equal(classifyAuthPrompt('Password: \nWelcome to this server.'), 'unknown');
  assert.equal(classifyAuthPrompt('Password:\n\n'), null);
  assert.equal(classifyAuthPrompt('Password:\r'), null);
});

test('ANSI wrappers are stripped but partial terminal controls or incomplete prompts stay manual', () => {
  assert.equal(classifyAuthPrompt('\x1b[32mPassword:\x1b[0m '), 'password');
  assert.equal(classifyAuthPrompt('\x1b]0;remote login\x07Password: '), 'password');
  assert.equal(classifyAuthPrompt('\x1b]0;remote login\x1b\\Password: '), 'password');
  assert.equal(classifyAuthPrompt('Pass'), 'unknown');
  assert.equal(classifyAuthPrompt('Password'), 'unknown');
  assert.equal(classifyAuthPrompt('Password:\x1b['), 'unknown');
  assert.equal(classifyAuthPrompt('Password:\x1b]0;unfinished'), 'unknown');
  assert.equal(classifyAuthPrompt('\x1b]0;unfinished title\nPassword:'), 'unknown');
  assert.equal(classifyAuthPrompt('\x1b[\nPassword:'), 'unknown');
  assert.equal(classifyAuthPrompt('Pass\bword:'), 'unknown');
  assert.equal(classifyAuthPrompt('Pass' + 'word: '), 'password');
});

test('banners, quoted examples, key passphrases and mixed authentication prompts are not autofilled', () => {
  for (const prompt of [
    'Welcome; enter Password:', 'The following example is Password:',
    'Example: researcher@host\'s password:', '"Password:"', "'Password:'", '`Password:`',
    'Password: do not type a response', 'Password entry is disabled:',
    'Enter passphrase for key "/home/user/.ssh/id_ed25519":', 'Passphrase:',
    'Password + OTP:', 'Password and OTP:', 'Password/Token:', 'Password (verification code):',
    '密码和动态口令：', '密码+OTP：', '请输入组合密码和动态密钥：',
    'New password:', 'Current password:', 'Retype password:', '输入新密码：',
    '(example) Password:', 'Password for "quoted user":', 'Prompt says "Password:"',
  ]) assert.equal(classifyAuthPrompt(prompt), 'unknown', prompt);
});

test('empty or excessive inputs do not invent an authentication prompt', () => {
  for (const prompt of ['', '\r\n', ' \t', null, undefined]) assert.equal(classifyAuthPrompt(prompt), null);
  assert.equal(classifyAuthPrompt('x'.repeat(641) + 'Password:'), 'unknown');
  assert.equal(classifyAuthPrompt('x'.repeat(65537)), 'unknown');
});
