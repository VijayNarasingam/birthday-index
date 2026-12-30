"use strict";

const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.error("Missing DATABASE_URL. Copy .env.example to .env and set it.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on("error", function (error) {
  console.error("Postgres pool error:", error.message);
});

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS lookups (
      id BIGSERIAL PRIMARY KEY,
      day SMALLINT NOT NULL CHECK (day BETWEEN 1 AND 31),
      month SMALLINT NOT NULL CHECK (month BETWEEN 1 AND 12),
      found BOOLEAN NOT NULL,
      looked_up_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      source TEXT NOT NULL DEFAULT 'web',
      session_id TEXT
    );
  `);
  await pool.query(
    "CREATE INDEX IF NOT EXISTS lookups_looked_up_at_idx ON lookups (looked_up_at DESC);"
  );
  await pool.query(
    "CREATE INDEX IF NOT EXISTS lookups_day_month_idx ON lookups (day, month);"
  );
}

module.exports = { pool, ensureSchema };
