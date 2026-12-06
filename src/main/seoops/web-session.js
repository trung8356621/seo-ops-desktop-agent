'use strict';

const { BrowserWindow, session, shell } = require('electron');

/**
 * The user's own SEO-OPS web sign-in, kept in a dedicated persistent Electron partition (separate from the
 * renderer and from any browser). The app never sees or stores the password: the user types it on the
 * SEO-OPS login page; only the session cookie lives in this partition. Signing out clears the partition.
 */
const PARTITION = 'persist:seo-ops-web';

function webSession() {
  const ses = session.fromPartition(PARTITION);
  if (!ses.__seoOpsHardened) {
    ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
    ses.__seoOpsHardened = true;
  }
  return ses;
}

/** fetch bound to the SEO-OPS web session (cookies sent by Electron's network stack, not read by the app). */
function sessionFetch(url, init = {}) {
  return webSession().fetch(url, { ...init, credentials: 'include' });
}

/** Laravel CSRF: the XSRF-TOKEN cookie value goes back as the X-XSRF-TOKEN header. */
function csrfTokenFor(baseUrl) {
  return async () => {
    const cookies = await webSession().cookies.get({ url: baseUrl(), name: 'XSRF-TOKEN' });
    return cookies.length ? decodeURIComponent(cookies[0].value) : null;
  };
}

/** The one sign-in window that may be open (B-34): repeated clicks focus it instead of opening another. */
let activeLogin = null;

/**
 * Opens the SEO-OPS login page in a modal window on the dedicated partition. Navigation is limited to the
 * SEO-OPS origin; other links open in the system browser. Resolves with the final availability once the
 * user is signed in (window closes itself) or closes the window. Only one login window exists at a time:
 * while it is open, further calls focus it and share its result.
 */
function login({ baseUrl, parent, isSignedIn }) {
  if (activeLogin && !activeLogin.window.isDestroyed()) {
    if (activeLogin.window.isMinimized()) activeLogin.window.restore();
    activeLogin.window.focus();
    return activeLogin.promise;
  }
  const base = new URL(baseUrl);
  const entry = { window: null, promise: null };
  entry.promise = new Promise((resolve) => {
    const w = new BrowserWindow({
      parent: parent || undefined,
      modal: !!parent,
      width: 520,
      height: 760,
      title: 'Đăng nhập SEO-OPS',
      autoHideMenuBar: true,
      webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
    });
    entry.window = w;
    let done = false;
    const finish = async () => {
      if (done) return;
      done = true;
      if (activeLogin === entry) activeLogin = null;
      resolve(await isSignedIn().catch(() => false));
    };
    const guard = (e, url) => {
      try {
        const target = new URL(url);
        if (target.origin !== base.origin) {
          e.preventDefault();
          if (target.protocol === 'https:') shell.openExternal(target.toString());
        }
      } catch { e.preventDefault(); }
    };
    w.webContents.on('will-navigate', guard);
    w.webContents.on('will-redirect', guard);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('did-navigate', async (_e, url) => {
      if (new URL(url).pathname.startsWith('/login')) return;
      if (await isSignedIn().catch(() => false)) { if (!w.isDestroyed()) w.close(); }
    });
    w.on('closed', finish);
    w.loadURL(new URL('/login', base).toString());
  });
  activeLogin = entry;
  return entry.promise;
}

async function logout(baseUrl) {
  await webSession().clearStorageData({ origin: new URL(baseUrl).origin });
}

module.exports = { PARTITION, sessionFetch, csrfTokenFor, login, logout };
