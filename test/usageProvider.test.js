const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  normalizeOauth,
  normalizeHeaders,
  classifyStatus,
  readCredentials,
  writeCredentials,
  isExpiringSoon,
} = require('../src/main/usageProvider');

test('normalizeOauth: sessão, semanal e modelos', () => {
  const out = normalizeOauth({
    five_hour: { utilization: 12.5, resets_at: '2026-10-13T18:00:00Z' },
    seven_day: { utilization: 40, resets_at: '2026-10-16T09:00:00Z' },
    seven_day_opus: { utilization: 7, resets_at: '2026-10-16T09:00:00Z' },
    extra_usage: { is_enabled: false },
  });
  assert.equal(out.session.pct, 12.5);
  assert.equal(out.session.resetsAt, Date.parse('2026-10-13T18:00:00Z'));
  assert.equal(out.weekly.pct, 40);
  assert.deepEqual(out.models.map((m) => m.label), ['Opus']);
});

test('normalizeOauth: formato inesperado vira erro "format"', () => {
  assert.throws(() => normalizeOauth({ foo: 1 }), (e) => e.kind === 'format');
  assert.throws(() => normalizeOauth(null), (e) => e.kind === 'format');
});

test('normalizeHeaders: fração -> porcentagem, reset em epoch segundos', () => {
  const h = new Headers({
    'anthropic-ratelimit-unified-5h-utilization': '0.25',
    'anthropic-ratelimit-unified-5h-reset': '1800000000',
    'anthropic-ratelimit-unified-7d-utilization': '0.5',
    'anthropic-ratelimit-unified-7d-reset': '1800500000',
  });
  const out = normalizeHeaders(h);
  assert.equal(out.session.pct, 25);
  assert.equal(out.session.resetsAt, 1800000000 * 1000);
  assert.equal(out.weekly.pct, 50);
  assert.throws(() => normalizeHeaders(new Headers()), (e) => e.kind === 'format');
});

test('classifyStatus: 401 e 403 marcam err.expired = true', () => {
  const e401 = classifyStatus({ status: 401 });
  assert.equal(e401.kind, 'auth');
  assert.equal(e401.expired, true);

  const e403 = classifyStatus({ status: 403 });
  assert.equal(e403.kind, 'auth');
  assert.equal(e403.expired, true);

  const e429 = classifyStatus({ status: 429, headers: new Headers({ 'retry-after': '30' }) });
  assert.equal(e429.kind, 'ratelimit');
  assert.equal(e429.expired, undefined);
  assert.equal(e429.retryAfterSec, 30);

  const e500 = classifyStatus({ status: 503 });
  assert.equal(e500.kind, 'server');
});

test('readCredentials e writeCredentials: leitura segura e escrita atômica', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-usage-cred-'));
  const file = path.join(dir, '.credentials.json');
  try {
    assert.equal(readCredentials(file), null);

    fs.writeFileSync(file, '{invalid json', 'utf8');
    assert.equal(readCredentials(file), null);

    const data = { claudeAiOauth: { accessToken: 'tok-1', refreshToken: 'ref-1', expiresAt: 123456 } };
    writeCredentials(data, file);
    assert.deepEqual(readCredentials(file), data);
    assert.deepEqual(fs.readdirSync(dir), ['.credentials.json']);

    const updated = { claudeAiOauth: { accessToken: 'tok-2', refreshToken: 'ref-2', expiresAt: 999999 } };
    writeCredentials(updated, file);
    assert.deepEqual(readCredentials(file), updated);
    assert.deepEqual(fs.readdirSync(dir), ['.credentials.json']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isExpiringSoon: detecta expiração iminente ou já vencida', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-usage-exp-'));
  const file = path.join(dir, '.credentials.json');
  const now = 1_000_000;
  try {
    assert.equal(isExpiringSoon(now, 300_000, file), false);

    writeCredentials({ claudeAiOauth: { accessToken: 't', expiresAt: now + 600_000 } }, file);
    assert.equal(isExpiringSoon(now, 300_000, file), false);

    writeCredentials({ claudeAiOauth: { accessToken: 't', expiresAt: now + 200_000 } }, file);
    assert.equal(isExpiringSoon(now, 300_000, file), true);

    writeCredentials({ claudeAiOauth: { accessToken: 't', expiresAt: now - 1000 } }, file);
    assert.equal(isExpiringSoon(now, 300_000, file), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
