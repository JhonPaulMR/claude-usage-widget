// Regras puras do mascote (sem Electron): emoção, resumo, passeio, gravidade e troca de monitor.
// Posição do mascote = ponto dos pés: cx (centro, horizontal) e foot (base, vertical), em pixels de tela.

const MIN = 60000;
const GRAVITY = 2600; // px/s²
const WALK_SPEED = 70; // px/s
const RUN_SPEED = 200; // px/s quando é chamado até o mouse
const JUMP_SPEED_X = 210; // px/s ao pular para um chão mais alto
const JUMP_CLEARANCE = 36; // quanto o pulo passa acima do chão de destino
const HALF_W = 32; // meia largura do desenho (16 px x escala 4)
const LONG_RATELIMIT_MS = 2 * MIN;
const ADJ_TOLERANCE = 4;
const SHAKE_CONFUSE_MS = 6000;

// Uma emoção por vez, nesta prioridade: morto > confuso > preocupado > cansado > feliz.
// p: o payload enviado à interface ({ state, data, forecast, nextAt }).
function emotion(p, now = Date.now()) {
  const d = p && p.data;
  const pct = (x) => (x && typeof x.pct === 'number' ? x.pct : null);
  if (d && (pct(d.session) >= 100 || pct(d.weekly) >= 100)) return 'morto';
  const state = p && p.state;
  if (!d || ['offline', 'auth', 'format', 'server', 'error'].includes(state)) return 'confuso';
  if (state === 'ratelimit' && p.nextAt && p.nextAt - now > LONG_RATELIMIT_MS) return 'confuso';
  const fc = p.forecast || {};
  if ((fc.session && fc.session.status === 'range') || (fc.weekly && fc.weekly.status === 'range')) return 'preocupado';
  if (pct(d.weekly) > 50) return 'cansado';
  return 'feliz';
}

function countdown(ms) {
  const totalMin = Math.max(0, Math.ceil(ms / MIN));
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d > 0) return `${d}d${h}h`;
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}`;
  return `${m}min`;
}

// Texto do balão ao passar o mouse: "Sessão 62%, reset em 1h40".
function summary(p, now = Date.now()) {
  const d = p && p.data;
  const part = (label, item) => {
    if (!item || typeof item.pct !== 'number') return null;
    const reset = item.resetsAt && item.resetsAt > now ? `, reset em ${countdown(item.resetsAt - now)}` : '';
    return `${label} ${Math.round(item.pct)}%${reset}`;
  };
  const lines = d ? [part('Sessão', d.session), part('Semanal', d.weekly)].filter(Boolean) : [];
  return lines.length ? lines.join('\n') : 'Sem dados de uso';
}

// Espera até o próximo trecho de passeio. freq: 'rare' | 'normal' | 'often'; rand em [0, 1).
const WALK_GAPS = { rare: [5 * MIN, 10 * MIN], normal: [2 * MIN, 5 * MIN], often: [30000, 2 * MIN] };
function nextWalkDelayMs(freq, rand = Math.random()) {
  const [lo, hi] = WALK_GAPS[freq] || WALK_GAPS.normal;
  return Math.round(lo + rand * (hi - lo));
}

// Trecho curto: direção e distância sorteadas. Devolve { dir, distance }.
function planWalk(randDir = Math.random(), randDist = Math.random()) {
  return { dir: randDir < 0.5 ? -1 : 1, distance: Math.round(90 + randDist * 220) };
}

// Monitores: [{ id, bounds: {x,y,width,height}, workArea: {...} }]. O chão é o topo da barra de tarefas.
const groundOf = (display) => display.workArea.y + display.workArea.height;

function displayAt(displays, x, y) {
  const inside = displays.find((d) => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height);
  if (inside) return inside;
  let best = null, bestDist = Infinity;
  for (const d of displays) {
    const dx = Math.max(d.bounds.x - x, 0, x - (d.bounds.x + d.bounds.width));
    const dy = Math.max(d.bounds.y - y, 0, y - (d.bounds.y + d.bounds.height));
    if (dx * dx + dy * dy < bestDist) { bestDist = dx * dx + dy * dy; best = d; }
  }
  return best;
}

// Vizinho colado no lado para onde ele anda (dir -1 esquerda, +1 direita) e com alguma altura em comum.
function neighbor(displays, cur, dir) {
  const edge = dir > 0 ? cur.bounds.x + cur.bounds.width : cur.bounds.x;
  return displays.find((d) => {
    if (d.id === cur.id) return false;
    const touch = dir > 0 ? d.bounds.x : d.bounds.x + d.bounds.width;
    const overlap = Math.min(d.bounds.y + d.bounds.height, cur.bounds.y + cur.bounds.height) - Math.max(d.bounds.y, cur.bounds.y);
    return Math.abs(touch - edge) <= ADJ_TOLERANCE && overlap > 0;
  }) || null;
}

// Velocidade vertical inicial (negativa = para cima) para subir `rise` px e sobrar a folga do pulo.
function jumpVelocity(rise) {
  return -Math.sqrt(2 * GRAVITY * (Math.max(0, rise) + JUMP_CLEARANCE));
}

// Um passo no ar. Devolve { cx, foot, vy, landed }. Só pousa descendo.
function stepAir(s, dt, ground) {
  const vy = s.vy + GRAVITY * dt;
  const foot = s.foot + (s.vy + vy) / 2 * dt;
  const cx = s.cx + (s.vx || 0) * dt;
  if (vy >= 0 && foot >= ground) return { cx, foot: ground, vy: 0, landed: true };
  return { cx, foot, vy, landed: false };
}

// Um passo andando no chão. s: { cx, dir, left (px que faltam), speed?, stopAtEdge? }; cur: monitor atual.
// stopAtEdge: sem vizinho, para na borda em vez de dar meia-volta (indo até o mouse).
// Devolve o que aconteceu:
//   { type: 'walk', cx, left, dir }                 seguiu andando (dir muda ao dar meia-volta)
//   { type: 'done', cx }                            terminou o trecho
//   { type: 'cross', cx, to }                       passou para o vizinho no mesmo nível
//   { type: 'fall', cx, to, vx }                    o chão do vizinho é mais baixo: cai
//   { type: 'jump', cx, to, vx, vy }                o chão do vizinho é mais alto: pula
function stepWalk(s, dt, cur, displays) {
  const speed = s.speed || WALK_SPEED;
  const move = Math.min(speed * dt, s.left);
  let cx = s.cx + s.dir * move;
  const left = s.left - move;
  const halfW = Number.isFinite(s.halfW) && s.halfW > 0 ? s.halfW : HALF_W;
  const minX = cur.bounds.x + halfW;
  const maxX = cur.bounds.x + cur.bounds.width - halfW;
  const next = neighbor(displays, cur, s.dir);
  // Só importa a borda para onde ele anda: logo depois de entrar num monitor ele ainda está
  // encostado na borda de trás, e isso não é motivo para dar meia-volta.
  const atEdge = s.dir > 0 ? cx > maxX : cx < minX;

  if (!next) {
    if (atEdge) {
      cx = Math.max(minX, Math.min(maxX, cx));
      return left > 0 && !s.stopAtEdge ? { type: 'walk', cx, left, dir: -s.dir } : { type: 'done', cx };
    }
    return left > 0 ? { type: 'walk', cx, left, dir: s.dir } : { type: 'done', cx };
  }

  const rise = groundOf(cur) - groundOf(next); // > 0: o vizinho é mais alto
  if (rise > 0 && atEdge) {
    return { type: 'jump', cx: Math.max(minX, Math.min(maxX, cx)), to: next, vx: s.dir * JUMP_SPEED_X, vy: jumpVelocity(rise) };
  }
  const crossed = s.dir > 0 ? cx >= cur.bounds.x + cur.bounds.width : cx < cur.bounds.x;
  if (crossed) {
    if (rise < 0) return { type: 'fall', cx, to: next, vx: s.dir * speed };
    return { type: 'cross', cx, to: next, left };
  }
  return left > 0 ? { type: 'walk', cx, left, dir: s.dir } : { type: 'done', cx };
}

// Ir andando até um ponto da tela (o ponteiro do mouse). Devolve { dir, distance } ou null se já está lá.
function planGoTo(cx, targetX, minDistance = 12) {
  const delta = targetX - cx;
  if (Math.abs(delta) < minDistance) return null;
  return { dir: delta < 0 ? -1 : 1, distance: Math.abs(delta) };
}

// Reação mostrada: a escolhida por um tempo, senão a fixada, senão a que vem do uso.
const EMOTES = ['neutro', 'feliz', 'cansado', 'preocupado', 'confuso', 'morto'];
function shownEmotion(real, fixed, temp) {
  if (EMOTES.includes(temp)) return temp;
  if (EMOTES.includes(fixed)) return fixed;
  return real;
}

// A janela de limite virou? (compara o dado anterior com o novo.) Devolve 'session', 'weekly' ou null.
// Vale quando a porcentagem cai e o horário de reset pulou para a frente (ou deixou de existir).
const RESET_GAP_MS = 10 * MIN;
function detectReset(prev, next) {
  for (const name of ['session', 'weekly']) {
    const a = prev && prev[name];
    const b = next && next[name];
    if (!a || !b || typeof a.pct !== 'number' || typeof b.pct !== 'number') continue;
    if (a.pct < 5 || b.pct >= a.pct) continue;
    const jumped = !a.resetsAt || !b.resetsAt || b.resetsAt - a.resetsAt > RESET_GAP_MS;
    if (jumped) return name;
  }
  return null;
}

// Para onde os olhos apontam: { x, y } com -1, 0 ou 1. Longe demais, olha para a frente.
// eye: centro do rosto na tela; cursor: ponteiro.
const GAZE_RANGE = 450;
function gaze(cursor, eye) {
  const dx = cursor.x - eye.x;
  const dy = cursor.y - eye.y;
  if (Math.hypot(dx, dy) > GAZE_RANGE) return { x: 0, y: 0 };
  return { x: dx < -45 ? -1 : dx > 45 ? 1 : 0, y: dy < -60 ? -1 : dy > 60 ? 1 : 0 };
}

// Barra de vida: o que resta de cada limite (100 - uso). null quando não há dado.
function bars(data) {
  const left = (item) => (item && typeof item.pct === 'number' ? Math.max(0, Math.min(100, 100 - item.pct)) : null);
  return { session: left(data && data.session), weekly: left(data && data.weekly) };
}

// Saída do PowerShell "esq,topo,dir,base,classe" -> { rect, className } ou null.
function parseForeground(text) {
  const m = /^\s*(-?\d+),(-?\d+),(-?\d+),(-?\d+),(.*?)\s*$/.exec(String(text || ''));
  if (!m) return null;
  return { rect: { left: +m[1], top: +m[2], right: +m[3], bottom: +m[4] }, className: m[5] };
}

// A janela em primeiro plano cobre um monitor inteiro? (rects dos monitores em pixels físicos.)
// A área de trabalho também cobre a tela inteira, mas não conta como aplicativo em tela cheia.
const DESKTOP_CLASSES = ['Progman', 'WorkerW', 'Shell_TrayWnd', ''];
function isFullscreen(fg, displayRects) {
  if (!fg || DESKTOP_CLASSES.includes(fg.className)) return false;
  const r = fg.rect;
  return displayRects.some((d) => r.left <= d.x + 1 && r.top <= d.y + 1 && r.right >= d.x + d.width - 1 && r.bottom >= d.y + d.height - 1);
}

// Onde abrir o balão com o painel: acima do mascote, ou abaixo se não couber; sempre dentro da área útil.
// sprite: { x, y, width, height } na tela; content: tamanho do painel; win: tamanho da janela do painel
// (o painel fica encostado no canto superior direito dela). Devolve { x, y } da janela.
function balloonPosition(sprite, content, win, area, gap = 10) {
  const margin = 8;
  const centerX = sprite.x + sprite.width / 2;
  const left = Math.max(area.x + margin, Math.min(centerX - content.width / 2, area.x + area.width - content.width - margin));
  let top = sprite.y - content.height - gap;
  if (top < area.y + margin) top = sprite.y + sprite.height + gap;
  top = Math.min(top, area.y + area.height - content.height - margin);
  return { x: Math.round(left - (win.width - content.width)), y: Math.round(Math.max(area.y + margin, top)) };
}

// Conta inversões significativas de direção num eixo (ignora micro-tremor abaixo de swingMin).
function countReversals(values, swingMin) {
  if (values.length < 2) return 0;
  let anchor = values[0];
  let dir = 0;
  let reversals = 0;
  for (let i = 1; i < values.length; i++) {
    const v = values[i];
    if (dir === 0) {
      if (v - anchor >= swingMin) { dir = 1; anchor = v; }
      else if (anchor - v >= swingMin) { dir = -1; anchor = v; }
    } else if (dir === 1) {
      if (v > anchor) anchor = v;
      else if (anchor - v >= swingMin) { reversals++; dir = -1; anchor = v; }
    } else {
      if (v < anchor) anchor = v;
      else if (v - anchor >= swingMin) { reversals++; dir = 1; anchor = v; }
    }
  }
  return reversals;
}

// Detector puro de chacoalhão rápido durante o arrasto (alimentado com x, y, now).
function createShakeDetector({ windowMs = 650, minReversals = 4, minSpanPx = 35 } = {}) {
  let points = [];
  const swingMin = Math.max(4, Math.min(12, minSpanPx * 0.3));

  return {
    record(x, y, now = Date.now()) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(now)) return false;
      points.push({ x, y, now });
      const cutoff = now - windowMs;
      while (points.length && points[0].now < cutoff) points.shift();
      if (points.length < 3) return false;

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      const xs = [];
      const ys = [];
      for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
        xs.push(p.x);
        ys.push(p.y);
      }
      const spanX = maxX - minX;
      const spanY = maxY - minY;
      if (spanX >= minSpanPx && countReversals(xs, swingMin) >= minReversals) return true;
      if (spanY >= minSpanPx && countReversals(ys, swingMin) >= minReversals) return true;
      return false;
    },
    reset() {
      points = [];
    },
  };
}

// Limite seguro de filhos simultâneos conforme CPU, RAM e tempo médio do tick (para não travar PCs fracos).
function computeSafeMaxChildren({ cpuCount, totalMemBytes, avgTickMs = 0 } = {}) {
  const cpus = Number.isFinite(cpuCount) && cpuCount > 0 ? cpuCount : 4;
  const gb = (Number.isFinite(totalMemBytes) && totalMemBytes > 0 ? totalMemBytes : 8 * 1024 ** 3) / (1024 ** 3);
  const ramCap = gb <= 4 ? 2 : gb <= 8 ? 5 : gb <= 16 ? 8 : 10;
  const cpuCap = cpus <= 2 ? 2 : cpus <= 4 ? 5 : cpus <= 8 ? 8 : 10;
  let cap = Math.max(2, Math.min(10, Math.min(ramCap, cpuCap)));
  if (Number.isFinite(avgTickMs) && avgTickMs > 28) {
    const penalty = Math.ceil((avgTickMs - 28) / 8);
    cap = Math.max(0, cap - penalty);
  }
  return cap;
}

// Roteamento de falas de conversas entre o mascote principal e os filhos.
// Mantém mapeamento pegajoso em existingMap e limpa sessões inativas.
function routeConversationSpeech(sessionId, activeSessionIds = [], childIds = [], existingMap = {}) {
  const active = [];
  const seen = new Set();
  for (const id of Array.isArray(activeSessionIds) ? activeSessionIds : []) {
    if (id && !seen.has(id)) { seen.add(id); active.push(id); }
  }
  if (sessionId && !seen.has(sessionId)) {
    seen.add(sessionId);
    active.push(sessionId);
  }

  const children = Array.isArray(childIds) ? childIds.filter(Boolean) : [];
  const prev = existingMap && typeof existingMap === 'object' ? existingMap : {};
  const map = {};

  if (!active.length) return { targetId: 'main', map };

  const primary = active[0];
  map[primary] = 'main';

  if (active.length === 1 || sessionId === primary) {
    // Ainda preserva mapeamento limpo se houver outras sessões ativas
    if (active.length === 1) return { targetId: 'main', map };
  }

  const childSet = new Set(children);
  const usedChildren = new Set();

  // Primeiro preserva mapeamentos pegajosos válidos de sessões ainda ativas
  for (const sid of active.slice(1)) {
    const prevTarget = prev[sid];
    if (prevTarget && prevTarget !== 'main' && childSet.has(prevTarget) && !usedChildren.has(prevTarget)) {
      map[sid] = prevTarget;
      usedChildren.add(prevTarget);
    }
  }

  // Depois atribui filhos livres 1-para-1 para sessões extras sem mapeamento
  for (const sid of active.slice(1)) {
    if (map[sid]) continue;
    const free = children.find((cid) => !usedChildren.has(cid));
    if (free) {
      map[sid] = free;
      usedChildren.add(free);
    } else {
      map[sid] = 'main';
    }
  }

  const targetId = (sessionId && map[sessionId]) || 'main';
  return { targetId, map };
}

// Física de colisão / separação suave entre mascotes no chão para que não fiquem um em cima do outro.
// Função pura: recebe lista de { id, cx, foot, scale, mode, cur } e dt (s).
// Devolve { positions: { [id]: cx }, movedIds: string[], hasOverlap: boolean }.
const COLLISION_PAD = 4;
const COLLISION_PUSH_SPEED = 260; // px/s
function resolveMascotCollisions(actors, dt = 1 / 60) {
  const list = Array.isArray(actors) ? actors : [];
  const nextX = {};
  for (const a of list) nextX[a.id] = a.cx;
  if (list.length < 2) return { positions: nextX, movedIds: [], hasOverlap: false };

  const maxStep = Math.max(1.5, COLLISION_PUSH_SPEED * Math.min(0.05, Math.max(0.004, dt)));
  let hasOverlap = false;

  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a || a.mode === 'drag' || a.mode === 'air' || !a.cur) continue;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (!b || b.mode === 'drag' || b.mode === 'air' || !b.cur) continue;
      if (a.cur.id !== b.cur.id) continue;
      if (Math.abs((a.foot || 0) - (b.foot || 0)) > 24) continue;

      const sa = Number.isFinite(a.scale) && a.scale > 0 ? a.scale : 1;
      const sb = Number.isFinite(b.scale) && b.scale > 0 ? b.scale : 1;
      const minDist = HALF_W * sa + HALF_W * sb + COLLISION_PAD;
      const dx = nextX[b.id] - nextX[a.id];
      const absDx = Math.abs(dx);
      if (absDx >= minDist - 0.5) continue;

      hasOverlap = true;
      const overlap = minDist - absDx;
      const dir = dx === 0 ? (i < j ? 1 : -1) : Math.sign(dx);
      const push = Math.min(overlap, maxStep);

      const bounds = a.cur.bounds;
      const aMin = bounds.x + HALF_W * sa;
      const aMax = bounds.x + bounds.width - HALF_W * sa;
      const bMin = bounds.x + HALF_W * sb;
      const bMax = bounds.x + bounds.width - HALF_W * sb;

      const aPinned = (dir > 0 && nextX[a.id] <= aMin + 0.5) || (dir < 0 && nextX[a.id] >= aMax - 0.5);
      const bPinned = (dir > 0 && nextX[b.id] >= bMax - 0.5) || (dir < 0 && nextX[b.id] <= bMin + 0.5);

      if (aPinned && !bPinned) {
        nextX[b.id] = Math.max(bMin, Math.min(bMax, nextX[b.id] + dir * push));
      } else if (bPinned && !aPinned) {
        nextX[a.id] = Math.max(aMin, Math.min(aMax, nextX[a.id] - dir * push));
      } else {
        nextX[a.id] = Math.max(aMin, Math.min(aMax, nextX[a.id] - dir * (push / 2)));
        nextX[b.id] = Math.max(bMin, Math.min(bMax, nextX[b.id] + dir * (push / 2)));
      }
    }
  }

  const movedIds = [];
  for (const a of list) {
    if (Math.abs(nextX[a.id] - a.cx) > 0.05) movedIds.push(a.id);
  }
  return { positions: nextX, movedIds, hasOverlap };
}

// Planeja formação lado a lado para múltiplos mascotes irem até o mouse sem disputar o mesmo pixel.
// Ordena pela posição atual cx (esquerda -> direita) para evitar cruzamento/engarrafamento.
function planGoToFormation(actors, targetX, targetDisplay, gapPx = 8) {
  const list = Array.isArray(actors) ? actors.filter(Boolean) : [];
  if (!list.length) return [];

  const sorted = [...list].sort((a, b) => (a.cx - b.cx) || String(a.id).localeCompare(String(b.id)));
  const scales = sorted.map((a) => (Number.isFinite(a.scale) && a.scale > 0 ? a.scale : 1));

  // Posições relativas acumuladas a partir do primeiro da fila
  const offsets = [0];
  for (let i = 1; i < sorted.length; i++) {
    offsets.push(offsets[i - 1] + HALF_W * scales[i - 1] + HALF_W * scales[i] + gapPx);
  }
  const span = offsets[offsets.length - 1];
  let firstX = targetX - span / 2;

  if (targetDisplay && targetDisplay.bounds) {
    const b = targetDisplay.bounds;
    const minFirst = b.x + HALF_W * scales[0];
    const maxLast = b.x + b.width - HALF_W * scales[scales.length - 1];
    if (firstX < minFirst) firstX = minFirst;
    if (firstX + span > maxLast) firstX = Math.max(minFirst, maxLast - span);
  }

  return sorted.map((a, idx) => {
    const slotX = Math.round(firstX + offsets[idx]);
    return {
      id: a.id,
      slotX,
      plan: planGoTo(a.cx, slotX),
    };
  });
}

module.exports = {
  GRAVITY, WALK_SPEED, RUN_SPEED, HALF_W, EMOTES, SHAKE_CONFUSE_MS,
  planGoTo, planGoToFormation, resolveMascotCollisions,
  shownEmotion, detectReset, gaze, bars,
  emotion, summary, nextWalkDelayMs, planWalk,
  groundOf, displayAt, neighbor, jumpVelocity, stepAir, stepWalk,
  parseForeground, isFullscreen, balloonPosition,
  createShakeDetector, computeSafeMaxChildren, routeConversationSpeech,
};
