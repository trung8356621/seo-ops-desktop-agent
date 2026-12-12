'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { runInteractiveAuth, safeLauncherText } = require('../src/main/runtime/interactive-auth');

function child(exitCode = 0, stderr = '') {
  const proc = new EventEmitter();
  proc.stderr = new PassThrough();
  queueMicrotask(() => {
    if (stderr) proc.stderr.write(stderr);
    proc.stderr.end();
    proc.emit('exit', exitCode, null);
  });
  return proc;
}

test('Windows auth uses hidden PowerShell controller + Start-Process for a real visible console', async () => {
  let call;
  await runInteractiveAuth({
    command: 'C:\\Tools\\opencode.exe', args: ['auth', 'login'], displayCommand: 'opencode',
    cwd: 'C:\\Work', env: { PATH: 'C:\\Windows' },
  }, {
    platform: 'win32', systemRoot: 'C:\\Windows',
    spawnImpl(command, args, options) { call = { command, args, options }; return child(0); },
  });
  assert.equal(call.command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.deepEqual(call.args.slice(0, 3), ['-NoLogo', '-NoProfile', '-NonInteractive']);
  assert.equal(call.options.windowsHide, true, 'only the controller is hidden; Start-Process owns the visible console');
  const script = Buffer.from(call.args.at(-1), 'base64').toString('utf16le');
  assert.match(script, /Start-Process/);
  assert.match(script, /-WindowStyle Normal/);
  assert.match(script, /-Wait -PassThru/);
  assert.match(script, /opencode\.exe/);
  assert.match(script, /'auth', 'login'/);
});

test('non-zero auth gives exact official command and no credential-like launcher text', async () => {
  await assert.rejects(runInteractiveAuth({
    command: 'C:\\Tools\\opencode.exe', args: ['auth', 'login'], displayCommand: 'opencode',
  }, {
    platform: 'win32', systemRoot: 'C:\\Windows',
    spawnImpl() { return child(1, 'token=private-value\nlauncher failed'); },
  }), (err) => {
    assert.equal(err.kind, 'auth_required');
    assert.match(err.message, /opencode auth login/);
    assert.match(err.message, /URL\/code/);
    assert.doesNotMatch(err.message, /private-value/);
    return true;
  });
  assert.equal(safeLauncherText('password=hunter2'), 'password=[redacted]');
});

test('safeLauncherText drops PowerShell CLIXML progress noise but keeps real errors', () => {
  const progress = '#< CLIXML <Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><Obj S="progress" RefId="0"><TN RefId="0"></TN></Obj></Objs>';
  assert.equal(safeLauncherText(progress), '');
  assert.equal(safeLauncherText(progress.slice(12)), '', 'tail-truncated CLIXML is still noise');
  assert.match(safeLauncherText('#< CLIXML <Objs Version="1.1.0.1"><S S="Error">Start-Process : file not found</S></Objs>'), /file not found/);
  assert.equal(safeLauncherText('Start-Process : This command cannot be run'), 'Start-Process : This command cannot be run');
});
