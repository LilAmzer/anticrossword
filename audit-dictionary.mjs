import fs from "fs";
import path from "path";

const dictPath = path.join(process.cwd(), "public", "clean-dictionary.json");
const raw = JSON.parse(fs.readFileSync(dictPath, "utf8"));

if (!Array.isArray(raw)) {
  console.error("Dictionary must be an array");
  process.exit(1);
}

const seen = new Set();
const bad = [];

for (const item of raw) {
  const word = String(item || "").trim().toUpperCase();
  if (!/^[А-ЩЬЮЯЄІЇҐ]{3,8}$/.test(word)) {
    bad.push({ word, reason: "length_or_chars" });
    continue;
  }
  if (seen.has(word)) {
    bad.push({ word, reason: "duplicate" });
    continue;
  }
  seen.add(word);
}

console.log(JSON.stringify({ total: raw.length, valid: seen.size, issues: bad.length, sampleIssues: bad.slice(0, 10) }, null, 2));
if (bad.length > 0) process.exit(1);
