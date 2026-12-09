/* global mascot, huntBridge */
const POSES = window.mascot.MASCOT_POSES;
const COLORS = window.mascot.MASCOT_COLORS;
const flip = window.mascot.mirrorFrame;
const resolvePose = window.mascot.resolvePoseSprite;

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');
const hudStatus = document.getElementById('hudStatus');
const exitBtn = document.getElementById('exitBtn');
const victoryOverlay = document.getElementById('victoryOverlay');
const victoryBadge = document.getElementById('victoryBadge');
const victoryTitle = document.getElementById('victoryTitle');
const victorySub = document.getElementById('victorySub');
const weaponButtons = Array.from(document.querySelectorAll('.weapon-btn'));

const BASE_PX = 4;
const SPRITE_W = 16;
const SPRITE_H = 15;
const COMIC_WORDS = {
  whip: 'CRACK!',
  gun: 'PEW!',
  knife: 'SLASH!',
  hammer: 'BONK!',
};

let display = { bounds: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight } };
let currentFrame = null;
let weaponId = 'whip';
let finiteHp = false;
let versus = false;
let cursorFiniteHp = false;
let totalHits = 0;

let localCursor = { x: -500, y: -500, inside: false };
let lastAimAngle = 0;
let weaponRecoil = 0; // 0..1 animação de recuo / golpe do cursor

const effects = []; // ondas, estalos, cortes, estojos, faíscas
const popups = []; // números de dano ou palavras cômicas
const dust = []; // poeira de corrida
const seenFx = new Set();

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function toLocal(gx, gy) {
  return { x: gx - display.bounds.x, y: gy - display.bounds.y };
}

function updateHud() {
  for (const btn of weaponButtons) {
    btn.classList.toggle('active', btn.dataset.weapon === weaponId);
  }
  if (currentFrame) {
    const parts = [];
    if (versus) parts.push('VS');
    if (finiteHp) parts.push(`Alvos: ${currentFrame.remainingCount}/${currentFrame.totalCount}`);
    else parts.push(totalHits > 0 ? `Acertos: ${totalHits}` : 'Caça Livre');
    if (versus && cursorFiniteHp) {
      parts.push(`Cursor: ${Math.max(0, Math.round(currentFrame.cursorHp || 0))}/${currentFrame.cursorMaxHp || 100}`);
    }
    hudStatus.textContent = parts.join(' · ');

    victoryOverlay.hidden = !currentFrame.victory;
    if (currentFrame.victory && victoryTitle) {
      if (currentFrame.winner === 'claude') {
        if (victoryBadge) victoryBadge.textContent = 'DERROTA';
        victoryTitle.textContent = 'O Claude venceu!';
        if (victorySub) victorySub.textContent = 'Seu cursor ficou sem vida. Restaurando modo normal...';
      } else {
        if (victoryBadge) victoryBadge.textContent = 'VITÓRIA';
        victoryTitle.textContent = 'Caçada concluída!';
        if (victorySub) victorySub.textContent = 'Todos os mascotes foram nocauteados. Restaurando modo normal...';
      }
    }
  }
}

function pickSpriteKey(actor) {
  if (actor.ko) return 'morto';
  if (!actor.onGround) {
    if (resolvePose) {
      const key = resolvePose('air', actor.panic > 0.2 ? 'preocupado' : actor.emotion);
      if (POSES[key]) return key;
    }
    return POSES.caindo_preocupado && actor.panic > 0.2 ? 'caindo_preocupado' : 'caindo';
  }
  if (Math.abs(actor.vx) > 25) {
    const emo = actor.panic > 0.2 ? 'preocupado' : actor.emotion;
    if (resolvePose) {
      const key = resolvePose('walk', emo);
      if (POSES[key]) return key;
    }
    return POSES.andando_preocupado && actor.panic > 0.2 ? 'andando_preocupado' : 'andando';
  }
  if (actor.stunMs > 0) return 'confuso';
  if (actor.panic > 0.2) return 'preocupado';
  return POSES[actor.emotion] ? actor.emotion : 'feliz';
}

function drawMascot(actor, nowSec) {
  const p = toLocal(actor.cx, actor.foot);
  const scale = actor.scale || 1;
  const px = BASE_PX * scale;
  const w = SPRITE_W * px;
  const h = SPRITE_H * px;

  if (p.x < -160 || p.x > window.innerWidth + 160 || p.y < -160 || p.y > window.innerHeight + 160) {
    return;
  }

  const key = pickSpriteKey(actor);
  const frames = POSES[key] || POSES.neutro;
  const animSpeed = actor.panic > 0.3 ? 16 : 9;
  const frameIdx = frames.length > 1 ? Math.floor(nowSec * animSpeed) % frames.length : 0;
  let frame = frames[frameIdx];
  if (actor.dir < 0) frame = flip(frame);

  // Squash & stretch e inclinação dinâmica
  let sx = 1;
  let sy = 1;
  let rot = 0;

  if (actor.flinchMs > 0) {
    const t = Math.min(1, actor.flinchMs / 220);
    sx = 1 + 0.22 * t;
    sy = 1 - 0.22 * t;
  } else if (!actor.onGround && !actor.ko) {
    sx = 0.92;
    sy = 1.09;
    rot = Math.max(-0.22, Math.min(0.22, actor.vx * 0.00045));
  } else if (Math.abs(actor.vx) > 25 && !actor.ko) {
    const bounce = Math.sin(nowSec * 24);
    sy = 1 + bounce * 0.05;
    sx = 1 - bounce * 0.04;
    rot = actor.dir * 0.06 + bounce * 0.04;
  } else if (actor.stunMs > 0 && !actor.ko) {
    rot = Math.sin(nowSec * 22) * 0.14;
  }

  // Sombra no chão quando próximo ou no chão
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y - 1, w * 0.36 * sx, 4 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Desenho do sprite ancorado nos pés (p.x, p.y)
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(rot);
  ctx.scale(sx, sy);

  const flashWhite = actor.flinchMs > 110;
  const bodyColor = actor.color || COLORS.o;
  const x0 = -w / 2;
  const y0 = -h;

  for (let row = 0; row < frame.length; row++) {
    const line = frame[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      if (ch === '.') continue;
      if (flashWhite) {
        ctx.fillStyle = '#ffffff';
      } else if (ch === 'o') {
        ctx.fillStyle = bodyColor;
      } else {
        ctx.fillStyle = COLORS[ch] || bodyColor;
      }
      ctx.fillRect(
        Math.floor(x0 + col * px),
        Math.floor(y0 + row * px),
        Math.ceil(px),
        Math.ceil(px),
      );
    }
  }
  ctx.restore();

  // Arma aleatória segurada pelo Claude no modo Contra-ataque
  if (versus && !actor.ko && actor.weaponId) {
    drawMascotWeapon(p.x, p.y - h * 0.45, actor.dir, scale, actor.weaponId, actor.attackSwingMs || 0, nowSec);
  }

  // Estrelas girando sobre mascotes nocauteados ou atordoados
  if (actor.ko || actor.stunMs > 0) {
    ctx.save();
    const headY = p.y - h - 10 * scale;
    for (let i = 0; i < 3; i++) {
      const ang = nowSec * 5 + (i * Math.PI * 2) / 3;
      const starX = p.x + Math.cos(ang) * (22 * scale);
      const starY = headY + Math.sin(ang) * (6 * scale);
      drawStar(starX, starY, 5 * scale, 2.2 * scale, actor.ko ? '#fbbf24' : '#fde047');
    }
    ctx.restore();
  }

  // Barra de vida no modo finito
  if (finiteHp) {
    const barW = 54 * scale;
    const barH = 7;
    const barX = p.x - barW / 2;
    const barY = p.y - h - (actor.ko ? 22 : 14) * scale;
    const ratio = Math.max(0, Math.min(1, actor.hp / (actor.maxHp || 100)));

    ctx.save();
    ctx.fillStyle = 'rgba(18, 18, 22, 0.88)';
    roundRect(ctx, barX - 1.5, barY - 1.5, barW + 3, barH + 3, 4);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (ratio > 0) {
      ctx.fillStyle = ratio > 0.5 ? '#34d399' : ratio > 0.2 ? '#fbbf24' : '#f87171';
      roundRect(ctx, barX, barY, barW * ratio, barH, 3);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawMascotWeapon(cx, cy, dir, scale, wId, swingMs, nowSec) {
  ctx.save();
  const swing = Math.min(1, swingMs / 260);
  ctx.translate(cx + dir * (24 * scale), cy);
  ctx.scale(dir * scale, scale);
  const idle = Math.sin(nowSec * 6) * 0.08;
  ctx.rotate(idle - swing * 1.15);

  if (wId === 'whip') {
    ctx.fillStyle = '#78350f';
    roundRect(ctx, -3, -2, 6, 12, 2);
    ctx.fill();
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(7, -6, 8, 0.3, Math.PI * 1.85);
    ctx.stroke();
  } else if (wId === 'gun') {
    ctx.translate(-swing * 4, 0);
    ctx.fillStyle = '#27272a';
    ctx.strokeStyle = '#a1a1aa';
    ctx.lineWidth = 1;
    roundRect(ctx, -2, -5, 18, 6, 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#18181b';
    roundRect(ctx, -2, 0, 5, 9, 1.5);
    ctx.fill();
    ctx.fillStyle = '#f87171';
    ctx.fillRect(13, -6.5, 2, 2);
  } else if (wId === 'knife') {
    ctx.fillStyle = '#f1f5f9';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(18, -10);
    ctx.lineTo(4, 2);
    ctx.lineTo(9, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#1e293b';
    roundRect(ctx, -3, 2, 9, 4, 1.5);
    ctx.fill();
  } else if (wId === 'hammer') {
    ctx.fillStyle = '#92400e';
    roundRect(ctx, -2, -10, 4.5, 20, 1.5);
    ctx.fill();
    ctx.fillStyle = '#3f3f46';
    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = 1.1;
    roundRect(ctx, -10, -18, 20, 10, 2.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-3, -18, 6, 10);
  }
  ctx.restore();
}

function roundRect(c, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rad, y);
  c.lineTo(x + w - rad, y);
  c.quadraticCurveTo(x + w, y, x + w, y + rad);
  c.lineTo(x + w, y + h - rad);
  c.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  c.lineTo(x + rad, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - rad);
  c.lineTo(x, y + rad);
  c.quadraticCurveTo(x, y, x + rad, y);
  c.closePath();
}

function drawStar(cx, cy, outerR, innerR, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function isOnThisDisplay(gx, gy) {
  const b = display.bounds;
  return gx >= b.x && gx < b.x + b.width && gy >= b.y && gy < b.y + b.height;
}

function spawnFxEvent(ev) {
  if (seenFx.has(ev.seq)) return;
  seenFx.add(ev.seq);
  if (seenFx.size > 300) {
    const first = seenFx.values().next().value;
    seenFx.delete(first);
  }

  const now = performance.now();
  const localAudio = isOnThisDisplay(ev.x, ev.y);
  if (ev.kind === 'attack') {
    weaponRecoil = 1;
    if (localAudio && window.soundFx) window.soundFx.playWeapon(ev.weaponId);
    effects.push({
      kind: ev.weaponId,
      x: ev.x,
      y: ev.y,
      dx: ev.dx || 1,
      dy: ev.dy || 0,
      born: now,
      life: ev.weaponId === 'hammer' ? 460 : ev.weaponId === 'whip' ? 320 : ev.weaponId === 'knife' ? 250 : 220,
    });
    if (ev.weaponId === 'gun') {
      // Estojo da cápsula saltando + fumaça do disparo
      effects.push({
        kind: 'casing',
        x: ev.x,
        y: ev.y,
        vx: -(ev.dx || 1) * 95 + (Math.random() - 0.5) * 65,
        vy: -230 - Math.random() * 85,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 24,
        born: now,
        life: 620,
      });
      for (let i = 0; i < 3; i++) {
        effects.push({
          kind: 'smoke',
          x: ev.x + (ev.dx || 1) * 14,
          y: ev.y + (ev.dy || 0) * 14,
          vx: (ev.dx || 1) * (35 + i * 25) + (Math.random() - 0.5) * 28,
          vy: -35 - Math.random() * 35,
          r: 5 + i * 2.5,
          born: now,
          life: 360 + i * 80,
        });
      }
    }
  } else if (ev.kind === 'hit') {
    totalHits++;
    if (localAudio && window.soundFx) window.soundFx.playHit(ev.weaponId, !!ev.ko);
    effects.push({
      kind: 'sparks',
      x: ev.x,
      y: ev.y,
      color: ev.weaponId === 'knife' ? '#67e8f9' : ev.weaponId === 'hammer' ? '#fb923c' : '#fde047',
      sparks: Array.from({ length: 10 }, (_, i) => {
        const a = (i * Math.PI * 2) / 10 + (Math.random() - 0.5) * 0.35;
        const spd = 130 + Math.random() * 210;
        return { vx: Math.cos(a) * spd, vy: Math.sin(a) * spd };
      }),
      born: now,
      life: 300,
    });
    const text = finiteHp
      ? ev.ko
        ? 'KO!'
        : `-${ev.damage}`
      : COMIC_WORDS[ev.weaponId] || 'HIT!';
    popups.push({
      x: ev.x + (Math.random() - 0.5) * 18,
      y: ev.y - 26,
      vy: -90,
      text,
      color: ev.ko ? '#fbbf24' : finiteHp ? '#f87171' : '#fde047',
      scale: ev.ko ? 1.4 : 1.05,
      born: now,
      life: 750,
    });
  } else if (ev.kind === 'enemy-attack') {
    if (localAudio && window.soundFx) window.soundFx.playWeapon(ev.weaponId);
    effects.push({
      kind: ev.weaponId,
      x: ev.weaponId === 'gun' ? (ev.ox != null ? ev.ox : ev.x) : ev.x,
      y: ev.weaponId === 'gun' ? (ev.oy != null ? ev.oy : ev.y) : ev.y,
      dx: ev.dx || 1,
      dy: ev.dy || 0,
      born: now,
      life: ev.weaponId === 'hammer' ? 380 : 250,
    });
  } else if (ev.kind === 'cursor-hit') {
    if (localAudio && window.soundFx) window.soundFx.playHit(ev.weaponId, !!ev.defeated);
    effects.push({
      kind: 'sparks',
      x: ev.x,
      y: ev.y,
      color: '#ef4444',
      sparks: Array.from({ length: 10 }, (_, i) => {
        const a = (i * Math.PI * 2) / 10 + (Math.random() - 0.5) * 0.35;
        const spd = 110 + Math.random() * 190;
        return { vx: Math.cos(a) * spd, vy: Math.sin(a) * spd };
      }),
      born: now,
      life: 280,
    });
    popups.push({
      x: ev.x + (Math.random() - 0.5) * 16,
      y: ev.y - 24,
      vy: -95,
      text: cursorFiniteHp ? (ev.defeated ? 'DERROTA!' : `-${ev.damage}`) : 'AI!',
      color: '#ef4444',
      scale: ev.defeated ? 1.35 : 1.05,
      born: now,
      life: 720,
    });
  }
}

function drawEffects(now, dt) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const fx = effects[i];
    const age = now - fx.born;
    if (age >= fx.life) {
      effects.splice(i, 1);
      continue;
    }
    const t = age / fx.life;
    const p = toLocal(fx.x, fx.y);

    if (fx.kind === 'whip') {
      ctx.save();
      const alpha = 1 - t;
      const dirX = fx.dx || 1;
      const dirY = fx.dy || 0;
      const startX = p.x - dirX * 115;
      const startY = p.y - dirY * 115 + 28;
      const wave = Math.sin(t * Math.PI * 3.5) * 48 * (1 - t);
      const cp1x = startX + (p.x - startX) * 0.32 - dirY * wave;
      const cp1y = startY + (p.y - startY) * 0.32 + dirX * wave;
      const cp2x = startX + (p.x - startX) * 0.70 + dirY * wave * 0.85;
      const cp2y = startY + (p.y - startY) * 0.70 - dirX * wave * 0.85;

      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      // Sombra externa do chicote
      ctx.strokeStyle = 'rgba(28, 12, 4, 0.55)';
      ctx.lineWidth = 9 * (1 - t * 0.45);
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p.x, p.y);
      ctx.stroke();

      // Couro trançado principal
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 6 * (1 - t * 0.5);
      ctx.stroke();

      // Brilho dourado de energia no estalo
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.2 * (1 - t * 0.4);
      ctx.stroke();

      // Anel sônico do estalo na ponta
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2.5 * (1 - t);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10 + t * 34, 0, Math.PI * 2);
      ctx.stroke();

      drawStar(p.x, p.y, 22 * (1 - t * 0.45), 6, '#fef9c3');
      ctx.restore();
    } else if (fx.kind === 'gun') {
      ctx.save();
      const alpha = 1 - t;
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.atan2(fx.dy, fx.dx));
      ctx.globalAlpha = alpha;
      // Clarão estrelado do disparo
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(36 * (1 - t * 0.25), -12);
      ctx.lineTo(22, -3);
      ctx.lineTo(42 * (1 - t * 0.2), 0);
      ctx.lineTo(22, 3);
      ctx.lineTo(36 * (1 - t * 0.25), 12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fef9c3';
      ctx.beginPath();
      ctx.arc(6, 0, 9 * (1 - t * 0.7), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (fx.kind === 'smoke') {
      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;
      const sp = toLocal(fx.x, fx.y);
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.35;
      ctx.fillStyle = '#d4d4d8';
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, fx.r * (1 + t * 1.4), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (fx.kind === 'casing') {
      fx.vy += 940 * dt;
      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;
      fx.rot += fx.vrot * dt;
      const cp = toLocal(fx.x, fx.y);
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.translate(cp.x, cp.y);
      ctx.rotate(fx.rot);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(-3.5, -1.6, 7, 3.2);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-2, -1.2, 3, 1.2);
      ctx.restore();
    } else if (fx.kind === 'knife') {
      ctx.save();
      const alpha = 1 - t;
      const baseAngle = Math.atan2(fx.dy, fx.dx);
      const r = 64 + t * 22;
      const sweep = 1.25;
      ctx.globalAlpha = alpha;
      ctx.lineCap = 'round';
      // Rastro principal em crescente (borda brilhante)
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 14 * (1 - t * 0.75);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, baseAngle - sweep, baseAngle + sweep);
      ctx.stroke();

      ctx.strokeStyle = '#f0f9ff';
      ctx.lineWidth = 6 * (1 - t * 0.7);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 2, baseAngle - sweep * 0.88, baseAngle + sweep * 0.88);
      ctx.stroke();

      // Brilho na ponta do corte
      const tipX = p.x + Math.cos(baseAngle + sweep * (t * 1.4 - 0.5)) * r;
      const tipY = p.y + Math.sin(baseAngle + sweep * (t * 1.4 - 0.5)) * r;
      drawStar(tipX, tipY, 12 * (1 - t), 3.5, '#ffffff');
      ctx.restore();
    } else if (fx.kind === 'hammer') {
      ctx.save();
      const alpha = 1 - t;
      const radius = 20 + t * 130;
      ctx.globalAlpha = alpha;
      // Rachaduras radiais no impacto
      ctx.strokeStyle = 'rgba(255, 237, 213, 0.75)';
      ctx.lineWidth = 2.4 * (1 - t);
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3 + 0.25;
        const len = 18 + t * 48;
        ctx.beginPath();
        ctx.moveTo(p.x + Math.cos(a) * 8, p.y + Math.sin(a) * 8);
        ctx.lineTo(p.x + Math.cos(a) * len, p.y + Math.sin(a) * len);
        ctx.stroke();
      }
      // Ondas de choque concêntricas
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 9 * (1 - t);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 3.5 * (1 - t);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius * 0.65, 0, Math.PI * 2);
      ctx.stroke();

      if (t < 0.6) {
        drawStar(p.x, p.y, 30 * (1 - t), 10, '#fde047');
      }
      ctx.restore();
    } else if (fx.kind === 'sparks') {
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = fx.color;
      for (const s of fx.sparks) {
        const sx = p.x + s.vx * (age / 1000);
        const sy = p.y + s.vy * (age / 1000);
        ctx.beginPath();
        ctx.arc(sx, sy, 3.2 * (1 - t), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}

function drawProjectiles(projectiles) {
  for (const proj of projectiles) {
    const p = toLocal(proj.x, proj.y);
    if (p.x < -80 || p.x > window.innerWidth + 80 || p.y < -80 || p.y > window.innerHeight + 80) {
      continue;
    }
    const tailLen = 34;
    ctx.save();
    const grad = ctx.createLinearGradient(p.x - proj.ux * tailLen, p.y - proj.uy * tailLen, p.x, p.y);
    grad.addColorStop(0, 'rgba(251, 191, 36, 0)');
    grad.addColorStop(1, '#fef08a');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - proj.ux * tailLen, p.y - proj.uy * tailLen);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawEnemyProjectiles(projectiles) {
  for (const proj of projectiles) {
    const p = toLocal(proj.x, proj.y);
    if (p.x < -80 || p.x > window.innerWidth + 80 || p.y < -80 || p.y > window.innerHeight + 80) continue;
    const tailLen = 28;
    ctx.save();
    const grad = ctx.createLinearGradient(p.x - proj.ux * tailLen, p.y - proj.uy * tailLen, p.x, p.y);
    grad.addColorStop(0, 'rgba(239, 68, 68, 0)');
    grad.addColorStop(1, '#f87171');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x - proj.ux * tailLen, p.y - proj.uy * tailLen);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();

    ctx.fillStyle = '#fecaca';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawPopups(now, dt) {
  for (let i = popups.length - 1; i >= 0; i--) {
    const pop = popups[i];
    const age = now - pop.born;
    if (age >= pop.life) {
      popups.splice(i, 1);
      continue;
    }
    pop.y += pop.vy * dt;
    pop.vy *= 0.94;
    const t = age / pop.life;
    const p = toLocal(pop.x, pop.y);
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - t) * 1.4);
    ctx.font = `900 ${Math.round(18 * pop.scale)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.strokeText(pop.text, p.x, p.y);
    ctx.fillStyle = pop.color;
    ctx.fillText(pop.text, p.x, p.y);
    ctx.restore();
  }
}

function drawDust(now, dt) {
  for (let i = dust.length - 1; i >= 0; i--) {
    const d = dust[i];
    const age = now - d.born;
    if (age >= d.life) {
      dust.splice(i, 1);
      continue;
    }
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    const t = age / d.life;
    const p = toLocal(d.x, d.y);
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.45;
    ctx.fillStyle = '#e4e4e7';
    ctx.beginPath();
    ctx.arc(p.x, p.y, d.r * (1 + t * 0.8), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawWeaponCursor(x, y, cooldownRatio, nowSec = 0) {
  ctx.save();
  ctx.translate(x, y);
  const idleSway = Math.sin(nowSec * 4.5) * 0.05;

  if (weaponId === 'whip') {
    // Retículo pequeno no alvo
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 6 + weaponRecoil * 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Chicote detalhado: cabo de madeira, virola de latão e laço de couro trançado
    ctx.save();
    ctx.translate(12, 14);
    ctx.rotate(-0.42 + idleSway + weaponRecoil * 1.25);
    // Cabo com sombra e destaque
    ctx.fillStyle = '#451a03';
    roundRect(ctx, -3, 2, 6, 17, 2.5);
    ctx.fill();
    ctx.fillStyle = '#92400e';
    roundRect(ctx, -2, 3, 2.5, 14, 1);
    ctx.fill();
    // Pommel e virola de latão
    ctx.fillStyle = '#fbbf24';
    roundRect(ctx, -3.5, 0, 7, 3.5, 1.5);
    ctx.fill();
    roundRect(ctx, -3.5, 16.5, 7, 3, 1.5);
    ctx.fill();
    // Laço de couro em espiral dupla
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.arc(7, -6, 11, 0.35, Math.PI * 1.9);
    ctx.stroke();
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(7, -6, 11, 0.45, Math.PI * 1.8);
    ctx.stroke();
    // Ponteira dourada
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(17, -9);
    ctx.lineTo(22, -13 - weaponRecoil * 5);
    ctx.stroke();
    ctx.restore();
  } else if (weaponId === 'gun') {
    // Mira tática com bloom de recuo
    const spread = 10 + weaponRecoil * 7;
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, spread, 0, Math.PI * 2);
    ctx.stroke();
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.beginPath();
      ctx.moveTo(ox * (spread - 4), oy * (spread - 4));
      ctx.lineTo(ox * (spread + 6), oy * (spread + 6));
      ctx.stroke();
    }
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Pistola tática detalhada com blowback do ferrolho
    ctx.save();
    const flipY = Math.cos(lastAimAngle) < 0 ? -1 : 1;
    ctx.translate(-18, 18);
    ctx.rotate(lastAimAngle - weaponRecoil * 0.28 * flipY);
    ctx.scale(1, flipY);
    ctx.translate(-weaponRecoil * 6, 0);

    // Empunhadura inclinada
    ctx.fillStyle = '#18181b';
    ctx.strokeStyle = '#52525b';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.lineTo(2, 0);
    ctx.lineTo(0, 14);
    ctx.lineTo(-9, 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Detalhe texturizado do cabo
    ctx.fillStyle = '#3f3f46';
    ctx.fillRect(-6, 3, 4.5, 8);
    // Guarda-mato
    ctx.strokeStyle = '#71717a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(4, 3.5, 3.8, 0, Math.PI * 0.9);
    ctx.stroke();
    // Corpo inferior / cano
    ctx.fillStyle = '#27272a';
    roundRect(ctx, -7, -2, 24, 5, 1.5);
    ctx.fill();
    // Ferrolho superior (recua no disparo!)
    const slideBack = weaponRecoil * 5.5;
    ctx.fillStyle = '#3f3f46';
    ctx.strokeStyle = '#a1a1aa';
    ctx.lineWidth = 1.1;
    roundRect(ctx, -8 - slideBack, -8, 25, 6.5, 2);
    ctx.fill();
    ctx.stroke();
    // Destaque metálico no topo do ferrolho
    ctx.fillStyle = '#d4d4d8';
    ctx.fillRect(-5 - slideBack, -7, 17, 1.4);
    // Ponto de mira luminoso (trítio)
    ctx.fillStyle = '#4ade80';
    ctx.fillRect(14 - slideBack, -9.5, 2.2, 2);
    ctx.restore();
  } else if (weaponId === 'knife') {
    ctx.save();
    ctx.rotate(-0.55 + idleSway + weaponRecoil * 1.65);
    // Lâmina curva chanfrada com ponta em (0, 0)
    const bladeGrad = ctx.createLinearGradient(0, 0, 22, 18);
    bladeGrad.addColorStop(0, '#ffffff');
    bladeGrad.addColorStop(0.45, '#e2e8f0');
    bladeGrad.addColorStop(1, '#64748b');
    ctx.fillStyle = bladeGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(13, 2, 23, 12);
    ctx.lineTo(15, 20);
    ctx.quadraticCurveTo(7, 12, 0, 0);
    ctx.closePath();
    ctx.fill();
    // Fio azulado metálico
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // Sulco central da lâmina
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(5, 4);
    ctx.lineTo(16, 13);
    ctx.stroke();
    // Guarda de latão
    ctx.fillStyle = '#f59e0b';
    ctx.save();
    ctx.translate(18, 16);
    ctx.rotate(Math.PI / 4);
    roundRect(ctx, -2, -7, 4, 14, 1.5);
    ctx.fill();
    // Cabo enrolado + anel no pomo
    ctx.fillStyle = '#1e293b';
    roundRect(ctx, 2, -3, 12, 6, 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(5, -3); ctx.lineTo(5, 3);
    ctx.moveTo(8.5, -3); ctx.lineTo(8.5, 3);
    ctx.moveTo(12, -3); ctx.lineTo(12, 3);
    ctx.stroke();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(16, 0, 2.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  } else if (weaponId === 'hammer') {
    // Anel de impacto no chão
    ctx.strokeStyle = 'rgba(251, 146, 60, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, 17 + weaponRecoil * 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Marreta pesada estilizada com recuo e giro de impacto
    ctx.save();
    ctx.translate(14, 14);
    ctx.rotate(-0.6 + idleSway + weaponRecoil * 1.55);
    // Cabo de madeira com faixas de pegada
    ctx.fillStyle = '#78350f';
    roundRect(ctx, -3, -4, 6, 28, 2.5);
    ctx.fill();
    ctx.fillStyle = '#b45309';
    ctx.fillRect(-1.5, -2, 2, 23);
    ctx.fillStyle = '#27272a';
    ctx.fillRect(-3.2, 13, 6.4, 7);
    // Cabeça de ferro chanfrada
    const headGrad = ctx.createLinearGradient(-15, -18, 15, -2);
    headGrad.addColorStop(0, '#71717a');
    headGrad.addColorStop(0.5, '#3f3f46');
    headGrad.addColorStop(1, '#18181b');
    ctx.fillStyle = headGrad;
    ctx.strokeStyle = '#d4d4d8';
    ctx.lineWidth = 1.4;
    roundRect(ctx, -16, -18, 32, 15, 3.5);
    ctx.fill();
    ctx.stroke();
    // Faixa laranja assinatura do Claude + rebite metálico
    ctx.fillStyle = '#d97757';
    ctx.fillRect(-4, -18, 8, 15);
    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(-13, -16, 26, 2);
    ctx.restore();
  }

  // Arco discreto de recarga
  if (cooldownRatio > 0.02) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cooldownRatio);
    ctx.stroke();
  }

  ctx.restore();
}

let lastRaf = performance.now();
function render(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastRaf) / 1000));
  lastRaf = now;
  const nowSec = now / 1000;

  weaponRecoil = Math.max(0, weaponRecoil - dt * 5.5);
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

  if (currentFrame) {
    // Poeira sutil de corrida
    for (const a of currentFrame.actors) {
      if (!a.ko && a.onGround && Math.abs(a.vx) > 150 && Math.random() < 0.35) {
        dust.push({
          x: a.cx - a.dir * 12,
          y: a.foot - 2,
          vx: -a.dir * (30 + Math.random() * 40),
          vy: -15 - Math.random() * 25,
          r: 2.5 + Math.random() * 2.5,
          born: now,
          life: 260,
        });
      }
    }

    drawDust(now, dt);

    for (const actor of currentFrame.actors) {
      drawMascot(actor, nowSec);
    }

    drawProjectiles(currentFrame.projectiles || []);
    drawEnemyProjectiles(currentFrame.enemyProjectiles || []);
    drawEffects(now, dt);
    drawPopups(now, dt);

    // Desenha cursor da arma no monitor onde o ponteiro está
    const cur = currentFrame.cursor;
    let cursorX = localCursor.x;
    let cursorY = localCursor.y;
    let showCursor = localCursor.inside;

    if (cur && Number.isFinite(cur.x) && Number.isFinite(cur.y)) {
      const lx = cur.x - display.bounds.x;
      const ly = cur.y - display.bounds.y;
      if (lx >= 0 && lx < display.bounds.width && ly >= 0 && ly < display.bounds.height) {
        cursorX = lx;
        cursorY = ly;
        showCursor = true;
      } else if (!localCursor.inside) {
        showCursor = false;
      }
    }

    if (showCursor) {
      drawWeaponCursor(cursorX, cursorY, currentFrame.cooldownRatio || 0, nowSec);
      // Anel de dano e barra de vida do cursor no modo Contra-ataque
      if (versus) {
        if ((currentFrame.cursorFlinchMs || 0) > 0) {
          ctx.save();
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(cursorX, cursorY, 22, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        if (cursorFiniteHp) {
          const barW = 48;
          const barH = 6;
          const bx = cursorX - barW / 2;
          const by = cursorY + 26;
          const ratio = Math.max(0, Math.min(1, (currentFrame.cursorHp || 0) / (currentFrame.cursorMaxHp || 100)));
          ctx.save();
          ctx.fillStyle = 'rgba(18, 18, 22, 0.88)';
          roundRect(ctx, bx - 1.5, by - 1.5, barW + 3, barH + 3, 3.5);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
          ctx.lineWidth = 1;
          ctx.stroke();
          if (ratio > 0) {
            ctx.fillStyle = ratio > 0.5 ? '#38bdf8' : ratio > 0.2 ? '#fbbf24' : '#ef4444';
            roundRect(ctx, bx, by, barW * ratio, barH, 2.5);
            ctx.fill();
          }
          ctx.restore();
        }
      }
    }
  } else if (localCursor.inside) {
    drawWeaponCursor(localCursor.x, localCursor.y, 0, nowSec);
  }

  requestAnimationFrame(render);
}
requestAnimationFrame(render);

// Eventos de entrada no canvas/janela
window.addEventListener('mousemove', (e) => {
  localCursor = { x: e.clientX, y: e.clientY, inside: true };
  huntBridge.sendInput({ type: 'mousemove', x: e.clientX, y: e.clientY });
});

document.addEventListener('mouseleave', () => {
  localCursor.inside = false;
});

window.addEventListener('mousedown', (e) => {
  if (e.target && e.target.closest && e.target.closest('.hud')) return;
  localCursor = { x: e.clientX, y: e.clientY, inside: true };
  huntBridge.sendInput({ type: 'mousedown', x: e.clientX, y: e.clientY, button: e.button });
});

window.addEventListener('wheel', (e) => {
  huntBridge.sendInput({ type: 'wheel', deltaY: e.deltaY });
}, { passive: true });

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || ['1', '2', '3', '4'].includes(e.key)) {
    e.preventDefault();
    huntBridge.sendInput({ type: 'keydown', key: e.key });
  }
});

window.addEventListener('contextmenu', (e) => e.preventDefault());

for (const btn of weaponButtons) {
  btn.addEventListener('mousedown', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = btn.dataset.weapon;
    weaponId = id;
    updateHud();
    huntBridge.selectWeapon(id);
  });
}

exitBtn.addEventListener('mousedown', (e) => e.stopPropagation());
exitBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  huntBridge.exit();
});

huntBridge.onInit((init) => {
  if (init.display) display = init.display;
  if (init.weaponId) weaponId = init.weaponId;
  finiteHp = Boolean(init.finiteHp);
  versus = Boolean(init.versus);
  cursorFiniteHp = Boolean(init.cursorFiniteHp);
  document.body.dataset.theme = init.theme || 'dark';
  updateHud();
});

huntBridge.onFrame((frame) => {
  currentFrame = frame;
  if (frame.weaponId) weaponId = frame.weaponId;
  finiteHp = Boolean(frame.finiteHp);
  versus = Boolean(frame.versus);
  cursorFiniteHp = Boolean(frame.cursorFiniteHp);
  if (frame.aimDir) {
    lastAimAngle = Math.atan2(frame.aimDir.y, frame.aimDir.x);
  }
  if (Array.isArray(frame.fx)) {
    for (const ev of frame.fx) spawnFxEvent(ev);
  }
  updateHud();
});

huntBridge.ready();
