"use strict";

const { Pool } = require("pg");

let pool = null;
let schemaReady = null;

function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error("Missing DATABASE_URL environment variable.");
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pool.on("error", function (error) {
      console.error("Postgres pool error:", error.message);
    });
  }
  return pool;
}

async function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async function () {
      const p = getPool();
      await p.query(`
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
      await p.query("CREATE INDEX IF NOT EXISTS lookups_looked_up_at_idx ON lookups (looked_up_at DESC);");
      await p.query("CREATE INDEX IF NOT EXISTS lookups_day_month_idx ON lookups (day, month);");
      await p.query(`
        CREATE TABLE IF NOT EXISTS feedback (
          id BIGSERIAL PRIMARY KEY,
          answer TEXT NOT NULL CHECK (answer IN ('like', 'dislike')),
          meter SMALLINT NOT NULL CHECK (meter BETWEEN 0 AND 100),
          reason TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          session_id TEXT
        );
      `);
      await p.query("CREATE INDEX IF NOT EXISTS feedback_created_at_idx ON feedback (created_at DESC);");
      await p.query("CREATE INDEX IF NOT EXISTS feedback_answer_idx ON feedback (answer);");
    })().catch(function (error) {
      schemaReady = null;
      throw error;
    });
  }
  return schemaReady;
}

module.exports = { getPool, ensureSchema };
