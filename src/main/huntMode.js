// Controlador do Modo de Caça ao Claude: janelas transparentes em tela cheia por monitor,
// loop de 60fps chamando huntLogic.js, captura de mouse/teclado e banner de conclusão.
const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const logic = require('./huntLogic');

const TICK_MS = 1000 / 60;
const VICTORY_BANNER_MS = 2200;
const KEY_TO_WEAPON = { '1': 'whip', '2': 'gun', '3': 'knife', '4': 'hammer' };

function createHuntController({ getDisplays, getActors, onStart, onEnd, getPrefs } = {}) {
  let active = false;
  let windows = []; // [{ win, display, ready }]
  let state = null;
  let displays = [];
  let weaponId = 'whip';
  let lastAttackAt = 0;
  let cursor = { x: 0, y: 0 };
  let aimDir = { x: 1, y: 0 };
  let loopTimer = null;
  let lastTick = 0;
  let victoryShown = false;
  let victoryTimer = null;
  let fxSeq = 1;
  let pendingFx = [];

  function resolvePrefs() {
    const p = (typeof getPrefs === 'function' ? getPrefs() : null) || {};
    return {
      finiteHp: Boolean(p.finiteHp ?? p.mascotHuntFiniteHp ?? p.huntFiniteHp),
      maxHp: Number(p.maxHp ?? p.mascotHuntMaxHp ?? p.huntMaxHp) || 100,
      versus: Boolean(p.versus ?? p.mascotHuntVersus),
      cursorFiniteHp: Boolean(p.cursorFiniteHp ?? p.mascotHuntCursorFiniteHp),
      cursorMaxHp: Number(p.cursorMaxHp ?? p.mascotHuntCursorMaxHp) || 100,
      theme: p.theme || 'dark',
    };
  }

  function resolveDisplays() {
    const list = typeof getDisplays === 'function' ? getDisplays() : null;
    if (Array.isArray(list) && list.length) return list;
    return screen.getAllDisplays();
  }

  function findEntryBySender(sender) {
    return windows.find((entry) => entry.win && !entry.win.isDestroyed() && entry.win.webContents === sender) || null;
  }

  function selectWeapon(id) {
    if (logic.WEAPONS[id]) weaponId = id;
  }

  function cycleWeapon(delta) {
    const idx = logic.WEAPON_ORDER.indexOf(weaponId);
    const step = delta > 0 ? 1 : -1;
    const nextIdx = (idx + step + logic.WEAPON_ORDER.length) % logic.WEAPON_ORDER.length;
    weaponId = logic.WEAPON_ORDER[nextIdx];
  }

  function updateCursor(gx, gy) {
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
    const dx = gx - cursor.x;
    const dy = gy - cursor.y;
    const len = Math.hypot(dx, dy);
    if (len >= 2) {
      aimDir = { x: dx / len, y: dy / len };
    }
    cursor = { x: gx, y: gy };
  }

  function handleAttack() {
    if (!active || !state || victoryShown) return;
    const weapon = logic.WEAPONS[weaponId];
    if (!weapon) return;
    const now = Date.now();
    if (now - lastAttackAt < weapon.cooldownMs) return;
    lastAttackAt = now;

    const origin =
      weapon.id === 'gun'
        ? { x: cursor.x - aimDir.x * 26, y: cursor.y - aimDir.y * 26 }
        : { x: cursor.x, y: cursor.y };
    const target = { x: cursor.x, y: cursor.y };

    const res = logic.applyAttack(state, weaponId, origin, target);
    pendingFx.push({
      seq: fxSeq++,
      kind: 'attack',
      weaponId,
      x: cursor.x,
      y: cursor.y,
      dx: aimDir.x,
      dy: aimDir.y,
      hitIds: res.hitIds,
    });
  }

  function onIpcReady(event) {
    if (!active || !state) return;
    const entry = findEntryBySender(event.sender);
    if (!entry) return;
    entry.ready = true;
    const prefs = resolvePrefs();
    entry.win.webContents.send('hunt:init', {
      display: entry.display,
      weapons: logic.WEAPONS,
      weaponOrder: logic.WEAPON_ORDER,
      weaponId,
      finiteHp: state.finiteHp,
      maxHp: state.maxHp,
      versus: state.versus,
      cursorFiniteHp: state.cursorFiniteHp,
      cursorMaxHp: state.cursorMaxHp,
      theme: prefs.theme,
    });
    entry.win.setBounds(entry.display.bounds);
    entry.win.setAlwaysOnTop(true, 'screen-saver');
    const pt = screen.getCursorScreenPoint();
    const b = entry.display.bounds;
    const cursorInside = pt.x >= b.x && pt.x < b.x + b.width && pt.y >= b.y && pt.y < b.y + b.height;
    if (cursorInside) entry.win.show();
    else entry.win.showInactive();
  }

  function onIpcInput(event, ev) {
    if (!active || !ev) return;
    const entry = findEntryBySender(event.sender);
    const b = entry ? entry.display.bounds : { x: 0, y: 0 };

    if (ev.type === 'mousemove') {
      if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
        updateCursor(b.x + ev.x, b.y + ev.y);
      }
    } else if (ev.type === 'mousedown') {
      if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
        updateCursor(b.x + ev.x, b.y + ev.y);
      }
      if (ev.button === 0) handleAttack();
    } else if (ev.type === 'wheel') {
      if (Number.isFinite(ev.deltaY) && ev.deltaY !== 0) cycleWeapon(ev.deltaY);
    } else if (ev.type === 'keydown') {
      if (ev.key === 'Escape') stop();
      else if (KEY_TO_WEAPON[ev.key]) selectWeapon(KEY_TO_WEAPON[ev.key]);
    }
  }

  function onIpcSelectWeapon(_event, id) {
    if (!active) return;
    selectWeapon(id);
  }

  function onIpcExit() {
    stop();
  }

  function registerIpc() {
    ipcMain.on('hunt:ready', onIpcReady);
    ipcMain.on('hunt:input', onIpcInput);
    ipcMain.on('hunt:select-weapon', onIpcSelectWeapon);
    ipcMain.on('hunt:exit', onIpcExit);
  }

  function unregisterIpc() {
    ipcMain.removeListener('hunt:ready', onIpcReady);
    ipcMain.removeListener('hunt:input', onIpcInput);
    ipcMain.removeListener('hunt:select-weapon', onIpcSelectWeapon);
    ipcMain.removeListener('hunt:exit', onIpcExit);
  }

  function tick() {
    if (!active || !state) return;
    const now = Date.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTick) / 1000));
    lastTick = now;

    // Acompanha o ponteiro global mesmo entre monitores
    try {
      const pt = screen.getCursorScreenPoint();
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        updateCursor(pt.x, pt.y);
      }
    } catch (_) {}

    logic.stepHunt(state, dt, cursor, displays);

    for (const h of state.recentHits) {
      pendingFx.push({
        seq: fxSeq++,
        kind: 'hit',
        weaponId: h.weaponId,
        actorId: h.actorId,
        damage: h.damage,
        ko: h.ko,
        x: h.x,
        y: h.y,
      });
    }

    for (const ea of state.recentEnemyAttacks || []) {
      pendingFx.push({
        seq: fxSeq++,
        kind: 'enemy-attack',
        weaponId: ea.weaponId,
        actorId: ea.actorId,
        x: ea.tx != null ? ea.tx : ea.x,
        y: ea.ty != null ? ea.ty : ea.y,
        ox: ea.x,
        oy: ea.y,
        dx: ea.dx,
        dy: ea.dy,
      });
    }

    for (const ch of state.recentCursorHits || []) {
      pendingFx.push({
        seq: fxSeq++,
        kind: 'cursor-hit',
        weaponId: ch.weaponId,
        damage: ch.damage,
        defeated: ch.defeated,
        x: ch.x,
        y: ch.y,
      });
    }

    if (state.winner && !victoryShown) {
      victoryShown = true;
      victoryTimer = setTimeout(() => stop(), VICTORY_BANNER_MS);
    }

    const weapon = logic.WEAPONS[weaponId];
    const cooldownRatio = weapon ? Math.max(0, Math.min(1, 1 - (now - lastAttackAt) / weapon.cooldownMs)) : 0;
    const remainingCount = state.actors.filter((a) => !a.ko).length;

    const frame = {
      actors: state.actors.map((a) => ({
        id: a.id,
        cx: a.cx,
        foot: a.foot,
        color: a.color,
        scale: a.scale,
        emotion: a.emotion,
        dir: a.dir,
        hp: a.hp,
        maxHp: a.maxHp,
        vx: a.vx,
        vy: a.vy,
        ko: a.ko,
        flinchMs: a.flinchMs,
        stunMs: a.stunMs,
        panic: a.panic,
        onGround: a.onGround,
        weaponId: a.weaponId,
        attackSwingMs: a.attackSwingMs,
      })),
      projectiles: state.projectiles.map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        vx: p.vx,
        vy: p.vy,
        ux: p.ux,
        uy: p.uy,
      })),
      enemyProjectiles: (state.enemyProjectiles || []).map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        ux: p.ux,
        uy: p.uy,
      })),
      cursor,
      aimDir,
      weaponId,
      cooldownRatio,
      finiteHp: state.finiteHp,
      versus: state.versus,
      cursorFiniteHp: state.cursorFiniteHp,
      cursorHp: state.cursorHp,
      cursorMaxHp: state.cursorMaxHp,
      cursorFlinchMs: state.cursorFlinchMs,
      winner: state.winner,
      victory: victoryShown,
      remainingCount,
      totalCount: state.actors.length,
      fx: pendingFx.splice(0),
    };

    for (const entry of windows) {
      if (entry.ready && entry.win && !entry.win.isDestroyed()) {
        entry.win.webContents.send('hunt:frame', frame);
      }
    }
  }

  function start() {
    if (active) return false;
    active = true;
    victoryShown = false;
    pendingFx = [];
    fxSeq = 1;
    weaponId = 'whip';
    lastAttackAt = 0;

    displays = resolveDisplays();
    const prefs = resolvePrefs();
    let rawActors = typeof getActors === 'function' ? getActors() : [];
    if (!Array.isArray(rawActors) || !rawActors.length) {
      const d = displays[0];
      rawActors = [
        {
          id: 'main',
          cx: d.workArea.x + Math.round(d.workArea.width / 2),
          foot: logic.groundOf(d),
          color: '#d97757',
          scale: 1,
          emotion: 'feliz',
          dir: 1,
        },
      ];
    }

    if (typeof onStart === 'function') onStart();

    state = logic.createHuntState(rawActors, {
      finiteHp: prefs.finiteHp,
      maxHp: prefs.maxHp,
      versus: prefs.versus,
      cursorFiniteHp: prefs.cursorFiniteHp,
      cursorMaxHp: prefs.cursorMaxHp,
      displays,
    });

    try {
      const pt = screen.getCursorScreenPoint();
      if (pt) cursor = { x: pt.x, y: pt.y };
    } catch (_) {}

    registerIpc();

    windows = displays.map((d) => {
      const win = new BrowserWindow({
        x: d.bounds.x,
        y: d.bounds.y,
        width: d.bounds.width,
        height: d.bounds.height,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        maximizable: false,
        minimizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        focusable: true,
        hasShadow: false,
        show: false,
        webPreferences: {
          preload: path.join(__dirname, 'huntPreload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setBounds(d.bounds);
      win.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return;
        if (input.key === 'Escape') {
          event.preventDefault();
          stop();
        } else if (KEY_TO_WEAPON[input.key]) {
          event.preventDefault();
          selectWeapon(KEY_TO_WEAPON[input.key]);
        }
      });
      win.on('closed', () => {
        if (active) stop();
      });
      win.loadFile(path.join(__dirname, '..', 'renderer', 'hunt.html'));
      return { win, display: d, ready: false };
    });

    lastTick = Date.now();
    loopTimer = setInterval(tick, TICK_MS);
    return true;
  }

  function stop() {
    if (!active) return false;
    active = false;

    clearInterval(loopTimer);
    loopTimer = null;
    clearTimeout(victoryTimer);
    victoryTimer = null;

    unregisterIpc();

    const finalActors = state
      ? state.actors.map((a) => ({
          id: a.id,
          cx: a.cx,
          foot: a.foot,
          color: a.color,
          scale: a.scale,
          emotion: a.emotion,
          dir: a.dir,
          hp: a.hp,
          maxHp: a.maxHp,
          ko: a.ko,
        }))
      : [];

    const toClose = windows;
    windows = [];
    state = null;

    for (const entry of toClose) {
      if (entry.win && !entry.win.isDestroyed()) {
        entry.win.destroy();
      }
    }

    if (typeof onEnd === 'function') onEnd(finalActors);
    return true;
  }

  function toggle() {
    return active ? stop() : start();
  }

  function isActive() {
    return active;
  }

  return { start, stop, toggle, isActive };
}

module.exports = { createHuntController };
