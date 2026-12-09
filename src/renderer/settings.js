/* global settings */
// Cada controle com data-key grava a preferência assim que muda; não existe botão de salvar.
const controls = [...document.querySelectorAll('[data-key]')];
let state = null;

function readValue(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.type === 'number') return Number(el.value);
  return el.value;
}

function writeValue(el, value) {
  if (el.type === 'checkbox') el.checked = !!value;
  else if (document.activeElement !== el) el.value = String(value); // não atropela quem está digitando
}

// data-enabled-when="chave" ou "chave=valor": o controle só fica ativo se a outra preferência permitir.
function enabledByRule(el, prefs) {
  const rule = el.dataset.enabledWhen;
  if (!rule) return true;
  const [key, want] = rule.split('=');
  return want === undefined ? !!prefs[key] : String(prefs[key]) === want;
}

function apply(next) {
  if (!next) return;
  state = next;
  document.body.dataset.theme = state.prefs.theme || 'dark';

  const displays = document.getElementById('displays');
  const lastOn = state.displays.filter((d) => d.enabled).length === 1;
  displays.replaceChildren(...state.displays.map((d) => {
    const label = document.createElement('label');
    label.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = d.enabled;
    box.disabled = d.enabled && lastOn; // o widget precisa de pelo menos um monitor
    box.addEventListener('change', () => settings.display(d.id, box.checked));
    const text = document.createElement('span');
    text.textContent = d.label;
    label.append(box, text);
    return label;
  }));

  for (const el of controls) {
    writeValue(el, state.prefs[el.dataset.key]);
    el.disabled = !enabledByRule(el, state.prefs);
  }
  document.getElementById('demo').disabled = state.forcedDemo;
  document.getElementById('autostart').disabled = !state.packaged;
  document.getElementById('autostartHint').hidden = state.packaged;
  document.getElementById('renewal').textContent = state.renewal;
  document.getElementById('diagnosis').textContent = state.diagnosis || '';
  document.getElementById('callKeyHint').textContent = state.callKeyFailed
    ? 'Outro programa já usa esse atalho. Escolha outro.'
    : 'Ele vai andando até onde o mouse aponta (só no modo passeio).';
  const huntHint = document.getElementById('huntKeyHint');
  if (huntHint) {
    huntHint.textContent = state.huntKeyFailed
      ? 'Outro programa já usa esse atalho. Escolha outro.'
      : 'Ativa/desativa a caçada em tela cheia (Esc também encerra).';
  }
  const huntBtn = document.getElementById('huntBtn');
  if (huntBtn) {
    huntBtn.disabled = state.prefs.mode !== 'mascot';
    huntBtn.textContent = state.huntActive ? 'Parar caçada' : 'Iniciar caçada';
  }
  const countEl = document.getElementById('mascotCount');
  const countHint = document.getElementById('mascotCountHint');
  if (countEl && Number.isFinite(state.safeMaxChildren)) {
    countEl.max = String(state.safeMaxChildren);
    if (countHint) {
      countHint.textContent = `Mascotes extras com cores aleatórias (0 = só o principal · limite seguro deste PC: ${state.safeMaxChildren}).`;
    }
  }
  const hooksBtn = document.getElementById('hooksBtn');
  const hooksHint = document.getElementById('hooksHint');
  if (hooksBtn) {
    hooksBtn.textContent = state.hooksInstalled ? 'Remover hooks' : 'Instalar hooks';
  }
  if (hooksHint) {
    hooksHint.textContent = state.hooksInstalled
      ? 'Hooks ativos no ~/.claude/settings.json (Stop, SubagentStop, Notification).'
      : 'Opcional: entrega avisos instantâneos de Stop, SubagentStop e Notification.';
  }
  document.getElementById('about').textContent = `Versão ${state.version} · ${state.shortcut} mostra ou oculta o widget`;
}

for (const el of controls) {
  el.addEventListener('change', () => {
    if (el.type === 'number' && !el.checkValidity()) {
      el.value = String(state.prefs[el.dataset.key]); // fora de 1 a 99: volta ao valor gravado
      return;
    }
    settings.set(el.dataset.key, readValue(el));
  });
}
for (const btn of document.querySelectorAll('[data-action]')) {
  btn.addEventListener('click', () => settings.action(btn.dataset.action));
}

settings.onState(apply);
settings.get().then(apply);
