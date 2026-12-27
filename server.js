import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT || 3000;
const connectionString = process.env.DATABASE_URL;

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

let pool = null;
if (connectionString) {
  pool = new pg.Pool({
    connectionString,
    ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
  });
}

async function ensureTable() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS player_states (
      player_key TEXT PRIMARY KEY,
      state_json JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

app.get("/api/health", async (_req, res) => {
  try {
    if (pool) {
      await pool.query("SELECT 1");
    }
    res.json({ ok: true, db: Boolean(pool) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get("/api/state", async (req, res) => {
  const key = String(req.query.key || "").trim();
  if (!key) return res.status(400).json({ error: "Missing key" });
  if (!pool) return res.status(503).json({ error: "DATABASE_URL is not configured" });

  try {
    const { rows } = await pool.query(
      "SELECT state_json, updated_at FROM player_states WHERE player_key = $1",
      [key]
    );
    if (!rows.length) return res.json({ state: null });
    res.json({ state: rows[0].state_json, updatedAt: rows[0].updated_at });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/state", async (req, res) => {
  const key = String(req.body?.key || "").trim();
  const state = req.body?.state;
  if (!key || !state || typeof state !== "object") {
    return res.status(400).json({ error: "Invalid payload" });
  }
  if (!pool) return res.status(503).json({ error: "DATABASE_URL is not configured" });

  try {
    const { rows } = await pool.query(
      `
      INSERT INTO player_states (player_key, state_json, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (player_key)
      DO UPDATE SET state_json = EXCLUDED.state_json, updated_at = NOW()
      RETURNING updated_at
      `,
      [key, JSON.stringify(state)]
    );
    res.json({ ok: true, updatedAt: rows[0].updated_at });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

ensureTable()
  .then(() => {
    app.listen(port, () => {
      console.log(`Server listening on http://localhost:${port}`);
    });
  })
  .catch((err) => {
    console.error("Failed to initialize database:", err);
    process.exit(1);
  });
