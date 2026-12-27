const MODE_BOUNDS = {
  chill: { min: 9, max: 13, targetWords: 16 },
  speed: { min: 7, max: 9, targetWords: 10 },
};

const STORAGE_KEY = 'anticrossword_state_v2';
const queryKey = new URLSearchParams(location.search).get('key') || '';

let dictionary = [];
let state = {
  mode: 'chill',
  size: 11,
  seed: 1,
  grid: [],        // { r, c, isBlock, solution, userChar, isBonus, clueNum }
  words: [],       // { id, word, r, c, dir: 'H'|'V', solved }
  elapsedSec: 0,
  recentWords: [],
};

let activeCell = { r: 0, c: 0 };
let activeDir = 'H';
let timerId = null;

const elGrid = document.getElementById('grid');
const elWordList = document.getElementById('wordList');
const elBonusSlots = document.getElementById('bonusSlots');
const elMeta = document.getElementById('metaInfo');
const elProgress = document.getElementById('progressText');
const elStatus = document.getElementById('statusLine');
const elTimer = document.getElementById('timerBox');

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pickSizeForMode(mode, prevSize) {
  const { min, max } = MODE_BOUNDS[mode];
  const candidates = [];
  for (let s = min; s <= max; s++) {
    if (s !== prevSize) candidates.push(s);
  }
  return candidates[randInt(0, candidates.length - 1)] || min;
}

async function loadDictionary() {
  const res = await fetch('./clean-dictionary.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return data
    .map((w) => String(w || '').trim().toUpperCase())
    .filter((w) => /^[А-ЯІЇЄҐ]{3,8}$/u.test(w));
}

function buildBoard(mode, size) {
  const grid = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => ({
      r, c, isBlock: true, solution: '', userChar: '', isBonus: false, clueNum: null,
    }))
  );

  const recentSet = new Set(state.recentWords.slice(-80));
  const pool = dictionary.filter((w) => w.length <= size);
  const shuffled = [...pool].sort((a, b) => {
    const ra = recentSet.has(a) ? 1 : 0;
    const rb = recentSet.has(b) ? 1 : 0;
    return ra - rb || Math.random() - 0.5;
  });

  const placed = [];
  const target = MODE_BOUNDS[mode].targetWords;

  // Первое слово по центру горизонтально
  const first = shuffled.find((w) => w.length <= size - 2) || pool[0];
  if (first) {
    const r = Math.floor(size / 2);
    const c0 = Math.floor((size - first.length) / 2);
    for (let i = 0; i < first.length; i++) {
      grid[r][c0 + i].isBlock = false;
      grid[r][c0 + i].solution = first[i];
    }
    placed.push({ id: 1, word: first, r, c: c0, dir: 'H', solved: false });
  }

  for (const word of shuffled) {
    if (placed.length >= target) break;
    if (placed.some((p) => p.word === word)) continue;

    let didPlace = false;
    for (let attempt = 0; attempt < 180 && !didPlace; attempt++) {
      const dir = Math.random() < 0.5 ? 'H' : 'V';
      const r0 = randInt(0, size - (dir === 'V' ? word.length : 1));
      const c0 = randInt(0, size - (dir === 'H' ? word.length : 1));

      // Проверка границ перед/после слова (разделитель-блок)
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
          // Не даём параллельно прилипнуть к чужим буквам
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
      placed.push({ id: placed.length + 1, word, r: r0, c: c0, dir, solved: false });
      didPlace = true;
    }
  }

  // Выделяем до 5 букв для бонусного слова
  const openCells = grid.flat().filter((cell) => !cell.isBlock);
  const bonusCells = [...openCells].sort(() => Math.random() - 0.5).slice(0, Math.min(5, openCells.length));
  bonusCells.forEach((cell) => { cell.isBonus = true; });

  // Нумерация слов
  placed.forEach((w, idx) => {
    grid[w.r][w.c].clueNum = idx + 1;
  });

  const nextRecent = [...state.recentWords, ...placed.map((p) => p.word)].slice(-120);
  state = {
    mode,
    size,
    seed: Date.now(),
    grid,
    words: placed,
    elapsedSec: 0,
    recentWords: nextRecent,
  };

  const firstOpen = openCells[0] || { r: 0, c: 0 };
  activeCell = { r: firstOpen.r, c: firstOpen.c };
  activeDir = placed[0]?.dir || 'H';
}

function evaluateWords() {
  for (const w of state.words) {
    let ok = true;
    for (let i = 0; i < w.word.length; i++) {
      const r = w.dir === 'V' ? w.r + i : w.r;
      const c = w.dir === 'H' ? w.c + i : w.c;
      if (state.grid[r][c].userChar !== w.word[i]) { ok = false; break; }
    }
    w.solved = ok;
  }
}

function render() {
  evaluateWords();
  const { size, grid, words, mode } = state;

  elMeta.textContent = `Режим: ${mode === 'speed' ? 'На скорость' : 'Чил'} · Сітка ${size}×${size}`;
  elGrid.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
  elGrid.innerHTML = '';

  const activeWord = words.find((w) => {
    for (let i = 0; i < w.word.length; i++) {
      const r = w.dir === 'V' ? w.r + i : w.r;
      const c = w.dir === 'H' ? w.c + i : w.c;
      if (r === activeCell.r && c === activeCell.c && w.dir === activeDir) return true;
    }
    return false;
  });

  const highlightSet = new Set();
  if (activeWord) {
    for (let i = 0; i < activeWord.word.length; i++) {
      const r = activeWord.dir === 'V' ? activeWord.r + i : activeWord.r;
      const c = activeWord.dir === 'H' ? activeWord.c + i : activeWord.c;
      highlightSet.add(`${r}:${c}`);
    }
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const cell = grid[r][c];
      const div = document.createElement('div');
      div.className = 'cell';
      if (cell.isBlock) {
        div.classList.add('is-block');
      } else {
        if (cell.isBonus) div.classList.add('is-bonus');
        if (highlightSet.has(`${r}:${c}`)) div.classList.add('is-word-highlight');
        if (activeCell.r === r && activeCell.c === c) div.classList.add('is-active');
        if (cell.clueNum) {
          const num = document.createElement('span');
          num.className = 'cell-num';
          num.textContent = cell.clueNum;
          div.appendChild(num);
        }
        div.append(cell.userChar || '');
        div.addEventListener('click', () => {
          if (activeCell.r === r && activeCell.c === c) {
            activeDir = activeDir === 'H' ? 'V' : 'H';
          }
          activeCell = { r, c };
          render();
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
    if (activeWord && activeWord.id === w.id) li.classList.add('is-selected');
    li.textContent = `${w.id}. ${w.word} (${w.dir === 'H' ? '→' : '↓'})`;
    li.addEventListener('click', () => {
      activeCell = { r: w.r, c: w.c };
      activeDir = w.dir;
      render();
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
  if (e.key === 'ArrowRight') { activeDir = 'H'; moveCursor(0, 1); render(); return; }
  if (e.key === 'ArrowLeft')  { activeDir = 'H'; moveCursor(0, -1); render(); return; }
  if (e.key === 'ArrowDown')  { activeDir = 'V'; moveCursor(1, 0); render(); return; }
  if (e.key === 'ArrowUp')    { activeDir = 'V'; moveCursor(-1, 0); render(); return; }

  const cell = state.grid[activeCell.r]?.[activeCell.c];
  if (!cell || cell.isBlock) return;

  if (e.key === 'Backspace') {
    cell.userChar = '';
    moveCursor(activeDir === 'V' ? -1 : 0, activeDir === 'H' ? -1 : 0);
    persistState();
    render();
    return;
  }

  const ch = e.key.toUpperCase();
  if (/^[А-ЯІЇЄҐ]$/u.test(ch)) {
    cell.userChar = ch;
    moveCursor(activeDir === 'V' ? 1 : 0, activeDir === 'H' ? 1 : 0);
    persistState();
    render();
  }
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
      if (!cell.isBlock) cell.userChar = '';
    }
  }
  state.elapsedSec = 0;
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
    dictionary = await loadDictionary();
    const restored = await loadSavedState();
    if (!restored) {
      buildBoard('chill', pickSizeForMode('chill', 0));
    }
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
