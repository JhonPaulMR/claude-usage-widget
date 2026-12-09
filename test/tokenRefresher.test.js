const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createTokenRefresher,
  COOLDOWN_MS,
  FREE_ARGS,
  PAID_ARGS,
  OAUTH_TOKEN_URL,
  OAUTH_CLIENT_ID,
} = require('../src/main/tokenRefresher');

// Simula OAuth + CLI: `renewOn` diz qual camada faz o token voltar a valer.
function setup({ renewOn = null, cliOpen = 0, exe = 'claude.exe', creds = null, fetchImpl = null } = {}) {
  const s = {
    now: 1000,
    expiry: creds && creds.claudeAiOauth ? creds.claudeAiOauth.expiresAt : 500,
    creds,
    written: [],
    oauthCalls: [],
    calls: [],
  };
  const refresher = createTokenRefresher({
    findExe: () => exe,
    run: async (_exe, args) => {
      s.calls.push(args);
      if ((renewOn === 'free' && args === FREE_ARGS) || (renewOn === 'paid' && args === PAID_ARGS)) {
        s.expiry = s.now + 8 * 3600000;
        if (s.creds && s.creds.claudeAiOauth) {
          s.creds = {
            ...s.creds,
            claudeAiOauth: { ...s.creds.claudeAiOauth, accessToken: `cli-tok-${s.calls.length}`, expiresAt: s.expiry },
          };
        }
      }
      return true;
    },
    countCli: async () => cliOpen,
    readExpiry: () => (s.creds && s.creds.claudeAiOauth ? s.creds.claudeAiOauth.expiresAt : s.expiry),
    readCreds: () => s.creds,
    writeCreds: (obj) => {
      s.creds = obj;
      if (obj && obj.claudeAiOauth && typeof obj.claudeAiOauth.expiresAt === 'number') {
        s.expiry = obj.claudeAiOauth.expiresAt;
      }
      s.written.push(obj);
    },
    fetchImpl: fetchImpl || (async (url, init) => {
      s.oauthCalls.push({ url, init });
      return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
    }),
    now: () => s.now,
  });
  return { s, refresher };
}

test('token ainda válido: não chama OAuth nem CLI', async () => {
  const { s, refresher } = setup();
  s.expiry = 5000;
  assert.deepEqual(await refresher.refresh(), { ok: true, tier: 'none' });
  assert.equal(s.oauthCalls.length, 0);
  assert.equal(s.calls.length, 0);
});

test('OAuth direto (Tier 0) renova sem chamar CLI e preserva campos', async () => {
  const { s, refresher } = setup({
    exe: null,
    creds: {
      otherField: 'keep-me',
      claudeAiOauth: {
        accessToken: 'old-access',
        refreshToken: 'old-refresh',
        expiresAt: 500,
        subscriptionType: 'max',
      },
    },
    fetchImpl: async (url, init) => {
      s.oauthCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'new-access',
          refresh_token: 'new-refresh',
          expires_in: 3600,
        }),
      };
    },
  });

  const res = await refresher.refresh({ allowPaid: true });
  assert.deepEqual(res, { ok: true, tier: 'oauth' });
  assert.equal(s.calls.length, 0);
  assert.equal(s.oauthCalls.length, 1);
  assert.equal(s.oauthCalls[0].url, OAUTH_TOKEN_URL);
  assert.equal(s.oauthCalls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(s.oauthCalls[0].init.body), {
    grant_type: 'refresh_token',
    refresh_token: 'old-refresh',
    client_id: OAUTH_CLIENT_ID,
  });
  assert.equal(s.written.length, 1);
  assert.deepEqual(s.creds, {
    otherField: 'keep-me',
    claudeAiOauth: {
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: 1000 + 3600 * 1000,
      subscriptionType: 'max',
    },
  });
});

test('OAuth direto mantém refreshToken anterior quando resposta não retorna novo', async () => {
  const { s, refresher } = setup({
    creds: {
      claudeAiOauth: { accessToken: 'old', refreshToken: 'keep-refresh', expiresAt: 500 },
    },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ access_token: 'new-access', expires_in: 1800 }),
    }),
  });

  assert.deepEqual(await refresher.refresh(), { ok: true, tier: 'oauth' });
  assert.equal(s.creds.claudeAiOauth.refreshToken, 'keep-refresh');
  assert.equal(s.creds.claudeAiOauth.accessToken, 'new-access');
});

test('fallback para CLI quando OAuth falha (erro HTTP ou rede)', async () => {
  const { s, refresher } = setup({
    renewOn: 'free',
    creds: {
      claudeAiOauth: { accessToken: 'old', refreshToken: 'ref', expiresAt: 500 },
    },
    fetchImpl: async (url, init) => {
      s.oauthCalls.push({ url, init });
      throw new Error('network down');
    },
  });

  assert.deepEqual(await refresher.refresh({ allowPaid: true }), { ok: true, tier: 'free' });
  assert.equal(s.oauthCalls.length, 1);
  assert.deepEqual(s.calls, [FREE_ARGS]);
});

test('comando gratuito renova: não gasta uso', async () => {
  const { s, refresher } = setup({ renewOn: 'free' });
  assert.deepEqual(await refresher.refresh({ allowPaid: true }), { ok: true, tier: 'free' });
  assert.deepEqual(s.calls, [FREE_ARGS]);
});

test('gratuito não renova e pago permitido: usa a requisição mínima', async () => {
  const { s, refresher } = setup({ renewOn: 'paid' });
  assert.deepEqual(await refresher.refresh({ allowPaid: true }), { ok: true, tier: 'paid' });
  assert.deepEqual(s.calls, [FREE_ARGS, PAID_ARGS]);
});

test('pago desligado: para no comando gratuito', async () => {
  const { s, refresher } = setup({ renewOn: 'paid' });
  assert.deepEqual(await refresher.refresh({ allowPaid: false }), { ok: false, reason: 'paid-disabled' });
  assert.deepEqual(s.calls, [FREE_ARGS]);
});

test('outro Claude Code aberto: não bloqueia renovação paga', async () => {
  const { s, refresher } = setup({ renewOn: 'paid', cliOpen: 2 });
  assert.deepEqual(await refresher.refresh({ allowPaid: true }), { ok: true, tier: 'paid' });
  assert.deepEqual(s.calls, [FREE_ARGS, PAID_ARGS]);
});

test('sem CLI instalado', async () => {
  const { refresher } = setup({ exe: null });
  assert.deepEqual(await refresher.refresh(), { ok: false, reason: 'no-cli' });
});

test('force=true ignora isFresh() em 401/403 e renova via OAuth', async () => {
  const { s, refresher } = setup({
    creds: {
      claudeAiOauth: { accessToken: 'revoked-tok', refreshToken: 'ref-1', expiresAt: 999_999 },
    },
    fetchImpl: async (url, init) => {
      s.oauthCalls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'fresh-tok', expires_in: 7200 }),
      };
    },
  });

  // Sem force, short-circuit porque expiresAt > now
  assert.deepEqual(await refresher.refresh(), { ok: true, tier: 'none' });
  assert.equal(s.oauthCalls.length, 0);

  // Com force, executa OAuth e grava o novo token
  assert.deepEqual(await refresher.refresh({ force: true }), { ok: true, tier: 'oauth' });
  assert.equal(s.oauthCalls.length, 1);
  assert.equal(s.creds.claudeAiOauth.accessToken, 'fresh-tok');
});

test('force=true no fallback CLI exige mudança real de token/expiry', async () => {
  const { s, refresher } = setup({
    renewOn: 'paid',
    creds: {
      claudeAiOauth: { accessToken: 'revoked-tok', refreshToken: 'ref-1', expiresAt: 999_999 },
    },
  });

  const res = await refresher.refresh({ allowPaid: true, force: true });
  assert.deepEqual(res, { ok: true, tier: 'paid' });
  assert.deepEqual(s.calls, [FREE_ARGS, PAID_ARGS]);
});

test('após falha espera o cooldown (2 min); force=true fura cooldown; chamadas simultâneas compartilham', async () => {
  assert.equal(COOLDOWN_MS, 2 * 60 * 1000);
  const { s, refresher } = setup();
  const [a, b] = await Promise.all([refresher.refresh({ allowPaid: true }), refresher.refresh({ allowPaid: true })]);
  assert.equal(a, b);
  assert.equal(a.reason, 'not-renewed');
  assert.equal(s.calls.length, 2);
  assert.equal((await refresher.refresh({ allowPaid: true })).reason, 'cooldown');

  // force=true ignora cooldown
  assert.equal((await refresher.refresh({ allowPaid: true, force: true })).reason, 'not-renewed');
  assert.equal(s.calls.length, 4);

  // após COOLDOWN_MS, tenta novamente sem force
  assert.equal((await refresher.refresh({ allowPaid: true })).reason, 'cooldown');
  s.now += COOLDOWN_MS + 1;
  assert.equal((await refresher.refresh({ allowPaid: true })).reason, 'not-renewed');
  assert.equal(s.calls.length, 6);
});
