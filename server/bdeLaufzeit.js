// Arbeitsgänge fertig melden, Fertigungsauftrag abschließen, weiterer Arbeitsschritt auf einer anderen Maschine und die Programmlaufzeit je Aufspannung (Fräsen).
//
// Laufzeit: Mehrere Aufspannungen bleiben EIN Arbeitsgang "Fräsen" je Maschine in Odoo. Die Zeiten stehen als interne Notizen im Verlauf des
// Fertigungsauftrags (als reiner Text: Odoo schützt Text, der über die Schnittstelle kommt, und zeigt HTML-Zeichen sonst als Buchstaben), eine Zeile je Eintrag in festem Aufbau (keine eigenen Odoo-Felder oder -Modelle, nichts muss in Odoo eingerichtet werden):
//   "Aufspannungen (DMU 40 EVO): 3 (Aurel Rama, 29.10.2026)"
//   "Laufzeit Aufspannung 2 (DMU 40 EVO): 12:00 Min:Sek für 2 Teile = 6:00 je Stück (Aurel Rama, 29.10.2026[, Programm geändert | , unverändert])"
// Die Maschine in Klammern ist der Arbeitsplatz des Fräsen-Arbeitsgangs. Aufspannung 1, 2 ... zählt je Maschine. Je Maschine und Aufspannung
// gilt die neueste Notiz. Notizen ohne Maschine (von Hand oder älter) zählen für jede Maschine, die keine eigenen hat. Wer eine Zeile so
// umschreibt, dass sie nicht mehr lesbar ist, wird einfach neu gefragt. Die Zeiterfassung (mrp.workcenter.productivity) wird hier weder gelesen
// noch geändert: die Stempelzeit des Arbeitsgangs (mrp.workorder.duration) dient nur dem Plausibilitätsvergleich.
//
// Fertig melden: mrp.workorder.button_finish, Odoo gibt den nächsten Arbeitsgang selbst frei. Beim Fräsen nur mit vollständigen Laufzeiten.
// Auftrag abschließen: mrp.production.button_mark_done, erst wenn alle Arbeitsgänge fertig sind (die QS ist der letzte).
// Weiterer Arbeitsschritt: hängt "Rüsten" und "Fräsen" einer anderen Maschine vor die QS, solange der Fertigungsauftrag nicht abgeschlossen ist.

import { m2o, parseOdoo, toOdoo, isPhone, stepOf } from "./bde.js";

const WO_FIELDS = ["name", "state", "workcenter_id", "production_id", "product_id", "qty_production", "duration", "sequence"];
const MAX_AUFSPANNUNGEN = 20;
const MAX_SECONDS = 24 * 3600;
const MAX_MINUTES = 60 * 24 * 14;
const userErr = (msg) => Object.assign(new Error(msg), { user: true });
const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const mmss = (min) => {
  const s = Math.round(min * 60);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
// Notiz-HTML aus Odoo -> reiner Text
const strip = (t) => String(t).replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");
const unescape = (t) => String(t).replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0*39;/g, "'").replace(/&amp;/g, "&");
// Zuerst die Auszeichnung entfernen, dann die maskierten Zeichen zurückwandeln und noch einmal entfernen: so sind auch Notizen lesbar, die Odoo samt
// ihrer HTML-Zeichen als Text gespeichert hat ("&lt;p&gt;&lt;b&gt;Aufspannungen ...")
const plain = (html) => strip(unescape(strip(html || "")))
  .replace(/\s+/g, " ")
  .trim();
// Der Maschinenname in der Klammer darf selbst einen Zusatz in Klammern haben, z. B. "(Fräsen (Maschine offen))"
const RE_ANZAHL = /Aufspannungen(?: \(((?:[^()]|\([^()]*\))+)\))?:\s*(\d+)/;
const RE_ZEILE = /Laufzeit Aufspannung (\d+)(?: \(((?:[^()]|\([^()]*\))+)\))?:\s*(\d+):(\d{2})(?:\D+?(\d+)\s*Teil)?/;
const RE_VON = /\(([^,)]+),/;
const FINAL = ["done", "cancel"];

// Schritt eines Arbeitsgangs (am Namen, sonst am Arbeitsplatz)
const stepOfWo = (w) => stepOf(w.name) || stepOf(m2o(w.workcenter_id)?.name);
const machineOf = (w) => m2o(w.workcenter_id)?.name || "";
// Externer Arbeitsgang (Beschichten, Eloxieren, Härten … beim Lieferanten): Arbeitsplatz "… (EXTERN)". Den stempelt niemand, deshalb
// meldet die App ihn fertig, wenn die Teile zurück sind (beim Abschließen des Auftrags).
export const isExternWo = (w) => /\bextern\b/i.test(machineOf(w));
// Name eines Arbeitsplatzes ohne Zusatz in Klammern und ohne Groß-/Kleinschreibung. Die Sammelplätze heißen in Odoo
// "Fräsen (Maschine offen)" und "Rüsten (Maschine offen)", früher FRÄSEN und RÜSTEN: Beides ist derselbe Platz ("fräsen", "rüsten").
export const baseName = (v) =>
  String(v || "")
    .trim()
    .toLowerCase()
    .replace(/\s*\([^()]*\)\s*$/, "");

export default function registerBdeLaufzeit(app, ctx) {
  const { odoo } = ctx;

  // Fräsen-Arbeitsgang finden: direkt per Nummer oder über den Fertigungsauftrag (dort der erste noch nicht erledigte, sonst der letzte)
  async function fraesenOf({ workorderId, productionId }) {
    let w = null;
    if (Number.isInteger(workorderId) && workorderId > 0) [w] = await odoo.read("mrp.workorder", "read", { ids: [workorderId], fields: WO_FIELDS });
    else if (Number.isInteger(productionId) && productionId > 0) {
      const rows = (await odoo.read("mrp.workorder", "search_read", { domain: [["production_id", "=", productionId], ["state", "!=", "cancel"]], fields: WO_FIELDS, order: "id asc", limit: 30 })).filter(
        (r) => stepOfWo(r) === "Fräsen"
      );
      w = rows.find((r) => !FINAL.includes(r.state)) || rows[rows.length - 1] || null;
    }
    if (!w) throw userErr("Arbeitsgang nicht gefunden");
    if (stepOfWo(w) !== "Fräsen") throw userErr("Laufzeiten gibt es nur beim Fräsen");
    return w;
  }

  // Alle Laufzeit-Notizen der Fertigungsaufträge lesen: Fertigungsauftrag -> Maschine -> { anzahl, rows: Map nr -> Zeile }, die neueste Notiz gilt
  async function notesOf(productionIds) {
    const out = new Map();
    if (!productionIds.length) return out;
    const msgs = await odoo.read("mail.message", "search_read", {
      domain: [["model", "=", "mrp.production"], ["res_id", "in", productionIds], ["message_type", "=", "comment"], ["body", "ilike", "Aufspannung"]],
      fields: ["res_id", "body", "date"],
      order: "id asc",
      limit: 1000,
    });
    for (const m of msgs) {
      const text = plain(m.body);
      const z = RE_ZEILE.exec(text);
      const a = z ? null : RE_ANZAHL.exec(text);
      if (!z && !(a && Number(a[2]) > 0)) continue;
      const machines = out.get(m.res_id) || new Map();
      out.set(m.res_id, machines);
      const key = baseName(z ? z[2] : a[1]);
      const entry = machines.get(key) || { anzahl: 0, rows: new Map() };
      machines.set(key, entry);
      if (z) {
        const nr = Number(z[1]);
        const minutes = round(Number(z[3]) + Number(z[4]) / 60);
        const teile = Math.max(1, Number(z[5]) || 1);
        const von = RE_VON.exec(text);
        entry.rows.set(nr, {
          id: m.id,
          nr,
          minutes,
          teile,
          perPiece: round(minutes / teile),
          who: von ? von[1].trim() : null,
          at: parseOdoo(m.date),
          geaendert: /Programm geändert/.test(text),
          uebernommen: /unverändert/.test(text) && !/Programm geändert/.test(text),
        });
      } else entry.anzahl = Number(a[2]);
    }
    return out;
  }
  const entryFor = (notes, machine) => (notes && (notes.get(baseName(machine)) || notes.get(""))) || { anzahl: 0, rows: new Map() };

  // Vorschlag bei Wiederholteilen: Zeiten des zuletzt erledigten Fräsens desselben Artikels auf derselben Maschine
  async function suggestionFor(w) {
    const pid = m2o(w.product_id)?.id;
    const wc = m2o(w.workcenter_id)?.id;
    if (!pid || !wc) return null;
    const prev = (
      await odoo.read("mrp.workorder", "search_read", { domain: [["id", "!=", w.id], ["product_id", "=", pid], ["workcenter_id", "=", wc], ["state", "=", "done"]], fields: ["production_id"], order: "id desc", limit: 15 })
    ).filter((p) => m2o(p.production_id));
    if (!prev.length) return null;
    const notes = await notesOf([...new Set(prev.map((p) => m2o(p.production_id).id))]);
    const machine = machineOf(w);
    for (const p of prev) {
      const prod = m2o(p.production_id);
      const n = entryFor(notes.get(prod.id), machine);
      if (!n.rows.size) continue;
      return {
        from: prod.name || null,
        anzahl: n.anzahl || n.rows.size,
        rows: [...n.rows.values()].map((r) => ({ nr: r.nr, minutes: r.minutes, teile: r.teile })).sort((a, b) => a.nr - b.nr),
      };
    }
    return null;
  }

  async function status(w) {
    const prod = m2o(w.production_id);
    const n = entryFor(prod ? (await notesOf([prod.id])).get(prod.id) : null, machineOf(w));
    const anzahl = n.anzahl || 0;
    const rows = [...n.rows.values()].sort((a, b) => a.nr - b.nr);
    const done = new Set(rows.map((r) => r.nr));
    const open = [];
    for (let i = 1; i <= anzahl; i++) if (!done.has(i)) open.push(i);
    const sum = round(rows.filter((r) => r.nr <= anzahl).reduce((s, r) => s + (r.perPiece || 0), 0));
    return {
      available: true,
      workorderId: w.id,
      productionId: prod ? prod.id : null,
      fa: prod ? prod.name : null,
      product: Array.isArray(w.product_id) ? String(w.product_id[1]) : null,
      machine: machineOf(w),
      state: w.state,
      qty: w.qty_production || 0,
      durationMin: w.duration || 0,
      anzahl,
      rows,
      open,
      complete: anzahl > 0 && open.length === 0,
      sumPerPiece: sum,
      suggestion: anzahl === 0 || open.length ? await suggestionFor(w) : null,
    };
  }

  // Arbeitsgänge eines Fertigungsauftrags: wie weit ist er, kann er abgeschlossen werden?
  async function productionInfo(productionId) {
    const [p] = await odoo.read("mrp.production", "read", { ids: [productionId], fields: ["name", "state", "product_id"] });
    const rows = await odoo.read("mrp.workorder", "search_read", { domain: [["production_id", "=", productionId]], fields: WO_FIELDS, order: "sequence asc, id asc", limit: 40 });
    const steps = rows
      .filter((r) => r.state !== "cancel")
      .map((r) => ({ id: r.id, step: stepOfWo(r) || r.name, machine: machineOf(r), state: r.state, sequence: r.sequence || 0, extern: isExternWo(r) }));
    const offen = steps.filter((s) => s.state !== "done");
    return {
      id: productionId,
      fa: p ? p.name : null,
      product: p && Array.isArray(p.product_id) ? String(p.product_id[1]) : null,
      state: p ? p.state : null,
      steps,
      allDone: steps.length > 0 && offen.length === 0,
      // Nur noch externe Arbeitsgänge offen: abschließen, sobald die Teile zurück sind
      externOnly: offen.length > 0 && offen.every((s) => s.extern),
    };
  }

  // Notiz im Fertigungsauftrag ablegen (nur interne Notiz, keine E-Mail)
  const postNote = (productionId, text) => odoo.write("mrp.production", "message_post", { ids: [productionId], body: text, message_type: "comment", subtype_xmlid: "mail.mt_note" });
  const today = () => new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });
  const nameOf = (id) => {
    const e = ctx.employees().get(id);
    return e ? e.name : "?";
  };

  // Alle Schreibwege: angemeldet, nicht am Handy, Bedienen freigeschaltet
  function guard(req, res) {
    const s = ctx.readSession(req);
    if (!s) {
      res.status(401).json({ error: "Bitte anmelden" });
      return null;
    }
    return s;
  }
  function guardWrite(req, res) {
    const s = guard(req, res);
    if (!s) return null;
    if (isPhone(req)) {
      res.status(403).json({ error: "Am Handy gibt es nur die Anzeige. Bitte am Tablet oder PC eintragen." });
      return null;
    }
    if (!odoo.writeEnabled) {
      res.status(403).json({ error: "Bedienen ist noch nicht freigeschaltet (BDE_WRITE)" });
      return null;
    }
    return s;
  }
  const toInt = (v) => (v == null || v === "" ? null : Number(v));
  // Nachtragen: Ist das Fräsen schon abgeschlossen (z. B. Auftrag beendet, bevor die Laufzeit eingetragen war), darf die Laufzeit noch als
  // Notiz nachgetragen werden: von der Leitung oder von dem, der auf dem Arbeitsgang gestempelt hat. Am Arbeitsgang selbst ändert sich nichts.
  async function mayBackfill(s, w) {
    if (w.state !== "done") return false;
    if (s.leitung) return true;
    return (await odoo.read("mrp.workcenter.productivity", "search_count", { domain: [["workorder_id", "=", w.id], ["employee_id", "=", s.e]] })) > 0;
  }
  const closedCheck = async (s, w, b) => {
    if (!FINAL.includes(w.state)) return false;
    if (b && b.nachtragen === true && (await mayBackfill(s, w))) return true;
    throw userErr("Das Fräsen ist schon abgeschlossen");
  };
  const readWo = async (id) => {
    if (!Number.isInteger(id) || id <= 0) throw userErr("Arbeitsgang nicht gefunden");
    const [w] = await odoo.read("mrp.workorder", "read", { ids: [id], fields: WO_FIELDS });
    if (!w) throw userErr("Arbeitsgang nicht gefunden");
    return w;
  };

  app.get("/api/bde/laufzeit", async (req, res) => {
    if (!guard(req, res)) return;
    try {
      await ctx.ensureEmployees();
      res.json(await status(await fraesenOf({ workorderId: toInt(req.query.workorderId), productionId: toInt(req.query.productionId) })));
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Eigene Arbeitsgänge der letzten 14 Tage, die gestoppt, aber noch nicht fertig gemeldet sind (Auffangnetz für Kiosk, kleines Fenster und
  // weggeklickte Fragen). Beim Fräsen steht dabei, wie viele Laufzeiten fehlen. Läuft der Arbeitsgang gerade, gehört er nicht in die Liste.
  app.get("/api/bde/offen", async (req, res) => {
    const s = guard(req, res);
    if (!s) return;
    try {
      const lines = await odoo.read("mrp.workcenter.productivity", "search_read", {
        domain: [["employee_id", "=", s.e], ["date_start", ">=", toOdoo(Date.now() - 14 * 24 * 3600 * 1000)]],
        fields: ["workorder_id", "workcenter_id", "date_end"],
        limit: 300,
      });
      const withWo = lines.filter((l) => m2o(l.workorder_id));
      const running = new Set(withWo.filter((l) => !l.date_end).map((l) => m2o(l.workorder_id).id));
      const ids = [...new Set(withWo.map((l) => m2o(l.workorder_id).id))].filter((id) => !running.has(id));
      if (!ids.length) return res.json({ items: [] });
      const wos = (await odoo.read("mrp.workorder", "read", { ids, fields: WO_FIELDS })).filter((w) => !FINAL.includes(w.state) && m2o(w.production_id) && stepOfWo(w));
      if (!wos.length) return res.json({ items: [] });
      const notes = await notesOf([...new Set(wos.map((w) => m2o(w.production_id).id))]);
      const items = wos.map((w) => {
        const step = stepOfWo(w);
        const n = step === "Fräsen" ? entryFor(notes.get(m2o(w.production_id).id), machineOf(w)) : null;
        return {
          workorderId: w.id,
          step,
          machine: machineOf(w),
          fa: m2o(w.production_id).name || null,
          productionId: m2o(w.production_id).id,
          product: Array.isArray(w.product_id) ? String(w.product_id[1]) : null,
          anzahl: n ? n.anzahl || 0 : 0,
          erfasst: n ? n.rows.size : 0,
        };
      });
      res.json({ items });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Abgeschlossenes Fräsen der letzten 30 Tage, bei dem Laufzeiten fehlen (Auftrag beendet, bevor sie eingetragen waren):
  // eigene Arbeitsgänge, für die Leitung alle. Zum Nachtragen auf Mein Arbeitsplatz.
  app.get("/api/bde/nachtragen", async (req, res) => {
    const s = guard(req, res);
    if (!s) return;
    try {
      await ctx.ensureEmployees();
      const since = toOdoo(Date.now() - 30 * 24 * 3600 * 1000);
      let ids;
      if (s.leitung) {
        const wos = await odoo.read("mrp.workorder", "search_read", { domain: [["state", "=", "done"], ["name", "ilike", "Fräs"], ["date_finished", ">=", since]], fields: ["id"], order: "id desc", limit: 300 });
        ids = wos.map((w) => w.id);
      } else {
        const lines = await odoo.read("mrp.workcenter.productivity", "search_read", { domain: [["employee_id", "=", s.e], ["date_start", ">=", since]], fields: ["workorder_id"], limit: 500 });
        ids = [...new Set(lines.map((l) => m2o(l.workorder_id)?.id).filter(Boolean))];
      }
      if (!ids.length) return res.json({ items: [] });
      const wos = (await odoo.read("mrp.workorder", "read", { ids, fields: WO_FIELDS })).filter((w) => w.state === "done" && m2o(w.production_id) && stepOfWo(w) === "Fräsen");
      if (!wos.length) return res.json({ items: [] });
      const notes = await notesOf([...new Set(wos.map((w) => m2o(w.production_id).id))]);
      const items = wos
        .map((w) => {
          const n = entryFor(notes.get(m2o(w.production_id).id), machineOf(w));
          return {
            workorderId: w.id,
            productionId: m2o(w.production_id).id,
            fa: m2o(w.production_id).name || null,
            product: Array.isArray(w.product_id) ? String(w.product_id[1]) : null,
            machine: machineOf(w),
            anzahl: n.anzahl || 0,
            erfasst: n.rows.size,
          };
        })
        .filter((i) => !i.anzahl || i.erfasst < i.anzahl)
        .sort((a, b) => String(b.fa).localeCompare(String(a.fa)));
      res.json({ items });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Anzahl der Aufspannungen festlegen (nach der Programmierung oder beim ersten Ausstempeln des Fräsens)
  app.post("/api/bde/laufzeit/anzahl", async (req, res) => {
    const s = guardWrite(req, res);
    if (!s) return;
    try {
      await ctx.ensureEmployees();
      const w = await fraesenOf({ workorderId: toInt(req.body && req.body.workorderId), productionId: toInt(req.body && req.body.productionId) });
      const late = await closedCheck(s, w, req.body);
      const n = toInt(req.body && req.body.anzahl);
      if (!Number.isInteger(n) || n < 1 || n > MAX_AUFSPANNUNGEN) throw userErr(`Die Anzahl der Aufspannungen muss zwischen 1 und ${MAX_AUFSPANNUNGEN} liegen`);
      const st = await status(w);
      const maxNr = Math.max(0, ...st.rows.map((r) => r.nr));
      if (n < maxNr) throw userErr(`Für Aufspannung ${maxNr} gibt es schon eine Laufzeit, weniger als ${maxNr} geht nicht`);
      if (!st.productionId) throw userErr("Der Arbeitsgang gehört zu keinem Fertigungsauftrag");
      if (st.anzahl !== n) await postNote(st.productionId, `Aufspannungen (${st.machine}): ${n} (${nameOf(s.e)}, ${today()}${late ? ", nachgetragen" : ""})`);
      res.json({ ok: true, ...(await status(w)) });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Laufzeit einer Aufspannung speichern (neu oder korrigieren: die neueste Notiz gilt)
  app.post("/api/bde/laufzeit/save", async (req, res) => {
    const s = guardWrite(req, res);
    if (!s) return;
    try {
      await ctx.ensureEmployees();
      const b = req.body || {};
      const w = await fraesenOf({ workorderId: toInt(b.workorderId), productionId: toInt(b.productionId) });
      const late = await closedCheck(s, w, b);
      const st = await status(w);
      const anzahl = st.anzahl;
      if (!anzahl) throw userErr("Bitte zuerst die Anzahl der Aufspannungen angeben");
      const nr = toInt(b.aufspannung);
      const sec = toInt(b.sekunden);
      const teile = b.teile == null || b.teile === "" ? 1 : toInt(b.teile);
      if (!Number.isInteger(nr) || nr < 1 || nr > anzahl) throw userErr(`Aufspannung 1 bis ${anzahl} wählen`);
      if (!Number.isInteger(sec) || sec < 1 || sec > MAX_SECONDS) throw userErr("Die Programmlaufzeit fehlt oder ist unglaubwürdig");
      if (!Number.isInteger(teile) || teile < 1 || teile > 9999) throw userErr("Teile je Aufspannung: eine ganze Zahl ab 1");
      const minutes = round(sec / 60);
      const perPiece = round(minutes / teile);

      // Plausibilität: Laufzeit je Stück (Summe) × Stückzahl darf die gestempelte Zeit des Fräsens nicht übersteigen
      const sumNew = round(st.rows.filter((r) => r.nr !== nr && r.nr <= anzahl).reduce((a, r) => a + (r.perPiece || 0), 0) + perPiece);
      const needed = sumNew * st.qty;
      if (!b.confirm && st.durationMin > 0 && st.qty > 0 && needed > st.durationMin) {
        return res.json({
          needsConfirm: true,
          warning: `Laufzeit je Stück ${mmss(sumNew)} (Min:Sek) × ${st.qty} Stück = ${Math.round(needed)} Minuten, gestempelt sind aber nur ${Math.round(st.durationMin)} Minuten. Vielleicht Minuten und Sekunden vertauscht?`,
          needed,
          stamped: st.durationMin,
        });
      }

      const geaendert = !!b.geaendert;
      const uebernommen = !!b.uebernommen && !geaendert;
      const tail = [nameOf(s.e), today(), geaendert ? "Programm geändert" : uebernommen ? "unverändert" : null, late ? "nachgetragen" : null].filter(Boolean).join(", ");
      await postNote(st.productionId, `Laufzeit Aufspannung ${nr} (${st.machine}): ${mmss(minutes)} Min:Sek für ${teile} ${teile === 1 ? "Teil" : "Teile"} = ${mmss(perPiece)} je Stück (${tail})`);
      res.json({ ok: true, ...(await status(w)) });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Arbeitsgang fertig melden. Immer: es läuft keine Zeit mehr. Beim Fräsen zusätzlich: Anzahl steht fest und jede Aufspannung hat eine Laufzeit.
  async function finishWorkorder(w) {
    if (FINAL.includes(w.state)) throw userErr("Dieser Arbeitsgang ist schon abgeschlossen");
    const step = stepOfWo(w);
    if (step === "Fräsen") {
      const st = await status(w);
      if (!st.anzahl) throw userErr("Fräsen kann erst fertig gemeldet werden, wenn die Anzahl der Aufspannungen angegeben ist");
      if (st.open.length) throw userErr(`Fräsen kann erst fertig gemeldet werden: Es fehlt die Laufzeit für Aufspannung ${st.open.join(", ")}`);
    }
    const running = await odoo.read("mrp.workcenter.productivity", "search_count", { domain: [["workorder_id", "=", w.id], ["date_end", "=", false]] });
    if (running) throw userErr(`Beim ${step || "Arbeitsgang"} läuft noch eine Zeit. Bitte zuerst beenden.`);
    await odoo.write("mrp.workorder", "button_finish", { ids: [w.id] });
    ctx.invalidate();
    const prod = m2o(w.production_id);
    return { ok: true, finished: w.id, step, production: prod ? await productionInfo(prod.id) : null };
  }

  app.post("/api/bde/fertig", async (req, res) => {
    if (!guardWrite(req, res)) return;
    try {
      await ctx.ensureEmployees();
      res.json(await finishWorkorder(await readWo(toInt(req.body && req.body.workorderId))));
    } catch (err) {
      ctx.fail(res, err);
    }
  });
  // Altname aus der ersten Fassung (nur Fräsen), gleiche Prüfungen
  app.post("/api/bde/laufzeit/finish", async (req, res) => {
    if (!guardWrite(req, res)) return;
    try {
      await ctx.ensureEmployees();
      res.json(await finishWorkorder(await fraesenOf({ workorderId: toInt(req.body && req.body.workorderId), productionId: toInt(req.body && req.body.productionId) })));
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Stand eines Fertigungsauftrags: Arbeitsgänge und ob er abgeschlossen werden kann
  app.get("/api/bde/auftrag", async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const id = toInt(req.query.productionId);
      if (!Number.isInteger(id) || id <= 0) throw userErr("Fertigungsauftrag nicht gefunden");
      res.json(await productionInfo(id));
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Aufträge bei externer Bearbeitung: alles Eigene ist fertig, offen sind nur noch externe Arbeitsgänge. Liste auf Mein Arbeitsplatz, damit
  // jemand den Auftrag abschließt, sobald die Teile zurück sind (sonst bleibt er offen und die Lieferung wartet).
  app.get("/api/bde/extern", async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const wos = await odoo.read("mrp.workorder", "search_read", {
        domain: [["state", "not in", ["done", "cancel"]], ["workcenter_id.name", "ilike", "extern"], ["production_id.state", "not in", ["done", "cancel", "draft"]]],
        fields: ["production_id", "workcenter_id"],
        limit: 200,
      });
      const ids = [...new Set(wos.filter((w) => isExternWo(w)).map((w) => m2o(w.production_id)?.id).filter(Boolean))].slice(0, 60);
      const items = [];
      for (const id of ids) {
        const info = await productionInfo(id);
        if (!info.externOnly || ["done", "cancel"].includes(info.state)) continue;
        const ext = info.steps.filter((x) => x.state !== "done");
        items.push({ productionId: id, fa: info.fa, product: info.product, extern: ext.map((x) => x.machine || x.step) });
      }
      items.sort((a, b) => String(a.fa).localeCompare(String(b.fa)));
      res.json({ items });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Fertigungsauftrag abschließen ("Alles produzieren", "Als erledigt markieren"): bucht in Odoo Material und fertiges Teil. Nur wenn alle
  // Arbeitsgänge fertig sind. Fragt Odoo etwas zurück (Mengenabweichung, Restmenge ...), bleibt der Auftrag offen und die App sagt, dass es in Odoo zu klären ist.
  // externZurueck: Die Teile sind von der externen Bearbeitung zurück. Dann meldet die App die offenen externen Arbeitsgänge zuerst fertig
  // (nur wenn sonst alles fertig ist und auf ihnen keine Zeit läuft) und schließt danach ab.
  app.post("/api/bde/auftrag/abschliessen", async (req, res) => {
    const s = guardWrite(req, res);
    if (!s) return;
    try {
      await ctx.ensureEmployees();
      const id = toInt(req.body && req.body.productionId);
      if (!Number.isInteger(id) || id <= 0) throw userErr("Fertigungsauftrag nicht gefunden");
      let info = await productionInfo(id);
      if (["done", "cancel"].includes(info.state)) throw userErr("Der Fertigungsauftrag ist schon abgeschlossen");
      const label = (x) => (x.machine && (x.step === "Fräsen" || x.extern) ? `${x.step} (${x.machine})` : x.step);
      if ((req.body || {}).externZurueck === true && info.externOnly) {
        const ext = info.steps.filter((x) => x.state !== "done");
        const running = await odoo.read("mrp.workcenter.productivity", "search_count", { domain: [["workorder_id", "in", ext.map((x) => x.id)], ["date_end", "=", false]] });
        if (running) throw userErr("Auf dem externen Arbeitsgang läuft noch eine Zeit. Bitte zuerst beenden.");
        for (const x of ext) await odoo.write("mrp.workorder", "button_finish", { ids: [x.id] });
        await postNote(id, `Von externer Bearbeitung zurück: ${ext.map(label).join(", ")} fertig gemeldet über die Produktions-App (${nameOf(s.e)}, ${today()})`).catch(() => {});
        ctx.invalidate();
        info = await productionInfo(id);
      }
      const offen = info.steps.filter((x) => x.state !== "done");
      if (offen.length) throw userErr(`Erst müssen alle Arbeitsgänge fertig sein. Offen: ${offen.map(label).join(", ")}`);
      const [p] = await odoo.read("mrp.production", "read", { ids: [id], fields: ["product_qty", "qty_producing"] });
      if (p && p.product_qty > 0 && p.qty_producing !== p.product_qty) await odoo.write("mrp.production", "write", { ids: [id], vals: { qty_producing: p.product_qty } });
      const result = await odoo.write("mrp.production", "button_mark_done", { ids: [id] });
      ctx.invalidate();
      const after = await productionInfo(id);
      if (after.state !== "done") {
        const wizard = result && typeof result === "object" && result.res_model ? String(result.res_model) : null;
        throw userErr(`Odoo hat den Auftrag noch nicht abgeschlossen${wizard ? " und fragt etwas zurück" : ""}. Bitte ${info.fa || "den Auftrag"} in Odoo öffnen und dort abschließen.`);
      }
      await postNote(id, `Fertigungsauftrag abgeschlossen über die Produktions-App (${nameOf(s.e)}, ${today()})`).catch(() => {});
      res.json({ ok: true, ...after });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Maschinen für einen weiteren Arbeitsschritt: Arbeitsplätze, zu denen es einen passenden "… Rüsten"-Arbeitsplatz gibt (und die Sammelplätze FRÄSEN / RÜSTEN)
  async function machinePairs() {
    const wcs = await odoo.read("mrp.workcenter", "search_read", { domain: [], fields: ["name"], limit: 100 });
    const byName = new Map(wcs.map((c) => [baseName(c.name), c]));
    const pairs = [];
    for (const c of wcs) {
      const n = baseName(c.name);
      if (n.endsWith(" rüsten") || n === "rüsten") continue;
      const r = byName.get(`${n} rüsten`) || (n === "fräsen" ? byName.get("rüsten") : null);
      if (r) pairs.push({ id: c.id, name: c.name, ruestenId: r.id, ruestenName: r.name });
    }
    return pairs;
  }

  app.get("/api/bde/schritt", async (req, res) => {
    if (!guard(req, res)) return;
    try {
      const id = toInt(req.query.productionId);
      if (!Number.isInteger(id) || id <= 0) throw userErr("Fertigungsauftrag nicht gefunden");
      res.json({ production: await productionInfo(id), machines: await machinePairs() });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  const mins = (v) => {
    if (v == null || v === "") return 0;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > MAX_MINUTES) throw userErr("Die geplante Zeit ist unglaubwürdig");
    return Math.round(n);
  };

  // Weiterer Arbeitsschritt: "Rüsten" und "Fräsen" der gewählten Maschine an den Fertigungsauftrag hängen, vor die QS (die bleibt der letzte Schritt und wartet auch auf das neue Fräsen)
  async function addStep(id, machine, ruestenMin, fraesenMin, who) {
    const info = await productionInfo(id);
    if (["done", "cancel"].includes(info.state)) throw userErr("Der Fertigungsauftrag ist schon abgeschlossen");
    const rows = await odoo.read("mrp.workorder", "search_read", { domain: [["production_id", "=", id], ["state", "!=", "cancel"]], fields: WO_FIELDS, order: "sequence asc, id asc", limit: 40 });
    const qs = rows.filter((r) => stepOfWo(r) === "QS").pop() || null;
    const before = rows.filter((r) => !qs || r.id !== qs.id);
    if (!before.length) throw userErr("Dieser Fertigungsauftrag hat noch keine Arbeitsgänge, an die ein weiterer Arbeitsschritt anschließen kann");
    const last = before[before.length - 1];
    const seq = Math.max(...before.map((r) => r.sequence || 0)) + 1;
    const [ruestenId] = await odoo.write("mrp.workorder", "create", {
      vals_list: [{ name: "Rüsten", workcenter_id: machine.ruestenId, production_id: id, sequence: seq, duration_expected: ruestenMin, blocked_by_workorder_ids: [[4, last.id]] }],
    });
    const [fraesenId] = await odoo.write("mrp.workorder", "create", {
      vals_list: [{ name: "Fräsen", workcenter_id: machine.id, production_id: id, sequence: seq + 1, duration_expected: fraesenMin, blocked_by_workorder_ids: [[4, ruestenId]] }],
    });
    if (qs) await odoo.write("mrp.workorder", "write", { ids: [qs.id], vals: { sequence: seq + 2, blocked_by_workorder_ids: [[4, fraesenId]] } });
    await postNote(id, `Weiterer Arbeitsschritt auf ${machine.name} angelegt: Rüsten und Fräsen (${who}, ${today()})`).catch(() => {});
    ctx.invalidate();
    return { ruestenId, fraesenId };
  }

  app.post("/api/bde/schritt", async (req, res) => {
    const s = guardWrite(req, res);
    if (!s) return;
    try {
      await ctx.ensureEmployees();
      const b = req.body || {};
      const id = toInt(b.productionId);
      if (!Number.isInteger(id) || id <= 0) throw userErr("Fertigungsauftrag nicht gefunden");
      const ruestenMin = mins(b.ruestenMin);
      const fraesenMin = mins(b.fraesenMin);
      const machine = (await machinePairs()).find((m) => m.id === toInt(b.machineId));
      if (!machine) throw userErr("Diese Maschine gibt es für einen weiteren Arbeitsschritt nicht");
      const made = await addStep(id, machine, ruestenMin, fraesenMin, nameOf(s.e));
      res.json({ ok: true, machine: machine.name, ...made, production: await productionInfo(id) });
    } catch (err) {
      ctx.fail(res, err);
    }
  });

  // Aus der Planung (Dashboard, Arbeitsgänge einer Position): je Arbeitsgang eine Maschine und Stunden. Der erste Arbeitsgang gehört zum Fräsen, das der
  // Fertigungsauftrag schon hat. Für jeden weiteren, den es in Odoo auf dieser Maschine noch nicht gibt, werden Rüsten und Fräsen vor der QS angelegt.
  // Fehlt für eine Maschine der Arbeitsplatz in Odoo, wird nichts angelegt und die App sagt, welcher fehlt.
  const PLAN_MACHINES = { dmu40: "DMU 40 EVO", dmu50: "DMU 50", m1: "DMG M1", h800u: "POS H 800 U" };

  // Karte in der Planung auf eine andere Maschine gezogen: Rüsten und Fräsen des Fertigungsauftrags in Odoo auf die neue Maschine umstellen, damit
  // Stempeln, Zeiten, Kosten und Ampel zur Karte passen. Nur wenn noch nichts begonnen hat (nicht gestartet, keine Zeit, nicht fertig, Rüsten und
  // Fräsen). Gibt es mehrere offene Fräsen, wird das auf der bisherigen Maschine umgestellt; ist es nicht eindeutig, bleibt Odoo unverändert.
  // Ergebnis: { status: umgestellt | passt | begonnen | mehrdeutig | fehlt | aus | nichts, text }
  const UNSTARTED = ["blocked", "pending", "waiting", "ready"];
  const lc = (v) => String(v || "").trim().toLowerCase();
  const started = (w) => !UNSTARTED.includes(w.state) || (w.duration || 0) > 0;
  // keep: Maschinen der anderen Karten desselben Fertigungsauftrags (in Arbeitsgänge aufgeteilt). Deren Fräsen gehört zum anderen Arbeitsgang
  // und wird nie umgestellt; übrig bleibt meist der Platzhalter „Fräsen (Maschine offen)“ aus der Musterstückliste.
  async function moveMachine(productionId, fromKey, toKey, { ganz = false, keep = [] } = {}) {
    const target = PLAN_MACHINES[toKey];
    if (!target || !Number.isInteger(productionId) || productionId <= 0) return { status: "nichts", text: "" };
    if (!odoo.writeEnabled) return { status: "aus", text: "Bedienen ist nicht freigeschaltet, in Odoo wurde nichts geändert" };
    const pair = (await machinePairs()).find((p) => lc(p.name) === lc(target));
    if (!pair) return { status: "fehlt", text: `In Odoo fehlt der Arbeitsplatz „${target}“ samt „… Rüsten“, dort wurde nichts geändert` };
    const rows = await odoo.read("mrp.workorder", "search_read", { domain: [["production_id", "=", productionId], ["state", "!=", "cancel"]], fields: WO_FIELDS, order: "sequence asc, id asc", limit: 40 });
    const open = rows.filter((w) => !FINAL.includes(w.state));
    const fraesen = open.filter((w) => stepOfWo(w) === "Fräsen");
    if (!fraesen.length) return { status: "nichts", text: "" };
    const fromName = PLAN_MACHINES[fromKey] || null;
    const keepNames = new Set(keep.map((k) => PLAN_MACHINES[k]).filter((n) => n && lc(n) !== lc(target)).map(lc));
    const own = keepNames.size ? fraesen.filter((w) => !keepNames.has(lc(machineOf(w)))) : fraesen;
    if (!own.length) return { status: "nichts", text: "" };
    if (own.some((w) => lc(machineOf(w)) === lc(pair.name))) return { status: "passt", text: "" };
    let cands = own;
    if (cands.length > 1) cands = own.filter((w) => (fromName && lc(machineOf(w)) === lc(fromName)) || baseName(machineOf(w)) === "fräsen");
    // Steht die Karte für den ganzen Auftrag (nicht in Arbeitsgänge aufgeteilt) und liegen alle offenen Fräsen auf demselben Platz
    // (z. B. zweimal „Fräsen (Maschine offen)“ aus der Musterstückliste), werden sie zusammen umgestellt, jedes mit seinem Rüsten.
    if (cands.length > 1 && ganz && new Set(fraesen.map((w) => lc(machineOf(w)))).size === 1) return moveAll(productionId, open, fraesen, pair);
    if (cands.length !== 1)
      return {
        status: "mehrdeutig",
        text: `Der Auftrag hat mehrere offene Fräsen in Odoo (${own.map(machineOf).join(", ")}) und es ist nicht eindeutig, welches zu dieser Karte gehört. Dort wurde nichts geändert, bitte im Arbeitsplan prüfen`,
      };
    const f = cands[0];
    const fromCenter = machineOf(f);
    if (lc(fromCenter) === lc(pair.name)) return { status: "passt", text: "" };
    const expected = baseName(fromCenter) === "fräsen" ? "rüsten" : `${lc(fromCenter)} rüsten`;
    const r =
      open
        .filter((w) => stepOfWo(w) === "Rüsten" && w.id !== f.id && (w.sequence || 0) <= (f.sequence || 0) && baseName(machineOf(w)) === expected)
        .sort((a, b) => (b.sequence || 0) - (a.sequence || 0))[0] || null;
    const [prod] = await odoo.read("mrp.production", "read", { ids: [productionId], fields: ["name"] });
    const fa = prod ? prod.name : null;
    if (started(f) || (r && started(r))) return { status: "begonnen", fa, text: `${fa || "Der Auftrag"} hat in Odoo schon begonnen (Rüsten oder Fräsen läuft oder hat Zeit), deshalb bleibt er dort auf ${fromCenter}` };
    await odoo.write("mrp.workorder", "write", { ids: [f.id], vals: { workcenter_id: pair.id } });
    if (r) await odoo.write("mrp.workorder", "write", { ids: [r.id], vals: { workcenter_id: pair.ruestenId } });
    await postNote(productionId, `Maschine in der Planung geändert: ${r ? "Rüsten und Fräsen" : "Fräsen"} in Odoo von ${fromCenter} auf ${pair.name} umgestellt (Planung, ${today()})`).catch(() => {});
    ctx.invalidate();
    return { status: "umgestellt", fa, text: `${fa || "Der Auftrag"}: in Odoo von ${fromCenter} auf ${pair.name} umgestellt` };
  }
  async function moveAll(productionId, open, fraesen, pair) {
    const fromCenter = machineOf(fraesen[0]);
    if (lc(fromCenter) === lc(pair.name)) return { status: "passt", text: "" };
    const expected = baseName(fromCenter) === "fräsen" ? "rüsten" : `${lc(fromCenter)} rüsten`;
    const ruesten = open.filter((w) => stepOfWo(w) === "Rüsten" && baseName(machineOf(w)) === expected);
    const [prod] = await odoo.read("mrp.production", "read", { ids: [productionId], fields: ["name"] });
    const fa = prod ? prod.name : null;
    if (fraesen.some(started) || ruesten.some(started)) return { status: "begonnen", fa, text: `${fa || "Der Auftrag"} hat in Odoo schon begonnen, deshalb bleibt er dort auf ${fromCenter}` };
    await odoo.write("mrp.workorder", "write", { ids: fraesen.map((w) => w.id), vals: { workcenter_id: pair.id } });
    if (ruesten.length) await odoo.write("mrp.workorder", "write", { ids: ruesten.map((w) => w.id), vals: { workcenter_id: pair.ruestenId } });
    await postNote(productionId, `Maschine in der Planung geändert: ${fraesen.length} × Fräsen${ruesten.length ? ` und ${ruesten.length} × Rüsten` : ""} in Odoo von ${fromCenter} auf ${pair.name} umgestellt (Planung, ${today()})`).catch(() => {});
    ctx.invalidate();
    return { status: "umgestellt", fa, text: `${fa || "Der Auftrag"}: ${fraesen.length} Fräsen in Odoo von ${fromCenter} auf ${pair.name} umgestellt` };
  }
  app.locals.odooMaschine = async (productionId, fromKey, toKey, opts) => {
    try {
      return await moveMachine(productionId, fromKey, toKey, opts);
    } catch (err) {
      return { status: "fehler", text: `In Odoo konnte die Maschine nicht umgestellt werden: ${err.message}` };
    }
  };

  // Arbeitspläne mehrerer Fertigungsaufträge (Arbeitsvorbereitung, Planung): Reihenfolge, Maschine, Status und Zeiten so wie in Odoo
  app.get("/api/planung/arbeitsplaene", async (req, res) => {
    try {
      const ids = [...new Set(String(req.query.ids || "").split(",").map((x) => toInt(x)).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 80);
      const plans = {};
      if (ids.length) {
        const rows = await odoo.read("mrp.workorder", "search_read", {
          domain: [["production_id", "in", ids], ["state", "!=", "cancel"]],
          fields: [...WO_FIELDS, "duration_expected"],
          order: "sequence asc, id asc",
          limit: 600,
        });
        for (const w of rows) {
          const pid = m2o(w.production_id)?.id;
          if (!pid) continue;
          (plans[pid] = plans[pid] || []).push({
            id: w.id,
            step: stepOfWo(w) || w.name,
            name: w.name,
            machine: machineOf(w),
            state: w.state,
            sequence: w.sequence || 0,
            expectedMin: Math.round(w.duration_expected || 0),
            durationMin: Math.round(w.duration || 0),
          });
        }
      }
      res.json({ plans, odooUrl: odoo.url || null });
    } catch (err) {
      ctx.fail(res, err);
    }
  });
  app.post("/api/planung/odoo-schritte", async (req, res) => {
    try {
      if (!odoo.writeEnabled) throw Object.assign(new Error("Bedienen ist noch nicht freigeschaltet (BDE_WRITE), in Odoo wurde nichts angelegt"), { forbidden: true });
      const b = req.body || {};
      const id = toInt(b.productionId);
      if (!Number.isInteger(id) || id <= 0) throw userErr("Der Auftrag hat keine Verbindung zu einem Odoo-Fertigungsauftrag");
      const ags = Array.isArray(b.ags) ? b.ags : [];
      if (ags.length < 2 || ags.length > 6) throw userErr("Mindestens 2, höchstens 6 Arbeitsgänge");
      const pairs = await machinePairs();
      const plan = ags.map((a) => {
        const name = PLAN_MACHINES[a && a.machine];
        const pair = name && pairs.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
        if (!pair) throw userErr(`In Odoo fehlt der Arbeitsplatz „${name || String(a && a.machine)}“ samt „… Rüsten“. Bitte dort anlegen, dann klappt es. Es wurde nichts angelegt.`);
        return { pair, fraesenMin: mins(Number(a.hours) * 60) };
      });
      const rows = await odoo.read("mrp.workorder", "search_read", { domain: [["production_id", "=", id], ["state", "!=", "cancel"]], fields: WO_FIELDS, order: "sequence asc, id asc", limit: 40 });
      const claimed = new Set();
      const created = [];
      for (let i = 0; i < plan.length; i++) {
        const { pair, fraesenMin } = plan[i];
        const fraesen = rows.filter((w) => stepOfWo(w) === "Fräsen" && !claimed.has(w.id));
        const mine = fraesen.find((w) => machineOf(w).trim().toLowerCase() === pair.name.trim().toLowerCase()) || (i === 0 ? fraesen.find((w) => baseName(machineOf(w)) === "fräsen") : null);
        if (mine) {
          claimed.add(mine.id);
          continue;
        }
        const made = await addStep(id, pair, 0, fraesenMin, "Arbeitsvorbereitung");
        claimed.add(made.fraesenId);
        created.push({ machine: pair.name, ...made });
      }
      res.json({ ok: true, created, reused: plan.length - created.length });
    } catch (err) {
      ctx.fail(res, err);
    }
  });
}
