import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const hash = token => createHash("sha256").update(token).digest();
export function createStore(filename = process.env.SQLITE_PATH || "./data/widgets.sqlite") {
  if (filename !== ":memory:") mkdirSync(dirname(resolve(filename)), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS widgets (id TEXT PRIMARY KEY, edit_hash BLOB NOT NULL, settings TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)");
  return {
    create(settings) {
      const id = randomBytes(16).toString("hex");
      const editSecret = randomBytes(32).toString("hex");
      const at = new Date().toISOString();
      db.prepare("INSERT INTO widgets VALUES (?, ?, ?, ?, ?)").run(id, hash(editSecret), JSON.stringify(settings), at, at);
      return { id, editSecret, ...settings };
    },
    get(id) {
      const row = db.prepare("SELECT * FROM widgets WHERE id = ?").get(id);
      return row ? { id: row.id, editHash: row.edit_hash, settings: JSON.parse(row.settings) } : null;
    },
    authorized(widget, secret) {
      if (!/^[a-f0-9]{64}$/.test(secret)) return false;
      return timingSafeEqual(widget.editHash, hash(secret));
    },
    update(id, settings) {
      db.prepare("UPDATE widgets SET settings = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(settings), new Date().toISOString(), id);
    },
    close() { db.close(); },
  };
}
