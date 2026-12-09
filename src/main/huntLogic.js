// Regras puras do Modo de Caça ao Claude (sem Electron): armas, fuga do cursor, escape de cantos,
// física com gravidade e troca de monitor, projéteis e vida finita/infinita.

const GRAVITY = 2400; // px/s²
const HALF_W = 32; // meia largura base do sprite (16 px * 4)
const SPRITE_H = 60; // altura base do sprite (15 px * 4)
const FLEE_RANGE = 380; // distância em que o mascote começa a fugir do cursor
const MAX_FLEE_SPEED = 420; // px/s
const ADJ_TOLERANCE = 4;

const WEAPONS = {
  whip: { id: 'whip', name: 'Chicote', damage: 15, range: 170, cooldownMs: 360, knockback: 520, stunMs: 250 },
  gun: { id: 'gun', name: 'Pistola', damage: 20, range: 900, cooldownMs: 260, knockback: 380, stunMs: 120, speed: 1500 },
  knife: { id: 'knife', name: 'Faca', damage: 25, range: 115, cooldownMs: 210, knockback: 300, stunMs: 150 },
  hammer: { id: 'hammer', name: 'Martelo', damage: 35, range: 135, cooldownMs: 560, knockback: 680, stunMs: 480 },
};

const WEAPON_ORDER = ['whip', 'gun', 'knife', 'hammer'];

const ENEMY_WEAPONS = {
  whip: { range: 155, preferDist: 115, cooldownMs: 1150, damage: 10 },
  gun: { range: 520, preferDist: 260, cooldownMs: 1250, damage: 12, speed: 660 },
  knife: { range: 105, preferDist: 65, cooldownMs: 850, damage: 14 },
  hammer: { range: 125, preferDist: 80, cooldownMs: 1450, damage: 18 },
};
const CHASE_SPEED = 310; // px/s no modo Contra-ataque
const CURSOR_HIT_R = 22;

const DEFAULT_DISPLAY = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};

function groundOf(display) {
  return display.workArea.y + display.workArea.height;
}

function normalizeDisplays(displays) {
  return Array.isArray(displays) && displays.length ? displays : [DEFAULT_DISPLAY];
}

function displayAt(displays, x, y) {
  const list = normalizeDisplays(displays);
  const inside = list.find(
    (d) => x >= d.bounds.x && x < d.bounds.x + d.bounds.width && y >= d.bounds.y && y < d.bounds.y + d.bounds.height,
  );
  if (inside) return inside;
  let best = list[0];
  let bestDist = Infinity;
  for (const d of list) {
    const dx = Math.max(d.bounds.x - x, 0, x - (d.bounds.x + d.bounds.width));
    const dy = Math.max(d.bounds.y - y, 0, y - (d.bounds.y + d.bounds.height));
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDist) {
      bestDist = distSq;
      best = d;
    }
  }
  return best;
}

function neighbor(displays, cur, dir) {
  const edge = dir > 0 ? cur.bounds.x + cur.bounds.width : cur.bounds.x;
  return (
    displays.find((d) => {
      if (d.id === cur.id) return false;
      const touch = dir > 0 ? d.bounds.x : d.bounds.x + d.bounds.width;
      const overlap =
        Math.min(d.bounds.y + d.bounds.height, cur.bounds.y + cur.bounds.height) -
        Math.max(d.bounds.y, cur.bounds.y);
      return Math.abs(touch - edge) <= ADJ_TOLERANCE && overlap > 0;
    }) || null
  );
}

function distPointToSegment(px, py, x0, y0, x1, y1) {
  const vx = x1 - x0;
  const vy = y1 - y0;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq));
  return Math.hypot(px - (x0 + vx * t), py - (y0 + vy * t));
}

function actorCenter(actor) {
  const scale = actor.scale || 1;
  return { x: actor.cx, y: actor.foot - (SPRITE_H * scale) / 2 };
}

function pickRandomWeapons(count, rng = Math.random) {
  const out = [];
  let bag = [];
  for (let i = 0; i < count; i++) {
    if (!bag.length) {
      bag = [...WEAPON_ORDER];
      for (let j = bag.length - 1; j > 0; j--) {
        const k = Math.floor(rng() * (j + 1));
        [bag[j], bag[k]] = [bag[k], bag[j]];
      }
    }
    out.push(bag.pop());
  }
  return out;
}

function createHuntState(
  actors = [],
  { finiteHp = false, maxHp = 100, versus = false, cursorFiniteHp = false, cursorMaxHp = 100, displays, rng = Math.random } = {},
) {
  const dispList = normalizeDisplays(displays);
  const baseMaxHp = Math.max(1, Number(maxHp) || 100);
  const baseCursorMaxHp = Math.max(1, Number(cursorMaxHp) || 100);
  const randomWeapons = pickRandomWeapons(actors.length, rng);

  const normalizedActors = actors.map((a, idx) => {
    const scale = Number.isFinite(a.scale) && a.scale > 0 ? a.scale : 1;
    const actorMaxHp = Math.max(1, Number.isFinite(a.maxHp) ? a.maxHp : baseMaxHp);
    const cur = displayAt(dispList, Number.isFinite(a.cx) ? a.cx : dispList[0].workArea.x + 200, Number.isFinite(a.foot) ? a.foot - 1 : groundOf(dispList[0]) - 1);
    const ground = groundOf(cur);
    const halfW = HALF_W * scale;
    const minX = Math.max(cur.bounds.x, cur.workArea.x) + halfW;
    const maxX = Math.min(cur.bounds.x + cur.bounds.width, cur.workArea.x + cur.workArea.width) - halfW;
    const cx = Number.isFinite(a.cx) ? Math.max(minX, Math.min(maxX, a.cx)) : Math.round((minX + maxX) / 2);
    const foot = Number.isFinite(a.foot) ? Math.min(ground, Math.max(cur.workArea.y + SPRITE_H * scale, a.foot)) : ground;
    const hp = finiteHp
      ? Math.max(0, Math.min(actorMaxHp, Number.isFinite(a.hp) ? a.hp : actorMaxHp))
      : actorMaxHp;
    const ko = finiteHp ? Boolean(a.ko) || hp <= 0 : false;
    const assignedWeapon = WEAPONS[a.weaponId] ? a.weaponId : randomWeapons[idx];

    return {
      id: a.id || `actor-${idx}`,
      cx,
      foot,
      color: a.color || '#d97757',
      scale,
      emotion: a.emotion || 'feliz',
      dir: a.dir === -1 ? -1 : 1,
      hp,
      maxHp: actorMaxHp,
      vx: Number.isFinite(a.vx) ? a.vx : 0,
      vy: Number.isFinite(a.vy) ? a.vy : 0,
      ko,
      flinchMs: Number.isFinite(a.flinchMs) ? a.flinchMs : 0,
      stunMs: Number.isFinite(a.stunMs) ? a.stunMs : 0,
      panic: Number.isFinite(a.panic) ? a.panic : 0,
      onGround: typeof a.onGround === 'boolean' ? a.onGround : foot >= ground - 0.5,
      jumpCooldownMs: 0,
      cornerEscapeMs: 0,
      escapeDir: 0,
      weaponId: assignedWeapon,
      attackCooldownMs: 450 + idx * 260,
      attackSwingMs: 0,
    };
  });

  const allDefeated = Boolean(finiteHp) && normalizedActors.length > 0 && normalizedActors.every((a) => a.ko);
  return {
    actors: normalizedActors,
    finiteHp: Boolean(finiteHp),
    maxHp: baseMaxHp,
    versus: Boolean(versus),
    cursorFiniteHp: Boolean(versus) && Boolean(cursorFiniteHp),
    cursorMaxHp: baseCursorMaxHp,
    cursorHp: baseCursorMaxHp,
    cursorDefeated: false,
    cursorFlinchMs: 0,
    winner: allDefeated ? 'player' : null,
    displays: dispList,
    projectiles: [],
    enemyProjectiles: [],
    nextProjId: 1,
    recentHits: [],
    recentEnemyAttacks: [],
    recentCursorHits: [],
    allDefeated,
  };
}

function applyHitToActor(state, actor, weapon, pushX, pushY) {
  if (actor.ko) return null;

  const dirX = Math.abs(pushX) > 1e-4 ? Math.sign(pushX) : (actor.dir >= 0 ? -1 : 1);
  const knockMag = weapon.knockback;
  actor.vx = dirX * Math.max(knockMag * 0.65, Math.abs(pushX) * knockMag);
  const verticalPop = Math.min(-210, (pushY || -0.35) * knockMag * 0.55 - 190);
  actor.vy = Math.min(actor.vy, verticalPop);
  actor.onGround = false;
  actor.flinchMs = Math.max(actor.flinchMs, 220);
  actor.stunMs = Math.max(actor.stunMs, weapon.stunMs);
  actor.cornerEscapeMs = 0;

  let dealt = 0;
  if (state.finiteHp) {
    const before = actor.hp;
    actor.hp = Math.max(0, actor.hp - weapon.damage);
    dealt = before - actor.hp;
    if (actor.hp <= 0) {
      actor.ko = true;
      actor.panic = 0;
      actor.emotion = 'morto';
    }
  }

  const center = actorCenter(actor);
  const hitInfo = {
    actorId: actor.id,
    weaponId: weapon.id,
    damage: state.finiteHp ? dealt : 0,
    ko: actor.ko,
    x: center.x,
    y: center.y,
  };
  state.recentHits.push(hitInfo);
  return hitInfo;
}

function applyHitToCursor(state, weaponId, damage, x, y) {
  if (state.winner) return null;
  state.cursorFlinchMs = Math.max(state.cursorFlinchMs || 0, 240);
  let dealt = 0;
  if (state.cursorFiniteHp) {
    const before = state.cursorHp;
    state.cursorHp = Math.max(0, state.cursorHp - damage);
    dealt = before - state.cursorHp;
    if (state.cursorHp <= 0) {
      state.cursorDefeated = true;
      state.winner = 'claude';
    }
  }
  const hitInfo = {
    weaponId,
    damage: state.cursorFiniteHp ? dealt : 0,
    defeated: state.cursorDefeated,
    x,
    y,
  };
  state.recentCursorHits.push(hitInfo);
  return hitInfo;
}

function updateAllDefeated(state) {
  state.allDefeated = state.finiteHp && state.actors.length > 0 && state.actors.every((a) => a.ko);
  if (!state.winner && state.allDefeated) state.winner = 'player';
  if (!state.winner && state.cursorFiniteHp && state.cursorDefeated) state.winner = 'claude';
  return state.allDefeated;
}

function applyAttack(state, weaponId, origin, targetPoint) {
  const weapon = WEAPONS[weaponId];
  if (!weapon || !origin) {
    return { hitIds: [], allDefeated: state.allDefeated, projectile: null };
  }
  const target = targetPoint || origin;

  if (weapon.id === 'gun') {
    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const len = Math.hypot(dx, dy);
    const ux = len >= 1 ? dx / len : 1;
    const uy = len >= 1 ? dy / len : 0;
    const projectile = {
      id: state.nextProjId++,
      weaponId: 'gun',
      x: origin.x,
      y: origin.y,
      vx: ux * weapon.speed,
      vy: uy * weapon.speed,
      ux,
      uy,
      speed: weapon.speed,
      range: weapon.range,
      distTraveled: 0,
      damage: weapon.damage,
      knockback: weapon.knockback,
      stunMs: weapon.stunMs,
      alive: true,
    };
    state.projectiles.push(projectile);
    return { hitIds: [], allDefeated: state.allDefeated, projectile };
  }

  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const distOT = Math.hypot(dx, dy);
  const samePoint = distOT < 1;
  const ux = samePoint ? 0 : dx / distOT;
  const uy = samePoint ? 0 : dy / distOT;
  const reachDist = Math.min(distOT, weapon.range);
  const reachX = origin.x + ux * reachDist;
  const reachY = origin.y + uy * reachDist;

  const hitIds = [];
  for (const actor of state.actors) {
    if (actor.ko) continue;
    const scale = actor.scale || 1;
    const mascotR = HALF_W * scale;
    const center = actorCenter(actor);

    let isHit = false;
    if (samePoint) {
      isHit = Math.hypot(center.x - origin.x, center.y - origin.y) <= weapon.range;
    } else {
      const distOrigin = Math.hypot(center.x - origin.x, center.y - origin.y);
      const distSeg = distPointToSegment(center.x, center.y, origin.x, origin.y, reachX, reachY);
      isHit = distOrigin <= weapon.range + mascotR && distSeg <= mascotR + 24;
    }

    if (isHit) {
      const kx = center.x - origin.x;
      const ky = center.y - origin.y;
      const kLen = Math.hypot(kx, ky);
      let pushX = kLen >= 2 ? kx / kLen : (samePoint ? (actor.dir >= 0 ? -1 : 1) : ux);
      const pushY = kLen >= 2 ? ky / kLen : -0.35;
      if (Math.abs(pushX) < 0.25) pushX = pushX >= 0 ? 0.5 : -0.5;
      applyHitToActor(state, actor, weapon, pushX, pushY);
      hitIds.push(actor.id);
    }
  }

  const allDefeated = updateAllDefeated(state);
  return { hitIds, allDefeated, projectile: null };
}

function stepActor(actor, dt, cursor, dispList, state) {
  const dtMs = dt * 1000;
  const scale = actor.scale || 1;
  const halfW = HALF_W * scale;

  actor.flinchMs = Math.max(0, actor.flinchMs - dtMs);
  actor.stunMs = Math.max(0, actor.stunMs - dtMs);
  actor.jumpCooldownMs = Math.max(0, (actor.jumpCooldownMs || 0) - dtMs);
  actor.cornerEscapeMs = Math.max(0, (actor.cornerEscapeMs || 0) - dtMs);
  actor.attackCooldownMs = Math.max(0, (actor.attackCooldownMs || 0) - dtMs);
  actor.attackSwingMs = Math.max(0, (actor.attackSwingMs || 0) - dtMs);

  let cur = displayAt(dispList, actor.cx, actor.foot - 1);
  let leftNeighbor = neighbor(dispList, cur, -1);
  let rightNeighbor = neighbor(dispList, cur, 1);

  const minX = leftNeighbor ? -Infinity : Math.max(cur.bounds.x, cur.workArea.x) + halfW;
  const maxX = rightNeighbor ? Infinity : Math.min(cur.bounds.x + cur.bounds.width, cur.workArea.x + cur.workArea.width) - halfW;

  // Modo Contra-ataque (Versus): mascote persegue o cursor e ataca com sua arma aleatória!
  if (state && state.versus && !state.winner && !actor.ko && actor.stunMs <= 0 && cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
    const center = actorCenter(actor);
    const toX = cursor.x - center.x;
    const toY = cursor.y - center.y;
    const dist = Math.hypot(toX, toY);
    const wId = ENEMY_WEAPONS[actor.weaponId] ? actor.weaponId : 'whip';
    const wStat = ENEMY_WEAPONS[wId];

    actor.panic = 0;
    if (Math.abs(toX) >= 4) actor.dir = toX >= 0 ? 1 : -1;

    if (dist > wStat.preferDist) {
      const chaseDir = toX >= 0 ? 1 : -1;
      const accel = actor.onGround ? 12 : 5;
      actor.vx = actor.vx + (chaseDir * CHASE_SPEED - actor.vx) * Math.min(1, accel * dt);
    } else if (wId === 'gun' && dist < 140) {
      // Pistoleiro recua um pouco se o cursor colar demais
      const backDir = toX >= 0 ? -1 : 1;
      actor.vx = actor.vx + (backDir * 190 - actor.vx) * Math.min(1, 8 * dt);
    } else {
      actor.vx *= Math.exp(-(actor.onGround ? 10 : 2) * dt);
      if (Math.abs(actor.vx) < 2) actor.vx = 0;
    }

    // Pula para tentar alcançar o cursor quando ele está acima
    if (toY < -75 && Math.abs(toX) < 260 && actor.onGround && actor.jumpCooldownMs <= 0) {
      actor.vy = -760;
      actor.onGround = false;
      actor.jumpCooldownMs = 820;
    }

    // Ataque do Claude contra o cursor
    if (dist <= wStat.range && actor.attackCooldownMs <= 0) {
      const ux = dist >= 1 ? toX / dist : actor.dir;
      const uy = dist >= 1 ? toY / dist : 0;
      actor.attackCooldownMs = wStat.cooldownMs;
      actor.attackSwingMs = 260;
      state.recentEnemyAttacks.push({
        actorId: actor.id,
        weaponId: wId,
        x: center.x,
        y: center.y,
        tx: cursor.x,
        ty: cursor.y,
        dx: ux,
        dy: uy,
      });

      if (wId === 'gun') {
        state.enemyProjectiles.push({
          id: state.nextProjId++,
          actorId: actor.id,
          weaponId: 'gun',
          x: center.x + ux * (halfW + 6),
          y: center.y + uy * 12,
          vx: ux * wStat.speed,
          vy: uy * wStat.speed,
          ux,
          uy,
          range: wStat.range + 160,
          distTraveled: 0,
          damage: wStat.damage,
          alive: true,
        });
      } else if (dist <= wStat.range + 14) {
        applyHitToCursor(state, wId, wStat.damage, cursor.x, cursor.y);
      }
    }
  } else if (!actor.ko && actor.stunMs <= 0 && cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
    const center = actorCenter(actor);
    const dx = center.x - cursor.x;
    const dy = center.y - cursor.y;
    const dist = Math.hypot(dx, dy);

    if (dist < FLEE_RANGE) {
      const panic = Math.max(0.15, Math.min(1, 1 - dist / FLEE_RANGE));
      actor.panic = panic;

      if (actor.cornerEscapeMs > 0 && actor.escapeDir) {
        actor.dir = actor.escapeDir;
        actor.vx = actor.escapeDir * MAX_FLEE_SPEED;
      } else {
        let fleeDir;
        if (Math.abs(dx) >= 8) {
          fleeDir = dx > 0 ? 1 : -1;
        } else {
          const leftRoom = Number.isFinite(minX) ? center.x - minX : 400;
          const rightRoom = Number.isFinite(maxX) ? maxX - center.x : 400;
          fleeDir = rightRoom >= leftRoom ? 1 : -1;
        }

        const nearLeftWall = !leftNeighbor && actor.cx <= minX + 26 && fleeDir < 0;
        const nearRightWall = !rightNeighbor && actor.cx >= maxX - 26 && fleeDir > 0;

        if ((nearLeftWall || nearRightWall) && dist < 300) {
          // Encurralado na parede/canto: salta alto por cima do cursor e escapa para o lado aberto
          const escapeDir = nearLeftWall ? 1 : -1;
          actor.escapeDir = escapeDir;
          actor.cornerEscapeMs = 460;
          actor.dir = escapeDir;
          actor.vx = escapeDir * MAX_FLEE_SPEED;
          if (actor.onGround) {
            actor.vy = -840;
            actor.onGround = false;
            actor.jumpCooldownMs = 450;
          }
        } else {
          const targetSpeed = 240 + 180 * panic; // até 420 px/s
          actor.dir = fleeDir;
          const accel = actor.onGround ? 14 : 6;
          const t = Math.min(1, accel * dt);
          actor.vx = actor.vx + (fleeDir * targetSpeed - actor.vx) * t;

          // Pulo de susto quando o cursor chega muito perto
          if (dist < 135 && actor.onGround && actor.jumpCooldownMs <= 0) {
            actor.vy = -540;
            actor.onGround = false;
            actor.jumpCooldownMs = 650;
          }
        }
      }
    } else {
      actor.panic = Math.max(0, actor.panic - dt * 2.5);
      actor.vx *= Math.exp(-(actor.onGround ? 10 : 1.5) * dt);
      if (Math.abs(actor.vx) < 2) actor.vx = 0;
    }
  } else {
    if (actor.ko) actor.panic = 0;
    else actor.panic = Math.max(0, actor.panic - dt * 1.5);
    actor.vx *= Math.exp(-(actor.onGround ? 7 : 1.5) * dt);
    if (Math.abs(actor.vx) < 2) actor.vx = 0;
  }

  // Pulo automático para subir para monitor vizinho com chão mais alto
  if (!actor.ko && actor.stunMs <= 0 && actor.onGround && Math.abs(actor.vx) > 20) {
    const moveDir = actor.vx > 0 ? 1 : -1;
    const next = moveDir > 0 ? rightNeighbor : leftNeighbor;
    if (next) {
      const rise = groundOf(cur) - groundOf(next);
      const edgeX = moveDir > 0 ? cur.bounds.x + cur.bounds.width : cur.bounds.x;
      const distEdge = Math.abs(edgeX - actor.cx);
      if (rise > 0 && distEdge <= halfW + 18) {
        actor.vy = -Math.sqrt(2 * GRAVITY * (rise + 48));
        actor.onGround = false;
      }
    }
  }

  // Integração horizontal
  actor.cx += actor.vx * dt;

  // Travessia entre monitores adjacentes
  if (actor.cx < cur.bounds.x && leftNeighbor) {
    cur = leftNeighbor;
    leftNeighbor = neighbor(dispList, cur, -1);
    rightNeighbor = neighbor(dispList, cur, 1);
  } else if (actor.cx >= cur.bounds.x + cur.bounds.width && rightNeighbor) {
    cur = rightNeighbor;
    leftNeighbor = neighbor(dispList, cur, -1);
    rightNeighbor = neighbor(dispList, cur, 1);
  }

  // Limites laterais e rebote na parede
  const clampedMinX = leftNeighbor ? -Infinity : Math.max(cur.bounds.x, cur.workArea.x) + halfW;
  const clampedMaxX = rightNeighbor ? Infinity : Math.min(cur.bounds.x + cur.bounds.width, cur.workArea.x + cur.workArea.width) - halfW;

  if (actor.cx < clampedMinX) {
    actor.cx = clampedMinX;
    if (actor.vx < 0) {
      actor.vx = -actor.vx * 0.65;
      if (!actor.ko && actor.stunMs <= 0) actor.dir = 1;
    }
  } else if (actor.cx > clampedMaxX) {
    actor.cx = clampedMaxX;
    if (actor.vx > 0) {
      actor.vx = -actor.vx * 0.65;
      if (!actor.ko && actor.stunMs <= 0) actor.dir = -1;
    }
  }

  // Gravidade e limites verticais (teto e chão da workArea)
  const ground = groundOf(cur);
  const minFoot = cur.workArea.y + SPRITE_H * scale;
  if (!actor.onGround || actor.vy < 0 || actor.foot < ground - 0.5) {
    actor.vy += GRAVITY * dt;
    actor.foot += actor.vy * dt;
  }

  if (actor.foot < minFoot) {
    actor.foot = minFoot;
    if (actor.vy < 0) actor.vy = 0;
  }

  if (actor.foot >= ground) {
    actor.foot = ground;
    actor.vy = 0;
    actor.onGround = true;
  } else {
    actor.onGround = false;
  }
}

function stepProjectiles(state, dt) {
  const gunWeapon = WEAPONS.gun;
  const remaining = [];

  for (const p of state.projectiles) {
    if (!p.alive) continue;
    const x0 = p.x;
    const y0 = p.y;
    const x1 = x0 + p.vx * dt;
    const y1 = y0 + p.vy * dt;
    const stepDist = Math.hypot(x1 - x0, y1 - y0);

    let hitActor = null;
    let bestActorDist = Infinity;

    for (const actor of state.actors) {
      if (actor.ko) continue;
      const scale = actor.scale || 1;
      const hitR = HALF_W * scale + 8;
      const center = actorCenter(actor);
      const segDist = distPointToSegment(center.x, center.y, x0, y0, x1, y1);
      if (segDist <= hitR) {
        const originDist = Math.hypot(center.x - x0, center.y - y0);
        if (originDist < bestActorDist) {
          bestActorDist = originDist;
          hitActor = actor;
        }
      }
    }

    if (hitActor) {
      const pushX = p.ux || (p.vx >= 0 ? 1 : -1);
      const pushY = p.uy || -0.25;
      applyHitToActor(state, hitActor, gunWeapon, pushX, pushY);
      p.alive = false;
      continue;
    }

    p.x = x1;
    p.y = y1;
    p.distTraveled += stepDist;
    if (p.distTraveled < p.range) {
      remaining.push(p);
    } else {
      p.alive = false;
    }
  }

  state.projectiles = remaining;
}

function stepEnemyProjectiles(state, dt, cursor) {
  const remaining = [];
  for (const p of state.enemyProjectiles) {
    if (!p.alive) continue;
    const x0 = p.x;
    const y0 = p.y;
    const x1 = x0 + p.vx * dt;
    const y1 = y0 + p.vy * dt;
    const stepDist = Math.hypot(x1 - x0, y1 - y0);

    if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
      const segDist = distPointToSegment(cursor.x, cursor.y, x0, y0, x1, y1);
      if (segDist <= CURSOR_HIT_R) {
        applyHitToCursor(state, p.weaponId || 'gun', p.damage, cursor.x, cursor.y);
        p.alive = false;
        continue;
      }
    }

    p.x = x1;
    p.y = y1;
    p.distTraveled += stepDist;
    if (p.distTraveled < p.range) remaining.push(p);
    else p.alive = false;
  }
  state.enemyProjectiles = remaining;
}

function stepHunt(state, dt, cursor, displays) {
  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
  const dispList = normalizeDisplays(displays || state.displays);
  state.displays = dispList;
  state.recentHits = [];
  state.recentEnemyAttacks = [];
  state.recentCursorHits = [];
  state.cursorFlinchMs = Math.max(0, (state.cursorFlinchMs || 0) - safeDt * 1000);

  if (safeDt > 0) {
    for (const actor of state.actors) {
      stepActor(actor, safeDt, cursor, dispList, state);
    }
    stepProjectiles(state, safeDt);
    if (state.enemyProjectiles && state.enemyProjectiles.length) {
      stepEnemyProjectiles(state, safeDt, cursor);
    }
  }

  updateAllDefeated(state);
  return state;
}

module.exports = {
  GRAVITY,
  HALF_W,
  SPRITE_H,
  FLEE_RANGE,
  MAX_FLEE_SPEED,
  WEAPONS,
  WEAPON_ORDER,
  groundOf,
  displayAt,
  neighbor,
  createHuntState,
  stepHunt,
  applyAttack,
};
