const params = new URLSearchParams(location.search);
const playerKey = (params.get("key") || "default").trim();
const storageKey = `anticrossword_state_${playerKey}`;
const recentKey = `anticrossword_recent_${playerKey}`;

const boardEl = document.getElementById("board");
const scoreEl = document.getElementById("score");
const statusEl = document.getElementById("status");
const guessEl = document.getElementById("guess");

let dictionary = [];
let state = { score: 0, words: [], found: [], updatedAt: 0 };

function loadRecent() {
  try {
    return JSON.parse(localStorage.getItem(recentKey) || "[]");
  } catch {
    return [];
  }
}

function saveRecent(list) {
  localStorage.setItem(recentKey, JSON.stringify(list.slice(-120)));
}

function buildBoard(words) {
  const recent = loadRecent();
  const picked = [];
  for (let i = 0; i < 5; i++) {
    const pool = dictionary.filter((w) => w.length >= 4 && w.length <= 8 && !recent.includes(w) && !picked.includes(w));
    const word = (pool[Math.floor(Math.random() * pool.length)] || dictionary[i] || "СЛОВО");
    picked.push(word);
    recent.push(word);
  }
  saveRecent(recent);
  return picked;
}

function render() {
  scoreEl.textContent = `Очки: ${state.score}`;
  boardEl.innerHTML = "";
  for (const word of state.words) {
    const row = document.createElement("div");
    row.className = "row";
    const isFound = state.found.includes(word);
    for (let c = 0; c < 9; c++) {
      const cell = document.createElement("div");
      cell.className = `cell${isFound ? " found" : ""}`;
      cell.textContent = c < word.length ? (isFound ? word[c] : "•") : "";
      row.appendChild(cell);
    }
    boardEl.appendChild(row);
  }
}

async function syncToServer() {
  state.updatedAt = Date.now();
  localStorage.setItem(storageKey, JSON.stringify(state));
  if (!params.get("key")) return;
  await fetch("/api/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: playerKey, state })
  }).catch(() => {});
}

async function pullFromServer() {
  if (!params.get("key")) return;
  try {
    const res = await fetch(`/api/state?key=${encodeURIComponent(playerKey)}`);
    const data = await res.json();
    if (data?.state && (data.state.updatedAt || 0) > (state.updatedAt || 0)) {
      state = data.state;
      localStorage.setItem(storageKey, JSON.stringify(state));
      render();
    }
  } catch {}
}

document.getElementById("submit-word").addEventListener("click", async () => {
  const guess = guessEl.value.trim().toUpperCase();
  guessEl.value = "";
  if (!guess) return;
  if (state.words.includes(guess) && !state.found.includes(guess)) {
    state.found.push(guess);
    state.score += guess.length * 10;
    statusEl.textContent = `Знайдено: ${guess}`;
    render();
    await syncToServer();
  } else {
    statusEl.textContent = "Немає на сітці або вже знайдено";
  }
});

document.getElementById("new-board").addEventListener("click", async () => {
  state.words = buildBoard();
  state.found = [];
  statusEl.textContent = "Нова сітка готова";
  render();
  await syncToServer();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") pullFromServer();
});

async function init() {
  const res = await fetch("./clean-dictionary.json");
  dictionary = (await res.json()).map((w) => String(w).trim().toUpperCase());

  const local = localStorage.getItem(storageKey);
  if (local) state = JSON.parse(local);
  if (!state.words?.length) state.words = buildBoard();

  render();
  await pullFromServer();
}

init();
