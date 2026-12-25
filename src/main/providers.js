'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { AcpProxyConnection } = require('./acp/acp-proxy');
const { createSecuredOpenCodeConnection } = require('./acp/secured-opencode');
const { ClaudeCliConnection, claudeEnvironment, resolveClaudeBinary } = require('./acp/claude-cli');
const {
  resolveAgyBinary, readVersion, agyAcpArgs,
  resolveCodexBinary, resolveCodexAcpEntry, resolveBundledCodexNative,
  resolveOpencodeBinary,
} = require('./runtime/process-manager');
const { prepareAgyEnvironment } = require('./runtime/agy-environment');
const { filteredEnv } = require('./runtime/env');
const { DeepSeekApiConnection, createDeepSeekAuthorize } = require('./acp/deepseek-api');
const { DeepSeekHarnessConnection, detectHarness } = require('@trung8356621/native-agent-core/src/providers/deepseek-harness');
const { STATUS, securityGate, applyRiskAcceptance } = require('./provider-status');

const CLIENT_INFO = { name: 'seo-ops-desktop-agent', title: 'SEO-OPS Desktop Agent', version: '0.2.0' };

/** Official Codex ACP ChatGPT auth method id (`api-key` / gateway are never selected). */
const CODEX_CHATGPT_AUTH = 'chat-gpt';

/** Official OpenCode ACP auth method id (optional — free models work without login). */
const OPENCODE_LOGIN_AUTH = 'opencode-login';

/** Local diagnostics: capabilities, tool-call titles and permission decisions. Never prompts, answers or keys. */
function traceTo(runtimeDir) {
  return (entry) => {
    try {
      fs.mkdirSync(runtimeDir, { recursive: true });
      fs.appendFileSync(path.join(runtimeDir, 'acp-trace.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
    } catch { /* diagnostics only */ }
  };
}

function openCodeEnvironment(sourceEnv = process.env) {
  const envOut = { ...filteredEnv(sourceEnv) };
  for (const k of [
    'OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN',
    'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY',
    'MISTRAL_API_KEY', 'XAI_API_KEY', 'DEEPSEEK_API_KEY', 'TOGETHER_API_KEY',
    'OPENCODE_API_KEY',
  ]) delete envOut[k];
  return envOut;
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
 * Codex ACP adapter — filesystem isolation not decoy-verified yet. Owner may opt in for personal ChatGPT
 * subscription testing (same pattern as Antigravity). Not a customer-release approval.
 */
const CODEX_SECURITY = Object.freeze({
  verifiedPlatforms: [],
  findings: {
    default: 'SECURITY_BLOCKED: Codex ACP chưa qua kiểm thử decoy đọc file trên nền tảng này; chỉ bật cho thử nghiệm cá nhân với tài khoản ChatGPT của bạn.',
  },
  findingIds: {
    default: 'codex-acp-unverified-filesystem',
  },
});

/**
 * OpenCode ACP — filesystem isolation not decoy-verified yet. Owner may opt in for personal
 * free-model / OpenCode-login testing. Not a customer-release approval.
 */
const OPENCODE_SECURITY = Object.freeze({
  verifiedPlatforms: [],
  findings: {
    default: 'SECURITY_BLOCKED: OpenCode ACP chưa qua kiểm thử decoy đọc file trên nền tảng này; chỉ bật cho thử nghiệm cá nhân (ưu tiên model miễn phí).',
  },
  findingIds: {
    default: 'opencode-acp-unverified-filesystem',
  },
});

/** DeepSeek Harness (ACP) — Owner decision 2026-12-23: DEV trial. No tools (disabled and blocked by Core's gateway), no OS sandbox. */
const DEEPSEEK_HARNESS_SECURITY = Object.freeze({
  verifiedPlatforms: [],
  findings: {
    default: 'SECURITY_BLOCKED: DeepSeek Harness là bản xem trước, chưa có sandbox hệ điều hành. Mọi công cụ bị tắt và bị cổng nội bộ chặn; chỉ bật cho thử nghiệm DEV cá nhân.',
  },
  findingIds: { default: 'deepseek-harness-dev-preview-no-os-sandbox' },
});

/** Tasks of one workspace that share a Harness session before a new one starts. */
const HARNESS_REUSE_TURNS = 5;

/** Shown in Settings when free OpenCode models may retain or train on prompts. */
const OPENCODE_FREE_DATA_WARNING =
  'Một số model miễn phí OpenCode có thể lưu hoặc dùng dữ liệu để cải thiện dịch vụ (tùy model). Không gửi secret/workspace ngoài phạm vi SEO-OPS.';

/**
 * Provider registry. Every entry reports a real availability status; only usable statuses can run.
 * - kind `local`: SEO-OPS data only. The Output Layer presents routed data; no model is called.
 * - kind `acp`: native runtime over ACP (@agentclientprotocol/sdk), user's own subscription.
 * - kind `planned`: registered for discovery only, blocked until policy and security conditions are met.
 */
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Binary for the interactive ChatGPT login. A native executable gets its own visible console on Windows;
 * npm `.cmd` shims are replaced by the bundled native Codex so the login never depends on PATH/cmd.exe.
 */
function codexLoginBinary(detected, { resolveNative = resolveBundledCodexNative } = {}) {
  const configured = detected && detected.codex;
  if (configured && !/\.(cmd|bat|ps1)$/i.test(configured)) return configured;
  return resolveNative() || configured || null;
}

function buildProviders({ settings, deepseek = null, runtimeDir, currentUser = () => null, workspaceRoot = path.join(path.dirname(runtimeDir), 'workspaces'), devMock = process.env.DESKTOP_AGENT_DEV_MOCK === '1', platform = process.platform, release, env = process.env }) {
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
    // agy >= 1.5.30 honors permissions.ask read_file(*) (B-18 fixed upstream): every workspace read becomes
    // session/request_permission, which the read-only policy rejects, so the agent gets no input and answers empty
    // (KF V6 live 2026-12-13: 0/37, "thiếu khối manager-task"). Isolated task inputs are therefore attached as ACP
    // embedded resources read by the app, as for Codex. Permission policy unchanged; agy advertises embeddedContext.
    taskInputs: 'embedded',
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

  // Claude Code — Owner decision 2026-12-23 (B-03): personal use only, the official CLI with the Owner's own
  // subscription sign-in. No Agent SDK or ACP adapter, no API key, no token handled by this app. Every turn runs without
  // tools, so there is no file, shell or MCP access to gate; the CLI must confirm that before an answer counts.
  providers.push({
    id: 'anthropic-claude-code',
    kind: 'acp',
    label: 'Claude Code (gói cá nhân)',
    billing: 'Gói Claude cá nhân, đăng nhập chính thức qua Claude Code. Không dùng API Key, tự dừng trước phần extra usage tính phí. Chỉ chạy tác vụ tách riêng (viết bài, Từ khóa, Tag…), không có công cụ.',
    preferredAuthMethodId: 'claude-ai',
    authLabel: 'Tài khoản Claude',
    preferInteractiveAuth: true,
    isolatedTasksOnly: true,
    taskInputs: 'embedded',
    terminalAuth(detected) {
      return { command: detected.binary, args: ['auth', 'login', '--claudeai'], displayCommand: 'claude auth login', env: claudeEnvironment(env) };
    },
    async detect() {
      const binary = resolveClaudeBinary({ onPath, env, platform });
      if (!binary) return { available: false, reason: 'claude_not_installed' };
      return { available: true, binary, version: await readVersion(binary) };
    },
    async availability() {
      const d = await this.detect();
      if (!d.available) return { status: STATUS.NOT_INSTALLED, reason: 'Chưa cài Claude Code (claude).' };
      return { status: STATUS.INSTALLED, version: d.version, installed: true };
    },
    connect(detected) {
      return new ClaudeCliConnection({ binary: detected.binary, workDir: path.join(runtimeDir, 'claude-cli'), env, trace: traceTo(runtimeDir) });
    },
  });

  // DeepSeek API — Owner decision 2026-12-23: paid per token within a budget. Tasks that need no Agent only: no tools.
  providers.push({
    id: 'deepseek-api',
    kind: 'acp',
    label: 'DeepSeek API (trả theo token)',
    billing: 'Trừ vào số dư DeepSeek của bạn, dừng trước khi vượt ngân sách trong Settings. Chỉ chạy tác vụ tách riêng (Từ khóa, Tag…), không có công cụ. Dữ liệu tác vụ được gửi tới DeepSeek.',
    isolatedTasksOnly: true,
    taskInputs: 'embedded',
    async detect() { return { available: true, version: null }; },
    async availability() {
      if (!deepseek || !deepseek.hasKey()) return { status: STATUS.AUTH_REQUIRED, reason: 'Chưa có API key DeepSeek. Nhập key trong Settings → DeepSeek API.' };
      const b = deepseek.budget.view();
      if (!(b.budgetUsd > 0)) return { status: STATUS.AUTH_REQUIRED, reason: 'Chưa đặt ngân sách DeepSeek trong Settings.' };
      return { status: STATUS.AVAILABLE };
    },
    connect() { return new DeepSeekApiConnection({ getKey: () => deepseek.getKey(), budget: deepseek.budget, trace: traceTo(runtimeDir) }); },
  });

  if (deepseek) providers.push({
    id: 'deepseek-harness',
    kind: 'acp',
    label: 'DeepSeek Harness (thử nghiệm)',
    billing: 'Dùng chung key, số dư và ngân sách với DeepSeek API. Giữ ngữ cảnh qua nhiều lượt. Chỉ chạy tác vụ tách riêng, không có công cụ.',
    isolatedTasksOnly: true,
    taskInputs: 'embedded',
    detect: () => detectHarness({ platform }),
    async availability() {
      const d = await this.detect();
      if (!d.available) return { status: STATUS.NOT_INSTALLED, reason: 'Chưa cài DeepSeek Harness.' };
      const gate = applyRiskAcceptance(securityGate(DEEPSEEK_HARNESS_SECURITY, platform, release), (settings().riskAcceptance || {})['deepseek-harness']);
      if (gate && gate.status === STATUS.SECURITY_BLOCKED) return { ...gate, version: d.version, installed: true };
      if (!deepseek.hasKey() || !(deepseek.budget.view().budgetUsd > 0)) return { status: STATUS.AUTH_REQUIRED, reason: 'Cần API key và ngân sách DeepSeek trong Settings.', version: d.version, installed: true };
      return { ...(gate || { status: STATUS.INSTALLED }), version: d.version, installed: true };
    },
    connect(detected, policy) {
      return new DeepSeekHarnessConnection({
        clientInfo: CLIENT_INFO, policy, trace: traceTo(runtimeDir), detected, runtimeDir, env, reuseTurns: HARNESS_REUSE_TURNS,
        authorize: createDeepSeekAuthorize({ getKey: () => deepseek.getKey(), budget: deepseek.budget }),
      });
    },
  });

  // OpenAI Codex — Owner-approved personal ChatGPT path (2026-12-10). ACP adapter + ChatGPT login only.
  // Model/thinking reuse settings.providerModels['openai-codex'] via ACP configOptions (no hardcoded catalog).
  providers.push({
    id: 'openai-codex',
    kind: 'acp',
    label: 'OpenAI Codex (ChatGPT)',
    billing: 'Tài khoản ChatGPT cá nhân (subscription quota). Đăng nhập chính thức qua Codex — không dùng OpenAI API Key, không paid fallback.',
    preferredAuthMethodId: CODEX_CHATGPT_AUTH,
    preferInteractiveAuth: true,
    // Codex reads files only via shell (rejected by the read-only policy → Codex cancels the turn). Isolated task
    // inputs are therefore attached as ACP embedded resources read by the app (acp/embedded-inputs.js). No shell.
    taskInputs: 'embedded',
    authLabel: 'ChatGPT',
    /**
     * Official `codex login` (browser ChatGPT OAuth, callback listener 127.0.0.1:1455 lives inside this process).
     * Writes credentials into the Desktop-owned CODEX_HOME that connect() hands to the ACP runtime, so the
     * login profile and the ACP session profile are always the same — and never the Codex desktop app's
     * ~/.codex (two apps refreshing one ChatGPT token invalidate each other's session).
     */
    terminalAuth(detected) {
      const codexHome = ensureDir(path.join(runtimeDir, 'codex-profile'));
      const envOut = { ...filteredEnv(env), CODEX_HOME: codexHome };
      delete envOut.CODEX_API_KEY;
      delete envOut.OPENAI_API_KEY;
      const command = codexLoginBinary(detected);
      if (!command) {
        const err = new Error('Không tìm thấy Codex CLI (codex.exe) để đăng nhập ChatGPT. Cài lại dependency Desktop hoặc chỉ định đường dẫn codex.');
        err.kind = 'not_installed';
        throw err;
      }
      return { command, args: ['login'], displayCommand: 'codex login', cwd: codexHome, env: envOut };
    },
    async detect() {
      const adapter = resolveCodexAcpEntry();
      if (!adapter) return { available: false, reason: 'codex_acp_missing' };
      const s = settings();
      const codex = resolveCodexBinary(s.codexPath, { env, platform });
      const version = codex ? await readVersion(codex) : `codex-acp@${readPkgVersion('@agentclientprotocol/codex-acp') || 'bundled'}`;
      return { available: true, adapter, codex, version };
    },
    async availability() {
      const d = await this.detect();
      if (!d.available) {
        return { status: STATUS.NOT_INSTALLED, reason: 'Thiếu @agentclientprotocol/codex-acp (cài dependency Desktop).' };
      }
      const gate = applyRiskAcceptance(
        securityGate(CODEX_SECURITY, platform, release),
        (settings().riskAcceptance || {})['openai-codex'],
      );
      if (gate) return { ...gate, version: d.version, installed: true };
      return { status: STATUS.INSTALLED, version: d.version, installed: true };
    },
    connect(detected, policy) {
      const cwd = path.join(runtimeDir, 'codex-home');
      const logs = path.join(runtimeDir, 'codex-logs');
      fs.mkdirSync(cwd, { recursive: true });
      fs.mkdirSync(logs, { recursive: true });
      const envOut = {
        ...filteredEnv(),
        ELECTRON_RUN_AS_NODE: '1',
        // Read-only agent mode for SEO-OPS MCP (shell/write still denied by Desktop permission policy).
        INITIAL_AGENT_MODE: 'read-only',
        APP_SERVER_LOGS: logs,
        // Same Desktop-owned profile `codex login` (terminalAuth) writes to.
        CODEX_HOME: ensureDir(path.join(runtimeDir, 'codex-profile')),
      };
      // Prefer Owner's installed Codex CLI when present; otherwise the adapter uses its bundled Codex.
      if (detected.codex) envOut.CODEX_PATH = detected.codex;
      // Never enable API-key / gateway auth paths.
      delete envOut.CODEX_API_KEY;
      delete envOut.OPENAI_API_KEY;
      delete envOut.DEFAULT_AUTH_REQUEST;
      return new AcpProxyConnection({
        clientInfo: CLIENT_INFO,
        policy,
        trace: traceTo(runtimeDir),
        runtime: {
          command: process.execPath,
          args: [detected.adapter],
          cwd,
          env: envOut,
        },
      });
    },
  });

  // OpenCode ACP — Owner free-model path (2026-12-10). CLI `opencode acp`; auth optional for free catalog.
  providers.push({
    id: 'opencode',
    kind: 'acp',
    label: 'OpenCode (ACP)',
    billing: 'Chỉ model miễn phí OpenCode (không API key). Chat chạy trong job OpenCode riêng có kiểm soát quyền, không dùng phiên đăng nhập OpenCode — không tự fallback trả phí.',
    preferredAuthMethodId: OPENCODE_LOGIN_AUTH,
    authOptional: true,
    freeOnlyDefault: true,
    freeDataWarning: OPENCODE_FREE_DATA_WARNING,
    terminalAuth(detected) {
      return { command: detected.binary, args: ['auth', 'login'], displayCommand: 'opencode', env: openCodeEnvironment(env) };
    },
    async detect() {
      const s = settings();
      const binary = resolveOpencodeBinary(s.opencodePath, { env, platform });
      if (!binary) return { available: false, reason: 'opencode_not_installed' };
      return { available: true, binary, version: await readVersion(binary) };
    },
    async availability() {
      const d = await this.detect();
      if (!d.available) {
        return { status: STATUS.NOT_INSTALLED, reason: 'Chưa cài OpenCode CLI (opencode). Cài @opencode/cli hoặc binary chính thức.' };
      }
      const gate = applyRiskAcceptance(
        securityGate(OPENCODE_SECURITY, platform, release),
        (settings().riskAcceptance || {})['opencode'],
      );
      if (gate) return { ...gate, version: d.version, installed: true };
      return { status: STATUS.INSTALLED, version: d.version, installed: true };
    },
    /** Chat runs in a private, verified OpenCode job under the Core restricted profile (secured-opencode.js). */
    securedProfile: 'restricted',
    connect(detected, policy) {
      return createSecuredOpenCodeConnection({
        binary: detected.binary,
        // Never hand OpenCode another provider's paid credentials from the parent process.
        env: openCodeEnvironment(env),
        runtimeDir,
        workspaceRoot,
        policy,
        clientInfo: CLIENT_INFO,
        trace: traceTo(runtimeDir),
        currentUser,
      });
    },
  });

  if (devMock) {
    providers.push({
      id: 'mock-acp',
      kind: 'acp',
      label: 'Mock ACP (dev — không phải AI thật)',
      billing: 'Không có (giả lập).',
      preferredAuthMethodId: 'oauth-personal',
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

function readPkgVersion(name) {
  try {
    // providers.js lives in src/main → repo root is ../..
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'node_modules', ...name.split('/'), 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

module.exports = {
  buildProviders, codexLoginBinary, CLIENT_INFO, AGY_SECURITY, CODEX_SECURITY, OPENCODE_SECURITY,
  CODEX_CHATGPT_AUTH, OPENCODE_LOGIN_AUTH, OPENCODE_FREE_DATA_WARNING, onPath,
};
