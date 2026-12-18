'use strict';

// ===== Configuração =====
const MODES = {
  solo:     { n: 1, tries: 7,  label: 'Solo' },
  duplo:    { n: 2, tries: 8,  label: 'Duplo' },
  quarteto: { n: 4, tries: 10, label: 'Quarteto' },
};
const SIZES = [6, 7, 8];
const EPOCH = new Date(2026, 11, 17); // dia #1 do modo diário (data local)
const SEED = 20261217;
const STORE_KEY = 'termao-v1';

// ===== Utilidades =====
const $ = (s) => document.querySelector(s);
const norm = (w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(arr, seed) {
  const r = mulberry32(seed), a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function todayIndex() {
  const n = new Date();
  const d = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  return Math.round((d - EPOCH) / 864e5);
}

// ===== Dados =====
let ANSWERS = null;      // {6:[...],7:[...],8:[...]} com acento
const VALID = new Map(); // forma sem acento -> forma com acento
let store = loadStore();

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && typeof s === 'object') return Object.assign({ daily: {}, free: {}, stats: {}, recent: [], ui: {} }, s);
  } catch (e) {}
  return { daily: {}, free: {}, stats: {}, recent: [], ui: {} };
}
function save() {
  try {
    const keep = todayIndex() - 7;
    for (const k of Object.keys(store.daily)) if (+k < keep) delete store.daily[k];
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch (e) {}
}

// ===== Plano diário: sequência sem repetição =====
// Cada lista de tamanho é embaralhada com uma semente fixa e consumida em ordem.
// Uma palavra só volta depois que todas daquele tamanho já saíram.
let planCache = { upTo: -1, days: [], ptr: {}, perm: {}, cycle: {} };
function nextWord(L) {
  const c = planCache;
  if (!c.perm[L] || c.ptr[L] >= c.perm[L].length) {
    c.cycle[L] = (c.cycle[L] ?? -1) + 1;
    c.perm[L] = shuffled(ANSWERS[L], SEED + L * 1000 + c.cycle[L]);
    c.ptr[L] = 0;
  }
  return c.perm[L][c.ptr[L]++];
}
function dailyPlan(day) {
  const c = planCache;
  while (c.upTo < day) {
    const i = ++c.upTo;
    const r = mulberry32(SEED ^ Math.imul(i + 1, 2654435761));
    const entry = {};
    for (const mode of ['solo', 'duplo', 'quarteto']) {
      const L = SIZES[Math.floor(r() * SIZES.length)];
      const words = [];
      while (words.length < MODES[mode].n) {
        const w = nextWord(L);
        if (!words.includes(w)) words.push(w);
      }
      entry[mode] = { size: L, words };
    }
    c.days[i] = entry;
  }
  return c.days[day];
}

// ===== Estado =====
let kind = store.ui.kind || 'diario';
let mode = store.ui.mode || 'solo';
let freeSize = store.ui.freeSize ?? 0;
let day = todayIndex();
let game = null;
let cur = [];
let cursor = 0;
let revealRow = -1;
let busy = false;

function newGame(m, size, answers, dayIdx) {
  return { mode: m, size, answers, guesses: [], solved: answers.map(() => null), over: false, won: false, day: dayIdx ?? null };
}
function loadCurrent() {
  if (kind === 'diario') {
    const plan = dailyPlan(Math.max(day, 0))[mode];
    store.daily[day] = store.daily[day] || {};
    if (!store.daily[day][mode]) store.daily[day][mode] = newGame(mode, plan.size, plan.words, day);
    game = store.daily[day][mode];
  } else {
    if (!store.free[mode]) store.free[mode] = makeFreeGame();
    game = store.free[mode];
  }
  cur = Array(game.size).fill('');
  cursor = 0;
  revealRow = -1;
  save();
}
function makeFreeGame() {
  const L = freeSize || SIZES[Math.floor(Math.random() * SIZES.length)];
  const recent = new Set(store.recent);
  const pool = ANSWERS[L].filter((w) => !recent.has(w));
  const src = pool.length >= 10 ? pool : ANSWERS[L];
  const words = [];
  while (words.length < MODES[mode].n) {
    const w = src[Math.floor(Math.random() * src.length)];
    if (!words.includes(w)) words.push(w);
  }
  store.recent = store.recent.concat(words).slice(-400);
  return newGame(mode, L, words);
}

// ===== Avaliação =====
function evaluate(guess, answer) {
  const g = [...norm(guess)], a = [...norm(answer)];
  const res = Array(g.length).fill('absent');
  const count = {};
  for (let i = 0; i < g.length; i++) {
    if (g[i] === a[i]) res[i] = 'correct';
    else count[a[i]] = (count[a[i]] || 0) + 1;
  }
  for (let i = 0; i < g.length; i++) {
    if (res[i] !== 'correct' && count[g[i]] > 0) { res[i] = 'present'; count[g[i]]--; }
  }
  return res;
}

// ===== Renderização =====
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function layout() {
  const m = MODES[game.mode];
  const main = $('#boards');
  const W = main.clientWidth - 8, H = main.clientHeight - 8;
  const extra = m.n > 1 ? 20 : 0;
  const opts = m.n === 1 ? [[1, 1]] : m.n === 2 ? [[2, 1], [1, 2]] : [[2, 2], [4, 1]];
  let best = 0, bestGap = 5;
  for (const [cols, rows] of opts) {
    for (const g of [5, 4, 3]) {
      const bg = g * 3;
      const tw = ((W - (cols - 1) * bg) / cols - (game.size - 1) * g) / game.size;
      const th = ((H - (rows - 1) * bg) / rows - extra - (m.tries - 1) * g) / m.tries;
      const t = Math.min(tw, th, 58);
      if (t > best + 0.5) { best = t; bestGap = g; main.dataset.cols = cols; }
    }
  }
  const t = Math.max(14, Math.floor(best));
  document.documentElement.style.setProperty('--tile', t + 'px');
  document.documentElement.style.setProperty('--gap', (t < 28 ? 3 : bestGap) + 'px');
  return +main.dataset.cols;
}

function render() {
  const m = MODES[game.mode];
  const main = $('#boards');
  main.innerHTML = '';
  const cols = layout();
  const wrap = el('div', 'boards n' + m.n);
  wrap.style.gridTemplateColumns = `repeat(${cols}, auto)`;
  const tileCols = `repeat(${game.size}, var(--tile))`;

  game.answers.forEach((ans, b) => {
    const board = el('div', 'board' + (game.solved[b] !== null ? ' solved' : ''));
    for (let r = 0; r < m.tries; r++) {
      const row = el('div', 'row');
      row.style.gridTemplateColumns = tileCols;
      const solvedAt = game.solved[b];
      const guess = game.guesses[r];
      const showGuess = guess && (solvedAt === null || r <= solvedAt);
      const isCurrent = !game.over && solvedAt === null && r === game.guesses.length;
      if (showGuess) {
        const ev = evaluate(guess, ans);
        if (r === revealRow) row.classList.add('reveal');
        if (r === revealRow && solvedAt === r) row.classList.add('win');
        [...guess].forEach((ch, i) => {
          const t = el('div', 'tile ' + ev[i], ch);
          if (r === revealRow) t.style.animationDelay = (i * 0.09) + 's';
          row.appendChild(t);
        });
      } else if (isCurrent) {
        row.classList.add('current');
        row.dataset.current = '1';
        for (let i = 0; i < game.size; i++) {
          const t = el('div', 'tile' + (cur[i] ? ' filled' : '') + (i === cursor ? ' cursor' : ''), cur[i]);
          t.addEventListener('click', () => { cursor = i; render(); });
          row.appendChild(t);
        }
      } else {
        if (solvedAt !== null && r > solvedAt) row.classList.add('future');
        for (let i = 0; i < game.size; i++) row.appendChild(el('div', 'tile'));
      }
      board.appendChild(row);
    }
    if (m.n > 1) {
      const s = game.solved[b];
      let txt = '', cls = 'board-result';
      if (s !== null) txt = `${s + 1}/${m.tries}`;
      else if (game.over) { txt = ans; cls += ' lost'; }
      board.appendChild(el('div', cls, txt));
    }
    wrap.appendChild(board);
  });
  main.appendChild(wrap);
  renderKeyboard();
  renderSubtitle();
  $('#btn-giveup').classList.toggle('hidden', game.over);
}

function renderSubtitle() {
  const m = MODES[game.mode];
  const left = kind === 'diario' ? `Diário #${day + 1}` : 'Livre';
  $('#subtitle').textContent = `${left} · ${game.size} letras · ${m.tries} tentativas`;
}

const KB = ['qwertyuiop', 'asdfghjkl⌫', 'zxcvbnm↵'];
function keyStates() {
  const rank = { absent: 1, present: 2, correct: 3 };
  return game.answers.map((ans, b) => {
    const st = {};
    const lim = game.solved[b] === null ? game.guesses.length : game.solved[b] + 1;
    for (let r = 0; r < lim; r++) {
      const g = norm(game.guesses[r]);
      const ev = evaluate(game.guesses[r], ans);
      [...g].forEach((ch, i) => { if (!st[ch] || rank[ev[i]] > rank[st[ch]]) st[ch] = ev[i]; });
    }
    return st;
  });
}
function renderKeyboard() {
  const kb = $('#keyboard');
  kb.innerHTML = '';
  const states = keyStates();
  const n = states.length;
  for (const line of KB) {
    const row = el('div', 'krow');
    for (const ch of line) {
      const k = el('button', 'key');
      if (ch === '⌫') { k.classList.add('wide'); k.innerHTML = '<span class="label">⌫</span>'; k.onclick = () => onKey('Backspace'); }
      else if (ch === '↵') { k.classList.add('wide'); k.innerHTML = '<span class="label">ENTER</span>'; k.onclick = () => onKey('Enter'); }
      else {
        const ss = states.map((s) => s[ch]);
        // bloqueado em todos os quadros ainda abertos -> cinza
        const open = ss.filter((_, b) => game.solved[b] === null);
        if (n === 1) { if (ss[0]) k.classList.add(ss[0]); }
        else if (open.length && open.every((s) => s === 'absent')) k.classList.add('absent');
        else if (ss.some(Boolean)) {
          const q = el('div', 'quad');
          q.style.gridTemplateColumns = n === 2 ? '1fr 1fr' : '1fr 1fr';
          q.style.gridTemplateRows = n === 2 ? '1fr' : '1fr 1fr';
          ss.forEach((s) => {
            const sp = el('span');
            sp.style.background = s === 'correct' ? 'var(--correct)' : s === 'present' ? 'var(--present)' : s === 'absent' ? 'var(--absent)' : 'var(--key)';
            q.appendChild(sp);
          });
          k.appendChild(q);
        }
        k.appendChild(el('span', 'label', ch));
        k.onclick = () => onKey(ch);
      }
      row.appendChild(k);
    }
    kb.appendChild(row);
  }
}

// ===== Entrada =====
function onKey(key) {
  if (!game || game.over || busy) return;
  if (key === 'Enter') return submit();
  if (key === 'Backspace') {
    if (cursor < game.size && cur[cursor]) cur[cursor] = '';
    else if (cursor > 0) { cursor--; cur[cursor] = ''; }
    return render();
  }
  if (key === 'ArrowLeft') { cursor = Math.max(0, cursor - 1); return render(); }
  if (key === 'ArrowRight') { cursor = Math.min(game.size - 1, cursor + 1); return render(); }
  const ch = norm(key);
  if (/^[a-z]$/.test(ch) || key === 'ç' || key === 'Ç') {
    if (cursor >= game.size) return;
    cur[cursor] = ch === 'ç' ? 'c' : ch;
    let next = -1;
    for (let i = cursor + 1; i < game.size; i++) if (!cur[i]) { next = i; break; }
    cursor = next === -1 ? game.size : next;
    render();
  }
}

function shakeRow() {
  document.querySelectorAll('.row[data-current]').forEach((r) => {
    r.classList.remove('shake'); void r.offsetWidth; r.classList.add('shake');
  });
}

function submit() {
  if (cur.some((c) => !c)) { toast(`Só palavras com ${game.size} letras`); return shakeRow(); }
  const typed = cur.join('');
  let word = game.answers.find((a) => norm(a) === typed) || VALID.get(typed);
  if (!word) { toast('Essa palavra não é aceita'); return shakeRow(); }
  if (game.guesses.some((g) => norm(g) === typed)) { toast('Você já tentou essa'); return shakeRow(); }

  game.guesses.push(word);
  const idx = game.guesses.length - 1;
  game.answers.forEach((a, b) => { if (game.solved[b] === null && norm(a) === typed) game.solved[b] = idx; });
  const tries = MODES[game.mode].tries;
  if (game.solved.every((s) => s !== null)) { game.over = true; game.won = true; }
  else if (game.guesses.length >= tries) { game.over = true; game.won = false; }

  cur = Array(game.size).fill('');
  cursor = 0;
  revealRow = idx;
  if (game.over) recordStats();
  save();
  render();
  revealRow = -1;
  busy = true;
  const delay = game.size * 90 + 450;
  setTimeout(() => {
    busy = false;
    if (game.over) {
      if (game.won) toast(['Genial!', 'Mandou bem!', 'Boa!', 'Ufa!'][Math.min(3, Math.floor(idx / 2))]);
      setTimeout(showEnd, game.won ? 900 : 300);
    }
  }, delay);
}

// ===== Desistir =====
function giveUp() {
  if (!game || game.over || busy) return;
  const what = game.answers.length > 1 ? 'as palavras' : 'a palavra';
  if (!window.confirm(`Desistir e ver ${what}? A partida conta como derrota.`)) return;
  game.over = true;
  game.won = false;
  recordStats();
  save();
  render();
  showEnd();
}

// ===== Estatísticas =====
function statKey(k = kind, m = mode) { return `${k}-${m}`; }
function recordStats() {
  const k = statKey();
  const s = store.stats[k] || { played: 0, wins: 0, streak: 0, best: 0, dist: {}, lastWin: null };
  s.played++;
  if (game.won) {
    s.wins++;
    if (kind === 'diario') s.streak = s.lastWin === game.day - 1 ? s.streak + 1 : 1;
    else s.streak++;
    s.lastWin = kind === 'diario' ? game.day : null;
    s.best = Math.max(s.best, s.streak);
    const n = game.guesses.length;
    s.dist[n] = (s.dist[n] || 0) + 1;
  } else {
    s.streak = 0;
  }
  store.stats[k] = s;
}

function statsHTML(k, m, highlight) {
  const s = store.stats[k] || { played: 0, wins: 0, streak: 0, best: 0, dist: {} };
  // sequência diária quebra se pulou um dia
  let streak = s.streak;
  if (k.startsWith('diario') && s.lastWin != null && s.lastWin < day - 1) streak = 0;
  const pct = s.played ? Math.round((100 * s.wins) / s.played) : 0;
  const tries = MODES[m].tries;
  const min = MODES[m].n;
  const max = Math.max(1, ...Object.values(s.dist));
  let dist = '';
  for (let i = min; i <= tries; i++) {
    const v = s.dist[i] || 0;
    dist += `<div class="dist-row"><span class="n">${i}</span><div class="barr${highlight === i ? ' hl' : ''}" style="width:${8 + 82 * (v / max)}%">${v}</div></div>`;
  }
  return `<div class="stats-grid">
    <div><b>${s.played}</b><span>jogos</span></div>
    <div><b>${pct}%</b><span>vitórias</span></div>
    <div><b>${streak}</b><span>sequência</span></div>
    <div><b>${s.best}</b><span>melhor seq.</span></div>
  </div>
  <h3>Tentativas até acertar</h3><div class="dist">${dist}</div>`;
}

// ===== Modais =====
let countdownTimer = null;
function openModal(html) {
  $('#modal-body').innerHTML = html;
  $('#modal').classList.remove('hidden');
}
function closeModal() {
  $('#modal').classList.add('hidden');
  clearInterval(countdownTimer);
}

function showStats() {
  let tab = { k: kind, m: mode };
  const draw = () => {
    const btn = (k, m, label) => `<button data-k="${k}" data-m="${m}" class="${tab.k === k && tab.m === m ? 'on' : ''}">${label}</button>`;
    openModal(`<h2>Estatísticas</h2>
      <div class="tabs-mini">${btn('diario', 'solo', 'Diário Solo')}${btn('diario', 'duplo', 'Diário Duplo')}${btn('diario', 'quarteto', 'Diário Quarteto')}</div>
      <div class="tabs-mini">${btn('livre', 'solo', 'Livre Solo')}${btn('livre', 'duplo', 'Livre Duplo')}${btn('livre', 'quarteto', 'Livre Quarteto')}</div>
      ${statsHTML(statKey(tab.k, tab.m), tab.m)}`);
    document.querySelectorAll('.tabs-mini button').forEach((b) => b.onclick = () => { tab = { k: b.dataset.k, m: b.dataset.m }; draw(); });
  };
  draw();
}

function showEnd() {
  const m = MODES[game.mode];
  const words = game.answers.map((a, b) => `<span class="${game.solved[b] !== null ? 'ok' : ''}">${a}</span>`).join('');
  const title = game.won ? 'Você acertou!' : 'Não foi dessa vez';
  const sub = game.won ? `Em ${game.guesses.length} de ${m.tries} tentativas.` : (game.answers.length > 1 ? 'As palavras eram:' : 'A palavra era:');
  const action = kind === 'diario'
    ? `<div class="countdown">Próximo desafio em<b id="cd">--:--:--</b></div>`
    : `<button class="btn" id="end-new">Nova partida</button>`;
  openModal(`<h2>${title}</h2><p>${sub}</p><div class="end-words">${words}</div>
    <h3>${kind === 'diario' ? 'Diário' : 'Livre'} · ${m.label}</h3>
    ${statsHTML(statKey(), game.mode, game.won ? game.guesses.length : null)}
    <div class="end-actions">${action}<button class="btn alt" id="end-share">Compartilhar</button></div>`);
  $('#end-share').onclick = share;
  if (kind === 'diario') startCountdown();
  else $('#end-new').onclick = () => { closeModal(); startNewFree(); };
}

function startCountdown() {
  const tick = () => {
    const n = new Date();
    const next = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1);
    let s = Math.max(0, Math.floor((next - n) / 1000));
    const h = String(Math.floor(s / 3600)).padStart(2, '0'); s %= 3600;
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    const cd = $('#cd'); if (cd) cd.textContent = `${h}:${mm}:${ss}`;
    if (todayIndex() !== day) { closeModal(); refreshDay(); }
  };
  tick();
  clearInterval(countdownTimer);
  countdownTimer = setInterval(tick, 1000);
}

function shareText() {
  const m = MODES[game.mode];
  const head = `Termão ${kind === 'diario' ? '#' + (day + 1) : 'livre'} · ${m.label} · ${game.size} letras`;
  if (m.n === 1) {
    const sq = { correct: '🟩', present: '🟨', absent: '⬛' };
    const grid = game.guesses.map((g) => evaluate(g, game.answers[0]).map((e) => sq[e]).join('')).join('\n');
    return `${head}\n${game.won ? game.guesses.length : 'X'}/${m.tries}\n\n${grid}`;
  }
  const parts = game.solved.map((s) => (s !== null ? `✅ ${s + 1}/${m.tries}` : `❌ X/${m.tries}`));
  return `${head}\n${parts.join('\n')}`;
}
async function share() {
  const text = shareText();
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ text }); return; }
    await navigator.clipboard.writeText(text);
    toast('Resultado copiado');
  } catch (e) {
    toast('Não consegui copiar');
  }
}

function showHelp() {
  const ex = (word, states) => `<div class="ex">${[...word].map((c, i) => `<div class="tile ${states[i] || ''}" style="${states[i] ? '' : 'border-color:var(--border)'}">${c}</div>`).join('')}</div>`;
  openModal(`<h2>Como jogar</h2>
    <p>Descubra a palavra de <b>6, 7 ou 8 letras</b>. O tamanho muda a cada partida e aparece embaixo do título.</p>
    ${ex('caderno', ['correct'])}
    <p>O <b>C</b> está na palavra e na posição certa.</p>
    ${ex('janelas', ['', '', 'present'])}
    <p>O <b>N</b> está na palavra, mas em outra posição.</p>
    ${ex('tomates', ['', '', '', '', '', 'absent'])}
    <p>O <b>E</b> não está na palavra.</p>
    <h3>Detalhes</h3>
    <ul>
      <li>Acentos e Ç são preenchidos sozinhos: digite <b>ACAO</b> e aparece <b>AÇÃO</b>.</li>
      <li>Toque num quadrado da linha para mudar onde a próxima letra entra. As setas do teclado também funcionam.</li>
      <li><b>Duplo</b> (8 tentativas) e <b>Quarteto</b> (10 tentativas): cada chute vale para todos os quadros ao mesmo tempo. No teclado, cada canto da tecla mostra a cor de um quadro.</li>
      <li><b>Diário</b>: uma partida de cada modo por dia, que vira à meia-noite. Nenhuma palavra se repete até a lista inteira daquele tamanho ter saído.</li>
      <li><b>Livre</b>: partidas ilimitadas, escolhendo o tamanho ou sorteando.</li>
    </ul>`);
}

// ===== Toast =====
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1600);
}

// ===== Navegação =====
function setSeg(id, attr, val) {
  document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle('on', b.dataset[attr] === String(val)));
}
function switchTo() {
  store.ui = { kind, mode, freeSize };
  setSeg('seg-kind', 'kind', kind);
  setSeg('seg-mode', 'mode', mode);
  setSeg('seg-size', 'size', freeSize);
  $('#free-opts').classList.toggle('hidden', kind !== 'livre');
  loadCurrent();
  render();
  if (game.over && kind === 'diario') setTimeout(showEnd, 150);
}
function startNewFree() {
  store.free[mode] = makeFreeGame();
  loadCurrent();
  render();
}
function refreshDay() {
  const d = todayIndex();
  if (d !== day) { day = d; if (kind === 'diario') switchTo(); }
}

document.querySelectorAll('#seg-kind button').forEach((b) => b.onclick = () => { kind = b.dataset.kind; switchTo(); });
document.querySelectorAll('#seg-mode button').forEach((b) => b.onclick = () => { mode = b.dataset.mode; switchTo(); });
document.querySelectorAll('#seg-size button').forEach((b) => b.onclick = () => {
  freeSize = +b.dataset.size; store.ui.freeSize = freeSize; setSeg('seg-size', 'size', freeSize); save();
});
$('#btn-new').onclick = () => {
  if (game && !game.over && game.guesses.length && !confirmSwap()) return;
  startNewFree();
};
function confirmSwap() { return window.confirm('Abandonar a partida atual e começar outra?'); }
$('#btn-help').onclick = showHelp;
$('#btn-stats').onclick = showStats;
$('#btn-giveup').onclick = giveUp;
$('#modal-close').onclick = closeModal;
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

document.addEventListener('click', (e) => { if (e.target.closest('button')) e.target.closest('button').blur(); });
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (!$('#modal').classList.contains('hidden')) { if (e.key === 'Escape') closeModal(); return; }
  if (['Enter', 'Backspace', 'ArrowLeft', 'ArrowRight'].includes(e.key) || e.key.length === 1) {
    e.preventDefault();
    onKey(e.key);
  }
});
window.addEventListener('resize', () => game && render());
document.addEventListener('visibilitychange', () => { if (!document.hidden && game) refreshDay(); });

// ===== Início =====
(async function init() {
  try {
    const [ans, val] = await Promise.all([
      fetch('data/respostas.json').then((r) => r.json()),
      fetch('data/validas.json').then((r) => r.json()),
    ]);
    ANSWERS = ans;
    for (const w of val) { const k = norm(w); if (!VALID.has(k)) VALID.set(k, w); }
    for (const L of SIZES) for (const w of ANSWERS[L]) VALID.set(norm(w), VALID.get(norm(w)) || w);
    switchTo();
    if (!localStorage.getItem(STORE_KEY + '-help')) { localStorage.setItem(STORE_KEY + '-help', '1'); showHelp(); }
  } catch (e) {
    $('#boards').textContent = 'Não consegui carregar as palavras. Recarregue a página.';
  }
})();
