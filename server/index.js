import express from "express";
import cors from "cors";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync } from "node:fs";
import registerPartImages from "./partImages.js";
import registerAutoBackup from "./backupAuto.js";
import registerFeedback from "./feedback.js";
import registerOdooSync from "./odooSync.js";
import registerFruehwarnung from "./fruehwarnung.js";
import registerPlanvorschlag from "./planvorschlag.js";
import setupDueHistory from "./dueHistory.js";
import registerAuslastung from "./auslastung.js";
import registerNeuordnen from "./neuordnen.js";
import registerHeute from "./heute.js";
import { staffName } from "../src/staffLib.js";
import registerOdooFiles from "./odooFiles.js";
import registerBde from "./bde.js";
import registerStaff from "./staff.js";
import registerTalosPlan, { planTools, loadPlanInputs } from "./talosPlan.js";
import { makeAllowed } from "./maschinenRegel.js";
import { MACHINES as MACHINE_LIST } from "../src/lib.js";
import registerTalosChat from "./talosChat.js";
import registerDienste from "./dienste.js";
import registerLogin from "./login.js";
import registerQsBridge from "./qsBridge.js";
import registerFreigaben from "./freigaben.js";
import registerKennzahlen from "./kennzahlen.js";
import registerExtern from "./extern.js";
import registerLiefertermin from "./liefertermin.js";
import registerAbwesenheit from "./abwesenheit.js";
import registerMorgenbericht from "./morgenbericht.js";
import registerProgramme from "./programme.js";
import registerSollIst from "./sollIst.js";
import registerZeichnung from "./zeichnung.js";
import registerDatenqualitaet from "./datenqualitaet.js";
import registerMaterialKlaeren from "./materialKlaeren.js";
import registerPrio from "./prio.js";
import registerAvAktionen from "./avAktionen.js";
import registerVersand from "./versand.js";
import registerAutomatik from "./automatik.js";
import { registerMaschinenEingang, registerMaschinenLive } from "./maschinenLive.js";

// Lokal dürfen Umgebungsvariablen in einer Datei .env stehen (nicht im Repository). Bei Hostinger gibt es sie nicht.
try {
  process.loadEnvFile();
} catch {
  /* keine .env */
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3001;
const DIST_PATH = path.join(__dirname, "..", "dist");

const MACHINES = ["dmu40", "dmu50", "m1", "h800u"];
// Orte neben den Maschinen: QS, Extern Fertigung, Extern Oberfläche ("extern"), Versand
const LANES = ["qs", "extern_fert", "extern", "versand"];
const DEFAULT_CAPACITY = 40;

// DB_PATH sollte außerhalb des per Git deployten App-Ordners liegen,
// sonst wird die Datenbank bei jedem Redeploy zurückgesetzt.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "dashboard.db");
if (!process.env.DB_PATH) console.error("ACHTUNG: DB_PATH fehlt. Die Daten liegen im App-Ordner und gehen beim nächsten Deploy verloren: " + DB_PATH);
mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");

// Gesamtzählerstände je Ablesedatum und Maschine. Die Wochenstunden werden
// im Frontend aus der Differenz zweier Ablesungen berechnet.
db.exec(`
  CREATE TABLE IF NOT EXISTS readings (
    reading_date TEXT NOT NULL,
    machine TEXT NOT NULL,
    machine_total REAL,
    spindle_total REAL,
    PRIMARY KEY (reading_date, machine)
  );

  CREATE TABLE IF NOT EXISTS settings (
    machine TEXT PRIMARY KEY,
    capacity_hours REAL NOT NULL
  );

  -- Arbeitsfreie Tage für die Planung (Feiertage, Betriebsurlaub), zählen wie Sonntage.
  -- free_days_seeded merkt sich die Jahre, für die die Feiertage schon eingetragen wurden,
  -- damit gelöschte Feiertage nicht wieder auftauchen.
  CREATE TABLE IF NOT EXISTS free_days (
    date TEXT PRIMARY KEY,
    name TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS free_days_seeded (
    year INTEGER PRIMARY KEY
  );

  -- Schichtmodell (Betriebszeit in Stunden) für die Woche, die am Datum der
  -- Ablesung beginnt, für alle Maschinen. Die Stunden zwischen zwei Ablesungen
  -- werden mit dem Wert der früheren Ablesung bewertet.
  CREATE TABLE IF NOT EXISTS week_capacity (
    reading_date TEXT PRIMARY KEY,
    capacity_hours REAL NOT NULL
  );

  -- Aufträge je Maschine für die Planung (machine '' = noch nicht eingeplant,
  -- hours = Gesamtstunden, done_hours = bereits gelaufen, position =
  -- Reihenfolge, odoo_ref/source/product/quantity stammen aus dem Odoo-Import)
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    machine TEXT NOT NULL,
    order_no TEXT NOT NULL DEFAULT '',
    hours REAL NOT NULL DEFAULT 0,
    done_hours REAL NOT NULL DEFAULT 0,
    due_date TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    done INTEGER NOT NULL DEFAULT 0,
    odoo_ref TEXT,
    source TEXT,
    product TEXT,
    quantity REAL,
    extern_tags TEXT NOT NULL DEFAULT '[]',
    extern_days INTEGER NOT NULL DEFAULT 7,
    extern_start TEXT
  );

  -- Allgemeine Einstellungen der Planung (z. B. tight_days = Mindestpuffer)
  CREATE TABLE IF NOT EXISTS plan_settings (
    key TEXT PRIMARY KEY,
    value REAL NOT NULL
  );

  -- Eigene Wochenleistung der Planung; ohne Zeile gilt der Durchschnitt
  CREATE TABLE IF NOT EXISTS plan_rates (
    machine TEXT PRIMARY KEY,
    weekly_hours REAL NOT NULL
  );
`);

// Arbeitsvorbereitung: Checkliste je Position (Material, Programm, Werkzeuge, Spannmittel, Prüfplan, Erstmusterprüfbericht).
// Status offen / in_arbeit / bereit / entfaellt, dazu ein Termin (wann bereit) und eine Notiz. Ohne Zeile gilt der Standard der App.
db.exec(`
  CREATE TABLE IF NOT EXISTS av_checks (
    order_id INTEGER NOT NULL,
    item TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'offen',
    due TEXT,
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT,
    PRIMARY KEY (order_id, item)
  );
`);
if (!db.prepare("PRAGMA table_info(av_checks)").all().some((c) => c.name === "assignee")) db.exec("ALTER TABLE av_checks ADD COLUMN assignee TEXT");
// Zuweisung an eine Person: wer, wann, ob sie es gesehen hat und was neu ist ("neu" = zugewiesen, "termin" = Termin geändert)
for (const col of ["assigned_by", "assigned_at", "seen_at", "hint"]) {
  if (!db.prepare("PRAGMA table_info(av_checks)").all().some((c) => c.name === col)) db.exec(`ALTER TABLE av_checks ADD COLUMN ${col} TEXT`);
}
const AV_ITEMS = ["material", "programm", "werkzeuge", "spannmittel", "pruefplan", "empb"];
const AV_STATUS = ["offen", "in_arbeit", "bereit", "entfaellt"];
const AV_DEFAULT = { material: "offen", programm: "offen", werkzeuge: "offen", spannmittel: "offen", pruefplan: "entfaellt", empb: "entfaellt" };
const copyAv = (fromId, toId) =>
  db
    .prepare(
      "INSERT OR REPLACE INTO av_checks (order_id, item, status, due, note, assignee, updated_at) SELECT ?, item, status, due, note, assignee, updated_at FROM av_checks WHERE order_id = ?"
    )
    .run(toId, fromId);

// Die Dauer der externen Bearbeitung wird in Tagen gespeichert (früher in Wochen)
const columnsOf = () => db.prepare("PRAGMA table_info(orders)").all().map((c) => c.name);
if (columnsOf().includes("extern_weeks")) {
  db.exec("ALTER TABLE orders RENAME COLUMN extern_weeks TO extern_days");
  db.exec("UPDATE orders SET extern_days = extern_days * 7");
}

// Bestehende orders-Tabellen um später hinzugekommene Spalten ergänzen
const orderColumns = columnsOf();
[
  ["done_hours", "REAL NOT NULL DEFAULT 0"],
  ["odoo_ref", "TEXT"],
  ["source", "TEXT"],
  ["product", "TEXT"],
  ["quantity", "REAL"],
  ["extern_tags", "TEXT NOT NULL DEFAULT '[]'"],
  ["extern_days", "INTEGER NOT NULL DEFAULT 7"],
  ["odoo_id", "INTEGER"],
  ["earliest_start", "TEXT"],
  ["component_status", "TEXT"],
  ["hours_plan", "REAL"],
  ["odoo_hours", "REAL"],
  ["odoo_machine", "TEXT"],
  ["odoo_bom", "TEXT"], // Stückliste laut Odoo: none (keine), leer (ohne Arbeitsgänge), muster (Musterwerte), ok
  ["odoo_hours_applied", "INTEGER NOT NULL DEFAULT 0"],
  ["odoo_draft", "INTEGER NOT NULL DEFAULT 0"], // 1 = Fertigungsauftrag in Odoo noch im Entwurf (Kundenauftrag bestätigt, AV läuft)
  ["customer", "TEXT"], // Kunde laut Kundenauftrag in Odoo
  ["material_date", "TEXT"], // Material laut Einkauf: Liefertermin der bestätigten Bestellung, Wareneingang offen (sonst leer)
  ["material_info", "TEXT"], // Material laut Einkauf kurz, z. B. "P00601 Erwin Telle, Wareneingang offen, geplant 17.11."
  ["pinned", "INTEGER NOT NULL DEFAULT 0"], // 1 = fixiert: Neu ordnen verschiebt die Position nicht
  ["hours_suggest", "REAL"], // Stunden-Vorschlag aus den echten Zeiten des letzten erledigten Fertigungsauftrags desselben Teils (Odoo)
  ["hours_basis", "TEXT"], // woher die Stunden kamen: kalkulation, historie, odoo, hand (für Soll/Ist, server/sollIst.js)
  ["hours_suggest_src", "TEXT"], // woher der Vorschlag kommt, z. B. "aus FA01335: Fräsen 4,1 h für 3 Stk, Rüsten 2,9 h"
  ["restricted_ok", "INTEGER NOT NULL DEFAULT 0"], // 1 = passt auch auf die eingeschränkte Maschine (M1), die App darf sie dorthin legen
  ["sale_date", "TEXT"], // Auftragsdatum des Kundenauftrags (für das Alter in Tagen)
  ["qs_required", "INTEGER NOT NULL DEFAULT 1"],
  ["is_split", "INTEGER NOT NULL DEFAULT 0"],
  ["part_label", "TEXT"],
  ["part_group", "TEXT"],
  ["parent_ref", "TEXT"],
  ["qs_days", "INTEGER NOT NULL DEFAULT 2"],
  ["from_machine", "TEXT"],
  ["produced_date", "TEXT"],
  ["checked_date", "TEXT"],
  ["done_date", "TEXT"],
  ["progress_date", "TEXT"],
  ["extern_start", "TEXT"],
  ["after_id", "INTEGER"],
  ["supplier", "TEXT"],
  ["po_id", "INTEGER"],
  ["shipped_date", "TEXT"], // versendet laut Lieferung in Odoo (oder von Hand), server/versand.js
  ["ship_info", "TEXT"], // Versandstand kurz, z. B. "20 von 50 geliefert (L00792)"
].forEach(([name, type]) => {
  if (!orderColumns.includes(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${type}`);
});
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS orders_odoo_ref ON orders (odoo_ref)");
// Terminverlauf: ursprünglicher Liefertermin und jede Verschiebung (server/dueHistory.js)
const dueHistory = setupDueHistory(db);

// Einmalig beim ersten Start mit der Arbeitsvorbereitung: Positionen, die schon laufen (Fortschritt eingetragen) oder in QS / Extern liegen,
// stehen auf "bereit" (Material, Programm, Werkzeuge, Spannmittel). Es werden nur fehlende Zeilen ergänzt, bestehende bleiben unverändert.
(() => {
  const done = db.prepare("SELECT value FROM plan_settings WHERE key = ?").get("av_seed_done");
  if (done) return;
  const ids = db
    .prepare("SELECT id FROM orders WHERE done = 0 AND (machine IN ('qs', 'extern_fert', 'extern') OR done_hours > 0 OR progress_date IS NOT NULL)")
    .all()
    .map((r) => r.id);
  const ins = db.prepare("INSERT OR IGNORE INTO av_checks (order_id, item, status, due, note, updated_at) VALUES (?, ?, 'bereit', NULL, '', ?)");
  const now = new Date().toISOString();
  let n = 0;
  for (const id of ids) for (const item of ["material", "programm", "werkzeuge", "spannmittel"]) n += Number(ins.run(id, item, now).changes);
  db.prepare("INSERT INTO plan_settings (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = 1").run("av_seed_done");
  console.log("Arbeitsvorbereitung: " + ids.length + " laufende Positionen auf bereit gesetzt (" + n + " Punkte)");
})();

// Kapazität mit Standardwert vorbelegen, falls noch nicht vorhanden
const insertDefaultCapacity = db.prepare(
  "INSERT OR IGNORE INTO settings (machine, capacity_hours) VALUES (?, ?)"
);
MACHINES.forEach((m) => insertDefaultCapacity.run(m, DEFAULT_CAPACITY));

const isDate = (s) =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTotal = (v) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0);

const app = express();

// Planung für Talos als MCP-Server (nur lesen); vor dem Passwortschutz, eigener Schutz über TALOS_PLAN_SECRET
registerTalosPlan(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut(), odooMachineMoves: (rows, to) => odooMachineMoves(rows, to), dueChange: (id, due, o) => dueHistory.change(id, due, o) });

// Verbindung zu QS (Prüfplan/EMPB der Arbeitsvorbereitung); vor dem Passwortschutz, eigener Schutz über den Schlüssel (server/qsBridge.js)
const qsBridge = registerQsBridge(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut() });

// Programme aus dem Auftragsordner (auftragsordner/programme_melden.py); vor dem Passwortschutz, eigener Schutz über PROGRAMME_KEY
registerProgramme(app, db);

// Lebenszeichen für Überwachung und Hoster: ohne Anmeldung, ohne Daten. 503, wenn die Datenbank nicht antwortet.
app.get(["/health", "/api/health"], (req, res) => {
  let dbOk = false;
  try {
    db.prepare("SELECT 1").get();
    dbOk = true;
  } catch {
    dbOk = false;
  }
  res.status(dbOk ? 200 : 503).json({ ok: dbOk, zeit: new Date().toISOString(), datenDauerhaft: !!process.env.DB_PATH });
});

// Eingang für den Maschinen-Dienst (Live-Zustand der Steuerungen); vor dem Passwortschutz, eigener Schutz über MASCHINEN_KEY
registerMaschinenEingang(app);

// Passwortschutz mit eigener Anmeldeseite (server/login.js): Ist APP_PASSWORD gesetzt (z. B. in den Umgebungsvariablen bei Hostinger),
// fragt die App beim Öffnen nach dem Passwort. Ohne Variable (lokal) ist alles offen.
registerLogin(app, { user: process.env.APP_USER || "kratos", password: process.env.APP_PASSWORD || "", distPath: DIST_PATH });
qsBridge.afterLogin();

app.use(cors());
app.use(express.json({ limit: "10mb" }));
registerMaschinenLive(app);

app.get("/api/readings", (req, res) => {
  const rows = db
    .prepare("SELECT reading_date, machine, machine_total, spindle_total FROM readings ORDER BY reading_date")
    .all();
  res.json({
    readings: rows.map((r) => ({
      date: r.reading_date,
      machine: r.machine,
      machine_total: r.machine_total,
      spindle_total: r.spindle_total,
    })),
  });
});

app.put("/api/readings", (req, res) => {
  const { date, machine, machine_total, spindle_total } = req.body || {};

  if (!isDate(date) || !MACHINES.includes(machine) || !isTotal(machine_total) || !isTotal(spindle_total)) {
    return res.status(400).json({ error: "invalid payload" });
  }

  if (machine_total === null && spindle_total === null) {
    db.prepare("DELETE FROM readings WHERE reading_date = ? AND machine = ?").run(date, machine);
  } else {
    db.prepare(
      `INSERT INTO readings (reading_date, machine, machine_total, spindle_total)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (reading_date, machine)
       DO UPDATE SET machine_total = excluded.machine_total, spindle_total = excluded.spindle_total`
    ).run(date, machine, machine_total, spindle_total);
  }

  res.json({ date, machine, machine_total, spindle_total });
});

const freeDaysOut = () => ({
  days: db.prepare("SELECT date, name FROM free_days ORDER BY date").all(),
  seeded_years: db.prepare("SELECT year FROM free_days_seeded ORDER BY year").all().map((r) => r.year),
});

app.get("/api/free-days", (req, res) => res.json(freeDaysOut()));

// Mehrere Tage eintragen. Mit seed_year (automatische Feiertage) werden vorhandene Tage nicht
// überschrieben und das Jahr als eingetragen gemerkt, sonst wird der Name aktualisiert.
app.post("/api/free-days", (req, res) => {
  const { days, seed_year } = req.body || {};
  const valid =
    Array.isArray(days) &&
    days.length > 0 &&
    days.length <= 400 &&
    days.every((d) => d && isDate(d.date) && typeof d.name === "string" && d.name.trim() && d.name.length <= 60) &&
    (seed_year === undefined || (Number.isInteger(seed_year) && seed_year >= 2000 && seed_year <= 2100));
  if (!valid) return res.status(400).json({ error: "invalid payload" });

  const sql =
    seed_year !== undefined
      ? "INSERT OR IGNORE INTO free_days (date, name) VALUES (?, ?)"
      : "INSERT INTO free_days (date, name) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET name = excluded.name";
  const insert = db.prepare(sql);
  db.exec("BEGIN");
  try {
    days.forEach((d) => insert.run(d.date, d.name.trim()));
    if (seed_year !== undefined) db.prepare("INSERT OR IGNORE INTO free_days_seeded (year) VALUES (?)").run(seed_year);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json(freeDaysOut());
});

app.delete("/api/free-days/:date", (req, res) => {
  if (!isDate(req.params.date)) return res.status(400).json({ error: "invalid date" });
  db.prepare("DELETE FROM free_days WHERE date = ?").run(req.params.date);
  res.json(freeDaysOut());
});

app.delete("/api/week-capacity/:date", (req, res) => {
  if (!isDate(req.params.date)) return res.status(400).json({ error: "invalid date" });
  db.prepare("DELETE FROM week_capacity WHERE reading_date = ?").run(req.params.date);
  res.json({ date: req.params.date });
});

app.get("/api/week-capacity", (req, res) => {
  const capacities = {};
  db.prepare("SELECT reading_date, capacity_hours FROM week_capacity").all().forEach((r) => {
    capacities[r.reading_date] = r.capacity_hours;
  });
  res.json({ capacities });
});

app.put("/api/week-capacity", (req, res) => {
  const { date, capacity_hours } = req.body || {};
  const hours = Number(capacity_hours);
  if (!isDate(date) || !Number.isFinite(hours) || hours < 0 || hours > 168) {
    return res.status(400).json({ error: "invalid payload" });
  }
  db.prepare(
    "INSERT INTO week_capacity (reading_date, capacity_hours) VALUES (?, ?) ON CONFLICT (reading_date) DO UPDATE SET capacity_hours = excluded.capacity_hours"
  ).run(date, hours);
  res.json({ date, capacity_hours: hours });
});

app.get("/api/settings", (req, res) => {
  const rows = db.prepare("SELECT machine, capacity_hours FROM settings").all();
  const capacities = {};
  rows.forEach((r) => {
    capacities[r.machine] = r.capacity_hours;
  });
  res.json({ capacities });
});

app.put("/api/settings", (req, res) => {
  const { machine, capacity_hours } = req.body || {};

  if (!MACHINES.includes(machine) || !Number.isFinite(Number(capacity_hours))) {
    return res.status(400).json({ error: "invalid payload" });
  }

  db.prepare(
    "INSERT INTO settings (machine, capacity_hours) VALUES (?, ?) ON CONFLICT (machine) DO UPDATE SET capacity_hours = excluded.capacity_hours"
  ).run(machine, Math.max(0, Number(capacity_hours)));

  res.json({ machine, capacity_hours: Math.max(0, Number(capacity_hours)) });
});

const orderOut = (r) => ({
  id: r.id,
  machine: r.machine,
  order_no: r.order_no,
  hours: r.hours,
  done_hours: r.done_hours,
  due: r.due_date,
  position: r.position,
  done: r.done === 1,
  odoo_ref: r.odoo_ref,
  odoo_id: r.odoo_id,
  earliest_start: r.earliest_start,
  component_status: r.component_status,
  hours_plan: r.hours_plan,
  odoo_hours: r.odoo_hours,
  odoo_machine: r.odoo_machine,
  odoo_bom: r.odoo_bom || null,
  odoo_draft: r.odoo_draft === 1,
  due_original: r.due_shifts > 0 ? r.due_original || null : null,
  due_shifts: r.due_shifts || 0,
  customer: r.customer || null,
  material_date: r.material_date || null,
  material_info: r.material_info || null,
  pinned: r.pinned === 1,
  restricted_ok: r.restricted_ok === 1,
  hours_suggest: r.hours_suggest ?? null,
  hours_suggest_src: r.hours_suggest_src || null,
  sale_date: r.sale_date || null,
  qs_required: r.qs_required === 1,
  is_split: r.is_split === 1,
  part_label: r.part_label,
  after_id: r.after_id,
  qs_days: r.qs_days,
  from_machine: r.from_machine,
  produced_date: r.produced_date,
  checked_date: r.checked_date,
  done_date: r.done_date,
  progress_date: r.progress_date,
  source: r.source,
  product: r.product,
  quantity: r.quantity,
  extern_tags: JSON.parse(r.extern_tags || "[]"),
  extern_days: r.extern_days,
  extern_start: r.extern_start,
  supplier: r.supplier,
  po_id: r.po_id,
  shipped_date: r.shipped_date || null,
  ship_info: r.ship_info || null,
  ext_info: r.ext_info || null,
  parent_ref: r.parent_ref || null,
  new_since: r.new_since && /^\d{4}-/.test(r.new_since) ? r.new_since : null,
});

const nextPosition = (machine) =>
  db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS p FROM orders WHERE machine = ?").get(machine).p;

app.get("/api/orders", (req, res) => {
  const rows = db
    .prepare("SELECT orders.*, s.first_seen AS new_since FROM orders LEFT JOIN odoo_seen s ON s.odoo_id = orders.odoo_id ORDER BY orders.machine, orders.position, orders.id")
    .all();
  res.json({ orders: rows.map(orderOut) });
});

// Angemeldeter Mitarbeiter (BDE-Anmeldung) für den Terminverlauf
const actor = (req) => {
  const s = app.locals.bdeSession ? app.locals.bdeSession(req) : null;
  return s ? staffName(s.e) || null : null;
};

app.post("/api/orders", (req, res) => {
  const { machine } = req.body || {};
  if (!MACHINES.includes(machine) && !LANES.includes(machine)) return res.status(400).json({ error: "invalid machine" });

  const info = db.prepare("INSERT INTO orders (machine, position, extern_days) VALUES (?, ?, 7)").run(machine, nextPosition(machine));
  const row = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(info.lastInsertRowid));
  res.json(orderOut(row));
});

// Wird eine Karte auf eine andere Maschine gezogen, stellt Odoo-seitig (server/bdeLaufzeit.js) der noch nicht begonnene Arbeitsplan mit um.
// `rows` sind die Aufträge vor der Änderung. Je Fertigungsauftrag ein Ergebnis { id, ref, status, text }; die App zeigt Hinweise, wenn etwas nicht umgestellt wurde.
// Express 4 fängt Fehler in async-Handlern nicht von selbst ab: sonst würde ein Fehler den Server beenden
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
// Maschinen der übrigen offenen Karten desselben Fertigungsauftrags (Arbeitsgänge): deren Fräsen in Odoo gehört nicht zu dieser Karte
function otherCardMachines(odooId, exceptId) {
  return db
    .prepare("SELECT DISTINCT machine FROM orders WHERE odoo_id = ? AND id != ? AND done = 0")
    .all(odooId, exceptId)
    .map((x) => x.machine)
    .filter((m) => MACHINES.includes(m));
}
async function odooMachineMoves(rows, to) {
  const hook = app.locals.odooMaschine;
  if (!hook || !MACHINES.includes(to)) return [];
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (!r.odoo_id || r.done || r.machine === to || seen.has(r.odoo_id)) continue;
    if (r.machine !== "" && !MACHINES.includes(r.machine)) continue; // aus QS oder Extern zurück: kein Maschinenwechsel
    seen.add(r.odoo_id);
    const meta = db.prepare("SELECT part_label, is_split, parent_ref FROM orders WHERE id = ?").get(r.id) || {};
    const res = await hook(r.odoo_id, r.machine, to, { ganz: !meta.part_label && !meta.is_split && !meta.parent_ref, keep: otherCardMachines(r.odoo_id, r.id) });
    if (res && res.status !== "nichts") out.push({ id: r.id, ref: r.odoo_ref, ...res });
  }
  return out;
}

app.put("/api/orders/:id", wrap(async (req, res) => {
  const id = Number(req.params.id);
  const { order_no, hours, done_hours, due, done, machine, extern_tags, extern_days, extern_start, earliest_start, hours_plan, progress_date, qs_required, qs_days, from_machine, produced_date, checked_date, done_date, shipped_date, source, product, quantity, due_reason, pinned, restricted_ok } = req.body || {};
  const sets = [];
  const values = [];

  // Stichpunkte für die externe Weiterverarbeitung (z. B. Eloxieren) und deren Dauer in Wochen
  if (extern_tags !== undefined) {
    const valid =
      Array.isArray(extern_tags) &&
      extern_tags.length <= 10 &&
      extern_tags.every((t) => typeof t === "string" && t.trim().length > 0 && t.length <= 40);
    if (!valid) return res.status(400).json({ error: "invalid extern_tags" });
    sets.push("extern_tags = ?");
    values.push(JSON.stringify(extern_tags.map((t) => t.trim())));
  }
  if (extern_days !== undefined) {
    if (!Number.isInteger(extern_days) || extern_days < 1 || extern_days > 120) {
      return res.status(400).json({ error: "invalid extern_days" });
    }
    sets.push("extern_days = ?");
    values.push(extern_days);
  }
  // Beginn der externen Bearbeitung (Tag, an dem die Position in die Zeile "Extern" gelegt wurde)
  // Ursprüngliche Schätzung (für den Mehraufwand) und Datum, an dem der Fortschritt zuletzt eingetragen wurde
  if (hours_plan !== undefined) {
    if (hours_plan !== null && (typeof hours_plan !== "number" || !Number.isFinite(hours_plan) || hours_plan < 0)) {
      return res.status(400).json({ error: "invalid hours_plan" });
    }
    sets.push("hours_plan = ?");
    values.push(hours_plan);
  }
  if (progress_date !== undefined) {
    if (progress_date !== null && !isDate(progress_date)) return res.status(400).json({ error: "invalid progress_date" });
    sets.push("progress_date = ?");
    values.push(progress_date);
  }

  // Frühester Start auf der Maschine (z. B. wenn Rohmaterial und Werkzeuge da sind), leer = sobald die Maschine frei ist
  if (earliest_start !== undefined) {
    if (earliest_start !== null && !isDate(earliest_start)) return res.status(400).json({ error: "invalid earliest_start" });
    sets.push("earliest_start = ?");
    values.push(earliest_start);
  }

  if (extern_start !== undefined) {
    if (extern_start !== null && !isDate(extern_start)) return res.status(400).json({ error: "invalid extern_start" });
    sets.push("extern_start = ?");
    values.push(extern_start);
  }

  // Zuweisen einer Maschine ("" = nicht eingeplant) oder eines Ortes (qs, extern_fert, extern = Oberfläche)
  // hängt den Auftrag hinten an
  if (machine !== undefined) {
    if (machine !== "" && !LANES.includes(machine) && !MACHINES.includes(machine)) {
      return res.status(400).json({ error: "invalid machine" });
    }
    sets.push("machine = ?", "position = ?");
    values.push(machine, nextPosition(machine));
  }

  if (order_no !== undefined) {
    if (typeof order_no !== "string" || order_no.length > 40) return res.status(400).json({ error: "invalid order_no" });
    sets.push("order_no = ?");
    values.push(order_no);
  }
  if (hours !== undefined) {
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0) return res.status(400).json({ error: "invalid hours" });
    sets.push("hours = ?");
    values.push(hours);
    // Quelle der Stunden merken: Übernahme des Vorschlags aus früheren Aufträgen oder von Hand
    const cur = db.prepare("SELECT hours, hours_suggest FROM orders WHERE id = ?").get(id);
    if (cur && cur.hours !== hours) {
      sets.push("hours_basis = ?");
      values.push(cur.hours_suggest != null && Math.abs(cur.hours_suggest - hours) < 0.01 ? "historie" : "hand");
    }
  }
  if (done_hours !== undefined) {
    if (typeof done_hours !== "number" || !Number.isFinite(done_hours) || done_hours < 0) {
      return res.status(400).json({ error: "invalid done_hours" });
    }
    sets.push("done_hours = ?");
    values.push(done_hours);
  }
  if (restricted_ok !== undefined) {
    if (typeof restricted_ok !== "boolean") return res.status(400).json({ error: "invalid restricted_ok" });
    sets.push("restricted_ok = ?");
    values.push(restricted_ok ? 1 : 0);
  }
  if (pinned !== undefined) {
    if (typeof pinned !== "boolean") return res.status(400).json({ error: "invalid pinned" });
    sets.push("pinned = ?");
    values.push(pinned ? 1 : 0);
  }
  if (due !== undefined) {
    if (due !== null && !isDate(due)) return res.status(400).json({ error: "invalid due" });
    sets.push("due_date = ?");
    values.push(due);
  }
  // Von Hand angelegte Positionen: Auftrag (Quelle, z. B. A01234), Beschreibung/Lieferant und Menge
  if (source !== undefined) {
    if (source !== null && (typeof source !== "string" || source.length > 40)) return res.status(400).json({ error: "invalid source" });
    sets.push("source = ?");
    values.push(source === null ? null : source.trim() || null);
  }
  if (product !== undefined) {
    if (product !== null && (typeof product !== "string" || product.length > 200)) return res.status(400).json({ error: "invalid product" });
    sets.push("product = ?");
    values.push(product === null ? null : product.trim() || null);
  }
  if (quantity !== undefined) {
    if (quantity !== null && (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0)) {
      return res.status(400).json({ error: "invalid quantity" });
    }
    sets.push("quantity = ?");
    values.push(quantity);
  }

  // QS-Ablauf: QS nötig, Dauer der Prüfung, Herkunftsmaschine, Daten
  if (qs_required !== undefined) {
    if (typeof qs_required !== "boolean") return res.status(400).json({ error: "invalid qs_required" });
    sets.push("qs_required = ?");
    values.push(qs_required ? 1 : 0);
  }
  if (qs_days !== undefined) {
    if (!Number.isInteger(qs_days) || qs_days < 1 || qs_days > 120) return res.status(400).json({ error: "invalid qs_days" });
    sets.push("qs_days = ?");
    values.push(qs_days);
  }
  if (from_machine !== undefined) {
    if (from_machine !== null && !MACHINES.includes(from_machine)) return res.status(400).json({ error: "invalid from_machine" });
    sets.push("from_machine = ?");
    values.push(from_machine);
  }
  for (const [name, value] of [
    ["produced_date", produced_date],
    ["checked_date", checked_date],
    ["done_date", done_date],
    ["shipped_date", shipped_date],
  ]) {
    if (value === undefined) continue;
    if (value !== null && !isDate(value)) return res.status(400).json({ error: `invalid ${name}` });
    sets.push(`${name} = ?`);
    values.push(value);
  }
  if (done !== undefined) {
    if (typeof done !== "boolean") return res.status(400).json({ error: "invalid done" });
    sets.push("done = ?");
    values.push(done ? 1 : 0);
  }
  if (!Number.isInteger(id) || sets.length === 0) return res.status(400).json({ error: "invalid payload" });

  const before = machine !== undefined ? db.prepare("SELECT id, machine, odoo_id, odoo_ref, done FROM orders WHERE id = ?").get(id) : null;
  if (due !== undefined && due !== null) dueHistory.change(id, due, { by: actor(req), reason: typeof due_reason === "string" ? due_reason.trim() : null, via: "planung" });
  const info = db.prepare(`UPDATE orders SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
  if (info.changes === 0) return res.status(404).json({ error: "not found" });
  const out = orderOut(db.prepare("SELECT * FROM orders WHERE id = ?").get(id));
  if (before) out.odoo = await odooMachineMoves([before], machine);
  res.json(out);
}));

app.delete("/api/orders/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "invalid id" });
  // Arbeitsgänge: Der nächste Arbeitsgang folgt dann auf den davor
  const gone = db.prepare("SELECT after_id FROM orders WHERE id = ?").get(id);
  if (gone) db.prepare("UPDATE orders SET after_id = ? WHERE after_id = ?").run(gone.after_id ?? null, id);
  db.prepare("DELETE FROM av_checks WHERE order_id = ?").run(id);
  db.prepare("DELETE FROM orders WHERE id = ?").run(id);
  res.json({ id });
});

// Odoo-Import: gleicht die Fertigungsaufträge über die FA-Nummer ab. Neue landen
// ohne Maschine in der Liste "nicht eingeplant" (die Frist aus Odoo ist nur der
// Startwert), vorhandene bekommen Menge und Produkt aus Odoo, ihre Frist bleibt
// unverändert (die Fristen der Fertigungsaufträge folgen Terminänderungen im
// Verkaufsauftrag nicht verlässlich). Offene Aufträge mit Odoo-Nummer, die im
// Export fehlen, werden auf erledigt gesetzt. Mit dryRun wird nur berechnet, was
// passieren würde.
app.post("/api/orders/import", (req, res) => {
  const { items, dryRun } = req.body || {};
  const text = (v, max) => v === null || (typeof v === "string" && v.length <= max);
  const valid =
    Array.isArray(items) &&
    items.length > 0 &&
    items.length <= 2000 &&
    items.every(
      (i) =>
        i &&
        typeof i.odoo_ref === "string" &&
        i.odoo_ref.length > 0 &&
        i.odoo_ref.length <= 40 &&
        text(i.source, 40) &&
        text(i.product, 200) &&
        (i.component_status === undefined || text(i.component_status, 60)) &&
        (i.odoo_id === undefined || i.odoo_id === null || (Number.isInteger(i.odoo_id) && i.odoo_id > 0)) &&
        (i.quantity === null || (typeof i.quantity === "number" && Number.isFinite(i.quantity))) &&
        (i.due === null || isDate(i.due))
    );
  if (!valid) return res.status(400).json({ error: "invalid payload" });

  const incoming = new Map(items.map((i) => [i.odoo_ref, i]));
  const existing = new Map(
    db.prepare("SELECT odoo_ref, done FROM orders WHERE odoo_ref IS NOT NULL").all().map((r) => [r.odoo_ref, r])
  );
  const created = [...incoming.keys()].filter((ref) => !existing.has(ref));
  const updated = [...incoming.keys()].filter((ref) => existing.has(ref));
  const closed = [...existing.values()].filter((r) => r.done === 0 && !incoming.has(r.odoo_ref)).map((r) => r.odoo_ref);

  if (!dryRun) {
    const insert = db.prepare(
      "INSERT INTO orders (machine, order_no, due_date, position, odoo_ref, source, product, quantity, odoo_id, component_status, extern_days) VALUES ('', ?, ?, ?, ?, ?, ?, ?, ?, ?, 7)"
    );
    // Komponentenstatus wird nur überschrieben, wenn die Spalte im Export enthalten war
    const update = db.prepare(
      "UPDATE orders SET source = ?, product = ?, quantity = CASE WHEN is_split = 1 THEN quantity ELSE ? END, odoo_id = COALESCE(?, odoo_id), component_status = CASE WHEN ? = 1 THEN ? ELSE component_status END WHERE odoo_ref = ?"
    );
    // Neue Positionen eines bekannten Auftrags übernehmen dessen aktuellen Liefertermin (den frühesten der offenen Positionen)
    const dueBySource = new Map(
      db
        .prepare(
          "SELECT source, MIN(due_date) AS d FROM orders WHERE source IS NOT NULL AND done = 0 AND due_date IS NOT NULL GROUP BY source"
        )
        .all()
        .map((r) => [r.source, r.d])
    );
    const close = db.prepare(
      "UPDATE orders SET done = 1, done_date = COALESCE(done_date, date('now')) WHERE odoo_ref = ? OR parent_ref = ?"
    );
    db.exec("BEGIN");
    try {
      let position = nextPosition("");
      created.forEach((ref) => {
        const i = incoming.get(ref);
        insert.run(
          ref,
          (i.source && dueBySource.get(i.source)) || i.due,
          position++,
          ref,
          i.source,
          i.product,
          i.quantity,
          i.odoo_id ?? null,
          i.component_status ?? null
        );
      });
      updated.forEach((ref) => {
        const i = incoming.get(ref);
        update.run(i.source, i.product, i.quantity, i.odoo_id ?? null, i.component_status === undefined ? 0 : 1, i.component_status ?? null, ref);
      });
      closed.forEach((ref) => close.run(ref, ref));
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  res.json({ created, updated, closed });
});

// Liefertermin eines ganzen Auftrags: setzt die Frist für mehrere Positionen auf einmal
// Frühester Start für mehrere Positionen auf einmal (ganzer Auftrag)
app.post("/api/orders/earliest", (req, res) => {
  const { ids, earliest_start } = req.body || {};
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > 500 ||
    !ids.every(Number.isInteger) ||
    (earliest_start !== null && !isDate(earliest_start))
  ) {
    return res.status(400).json({ error: "invalid payload" });
  }
  const update = db.prepare("UPDATE orders SET earliest_start = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    ids.forEach((id) => update.run(earliest_start, id));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json({ ids, earliest_start });
});

app.post("/api/orders/due", (req, res) => {
  const { ids, due, reason } = req.body || {};
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > 500 ||
    !ids.every(Number.isInteger) ||
    (due !== null && !isDate(due))
  ) {
    return res.status(400).json({ error: "invalid payload" });
  }
  const update = db.prepare("UPDATE orders SET due_date = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    const who = actor(req);
    ids.forEach((id) => {
      if (due) dueHistory.change(id, due, { by: who, reason: typeof reason === "string" ? reason.trim() : null, via: "planung" });
      update.run(due, id);
    });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json({ ids, due });
});

app.post("/api/orders/reorder", wrap(async (req, res) => {
  const { machine, ids } = req.body || {};
  if (!MACHINES.includes(machine) || !Array.isArray(ids) || !ids.every(Number.isInteger)) {
    return res.status(400).json({ error: "invalid payload" });
  }
  const before = ids.length ? db.prepare(`SELECT id, machine, odoo_id, odoo_ref, done, part_label, is_split, parent_ref FROM orders WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) : [];
  // Setzt Reihenfolge und Maschine, so lassen sich Aufträge auch zwischen Maschinen verschieben
  const update = db.prepare("UPDATE orders SET machine = ?, position = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    ids.forEach((id, index) => update.run(machine, index, id));
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json({ machine, ids, odoo: await odooMachineMoves(before, machine) });
}));

// Maschine der Karte nachträglich in Odoo übernehmen (Arbeitsvorbereitung: "In Odoo umstellen"), wenn Karte und Arbeitsplan abweichen und noch nichts begonnen hat
app.post("/api/planung/odoo-maschine", wrap(async (req, res) => {
  const { orderId, from } = req.body || {};
  const row = db.prepare("SELECT id, machine, odoo_id, odoo_ref, done FROM orders WHERE id = ?").get(Number(orderId));
  if (!row || !row.odoo_id) return res.status(404).json({ error: "Der Auftrag hat keine Verbindung zu einem Odoo-Fertigungsauftrag" });
  if (!MACHINES.includes(row.machine)) return res.status(400).json({ error: "Der Auftrag steht in der Planung auf keiner Maschine" });
  if (!app.locals.odooMaschine) return res.status(503).json({ error: "Odoo ist nicht angebunden" });
  const result = await app.locals.odooMaschine(row.odoo_id, MACHINES.includes(from) ? from : "", row.machine, { keep: otherCardMachines(row.odoo_id, row.id) });
  res.json({ id: row.id, ref: row.odoo_ref, ...result });
}));

// Mindestpuffer in Tagen: darunter wird ein Auftrag gelb markiert
const DEFAULT_TIGHT_DAYS = 3;

// Nutzung der Betriebszeit in %: Die Planung rechnet mit Schichtmodell (Stunden pro Woche) x Nutzung
const DEFAULT_UTILIZATION = 80;

// Vorlauf der Arbeitsvorbereitung in Tagen: So lange vor dem Start auf der Maschine muss alles bereit sein
const DEFAULT_AV_LEAD = 2;

const planSettingsOut = () => {
  const get = (key, fallback) => {
    const row = db.prepare("SELECT value FROM plan_settings WHERE key = ?").get(key);
    return row ? row.value : fallback;
  };
  return { tight_days: get("tight_days", DEFAULT_TIGHT_DAYS), utilization: get("utilization", DEFAULT_UTILIZATION), av_lead_days: get("av_lead_days", DEFAULT_AV_LEAD) };
};

app.get("/api/plan-settings", (req, res) => res.json(planSettingsOut()));

app.put("/api/plan-settings", (req, res) => {
  const { tight_days, utilization, av_lead_days } = req.body || {};
  const num = (v, min, max) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
  if (
    (tight_days === undefined && utilization === undefined && av_lead_days === undefined) ||
    (tight_days !== undefined && !num(tight_days, 0, 60)) ||
    (utilization !== undefined && !num(utilization, 1, 100)) ||
    (av_lead_days !== undefined && !num(av_lead_days, 0, 60))
  ) {
    return res.status(400).json({ error: "invalid payload" });
  }
  const save = db.prepare(
    "INSERT INTO plan_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"
  );
  if (tight_days !== undefined) save.run("tight_days", tight_days);
  if (utilization !== undefined) save.run("utilization", utilization);
  if (av_lead_days !== undefined) save.run("av_lead_days", av_lead_days);
  res.json(planSettingsOut());
});

app.get("/api/plan-rates", (req, res) => {
  const rates = {};
  db.prepare("SELECT machine, weekly_hours FROM plan_rates").all().forEach((r) => {
    rates[r.machine] = r.weekly_hours;
  });
  res.json({ rates });
});

app.put("/api/plan-rates", (req, res) => {
  const { machine, weekly_hours } = req.body || {};
  const valid = weekly_hours === null || (typeof weekly_hours === "number" && Number.isFinite(weekly_hours) && weekly_hours > 0);
  if (!MACHINES.includes(machine) || !valid) return res.status(400).json({ error: "invalid payload" });

  if (weekly_hours === null) {
    db.prepare("DELETE FROM plan_rates WHERE machine = ?").run(machine);
  } else {
    db.prepare(
      "INSERT INTO plan_rates (machine, weekly_hours) VALUES (?, ?) ON CONFLICT (machine) DO UPDATE SET weekly_hours = excluded.weekly_hours"
    ).run(machine, weekly_hours);
  }
  res.json({ machine, weekly_hours });
});

// Teillieferung: `n` Stück werden als neue Position (Teil N) mit anteiligen Stunden abgespalten und stehen in der
// Maschinenreihe direkt vor der ursprünglichen Position ("Rest"). Gleiche Nummer, gleicher Odoo-Link, eigener Liefertermin.
const round1 = (x) => Math.round(x * 10) / 10;
// Geteilte Positionen behalten den ursprünglichen Liefertermin und die Zahl der Verschiebungen ihrer Herkunft
const inheritDue = (fromId, toId) =>
  db.prepare("UPDATE orders SET due_original = (SELECT due_original FROM orders WHERE id = ?), due_shifts = (SELECT due_shifts FROM orders WHERE id = ?) WHERE id = ?").run(fromId, fromId, toId);

function splitOrder(row, n, due) {
  const ratio = n / row.quantity;
  const part = (v) => (v == null ? null : round1(v * ratio));
  const newHours = part(row.hours) ?? 0;
  const newDone = part(row.done_hours) ?? 0;
  const newPlan = part(row.hours_plan);
  const group = row.part_group || row.odoo_ref || row.parent_ref || `id:${row.id}`;
  const parts = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE part_group = ? AND part_label LIKE 'Teil %'").get(group).c;
  const label = `Teil ${parts + 1}`;

  db.prepare("UPDATE orders SET position = position + 1 WHERE machine = ? AND position >= ?").run(row.machine, row.position);
  const info = db
    .prepare(
      `INSERT INTO orders (machine, order_no, hours, done_hours, due_date, position, done, odoo_ref, source, product, quantity,
         extern_tags, extern_days, extern_start, odoo_id, earliest_start, component_status, hours_plan, progress_date,
         qs_required, qs_days, from_machine, is_split, part_label, part_group, parent_ref)
       VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      row.machine,
      row.order_no,
      newHours,
      newDone,
      due ?? row.due_date,
      row.position,
      row.source,
      row.product,
      n,
      row.extern_tags,
      row.extern_days,
      row.extern_start,
      row.odoo_id,
      row.earliest_start,
      row.component_status,
      newPlan,
      row.progress_date,
      row.qs_required,
      row.qs_days,
      row.from_machine,
      label,
      group,
      row.odoo_ref || row.parent_ref
    );
  inheritDue(row.id, Number(info.lastInsertRowid));
  db.prepare(
    `UPDATE orders SET quantity = ?, hours = ?, done_hours = ?, hours_plan = ?, is_split = 1, part_group = ?,
       part_label = COALESCE(part_label, 'Rest') WHERE id = ?`
  ).run(
    round1(row.quantity - n),
    Math.max(0, round1(row.hours - newHours)),
    Math.max(0, round1(row.done_hours - newDone)),
    row.hours_plan == null ? null : Math.max(0, round1(row.hours_plan - newPlan)),
    group,
    row.id
  );
  copyAv(row.id, Number(info.lastInsertRowid));
  return Number(info.lastInsertRowid);
}

app.post("/api/orders/split", (req, res) => {
  const { id, quantity, due } = req.body || {};
  if (!Number.isInteger(id) || typeof quantity !== "number" || !(quantity > 0) || (due !== null && due !== undefined && !isDate(due))) {
    return res.status(400).json({ error: "invalid payload" });
  }
  const row = db.prepare("SELECT * FROM orders WHERE id = ? AND done = 0").get(id);
  if (!row) return res.status(404).json({ error: "not found" });
  if (!(row.quantity > 0)) return res.status(400).json({ error: "Die Position hat keine Stückzahl" });
  if (/^AG /.test(row.part_label || "")) return res.status(400).json({ error: "Arbeitsgänge können nicht als Teillieferung geteilt werden" });
  if (!(quantity < row.quantity)) return res.status(400).json({ error: "Die Teilmenge muss kleiner als die Stückzahl sein" });
  db.exec("BEGIN");
  try {
    splitOrder(row, quantity, due);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json({ ok: true });
});

// Arbeitsgänge: Eine Position wird in mehrere Arbeitsgänge auf verschiedenen Maschinen geteilt (z. B. Seite 1 auf der
// DMU, Seite 2+3 auf der M1). Alle Stücke durchlaufen jeden Arbeitsgang nacheinander: Jeder Arbeitsgang folgt auf den
// davor (after_id) und startet erst, wenn dieser fertig ist. Die ursprüngliche Position (Odoo-Verknüpfung, QS, Oberfläche)
// wird der letzte Arbeitsgang, die früheren sind neue Positionen ohne QS.
app.post("/api/orders/ops", (req, res) => {
  const { id, ops } = req.body || {};
  if (!Number.isInteger(id) || !Array.isArray(ops) || ops.length < 2 || ops.length > 6) {
    return res.status(400).json({ error: "Mindestens 2, höchstens 6 Arbeitsgänge" });
  }
  const clean = ops.map((o) => ({
    label: typeof o?.label === "string" ? o.label.trim().slice(0, 40) : "",
    machine: o?.machine,
    hours: o?.hours,
  }));
  if (clean.some((o) => !MACHINES.includes(o.machine) || typeof o.hours !== "number" || !Number.isFinite(o.hours) || !(o.hours > 0))) {
    return res.status(400).json({ error: "Jeder Arbeitsgang braucht eine Maschine und Stunden" });
  }
  const row = db.prepare("SELECT * FROM orders WHERE id = ? AND done = 0").get(id);
  if (!row) return res.status(404).json({ error: "not found" });
  // an einer Maschine oder noch in der Liste "nicht eingeplant" (machine ''); an einem Ort (QS, extern) nicht
  if (!MACHINES.includes(row.machine) && row.machine !== "") return res.status(400).json({ error: "Die Position liegt nicht an einer Maschine" });
  if (row.part_label) return res.status(400).json({ error: "Die Position ist schon geteilt (Teillieferung oder Arbeitsgänge)" });
  const group = row.part_group || row.odoo_ref || row.parent_ref || `id:${row.id}`;
  const nameOf = (o, i) => `AG ${i + 1}${o.label ? `: ${o.label}` : ""}`;
  db.exec("BEGIN");
  try {
    let prev = null;
    const insert = db.prepare(
      `INSERT INTO orders (machine, order_no, hours, done_hours, due_date, position, done, odoo_ref, source, product, quantity,
         extern_tags, extern_days, extern_start, odoo_id, earliest_start, component_status, hours_plan, progress_date,
         qs_required, qs_days, from_machine, is_split, part_label, part_group, parent_ref, after_id)
       VALUES (?, ?, ?, 0, ?, ?, 0, NULL, ?, ?, ?, '[]', ?, NULL, ?, ?, ?, NULL, NULL, 0, ?, NULL, 1, ?, ?, ?, ?)`
    );
    clean.slice(0, -1).forEach((o, i) => {
      const info = insert.run(
        o.machine, row.order_no, o.hours, row.due_date, nextPosition(o.machine), row.source, row.product, row.quantity,
        row.extern_days, row.odoo_id, i === 0 ? row.earliest_start : null, row.component_status, row.qs_days,
        nameOf(o, i), group, row.odoo_ref || row.parent_ref, prev
      );
      prev = Number(info.lastInsertRowid);
      copyAv(row.id, prev);
      inheritDue(row.id, prev);
    });
    const last = clean[clean.length - 1];
    const position = last.machine === row.machine ? row.position : nextPosition(last.machine);
    db.prepare(
      `UPDATE orders SET machine = ?, position = ?, hours = ?, done_hours = 0, hours_plan = NULL, progress_date = NULL,
         earliest_start = NULL, is_split = 1, part_group = ?, part_label = ?, after_id = ? WHERE id = ?`
    ).run(last.machine, position, last.hours, group, nameOf(last, clean.length - 1), prev, row.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json({ ok: true });
});

// Teillieferung für alle offenen Positionen eines Auftrags (Quelle): Positionen mit höchstens der Teilmenge
// liefern vollständig mit der ersten Lieferung und werden nicht geteilt
app.post("/api/orders/split-many", (req, res) => {
  const { source, quantity, due } = req.body || {};
  if (typeof source !== "string" || !source || typeof quantity !== "number" || !(quantity > 0) || (due !== null && due !== undefined && !isDate(due))) {
    return res.status(400).json({ error: "invalid payload" });
  }
  const rows = db.prepare("SELECT * FROM orders WHERE source = ? AND done = 0 ORDER BY id").all(source);
  let split = 0;
  let whole = 0;
  let skipped = 0;
  db.exec("BEGIN");
  try {
    rows.forEach((row) => {
      if (/^AG /.test(row.part_label || "")) {
        skipped++; // Arbeitsgänge werden nicht nach Stückzahl geteilt
      } else if (row.quantity > quantity) {
        splitOrder(db.prepare("SELECT * FROM orders WHERE id = ?").get(row.id), quantity, due);
        split++;
      } else {
        // liefert vollständig mit der ersten Lieferung: nur der frühere Termin
        if (due) {
          dueHistory.change(row.id, due, { by: actor(req), reason: "Teillieferung", via: "planung" });
          db.prepare("UPDATE orders SET due_date = ? WHERE id = ?").run(due, row.id);
        }
        whole++;
      }
    });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json({ split, whole, skipped });
});

// Arbeitsvorbereitung lesen und ändern
app.get("/api/av", (req, res) => {
  res.json({ checks: db.prepare("SELECT order_id, item, status, due, note, assignee, auto, hint, seen_at FROM av_checks").all() });
});

// by: wer ändert (angemeldeter Mitarbeiter oder null). Bekommt jemand einen Punkt neu zugewiesen oder ändert sich der Termin
// eines zugewiesenen Punkts, erscheint er bei ihm unter "Mein Arbeitsplatz" als neu, bis er ihn gesehen hat.
function saveAv(orderId, item, patch, by = null) {
  const cur = db.prepare("SELECT status, due, note, assignee FROM av_checks WHERE order_id = ? AND item = ?").get(orderId, item) || {
    status: AV_DEFAULT[item],
    due: null,
    note: "",
    assignee: null,
  };
  const next = {
    status: patch.status !== undefined ? patch.status : cur.status,
    due: patch.due !== undefined ? patch.due : cur.due,
    note: patch.note !== undefined ? patch.note : cur.note,
    assignee: patch.assignee !== undefined ? (patch.assignee === null || patch.assignee === "" ? null : patch.assignee) : cur.assignee,
  };
  db.prepare(
    // Von Hand geändert: nicht mehr automatisch (QS-Verbindung überschreibt den Punkt dann nie)
    `INSERT INTO av_checks (order_id, item, status, due, note, assignee, updated_at, auto) VALUES (?, ?, ?, ?, ?, ?, datetime('now'), 0)
     ON CONFLICT (order_id, item) DO UPDATE SET status = excluded.status, due = excluded.due, note = excluded.note, assignee = excluded.assignee, updated_at = excluded.updated_at, auto = 0`
  ).run(orderId, item, next.status, next.due, next.note, next.assignee);
  const reassigned = patch.assignee !== undefined && next.assignee !== cur.assignee;
  const redated = !reassigned && patch.due !== undefined && next.due !== cur.due && !!next.assignee && by !== next.assignee;
  if (reassigned || redated) {
    const now = new Date().toISOString().slice(0, 19).replace("T", " ");
    const fields = !next.assignee
      ? [null, null, null, null]
      : [by, now, by === next.assignee ? now : null, reassigned ? "neu" : "termin"]; // sich selbst zugewiesen: nichts Neues
    db.prepare("UPDATE av_checks SET assigned_by = ?, assigned_at = ?, seen_at = ?, hint = ? WHERE order_id = ? AND item = ?").run(...fields, orderId, item);
  }
  return { order_id: orderId, item, ...next };
}
app.locals.saveAv = saveAv;

const avPatchValid = (b) =>
  AV_ITEMS.includes(b.item) &&
  (b.status === undefined || AV_STATUS.includes(b.status)) &&
  (b.due === undefined || b.due === null || isDate(b.due)) &&
  (b.note === undefined || (typeof b.note === "string" && b.note.length <= 500)) &&
  (b.assignee === undefined || b.assignee === null || (typeof b.assignee === "string" && b.assignee.length <= 40));

app.put("/api/av", (req, res) => {
  const b = req.body || {};
  if (!Number.isInteger(b.order_id) || !avPatchValid(b)) return res.status(400).json({ error: "invalid payload" });
  if (!db.prepare("SELECT 1 FROM orders WHERE id = ?").get(b.order_id)) return res.status(404).json({ error: "not found" });
  res.json(saveAv(b.order_id, b.item, b, actor(req)));
});

// Ein Punkt für mehrere Positionen auf einmal (zum Beispiel für einen ganzen Auftrag)
app.post("/api/av/bulk", (req, res) => {
  const b = req.body || {};
  if (!Array.isArray(b.order_ids) || b.order_ids.length === 0 || b.order_ids.length > 500 || !b.order_ids.every(Number.isInteger) || !avPatchValid(b)) {
    return res.status(400).json({ error: "invalid payload" });
  }
  const by = actor(req);
  db.exec("BEGIN");
  try {
    b.order_ids.forEach((id) => {
      if (db.prepare("SELECT 1 FROM orders WHERE id = ?").get(id)) saveAv(id, b.item, b, by);
    });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  res.json({ ok: true });
});

// Datensicherung und Wiederherstellung enthalten bzw. ersetzen ALLE Daten: nur für die Leitung (mit PIN angemeldet) oder das
// Sicherungs-Skript auf dem PC (Basic-Anmeldung mit dem App-Passwort). Ohne APP_PASSWORD (nur lokal erreichbar) offen.
function leitungOderSkript(req, res, next) {
  if (!process.env.APP_PASSWORD) return next();
  if (app.locals.basicAuthed && app.locals.basicAuthed(req)) return next();
  const s = app.locals.bdeSession ? app.locals.bdeSession(req) : null;
  if (s && s.leitung) return next();
  res.status(403).json({ error: "Nur für die Leitung: bitte zuerst mit PIN anmelden (Mein Arbeitsplatz)." });
}

// Datensicherung: alle Daten als lesbare JSON-Datei zum Herunterladen
app.get("/api/backup", leitungOderSkript, (req, res) => {
  const all = (sql) => db.prepare(sql).all();
  const created = new Date().toISOString();
  const backup = {
    app: "kratos-dashboard",
    version: 1,
    created,
    readings: all("SELECT * FROM readings ORDER BY reading_date, machine"),
    orders: all("SELECT * FROM orders ORDER BY id"),
    settings: all("SELECT * FROM settings ORDER BY machine"),
    week_capacity: all("SELECT * FROM week_capacity ORDER BY reading_date"),
    free_days: all("SELECT * FROM free_days ORDER BY date"),
    free_days_seeded: all("SELECT * FROM free_days_seeded ORDER BY year"),
    plan_rates: all("SELECT * FROM plan_rates ORDER BY machine"),
    plan_settings: all("SELECT * FROM plan_settings ORDER BY key"),
    av_checks: all("SELECT * FROM av_checks ORDER BY order_id, item"),
    staff_defaults: all("SELECT * FROM staff_defaults ORDER BY key"),
    order_staff: all("SELECT * FROM order_staff ORDER BY order_id, activity"),
    staff_info: all("SELECT * FROM staff_info ORDER BY target, source, scope"),
  };
  res.setHeader("Content-Disposition", `attachment; filename="kratos-backup-${created.slice(0, 10)}.json"`);
  res.type("json").send(JSON.stringify(backup, null, 2));
});

// Backup einspielen: ersetzt ALLE aktuellen Daten durch den Inhalt der Backup-Datei (in einer Transaktion).
// Mit dryRun wird nur gezählt, was in der Datei steht.
const RESTORE_TABLES = [
  "readings",
  "orders",
  "settings",
  "plan_rates",
  "plan_settings",
  "week_capacity",
  "free_days",
  "free_days_seeded",
  "av_checks",
  "staff_defaults",
  "order_staff",
  "staff_info",
];
app.post("/api/restore", leitungOderSkript, (req, res) => {
  const { backup, dryRun } = req.body || {};
  const isRow = (r) =>
    r && typeof r === "object" && !Array.isArray(r) && Object.values(r).every((v) => v === null || ["string", "number"].includes(typeof v));
  const valid =
    backup &&
    backup.app === "kratos-dashboard" &&
    Array.isArray(backup.readings) &&
    Array.isArray(backup.orders) &&
    RESTORE_TABLES.every((t) => backup[t] === undefined || (Array.isArray(backup[t]) && backup[t].length <= 20000 && backup[t].every(isRow)));
  if (!valid) return res.status(400).json({ error: "Die Datei ist kein gültiges Backup" });

  const counts = {};
  RESTORE_TABLES.forEach((t) => {
    counts[t] = Array.isArray(backup[t]) ? backup[t].length : 0;
  });
  if (dryRun) return res.json({ counts, created: backup.created || null });

  db.exec("BEGIN");
  try {
    RESTORE_TABLES.forEach((t) => {
      if (!Array.isArray(backup[t])) return;
      const columns = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
      db.exec(`DELETE FROM ${t}`);
      backup[t].forEach((row) => {
        const cols = Object.keys(row).filter((c) => columns.includes(c));
        if (cols.length === 0) return;
        db.prepare(`INSERT INTO ${t} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c]));
      });
    });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    console.error("Backup einspielen fehlgeschlagen", err);
    return res.status(400).json({ error: "Das Backup konnte nicht eingespielt werden, es wurde nichts geändert" });
  }
  res.json({ counts });
});

registerAutoBackup(app, db, { dbPath: DB_PATH, guard: leitungOderSkript });
registerPartImages(app, db);
registerOdooSync(app, db, { isDate, nextPosition });
registerFruehwarnung(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut(), dueChange: dueHistory.change });
registerPlanvorschlag(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut() });
dueHistory.register(app);
registerAuslastung(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut() });
registerHeute(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut() });
registerNeuordnen(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut(), odooMachineMoves: (rows, to) => odooMachineMoves(rows, to) });
registerOdooFiles(app, db);
const staff = registerStaff(app, db);
registerBde(app, db, staff);
registerFreigaben(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut(), odooMachineMoves: (rows, to) => odooMachineMoves(rows, to) });
registerKennzahlen(app, db);
registerExtern(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut(), staffName });
registerVersand(app, db);
registerAutomatik(app, db);
registerLiefertermin(app, db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut() });
registerAbwesenheit(app, db);
registerMorgenbericht(app, db);
registerSollIst(app, db);
registerZeichnung(app, db);
registerDatenqualitaet(app, db);
registerMaterialKlaeren(app, db);
registerPrio(app, db, { staffName });
registerAvAktionen(app, db);

// Platz-Vorschlag für eine noch nicht eingeplante Position (Zeile im Pool der Planung): dieselbe Rechnung wie „plan_platz_finden“
// im Chat, mit der Maschinenregel des Planvorschlags (eingeschränkte M1 nur, wenn klar ist, dass das Teil dort geht). Speichert nichts.
const platzTool = planTools(() => loadPlanInputs(db, { orderOut: (r) => orderOut(r), planSettingsOut: () => planSettingsOut() })).find((t) => t.name === "plan_platz_finden");
app.get("/api/plan/platz/:id", (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT * FROM orders WHERE id = ? AND done = 0").get(id);
  if (!row) return res.status(404).json({ error: "Position nicht offen" });
  if (!(row.hours > 0)) return res.json({ varianten: [], hinweis: "Erst Stunden eintragen" });
  try {
    const all = db.prepare("SELECT * FROM orders").all().map((r) => orderOut(r));
    const allowed = makeAllowed(all);
    const o = all.find((x) => x.id === id);
    const r = platzTool.run({ position: String(id), varianten: 5 });
    const idOf = (short) => (MACHINE_LIST.find((m) => m.short === short) || {}).id || null;
    const varianten = r.beste
      .map((v) => ({ ...v, machine: idOf(v.maschine) }))
      .filter((v) => v.machine && allowed(o, v.machine))
      .slice(0, 3)
      .map((v) => ({
        machine: v.machine,
        maschine: v.maschine,
        platz: v.platz,
        vor: v.vor,
        fertig: v.eigener_auftrag ? v.eigener_auftrag.voraussichtlich_fertig || null : null,
        status: v.eigener_auftrag ? v.eigener_auftrag.status : null,
        andereNeuZuSpaet: v.andere_neu_zu_spaet,
        verschoben: v.am_staerksten_verschoben,
      }));
    res.json({ varianten });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});
registerFeedback(app, db);
registerTalosChat(app);
registerDienste(app);
qsBridge.start();

if (existsSync(DIST_PATH)) {
  app.use(express.static(DIST_PATH));
  app.get(/^\/(?!api\/).*/, (req, res) => {
    res.sendFile(path.join(DIST_PATH, "index.html"));
  });
}

app.listen(PORT, () => {
  console.log(`Kratos Dashboard läuft auf http://localhost:${PORT}`);
});
