const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../src/main/mascotLogic');

const MIN = 60000;
const NOW = 1_800_000_000_000;
const ok = (session, weekly, extra = {}) => ({ state: 'ok', data: { session: { pct: session, resetsAt: NOW + 100 * MIN }, weekly: { pct: weekly, resetsAt: NOW + 3 * 1440 * MIN } }, forecast: { session: { status: 'safe' }, weekly: { status: 'safe' } }, ...extra });

test('emotion: uma por vez, na prioridade do plano', () => {
  assert.equal(m.emotion(ok(20, 30), NOW), 'feliz');
  assert.equal(m.emotion(ok(20, 51), NOW), 'cansado');
  assert.equal(m.emotion(ok(20, 80, { forecast: { session: { status: 'range' }, weekly: { status: 'safe' } } }), NOW), 'preocupado');
  assert.equal(m.emotion(ok(20, 80, { state: 'offline', forecast: { session: { status: 'range' } } }), NOW), 'confuso');
  assert.equal(m.emotion(ok(100, 80, { state: 'offline' }), NOW), 'morto');
  assert.equal(m.emotion(ok(40, 100), NOW), 'morto');
});

test('emotion: confuso sem dados, com token expirado e com limite de consultas longo', () => {
  assert.equal(m.emotion({ state: 'loading', data: null }, NOW), 'confuso');
  assert.equal(m.emotion(ok(10, 10, { state: 'auth' }), NOW), 'confuso');
  assert.equal(m.emotion(ok(10, 10, { state: 'ratelimit', nextAt: NOW + 5 * MIN }), NOW), 'confuso');
  assert.equal(m.emotion(ok(10, 10, { state: 'ratelimit', nextAt: NOW + MIN }), NOW), 'feliz'); // limite curto: segue normal
  assert.equal(m.emotion(ok(10, 10, { state: 'loading' }), NOW), 'feliz'); // atualizando com dado na mão
});

test('summary: texto do balão ao passar o mouse', () => {
  assert.equal(m.summary(ok(62, 37), NOW), 'Sessão 62%, reset em 1h40\nSemanal 37%, reset em 3d0h');
  assert.equal(m.summary({ data: { session: { pct: 5, resetsAt: null }, weekly: null } }, NOW), 'Sessão 5%');
  assert.equal(m.summary({ data: null }, NOW), 'Sem dados de uso');
});

test('nextWalkDelayMs: um trecho a cada 2 a 5 min no normal; raro e frequente ajustam', () => {
  assert.equal(m.nextWalkDelayMs('normal', 0), 2 * MIN);
  assert.ok(m.nextWalkDelayMs('normal', 0.999) <= 5 * MIN);
  assert.ok(m.nextWalkDelayMs('rare', 0) >= 5 * MIN);
  assert.ok(m.nextWalkDelayMs('often', 0.999) <= 2 * MIN);
  assert.equal(m.nextWalkDelayMs('??', 0), 2 * MIN);
});

test('planWalk: trecho curto para um dos lados', () => {
  assert.deepEqual(m.planWalk(0.1, 0), { dir: -1, distance: 90 });
  const p = m.planWalk(0.9, 0.999);
  assert.equal(p.dir, 1);
  assert.ok(p.distance <= 310);
});

// Dois monitores lado a lado; o da direita tem a barra de tarefas mais alta (chão 40 px acima).
const A = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const B = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1000 } };
const C = { id: 3, bounds: { x: 0, y: 1080, width: 1920, height: 1080 }, workArea: { x: 0, y: 1080, width: 1920, height: 1040 } }; // embaixo do A

test('neighbor e displayAt: só vale vizinho lateral', () => {
  assert.equal(m.neighbor([A, B, C], A, 1).id, 2);
  assert.equal(m.neighbor([A, B, C], A, -1), null);
  assert.equal(m.neighbor([A, B, C], B, -1).id, 1);
  assert.equal(m.neighbor([A, C], A, 1), null); // o de baixo não é vizinho
  assert.equal(m.displayAt([A, B], 2000, 500).id, 2);
  assert.equal(m.displayAt([A, B], -500, 500).id, 1); // fora de tudo: o mais próximo
  assert.equal(m.groundOf(A), 1040);
});

test('stepWalk: anda, termina o trecho e dá meia-volta sem vizinho', () => {
  const walk = m.stepWalk({ cx: 500, dir: 1, left: 100 }, 0.1, A, [A]);
  assert.equal(walk.type, 'walk');
  assert.ok(Math.abs(walk.cx - (500 + m.WALK_SPEED * 0.1)) < 1e-9);
  assert.equal(m.stepWalk({ cx: 500, dir: 1, left: 3 }, 0.1, A, [A]).type, 'done');
  const turn = m.stepWalk({ cx: 1920 - m.HALF_W - 1, dir: 1, left: 200 }, 0.1, A, [A]);
  assert.equal(turn.type, 'walk');
  assert.equal(turn.dir, -1);
  assert.equal(turn.cx, 1920 - m.HALF_W);
});

test('stepWalk: atravessa para o vizinho no mesmo nível, cai se for mais baixo e pula se for mais alto', () => {
  const B2 = { ...B, workArea: { ...B.workArea, height: 1040 } };
  assert.equal(m.stepWalk({ cx: 1919, dir: 1, left: 200 }, 0.1, A, [A, B2]).type, 'cross');
  // de B (chão 1000) para A (chão 1040): cai
  const fall = m.stepWalk({ cx: 1921, dir: -1, left: 200 }, 0.1, B, [A, B]);
  assert.equal(fall.type, 'fall');
  assert.equal(fall.to.id, 1);
  assert.ok(fall.vx < 0);
  // de A para B: pula antes da borda
  const jump = m.stepWalk({ cx: 1920 - m.HALF_W - 1, dir: 1, left: 200 }, 0.1, A, [A, B]);
  assert.equal(jump.type, 'jump');
  assert.ok(jump.vy < 0 && jump.vx > 0);
});

test('stepWalk: recém-chegado a um monitor, encostado na borda de trás, segue em frente', () => {
  // acabou de cair de B para A e continua para a esquerda, ainda dentro da margem da borda direita de A
  const r = m.stepWalk({ cx: 1919 - 5, dir: -1, left: 80 }, 0.1, A, [A, B]);
  assert.equal(r.type, 'walk');
  assert.equal(r.dir, -1);
  assert.ok(r.cx < 1914);
});

test('stepWalk: velocidade de corrida e parar na borda quando vai até o mouse', () => {
  const run = m.stepWalk({ cx: 500, dir: 1, left: 400, speed: m.RUN_SPEED }, 0.1, A, [A]);
  assert.ok(Math.abs(run.cx - 520) < 1e-9);
  const edge = m.stepWalk({ cx: 1920 - m.HALF_W - 1, dir: 1, left: 400, stopAtEdge: true }, 0.1, A, [A]);
  assert.equal(edge.type, 'done');
  assert.equal(edge.cx, 1920 - m.HALF_W);
});

test('planGoTo: direção e distância até o ponteiro; perto demais não anda', () => {
  assert.deepEqual(m.planGoTo(500, 900), { dir: 1, distance: 400 });
  assert.deepEqual(m.planGoTo(500, 100), { dir: -1, distance: 400 });
  assert.equal(m.planGoTo(500, 505), null);
});

test('shownEmotion: temporária > fixada > a que vem do uso', () => {
  assert.equal(m.shownEmotion('cansado', 'auto', null), 'cansado');
  assert.equal(m.shownEmotion('cansado', 'feliz', null), 'feliz');
  assert.equal(m.shownEmotion('cansado', 'feliz', 'confuso'), 'confuso');
  assert.equal(m.shownEmotion('cansado', 'qualquer', 'outra'), 'cansado');
});

test('detectReset: porcentagem caiu e o reset pulou para a frente', () => {
  const at = (pct, resetsAt) => ({ pct, resetsAt });
  const H5 = 5 * 60 * MIN;
  assert.equal(m.detectReset({ session: at(80, NOW) }, { session: at(2, NOW + H5) }), 'session');
  assert.equal(m.detectReset({ session: at(80, NOW) }, { session: at(0, null) }), 'session'); // janela acabou, sem sessão nova
  assert.equal(m.detectReset({ session: at(10, NOW), weekly: at(90, NOW) }, { session: at(11, NOW), weekly: at(1, NOW + 7 * 24 * 60 * MIN) }), 'weekly');
  assert.equal(m.detectReset({ session: at(80, NOW) }, { session: at(81, NOW + 1000) }), null); // uso normal
  assert.equal(m.detectReset({ session: at(80, NOW) }, { session: at(40, NOW + 5000) }), null); // caiu sem virar a janela (demonstração)
  assert.equal(m.detectReset({ session: at(2, NOW) }, { session: at(0, NOW + H5) }), null); // quase nada usado: sem festa
  assert.equal(m.detectReset(null, { session: at(0, NOW) }), null);
});

test('gaze: olha para o ponteiro quando está perto', () => {
  const eye = { x: 1000, y: 900 };
  assert.deepEqual(m.gaze({ x: 1200, y: 900 }, eye), { x: 1, y: 0 });
  assert.deepEqual(m.gaze({ x: 800, y: 700 }, eye), { x: -1, y: -1 });
  assert.deepEqual(m.gaze({ x: 1010, y: 1000 }, eye), { x: 0, y: 1 });
  assert.deepEqual(m.gaze({ x: 1010, y: 910 }, eye), { x: 0, y: 0 });
  assert.deepEqual(m.gaze({ x: 100, y: 100 }, eye), { x: 0, y: 0 }); // longe
});

test('bars: barra de vida mostra o que resta', () => {
  assert.deepEqual(m.bars({ session: { pct: 62 }, weekly: { pct: 37 } }), { session: 38, weekly: 63 });
  assert.deepEqual(m.bars({ session: { pct: 130 }, weekly: null }), { session: 0, weekly: null });
  assert.deepEqual(m.bars(null), { session: null, weekly: null });
});

test('stepAir: cai com gravidade, pousa só descendo, e o pulo alcança o chão mais alto', () => {
  let s = { cx: 100, foot: 500, vx: 0, vy: 0 };
  let t = 0;
  while (!s.landed && t < 5) { s = { vx: 0, ...m.stepAir(s, 1 / 60, 1040) }; t += 1 / 60; }
  assert.equal(s.foot, 1040);
  assert.ok(Math.abs(t - Math.sqrt((2 * 540) / m.GRAVITY)) < 0.05); // tempo de queda livre

  // pulo de A (1040) para B (1000): sobe acima de 1000 e pousa em 1000 já do outro lado
  let j = { cx: 1920 - m.HALF_W, foot: 1040, vx: 210, vy: m.jumpVelocity(40) };
  let top = j.foot;
  for (let i = 0; i < 600 && !j.landed; i++) {
    const ground = j.cx >= 1920 ? 1000 : 1040;
    j = { vx: 210, ...m.stepAir(j, 1 / 60, ground) };
    top = Math.min(top, j.foot);
  }
  assert.ok(top < 1000 - 20, `subiu até ${top}`);
  assert.equal(j.foot, 1000);
  assert.ok(j.cx > 1920 + m.HALF_W, 'pousou inteiro no outro monitor');
});

test('parseForeground e isFullscreen: tela cheia cobre o monitor; área de trabalho e janela maximizada não contam', () => {
  const rects = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: 1920, y: 0, width: 2560, height: 1440 }];
  const fg = (text) => m.parseForeground(text);
  assert.deepEqual(fg('0,0,1920,1080,Chrome_WidgetWin_1\r\n'), { rect: { left: 0, top: 0, right: 1920, bottom: 1080 }, className: 'Chrome_WidgetWin_1' });
  assert.equal(m.isFullscreen(fg('0,0,1920,1080,Chrome_WidgetWin_1'), rects), true);
  assert.equal(m.isFullscreen(fg('1920,0,4480,1440,UnityWndClass'), rects), true);
  assert.equal(m.isFullscreen(fg('0,0,1920,1080,WorkerW'), rects), false);
  assert.equal(m.isFullscreen(fg('-8,-8,1928,1048,Notepad'), rects), false); // maximizada: não cobre a barra de tarefas
  assert.equal(m.isFullscreen(fg('100,100,900,700,Notepad'), rects), false);
  assert.equal(m.parseForeground('erro qualquer'), null);
  assert.equal(m.isFullscreen(null, rects), false);
});

test('balloonPosition: acima do mascote, abaixo se não couber, sempre dentro da tela', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const content = { width: 236, height: 430 };
  const win = { width: 308, height: 520 };
  // no chão, no meio: painel centralizado acima
  assert.deepEqual(m.balloonPosition({ x: 968, y: 980, width: 64, height: 60 }, content, win, area), { x: 1000 - 118 - 72, y: 980 - 430 - 10 });
  // no canto direito: encosta na margem
  assert.equal(m.balloonPosition({ x: 1850, y: 980, width: 64, height: 60 }, content, win, area).x, 1920 - 236 - 8 - 72);
  // no alto da tela: abre embaixo
  assert.equal(m.balloonPosition({ x: 500, y: 50, width: 64, height: 60 }, content, win, area).y, 120);
  // no canto esquerdo: o painel começa na margem
  assert.equal(m.balloonPosition({ x: 0, y: 980, width: 64, height: 60 }, content, win, area).x, 8 - 72);
});

test('stepWalk: respeita halfW customizado para mascotes menores', () => {
  const r = m.stepWalk({ cx: 1920 - 20, dir: 1, left: 100, halfW: 16, stopAtEdge: true }, 0.1, A, [A]);
  assert.equal(r.type, 'done');
  assert.equal(r.cx, 1920 - 16);
});

test('SHAKE_CONFUSE_MS é 6000 ms', () => {
  assert.equal(m.SHAKE_CONFUSE_MS, 6000);
});

test('createShakeDetector: detecta chacoalhão rápido horizontal e vertical', () => {
  const det = m.createShakeDetector({ windowMs: 650, minReversals: 4, minSpanPx: 35 });
  const t = 1000;
  // Horizontal: L -> R -> L -> R -> L -> R
  assert.equal(det.record(100, 200, t), false);
  assert.equal(det.record(160, 202, t + 60), false);
  assert.equal(det.record(100, 198, t + 120), false);
  assert.equal(det.record(160, 201, t + 180), false);
  assert.equal(det.record(100, 199, t + 240), false);
  assert.equal(det.record(160, 200, t + 300), true);

  // reset limpa o histórico
  det.reset();
  assert.equal(det.record(100, 200, t + 350), false);

  // Vertical: cima -> baixo repetido
  const vdet = m.createShakeDetector({ windowMs: 650, minReversals: 4, minSpanPx: 35 });
  assert.equal(vdet.record(300, 100, t), false);
  assert.equal(vdet.record(301, 150, t + 50), false);
  assert.equal(vdet.record(299, 100, t + 100), false);
  assert.equal(vdet.record(300, 150, t + 150), false);
  assert.equal(vdet.record(300, 100, t + 200), false);
  assert.equal(vdet.record(300, 150, t + 250), true);
});

test('createShakeDetector: ignora arrasto suave, micro-tremor, amplitude pequena e fora da janela', () => {
  const det = m.createShakeDetector({ windowMs: 650, minReversals: 4, minSpanPx: 35 });
  const t = 2000;
  // Arrasto contínuo para a direita com pequenas oscilações de 2px
  const smooth = [[100, 100], [140, 100], [138, 101], [180, 100], [178, 99], [220, 100], [219, 100], [260, 100]];
  for (let i = 0; i < smooth.length; i++) {
    assert.equal(det.record(smooth[i][0], smooth[i][1], t + i * 40), false);
  }

  // Chacoalhão com amplitude menor que minSpanPx (20px < 35px)
  det.reset();
  for (let i = 0; i < 8; i++) {
    assert.equal(det.record(100 + (i % 2 === 0 ? 0 : 20), 100, t + i * 40), false);
  }

  // Inversões lentas demais (expiram da janela de 650ms)
  det.reset();
  for (let i = 0; i < 8; i++) {
    assert.equal(det.record(100 + (i % 2 === 0 ? 0 : 60), 100, t + i * 300), false);
  }

  // Entradas inválidas não quebram
  assert.equal(det.record(NaN, 100, t), false);
});

test('computeSafeMaxChildren: calcula limite por CPU/RAM e reduz quando avgTickMs > 28', () => {
  const GB = 1024 ** 3;
  assert.equal(m.computeSafeMaxChildren({ cpuCount: 2, totalMemBytes: 4 * GB }), 2);
  assert.equal(m.computeSafeMaxChildren({ cpuCount: 4, totalMemBytes: 8 * GB }), 5);
  assert.equal(m.computeSafeMaxChildren({ cpuCount: 8, totalMemBytes: 16 * GB }), 8);
  assert.equal(m.computeSafeMaxChildren({ cpuCount: 16, totalMemBytes: 32 * GB }), 10);
  // Sem redução até 28ms
  assert.equal(m.computeSafeMaxChildren({ cpuCount: 8, totalMemBytes: 16 * GB, avgTickMs: 28 }), 8);
  // Com lag (> 28ms), reduz dinamicamente
  const throttled = m.computeSafeMaxChildren({ cpuCount: 8, totalMemBytes: 16 * GB, avgTickMs: 45 });
  assert.ok(throttled < 8 && throttled >= 0);
  assert.equal(m.computeSafeMaxChildren({ cpuCount: 4, totalMemBytes: 8 * GB, avgTickMs: 120 }), 0);
  // Sem parâmetros usa fallback válido entre 2 e 10
  const def = m.computeSafeMaxChildren();
  assert.ok(def >= 2 && def <= 10);
});

test('routeConversationSpeech: roteia 1 sessão para main e múltiplas sessões 1-para-1 com filhos', () => {
  // Sessão única -> sempre main
  const r1 = m.routeConversationSpeech('s1', ['s1'], ['child-1', 'child-2'], { old: 'child-1' });
  assert.equal(r1.targetId, 'main');
  assert.deepEqual(r1.map, { s1: 'main' });

  // Múltiplas sessões: primária fica no main, extras pegam filhos disponíveis
  const r2 = m.routeConversationSpeech('s2', ['s1', 's2'], ['child-1', 'child-2'], r1.map);
  assert.equal(r2.targetId, 'child-1');
  assert.deepEqual(r2.map, { s1: 'main', s2: 'child-1' });

  // Terceira sessão pega o próximo filho livre, mantendo s2 no child-1 (pegajoso)
  const prevFrozen = Object.freeze({ ...r2.map });
  const r3 = m.routeConversationSpeech('s3', ['s1', 's2', 's3'], ['child-1', 'child-2'], prevFrozen);
  assert.equal(r3.targetId, 'child-2');
  assert.deepEqual(r3.map, { s1: 'main', s2: 'child-1', s3: 'child-2' });

  // Sessão primária falando durante múltiplas sessões continua no main
  const rMain = m.routeConversationSpeech('s1', ['s1', 's2', 's3'], ['child-1', 'child-2'], r3.map);
  assert.equal(rMain.targetId, 'main');

  // Sessão s2 encerrou: limpa s2, s3 mantém child-2 e s4 reutiliza child-1
  const r4 = m.routeConversationSpeech('s4', ['s1', 's3', 's4'], ['child-1', 'child-2'], r3.map);
  assert.equal(r4.targetId, 'child-1');
  assert.deepEqual(r4.map, { s1: 'main', s3: 'child-2', s4: 'child-1' });

  // Sem filhos disponíveis: cai para main
  const rNoChild = m.routeConversationSpeech('s2', ['s1', 's2'], [], {});
  assert.equal(rNoChild.targetId, 'main');

  // Mais sessões que filhos: excedente cai para main
  const rOverflow = m.routeConversationSpeech('s3', ['s1', 's2', 's3'], ['child-1'], { s1: 'main', s2: 'child-1' });
  assert.equal(rOverflow.targetId, 'main');
});

test('resolveMascotCollisions: separa mascotes sobrepostos respeitando bordas e ignorando drag/air', () => {
  const d = { id: 1, bounds: { x: 0, y: 0, width: 1000, height: 800 }, workArea: { x: 0, y: 0, width: 1000, height: 760 } };
  // Dois mascotes no mesmo cx -> empurra para lados opostos
  const r1 = m.resolveMascotCollisions([
    { id: 'main', cx: 400, foot: 760, scale: 1, mode: 'idle', cur: d },
    { id: 'child-1', cx: 400, foot: 760, scale: 1, mode: 'idle', cur: d },
  ], 0.05);
  assert.equal(r1.hasOverlap, true);
  assert.ok(r1.positions.main < 400);
  assert.ok(r1.positions['child-1'] > 400);

  // Mascotes já distantes -> sem movimento
  const r2 = m.resolveMascotCollisions([
    { id: 'main', cx: 200, foot: 760, scale: 1, mode: 'idle', cur: d },
    { id: 'child-1', cx: 320, foot: 760, scale: 1, mode: 'idle', cur: d },
  ], 0.05);
  assert.equal(r2.hasOverlap, false);
  assert.deepEqual(r2.movedIds, []);

  // Mascote em drag é ignorado
  const r3 = m.resolveMascotCollisions([
    { id: 'main', cx: 400, foot: 760, scale: 1, mode: 'drag', cur: d },
    { id: 'child-1', cx: 400, foot: 760, scale: 1, mode: 'idle', cur: d },
  ], 0.05);
  assert.equal(r3.hasOverlap, false);

  // Encostado na borda esquerda: empurra apenas o outro para a direita
  const r4 = m.resolveMascotCollisions([
    { id: 'main', cx: 32, foot: 760, scale: 1, mode: 'idle', cur: d },
    { id: 'child-1', cx: 40, foot: 760, scale: 1, mode: 'idle', cur: d },
  ], 0.05);
  assert.equal(r4.positions.main, 32);
  assert.ok(r4.positions['child-1'] > 40);
});

test('planGoToFormation: posiciona vários mascotes lado a lado sem sobrepor nem cruzar', () => {
  const d = { id: 1, bounds: { x: 0, y: 0, width: 1000, height: 800 }, workArea: { x: 0, y: 0, width: 1000, height: 760 } };
  const slots = m.planGoToFormation([
    { id: 'child-1', cx: 700, scale: 0.75 },
    { id: 'main', cx: 200, scale: 1 },
    { id: 'child-2', cx: 450, scale: 0.75 },
  ], 500, d);
  assert.equal(slots.length, 3);
  // Preserva ordem esquerda -> direita (main, child-2, child-1)
  assert.deepEqual(slots.map((s) => s.id), ['main', 'child-2', 'child-1']);
  // Distância entre vizinhos >= soma dos meios-larguras + folga
  assert.ok(slots[1].slotX - slots[0].slotX >= m.HALF_W * 1 + m.HALF_W * 0.75 + 8 - 1);
  assert.ok(slots[2].slotX - slots[1].slotX >= m.HALF_W * 0.75 + m.HALF_W * 0.75 + 8 - 1);

  // Perto da borda direita: toda a formação fica dentro do monitor
  const edgeSlots = m.planGoToFormation([
    { id: 'main', cx: 100, scale: 1 },
    { id: 'child-1', cx: 200, scale: 1 },
  ], 995, d);
  assert.ok(edgeSlots[1].slotX <= 1000 - m.HALF_W);
  assert.ok(edgeSlots[1].slotX - edgeSlots[0].slotX >= m.HALF_W * 2 + 8 - 1);
});
