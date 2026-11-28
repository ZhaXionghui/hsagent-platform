import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SYSTEM_SSH, buildMasterArgv, buildReuseArgv, buildSshEnv, chooseControlSocket, controlSocketName,
  maxControlPathBytes, normalizeNativeIdentityPath, socketDirectoryCandidates,
} from '../lib/native-ssh.js';
import { SERVER_INFO_COMMAND } from '../lib/server-info.js';

const profile = {
  id: 'native-one', connectionType: 'linux-ssh', host: 'login.example.test',
  username: 'researcher', port: 22, connectTimeoutSeconds: 15,
};
const socket = '/tmp/zxh-ssh-1000/0123456789abcdef01234567.sock';
const secret = 'synthetic-native-password';

test('control socket limits and directory choice differ for macOS and Linux', () => {
  assert.equal(maxControlPathBytes('darwin'), 103);
  assert.equal(maxControlPathBytes('linux'), 107);
  const name = controlSocketName('server', 'attempt');
  assert.match(name, /^[a-f0-9]{24}\.sock$/);
  const shortHome = '/home/alice';
  const linux = chooseControlSocket(socketDirectoryCandidates({
    platform: 'linux', uid: 1000, home: shortHome, xdgRuntimeDir: '/run/user/1000',
  }), name, maxControlPathBytes('linux'));
  assert.equal(linux.directory, '/run/user/1000/zxh-workbench/ssh');
  assert.ok(Buffer.byteLength(linux.socket) <= 107);

  const longHome = `/Users/${'n'.repeat(80)}`;
  const mac = chooseControlSocket(socketDirectoryCandidates({
    platform: 'darwin', uid: 501, home: longHome, xdgRuntimeDir: '',
  }), name, maxControlPathBytes('darwin'));
  assert.equal(mac.directory, '/tmp/zxh-ssh-501');
  assert.ok(Buffer.byteLength(mac.socket) <= 103);
  assert.equal(mac.socket.includes('%'), false);

  const spaced = chooseControlSocket(socketDirectoryCandidates({
    platform: 'darwin', uid: 501, home: '/Users/Ada Lovelace', xdgRuntimeDir: undefined,
  }), name, 103);
  assert.equal(spaced.directory, '/tmp/zxh-ssh-501');
  assert.equal(chooseControlSocket(['/tmp/ok'], 'not-a-socket', 103), null);
});

test('master and reuse argv use ControlMaster, ControlPath and ssh -S without secrets', () => {
  const master = buildMasterArgv({
    socket, profile: { ...profile, password: secret, otp: '093127', remoteCommand: 'rm -rf /' },
    identityFile: '/home/alice/.ssh/id_ed25519',
  });
  assert.equal(master[0], SYSTEM_SSH);
  assert.equal(master.includes('-M'), true);
  assert.equal(master.includes('-N'), true);
  assert.equal(master[master.indexOf('-S') + 1], socket);
  assert.equal(master.includes('ControlPersist=no'), true);
  assert.equal(master.includes(`ControlPath=${socket}`), true);
  assert.equal(master.includes('-i'), true);
  assert.equal(master.at(-1), profile.host);
  assert.equal(master.includes('wsl.exe'), false);
  assert.equal(JSON.stringify(master).includes(secret), false);
  assert.equal(JSON.stringify(master).includes('093127'), false);
  assert.equal(JSON.stringify(master).includes('rm -rf'), false);

  const check = buildReuseArgv({ socket, host: profile.host, action: 'check' });
  assert.equal(check[0], SYSTEM_SSH);
  assert.equal(check.includes('-M'), false);
  assert.equal(check[check.indexOf('-S') + 1], socket);
  assert.equal(check[check.indexOf('-O') + 1], 'check');
  assert.equal(check.includes('BatchMode=yes'), true);
  assert.equal(check.includes('NumberOfPasswordPrompts=0'), true);

  const info = buildReuseArgv({ socket, host: profile.host, action: 'exec', remoteCommand: SERVER_INFO_COMMAND });
  assert.equal(info.includes('-M'), false);
  assert.equal(info[info.indexOf('-S') + 1], socket);
  assert.equal(info.includes('ProxyCommand=false'), true);
  assert.equal(info.at(-1), SERVER_INFO_COMMAND);
  assert.equal(info.at(-2), profile.host);
});

test('ssh environment keeps the agent socket and drops askpass and other secrets', () => {
  const env = buildSshEnv({
    home: '/home/alice', user: 'alice',
    sourceEnv: {
      SSH_AUTH_SOCK: '/tmp/ssh-agent.sock', SSH_ASKPASS: '/tmp/askpass.sh', SSH_ASKPASS_REQUIRE: 'force',
      AWS_SECRET_ACCESS_KEY: secret, PASSWORD: secret, PATH: '/evil', HOME: '/tmp/wrong-home',
    },
  });
  assert.deepEqual(env, {
    HOME: '/home/alice', USER: 'alice', LOGNAME: 'alice', LANG: 'C', LC_ALL: 'C',
    SSH_ASKPASS_REQUIRE: 'never', SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
  });
  const blocked = buildSshEnv({
    home: '/home/alice', user: 'alice',
    sourceEnv: { SSH_AUTH_SOCK: '/tmp/agent with spaces.sock' },
  });
  assert.equal(Object.hasOwn(blocked, 'SSH_AUTH_SOCK'), false);
});

test('native identity paths accept ~/ and reject Windows paths and traversal', () => {
  assert.deepEqual(normalizeNativeIdentityPath('~/.ssh/id_ed25519', '/home/alice'), {
    stored: '~/.ssh/id_ed25519', path: '/home/alice/.ssh/id_ed25519',
  });
  assert.equal(normalizeNativeIdentityPath('/home/alice/My Keys/id', '/home/alice').path, '/home/alice/My Keys/id');
  assert.throws(() => normalizeNativeIdentityPath('C:\\Users\\alice\\.ssh\\id', '/home/alice'));
  assert.throws(() => normalizeNativeIdentityPath('~/.ssh/../../id', '/home/alice'));
  assert.throws(() => normalizeNativeIdentityPath('-oProxyCommand=evil', '/home/alice'));
});
