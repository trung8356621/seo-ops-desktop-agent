'use strict';

/**
 * Claude Code sign-in for the "AI Providers" settings (Owner decision 2026-12-23, personal use). The official CLI owns the
 * whole flow and its credential; this adapter only starts `claude auth login`, reads `auth status` and logs out.
 * Replaces Core's detection-only adapter, which stays policy-blocked for other applications.
 */
const core = require('@trung8356621/native-agent-core/src/auth/states');
const { NativeAgentError } = require('@trung8356621/native-agent-core/src/auth/errors');
const { installationView, statusCommand, onPath } = require('@trung8356621/native-agent-core/src/auth/adapters/common');
const { readVersion } = require('../runtime/process-manager');
const { claudeEnvironment, resolveClaudeBinary } = require('../acp/claude-cli');

const { AUTHENTICATION, SUPPORT, AUTH_SCOPE, LOGOUT_SCOPE, AVAILABILITY } = core;
const PROVIDER_ID = 'anthropic-claude-code';
const ALLOWED_HOSTS = ['claude.ai', 'claude.com', '.claude.com', 'console.anthropic.com'];
const TESTED = ['2.1.355', '2.1.357'];
const NO = Object.freeze({ available: false, auth: 'none', note: 'Chỉ chạy tác vụ tách riêng, không có công cụ.' });

function claudeCodeAuthAdapter({ env = process.env, resolve = () => resolveClaudeBinary({ onPath, env }) } = {}) {
  const childEnv = { ...claudeEnvironment(env), NO_COLOR: '1' };
  const need = () => {
    const bin = resolve();
    if (!bin) throw new NativeAgentError('not_installed', 'Claude Code was not found.');
    return bin;
  };
  return {
    providerId: PROVIDER_ID,
    displayName: 'Claude Code',
    scope: AUTH_SCOPE.GLOBAL,
    allowedHosts: ALLOWED_HOSTS,
    testedVersions: TESTED,
    minVersion: null,
    executionModes: { normal: { available: true, auth: 'personal', note: 'Tác vụ tách riêng, tắt mọi công cụ.' }, restricted: NO, skillPorting: NO, anonymous: NO },
    capabilities: {
      detection: SUPPORT.VERIFIED, version: SUPPORT.VERIFIED, statusCheck: SUPPORT.VERIFIED, accountInfo: SUPPORT.UNSUPPORTED,
      browserLogin: SUPPORT.SUPPORTED_UNVERIFIED, deviceCode: SUPPORT.UNSUPPORTED, accountSelection: SUPPORT.REQUIRES_USER,
      accountSwitch: SUPPORT.REQUIRES_USER, logout: SUPPORT.SUPPORTED_UNVERIFIED, cancel: SUPPORT.SUPPORTED_UNVERIFIED,
      headless: SUPPORT.UNSUPPORTED, models: SUPPORT.UNSUPPORTED, usage: SUPPORT.UNSUPPORTED,
    },
    notes: ['Uses the sign-in of the Claude Code CLI on this computer (subscription only).'],
    async detect() {
      const bin = resolve();
      return installationView({ binary: bin, rawVersion: bin ? await readVersion(bin) : null, testedVersions: TESTED });
    },
    methods(status) {
      const out = [];
      if (status && status.status === AUTHENTICATION.AUTHENTICATED) out.push({ id: 'existing-session', kind: 'existing_session', label: 'Dùng đăng nhập Claude hiện có', support: SUPPORT.VERIFIED, scope: AUTH_SCOPE.GLOBAL });
      out.push({ id: 'claude-browser', kind: 'browser', label: 'Tiếp tục trong trình duyệt (Claude)', support: SUPPORT.SUPPORTED_UNVERIFIED, scope: AUTH_SCOPE.GLOBAL, browser: 'opened_by_provider' });
      return out;
    },
    async status(ctx) {
      const bin = resolve();
      if (!bin) return { status: AUTHENTICATION.UNKNOWN, detail: 'not_installed' };
      const r = await statusCommand(ctx, bin, ['auth', 'status'], { env: childEnv });
      let s = null;
      try { s = JSON.parse(r.lines.join('\n')); } catch { /* reported below */ }
      if (r.outcome !== 'exited' || !s) return { status: AUTHENTICATION.UNKNOWN, detail: r.outcome };
      if (s.loggedIn !== true) return { status: AUTHENTICATION.UNAUTHENTICATED };
      if (s.authMethod !== 'claude.ai') return { status: AUTHENTICATION.UNAUTHENTICATED, detail: 'not_a_subscription_sign_in' };
      return { status: AUTHENTICATION.AUTHENTICATED, method: 'claude.ai' };
    },
    async login(ctx, methodId) {
      if (methodId === 'existing-session') return { confirmedBy: 'status' };
      if (methodId !== 'claude-browser') throw new NativeAgentError('unsupported', `Unsupported sign-in method: ${methodId}`);
      let announced = false;
      const handle = ctx.runHidden({
        command: need(), args: ['auth', 'login', '--claudeai'], env: childEnv, timeoutMs: ctx.timeoutMs, purpose: 'login',
        onLine: (raw) => {
          const link = /(https:\/\/[^\s)]+)/.exec(raw);
          if (!link || announced) return;
          announced = true;
          ctx.browserUrl(link[1], { opened: 'provider' });
          ctx.emit('auth.waiting', { phase: 'browser' });
        },
      });
      ctx.onCancel(() => handle.cancel());
      const r = await handle.done;
      if (r.outcome === 'cancelled') throw new NativeAgentError('cancelled', 'Sign-in was cancelled.');
      if (r.outcome === 'timeout') throw new NativeAgentError('timeout', 'Sign-in was not completed in time.');
      if (r.error) throw r.error;
      if (r.code !== 0) throw new NativeAgentError('auth_required', `Claude sign-in did not complete (exit ${r.code}).`);
      return { confirmedBy: 'status' };
    },
    async logout(ctx, { scope }) {
      if (scope === LOGOUT_SCOPE.REVOKE) throw new NativeAgentError('unsupported', 'Revoke access in your Claude account settings.');
      const r = await statusCommand(ctx, need(), ['auth', 'logout'], { env: childEnv, timeoutMs: 30000 });
      if (r.outcome !== 'exited') throw new NativeAgentError('provider_error', `claude auth logout did not complete (${r.outcome}).`);
      return { scope: LOGOUT_SCOPE.GLOBAL, changed: r.code === 0 };
    },
    async models() { return null; },
    async usage() { return { supported: false, availability: AVAILABILITY.UNKNOWN, groups: [] }; },
  };
}

module.exports = { claudeCodeAuthAdapter };
