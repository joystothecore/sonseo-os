// Run with Node.js supporting node:sqlite. No on-disk database or external services.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { included, excluded, orderKey } from "../apps/worker/src/owner-export.js";

const legacyIncluded = included.filter(t => t !== "now_state" && t !== "now_events");
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const migrations = new URL("../apps/worker/migrations/", import.meta.url);

function resolveTables(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Invalid table set");
  const keys = Object.keys(data);
  if (keys.length === included.length && included.every(t => Array.isArray(data[t]))) return included;
  if (keys.length === legacyIncluded.length && legacyIncluded.every(t => Array.isArray(data[t]))) return legacyIncluded;
  throw Error("Invalid table set");
}

function countsForTables(data, tables) {
  return Object.fromEntries(tables.map(table => [table, data[table].length]));
}

// Columns added after some backups were made. A backup without them restores as empty.
const LATER = { memos: ["title", "board_x", "board_y", "color", "links_json", "deleted_at"] };

function restoreTable(db, table, rows) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  const placeholders = columns.map(() => "?").join(",");
  const insert = db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${placeholders})`);
  const later = LATER[table] ?? [];
  rows = rows.map(row => later.some(key => Object.hasOwn(row, key)) ? row : { ...row, ...Object.fromEntries(later.map(key => [key, null])) });
  for (const row of rows) {
    assert.equal(Object.keys(row).length, columns.length);
    assert.ok(columns.every(key => Object.hasOwn(row, key)));
    insert.run(...columns.map(key => row[key]));
  }
  const actual = db.prepare(`SELECT * FROM ${table} ORDER BY ${orderKey(table)}`).all();
  assert.equal(actual.length, rows.length);
  const expected = new Map(rows.map(row => [row[orderKey(table)], row]));
  for (const row of actual) assert.deepEqual({ ...row }, expected.get(row[orderKey(table)]));
}

export function verifyRestore(raw) {
  const file = JSON.parse(raw);
  // The browser writes compact JSON. Reject duplicate keys and byte-level formatting changes.
  assert.ok(raw === JSON.stringify(file));
  const { envelope_sha256, ...snapshot } = file;
  assert.equal(envelope_sha256, digest(snapshot));
  assert.equal(file.ok, true);
  assert.equal(file.schema_version, "sonseo-os-backup-v2");
  assert.ok(["cloudflare_d1", "in_memory"].includes(file.storage));
  assert.equal(file.checksum_sha256, digest(file.data));
  assert.deepEqual(file.excluded_tables, excluded);
  const tables = resolveTables(file.data);
  assert.deepEqual(file.counts, countsForTables(file.data, tables));

  const db = new DatabaseSync(":memory:");
  try {
    for (const name of readdirSync(migrations).filter(n => n.endsWith(".sql")).sort()) {
      db.exec(readFileSync(new URL(name, migrations), "utf8"));
    }
    db.exec("PRAGMA foreign_keys = ON");
    const owners = new Set();
    for (const table of tables) {
      const rows = file.data[table];
      if (table !== "messages") for (const row of rows) owners.add(row.owner_id);
      restoreTable(db, table, rows);
    }
    assert.ok(owners.size <= 1);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
    db._restoredTables = tables;
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) {
    console.error("백업 파일 경로를 입력해 주세요.");
    process.exit(1);
  }
  let raw;
  try {
    raw = readFileSync(process.argv[2], "utf8");
  } catch (error) {
    console.error(error.code === "ENOENT" ? "백업 파일을 찾을 수 없습니다." : "백업 파일을 읽을 수 없습니다.");
    process.exit(1);
  }
  try {
    const db = verifyRestore(raw);
    try {
      for (const table of db._restoredTables || included) {
        const { n } = db.prepare(`SELECT count(*) AS n FROM ${table}`).get();
        console.log(table, n, "PASS");
      }
    } finally {
      db.close();
    }
  } catch {
    console.error("FAIL");
    process.exitCode = 1;
  }
}
