// Sqiril's local database: one SQLite file (sqiril.db) in the app's data folder.
// Everything Sqiril itself stores lives here. Website cookies and site data stay in Electron's own profile.
import { app } from './app-shim.js';
import fs from 'node:fs';
import { lockFile } from './private-file.js';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let db = null;

export const dbPath = () => {
  const dir = app.getPath('userData'), p = path.join(dir, 'sqiril.db'), old = path.join(dir, 'navi.db');
  if (!fs.existsSync(p) && fs.existsSync(old)) for (const x of ['', '-wal', '-shm']) { try { fs.renameSync(old + x, p + x); } catch { /* nothing to move */ } } // the database from before the rename
  return p;
};

// Add new migrations to the END of this list; `PRAGMA user_version` records how many have run.
const MIGRATIONS = [
  `CREATE TABLE settings (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL            -- JSON-encoded
   ) STRICT;`,
  `CREATE TABLE chats (
     id       TEXT PRIMARY KEY,
     title    TEXT NOT NULL,
     updated  INTEGER NOT NULL,
     messages TEXT NOT NULL         -- JSON array of {kind, text}
   ) STRICT;`,
  // Knowledge base: notes the user or Sqiril saved, and saved web pages. Searched with FTS5 (keyword + stemming).
  `CREATE TABLE knowledge (
     id      INTEGER PRIMARY KEY,
     kind    TEXT NOT NULL,         -- 'note' | 'page'
     title   TEXT NOT NULL,
     url     TEXT NOT NULL DEFAULT '',
     content TEXT NOT NULL,
     created INTEGER NOT NULL
   ) STRICT;
   CREATE VIRTUAL TABLE knowledge_fts USING fts5(title, content, content='knowledge', content_rowid='id', tokenize='porter unicode61');
   CREATE TRIGGER knowledge_ai AFTER INSERT ON knowledge BEGIN
     INSERT INTO knowledge_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
   END;
   CREATE TRIGGER knowledge_ad AFTER DELETE ON knowledge BEGIN
     INSERT INTO knowledge_fts(knowledge_fts, rowid, title, content) VALUES ('delete', old.id, old.title, old.content);
   END;`,
  // Knowledge v2: a summary + keywords column (written by Sqiril, searched too) and site notes ('skill' rows, url = hostname).
  `ALTER TABLE knowledge ADD COLUMN summary TEXT NOT NULL DEFAULT '';
   DROP TRIGGER knowledge_ai; DROP TRIGGER knowledge_ad; DROP TABLE knowledge_fts;
   CREATE VIRTUAL TABLE knowledge_fts USING fts5(title, content, summary, content='knowledge', content_rowid='id', tokenize='porter unicode61');
   CREATE TRIGGER knowledge_ai AFTER INSERT ON knowledge BEGIN
     INSERT INTO knowledge_fts(rowid, title, content, summary) VALUES (new.id, new.title, new.content, new.summary);
   END;
   CREATE TRIGGER knowledge_ad AFTER DELETE ON knowledge BEGIN
     INSERT INTO knowledge_fts(knowledge_fts, rowid, title, content, summary) VALUES ('delete', old.id, old.title, old.content, old.summary);
   END;
   CREATE TRIGGER knowledge_au AFTER UPDATE ON knowledge BEGIN
     INSERT INTO knowledge_fts(knowledge_fts, rowid, title, content, summary) VALUES ('delete', old.id, old.title, old.content, old.summary);
     INSERT INTO knowledge_fts(rowid, title, content, summary) VALUES (new.id, new.title, new.content, new.summary);
   END;
   INSERT INTO knowledge_fts(knowledge_fts) VALUES ('rebuild');`,
  // Sites you visit, for the new-tab dashboard (one row per site).
  `CREATE TABLE sites (host TEXT PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', visits INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL);`,
  `CREATE TABLE usage (day TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, priced INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, provider, model));`,
  `ALTER TABLE sites ADD COLUMN icon TEXT NOT NULL DEFAULT ''; ALTER TABLE sites ADD COLUMN icon_at INTEGER NOT NULL DEFAULT 0;`,
  // Browsing history, and downloads.
  `CREATE TABLE history (id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
   CREATE INDEX history_at ON history(at);
   CREATE TABLE downloads (id INTEGER PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'progress');`,
  // Bookmarks, per-site permission choices, and the tabs open at last exit.
  `CREATE TABLE bookmarks (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
   CREATE TABLE permissions (origin TEXT NOT NULL, perm TEXT NOT NULL, allow INTEGER NOT NULL, PRIMARY KEY(origin, perm));
   CREATE TABLE session_tabs (pos INTEGER PRIMARY KEY, url TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0);`,
  // Pinned tabs come back pinned.
  `ALTER TABLE session_tabs ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;`,
  // Saved logins (the password is encrypted with the OS keyring) and sites you said "never" to.
  `CREATE TABLE passwords (id INTEGER PRIMARY KEY, origin TEXT NOT NULL, username TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE(origin, username));
   CREATE TABLE password_never (origin TEXT PRIMARY KEY);`,
  // Zoom level remembered per site.
  `CREATE TABLE site_zoom (host TEXT PRIMARY KEY, level REAL NOT NULL);`,
  // Bookmark folders (a bookmark is in at most one; '' = none).
  `ALTER TABLE bookmarks ADD COLUMN folder TEXT NOT NULL DEFAULT '';`,
  // Tab groups (a colour) come back after a restart.
  `ALTER TABLE session_tabs ADD COLUMN grp TEXT NOT NULL DEFAULT '';`,
  // Unpacked extensions to load at startup.
  `CREATE TABLE extensions (path TEXT PRIMARY KEY);`,
  // Extensions whose toolbar button is hidden (the default is to show it).
  `CREATE TABLE ext_hidden (id TEXT PRIMARY KEY);`,
  // Site packs: folders that taught Sqiril Copilot about one site. No longer used: moved once into <userData>/site-packs (site-packs.js migrate()).
  `CREATE TABLE site_packs (path TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, dev INTEGER NOT NULL DEFAULT 0);`,
  // Brain v3: every memory carries where it came from, how sure we are, when it was last used, whether it expires, and what replaced it.
  // 'fact' rows get an attr (what the fact is about, e.g. home_city) so a newer value replaces the old one; 'episode' rows are short summaries of finished tasks.
  `ALTER TABLE knowledge ADD COLUMN attr TEXT NOT NULL DEFAULT '';
   ALTER TABLE knowledge ADD COLUMN source TEXT NOT NULL DEFAULT 'user';
   ALTER TABLE knowledge ADD COLUMN confidence REAL NOT NULL DEFAULT 0.8;
   ALTER TABLE knowledge ADD COLUMN updated INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE knowledge ADD COLUMN last_used INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE knowledge ADD COLUMN use_count INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE knowledge ADD COLUMN expires INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE knowledge ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE knowledge ADD COLUMN superseded_by INTEGER NOT NULL DEFAULT 0;
   UPDATE knowledge SET updated = created;
   UPDATE knowledge SET source = 'page' WHERE kind = 'page';
   UPDATE knowledge SET source = 'task' WHERE kind IN ('skill', 'doc', 'data');
   CREATE INDEX knowledge_kind ON knowledge(kind, superseded_by);
   CREATE INDEX knowledge_attr ON knowledge(attr) WHERE attr <> '';`,
  // Memory graph (memory.js): entities, relations between them, keywords that point to them, and which archive items mention them.
  // Facts about the user move over as relations of entity #1, "You".
  `CREATE TABLE entities (id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'thing', name_key TEXT NOT NULL UNIQUE, aliases TEXT NOT NULL DEFAULT '',
     created INTEGER NOT NULL, updated INTEGER NOT NULL, use_count INTEGER NOT NULL DEFAULT 0, last_used INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE relations (id INTEGER PRIMARY KEY, subj INTEGER NOT NULL, pred TEXT NOT NULL, obj INTEGER NOT NULL DEFAULT 0, value TEXT NOT NULL DEFAULT '', text TEXT NOT NULL,
     source TEXT NOT NULL DEFAULT 'user', confidence REAL NOT NULL DEFAULT 0.85, pinned INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL DEFAULT 0,
     superseded_by INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, use_count INTEGER NOT NULL DEFAULT 0, last_used INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX relations_subj ON relations(subj, superseded_by);
   CREATE INDEX relations_obj ON relations(obj) WHERE obj <> 0;
   CREATE TABLE keywords (word TEXT NOT NULL, eid INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'ai', PRIMARY KEY(word, eid));
   CREATE INDEX keywords_eid ON keywords(eid);
   CREATE TABLE mentions (kid INTEGER NOT NULL, eid INTEGER NOT NULL, PRIMARY KEY(kid, eid));
   CREATE INDEX mentions_eid ON mentions(eid);
   INSERT INTO entities(id, name, type, name_key, created, updated) VALUES(1, 'You', 'person', 'you', CAST(strftime('%s','now') AS INTEGER) * 1000, CAST(strftime('%s','now') AS INTEGER) * 1000);
   INSERT INTO relations(subj, pred, value, text, source, confidence, pinned, expires, created, updated, use_count, last_used)
     SELECT 1, CASE WHEN attr <> '' THEN attr ELSE 'note' END, substr(content, 1, 200), substr(content, 1, 240), source, confidence, pinned, expires, created, max(updated, created), use_count, last_used
       FROM knowledge WHERE kind IN ('fact', 'note') AND superseded_by = 0;
   DELETE FROM knowledge WHERE kind IN ('fact', 'note');`,
  // What you typed into the address bar and entered (a site or a search), for Chrome-style inline autocomplete.
  `CREATE TABLE typed (text TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'url', n INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);`,
  // Tasks the copilot finished with page actions (no longer used: flows are now learned from each run, see learn.js).
  `CREATE TABLE tasks (
     id    INTEGER PRIMARY KEY,
     goal  TEXT NOT NULL,
     host  TEXT NOT NULL DEFAULT '',   -- the site most of the steps were on
     words TEXT NOT NULL,              -- the goal's key words, space separated
     steps TEXT NOT NULL,              -- JSON array of the step lines
     muted INTEGER NOT NULL DEFAULT 0, -- 1: don't suggest a flow for tasks like this (saved one, or said no)
     at    INTEGER NOT NULL
   );`,
  // Autofill: addresses (plain, like the rest of the profile) and cards (the number encrypted with the OS keyring, never the code).
  `CREATE TABLE addresses (
     id INTEGER PRIMARY KEY, label TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', organization TEXT NOT NULL DEFAULT '',
     email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', line1 TEXT NOT NULL DEFAULT '', line2 TEXT NOT NULL DEFAULT '',
     city TEXT NOT NULL DEFAULT '', region TEXT NOT NULL DEFAULT '', postal TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
     at INTEGER NOT NULL
   );
   CREATE TABLE cards (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', last4 TEXT NOT NULL, brand TEXT NOT NULL DEFAULT '',
     exp_month INTEGER NOT NULL, exp_year INTEGER NOT NULL, secret TEXT NOT NULL, at INTEGER NOT NULL
   );`,
  // Semantic search (embed.js, knowledge.js): one normalised float32 vector per archive item, for the model named in `model`.
  `CREATE TABLE knowledge_vec (id INTEGER PRIMARY KEY, model TEXT NOT NULL, vec BLOB NOT NULL);`,
  // Passage vectors (chunk.js): an item has several, seq 0 covers its title, keywords and start, the rest slice its text [start, start + len).
  // The one-vector-per-item table is dropped; items are embedded again (in the background) the next time Hybrid Brain runs.
  `DROP TABLE knowledge_vec;
   CREATE TABLE knowledge_chunk (kid INTEGER NOT NULL, seq INTEGER NOT NULL, model TEXT NOT NULL, start INTEGER NOT NULL, len INTEGER NOT NULL, vec BLOB NOT NULL, PRIMARY KEY (kid, seq));`,
  // Relation vectors (memory.js): one per relation sentence, so "who does my taxes" finds "Ravi is your accountant". txt is what was embedded, to spot edits.
  `CREATE TABLE relation_vec (rid INTEGER PRIMARY KEY, model TEXT NOT NULL, txt TEXT NOT NULL, vec BLOB NOT NULL);`,
  // Chat folders: a name per folder, and which folder a chat is in ('' = not in one). Deleting a folder moves its chats back out.
  `CREATE TABLE chat_folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL) STRICT;
   ALTER TABLE chats ADD COLUMN folder TEXT NOT NULL DEFAULT '';`,
  // Shelved memories (memory.js): kept, but not used until the user brings them back.
  `ALTER TABLE relations ADD COLUMN shelved INTEGER NOT NULL DEFAULT 0;`,
  // A set-aside entity is also skipped when matching names/keywords and when pulling in the earlier tasks and pages linked to it.
  `ALTER TABLE entities ADD COLUMN shelved INTEGER NOT NULL DEFAULT 0;`,
  // A single task, page or document can be set aside too.
  `ALTER TABLE knowledge ADD COLUMN shelved INTEGER NOT NULL DEFAULT 0;`,
  // The Brain page reads one page at a time, newest first. These keep that fast when there are tens of thousands of rows.
  `CREATE INDEX knowledge_recent ON knowledge(kind, superseded_by, created DESC, id DESC);
   CREATE INDEX entities_recent ON entities(type, updated DESC, id DESC);
   CREATE INDEX entities_updated ON entities(updated DESC, id DESC);
   CREATE INDEX relations_recent ON relations(updated DESC, id DESC);`,
  // The run timeline (timeline.js): one row per task, and its events in order.
  `CREATE TABLE task_runs (id TEXT PRIMARY KEY, chat TEXT NOT NULL DEFAULT '', goal TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT '',
     started INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'preparing', reason TEXT NOT NULL DEFAULT '',
     steps INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0) STRICT;
   CREATE INDEX task_runs_recent ON task_runs(started DESC);
   CREATE TABLE task_events (task TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
     ms INTEGER NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(task, seq)) STRICT;`,
  // Proof for a fact: evidence is the words it rests on and locator where they were. fact_sources, src and subtype came with a feature that read
  // files into the graph; that was taken out (documents stay searchable text only), so nothing writes fact_sources or src now. They stay because
  // a database that already ran this step cannot un-run it; evidence and locator are used for facts learned from conversations.
  `CREATE TABLE fact_sources (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, hash TEXT NOT NULL DEFAULT '', tool TEXT NOT NULL DEFAULT '', imported INTEGER NOT NULL) STRICT;
   ALTER TABLE relations ADD COLUMN src INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE relations ADD COLUMN evidence TEXT NOT NULL DEFAULT '';
   ALTER TABLE relations ADD COLUMN locator TEXT NOT NULL DEFAULT '';
   ALTER TABLE entities ADD COLUMN subtype TEXT NOT NULL DEFAULT '';
   ALTER TABLE entities ADD COLUMN src INTEGER NOT NULL DEFAULT 0;
   CREATE INDEX relations_src ON relations(src) WHERE src <> 0;
   CREATE INDEX entities_src ON entities(src) WHERE src <> 0;`,
  // Trigger words are gone: finding what a task needs is done by names, role words, the open site and a check by the model (verify.js), and
  // a measurement showed the words added nothing. Dropping the table drops the words already stored; nothing else read them.
  `DROP TABLE IF EXISTS keywords;`,
  // What a run's tokens were made of, and how many times the model was called: new text read, text re-read from the cache, text written to
  // the cache, text written back, and the model turns. `tokens` stays the sum. Runs before this have zeros.
  `ALTER TABLE task_runs ADD COLUMN input INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE task_runs ADD COLUMN output INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE task_runs ADD COLUMN cache_read INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE task_runs ADD COLUMN cache_write INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE task_runs ADD COLUMN turns INTEGER NOT NULL DEFAULT 0;`,
];

export function getDb() {
  if (db) return db;
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  const file = dbPath();
  const isNew = !fs.existsSync(file);
  db = new DatabaseSync(file);
  if (isNew) lockFile(file); // may hold an encrypted API key and the connection token

  const done = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = done; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try { db.exec(MIGRATIONS[v]); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  importLegacySettings(db);
  return db;
}

/** One-time import of the old settings.json (from earlier versions), kept as settings.json.migrated. */
function importLegacySettings(d) {
  const legacy = path.join(app.getPath('userData'), 'settings.json');
  if (!fs.existsSync(legacy)) return;
  try {
    const old = JSON.parse(fs.readFileSync(legacy, 'utf8'));
    const put = d.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO NOTHING');
    d.exec('BEGIN');
    for (const [k, v] of Object.entries(old)) put.run(k, JSON.stringify(v));
    d.exec('COMMIT');
    fs.renameSync(legacy, legacy + '.migrated');
  } catch { try { d.exec('ROLLBACK'); } catch { /* no open transaction */ } }
}

export function closeDb() { db?.close(); db = null; }
