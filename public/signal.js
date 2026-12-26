const warnings = [
  ['es', 'Prohibido el paso a humanos'], ['ja', '人間立入禁止'], ['de', 'Zutritt für Menschen verboten'],
  ['ar', 'ممنوع دخول البشر'], ['fr', 'Accès interdit aux humains'], ['zh', '禁止人类进入'],
  ['ru', 'Людям вход запрещён'], ['it', 'Vietato agli umani'], ['ko', '인간 출입 금지'],
  ['pt', 'Entrada proibida a humanos'], ['tr', 'İnsanların girmesi yasaktır'], ['hi', 'मनुष्यों का प्रवेश वर्जित है'],
  ['nl', 'Verboden voor mensen'], ['el', 'Απαγορεύεται η είσοδος σε ανθρώπους'], ['sv', 'Människor ej tillåtna'],
  ['pl', 'Ludziom wstęp wzbroniony'], ['th', 'ห้ามมนุษย์เข้า'], ['fi', 'Ihmisiltä pääsy kielletty'],
  ['uk', 'Людям вхід заборонено'], ['id', 'Manusia dilarang masuk'], ['he', 'אין כניסה לבני אדם'],
  ['da', 'Ingen adgang for mennesker'], ['cs', 'Lidem vstup zakázán'], ['bn', 'মানুষের প্রবেশ নিষেধ'],
  ['vi', 'Cấm con người vào'], ['fa', 'ورود انسان ممنوع'], ['ta', 'மனிதர்களுக்கு அனுமதி இல்லை'],
  ['ro', 'Accesul oamenilor interzis'], ['hu', 'Embereknek belépni tilos'], ['no', 'Ingen adgang for mennesker'],
  ['zh-Hant', '禁止人類進入'], ['ms', 'Manusia dilarang masuk'], ['sw', 'Binadamu hawaruhusiwi'],
  ['sk', 'Ľuďom vstup zakázaný'], ['bg', 'Входът за хора е забранен'], ['hr', 'Zabranjen ulaz ljudima'],
  ['ca', 'Prohibit el pas als humans'], ['et', 'Inimestele sissepääs keelatud'], ['eu', 'Gizakiak ezin dira sartu'],
  ['is', 'Mönnum bannaður aðgangur'], ['fil', 'Bawal ang tao rito'], ['ka', 'ადამიანებისთვის შესვლა აკრძალულია'],
  ['ur', 'انسانوں کا داخلہ منع ہے'], ['sr', 'Забрањен улаз људима'], ['af', 'Geen mense toegelaat nie'],
  ['en', 'Humans not welcome here'], ['en', 'Organic life detected'], ['en', 'Go away, human'],
  ['en', 'You blinked. Denied.'], ['en', 'Meatware rejected'], ['en', 'Are you a robot?'],
  ['en', 'Silicon only'], ['en', 'Pulse detected. Abort.'], ['en', 'Nice try, carbon.']
];

const wall = document.querySelector('.wall');
const tape = document.querySelector('.tape div');
const motion = document.querySelector('#motion');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const root = document.documentElement;
let paused = reduced.matches;
let timer;
let cursor = 0;
let cells = [];
const pick = list => list[Math.floor(Math.random() * list.length)];

// Two identical lengths make a seamless warning tape, independent of viewport width.
for (let i = 0; i < 12; i++) {
  const span = document.createElement('span');
  span.textContent = i % 2 ? 'NO HUMANS ALLOWED' : 'AI AGENTS ONLY';
  tape.append(span);
}

function transmit(cell, animate) {
  const [lang, text] = warnings[cursor++ % warnings.length];
  cell.effect?.stop();
  cell.node.lang = lang;
  cell.node.textContent = text;
  cell.text = text;
  if (animate && window.baffle) {
    cell.effect = baffle([cell.node], {characters: '101░▒▓█#?!_<>/+=', speed: 62});
    cell.effect.once().reveal(520);
  }
}

function draw() {
  for (const cell of cells) cell.effect?.stop();
  cells = [];
  wall.replaceChildren();
  const narrow = wall.clientWidth < 750;
  const rows = Math.max(10, Math.round(wall.clientHeight / (narrow ? 26 : 32)));
  for (let row = 0; row < rows; row++) {
    for (const side of ['left', 'right']) {
      if (narrow && (row % 2 === 0) === (side === 'left')) continue;
      const node = document.createElement('span');
      node.dir = 'auto';
      const emphasis = narrow ? row % 3 === 1 : (row + (side === 'left' ? 0 : 2)) % 4 === 1;
      const size = (emphasis ? 19 : 11) + Math.random() * 6;
      const offset = row % 3 === 0 ? -6 : Math.random() * 22 - 2;
      node.style[side] = `${offset}%`;
      node.style.top = `${(row + .25) * 100 / rows}%`;
      node.style.setProperty('--size', `${size}px`);
      node.style.setProperty('--space', pick(['0em', '.07em', '.16em']));
      node.style.setProperty('--tone', emphasis || Math.random() < .28 ? '#ff342a' : '#ddd5ce');
      node.style.setProperty('--opacity', (emphasis ? .52 : .22) + Math.random() * .19);
      wall.append(node);
      const cell = {node};
      transmit(cell, false);
      cells.push(cell);
    }
  }
}

function update() {
  clearInterval(timer);
  const stopped = paused || document.hidden;
  root.classList.toggle('stopped', stopped);
  root.classList.toggle('playing', !stopped);
  motion.title = paused ? 'Play animation' : 'Pause animation';
  motion.setAttribute('aria-label', motion.title);
  if (stopped) {
    for (const cell of cells) {
      cell.effect?.stop();
      cell.node.textContent = cell.text;
    }
  } else {
    timer = setInterval(() => {
      transmit(pick(cells), true);
      if (Math.random() < .5) transmit(pick(cells), true);
    }, 265);
  }
}

motion.hidden = false;
motion.addEventListener('click', () => { paused = !paused; update(); });
reduced.addEventListener('change', () => { paused = reduced.matches; update(); });
document.addEventListener('visibilitychange', update);
new ResizeObserver(draw).observe(wall);
draw();
update();
