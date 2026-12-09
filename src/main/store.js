// Persistência simples em JSON (userData). Nunca guarda token.
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  intervalSec: 60,
  alert80: true,
  alert90: true,
  alertLow: 80, // valor do primeiro limiar (ligado por alert80)
  alertHigh: 90, // valor do segundo limiar (ligado por alert90)
  alertForecast: true, // avisa quando a previsão de acabar for menor que 15 min
  autostart: false,
  autostartInit: false, // true depois de aplicar o padrão da primeira execução instalada
  visible: true,
  theme: 'dark',
  mode: 'classic', // classic (abas na borda) | mascot
  mascotMove: 'walk', // fixed (fica onde for solto) | walk (anda no topo da barra de tarefas)
  mascotFreq: 'normal', // rare | normal | often
  mascotNotify: true, // no modo mascote, o alerta também vira notificação do Windows
  mascotBar: true, // barra de vida em cima do mascote
  mascotEmote: 'auto', // auto (segue o uso) ou uma reação fixada
  mascotCallKey: 'Control+Alt+M', // atalho global: o mascote vai andando até o mouse
  mascotFollowers: ['main'], // quais mascotes vão até o mouse (padrão: só o principal; alternável com clique do scroll)
  mascotPos: null, // { cx, foot }: ponto dos pés na tela
  mascotCount: 0, // quantidade de filhos extras (0 = só o Claude principal)
  mascotChildScale: 100, // tamanho dos filhos em % (50 a 100)
  mascotChildEmotes: {}, // { [childId]: emote } reação fixada individual de cada filho
  mascotBalloonSec: 10, // tempo em segundos para fechar o painel de consumo automaticamente
  mascotHuntKey: 'Control+Alt+H', // atalho global do Modo de Caça
  mascotHuntFiniteHp: false, // false = vida infinita; true = vida definida por mascote
  mascotHuntMaxHp: 100, // vida inicial por mascote no modo com vida definida
  mascotHuntVersus: false, // true = modo Contra-ataque (Claude persegue e ataca o cursor)
  mascotHuntCursorFiniteHp: false, // false = cursor com vida infinita; true = cursor perde vida
  mascotHuntCursorMaxHp: 100, // vida inicial do cursor no modo Contra-ataque
  mascotConvoNotify: false, // falar andamento/término de conversas, tasks e agentes
  mascotConvoTarget: 'code', // 'code' (janela do Claude Code) | 'desktop' (Claude Desktop)
  displays: null, // { [idDoMonitor]: { enabled, top } }; top relativo à área útil do monitor (null = centralizado)
  demo: false,
  chartMode: 'separate', // separate | combined | session | weekly
  chartRange: '5h', // janela visível no modo combinado: 1h | 5h | 24h | 7d
  compactSession: true, // itens visíveis na aba recolhida
  compactWeekly: true,
  compactForecast: false,
  compactReset: false,
  compactChart: false,
  autoRenew: true, // token vencido: pede ao Claude Code para renovar
  autoRenewPaid: true, // permite a requisição mínima (Haiku) se o comando gratuito não renovar
  paidFallback: false, // plano B via /v1/messages quando o formato do endpoint mudar
  last: null, // { data, fetchedAt }
};

function createStore(dir) {
  const file = path.join(dir, 'settings.json');
  let data = { ...DEFAULTS };
  try {
    data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch {
    /* primeira execução ou arquivo corrompido: usa padrões */
  }

  let timer = null;
  function flush() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
    } catch {
      /* disco indisponível: ignora, é só cache */
    }
  }

  return {
    get: (k) => data[k],
    all: () => data,
    set(k, v) {
      data[k] = v;
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    },
    flush,
  };
}

module.exports = { createStore, DEFAULTS };
