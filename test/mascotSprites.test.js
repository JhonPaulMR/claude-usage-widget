const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MASCOT_W, MASCOT_H, MASCOT_COLORS, MASCOT_PALETTES, MASCOT_POSES,
  mirrorFrame, blinkFrame, gazeFrame, resolvePoseSprite,
} = require('../src/shared/mascotSprites');

const EXPECTED = [
  'neutro', 'feliz', 'cansado', 'preocupado', 'confuso', 'morto', 'tonto',
  'andando', 'segurando', 'caindo', 'falando',
  'andando_neutro', 'andando_feliz', 'andando_cansado', 'andando_preocupado', 'andando_confuso',
  'segurando_neutro', 'segurando_feliz', 'segurando_cansado', 'segurando_preocupado', 'segurando_confuso', 'segurando_morto',
  'caindo_neutro', 'caindo_feliz', 'caindo_cansado', 'caindo_preocupado', 'caindo_confuso', 'caindo_morto',
];

test('todas as poses do plano existem', () => {
  assert.deepEqual(Object.keys(MASCOT_POSES).sort(), [...EXPECTED].sort());
});

test('todo quadro tem 16 x 15 e só usa caracteres da legenda', () => {
  const allowed = new Set(['.', ...Object.keys(MASCOT_COLORS)]);
  for (const [name, frames] of Object.entries(MASCOT_POSES)) {
    assert.ok(frames.length >= 1, name);
    frames.forEach((frame, i) => {
      assert.equal(frame.length, MASCOT_H, `${name}[${i}] linhas`);
      frame.forEach((row, y) => {
        assert.equal(row.length, MASCOT_W, `${name}[${i}] linha ${y}`);
        for (const ch of row) assert.ok(allowed.has(ch), `${name}[${i}] linha ${y}: "${ch}"`);
      });
    });
  }
});

test('poses animadas: andar tem quatro quadros, segurar e falar têm dois', () => {
  for (const name of ['andando', 'andando_neutro', 'andando_feliz', 'andando_cansado', 'andando_preocupado', 'andando_confuso']) {
    assert.equal(MASCOT_POSES[name].length, 4, name);
    assert.notDeepEqual(MASCOT_POSES[name][0], MASCOT_POSES[name][1], name);
  }
  for (const name of ['segurando', 'segurando_neutro', 'segurando_feliz', 'segurando_cansado', 'segurando_preocupado', 'segurando_confuso', 'segurando_morto', 'falando']) {
    assert.equal(MASCOT_POSES[name].length, 2, name);
    assert.notDeepEqual(MASCOT_POSES[name][0], MASCOT_POSES[name][1], name);
  }
  assert.notDeepEqual(MASCOT_POSES.segurando[0], MASCOT_POSES.caindo[0]);
});

test('o mascote não tem boca: pixel escuro só na altura dos olhos', () => {
  for (const [name, frames] of Object.entries(MASCOT_POSES)) {
    const eyeRows = (name === 'morto' || name === 'caindo_morto') ? [10, 11, 12]
      : name === 'segurando_morto' ? [7, 8, 9]
      : [5, 6, 7, 8, 9];
    frames.forEach((frame, i) => frame.forEach((row, y) => {
      if (row.includes('k')) assert.ok(eyeRows.includes(y), `${name}[${i}] linha ${y}`);
    }));
  }
});

test('só o morto e variantes são cinza; os outros têm corpo laranja e dois olhos', () => {
  const dead = new Set(['morto', 'segurando_morto', 'caindo_morto']);
  for (const [name, frames] of Object.entries(MASCOT_POSES)) {
    const text = frames[0].join('');
    assert.equal(text.includes('g'), dead.has(name), name);
    assert.equal(text.includes('o'), !dead.has(name), name);
    assert.ok((text.match(/k/g) || []).length >= 4, `${name}: olhos`);
  }
});

test('blinkFrame: o olho fecha mas nunca some, em nenhuma pose', () => {
  const dark = (frame) => (frame.join('').match(/k/g) || []).length;
  for (const [name, frames] of Object.entries(MASCOT_POSES)) {
    frames.forEach((frame, i) => {
      const closed = blinkFrame(frame);
      assert.ok(dark(closed) >= 2, `${name}[${i}] ficou sem olhos`);
      assert.ok(dark(closed) <= dark(frame), `${name}[${i}]`);
      assert.equal(closed.length, MASCOT_H);
      closed.forEach((row) => assert.equal(row.length, MASCOT_W));
    });
  }
  // olho vertical de 2 px: sobra o pixel de baixo
  const neutro = blinkFrame(MASCOT_POSES.neutro[0]);
  assert.equal(neutro[7], '..oooooooooooo..');
  assert.equal(neutro[8], '..ookooooookoo..');
});

test('gazeFrame: os olhos se deslocam 1 px sem perder nenhum pixel, em qualquer pose e direção', () => {
  const dark = (frame) => (frame.join('').match(/k/g) || []).length;
  for (const [name, frames] of Object.entries(MASCOT_POSES)) {
    for (const frame of frames) {
      for (const gx of [-1, 0, 1]) for (const gy of [-1, 0, 1]) {
        const moved = gazeFrame(frame, gx, gy);
        assert.equal(dark(moved), dark(frame), `${name} ${gx},${gy}`);
        assert.equal(dark(blinkFrame(moved)) >= 2, true, `${name} ${gx},${gy} piscando`);
        moved.forEach((row) => assert.equal(row.length, MASCOT_W));
      }
    }
  }
  const right = gazeFrame(MASCOT_POSES.neutro[0], 1, 0);
  assert.equal(right[7], '..oookooooooko..');
  const up = gazeFrame(MASCOT_POSES.neutro[0], 0, -1);
  assert.equal(up[6], '..ookooooookoo..');
  assert.equal(up[8], '..oooooooooooo..');
  assert.equal(gazeFrame(MASCOT_POSES.neutro[0], 0, 0), MASCOT_POSES.neutro[0]);
});

test('mirrorFrame espelha e é o próprio inverso', () => {
  const frame = MASCOT_POSES.andando[0];
  const flipped = mirrorFrame(frame);
  assert.equal(frame[7], '..oookooooooko..');
  assert.equal(flipped[7], '..okooooookooo..');
  assert.notDeepEqual(flipped, frame);
  assert.deepEqual(mirrorFrame(flipped), frame);
});

test('resolvePoseSprite mapeia pose e emoção para o sprite correto', () => {
  assert.equal(resolvePoseSprite('drag', 'feliz'), 'segurando_feliz');
  assert.equal(resolvePoseSprite('drag', 'morto'), 'segurando_morto');
  assert.equal(resolvePoseSprite('air', 'morto'), 'caindo_morto');
  assert.equal(resolvePoseSprite('air', 'preocupado'), 'caindo_preocupado');
  assert.equal(resolvePoseSprite('walk', 'cansado'), 'andando_cansado');
  assert.equal(resolvePoseSprite('walk', 'morto'), 'morto');
  assert.equal(resolvePoseSprite('hop', 'confuso'), 'feliz');
  assert.equal(resolvePoseSprite('talk', 'neutro'), 'falando');
  assert.equal(resolvePoseSprite('idle', 'confuso'), 'confuso');
  assert.equal(resolvePoseSprite('idle', 'desconhecido'), 'neutro');
  for (const pose of ['idle', 'walk', 'drag', 'air', 'hop', 'talk']) {
    for (const emo of ['neutro', 'feliz', 'cansado', 'preocupado', 'confuso', 'morto']) {
      const key = resolvePoseSprite(pose, emo);
      assert.ok(MASCOT_POSES[key], `${pose}/${emo} -> ${key}`);
    }
  }
});

test('MASCOT_PALETTES tem 12 cores hex distintas e diferentes do laranja principal', () => {
  assert.equal(MASCOT_PALETTES.length, 12);
  const unique = new Set(MASCOT_PALETTES.map((c) => c.toLowerCase()));
  assert.equal(unique.size, 12);
  assert.equal(unique.has(MASCOT_COLORS.o.toLowerCase()), false);
  for (const c of MASCOT_PALETTES) assert.match(c, /^#[0-9a-f]{6}$/i);
});
