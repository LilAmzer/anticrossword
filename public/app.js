const WORD_RANGE = { min: 25, max: 35 };

const MODE_BOUNDS = {
  chill: { minSize: 15, maxSize: 17 },
  speed: { minSize: 11, maxSize: 13 },
};

const STORAGE_KEY = 'anticrossword_state_v5';
const THEME_KEY = 'anticrossword_theme_v1';
const queryKey = new URLSearchParams(location.search).get('key') || '';

let dictionary = [];
let state = {
  mode: 'chill',
  size: 15,
  seed: 1,
  grid: [],        // { r, c, isBlock, solution, userChar, isBonus, isSeed }
  words: [],       // { id, word, r, c, dir: 'H'|'V', solved, isSeedWord }
  elapsedSec: 0,
  recentWords: [],
  celebrated: false,
};

let activeCell = { r: 0, c: 0 };
let activeDir = 'H';
let selectedWordId = null;
let timerId = null;
let toastTimer = null;

const elGrid = document.getElementById('grid');
const elWordList = document.getElementById('wordList');
const elBonusSlots = document.getElementById('bonusSlots');
const elMeta = document.getElementById('metaInfo');
const elProgress = document.getElementById('progressText');
const elStatus = document.getElementById('statusLine');
const elTimer = document.getElementById('timerBox');
const elWordInput = document.getElementById('wordInput');
const elThemeBtn = document.getElementById('themeBtn');
const elToast = document.getElementById('celebrationToast');
const elToastSub = document.getElementById('toastSub');

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  elThemeBtn.textContent = next === 'dark' ? 'Світла тема' : 'Темна тема';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', next === 'dark' ? '#141619' : '#f4f1ea');
  try { localStorage.setItem(THEME_KEY, next); } catch {}
}

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickSizeForMode(mode, prevSize) {
  const { minSize, maxSize } = MODE_BOUNDS[mode];
  const candidates = [];
  for (let s = minSize; s <= maxSize; s++) {
    if (s !== prevSize) candidates.push(s);
  }
  return candidates[randInt(0, candidates.length - 1)] || minSize;
}

async function loadDictionary() {
  const res = await fetch('./clean-dictionary.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data
    .map((w) => String(w || '').trim().toUpperCase())
    .filter((w) => /^[А-ЯІЇЄҐ]{3,8}$/u.test(w));
}

function applyStarterWord(grid, placed) {
  if (!placed.length) return;
  const starter = placed[0];
  starter.isSeedWord = true;
  for (let i = 0; i < starter.word.length; i++) {
    const r = starter.dir === 'V' ? starter.r + i : starter.r;
    const c = starter.dir === 'H' ? starter.c + i : starter.c;
    const cell = grid[r][c];
    cell.userChar = starter.word[i];
    cell.isSeed = true;
  }
}

function tryPopulateBoard(mode, size, targetWords) {
  const grid = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => ({
      r, c, isBlock: true, solution: '', userChar: '', isBonus: false, isSeed: false,
    }))
  );

  const recentSet = new Set(state.recentWords.slice(-140));
  const pool = dictionary.filter((w) => w.length <= size);
  const shuffled = [...pool].sort((a, b) => {
    const ra = recentSet.has(a) ? 1 : 0;
    const rb = recentSet.has(b) ? 1 : 0;
    return ra - rb || Math.random() - 0.5;
  });

  const placed = [];
  const first = shuffled.find((w) => w.length <= size - 2) || pool[0];
  if (first) {
    const r = Math.floor(size / 2);
    const c0 = Math.floor((size - first.length) / 2);
    for (let i = 0; i < first.length; i++) {
      grid[r][c0 + i].isBlock = false;
      grid[r][c0 + i].solution = first[i];
    }
    placed.push({ id: 1, word: first, r, c: c0, dir: 'H', solved: false, isSeedWord: false });
  }

  for (const word of shuffled) {
    if (placed.length >= targetWords) break;
    if (placed.some((p) => p.word === word)) continue;

    let didPlace = false;
    for (let attempt = 0; attempt < 260 && !didPlace; attempt++) {
      const dir = Math.random() < 0.5 ? 'H' : 'V';
      const r0 = randInt(0, size - (dir === 'V' ? word.length : 1));
      const c0 = randInt(0, size - (dir === 'H' ? word.length : 1));

      const beforeR = dir === 'V' ? r0 - 1 : r0;
      const beforeC = dir === 'H' ? c0 - 1 : c0;
      const afterR = dir === 'V' ? r0 + word.length : r0;
      const afterC = dir === 'H' ? c0 + word.length : c0;
      if (grid[beforeR]?.[beforeC] && !grid[beforeR][beforeC].isBlock) continue;
      if (grid[afterR]?.[afterC] && !grid[afterR][afterC].isBlock) continue;

      let crosses = 0;
      let conflict = false;
      for (let i = 0; i < word.length; i++) {
        const r = dir === 'V' ? r0 + i : r0;
        const c = dir === 'H' ? c0 + i : c0;
        const cell = grid[r][c];
        if (!cell.isBlock) {
          if (cell.solution !== word[i]) { conflict = true; break; }
          crosses++;
        } else {
          const adj = dir === 'H'
            ? [grid[r - 1]?.[c], grid[r + 1]?.[c]]
            : [grid[r]?.[c - 1], grid[r]?.[c + 1]];
          if (adj.some((x) => x && !x.isBlock)) { conflict = true; break; }
        }
      }
      if (conflict || crosses === 0) continue;

      for (let i = 0; i < word.length; i++) {
        const r = dir === 'V' ? r0 + i : r0;
        const c = dir === 'H' ? c0 + i : c0;
        grid[r][c].isBlock = false;
        grid[r][c].solution = word[i];
      }
      placed.push({ id: placed.length + 1, word, r: r0, c: c0, dir, solved: false, isSeedWord: false });
      didPlace = true;
    }
  }

  return { grid, placed };
}

function buildBoard(mode, size) {
  const targetWords = randInt(WORD_RANGE.min, WORD_RANGE.max);
  let best = { size, grid: [], placed: [] };

  const sizesToTry = [size];
  for (let s = MODE_BOUNDS[mode].minSize; s <= MODE_BOUNDS[mode].maxSize; s++) {
    if (!sizesToTry.includes(s)) sizesToTry.push(s);
  }

  for (const candidateSize of sizesToTry) {
    for (let pass = 0; pass < 4; pass++) {
      const attempt = tryPopulateBoard(mode, candidateSize, targetWords);
      if (attempt.placed.length > best.placed.length) {
        best = { size: candidateSize, ...attempt };
      }
      if (attempt.placed.length >= WORD_RANGE.min) {
        best = { size: candidateSize, ...attempt };
        break;
      }
    }
    if (best.placed.length >= WORD_RANGE.min) break;
  }

  const { grid, placed } = best;
  const finalSize = best.size;

  applyStarterWord(grid, placed);

  const openCells = grid.flat().filter((cell) => !cell.isBlock);
  const bonusCandidates = openCells.filter((cell) => !cell.isSeed);
  const bonusCells = [...bonusCandidates].sort(() => Math.random() - 0.5).slice(0, Math.min(5, bonusCandidates.length));
  bonusCells.forEach((cell) => { cell.isBonus = true; });

  const nextRecent = [...state.recentWords, ...placed.map((p) => p.word)].slice(-180);
  state = {
    mode,
    size: finalSize,
    seed: Date.now(),
    grid,
    words: placed,
    elapsedSec: 0,
    recentWords: nextRecent,
    celebrated: false,
  };

  const nextWord = placed[1] || placed[0];
  activeCell = nextWord ? { r: nextWord.r, c: nextWord.c } : { r: 0, c: 0 };
  activeDir = nextWord?.dir || 'H';
  selectedWordId = nextWord?.id ?? null;
  hideToast();
}

function getRunCells(r0, c0, dir) {
  const { size, grid } = state;
  const startCell = grid[r0]?.[c0];
  if (!startCell || startCell.isBlock) return [];

  let r = r0;
  let c = c0;
  while (grid[r + (dir === 'V' ? -1 : 0)]?.[c + (dir === 'H' ? -1 : 0)] &&
         !grid[r + (dir === 'V' ? -1 : 0)][c + (dir === 'H' ? -1 : 0)].isBlock) {
    r += dir === 'V' ? -1 : 0;
    c += dir === 'H' ? -1 : 0;
  }

  const run = [];
  while (r < size && c < size && grid[r]?.[c] && !grid[r][c].isBlock) {
    run.push(grid[r][c]);
    r += dir === 'V' ? 1 : 0;
    c += dir === 'H' ? 1 : 0;
  }
  return run;
}

function evaluateWords() {
  for (const w of state.words) {
    if (w.isSeedWord) { w.solved = true; continue; }
    let ok = true;
    for (let i = 0; i < w.word.length; i++) {
      const r = w.dir === 'V' ? w.r + i : w.r;
      const c = w.dir === 'H' ? w.c + i : w.c;
      if (state.grid[r][c].userChar !== w.word[i]) { ok = false; break; }
    }
    w.solved = ok;
  }
}

function showToast(text) {
  elToastSub.textContent = text;
  elToast.setAttribute('aria-hidden', 'false');
  elToast.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 4600);
}

function hideToast() {
  elToast.classList.remove('is-visible');
  elToast.setAttribute('aria-hidden', 'true');
}

function placeWordIntoCurrentRun(rawText) {
  const word = String(rawText || '').trim().toUpperCase().replace(/[^А-ЯІЇЄҐ]/gu, '');
  if (!word) return;

  const run = getRunCells(activeCell.r, activeCell.c, activeDir);
  if (!run.length) return;

  if (word.length !== run.length) {
    elStatus.textContent = `Сюди влізе рівно ${run.length} букв (введено ${word.length}).`;
    return;
  }

  for (let i = 0; i < run.length; i++) {
    if (run[i].isSeed && run[i].userChar !== word[i]) {
      elStatus.textContent = `Конфлікт з опорною буквою «${run[i].userChar}».`;
      return;
    }
  }

  for (let i = 0; i < run.length; i++) {
    if (!run[i].isSeed) run[i].userChar = word[i];
  }

  elWordInput.value = '';
  elStatus.textContent = `Вписано: ${word}.`;
  persistState();
  render();
}

function render() {
  evaluateWords();
  const { size, grid, words, mode } = state;

  elMeta.textContent = `Режим: ${mode === 'speed' ? 'На скорость' : 'Чил'} · Сітка ${size}×${size}`;
  elGrid.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
  elGrid.innerHTML = '';

  const run = getRunCells(activeCell.r, activeCell.c, activeDir);
  const highlightSet = new Set(run.map((cell) => `${cell.r}:${cell.c}`));

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const cell = grid[r][c];
      const div = document.createElement('div');
      div.className = 'cell';
      if (cell.isBlock) {
        div.classList.add('is-block');
      } else {
        if (cell.isSeed) div.classList.add('is-seed');
        if (cell.isBonus) div.classList.add('is-bonus');
        if (highlightSet.has(`${r}:${c}`)) div.classList.add('is-word-highlight');
        if (activeCell.r === r && activeCell.c === c) div.classList.add('is-active');
        div.textContent = cell.userChar || '';
        div.addEventListener('click', () => {
          if (activeCell.r === r && activeCell.c === c) {
            activeDir = activeDir === 'H' ? 'V' : 'H';
          }
          activeCell = { r, c };
          render();
          elWordInput.focus();
        });
      }
      elGrid.appendChild(div);
    }
  }

  const solvedCount = words.filter((w) => w.solved).length;
  elProgress.textContent = `${solvedCount} / ${words.length}`;

  elWordList.innerHTML = '';
  for (const w of words) {
    const li = document.createElement('li');
    li.className = 'word-item';
    if (w.solved) li.classList.add('is-solved');
    if (selectedWordId === w.id) li.classList.add('is-selected');
    li.textContent = w.word;
    li.addEventListener('click', () => {
      selectedWordId = w.id;
      elWordInput.value = w.word;
      render();
      elWordInput.focus();
    });
    elWordList.appendChild(li);
  }

  const bonusCells = grid.flat().filter((cell) => cell.isBonus);
  elBonusSlots.innerHTML = '';
  for (const cell of bonusCells) {
    const slot = document.createElement('div');
    slot.className = 'bonus-slot';
    slot.textContent = cell.userChar || '';
    elBonusSlots.appendChild(slot);
  }

  if (words.length > 0 && solvedCount === words.length) {
    elStatus.textContent = `Готово! Сітку закрито за ${formatTime(state.elapsedSec)}.`;
    stopTimer();
    if (!state.celebrated) {
      state.celebrated = true;
      persistState();
      showToast(`Усі ${words.length} слів на місці (${formatTime(state.elapsedSec)})`);
    }
  }
}

function formatTime(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function startTimer() {
  stopTimer();
  elTimer.textContent = formatTime(state.elapsedSec);
  if (state.mode !== 'speed') return;
  timerId = setInterval(() => {
    state.elapsedSec += 1;
    elTimer.textContent = formatTime(state.elapsedSec);
  }, 1000);
}

function stopTimer() {
  if (timerId) clearInterval(timerId);
  timerId = null;
}

function moveCursor(dr, dc) {
  const nr = activeCell.r + dr;
  const nc = activeCell.c + dc;
  if (state.grid[nr]?.[nc] && !state.grid[nr][nc].isBlock) {
    activeCell = { r: nr, c: nc };
  }
}

document.addEventListener('keydown', (e) => {
  if (document.activeElement === elWordInput) {
    if (e.key === 'Enter') {
      e.preventDefault();
      placeWordIntoCurrentRun(elWordInput.value);
    }
    return;
  }

  if (e.key === 'ArrowRight') { activeDir = 'H'; moveCursor(0, 1); render(); return; }
  if (e.key === 'ArrowLeft')  { activeDir = 'H'; moveCursor(0, -1); render(); return; }
  if (e.key === 'ArrowDown')  { activeDir = 'V'; moveCursor(1, 0); render(); return; }
  if (e.key === 'ArrowUp')    { activeDir = 'V'; moveCursor(-1, 0); render(); return; }

  const cell = state.grid[activeCell.r]?.[activeCell.c];
  if (!cell || cell.isBlock) return;

  if (e.key === 'Backspace') {
    if (!cell.isSeed) cell.userChar = '';
    moveCursor(activeDir === 'V' ? -1 : 0, activeDir === 'H' ? -1 : 0);
    persistState();
    render();
    return;
  }

  const ch = e.key.toUpperCase();
  if (/^[А-ЯІЇЄҐ]$/u.test(ch)) {
    if (!cell.isSeed) cell.userChar = ch;
    moveCursor(activeDir === 'V' ? 1 : 0, activeDir === 'H' ? 1 : 0);
    persistState();
    render();
  }
});

document.getElementById('placeBtn').addEventListener('click', () => {
  placeWordIntoCurrentRun(elWordInput.value);
});

document.getElementById('rotateBtn').addEventListener('click', () => {
  activeDir = activeDir === 'H' ? 'V' : 'H';
  render();
  elWordInput.focus();
});

elThemeBtn.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

async function persistState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
  if (!queryKey) return;
  try {
    await fetch(`/api/state?key=${encodeURIComponent(queryKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    });
  } catch {}
}

async function loadSavedState() {
  if (queryKey) {
    try {
      const res = await fetch(`/api/state?key=${encodeURIComponent(queryKey)}`, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json?.state?.grid?.length) { state = json.state; return true; }
      }
    } catch {}
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.grid?.length) { state = parsed; return true; }
    }
  } catch {}
  return false;
}

function syncModeButtons() {
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mode === state.mode);
  });
}

document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.mode;
    const nextSize = pickSizeForMode(nextMode, state.size);
    buildBoard(nextMode, nextSize);
    syncModeButtons();
    startTimer();
    persistState();
    render();
  });
});

document.getElementById('newBoardBtn').addEventListener('click', () => {
  const nextSize = pickSizeForMode(state.mode, state.size);
  buildBoard(state.mode, nextSize);
  startTimer();
  persistState();
  render();
});

document.getElementById('clearBtn').addEventListener('click', () => {
  for (const row of state.grid) {
    for (const cell of row) {
      if (!cell.isBlock && !cell.isSeed) cell.userChar = '';
    }
  }
  state.elapsedSec = 0;
  state.celebrated = false;
  hideToast();
  startTimer();
  persistState();
  render();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    loadSavedState().then((ok) => { if (ok) { syncModeButtons(); render(); } });
  }
});

(async function init() {
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    applyTheme(savedTheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

    dictionary = await loadDictionary();
    const restored = await loadSavedState();
    if (!restored) {
      buildBoard('chill', pickSizeForMode('chill', 0));
    }
    if (!state.grid.flat().some((c) => c.isSeed)) {
      applyStarterWord(state.grid, state.words);
    }
    selectedWordId = state.words[1]?.id ?? state.words[0]?.id ?? null;
    syncModeButtons();
    startTimer();
    render();
    elStatus.textContent = queryKey
      ? 'Синхронізація по ключу активна.'
      : 'Локальний режим (додайте ?key=... в URL для синхронізації).';
  } catch (err) {
    elStatus.textContent = `Помилка завантаження: ${err.message}`;
  }
})();
