'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { AcpConnection } = require('./acp-client');

let connection = null;
let configuration = null;
let policy = { autoAllowSeoTools: false };

process.on('message', async (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'configure') {
    configuration = message;
    policy = message.policy || policy;
    return;
  }
  if (message.policy) policy = message.policy;
  if (message.type === 'notify') {
    invoke(message.method, message.args || []).catch(() => {});
    return;
  }
  if (message.type !== 'request') return;
  try {
    const value = await invoke(message.method, message.args || []);
    send({ type: 'response', id: message.id, ok: true, value });
  } catch (error) {
    send({ type: 'response', id: message.id, ok: false, error: serializeError(error) });
  }
});

async function invoke(method, args) {
  if (method === 'start') {
    if (!configuration) throw tagged('offline', 'ACP proxy is not configured.');
    if (!connection) connection = createConnection(configuration);
    return connection.start();
  }
  if (!connection) throw tagged('offline', 'ACP proxy is not started.');
  if (method === 'stop') { connection.stop(); return true; }
  if (!['newSession', 'openSession', 'prompt', 'cancel', 'prepareSessionContext', 'resolvePermission', 'setConfigOption', 'sessionConfigOptions', 'authenticate'].includes(method)) {
    throw tagged('unsupported', `Unsupported ACP proxy method: ${method}`);
  }
  return connection[method](...args);
}

function createConnection(config) {
  const runtime = config.runtime || {};
  const conn = new AcpConnection({
    clientInfo: config.clientInfo,
    policy: () => policy,
    // The parent applies the init/transport deadlines. A reasoning turn has no deadline (the provider owns it);
    // an orphaned proxy exits on IPC disconnect.
    initTimeoutMs: 86400000,
    promptTimeoutMs: 0,
    trace: (entry) => send({ type: 'trace', entry }),
    spawn: () => spawn(runtime.command, runtime.args || [], {
      cwd: runtime.cwd,
      env: runtime.env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    }),
  });
  conn.on('session-event', (sessionId, event) => send({ type: 'session-event', sessionId, event }));
  conn.on('exit', (detail) => send({ type: 'provider-exit', detail }));
  return conn;
}

function serializeError(error) {
  return { kind: error && error.kind || 'provider_error', message: error && error.message || 'ACP proxy failed.', code: error && error.code };
}

function tagged(kind, message) {
  const error = new Error(message);
  error.kind = kind;
  return error;
}

function send(message) {
  if (process.connected) {
    try { process.send(message); } catch { /* parent exited */ }
  }
}

function shutdown() {
  // Parent gone (Electron closed or killed): the provider tree must not outlive it. stop() only schedules a kill
  // that process.exit would cancel, and Windows never kills children with their parent — kill the tree now.
  const pid = connection && connection.child ? connection.child.pid : null;
  try { connection && connection.stop(); } catch {}
  if (pid) {
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
      else process.kill(pid, 'SIGKILL');
    } catch { /* already exited */ }
  }
  process.exit(0);
}
process.on('disconnect', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
