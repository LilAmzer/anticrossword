import fs from "fs";
import path from "path";

const dictPath = path.join(process.cwd(), "public", "clean-dictionary.json");
const words = JSON.parse(fs.readFileSync(dictPath, "utf8"))
  .map((w) => String(w).trim().toUpperCase())
  .filter((w) => /^[А-ЩЬЮЯЄІЇҐ]{3,8}$/.test(w));

const size = 9;
const recent = [];
const recentLimit = 120;
let invalidBoards = 0;

function pickWord(len) {
  const pool = words.filter((w) => w.length === len && !recent.includes(w));
  const fallback = words.filter((w) => w.length === len);
  const list = pool.length ? pool : fallback;
  const chosen = list[Math.floor(Math.random() * list.length)];
  recent.push(chosen);
  if (recent.length > recentLimit) recent.shift();
  return chosen;
}

for (let b = 0; b < 100; b++) {
  const grid = Array.from({ length: size }, () => Array(size).fill(""));
  const used = new Set();
  let ok = true;

  for (let r = 0; r < size; r += 2) {
    const len = 4 + (r % 5);
    const w = pickWord(len);
    if (!w || used.has(w)) {
      ok = false;
      break;
    }
    used.add(w);
    for (let c = 0; c < w.length; c++) {
      if (grid[r][c] && grid[r][c] !== w[c]) ok = false;
      grid[r][c] = w[c];
    }
  }
  if (!ok) invalidBoards++;
}

console.log(JSON.stringify({ boardsTested: 100, invalidBoards, dictionaryCount: words.length }));
if (invalidBoards > 0) process.exit(1);
