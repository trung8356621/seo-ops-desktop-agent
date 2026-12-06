'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { AcpProxyConnection } = require('./acp/acp-proxy');
const { resolveAgyBinary, readVersion, agyAcpArgs } = require('./runtime/process-manager');
const { prepareAgyEnvironment } = require('./runtime/agy-environment');
const { filteredEnv } = require('./runtime/env');
const { STATUS, securityGate, applyRiskAcceptance } = require('./provider-status');

const CLIENT_INFO = { name: 'seo-ops-desktop-agent', title: 'SEO-OPS Desktop Agent', version: '0.2.0' };

/** Local diagnostics: capabilities, tool-call titles and permission decisions. Never prompts, answers or keys. */
function traceTo(runtimeDir) {
  return (entry) => {
    try {
      fs.mkdirSync(runtimeDir, { recursive: true });
      fs.appendFileSync(path.join(runtimeDir, 'acp-trace.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
    } catch { /* diagnostics only */ }
  };
}

/** Finds an executable on PATH without running it (used only to report "installed" for planned providers). */
function onPath(names, env = process.env, platform = process.platform) {
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of exts) {
        const candidate = path.join(dir, name + ext);
        try { if (fs.statSync(candidate).isFile()) return candidate; } catch { /* next */ }
      }
    }
  }
  return null;
}

/**
 * Antigravity security record. Live decoy tests 2026-12-04/05 (Windows 10 19045, agy 1.5.24): agy read files
 * outside the workspace and a workspace .env without session/request_permission, with the dedicated environment,
 * allowNonWorkspaceAccess=false and permissions.ask read_file(*) all in force (B-18, D-31, D-32). No platform has
 * passed the decoy test, so the adapter is kept but cannot be started.
 */
const AGY_SECURITY = Object.freeze({
  verifiedPlatforms: [],
  findings: {
    'win32-10': 'SECURITY_BLOCKED: trên Windows 10, agy 1.5.24 đọc file ngoài workspace và .env mà không xin quyền (B-18, D-32); không có sandbox hệ điều hành.',
    default: 'SECURITY_BLOCKED: chưa đạt kiểm thử decoy đọc file trên nền tảng này.',
  },
  // Known limitations the user may accept for personal testing (B-17, B-18). Not a release approval.
  findingIds: {
    'win32-10': 'agy-1.5.24-win32-10-B17-B18',
    default: 'agy-unverified-filesystem',
  },
});

/**
 * Provider registry. Every entry reports a real availability status; only usable statuses can run.
 * - kind `local`: SEO-OPS data only. The Output Layer presents routed data; no model is called.
 * - kind `acp`: native runtime over ACP (@agentclientprotocol/sdk), user's own subscription.
 * - kind `planned`: registered for discovery only, blocked until policy and security conditions are met.
 */
function buildProviders({ settings, runtimeDir, devMock = process.env.DESKTOP_AGENT_DEV_MOCK === '1', platform = process.platform, release, env = process.env }) {
  const providers = [];

  providers.push({
    id: 'seo-ops-data',
    kind: 'local',
    label: 'SEO-OPS dữ liệu (không dùng model)',
    billing: 'Không gọi model nào. Desktop hiển thị dữ liệu SEO-OPS đã định tuyến; câu cần phân tích cần một native provider.',
    async availability() { return { status: STATUS.AVAILABLE, version: 'output-layer' }; },
  });

  providers.push({
    id: 'google-antigravity',
    kind: 'acp',
    label: 'Google Antigravity (agy acp)',
    billing: 'Tài khoản Google của bạn, đăng nhập trong agy (Free/Pro/Ultra). Không dùng API trả phí.',
    async detect() {
      const binary = resolveAgyBinary(settings().agyPath);
      if (!binary) return { available: false, reason: 'agy_not_installed' };
      return { available: true, binary, version: await readVersion(binary) };
    },
    async availability() {
      const d = await this.detect();
      if (!d.available) return { status: STATUS.NOT_INSTALLED, reason: 'Chưa cài Antigravity CLI (agy).' };
      const gate = applyRiskAcceptance(securityGate(AGY_SECURITY, platform, release), (settings().riskAcceptance || {})['google-antigravity']);
      if (gate) return { ...gate, version: d.version };
      return { status: STATUS.INSTALLED, version: d.version };
    },
    connect(detected, policy) {
      const s = settings();
      const environment = prepareAgyEnvironment(runtimeDir);
      const cwd = path.join(runtimeDir, 'agy-home');
      fs.mkdirSync(cwd, { recursive: true });
      return new AcpProxyConnection({
        clientInfo: CLIENT_INFO,
        policy,
        trace: traceTo(runtimeDir),
        runtime: {
          command: detected.binary,
          args: agyAcpArgs({ sandbox: s.sandbox, logFile: path.join(runtimeDir, 'agy-acp.log'), environment }),
          cwd,
          env: filteredEnv(),
        },
      });
    },
  });

  // Planned native providers: upstream ACP adapters (library first, see T3-Code-Research), no own OAuth.
  providers.push(planned('anthropic-claude-code', 'Claude Code (planned)', ['claude'],
    'POLICY_BLOCKED: cần chủ sản phẩm chấp nhận Commercial ToS của Anthropic và có câu trả lời cho các câu hỏi chính sách (B-03); sau đó phải qua kiểm thử decoy bảo mật.', env, platform));
  providers.push(planned('openai-codex', 'OpenAI Codex (planned)', ['codex'],
    'POLICY_BLOCKED: đăng nhập ChatGPT cho ứng dụng thương mại/đóng chưa được OpenAI chấp thuận (B-01, B-02); sau đó phải qua kiểm thử decoy bảo mật.', env, platform));

  if (devMock) {
    providers.push({
      id: 'mock-acp',
      kind: 'acp',
      label: 'Mock ACP (dev — không phải AI thật)',
      billing: 'Không có (giả lập).',
      async detect() { return { available: true, binary: process.execPath, version: 'mock' }; },
      async availability() { return { status: STATUS.AVAILABLE, version: 'mock' }; },
      connect(_detected, policy) {
        return new AcpProxyConnection({
          clientInfo: CLIENT_INFO,
          policy,
          ...(Number(process.env.DESKTOP_AGENT_TEST_ACP_PROMPT_TIMEOUT_MS) > 0
            ? { promptTimeoutMs: Number(process.env.DESKTOP_AGENT_TEST_ACP_PROMPT_TIMEOUT_MS) } : {}),
          runtime: {
            command: process.execPath,
            args: [path.join(__dirname, '..', '..', 'test', 'mock-acp-agent.js')],
            cwd: process.cwd(),
            env: { ...filteredEnv(), ELECTRON_RUN_AS_NODE: '1' },
          },
        });
      },
    });
  }
  return providers;
}

function planned(id, label, binaries, reason, env, platform) {
  return {
    id,
    kind: 'planned',
    label,
    billing: 'Gói đăng ký của người dùng (khi được phép). Không dùng API trả phí.',
    async availability() {
      const binary = onPath(binaries, env, platform);
      return { status: STATUS.POLICY_BLOCKED, reason, installed: !!binary };
    },
  };
}

module.exports = { buildProviders, CLIENT_INFO, AGY_SECURITY, onPath };
