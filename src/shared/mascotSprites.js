// Poses do mascote como matrizes de pixels (16 x 15), desenhadas à mão, sem imagem externa.
// Uso pessoal e interno: o desenho segue o mascote do Claude Code e não é para distribuição.
//
// Cada linha tem 16 caracteres. As 5 primeiras linhas são o espaço acima da cabeça (símbolos);
// as 10 seguintes são o corpo. Legenda:
//   .  transparente        o  corpo (laranja)       g  corpo sem vida (cinza)
//   k  olho (escuro)       w  símbolo (branco)      b  gota de suor (azul)
// O mascote não tem boca, como o original: as emoções saem dos olhos, braços e símbolos.
// Quem anda para a esquerda usa o quadro espelhado na hora de desenhar.

const MASCOT_W = 16;
const MASCOT_H = 15;
const MASCOT_COLORS = { o: '#d97757', g: '#8d8d92', k: '#1f1e1d', w: '#f4f4f2', b: '#60a5fa' };
const MASCOT_PALETTES = [
  '#f43f5e', '#14b8a6', '#8b5cf6', '#f59e0b',
  '#38bdf8', '#ec4899', '#10b981', '#6366f1',
  '#fb7185', '#84cc16', '#06b6d4', '#eab308',
];

const BLANK = '................';
const NO_SYMBOL = [BLANK, BLANK, BLANK, BLANK, BLANK];
const ZZZ_SYMBOL = [
  '...........www..',
  '............w...',
  '...........www..',
  '........ww......',
  BLANK,
];
const QUESTION_SYMBOL = [
  '.......ww.......',
  '.........w......',
  '........w.......',
  BLANK,
  '........w.......',
];

const BODY = '..oooooooooooo..';
const BODY_ARMS = 'oooooooooooooooo';
const EYES = '..ookooooookoo..'; // olhos verticais de 1 px, como no original
const LEGS = '...o.o....o.o...';
const WALK_EYES = '..oookooooooko..'; // olhando para onde anda

const GRAY_BODY = '..gggggggggggg..';
const GRAY_ARMS = 'gggggggggggggggg';

const WALK_LEGS_A = [LEGS, '...o......o.....'];
const WALK_LEGS_B = [LEGS, LEGS];
const WALK_LEGS_C = [LEGS, '.....o......o...'];

const DRAG_LEGS_0 = ['...o.o....o.o...', '..o..o....o..o..'];
const DRAG_LEGS_1 = ['....o.o..o.o....', '....o......o....'];

const AIR_LEGS_0 = ['..o..o....o..o..', '.o...o....o...o.'];
const AIR_LEGS_1 = ['...o.o....o.o...', '..o...o..o...o..'];

const MASCOT_POSES = {
  // Parado, sem emoção: a forma original.
  neutro: [[
    ...NO_SYMBOL,
    BODY,
    BODY,
    EYES,
    EYES,
    BODY_ARMS,
    BODY_ARMS,
    BODY,
    BODY,
    LEGS,
    LEGS,
  ]],

  // Ritmo tranquilo: olhos em arco e braços para cima.
  feliz: [[
    ...NO_SYMBOL,
    BODY,
    BODY,
    'ooookooooookoooo',
    'oookokooookokooo',
    BODY,
    BODY,
    BODY,
    BODY,
    LEGS,
    LEGS,
  ]],

  // Semanal acima de 50%: olhos semicerrados, braços caídos e "z z".
  cansado: [[
    ...ZZZ_SYMBOL,
    BODY,
    BODY,
    BODY,
    '..okkooooookko..',
    BODY,
    BODY_ARMS,
    BODY_ARMS,
    BODY,
    LEGS,
    LEGS,
  ]],

  // A previsão pessimista acaba antes do reset: sobrancelhas erguidas no meio e gota de suor.
  preocupado: [[
    ...NO_SYMBOL,
    '..oookooookooo.b',
    '..okkooooookko.b',
    BODY,
    EYES,
    'ooookooooookoooo',
    BODY_ARMS,
    BODY,
    BODY,
    LEGS,
    LEGS,
  ]],

  // Sem dados: um olho maior que o outro, um braço levantado e "?".
  confuso: [[
    ...QUESTION_SYMBOL,
    BODY,
    BODY,
    'ooookooooookko..',
    'ooookooooookko..',
    '..oooooooooooooo',
    '..oooooooooooooo',
    BODY,
    BODY,
    LEGS,
    LEGS,
  ]],

  // Limite atingido: de pernas para o ar, cinza, olhos em X. Revive no reset.
  morto: [[
    ...NO_SYMBOL,
    '...g.g....g.g...',
    '...g.g....g.g...',
    GRAY_BODY,
    GRAY_BODY,
    GRAY_ARMS,
    'gggkgkggggkgkggg',
    '..ggkggggggkgg..',
    '..gkgkggggkgkg..',
    GRAY_BODY,
    GRAY_BODY,
  ]],

  // Andando para a direita, quatro quadros: passo, apoio, passo com a outra perna, apoio.
  andando: [
    [...NO_SYMBOL, BODY, BODY, WALK_EYES, WALK_EYES, BODY_ARMS, BODY_ARMS, BODY, BODY, ...WALK_LEGS_A],
    [...NO_SYMBOL, BODY, BODY, WALK_EYES, WALK_EYES, BODY_ARMS, BODY_ARMS, BODY, BODY, ...WALK_LEGS_B],
    [...NO_SYMBOL, BODY, BODY, WALK_EYES, WALK_EYES, BODY_ARMS, BODY_ARMS, BODY, BODY, ...WALK_LEGS_C],
    [...NO_SYMBOL, BODY, BODY, WALK_EYES, WALK_EYES, BODY_ARMS, BODY_ARMS, BODY, BODY, ...WALK_LEGS_B],
  ],

  // Segurando pelo cangote: braços erguidos/encolhidos e pernas balançando.
  segurando: [
    [...NO_SYMBOL, '..o.oooooooo.o..', BODY, EYES, EYES, BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_0],
    [...NO_SYMBOL, '..o.oooooooo.o..', BODY, EYES, EYES, BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_1],
  ],

  // Solto no ar: braços para cima, olhos arregalados, pernas abertas.
  caindo: [[
    BLANK,
    BLANK,
    BLANK,
    '....w......w....',
    '....w......w....',
    BODY_ARMS,
    BODY_ARMS,
    '..okkooooookko..',
    '..okkooooookko..',
    BODY,
    BODY,
    BODY,
    BODY,
    ...AIR_LEGS_0,
  ]],

  // Dando um alerta: gesticula com um braço enquanto o balão de fala aparece.
  falando: [
    [...NO_SYMBOL, BODY, BODY, EYES, EYES, BODY_ARMS, BODY_ARMS, BODY, BODY, LEGS, LEGS],
    [...NO_SYMBOL, BODY, BODY, '..ookooooookoooo', '..ookooooookoooo', 'oooooooooooooo..', 'oooooooooooooo..', BODY, BODY, LEGS, LEGS],
  ],
};

// Variantes por emoção: andar, segurar e cair.
MASCOT_POSES.andando_neutro = MASCOT_POSES.andando;
MASCOT_POSES.andando_feliz = [
  [...NO_SYMBOL, BODY, BODY, 'ooookooooookoooo', 'oookokooookokooo', BODY, BODY, BODY, BODY, ...WALK_LEGS_A],
  [...NO_SYMBOL, BODY, BODY, 'ooookooooookoooo', 'oookokooookokooo', BODY, BODY, BODY, BODY, ...WALK_LEGS_B],
  [...NO_SYMBOL, BODY, BODY, 'ooookooooookoooo', 'oookokooookokooo', BODY, BODY, BODY, BODY, ...WALK_LEGS_C],
  [...NO_SYMBOL, BODY, BODY, 'ooookooooookoooo', 'oookokooookokooo', BODY, BODY, BODY, BODY, ...WALK_LEGS_B],
];
MASCOT_POSES.andando_cansado = [
  [...ZZZ_SYMBOL, BODY, BODY, BODY, '..okkooooookko..', BODY, BODY_ARMS, BODY_ARMS, BODY, LEGS, '..o........o....'],
  [...ZZZ_SYMBOL, BODY, BODY, BODY, '..okkooooookko..', BODY, BODY_ARMS, BODY_ARMS, BODY, ...WALK_LEGS_B],
  [...ZZZ_SYMBOL, BODY, BODY, BODY, '..okkooooookko..', BODY, BODY_ARMS, BODY_ARMS, BODY, LEGS, '....o........o..'],
  [...ZZZ_SYMBOL, BODY, BODY, BODY, '..okkooooookko..', BODY, BODY_ARMS, BODY_ARMS, BODY, ...WALK_LEGS_B],
];
MASCOT_POSES.andando_preocupado = [
  [...NO_SYMBOL, '..oookooookooo.b', '..okkooooookko.b', BODY, WALK_EYES, 'ooookooooookoooo', BODY_ARMS, BODY, BODY, '..o.o......o.o..', '..o..........o..'],
  [...NO_SYMBOL, '..oookooookooo.b', '..okkooooookko.b', BODY, WALK_EYES, 'ooookooooookoooo', BODY_ARMS, BODY, BODY, ...WALK_LEGS_B],
  [...NO_SYMBOL, '..oookooookooo.b', '..okkooooookko.b', BODY, WALK_EYES, 'ooookooooookoooo', BODY_ARMS, BODY, BODY, '....o.o..o.o....', '......o....o....'],
  [...NO_SYMBOL, '..oookooookooo.b', '..okkooooookko.b', BODY, WALK_EYES, 'ooookooooookoooo', BODY_ARMS, BODY, BODY, ...WALK_LEGS_B],
];
MASCOT_POSES.andando_confuso = [
  [...QUESTION_SYMBOL, BODY, BODY, 'ooookooooookko..', 'ooookooooookko..', '..oooooooooooooo', '..oooooooooooooo', BODY, BODY, LEGS, '..o.......o.....'],
  [...QUESTION_SYMBOL, BODY, BODY, 'ooookooooookko..', 'ooookooooookko..', '..oooooooooooooo', '..oooooooooooooo', BODY, BODY, ...WALK_LEGS_B],
  [...QUESTION_SYMBOL, BODY, BODY, 'ooookooooookko..', 'ooookooooookko..', '..oooooooooooooo', '..oooooooooooooo', BODY, BODY, LEGS, '.....o.......o..'],
  [...QUESTION_SYMBOL, BODY, BODY, 'ooookooooookko..', 'ooookooooookko..', '..oooooooooooooo', '..oooooooooooooo', BODY, BODY, '....o.o..o.o....', LEGS],
];

MASCOT_POSES.segurando_neutro = MASCOT_POSES.segurando;
MASCOT_POSES.segurando_feliz = [
  [...NO_SYMBOL, '..o.oooooooo.o..', BODY, '..ookooooookoo..', '..okokoookokoo..', BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_0],
  [...NO_SYMBOL, '..o.oooooooo.o..', BODY, '..ookooooookoo..', '..okokoookokoo..', BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_1],
];
MASCOT_POSES.segurando_cansado = [
  [...ZZZ_SYMBOL, '..o.oooooooo.o..', BODY, BODY, '..okkooooookko..', BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_0],
  [...ZZZ_SYMBOL, '..o.oooooooo.o..', BODY, BODY, '..okkooooookko..', BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_1],
];
MASCOT_POSES.segurando_preocupado = [
  [...NO_SYMBOL, '..o.oooooooo.o.b', '..oookooookooo.b', '..okkooooookko..', EYES, EYES, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_0],
  [...NO_SYMBOL, '..o.oooooooo.o.b', '..oookooookooo.b', '..okkooooookko..', EYES, EYES, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_1],
];
MASCOT_POSES.segurando_confuso = [
  [...QUESTION_SYMBOL, '..o.oooooooo.o..', BODY, '..ookooooookko..', '..ookooooookko..', BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_0],
  [...QUESTION_SYMBOL, '..o.oooooooo.o..', BODY, '..ookooooookko..', '..ookooooookko..', BODY, BODY, BODY, '...oooooooooo...', ...DRAG_LEGS_1],
];
MASCOT_POSES.segurando_morto = [
  [...NO_SYMBOL, '..g.gggggggg.g..', GRAY_BODY, '..gkgkggggkgkg..', '..ggkggggggkgg..', '..gkgkggggkgkg..', GRAY_BODY, GRAY_BODY, '...gggggggggg...', '...g.g....g.g...', '...g.g....g.g...'],
  [...NO_SYMBOL, '..g.gggggggg.g..', GRAY_BODY, '..gkgkggggkgkg..', '..ggkggggggkgg..', '..gkgkggggkgkg..', GRAY_BODY, GRAY_BODY, '...gggggggggg...', '...g.g....g.g...', '..g..g....g..g..'],
];

MASCOT_POSES.caindo_neutro = MASCOT_POSES.caindo;
MASCOT_POSES.caindo_feliz = [
  [BLANK, BLANK, BLANK, '....w......w....', '....w......w....', BODY_ARMS, BODY_ARMS, '..ookooooookoo..', '..okokoookokoo..', BODY, BODY, BODY, BODY, ...AIR_LEGS_0],
  [BLANK, BLANK, BLANK, '....w......w....', '....w......w....', BODY_ARMS, BODY_ARMS, '..ookooooookoo..', '..okokoookokoo..', BODY, BODY, BODY, BODY, ...AIR_LEGS_1],
];
MASCOT_POSES.caindo_cansado = [
  [...ZZZ_SYMBOL, BODY_ARMS, BODY_ARMS, BODY, '..okkooooookko..', BODY, BODY, BODY, BODY, ...AIR_LEGS_0],
];
MASCOT_POSES.caindo_preocupado = [
  [BLANK, BLANK, BLANK, '...ww......ww...', '...w........w...', BODY_ARMS, '..oookooookooo.b', '..okkooooookko.b', '..okkooooookko..', BODY, BODY, BODY, BODY, ...AIR_LEGS_0],
  [BLANK, BLANK, BLANK, '...ww......ww...', '...w........w...', BODY_ARMS, '..oookooookooo.b', '..okkooooookko.b', '..okkooooookko..', BODY, BODY, BODY, BODY, ...AIR_LEGS_1],
];
MASCOT_POSES.caindo_confuso = [
  [...QUESTION_SYMBOL, BODY_ARMS, BODY_ARMS, '..ookooooookko..', '..ookooooookko..', BODY, BODY, BODY, BODY, ...AIR_LEGS_0],
  [...QUESTION_SYMBOL, BODY_ARMS, BODY_ARMS, '..ookooooookko..', '..ookooooookko..', BODY, BODY, BODY, BODY, ...AIR_LEGS_1],
];
MASCOT_POSES.caindo_morto = [
  [...NO_SYMBOL, '...g.g....g.g...', GRAY_BODY, GRAY_ARMS, GRAY_BODY, GRAY_BODY, '..gkgkggggkgkg..', '..ggkggggggkgg..', '..gkgkggggkgkg..', GRAY_BODY, '...gggggggggg...'],
];

// Tonto após ser chacoalhado com o mouse: estrelas girando acima da cabeça e olhos zonzeados (2 quadros).
const STARS_0 = [
  '..w..........w..',
  '.www........www.',
  '..w....w.....w..',
  '......www.......',
  '.......w........',
];
const STARS_1 = [
  '.......w........',
  '......www.......',
  '..w....w.....w..',
  '.www........www.',
  '..w..........w..',
];
MASCOT_POSES.tonto = [
  [...STARS_0, BODY, BODY, '..okkooooookoo..', '..ookooooookko..', 'oooooooooooooo..', '..oooooooooooooo', BODY, BODY, LEGS, LEGS],
  [...STARS_1, BODY, BODY, '..ookooooookko..', '..okkooooookoo..', '..oooooooooooooo', 'oooooooooooooo..', BODY, BODY, LEGS, LEGS],
];

function resolvePoseSprite(pose, emotion) {
  const emo = MASCOT_POSES[emotion] ? emotion : 'neutro';
  if (pose === 'hop') return 'feliz';
  if (pose === 'talk') return 'falando';
  if (pose === 'walk') {
    if (emo === 'morto') return 'morto';
    if (emo === 'tonto') return MASCOT_POSES.andando_confuso ? 'andando_confuso' : 'andando';
    return MASCOT_POSES[`andando_${emo}`] ? `andando_${emo}` : 'andando';
  }
  if (pose === 'drag') {
    if (emo === 'tonto') return MASCOT_POSES.segurando_confuso ? 'segurando_confuso' : 'segurando';
    return MASCOT_POSES[`segurando_${emo}`] ? `segurando_${emo}` : 'segurando';
  }
  if (pose === 'air') {
    if (emo === 'tonto') return MASCOT_POSES.caindo_confuso ? 'caindo_confuso' : 'caindo';
    return MASCOT_POSES[`caindo_${emo}`] ? `caindo_${emo}` : 'caindo';
  }
  return emo;
}

// Espelha um quadro na horizontal (andar para a esquerda).
function mirrorFrame(frame) {
  return frame.map((row) => row.split('').reverse().join(''));
}

// Quadro de piscar: cada olho fecha até sobrar só o pixel de baixo. Nunca apaga o olho inteiro
// (apagar tudo fazia o rosto ficar em branco por um instante), e sobrancelhas de 1 px ficam como estão.
function blinkFrame(frame) {
  return frame.map((row, y) => row.split('').map((ch, x) => {
    if (ch !== 'k') return ch;
    const below = frame[y + 1] ? frame[y + 1][x] : '.';
    if (below === 'k') return frame[y - 1] && frame[y - 1][x] !== '.' && frame[y - 1][x] !== 'k' ? frame[y - 1][x] : bodyColorOf(frame);
    return ch;
  }).join(''));
}
function bodyColorOf(frame) {
  return frame.some((row) => row.includes('g')) ? 'g' : 'o';
}

// Olhar para um lado: desloca os olhos (e sobrancelhas) 1 px em gx e/ou gy (-1, 0 ou 1).
// Só desloca se todos os pixels escuros continuarem dentro do corpo; senão tenta um eixo só.
function gazeFrame(frame, gx, gy) {
  if (!gx && !gy) return frame;
  const body = bodyColorOf(frame);
  const cells = [];
  frame.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === 'k') cells.push([x, y]); });
  const fits = (dx, dy) => cells.every(([x, y]) => {
    const target = frame[y + dy] && frame[y + dy][x + dx];
    return target === body || target === 'k';
  });
  let dx = gx, dy = gy;
  if (!fits(dx, dy)) {
    if (fits(dx, 0)) dy = 0;
    else if (fits(0, dy)) dx = 0;
    else return frame;
  }
  const grid = frame.map((row) => row.split(''));
  for (const [x, y] of cells) grid[y][x] = body;
  for (const [x, y] of cells) grid[y + dy][x + dx] = 'k';
  return grid.map((row) => row.join(''));
}

// Scripts clássicos dividem o escopo global: um nome só para o que sai daqui.
const mascotApi = { MASCOT_W, MASCOT_H, MASCOT_COLORS, MASCOT_PALETTES, MASCOT_POSES, mirrorFrame, blinkFrame, gazeFrame, resolvePoseSprite };

if (typeof module !== 'undefined' && module.exports) module.exports = mascotApi;
else window.mascot = mascotApi;
