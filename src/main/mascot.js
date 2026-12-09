// Modo mascote: gerencia o mascote principal e os filhos ("flock"), além do balão compartilhado com o painel.
// As regras (emoção, física, passeio, roteamento, detecção de chacoalhão) estão em mascotLogic.js.
const { BrowserWindow, screen } = require('electron');
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');
const logic = require('./mascotLogic');
const sprites = require('../shared/mascotSprites');

const MASCOT_COLORS = sprites.MASCOT_COLORS || { o: '#d97757' };
const MASCOT_PALETTES = Array.isArray(sprites.MASCOT_PALETTES) && sprites.MASCOT_PALETTES.length
  ? sprites.MASCOT_PALETTES
  : ['#f43f5e', '#14b8a6', '#8b5cf6', '#f59e0b', '#38bdf8', '#ec4899', '#10b981', '#6366f1', '#fb7185', '#84cc16', '#06b6d4', '#eab308'];

const WIN_W = 540; // sobra dos lados e em cima para o balão de fala, que desliza perto das bordas
const WIN_H = 190;
const SPRITE_W = 64;
const SPRITE_H = 60;
const PANEL_W = 236;
const PANEL_WIN = { width: 308, height: 520 }; // mesma janela do painel clássico
const TICK_MS = 1000 / 60;
const SPEECH_MS = 7000;
const CONVO_SPEECH_MS = 9000;
const BALLOON_LEAVE_MS = 3000;
const GAZE_MS = 50; // hit-test único no processo principal + olhos seguindo o mouse (20Hz)
const CHEER_HOPS = 2;
const CHEER_TEXT = { session: 'Sessão renovada!', weekly: 'Semana renovada!' };
const FG_CACHE_MS = 1500;

// Classe e retângulo da janela em primeiro plano (para não passear por cima de tela cheia).
const FOREGROUND_PS = `
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class Fg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public struct RECT { public int L, T, R, B; }
}
"@
$h = [Fg]::GetForegroundWindow(); $r = New-Object Fg+RECT; [void][Fg]::GetWindowRect($h, [ref]$r)
$s = New-Object Text.StringBuilder 256; [void][Fg]::GetClassName($h, $s, 256)
"$($r.L),$($r.T),$($r.R),$($r.B),$($s.ToString())"
`;

function createFullscreenChecker() {
  let inFlight = null;
  let cachedAt = 0;
  let cachedVal = false;
  return function foregroundIsFullscreen() {
    if (process.platform !== 'win32') return Promise.resolve(false);
    const now = Date.now();
    if (now - cachedAt < FG_CACHE_MS) return Promise.resolve(cachedVal);
    if (inFlight) return inFlight;
    inFlight = new Promise((resolve) => {
      const encoded = Buffer.from(FOREGROUND_PS, 'utf16le').toString('base64');
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
        inFlight = null;
        cachedAt = Date.now();
        if (err) { cachedVal = false; return resolve(false); }
        const rects = screen.getAllDisplays().map((d) => screen.dipToScreenRect(null, d.bounds));
        cachedVal = logic.isFullscreen(logic.parseForeground(stdout), rects);
        resolve(cachedVal);
      });
    });
    return inFlight;
  };
}

// opts: store, getDisplays() -> monitores marcados, onMenu(win, actorId), onSpeechClick(meta)
function createMascot(opts) {
  const { store } = opts;
  const foregroundIsFullscreen = createFullscreenChecker();

  let balloon = null;
  let balloonHeight = 430;
  let balloonTimer = null;
  let balloonOwnerId = null;
  let destroyed = false;
  let huntSuspended = false;

  let actors = [];
  let ticker = null;
  let lastTick = 0;
  let avgTickMs = 0;
  let gazeTimer = null;

  let prevData = null; // dado anterior, para perceber que a janela virou
  let barValues = { session: null, weekly: null };
  let realEmotion = 'feliz';
  let summary = '';
  let sessionRouteMap = {};
  const childColorCache = {};

  const walking = () => store.get('mascotMove') === 'walk';
  const displays = () => {
    const list = opts.getDisplays();
    return list.length ? list : screen.getAllDisplays();
  };
  const everyDisplay = () => (walking() ? displays() : screen.getAllDisplays());
  const mainActor = () => actors[0] || null;
  const actorById = (id) => actors.find((a) => a.id === id) || null;
  const actorBySender = (sender) => {
    if (!sender) return mainActor();
    return actors.find((a) => a.win && !a.win.isDestroyed() && a.win.webContents === sender) || null;
  };

  function childScalePref() {
    const raw = Number(store.get('mascotChildScale'));
    const pct = Number.isFinite(raw) && raw > 0 ? raw : 100;
    return Math.max(0.4, Math.min(1.5, pct / 100));
  }

  function safeMaxChildren() {
    return logic.computeSafeMaxChildren({
      cpuCount: os.cpus().length,
      totalMemBytes: os.totalmem(),
      avgTickMs,
    });
  }

  function pickChildColor(id) {
    if (childColorCache[id]) return childColorCache[id];
    const used = new Set(actors.map((a) => a.color));
    const available = MASCOT_PALETTES.filter((c) => !used.has(c));
    const pool = available.length ? available : MASCOT_PALETTES;
    const chosen = pool[Math.floor(Math.random() * pool.length)] || MASCOT_PALETTES[0];
    childColorCache[id] = chosen;
    return chosen;
  }

  function defaultPos(index = 0) {
    const d = displays()[0];
    const spread = index === 0 ? 0 : ((index % 2 === 1 ? -1 : 1) * Math.ceil(index / 2) * 76);
    const minX = d.workArea.x + logic.HALF_W;
    const maxX = d.workArea.x + d.workArea.width - logic.HALF_W;
    const cx = Math.max(minX, Math.min(maxX, d.workArea.x + d.workArea.width - 160 + spread));
    return { cx, foot: logic.groundOf(d) };
  }

  function loadActorPos(actor, index) {
    let saved = null;
    if (actor.id === 'main') {
      saved = store.get('mascotPos');
    } else {
      const childMap = store.get('mascotChildPos');
      if (childMap && typeof childMap === 'object') saved = childMap[actor.id];
    }
    const okNum = saved && Number.isFinite(saved.cx) && Number.isFinite(saved.foot);
    actor.pos = okNum ? { cx: saved.cx, foot: saved.foot } : defaultPos(index);
    actor.cur = logic.displayAt(everyDisplay(), actor.pos.cx, actor.pos.foot - 1);
    const b = actor.cur.bounds;
    const spriteH = SPRITE_H * actor.scale;
    if (actor.pos.cx < b.x || actor.pos.cx > b.x + b.width || actor.pos.foot < b.y + spriteH || actor.pos.foot > b.y + b.height) {
      actor.pos = defaultPos(index);
      actor.cur = logic.displayAt(everyDisplay(), actor.pos.cx, actor.pos.foot - 1);
    }
  }

  function saveActorPos(actor) {
    if (!actor.pos) return;
    const pt = { cx: Math.round(actor.pos.cx), foot: Math.round(actor.pos.foot) };
    if (actor.id === 'main') {
      store.set('mascotPos', pt);
    } else {
      const prev = store.get('mascotChildPos');
      const next = prev && typeof prev === 'object' ? { ...prev, [actor.id]: pt } : { [actor.id]: pt };
      store.set('mascotChildPos', next);
    }
  }

  function saveAllPositions() {
    for (const a of actors) saveActorPos(a);
  }

  function placeActor(actor) {
    if (!actor.win || actor.win.isDestroyed() || !actor.pos) return;
    actor.win.setBounds({ x: Math.round(actor.pos.cx - WIN_W / 2), y: Math.round(actor.pos.foot - WIN_H), width: WIN_W, height: WIN_H });
  }

  function bubbleRoom(actor) {
    const b = actor.cur.bounds;
    return { left: Math.round(actor.pos.cx - b.x), right: Math.round(b.x + b.width - actor.pos.cx) };
  }

  function actorPose(actor) {
    if (actor.mode === 'drag') return 'drag';
    if (actor.mode === 'air') return actor.hopGround != null ? 'hop' : 'air';
    if (actor.mode === 'walk') return 'walk';
    return actor.speech ? 'talk' : 'idle';
  }

  function pushActor(actor) {
    if (!actor.win || actor.win.isDestroyed()) return;
    actor.win.webContents.send('mascot:state', {
      pose: actorPose(actor),
      fast: actor.mode === 'walk' && actor.speed > logic.WALK_SPEED,
      dir: actor.dir,
      emotion: actor.dizzy && actor.emotion !== 'morto' ? 'tonto' : actor.emotion,
      color: actor.color,
      scale: actor.scale,
      speech: actor.speech,
      speechClickable: !!actor.speechClickable,
      summary,
      bars: store.get('mascotBar') ? barValues : null,
      room: bubbleRoom(actor),
      theme: store.get('theme'),
    });
  }

  function pushAll() {
    for (const a of actors) pushActor(a);
  }

  function actorFixedEmote(actor) {
    if (actor.id === 'main') return store.get('mascotEmote');
    const perChild = store.get('mascotChildEmotes');
    if (perChild && typeof perChild === 'object' && perChild[actor.id]) return perChild[actor.id];
    return actor.fixedEmote || store.get('mascotEmote');
  }

  function applyActorEmotion(actor) {
    actor.emotion = logic.shownEmotion(realEmotion, actorFixedEmote(actor), actor.tempEmote);
    if (actor.emotion === 'morto') halt(actor);
    pushActor(actor);
  }

  function applyAllEmotions() {
    for (const a of actors) applyActorEmotion(a);
  }

  // ---------- relógio de movimento compartilhado: só roda enquanto algum mascote anda ou está no ar ----------
  function startTicker() {
    if (ticker || huntSuspended) return;
    lastTick = Date.now();
    ticker = setInterval(tickAll, TICK_MS);
  }

  function stopTicker() {
    clearInterval(ticker);
    ticker = null;
  }

  function stopTickerIfIdle() {
    if (actors.some((a) => a.mode === 'walk' || a.mode === 'air')) return;
    const col = logic.resolveMascotCollisions(
      actors.map((a) => ({ id: a.id, cx: a.pos ? a.pos.cx : 0, foot: a.pos ? a.pos.foot : 0, scale: a.scale, mode: a.mode, cur: a.cur })),
      TICK_MS / 1000,
    );
    if (!col.hasOverlap) stopTicker();
  }

  function triggerDizzy(actor) {
    if (!actor || actor.emotion === 'morto') return;
    clearTimeout(actor.dizzyTimer);
    actor.dizzy = true;
    pushActor(actor);
    actor.dizzyTimer = setTimeout(() => {
      actor.dizzy = false;
      actor.dizzyTimer = null;
      pushActor(actor);
      scheduleWalk(actor);
    }, logic.SHAKE_CONFUSE_MS);
  }

  function settle(actor) {
    actor.mode = 'idle';
    stopTickerIfIdle();
    saveActorPos(actor);
    if (actor.pendingConfuse) {
      actor.pendingConfuse = false;
      if (actor.emotion !== 'morto') triggerDizzy(actor);
      else pushActor(actor);
    } else {
      pushActor(actor);
    }
    scheduleWalk(actor);
  }

  function tickActor(actor, dt) {
    const halfW = logic.HALF_W * actor.scale;
    if (actor.mode === 'walk') {
      const r = logic.stepWalk({ cx: actor.pos.cx, dir: actor.dir, left: actor.left, speed: actor.speed, stopAtEdge: actor.stopAtEdge, halfW }, dt, actor.cur, displays());
      actor.pos.cx = r.cx;
      if (r.type === 'walk') {
        if (r.dir !== actor.dir) { actor.dir = r.dir; pushActor(actor); }
        actor.left = r.left;
      } else if (r.type === 'cross') {
        actor.cur = r.to;
        actor.left = r.left;
        if (actor.left <= 0) return settle(actor);
      } else if (r.type === 'fall' || r.type === 'jump') {
        actor.resumeLeft = Math.max(60, actor.left);
        if (r.type === 'fall') actor.cur = r.to;
        actor.vel = { vx: r.vx, vy: r.vy || 0, to: r.to };
        actor.mode = 'air';
        pushActor(actor);
      } else {
        placeActor(actor);
        return settle(actor);
      }
    } else if (actor.mode === 'air') {
      if (actor.vel.to && actor.cur.id !== actor.vel.to.id) {
        const b = actor.vel.to.bounds;
        if (actor.pos.cx >= b.x && actor.pos.cx < b.x + b.width) actor.cur = actor.vel.to;
      }
      const ground = actor.hopGround != null ? actor.hopGround : logic.groundOf(actor.cur);
      const r = logic.stepAir({ cx: actor.pos.cx, foot: actor.pos.foot, vx: actor.vel.vx, vy: actor.vel.vy }, dt, ground);
      actor.pos.cx = r.cx;
      actor.pos.foot = r.foot;
      actor.vel.vy = r.vy;
      if (r.landed && actor.hopGround != null) {
        actor.hops--;
        if (actor.hops > 0) actor.vel = { vx: 0, vy: logic.jumpVelocity(0) };
        else { actor.hopGround = null; placeActor(actor); return settle(actor); }
      } else if (r.landed) {
        if (actor.resumeLeft > 0 && walking() && actor.emotion !== 'morto') {
          actor.left = actor.resumeLeft;
          actor.resumeLeft = 0;
          actor.mode = 'walk';
          pushActor(actor);
        } else {
          actor.resumeLeft = 0;
          placeActor(actor);
          return settle(actor);
        }
      }
    }
    placeActor(actor);
  }

  function tickAll() {
    if (destroyed || huntSuspended) { stopTicker(); return; }
    const startMs = performance.now();
    const now = Date.now();
    const dt = Math.min(0.05, (now - lastTick) / 1000);
    lastTick = now;
    for (const a of actors) {
      if (a.mode === 'walk' || a.mode === 'air') tickActor(a, dt);
    }
    // Separação suave por colisão para que mascotes não fiquem um em cima do outro
    if (actors.length > 1) {
      const col = logic.resolveMascotCollisions(
        actors.map((a) => ({ id: a.id, cx: a.pos ? a.pos.cx : 0, foot: a.pos ? a.pos.foot : 0, scale: a.scale, mode: a.mode, cur: a.cur })),
        dt,
      );
      for (const id of col.movedIds) {
        const a = actorById(id);
        if (!a || !a.pos) continue;
        a.pos.cx = col.positions[id];
        placeActor(a);
      }
      if (!col.hasOverlap) stopTickerIfIdle();
    } else {
      stopTickerIfIdle();
    }
    const elapsed = performance.now() - startMs;
    avgTickMs = avgTickMs ? avgTickMs * 0.9 + elapsed * 0.1 : elapsed;
  }

  // ---------- passeio ----------
  function scheduleWalk(actor) {
    clearTimeout(actor.walkTimer);
    actor.walkTimer = null;
    if (destroyed || huntSuspended || !walking()) return;
    actor.walkTimer = setTimeout(() => tryWalk(actor), logic.nextWalkDelayMs(store.get('mascotFreq')));
  }

  function scheduleAllWalks() {
    for (const a of actors) scheduleWalk(a);
  }

  async function tryWalk(actor) {
    if (destroyed || huntSuspended || !actors.includes(actor)) return;
    const busy = () => actor.mode !== 'idle' || actor.emotion === 'morto' || actor.speech || (balloonOpen() && balloonOwnerId === actor.id) || !actor.win || actor.win.isDestroyed() || !actor.win.isVisible();
    if (!walking() || busy()) return scheduleWalk(actor);
    if (await foregroundIsFullscreen()) return scheduleWalk(actor);
    if (destroyed || huntSuspended || !actors.includes(actor) || busy()) return scheduleWalk(actor);
    const plan = logic.planWalk();
    actor.dir = plan.dir;
    actor.left = plan.distance;
    actor.speed = logic.WALK_SPEED;
    actor.stopAtEdge = false;
    actor.mode = 'walk';
    pushActor(actor);
    startTicker();
  }

  function halt(actor) {
    if (actor.mode !== 'walk') return;
    actor.mode = 'idle';
    stopTickerIfIdle();
    saveActorPos(actor);
    scheduleWalk(actor);
  }

  function dropToGround(actor) {
    actor.cur = logic.displayAt(displays(), actor.pos.cx, actor.pos.foot - 1);
    const b = actor.cur.bounds;
    const hw = logic.HALF_W * actor.scale;
    actor.pos.cx = Math.max(b.x + hw, Math.min(b.x + b.width - hw, actor.pos.cx));
    const ground = logic.groundOf(actor.cur);
    if (actor.pos.foot >= ground) {
      actor.pos.foot = ground;
      placeActor(actor);
      return settle(actor);
    }
    actor.vel = { vx: 0, vy: 0 };
    actor.resumeLeft = 0;
    actor.mode = 'air';
    pushActor(actor);
    startTicker();
  }

  // ---------- balão com o painel clássico (compartilhado, abre acima de quem foi clicado) ----------
  const balloonOpen = () => !!(balloon && !balloon.isDestroyed() && balloon.isVisible());

  function balloonTimeoutMs() {
    const sec = Number(store.get('mascotBalloonSec'));
    return (Number.isFinite(sec) && sec > 0 ? sec : 10) * 1000;
  }

  function startBalloonTimer(ms = balloonTimeoutMs()) {
    clearTimeout(balloonTimer);
    balloonTimer = null;
    if (!balloonOpen()) return;
    const capped = Math.max(500, Math.min(ms, balloonTimeoutMs()));
    balloonTimer = setTimeout(closeBalloon, capped);
  }

  function createBalloon() {
    balloon = new BrowserWindow({
      ...PANEL_WIN,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      hasShadow: false,
      show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    balloon.setAlwaysOnTop(true, 'screen-saver');
    balloon.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), { query: { balloon: '1' } });
  }

  function placeBalloon(actor = actorById(balloonOwnerId) || mainActor()) {
    if (!balloon || balloon.isDestroyed() || !actor || !actor.pos) return;
    const w = SPRITE_W * actor.scale;
    const h = SPRITE_H * actor.scale;
    const sprite = { x: actor.pos.cx - w / 2, y: actor.pos.foot - h, width: w, height: h };
    const at = logic.balloonPosition(sprite, { width: PANEL_W, height: balloonHeight }, PANEL_WIN, actor.cur.workArea);
    balloon.setBounds({ ...at, ...PANEL_WIN });
  }

  function closeBalloon() {
    clearTimeout(balloonTimer);
    balloonTimer = null;
    balloonOwnerId = null;
    if (balloonOpen()) balloon.hide();
    scheduleAllWalks();
  }

  function toggleBalloon(actor = mainActor()) {
    if (!balloon || balloon.isDestroyed() || !actor) return;
    if (balloonOpen() && balloonOwnerId === actor.id) return closeBalloon();
    balloonOwnerId = actor.id;
    halt(actor);
    pushActor(actor);
    placeBalloon(actor);
    balloon.showInactive();
    startBalloonTimer(balloonTimeoutMs());
  }

  // ---------- criação e reconciliação de janelas (principal + filhos) ----------
  // No Windows, janelas transparentes + focusable:false perdem o hit-testing/drag após hide()/showInactive()
  // ou bloqueio de tela (DWM). Recriar a BrowserWindow leve (mascot.html) garante um HWND novo e 100% arrastável.
  function spawnActorWindow(actor) {
    if (destroyed) return;
    if (actor.win && !actor.win.isDestroyed()) actor.win.destroy();
    actor.win = null;
    actor.ignoring = true;
    actor.lastGaze = { x: 0, y: 0 };
    if (huntSuspended || !store.get('visible')) return;

    const win = new BrowserWindow({
      width: WIN_W,
      height: WIN_H,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      hasShadow: false,
      show: false,
      // sem economia de temporizadores em segundo plano: o piscar e a troca de quadros dependem deles
      webPreferences: { preload: path.join(__dirname, 'mascotPreload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    actor.win = win;
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true, { forward: true });
    win.loadFile(path.join(__dirname, '..', 'renderer', 'mascot.html'));
    win.webContents.once('did-finish-load', () => {
      if (destroyed || actor.win !== win || win.isDestroyed()) return;
      placeActor(actor);
      pushActor(actor);
      if (store.get('visible') && !huntSuspended) {
        win.showInactive();
        win.setAlwaysOnTop(true, 'screen-saver');
      }
      if (!huntSuspended) {
        if (walking()) dropToGround(actor);
        else scheduleWalk(actor);
      }
    });
  }

  function createActor(id, index, color, scale) {
    const actor = {
      id,
      index,
      color,
      scale,
      win: null,
      ignoring: true,
      pos: null,
      cur: null,
      mode: 'idle',
      dir: 1,
      left: 0,
      vel: { vx: 0, vy: 0 },
      resumeLeft: 0,
      walkTimer: null,
      dragOrigin: null,
      speed: logic.WALK_SPEED,
      stopAtEdge: false,
      hops: 0,
      hopGround: null,
      lastGaze: { x: 0, y: 0 },
      fixedEmote: null,
      tempEmote: null,
      tempTimer: null,
      emotion: 'feliz',
      speech: null,
      speechClickable: false,
      speechMeta: null,
      speechTimer: null,
      shakeDetector: logic.createShakeDetector(),
      pendingConfuse: false,
    };

    loadActorPos(actor, index);
    applyActorEmotionInit(actor);
    spawnActorWindow(actor);
    return actor;
  }

  function applyActorEmotionInit(actor) {
    actor.emotion = logic.shownEmotion(realEmotion, actorFixedEmote(actor), actor.tempEmote);
  }

  function destroyActor(actor) {
    clearTimeout(actor.walkTimer);
    clearTimeout(actor.speechTimer);
    clearTimeout(actor.tempTimer);
    clearTimeout(actor.dizzyTimer);
    saveActorPos(actor);
    if (balloonOwnerId === actor.id) closeBalloon();
    if (actor.win && !actor.win.isDestroyed()) actor.win.destroy();
    actor.win = null;
  }

  function reconcileChildren() {
    if (destroyed) return;
    const requested = Math.max(0, Math.round(Number(store.get('mascotCount')) || 0));
    const targetChildren = Math.min(requested, safeMaxChildren());
    const childScale = childScalePref();

    // Remove filhos excedentes
    while (actors.length - 1 > targetChildren) {
      const removed = actors.pop();
      destroyActor(removed);
    }

    // Atualiza escala dos filhos existentes
    for (let i = 1; i < actors.length; i++) {
      if (actors[i].scale !== childScale) {
        actors[i].scale = childScale;
        pushActor(actors[i]);
      }
    }

    // Cria novos filhos até targetChildren
    while (actors.length - 1 < targetChildren) {
      const idx = actors.length;
      const id = `child-${idx}`;
      actors.push(createActor(id, idx, pickChildColor(id), childScale));
    }

    if (actors.length > 1) startTicker();
    stopTickerIfIdle();
  }

  function create() {
    actors.push(createActor('main', 0, MASCOT_COLORS.o || '#d97757', 1));
    reconcileChildren();
    createBalloon();
  }

  function onDisplaysChanged() {
    if (destroyed) return;
    const list = everyDisplay();
    for (const a of actors) {
      if (!a.pos || a.mode === 'drag') continue;
      a.cur = logic.displayAt(list, a.pos.cx, a.pos.foot - 1);
      const b = a.cur.bounds;
      const hw = logic.HALF_W * a.scale;
      const sh = SPRITE_H * a.scale;
      const outside = a.pos.cx < b.x || a.pos.cx > b.x + b.width || a.pos.foot < b.y + sh || a.pos.foot > b.y + b.height;
      if (outside) {
        a.pos.cx = Math.max(b.x + hw, Math.min(b.x + b.width - hw, a.pos.cx));
        a.pos.foot = logic.groundOf(a.cur);
      }
      if (walking() && !huntSuspended) dropToGround(a);
      else { placeActor(a); saveActorPos(a); pushActor(a); }
    }
    if (balloonOpen()) placeBalloon();
  }

  // A janela virou: fala (o principal) e dá dois pulinhos no lugar.
  function celebrateActor(actor, text) {
    if (!actor || actor.mode === 'drag' || actor.mode === 'air' || !actor.win || actor.win.isDestroyed()) return;
    halt(actor);
    if (text) api.say(text, actor.id);
    actor.hops = CHEER_HOPS;
    actor.hopGround = actor.pos.foot;
    actor.resumeLeft = 0;
    actor.vel = { vx: 0, vy: logic.jumpVelocity(0) };
    actor.mode = 'air';
    pushActor(actor);
    startTicker();
  }

  function celebrate(kind) {
    if (huntSuspended) return;
    for (const a of actors) celebrateActor(a, a.id === 'main' ? CHEER_TEXT[kind] : null);
  }

  // Hit-test único no processo principal + olhos seguindo o mouse.
  // Apenas UM mascote por vez (o mais próximo sob o cursor, trazido ao topo com moveTop) captura cliques,
  // eliminando qualquer conflito entre janelas transparentes sobrepostas de pai e filhos.
  function hitTestActor(a, cursor) {
    if (!a.pos) return false;
    const hw = (SPRITE_W * a.scale) / 2 + 4;
    const sh = SPRITE_H * a.scale + 4;
    const onSprite = cursor.x >= a.pos.cx - hw && cursor.x <= a.pos.cx + hw && cursor.y >= a.pos.foot - sh && cursor.y <= a.pos.foot + 4;
    if (onSprite) return true;
    if (a.speech && a.speechClickable) {
      return cursor.x >= a.pos.cx - 140 && cursor.x <= a.pos.cx + 140 && cursor.y >= a.pos.foot - WIN_H && cursor.y <= a.pos.foot - sh;
    }
    return false;
  }

  function watchCursor() {
    clearInterval(gazeTimer);
    gazeTimer = setInterval(() => {
      if (destroyed || huntSuspended) return;
      const cursor = screen.getCursorScreenPoint();

      // Se algum mascote está sendo segurado ou clicado, só ele mantém captura de mouse.
      let activeTarget = actors.find((a) => (a.mode === 'drag' || a.mouseHeld) && a.win && !a.win.isDestroyed() && a.win.isVisible()) || null;
      if (!activeTarget) {
        let bestDist = Infinity;
        for (const a of actors) {
          if (!a.win || a.win.isDestroyed() || !a.win.isVisible()) continue;
          if (!hitTestActor(a, cursor)) continue;
          const dist = Math.abs(cursor.x - a.pos.cx);
          if (dist < bestDist) {
            bestDist = dist;
            activeTarget = a;
          }
        }
      }

      for (const a of actors) {
        if (!a.win || a.win.isDestroyed() || !a.win.isVisible()) continue;
        if (a === activeTarget) {
          if (a.ignoring !== false) {
            a.ignoring = false;
            a.win.moveTop();
            a.win.setIgnoreMouseEvents(false);
          }
        } else if (a.ignoring !== true) {
          a.ignoring = true;
          a.win.setIgnoreMouseEvents(true, { forward: true });
        }

        const g = a.mode === 'idle' ? logic.gaze(cursor, { x: a.pos.cx, y: a.pos.foot - 36 * a.scale }) : { x: 0, y: 0 };
        if (g.x === a.lastGaze.x && g.y === a.lastGaze.y) continue;
        a.lastGaze = g;
        a.win.webContents.send('mascot:gaze', g);
      }
    }, GAZE_MS);
  }

  // Recuperação pós-bloqueio de tela / retorno de suspensão no Windows:
  // recria as janelas transparentes dos mascotes para garantir HWND e hit-testing novos.
  function recoverFromLock() {
    if (destroyed) return;
    for (const a of actors) {
      a.mouseHeld = false;
      a.shakeDetector.reset();
      a.pendingConfuse = false;
      if (a.mode === 'drag') {
        a.mode = 'idle';
        a.cur = logic.displayAt(everyDisplay(), a.pos.cx, a.pos.foot - 1);
        saveActorPos(a);
      }
      if (!huntSuspended && store.get('visible')) {
        spawnActorWindow(a);
      }
    }
    if (balloon && !balloon.isDestroyed()) {
      balloon.setAlwaysOnTop(true, 'screen-saver');
      balloon.setIgnoreMouseEvents(true, { forward: true });
      if (balloonOpen()) startBalloonTimer(balloonTimeoutMs());
    }
    if (!huntSuspended) {
      watchCursor();
      scheduleAllWalks();
    }
  }

  create();
  watchCursor();

  function getFollowerIds() {
    const saved = store.get('mascotFollowers');
    if (Array.isArray(saved)) return saved.filter((id) => typeof id === 'string');
    return ['main'];
  }

  function isFollowingMouse(id = 'main') {
    return getFollowerIds().includes(id);
  }

  function setFollowerIds(ids) {
    const unique = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string'))];
    store.set('mascotFollowers', unique);
  }

  const isMascot = (wc) => !!actors.some((a) => a.win && !a.win.isDestroyed() && wc === a.win.webContents);
  const isBalloon = (wc) => !!(balloon && !balloon.isDestroyed() && wc === balloon.webContents);

  const api = {
    isMascot,
    isBalloon,
    onDisplaysChanged,
    safeMaxChildren,
    recoverFromLock,
    // Dados novos: recalcula emoção e resumo. Morto não anda.
    update(payload) {
      const data = payload && payload.data;
      const reset = payload && payload.state === 'ok' ? logic.detectReset(prevData, data) : null;
      if (payload && payload.state === 'ok') prevData = data;
      realEmotion = logic.emotion(payload);
      summary = logic.summary(payload);
      barValues = logic.bars(data);
      applyAllEmotions();
      if (reset) celebrate(reset);
    },
    // Reação escolhida no menu por alguns segundos (null cancela).
    setTempEmote(name, ms = 30000, id = 'main') {
      const targets = id === 'all' ? actors : [actorById(id) || mainActor()].filter(Boolean);
      for (const a of targets) {
        clearTimeout(a.tempTimer);
        a.tempTimer = null;
        a.tempEmote = logic.EMOTES.includes(name) ? name : null;
        if (a.tempEmote) {
          a.tempTimer = setTimeout(() => {
            a.tempEmote = null;
            a.tempTimer = null;
            applyActorEmotion(a);
            scheduleWalk(a);
          }, ms);
        }
        applyActorEmotion(a);
      }
    },
    tempEmote: (id = 'main') => {
      const a = actorById(id) || mainActor();
      return a ? a.tempEmote : null;
    },
    setFixedEmote(name, id = 'main') {
      const val = logic.EMOTES.includes(name) ? name : 'auto';
      if (id === 'main') {
        store.set('mascotEmote', val);
        applyAllEmotions();
        return;
      }
      const a = actorById(id);
      if (!a) return;
      a.fixedEmote = val === 'auto' ? null : val;
      const prev = store.get('mascotChildEmotes');
      const next = prev && typeof prev === 'object' ? { ...prev } : {};
      if (val === 'auto') delete next[id];
      else next[id] = val;
      store.set('mascotChildEmotes', next);
      applyActorEmotion(a);
    },
    fixedEmote: (id = 'main') => {
      const a = actorById(id) || mainActor();
      return a ? actorFixedEmote(a) : 'auto';
    },
    isFollowingMouse,
    toggleFollowMouse(senderOrId) {
      const a = typeof senderOrId === 'string' ? actorById(senderOrId) : actorBySender(senderOrId);
      if (!a) return false;
      const ids = getFollowerIds();
      const idx = ids.indexOf(a.id);
      let next;
      if (idx >= 0) {
        ids.splice(idx, 1);
        next = false;
      } else {
        ids.push(a.id);
        next = true;
      }
      setFollowerIds(ids);
      api.say(next ? 'Seguindo o mouse!' : 'Parei de seguir o mouse.', a.id);
      return next;
    },
    setFollowPreset(preset) {
      if (preset === 'all') setFollowerIds(actors.map((a) => a.id));
      else if (preset === 'main') setFollowerIds(['main']);
    },
    // Atalho global: os mascotes marcados (padrão: só o principal) correm em formação até o mouse.
    goTo(point) {
      if (!walking()) return 'fixed';
      if (huntSuspended) return 'busy';
      const marked = actors.filter((a) => isFollowingMouse(a.id));
      if (!marked.length) return 'none';
      const eligible = marked.filter((a) => a.emotion !== 'morto' && a.mode !== 'air' && a.mode !== 'drag' && a.win && !a.win.isDestroyed() && a.win.isVisible());
      if (!eligible.length) {
        return marked.every((a) => a.emotion === 'morto') ? 'dead' : 'busy';
      }
      const targetDisplay = logic.displayAt(displays(), point.x, point.y);
      const formation = logic.planGoToFormation(
        eligible.map((a) => ({ id: a.id, cx: a.pos.cx, scale: a.scale })),
        point.x,
        targetDisplay,
      );
      let moved = 0;
      for (const slot of formation) {
        if (!slot.plan) continue;
        const a = actorById(slot.id);
        if (!a) continue;
        if (balloonOwnerId === a.id) closeBalloon();
        clearTimeout(a.walkTimer);
        a.walkTimer = null;
        a.dir = slot.plan.dir;
        a.left = slot.plan.distance;
        a.speed = logic.RUN_SPEED;
        a.stopAtEdge = true;
        a.mode = 'walk';
        pushActor(a);
        moved++;
      }
      if (!moved) return 'there';
      closeBalloon();
      startTicker();
      return 'going';
    },
    // Alerta virando fala (não clicável).
    say(text, id = 'main') {
      const a = actorById(id) || mainActor();
      if (!a) return;
      a.speech = String(text || '').slice(0, 140);
      a.speechClickable = false;
      a.speechMeta = null;
      if (!a.stopAtEdge) halt(a);
      pushActor(a);
      clearTimeout(a.speechTimer);
      a.speechTimer = setTimeout(() => {
        a.speech = null;
        a.speechClickable = false;
        a.speechMeta = null;
        a.speechTimer = null;
        pushActor(a);
        scheduleWalk(a);
      }, SPEECH_MS);
    },
    // Fala roteada para conversas do Claude Code/Desktop (balão clicável).
    sayForConversation({ sessionId, text, cwd, activeSessionIds } = {}) {
      const childIds = actors.filter((a) => a.id !== 'main').map((a) => a.id);
      const activeIds = Array.isArray(activeSessionIds) ? activeSessionIds : (sessionId ? [sessionId] : []);
      const routed = logic.routeConversationSpeech(sessionId, activeIds, childIds, sessionRouteMap);
      sessionRouteMap = routed.map;
      const a = actorById(routed.targetId) || mainActor();
      if (!a) return 'main';
      a.speech = String(text || '').slice(0, 140);
      a.speechClickable = true;
      a.speechMeta = { sessionId, cwd, text: a.speech, actorId: a.id };
      if (!a.stopAtEdge) halt(a);
      pushActor(a);
      clearTimeout(a.speechTimer);
      a.speechTimer = setTimeout(() => {
        a.speech = null;
        a.speechClickable = false;
        a.speechMeta = null;
        a.speechTimer = null;
        pushActor(a);
        scheduleWalk(a);
      }, CONVO_SPEECH_MS);
      return a.id;
    },
    speechClick(sender) {
      const a = actorBySender(sender);
      if (!a || !a.speechMeta) return;
      const meta = { ...a.speechMeta };
      clearTimeout(a.speechTimer);
      a.speechTimer = null;
      a.speech = null;
      a.speechClickable = false;
      a.speechMeta = null;
      pushActor(a);
      scheduleWalk(a);
      if (typeof opts.onSpeechClick === 'function') opts.onSpeechClick(meta);
    },
    // Preferência de movimento, quantidade de filhos, escala, balão ou frequência mudou.
    refreshPrefs() {
      reconcileChildren();
      applyAllEmotions();
      if (balloonOpen() && balloonTimer) startBalloonTimer(balloonTimeoutMs());
      for (const a of actors) {
        if (a.mode === 'drag') continue;
        if (walking()) {
          if (a.mode === 'idle' && !huntSuspended) dropToGround(a);
        } else if (a.mode !== 'idle') {
          a.mode = 'idle';
          saveActorPos(a);
          pushActor(a);
        }
        scheduleWalk(a);
      }
      stopTickerIfIdle();
    },
    setVisible(show) {
      for (const a of actors) {
        if (show && !huntSuspended) {
          if (!a.win || a.win.isDestroyed() || !a.win.isVisible()) spawnActorWindow(a);
        } else {
          clearTimeout(a.walkTimer);
          a.walkTimer = null;
          if (a.mode === 'drag') a.mode = 'idle';
          if (a.win && !a.win.isDestroyed()) a.win.destroy();
          a.win = null;
        }
      }
      if (!show) {
        stopTicker();
        closeBalloon();
      }
    },
    toBalloon(channel, payload) {
      if (balloon && !balloon.isDestroyed()) balloon.webContents.send(channel, payload);
    },
    setBalloonHeight(h) {
      if (!Number.isFinite(h) || h < 100 || h > PANEL_WIN.height) return;
      balloonHeight = Math.round(h);
      if (balloonOpen()) placeBalloon();
    },
    setBalloonIgnore(ignore) {
      if (balloon && !balloon.isDestroyed()) balloon.setIgnoreMouseEvents(!!ignore, { forward: true });
    },
    // O painel fecha sozinho depois de o mouse sair dele (limitado ao tempo configurado).
    balloonHover(inside) {
      if (!balloonOpen()) return;
      clearTimeout(balloonTimer);
      balloonTimer = null;
      if (!inside) startBalloonTimer(Math.min(BALLOON_LEAVE_MS, balloonTimeoutMs()));
    },
    // ---- vindo da(s) janela(s) do(s) mascote(s) ----
    setIgnore(_ignore, _sender) {
      // Gerenciado de forma centralizada por watchCursor() para evitar conflito entre irmãos sobrepostos.
    },
    mouseDown(sender) {
      const a = actorBySender(sender);
      if (!a || !a.win || a.win.isDestroyed()) return;
      a.mouseHeld = true;
      // Para o mascote imediatamente ao clicar nele, evitando que fuja debaixo do cursor antes do drag.
      if (a.mode === 'walk') {
        halt(a);
        pushActor(a);
      }
      a.ignoring = false;
      a.win.moveTop();
      a.win.setIgnoreMouseEvents(false);
    },
    mouseUp(sender) {
      const a = actorBySender(sender);
      if (a) a.mouseHeld = false;
    },
    click(sender) {
      const a = actorBySender(sender);
      if (a) toggleBalloon(a);
    },
    menu(sender) {
      const a = actorBySender(sender);
      if (a && a.win && !a.win.isDestroyed()) opts.onMenu(a.win, a.id);
    },
    dragStart(sender) {
      const a = actorBySender(sender);
      if (!a || !a.win || a.win.isDestroyed()) return;
      a.hops = 0;
      a.hopGround = null;
      if (balloonOwnerId === a.id || actors.length === 1) closeBalloon();
      clearTimeout(a.walkTimer);
      a.walkTimer = null;
      a.mode = 'drag';
      stopTickerIfIdle();
      a.resumeLeft = 0;
      a.dragOrigin = { ...a.pos };
      a.pendingConfuse = false;
      a.shakeDetector.reset();
      a.shakeDetector.record(a.pos.cx, a.pos.foot, Date.now());
      a.ignoring = false;
      a.win.setIgnoreMouseEvents(false);
      pushActor(a);
    },
    dragMove(dx, dy, sender) {
      const a = actorBySender(sender);
      if (!a || a.mode !== 'drag' || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      a.pos = { cx: a.dragOrigin.cx + dx, foot: a.dragOrigin.foot + dy };
      if (a.emotion !== 'morto' && a.shakeDetector.record(a.pos.cx, a.pos.foot, Date.now())) {
        a.pendingConfuse = true;
      }
      placeActor(a);
    },
    dragEnd(sender) {
      const a = actorBySender(sender);
      if (!a || a.mode !== 'drag') return;
      a.mouseHeld = false;
      a.shakeDetector.reset();
      a.mode = 'idle';
      a.cur = logic.displayAt(everyDisplay(), a.pos.cx, a.pos.foot - 1);
      if (walking()) {
        dropToGround(a);
        if (actors.length > 1) startTicker();
        return;
      }
      saveActorPos(a);
      if (actors.length > 1) startTicker();
      if (a.pendingConfuse) {
        a.pendingConfuse = false;
        if (a.emotion !== 'morto') triggerDizzy(a);
        else pushActor(a);
      } else {
        pushActor(a);
      }
    },
    // ---- integração com o Modo Caça ----
    getActorsSnapshot() {
      return actors.map((a) => ({
        id: a.id,
        cx: Math.round(a.pos.cx),
        foot: Math.round(a.pos.foot),
        color: a.color,
        scale: a.scale,
        emotion: a.emotion,
        dir: a.dir,
      }));
    },
    setHuntSuspended(suspended) {
      huntSuspended = !!suspended;
      if (huntSuspended) {
        closeBalloon();
        stopTicker();
        clearInterval(gazeTimer);
        gazeTimer = null;
        for (const a of actors) {
          clearTimeout(a.walkTimer);
          a.walkTimer = null;
          a.hops = 0;
          a.hopGround = null;
          a.resumeLeft = 0;
          a.shakeDetector.reset();
          a.pendingConfuse = false;
          if (a.mode !== 'idle') a.mode = 'idle';
          if (a.win && !a.win.isDestroyed()) a.win.destroy();
          a.win = null;
        }
      } else {
        for (const a of actors) {
          a.shakeDetector.reset();
          a.pendingConfuse = false;
          a.mode = 'idle';
          if (store.get('visible')) spawnActorWindow(a);
        }
        watchCursor();
      }
    },
    restoreFromHunt(snapshots) {
      const list = Array.isArray(snapshots) ? snapshots : [];
      for (const snap of list) {
        if (!snap || !snap.id) continue;
        const a = actorById(snap.id);
        if (!a) continue;
        if (Number.isFinite(snap.cx) && Number.isFinite(snap.foot)) {
          a.pos = { cx: snap.cx, foot: snap.foot };
          a.cur = logic.displayAt(everyDisplay(), a.pos.cx, a.pos.foot - 1);
          const b = a.cur.bounds;
          const hw = logic.HALF_W * a.scale;
          const sh = SPRITE_H * a.scale;
          if (a.pos.cx < b.x + hw || a.pos.cx > b.x + b.width - hw || a.pos.foot < b.y + sh || a.pos.foot > b.y + b.height) {
            a.pos.cx = Math.max(b.x + hw, Math.min(b.x + b.width - hw, a.pos.cx));
            a.pos.foot = logic.groundOf(a.cur);
          }
        }
        if (snap.dir === 1 || snap.dir === -1) a.dir = snap.dir;
        saveActorPos(a);
        placeActor(a);
        pushActor(a);
      }
    },
    destroy() {
      destroyed = true;
      stopTicker();
      clearTimeout(balloonTimer);
      clearInterval(gazeTimer);
      saveAllPositions();
      for (const a of actors) {
        clearTimeout(a.walkTimer);
        clearTimeout(a.speechTimer);
        clearTimeout(a.tempTimer);
        if (a.win && !a.win.isDestroyed()) a.win.destroy();
      }
      actors = [];
      if (balloon && !balloon.isDestroyed()) balloon.destroy();
    },
    // usado nos testes manuais: força um trecho de passeio agora
    debugWalk(d, distance, id = 'main') {
      const a = actorById(id) || mainActor();
      if (!a || a.mode !== 'idle') return;
      a.dir = d;
      a.left = distance;
      a.speed = logic.WALK_SPEED;
      a.stopAtEdge = false;
      a.mode = 'walk';
      pushActor(a);
      startTicker();
    },
    debugState: (id = 'main') => {
      const a = actorById(id) || mainActor();
      if (!a) return null;
      return {
        id: a.id,
        mode: a.mode,
        dir: a.dir,
        pos: a.pos && { ...a.pos },
        cur: a.cur && a.cur.id,
        emotion: a.emotion,
        speech: a.speech,
        speechClickable: a.speechClickable,
        balloon: balloonOpen(),
        balloonOwnerId,
        hops: a.hops,
        bars: barValues,
        count: actors.length,
      };
    },
  };
  return api;
}

module.exports = { createMascot };
