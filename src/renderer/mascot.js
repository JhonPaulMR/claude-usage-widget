/* global mascot, mascotBridge */
// Janela do mascote. O processo principal decide onde ele está e o que está fazendo (parado,
// andando, no ar, sendo arrastado, falando); aqui só se desenha a pose e se anima o corpo.
const POSES = window.mascot.MASCOT_POSES;
const COLORS = window.mascot.MASCOT_COLORS;
const flip = window.mascot.mirrorFrame;
const closeEyes = window.mascot.blinkFrame;
const lookAt = window.mascot.gazeFrame;
const resolvePose = window.mascot.resolvePoseSprite || ((pose, emo) => {
  if (pose === 'hop') return 'feliz';
  if (pose === 'talk') return 'falando';
  if (pose === 'walk') return emo === 'morto' ? 'morto' : 'andando';
  if (pose === 'drag') return POSES.segurando ? 'segurando' : 'caindo';
  if (pose === 'air') return 'caindo';
  return POSES[emo] ? emo : 'neutro';
});

const actor = document.getElementById('actor');
const squash = document.getElementById('squash');
const bubble = document.getElementById('bubble');
const ctx = document.getElementById('sprite').getContext('2d');

let state = { pose: 'idle', fast: false, dir: 1, emotion: 'feliz', color: null, scale: 1, speech: null, speechClickable: false, summary: '', room: null, theme: 'dark' };
let gaze = { x: 0, y: 0 }; // para onde os olhos apontam (o mouse, quando está perto)
let frameIndex = 0;
let frameTimer = null;
let blinking = false;
let hovering = false;
let hoverTimer = null;

const FRAME_MS = {
  andando: 120,
  andando_neutro: 120,
  andando_feliz: 110,
  andando_cansado: 170,
  andando_preocupado: 95,
  andando_confuso: 135,
  'andando-rapido': 70,
  segurando: 220,
  segurando_neutro: 220,
  segurando_feliz: 190,
  segurando_cansado: 280,
  segurando_preocupado: 160,
  segurando_confuso: 220,
  segurando_morto: 340,
  caindo_feliz: 160,
  caindo_preocupado: 130,
  caindo_confuso: 160,
  falando: 240,
  tonto: 220,
};
const BLINKERS = [
  'neutro', 'preocupado', 'confuso', 'falando',
  'andando', 'andando_neutro', 'andando_preocupado', 'andando_confuso',
  'segurando', 'segurando_neutro', 'segurando_preocupado', 'segurando_confuso',
];
const GAZERS = ['neutro', 'feliz', 'cansado', 'preocupado', 'confuso', 'falando'];
const hp = document.getElementById('hp');
const hpSession = document.getElementById('hpSession');
const hpWeekly = document.getElementById('hpWeekly');

// Qual desenho e qual animação usar agora.
function look() {
  const emo = POSES[state.emotion] ? state.emotion : 'neutro';
  const sprite = resolvePose(state.pose, emo);
  if (state.pose === 'drag') return { sprite, anim: `a-drag a-drag-${emo}` };
  if (emo === 'morto') {
    if (state.pose === 'air') return { sprite, anim: 'a-air a-air-morto' };
    return { sprite, anim: 'a-morto' };
  }
  if (state.pose === 'hop') return { sprite, anim: 'a-hop' }; // comemorando o reset
  if (state.pose === 'air') return { sprite, anim: `a-air a-air-${emo}` };
  if (state.pose === 'walk') {
    return {
      sprite,
      anim: state.fast ? `a-run a-run-${emo}` : `a-walk a-walk-${emo}`,
      pace: state.fast ? 'andando-rapido' : sprite,
    };
  }
  if (state.pose === 'talk') return { sprite, anim: 'a-talk' };
  return { sprite, anim: `a-${emo}` };
}

function draw() {
  const { sprite } = look();
  const frames = POSES[sprite] || POSES.neutro;
  let frame = frames[frameIndex % frames.length];
  if (blinking) frame = closeEyes(frame); // piscar: o olho fecha, sem sumir
  if (state.dir < 0) frame = flip(frame);
  if ((state.pose === 'idle' || state.pose === 'talk') && GAZERS.includes(sprite)) frame = lookAt(frame, gaze.x, gaze.y);
  const bodyColor = state.color || COLORS.o;
  ctx.clearRect(0, 0, 16, 15);
  frame.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      if (ch === 'o') ctx.fillStyle = bodyColor;
      else if (ch === 'w' && state.theme === 'light') ctx.fillStyle = COLORS.k;
      else ctx.fillStyle = COLORS[ch] || bodyColor;
      ctx.fillRect(x, y, 1, 1);
    }
  });
}

function playOnce(cls) {
  squash.classList.remove('fx-land', 'fx-pop');
  void squash.offsetWidth; // reinicia a animação
  squash.classList.add(cls);
}
squash.addEventListener('animationend', () => squash.classList.remove('fx-land', 'fx-pop'));

function apply(next) {
  const prev = state;
  const before = look();
  state = { ...state, ...next };
  const now = look();
  document.body.dataset.theme = state.theme || 'dark';

  const scale = Number.isFinite(state.scale) && state.scale > 0 ? state.scale : 1;
  actor.style.setProperty('--scale', String(scale));
  document.body.style.setProperty('--scale', String(scale));

  const targetClass = `actor ${now.anim}`;
  if (actor.className !== targetClass) actor.className = targetClass;
  const pace = (l) => l.pace || l.sprite;
  if (pace(now) !== pace(before)) {
    if (now.sprite !== before.sprite) frameIndex = 0;
    clearInterval(frameTimer);
    frameTimer = null;
    const ms = FRAME_MS[pace(now)];
    if (ms) frameTimer = setInterval(() => { frameIndex++; draw(); }, ms);
  }
  const inAir = (p) => p === 'air' || p === 'hop';
  if (inAir(prev.pose) && !inAir(state.pose) && state.pose !== 'drag') playOnce('fx-land');
  else if (prev.emotion !== state.emotion && state.pose === 'idle') playOnce('fx-pop');
  if (state.speech && state.speech !== prev.speech && window.soundFx) {
    window.soundFx.playSpeech(state.speechClickable ? 'convo' : 'alert');
  }
  draw();
  showBars();
  showBubble();
}

// Barra de vida: largura = o que resta. A cor da sessão segue as faixas do widget (uso < 60, até 85, acima).
function showBars() {
  const b = state.bars;
  hp.hidden = !b || state.pose === 'drag';
  if (!b) return;
  const left = b.session;
  hpSession.style.width = `${left == null ? 0 : left}%`;
  hpSession.className = left == null ? '' : left > 40 ? 'high' : left >= 15 ? 'mid' : 'low';
  hpWeekly.style.width = `${b.weekly == null ? 0 : b.weekly}%`;
  hp.classList.toggle('empty', left === 0);
}

// Piscar de vez em quando, só nas poses de olho aberto.
(function blinkLoop() {
  setTimeout(() => {
    if (BLINKERS.includes(look().sprite)) {
      blinking = true;
      draw();
      setTimeout(() => { blinking = false; draw(); }, 130);
    }
    blinkLoop();
  }, 2600 + Math.random() * 3200);
})();

// A fala (alerta) tem prioridade; passando o mouse aparece o resumo.
function showBubble() {
  const text = state.speech || (hovering && state.pose !== 'drag' ? state.summary : '');
  const isSpeech = !!state.speech;
  bubble.classList.toggle('speech', isSpeech);
  bubble.classList.toggle('clickable', isSpeech && !!state.speechClickable);
  if (text) bubble.textContent = text; // ao esconder mantém o texto até a transição acabar
  bubble.style.setProperty('--shift', `${bubbleShift()}px`);
  bubble.classList.toggle('show', !!text);
}

// Perto da borda do monitor o balão desliza para o lado para não ser cortado.
function bubbleShift() {
  const room = state.room;
  if (!room) return 0;
  const half = bubble.offsetWidth / 2;
  const margin = 6;
  let shift = 0;
  if (half > room.left - margin) shift = half - (room.left - margin);
  else if (half > room.right - margin) shift = -(half - (room.right - margin));
  const max = Math.max(0, window.innerWidth / 2 - half);
  return Math.round(Math.max(-max, Math.min(max, shift)));
}

// ---------- mouse: o processo principal coordena qual mascote captura cliques (evita conflito entre filhos) ----------
function overSprite(x, y) {
  const scale = Number.isFinite(state.scale) && state.scale > 0 ? state.scale : 1;
  const w = 64 * scale;
  const h = 60 * scale;
  const left = window.innerWidth / 2 - w / 2;
  return x >= left && x <= left + w && y >= window.innerHeight - h;
}

let down = null; // { x, y } em coordenadas de tela
let dragging = false;
window.addEventListener('mousemove', (e) => {
  if (down) {
    if ((e.buttons & 1) === 0) {
      const wasDrag = dragging;
      down = null;
      dragging = false;
      if (mascotBridge.mouseUp) mascotBridge.mouseUp();
      if (wasDrag) mascotBridge.dragEnd();
      return;
    }
    const dx = e.screenX - down.x;
    const dy = e.screenY - down.y;
    if (!dragging && Math.hypot(dx, dy) > 4) {
      dragging = true;
      mascotBridge.dragStart();
    }
    if (dragging) mascotBridge.dragMove(dx, dy);
    return;
  }
  const onSprite = overSprite(e.clientX, e.clientY);
  if (onSprite === hovering) return;
  hovering = onSprite;
  clearTimeout(hoverTimer);
  if (onSprite) hoverTimer = setTimeout(showBubble, 350);
  else showBubble();
});
document.addEventListener('mouseleave', () => {
  if (down) return;
  hovering = false;
  clearTimeout(hoverTimer);
  showBubble();
});
bubble.addEventListener('mousedown', (e) => {
  if (state.speech && state.speechClickable) e.stopPropagation();
});
bubble.addEventListener('click', (e) => {
  if (!state.speech || !state.speechClickable) return;
  e.stopPropagation();
  if (mascotBridge.speechClick) mascotBridge.speechClick();
});
actor.addEventListener('mousedown', (e) => {
  if (e.button === 1) {
    e.preventDefault();
    if (mascotBridge.middleClick) mascotBridge.middleClick();
    return;
  }
  if (e.button !== 0) return;
  down = { x: e.screenX, y: e.screenY };
  dragging = false;
  if (mascotBridge.mouseDown) mascotBridge.mouseDown();
});
window.addEventListener('auxclick', (e) => {
  if (e.button === 1) e.preventDefault();
});
window.addEventListener('mouseup', () => {
  if (!down) return;
  const wasDrag = dragging;
  down = null;
  dragging = false;
  if (mascotBridge.mouseUp) mascotBridge.mouseUp();
  if (wasDrag) mascotBridge.dragEnd();
  else {
    if (window.soundFx) window.soundFx.playBalloonOpen();
    mascotBridge.click();
  }
});
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  mascotBridge.menu();
});

mascotBridge.onState(apply);
mascotBridge.onGaze((g) => { gaze = g; draw(); });
if (mascotBridge.onResetInput) {
  mascotBridge.onResetInput(() => {
    clearTimeout(hoverTimer);
    down = null;
    dragging = false;
    hovering = false;
    showBubble();
  });
}
apply({});
mascotBridge.ready();
