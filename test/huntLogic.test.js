const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../src/main/huntLogic');

const DISPLAY_A = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};

const DISPLAY_B = {
  id: 2,
  bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
  workArea: { x: 1920, y: 0, width: 1920, height: 1000 },
};

test('WEAPONS: especificações completas das quatro armas', () => {
  assert.deepEqual(h.WEAPONS.whip, {
    id: 'whip',
    name: 'Chicote',
    damage: 15,
    range: 170,
    cooldownMs: 360,
    knockback: 520,
    stunMs: 250,
  });
  assert.deepEqual(h.WEAPONS.gun, {
    id: 'gun',
    name: 'Pistola',
    damage: 20,
    range: 900,
    cooldownMs: 260,
    knockback: 380,
    stunMs: 120,
    speed: 1500,
  });
  assert.deepEqual(h.WEAPONS.knife, {
    id: 'knife',
    name: 'Faca',
    damage: 25,
    range: 115,
    cooldownMs: 210,
    knockback: 300,
    stunMs: 150,
  });
  assert.deepEqual(h.WEAPONS.hammer, {
    id: 'hammer',
    name: 'Martelo',
    damage: 35,
    range: 135,
    cooldownMs: 560,
    knockback: 680,
    stunMs: 480,
  });
});

test('fuga do cursor: mascote corre para longe quando cursor está dentro de 380px e não foge quando longe', () => {
  const state = h.createHuntState(
    [{ id: 'main', cx: 800, foot: 1040, color: '#d97757', scale: 1, emotion: 'feliz', dir: 1 }],
    { finiteHp: false, displays: [DISPLAY_A] },
  );

  // Cursor muito longe (> 380px): não entra em pânico nem foge
  h.stepHunt(state, 0.05, { x: 100, y: 100 }, [DISPLAY_A]);
  assert.equal(state.actors[0].panic, 0);
  assert.equal(state.actors[0].cx, 800);

  // Cursor perto à esquerda (650, 1010 -> distância 150px): foge para a direita
  for (let i = 0; i < 20; i++) {
    h.stepHunt(state, 0.016, { x: 650, y: 1010 }, [DISPLAY_A]);
  }
  assert.ok(state.actors[0].cx > 840, `esperado cx > 840, obtido ${state.actors[0].cx}`);
  assert.equal(state.actors[0].dir, 1);
  assert.ok(state.actors[0].panic > 0);
  assert.ok(state.actors[0].vx <= h.MAX_FLEE_SPEED + 1e-6);

  // Cursor perto à direita: foge para a esquerda
  const startX = state.actors[0].cx;
  for (let i = 0; i < 25; i++) {
    h.stepHunt(state, 0.016, { x: state.actors[0].cx + 120, y: 1010 }, [DISPLAY_A]);
  }
  assert.ok(state.actors[0].cx < startX, `esperado fuga para esquerda de ${startX}, obtido ${state.actors[0].cx}`);
  assert.equal(state.actors[0].dir, -1);
});

test('escape de canto: mascote encurralado na parede salta e escapa para o lado aberto', () => {
  // Posiciona próximo à parede esquerda (minX = 32) com cursor pressionando pela direita
  const state = h.createHuntState(
    [{ id: 'main', cx: 40, foot: 1040, color: '#d97757', scale: 1, emotion: 'feliz', dir: -1 }],
    { finiteHp: false, displays: [DISPLAY_A] },
  );

  h.stepHunt(state, 0.016, { x: 160, y: 1010 }, [DISPLAY_A]);
  const a = state.actors[0];
  assert.equal(a.onGround, false, 'deve pular ao ser encurralado');
  assert.ok(a.vy < -500, `pulo deve ser alto (vy=${a.vy})`);
  assert.equal(a.dir, 1, 'deve virar para o lado aberto');
  assert.ok(a.vx > 300, `deve disparar para longe da parede (vx=${a.vx})`);

  for (let i = 0; i < 25; i++) {
    h.stepHunt(state, 0.016, { x: 160, y: 1010 }, [DISPLAY_A]);
  }
  assert.ok(a.cx > 120, `deve ter escapado do canto esquerdo (cx=${a.cx})`);
  assert.ok(a.foot <= 1040);
});

test('travessia entre monitores adjacentes durante a fuga', () => {
  const state = h.createHuntState(
    [{ id: 'main', cx: 1860, foot: 1040, color: '#d97757', scale: 1, emotion: 'feliz', dir: 1 }],
    { finiteHp: false, displays: [DISPLAY_A, DISPLAY_B] },
  );

  // Cursor à esquerda empurra o mascote através da divisa (x = 1920) para DISPLAY_B (chão 1000)
  for (let i = 0; i < 40; i++) {
    h.stepHunt(state, 0.016, { x: state.actors[0].cx - 140, y: 1000 }, [DISPLAY_A, DISPLAY_B]);
  }
  assert.ok(state.actors[0].cx >= 1920, `esperado atravessar para DISPLAY_B, cx=${state.actors[0].cx}`);
  assert.ok(state.actors[0].foot <= 1000.5, `esperado respeitar chão de DISPLAY_B, foot=${state.actors[0].foot}`);
});

test('armas corpo-a-corpo: dano, knockback, stun e respeito ao alcance', () => {
  const state = h.createHuntState(
    [
      { id: 'near', cx: 500, foot: 1040, color: '#d97757', scale: 1, emotion: 'feliz', dir: 1 },
      { id: 'far', cx: 900, foot: 1040, color: '#38bdf8', scale: 1, emotion: 'feliz', dir: 1 },
    ],
    { finiteHp: true, maxHp: 100, displays: [DISPLAY_A] },
  );

  // Martelo ataca próximo ao mascote 'near' (centro em 500, 1010) a partir da esquerda (440, 1010)
  const res = h.applyAttack(state, 'hammer', { x: 440, y: 1010 }, { x: 440, y: 1010 });
  assert.deepEqual(res.hitIds, ['near']);
  assert.equal(res.allDefeated, false);
  assert.equal(res.projectile, null);

  const near = state.actors[0];
  const far = state.actors[1];
  assert.equal(near.hp, 65); // 100 - 35
  assert.equal(far.hp, 100);
  assert.ok(near.vx > 300, `knockback horizontal para direita esperado (vx=${near.vx})`);
  assert.ok(near.vy < 0, 'golpe deve erguer o mascote');
  assert.equal(near.stunMs, h.WEAPONS.hammer.stunMs);
  assert.ok(near.flinchMs > 0);
});

test('HP finito: KO ao zerar vida e allDefeated quando todos caem', () => {
  const state = h.createHuntState(
    [
      { id: 'a1', cx: 500, foot: 1040 },
      { id: 'a2', cx: 550, foot: 1040 },
    ],
    { finiteHp: true, maxHp: 50, displays: [DISPLAY_A] },
  );

  // Faca causa 25 de dano; alcance 115 cobre ambos a partir de (525, 1010)
  let res = h.applyAttack(state, 'knife', { x: 525, y: 1010 }, { x: 525, y: 1010 });
  assert.deepEqual(res.hitIds, ['a1', 'a2']);
  assert.equal(res.allDefeated, false);
  assert.equal(state.actors[0].hp, 25);
  assert.equal(state.actors[0].ko, false);

  // Segundo golpe derruba os dois
  res = h.applyAttack(state, 'knife', { x: 525, y: 1010 }, { x: 525, y: 1010 });
  assert.deepEqual(res.hitIds, ['a1', 'a2']);
  assert.equal(res.allDefeated, true);
  assert.equal(state.allDefeated, true);
  assert.equal(state.actors[0].hp, 0);
  assert.equal(state.actors[0].ko, true);
  assert.equal(state.actors[0].emotion, 'morto');
  assert.equal(state.actors[1].ko, true);

  // Golpes extras em mascotes já em KO não acertam novamente
  const after = h.applyAttack(state, 'whip', { x: 525, y: 1010 }, { x: 525, y: 1010 });
  assert.deepEqual(after.hitIds, []);
  assert.equal(after.allDefeated, true);
});

test('HP infinito: nunca nocauteia e nunca marca allDefeated mesmo após muitos golpes', () => {
  const state = h.createHuntState(
    [{ id: 'main', cx: 500, foot: 1040 }],
    { finiteHp: false, maxHp: 30, displays: [DISPLAY_A] },
  );

  for (let i = 0; i < 10; i++) {
    const res = h.applyAttack(state, 'hammer', { x: 500, y: 1010 }, { x: 500, y: 1010 });
    assert.deepEqual(res.hitIds, ['main']);
    assert.equal(res.allDefeated, false);
    assert.equal(state.actors[0].ko, false);
    assert.equal(state.actors[0].hp, 30);
  }
});

test('pistola: cria projétil que viaja e acerta o mascote no stepHunt', () => {
  const state = h.createHuntState(
    [{ id: 'target', cx: 600, foot: 1040 }],
    { finiteHp: true, maxHp: 100, displays: [DISPLAY_A] },
  );

  // Dispara de x=300 para a direita em direção ao centro (600, 1010)
  const atk = h.applyAttack(state, 'gun', { x: 300, y: 1010 }, { x: 600, y: 1010 });
  assert.deepEqual(atk.hitIds, []);
  assert.ok(atk.projectile);
  assert.equal(state.projectiles.length, 1);

  // Simula até atingir (300px a 1500px/s = 0.2s)
  let hitDetected = false;
  for (let i = 0; i < 20; i++) {
    h.stepHunt(state, 0.016, { x: 100, y: 100 }, [DISPLAY_A]);
    if (state.recentHits.length > 0) {
      hitDetected = true;
      break;
    }
  }

  assert.equal(hitDetected, true, 'projétil da pistola deve acertar o mascote');
  assert.equal(state.actors[0].hp, 80); // 100 - 20
  assert.ok(state.actors[0].vx > 200, 'projétil deve aplicar knockback');
  assert.equal(state.projectiles.length, 0, 'projétil é removido após acertar');
});

test('modo Contra-ataque (versus): distribui armas aleatórias e persegue o cursor', () => {
  const state = h.createHuntState(
    [
      { id: 'main', cx: 200, foot: 1040 },
      { id: 'child-1', cx: 300, foot: 1040 },
      { id: 'child-2', cx: 400, foot: 1040 },
      { id: 'child-3', cx: 500, foot: 1040 },
    ],
    { versus: true, cursorFiniteHp: true, cursorMaxHp: 60, displays: [DISPLAY_A] },
  );
  const weapons = new Set(state.actors.map((a) => a.weaponId));
  assert.equal(weapons.size, 4);

  const startX = state.actors[0].cx;
  for (let i = 0; i < 20; i++) {
    h.stepHunt(state, 0.02, { x: 1400, y: 1010 }, [DISPLAY_A]);
  }
  assert.ok(state.actors[0].cx > startX + 30, 'no modo versus o mascote deve correr em direção ao cursor');
});

test('modo Contra-ataque: cursor com vida finita perde HP ao ser atingido e Claude vence ao zerar', () => {
  const state = h.createHuntState(
    [{ id: 'main', cx: 500, foot: 1040, weaponId: 'hammer' }],
    { versus: true, cursorFiniteHp: true, cursorMaxHp: 30, displays: [DISPLAY_A] },
  );
  state.actors[0].attackCooldownMs = 0;
  h.stepHunt(state, 0.016, { x: 540, y: 1010 }, [DISPLAY_A]);
  assert.equal(state.cursorHp, 12);
  assert.equal(state.winner, null);

  state.actors[0].attackCooldownMs = 0;
  h.stepHunt(state, 0.016, { x: 540, y: 1010 }, [DISPLAY_A]);
  assert.equal(state.cursorHp, 0);
  assert.equal(state.cursorDefeated, true);
  assert.equal(state.winner, 'claude');
});

test('modo Contra-ataque: pistola inimiga dispara projétil que acerta cursor; vida infinita nunca derrota', () => {
  const state = h.createHuntState(
    [{ id: 'main', cx: 400, foot: 1040, weaponId: 'gun' }],
    { versus: true, cursorFiniteHp: false, cursorMaxHp: 50, displays: [DISPLAY_A] },
  );
  state.actors[0].attackCooldownMs = 0;
  h.stepHunt(state, 0.016, { x: 650, y: 1010 }, [DISPLAY_A]);
  assert.equal(state.enemyProjectiles.length, 1);

  let cursorHit = false;
  for (let i = 0; i < 40; i++) {
    h.stepHunt(state, 0.016, { x: 650, y: 1010 }, [DISPLAY_A]);
    if (state.recentCursorHits.length > 0) {
      cursorHit = true;
      break;
    }
  }
  assert.equal(cursorHit, true, 'projétil inimigo deve acertar o cursor');
  assert.equal(state.cursorDefeated, false);
  assert.equal(state.winner, null);
  assert.equal(state.cursorHp, 50);
});
