// Renova o token expirado:
// Degrau 0: OAuth direto (refresh_token) — instantâneo, sem custo, sem abrir CLI.
// Degrau 1: `claude auth status` — comando curto, sem requisição ao modelo. Pode renovar de graça.
// Degrau 2: `claude -p ok --model haiku` — requisição mínima (gasta um pouco de uso). Só roda se
//           os degraus anteriores não renovaram e o usuário permitir.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { readCredentials, writeCredentials, readExpiry: defaultReadExpiry, defaultFetch } = require('./usageProvider');

const COOLDOWN_MS = 2 * 60 * 1000; // depois de uma falha, tenta de novo em 2 min
const OAUTH_TOKEN_URL = 'https://console.anthropic.com/v1/oauth/token';
const OAUTH_CLIENT_ID = '9d1c250a-e61b-44d9-88ed-5944d1962f5e';
const OAUTH_TIMEOUT_MS = 15000;
const FREE_ARGS = ['auth', 'status'];
const PAID_ARGS = ['-p', 'ok', '--model', 'haiku', '--no-session-persistence', '--output-format', 'json', '--strict-mcp-config'];

function isFile(p) {
  try {
    return !!p && fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function findClaudeExe() {
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
    process.env.APPDATA ? path.join(process.env.APPDATA, 'npm', 'claude.cmd') : null,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'claude', 'claude.exe') : null,
  ];
  const direct = candidates.find(isFile);
  if (direct) return direct;

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd', 'claude'] : ['claude'];
  for (const dir of pathDirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (isFile(full)) return full;
    }
  }
  return null;
}

function runHidden(exe, args, timeoutMs) {
  return new Promise((resolve) => {
    const isCmd = /\.cmd$/i.test(exe);
    const child = execFile(exe, args, { windowsHide: true, timeout: timeoutMs, cwd: os.tmpdir(), shell: isCmd }, (err) => resolve(!err));
    if (child.stdin) child.stdin.end();
  });
}

// Quantos Claude Code (CLI) estão rodando. O aplicativo desktop (WindowsApps) não conta.
function countClaudeCli() {
  return new Promise((resolve) => {
    const ps = "(Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -notmatch 'WindowsApps' } | Measure-Object).Count";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15000 }, (err, stdout) => {
      const n = parseInt(String(stdout).trim(), 10);
      resolve(err || Number.isNaN(n) ? 0 : n);
    });
  });
}

async function refreshOAuth(d) {
  const creds = d.readCreds();
  const oauth = creds && creds.claudeAiOauth;
  if (!oauth || !oauth.refreshToken || typeof d.fetchImpl !== 'function') return false;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), OAUTH_TIMEOUT_MS);
  try {
    const res = await d.fetchImpl(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: oauth.refreshToken,
        client_id: OAUTH_CLIENT_ID,
      }),
      signal: ctrl.signal,
    });
    if (!res || !res.ok) return false;
    const data = typeof res.json === 'function' ? await res.json() : JSON.parse(await res.text());
    if (!data || !data.access_token) return false;

    const nextOauth = {
      ...oauth,
      accessToken: data.access_token,
      expiresAt: d.now() + (typeof data.expires_in === 'number' ? data.expires_in : 28800) * 1000,
    };
    if (data.refresh_token) nextOauth.refreshToken = data.refresh_token;
    d.writeCreds({ ...creds, claudeAiOauth: nextOauth });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// deps injetáveis para teste: { findExe, run, countCli, readExpiry, readCreds, writeCreds, fetchImpl, now, log }
function createTokenRefresher(deps) {
  const d = {
    findExe: findClaudeExe,
    run: runHidden,
    countCli: countClaudeCli,
    readExpiry: defaultReadExpiry,
    readCreds: readCredentials,
    writeCreds: writeCredentials,
    fetchImpl: defaultFetch(),
    now: Date.now,
    log: () => {},
    ...deps,
  };
  let running = null;
  let lastFailAt = 0;

  const isFresh = () => {
    const exp = d.readExpiry();
    return exp != null && exp > d.now();
  };

  const snapshot = () => {
    const creds = d.readCreds();
    const oauth = creds && creds.claudeAiOauth;
    return {
      expiry: d.readExpiry(),
      token: oauth && oauth.accessToken ? oauth.accessToken : null,
    };
  };

  const hasRenewed = (before, force) => {
    if (!isFresh()) return false;
    if (!force) return true;
    const after = snapshot();
    return (after.token && after.token !== before.token) || (after.expiry != null && after.expiry !== before.expiry);
  };

  async function attempt(allowPaid, force) {
    if (!force && isFresh()) return { ok: true, tier: 'none' };

    if (await refreshOAuth(d)) return { ok: true, tier: 'oauth' };

    const exe = d.findExe();
    if (!exe) return { ok: false, reason: 'no-cli' };

    const beforeFree = snapshot();
    await d.run(exe, FREE_ARGS, 30000);
    if (hasRenewed(beforeFree, force)) return { ok: true, tier: 'free' };

    if (!allowPaid) return { ok: false, reason: 'paid-disabled' };

    const beforePaid = snapshot();
    await d.run(exe, PAID_ARGS, 90000);
    if (hasRenewed(beforePaid, force)) return { ok: true, tier: 'paid' };
    return { ok: false, reason: 'not-renewed' };
  }

  return {
    // Uma tentativa por vez; após falha, espera o cooldown (force ignora cooldown e isFresh).
    refresh({ allowPaid = false, force = false } = {}) {
      if (running) return running;
      if (!force && lastFailAt && d.now() - lastFailAt < COOLDOWN_MS) return Promise.resolve({ ok: false, reason: 'cooldown' });
      running = attempt(allowPaid, force)
        .catch(() => ({ ok: false, reason: 'error' }))
        .then((r) => {
          running = null;
          lastFailAt = r.ok ? 0 : d.now();
          d.log(r);
          return r;
        });
      return running;
    },
    isRunning: () => !!running,
  };
}

module.exports = { createTokenRefresher, findClaudeExe, COOLDOWN_MS, FREE_ARGS, PAID_ARGS, OAUTH_TOKEN_URL, OAUTH_CLIENT_ID };
