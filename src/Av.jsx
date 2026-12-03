import React, { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { addDays, daysBetween, fmtShort, MACHINES } from "./lib.js";
import { AV_ITEMS, isNewAv, AV_STATUS, avCycle, avDone, avState, avSummary, QS_ITEMS, qsArtikelUrl } from "./avLib.js";
import { AppTile, Ico, Thumb, partImg, useToast } from "./ui.jsx";
import { ODOO_URL } from "./planLogic.js";
import BomHinweis from "./BomHinweis.jsx";
import Vollstaendig from "./Vollstaendig.jsx";
import Terminverlauf from "./Terminverlauf.jsx";
import FehlerMelden from "./FehlerMelden.jsx";
import { HilfeKnopf, SucheKnopf } from "./Bedienhilfe.jsx";
import AvAktionen from "./AvAktionen.jsx";
import { AvPaket, useFreigaben, aenderungen } from "./Freigaben.jsx";
import { ArbeitsplanKette, ArbeitsplanPanel } from "./Arbeitsplan.jsx";
import { ODOO_CENTER, deviation, fixInOdoo, keepOf, useArbeitsplaene } from "./arbeitsplan.js";

// Zeichnung und 3D-Modell werden erst geladen, wenn eine Zeile aufgeklappt wird (three.js ist groß)
const FileThumbs = lazy(() => import("./PartDocs.jsx").then((m) => ({ default: m.FileThumbs })));

const LANE_IDS = ["qs", "extern_fert", "extern", "versand"];
const groupKey = (o) => o.source || o.order_no || `#${o.id}`;
const posNo = (o) => (o.order_no || "ohne Nummer") + (o.part_label ? ` · ${o.part_label}` : "");
const FILTERS = [
  ["offen", "Es fehlt etwas"],
  ["bald", "Startet in 7 Tagen"],
  ["alle", "Alle offenen"],
];
// Geplante Funktionen der Arbeitsvorbereitung, im Feld schon sichtbar, aber noch nicht verfügbar
const SOON = [
  ["In Mastercam öffnen", "Das 3D-Modell (STEP) direkt in Mastercam starten"],
  ["Werkzeugliste", "Werkzeuge aus dem NC-Programm auslesen und mit dem Lager abgleichen"],
  ["NC-Programm ablegen", "Programm zur Position speichern und Stand nachverfolgen"],
  ["Laufkarte drucken", "Laufkarte mit Zeichnung, Arbeitsgängen und QR-Code"],
];
const CLS = { bereit: "bereit", in_arbeit: "arbeit", offen: "offen", entfaellt: "nein" };
const store = (k, v) => {
  try {
    if (v === undefined) return window.localStorage.getItem(k);
    window.localStorage.setItem(k, v);
  } catch {
    /* ohne Speicher gilt die Standardansicht */
  }
  return null;
};

// Aufgeklapptes Fenster einer Position: links Zeichnung und 3D-Modell als Vorschau (Klick = groß), rechts Plan und Checkliste
function AvPanel({ avStdOf = () => null, r, checks, orders, onSet, onBulk, people, repeatSrc, onApplyRepeat, leadDays, today, openPlanning, matText, ap, onReload }) {
  const { o, sum, plan, muss } = r;
  const ids = orders.filter((x) => !x.done && !LANE_IDS.includes(x.machine) && groupKey(x) === groupKey(o)).map((x) => x.id);
  const late = !sum.ready && muss && muss < today;
  return (
    <div className="avp">
      <div className="avp-files">
        {o.odoo_id ? (
          <Suspense fallback={<div className="fthumbs-msg">Wird geladen …</div>}>
            <FileThumbs o={o} />
          </Suspense>
        ) : (
          <div className="fthumbs-msg">Keine Verbindung zu Odoo: keine Zeichnung und kein Modell.</div>
        )}
      </div>
      <div className="avp-main">
        <div className="avp-top">
          <div className="avp-title">
            <b>{o.product || posNo(o)}</b>
            {o.quantity != null && <span>{o.quantity} Stück</span>}
          </div>
          <div className="actions">
            {o.odoo_id && (
              <a className="btn odoo" href={ODOO_URL + "/" + o.odoo_id} target="_blank" rel="noopener noreferrer">
                In Odoo öffnen <Ico n="ext" s={15} />
              </a>
            )}
            <a className="btn" href={qsArtikelUrl(o, "pruefplan")} target="qs" rel="noopener" title="Prüfplan zur Zeichnung in QS anlegen oder öffnen">
              Prüfplan in QS <Ico n="ext" s={15} />
            </a>
            <a className="btn" href={qsArtikelUrl(o, "empb")} target="qs" rel="noopener" title="Erstmusterprüfbericht (EMPB) in QS erstellen oder öffnen">
              EMPB in QS <Ico n="ext" s={15} />
            </a>
            <button type="button" className="btn" onClick={() => openPlanning(o.id)} title="Stunden, Liefertermin und Start frühestens bearbeitest du in der Planung">
              In der Planung öffnen
            </button>
            <FehlerMelden o={o} small={false} />
          </div>
        </div>
        <div className="avp-facts">
          <div>
            <small>Auftrag</small>
            <b>{o.source || o.order_no || "–"}</b>
          </div>
          <div>
            <small>Position</small>
            <b>{posNo(o)}</b>
          </div>
          <div>
            <small>Planung</small>
            <b>{plan ? plan.machine + " · ab " + fmtShort(plan.start) : "nicht eingeplant"}</b>
          </div>
          <div>
            <small>Muss bis</small>
            <b style={{ color: sum.ready ? "var(--ok)" : late ? "var(--bad)" : undefined }}>
              {sum.ready ? "bereit" : muss ? fmtShort(muss) + (late ? " · überfällig" : "") : "–"}
            </b>
          </div>
          <div>
            <small>Liefertermin</small>
            <b style={{ color: o.due && o.due < today ? "var(--bad)" : undefined }}>{o.due ? fmtShort(o.due) : "–"}</b>
          </div>
        </div>
        <AvPaket orderId={o.id} onChanged={onReload} />
        {o.odoo_id && <AvAktionen orderId={o.id} onChanged={onReload} />}
        {repeatSrc && (
          <div className="note" style={{ margin: "10px 0 0" }}>
            <b>Wiederholteil:</b> Das gleiche Teil wurde schon als {posNo(repeatSrc)} vorbereitet. Programm, Werkzeuge, Spannmittel, Prüfplan und EMPB samt Zuständigem können übernommen werden.
            <div className="actions" style={{ marginTop: 8 }}>
              <button type="button" className="btn sm primary" onClick={() => onApplyRepeat(o, repeatSrc)}>
                AV-Stand übernehmen
              </button>
            </div>
          </div>
        )}
        <div className="avp-soon" aria-label="Weitere Funktionen, noch nicht verfügbar">
          {SOON.map(([label, hint]) => (
            <button key={label} type="button" className="btn sm" disabled title={hint + " – noch nicht verfügbar"}>
              {label}
              <em>bald</em>
            </button>
          ))}
        </div>
        <div className="avp-list">
          {AV_ITEMS.map((item) => {
            const st = avState(checks, o.id, item.id);
            return (
              <div className="avrow" key={item.id}>
                <div className="top">
                  <b style={{ fontWeight: 600 }}>
                    <AppTile id={item.id} size={30} />
                    {item.label}
                  </b>
                  <div className="seg" role="group" aria-label={item.label}>
                    {AV_STATUS.map((s) => (
                      <button key={s.id} type="button" className={st.status === s.id ? "on" : ""} onClick={() => onSet(o.id, item.id, { status: s.id })}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
                {st.status !== "entfaellt" && (
                  <div className="sub">
                    <input type="date" value={st.due || ""} onChange={(ev) => onSet(o.id, item.id, { due: ev.target.value || null })} aria-label={item.label + (st.status === "bereit" ? " bereit seit" : " bereit am")} title={st.status === "bereit" ? "bereit seit" : "bereit am"} />
                    <select title="Wer kümmert sich darum?" aria-label={item.label + " zuständig"} value={st.assignee || ""} onChange={(ev) => onSet(o.id, item.id, { assignee: ev.target.value || null })} style={{ flex: "0 1 150px" }}>
                      <option value="">{avStdOf(o, item.id) ? `Standard: ${avStdOf(o, item.id)}` : "Zuständig: –"}</option>
                      {people.concat(st.assignee && !people.includes(st.assignee) ? [st.assignee] : []).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                    {st.assignee && st.hint && (
                      <small className={`avp-seen${st.seen_at ? " ok" : ""}`} title={st.seen_at ? `${st.assignee} hat es unter „Mein Arbeitsplatz“ gesehen` : `${st.assignee} hat es noch nicht gesehen (steht unter „Mein Arbeitsplatz“)`}>
                        {st.seen_at ? "gesehen" : "noch nicht gesehen"}
                      </small>
                    )}
                    <input type="text" maxLength={500} placeholder={item.hint} value={st.note} onChange={(ev) => onSet(o.id, item.id, { note: ev.target.value })} />
                    {ids.length > 1 && (
                      <button type="button" className="btn sm" title="Status und Termin dieses Punkts für alle Positionen des Auftrags übernehmen" onClick={() => onBulk(ids, item.id, { status: st.status, due: st.due, assignee: st.assignee || null })}>
                        Für alle {ids.length}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {o.component_status && <div className="avp-odoo">Materialstatus laut Odoo: {o.component_status}</div>}
          {o.material_info && <div className="avp-odoo">Einkauf: {o.material_info}{o.material_date ? " (die Planung startet frühestens danach, außer hier steht bereit oder ein eigenes Datum)" : /noch nicht bestellt/.test(o.material_info) ? " – schon woanders bestellt? Dann hier „in Arbeit“ mit Datum oder „bereit“ eintragen, das zählt für die Planung" : ""}</div>}
          {(o.odoo_hours > 0 || o.odoo_machine) && (
            <div className="avp-odoo">
              Fräsen laut Odoo: {[o.odoo_machine && (MACHINES.find((m) => m.id === o.odoo_machine) || {}).short, o.odoo_hours > 0 && `${String(o.odoo_hours).replace(".", ",")} h`].filter(Boolean).join(", ")}
            </div>
          )}
          <Terminverlauf o={o} />
          {o.odoo_draft && <div className="avp-odoo">Fertigungsauftrag in Odoo: noch im Entwurf (nicht freigegeben). Stückliste und Material in Odoo prüfen, danach den Fertigungsauftrag dort bestätigen</div>}
          {o.odoo_bom === "muster" && <div className="avp-odoo">Stückliste in Odoo: nur Musterwerte (Referenz MUSTER), Maschine und Zeit noch nicht geprüft</div>}
          {o.odoo_bom === "none" && <div className="avp-odoo">Stückliste in Odoo: fehlt, damit gibt es keine Arbeitsgänge</div>}
          {o.odoo_bom === "leer" && <div className="avp-odoo">Stückliste in Odoo: ohne Arbeitsgänge</div>}
          {ap && <ArbeitsplanPanel order={o} steps={ap.plans[o.odoo_id]} keep={keepOf(orders, o)} loaded={ap.loaded} error={ap.error} onFixed={ap.reload} />}
        </div>
      </div>
    </div>
  );
}

// Arbeitsvorbereitung: Welche Positionen sind bereit für die Fertigung und was fehlt noch?
// orders = alle Positionen, checks = Map (Position|Punkt -> { status, due, note, assignee }),
// planStart = Map (Position -> { machine, start }) für eingeplante Positionen,
// leadDays = Vorlauf: So viele Tage vor dem Start auf der Maschine muss alles bereit sein ("Muss bis").
export default function AvView({ avStdOf = () => null, orders, checks, planStart, today, onSet, onBulk, selectedId, onOpen, filter, setFilter, leadDays, repeatOf, people, onApplyRepeat, openPlanning, focusId, onFocusDone, onReload }) {
  const toast = useToast();
  // Arbeitspläne aller offenen Positionen aus Odoo (Reihenfolge, Maschine, Status); Abweichung zur Karte wird markiert
  const openIds = useMemo(() => orders.filter((x) => !x.done && x.odoo_id && !LANE_IDS.includes(x.machine)).map((x) => x.odoo_id), [orders]);
  const ap = useArbeitsplaene(openIds);
  const devOf = (x) => deviation(ap.plans[x.odoo_id], x.machine, keepOf(orders, x));
  const deviations = useMemo(() => orders.filter((x) => !x.done && x.odoo_id && devOf(x)), [orders, ap.plans]); // eslint-disable-line react-hooks/exhaustive-deps
  const fixable = deviations.filter((x) => devOf(x).canFix);
  const placeholders = deviations.filter((x) => devOf(x).placeholder).length;
  const [fixing, setFixing] = useState(false);
  async function fixAll() {
    setFixing(true);
    let ok = 0;
    const problems = [];
    for (const x of fixable) {
      const name = x.odoo_ref || posNo(x);
      try {
        const r = await fixInOdoo(x.id, devOf(x).fromId);
        if (r.status === "umgestellt") ok++;
        else if (r.status !== "passt") problems.push(`${name}: ${r.text || "nicht umgestellt"}`);
      } catch (err) {
        problems.push(`${name}: ${err.message}`);
      }
    }
    await ap.reload();
    setFixing(false);
    // Bei Problemen den Grund je Auftrag nennen, damit man weiß, was im Arbeitsplan zu prüfen ist
    toast(`${ok} Arbeitspläne in Odoo umgestellt${problems.length ? `. Nicht möglich bei ${problems.join(" · ")}` : ""}`);
  }
  const [query, setQuery] = useState("");
  // Vorschläge der KI je Position (AV-Pakete), für das Zeichen in der Zeile
  const [fgData] = useFreigaben("av");
  const vorschlag = new Map(((fgData && fgData.items) || []).filter((x) => x.art === "av").map((x) => [x.daten.orderId, x]));
  const [popKey, setPopKey] = useState(null);
  const [hoverOrder, setHoverOrder] = useState(null); // Auftrag, über dessen Zeile die Maus steht
  const [pinOrder, setPinOrder] = useState(null); // Auftrag der zuletzt aufgeklappten Zeile (bleibt umrandet)
  const [open, setOpen] = useState(() => new Set()); // aufgeklappte Zeilen (Zeichnung und 3D-Modell)
  const toggleOpen = (id) =>
    setOpen((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const [view, setViewState] = useState(() => (store("kratos-av-view") === "auftrag" ? "auftrag" : "dring"));
  const [person, setPersonState] = useState(() => store("kratos-av-person") || "");
  // Von der Planung hierher gesprungen oder im Hinweis angeklickt: Filter lösen, Position aufklappen und ins Bild holen
  const [jump, setJump] = useState(null); // { id, n }: n, damit ein zweiter Klick auf dieselbe Position wieder springt
  const target = focusId != null ? focusId : jump && jump.id;
  useEffect(() => {
    if (target == null) return;
    setQuery("");
    setPersonState("");
    setFilter("alle");
    setOpen((prev) => new Set(prev).add(target));
    const t = setTimeout(() => {
      const el = document.querySelector(`[data-avrow="${target}"]`);
      if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
      if (focusId != null && onFocusDone) onFocusDone();
    }, 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, jump]);
  const setView = (v) => {
    setViewState(v);
    store("kratos-av-view", v);
  };
  const setPerson = (v) => {
    setPersonState(v);
    store("kratos-av-person", v);
  };

  // Positionen, die offen und nicht an einem Ort (QS, Extern) liegen
  const all = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders
      .filter((o) => !o.done && !LANE_IDS.includes(o.machine))
      .map((o) => {
        const sum = avSummary(checks, o.id);
        const plan = planStart.get(o.id) || null;
        const muss = plan ? addDays(plan.start, -leadDays) : null;
        return { o, sum, plan, muss, late: !sum.ready && muss && muss < today ? daysBetween(muss, today) : 0 };
      })
      .filter(({ o }) => !q || `${o.order_no} ${o.source || ""} ${o.product || ""} ${o.customer || ""}`.toLowerCase().includes(q));
  }, [orders, checks, planStart, query, leadDays, today]);
  const perOrder = useMemo(() => {
    const m = new Map();
    all.forEach((r) => m.set(groupKey(r.o), (m.get(groupKey(r.o)) || 0) + 1));
    return m;
  }, [all]);
  const mine = (r) => {
    if (!person) return true;
    return AV_ITEMS.some((it) => {
      const st = avState(checks, r.o.id, it.id);
      if (avDone(st.status)) return false;
      const who = st.assignee || avStdOf(r.o, it.id);
      return person === "__none" ? !who : who === person;
    });
  };
  const isUrgent = (r) => !r.sum.ready && r.plan && daysBetween(today, r.plan.start) <= 7;
  const base = all.filter(mine);
  const cnt = { offen: base.filter((r) => !r.sum.ready).length, bald: base.filter(isUrgent).length, alle: base.length };
  const rows = base.filter((r) => (filter === "alle" ? true : filter === "bald" ? isUrgent(r) : !r.sum.ready));

  const sorted = useMemo(() => {
    // Überfällige Liefertermine stehen ganz oben (ältester zuerst), danach nach Muss-bis-Termin, dann nach Liefertermin
    const key = (r) => (r.o.due && r.o.due < today ? `0${r.o.due}` : r.muss ? `1${r.muss}` : `2${r.o.due || "9999"}`);
    return [...rows].sort((a, b) => key(a).localeCompare(key(b)) || String(a.o.source).localeCompare(String(b.o.source)) || a.o.id - b.o.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.map((r) => r.o.id + "|" + r.muss + "|" + r.sum.ready + "|" + r.o.due).join(","), today]);

  const groups = (() => {
    const map = new Map();
    rows.forEach((r) => {
      const k = groupKey(r.o);
      if (!map.has(k)) map.set(k, { key: k, label: r.o.source || r.o.order_no || "ohne Nummer", rows: [] });
      map.get(k).rows.push(r);
    });
    const sortKey = (g) => {
      const starts = g.rows.map((r) => r.plan?.start).filter(Boolean).sort();
      const dues = g.rows.map((r) => r.o.due).filter(Boolean).sort();
      // Aufträge mit überfälligem Liefertermin zuerst
      return dues[0] && dues[0] < today ? `0${dues[0]}` : `1${starts[0] || dues[0] || "9999"}`;
    };
    return [...map.values()].sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.label.localeCompare(b.label));
  })();

  const cell = (r, item) => {
    const st = avState(checks, r.o.id, item.id);
    const label = AV_STATUS.find((s) => s.id === st.status).short;
    const urgent = st.status === "offen" && (isUrgent(r) || r.late > 0);
    const late = st.due && st.status !== "bereit" && st.status !== "entfaellt" && st.due < today;
    const key = `${r.o.id}|${item.id}`;
    return (
      <td key={item.id}>
        <div className="avcell">
          <button
            type="button"
            className={`av ${urgent ? "urgent" : CLS[st.status]}${popKey === key ? " pop" : ""}`}
            title={`${item.label}: ${AV_STATUS.find((s) => s.id === st.status).label}. Klick = nächster Status${st.assignee ? `\nZuständig: ${st.assignee}` : ""}${st.note ? `\n${st.note}` : ""}`}
            onClick={(ev) => {
              ev.stopPropagation();
              setPopKey(key);
              onSet(r.o.id, item.id, { status: avCycle(st.status) });
            }}
          >
            <AppTile id={item.id} size={16} />
            {label}
          </button>
          {QS_ITEMS.includes(item.id) && st.status !== "entfaellt" && (
            <a className="qslink" href={qsArtikelUrl(r.o, item.id)} target="qs" rel="noopener" onClick={(ev) => ev.stopPropagation()} title={item.label + " in QS öffnen (neues Teil: Zeichnung wird vorbefüllt angelegt)"}>
              in QS ↗
            </a>
          )}
          {(st.assignee || avStdOf(r.o, item.id)) && !avDone(st.status) && (
            <small className={`who${st.assignee ? "" : " std"}`} title={st.assignee ? "Zuständig" : "Zuständig (Standard)"}>
              {st.assignee || avStdOf(r.o, item.id)}
            </small>
          )}
          {st.due && st.status !== "entfaellt" && st.status !== "bereit" && (
            <small className="num" style={late ? { color: "var(--bad)", fontWeight: 600 } : undefined}>
              {fmtShort(st.due)}
            </small>
          )}
          {st.note && st.status !== "entfaellt" && <small title={st.note}>{st.note}</small>}
        </div>
      </td>
    );
  };

  const mussCell = (r) => {
    if (r.sum.ready) return <span style={{ color: "var(--ok)", fontWeight: 600 }}>bereit</span>;
    if (!r.muss) return <span style={{ color: "var(--faint)" }}>nicht eingeplant</span>;
    const days = daysBetween(today, r.muss);
    return (
      <div className={`muss ${r.late ? "late" : days <= 2 ? "soon" : ""}`} title={`Start auf ${r.plan.machine} am ${fmtShort(r.plan.start)}, ${leadDays} Tage Vorlauf`}>
        <b>{fmtShort(r.muss)}</b>
        <small>{r.late ? `${r.late} ${r.late === 1 ? "Tag" : "Tage"} überfällig` : days === 0 ? "heute" : days === 1 ? "morgen" : `in ${days} Tagen`}</small>
      </div>
    );
  };

  // Zwei Grautöne im Wechsel: Folgen Positionen desselben Auftrags aufeinander, behalten sie den Ton
  const bands = useMemo(() => {
    let t = 1;
    return sorted.map((r, ix) => {
      if (ix > 0 && groupKey(sorted[ix - 1].o) !== groupKey(r.o)) t = 1 - t;
      return t;
    });
  }, [sorted]);
  const posCell = (r, showOrder) => {
    const { o } = r;
    const rep = repeatOf && repeatOf.get(o.id);
    return (
      <div style={{ display: "flex", gap: 11, alignItems: "center" }}>
        <Thumb src={partImg(o)} size={64} />
        <div style={{ minWidth: 0 }}>
          {showOrder && (
            <span className="ochip" title={"Auftrag " + (o.source || o.order_no || "ohne Auftrag") + ": " + perOrder.get(groupKey(o)) + " offene Positionen in der Arbeitsvorbereitung"}>
              <b>{o.source || o.order_no || "ohne Auftrag"}</b>
              <small>{perOrder.get(groupKey(o))} Pos.</small>
            </span>
          )}
          <div className={showOrder ? "fano" : "fano plain"}>
            {posNo(o)}
            {isNewAv(o, checks) && <span className="newpill" title="Neu aus Odoo übernommen">NEU</span>}
            {vorschlag.get(o.id) && (() => {
              const v = vorschlag.get(o.id).daten;
              const warn = (v.warnungen || []).length;
              return (
                <span className={`kipill${warn ? " bad" : ""}`} title={(warn ? "Warnung: " + v.warnungen.join(" ") + " · " : "") + (aenderungen(v).join(", ") || "Hinweise") + " – aufklappen zum Freigeben"}>
                  {warn ? "⚠ Vorschlag" : "✦ Vorschlag"}
                </span>
              );
            })()}
            {o.odoo_draft && (
              <span className="draftpill" title="Der Fertigungsauftrag ist in Odoo noch im Entwurf. Der Kundenauftrag ist bestätigt, freigegeben wird der Fertigungsauftrag in Odoo.">
                nicht freigegeben
              </span>
            )}
          </div>
          <div style={{ color: "var(--muted)", fontSize: 13, maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={o.product || ""}>
            {[o.quantity != null ? `${o.quantity} Stück` : null, o.product].filter(Boolean).join(" · ")}
          </div>
          {(o.customer || o.sale_date) && (
            <div className="avkunde" title={[o.customer, o.sale_date ? `Kundenauftrag vom ${fmtShort(o.sale_date)}${o.sale_date.slice(0, 4)}` : null].filter(Boolean).join(" · ")}>
              {[o.customer, o.sale_date ? `${daysBetween(o.sale_date, today)} ${daysBetween(o.sale_date, today) === 1 ? "Tag" : "Tage"} alt` : null].filter(Boolean).join(" · ")}
            </div>
          )}
          {rep && (
            <div className="repeat" title={`Gleiches Teil wie ${posNo(rep)}: AV-Stand kann übernommen werden`}>
              ↻ Wiederholteil von {posNo(rep)}
            </div>
          )}
          <div className="segs" title="AV-Fortschritt">
            {AV_ITEMS.map((it) => {
              const s = avState(checks, o.id, it.id).status;
              return <i key={it.id} className={s === "offen" && (isUrgent(r) || r.late > 0) ? "urgent" : CLS[s]} />;
            })}
          </div>
        </div>
      </div>
    );
  };

  // Zusammengehörige Zeilen (derselbe Auftrag) bekommen beim Darüberfahren und nach dem Aufklappen einen leuchtenden Rahmen, die anderen bleiben unverändert
  const activeOrder = hoverOrder || pinOrder;
  const framed = (o, edges) => (edges && activeOrder && groupKey(o) === activeOrder ? ` grpf${edges.first ? " grpf-first" : ""}${edges.last ? " grpf-last" : ""}` : "");
  const dataRow = (r, showOrder, tone = 0, edges = null) => {
    const { o, sum, plan } = r;
    const dueLate = o.due && o.due < today;
    const isOpen = open.has(o.id);
    const mat = avState(checks, o.id, "material");
    const matText = [
      "Material: " + AV_STATUS.find((s) => s.id === mat.status).label,
      mat.due ? "bereit am " + fmtShort(mat.due) : "",
      mat.note || "",
      o.component_status ? "laut Odoo: " + o.component_status : "",
      o.material_info ? "Einkauf: " + o.material_info : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <React.Fragment key={o.id}>
      <tr
        className={`row${r.late && !showOrder ? " ovd" : ""}${showOrder ? " oc t" + tone : ""}${isOpen ? " xopen sel" : ""}${framed(o, edges)}`}
        onMouseEnter={showOrder ? () => setHoverOrder(groupKey(o)) : undefined}
        onMouseLeave={showOrder ? () => setHoverOrder(null) : undefined}
        onClick={() => {
          setPinOrder(open.has(o.id) ? null : groupKey(o));
          toggleOpen(o.id);
        }}
        data-avrow={o.id}
      >
        <td>{posCell(r, showOrder)}</td>
        <td className="num" style={dueLate ? { color: "var(--bad)", fontWeight: 600 } : undefined}>
          {o.due ? fmtShort(o.due) : "–"}
          {o.due_original && (
            <small className="dueorig" title={`Liefertermin ${o.due_shifts}× verschoben, ursprünglich ${fmtShort(o.due_original)}${o.due_original.slice(0, 4)}`}>
              urspr. {fmtShort(o.due_original)} · {o.due_shifts}×
            </small>
          )}
          {dueLate && (
            <small className="duelate">
              {daysBetween(o.due, today)} {daysBetween(o.due, today) === 1 ? "Tag" : "Tage"} überfällig
            </small>
          )}
        </td>
        <td>
          {plan ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
              {plan.machine} · ab {fmtShort(plan.start)}
            </span>
          ) : (
            <span style={{ color: "var(--faint)" }}>nicht eingeplant</span>
          )}
          {o.odoo_id && ap.plans[o.odoo_id] && <div><ArbeitsplanKette steps={ap.plans[o.odoo_id]} cardMachineId={o.machine} keep={keepOf(orders, o)} /></div>}
        </td>
        <td>{mussCell(r)}</td>
        {AV_ITEMS.map((it) => cell(r, it))}
        <td className="num" style={{ fontWeight: 600, color: sum.ready ? "var(--ok)" : "var(--ink)" }}>
          {sum.ready ? "bereit" : sum.readyDate ? fmtShort(sum.readyDate) : "offen"}
        </td>
      </tr>
      {isOpen && (
        <tr className="xrow">
          <td colSpan={COLS}>
            <AvPanel onReload={onReload} avStdOf={avStdOf}
              r={r}
              checks={checks}
              orders={orders}
              onSet={onSet}
              onBulk={onBulk}
              people={people}
              repeatSrc={repeatOf && repeatOf.get(o.id)}
              onApplyRepeat={onApplyRepeat}
              leadDays={leadDays}
              today={today}
              openPlanning={openPlanning}
              matText={matText}
              ap={ap}
            />
          </td>
        </tr>
      )}
      </React.Fragment>
    );
  };

  const COLS = 11;
  return (
    <>
      <div className="page-head rise" style={{ "--i": 0 }}>
        <div>
          <h1>Arbeitsvorbereitung <HilfeKnopf thema="av" /></h1>
          <p>Was ist bereit, was fehlt noch? Die Maschine weist die Planung zu.</p>
          <BomHinweis />
          <Vollstaendig onChanged={onReload} />
          {deviations.length > 0 && (
            <div className="apl-warn apl-top" role="status">
              <span>
                Bei {deviations.length} {deviations.length === 1 ? "Position passt" : "Positionen passt"} die Maschine im Odoo-Arbeitsplan nicht zur Karte in der Planung
                {(() => {
                  const parts = [placeholders ? `${placeholders} noch ohne Maschine` : "", fixable.length < deviations.length ? `${deviations.length - fixable.length} schon begonnen` : ""].filter(Boolean);
                  return parts.length ? ` (${parts.join(", ")})` : "";
                })()}
                . Gestempelt wird auf den Arbeitsgang in Odoo.
              </span>
              {fixable.length > 0 && (
                <button type="button" className="btn sm" disabled={fixing} onClick={fixAll}>
                  {fixing ? "Stelle um …" : `${fixable.length} in Odoo umstellen`}
                </button>
              )}
              {/* Welche Positionen es sind: Klick springt zur Zeile, begonnene haben einen Link auf den Fertigungsauftrag in Odoo */}
              <ul className="apl-list">
                {deviations.map((x) => {
                  const d = devOf(x);
                  const odoo = d.steps.map((s) => s.machine).filter((v, i, a) => a.indexOf(v) === i && !/rüsten$/i.test(v)).join(", ") || d.steps.map((s) => s.machine).join(", ");
                  return (
                    <li key={x.id}>
                      <button type="button" className="apl-jump" onClick={() => setJump({ id: x.id, n: Date.now() })} title="Zur Zeile springen und aufklappen">
                        {posNo(x)}
                      </button>
                      <span>
                        {" "}· Karte {ODOO_CENTER[x.machine] || x.machine}, Odoo {d.placeholder ? "noch ohne Maschine" : odoo}
                        {d.canFix ? "" : " · hat schon begonnen, bitte in Odoo von Hand umstellen"}
                      </span>
                      {!d.canFix && ap.odooUrl && x.odoo_id && (
                        <a className="apl-odoo" href={`${ap.odooUrl}/odoo/mrp.production/${x.odoo_id}`} target="_blank" rel="noreferrer">
                          In Odoo öffnen
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
        <div className="actions filters">
          {FILTERS.map(([id, label]) => (
            <button key={id} type="button" className={`chipf${filter === id ? " on" : ""}`} onClick={() => setFilter(id)}>
              {label}
              <b>{cnt[id]}</b>
            </button>
          ))}
          <select value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Zuständig" title="Nur Aufgaben dieser Person zeigen">
            <option value="">Zuständig: alle</option>
            {people.map((n) => (
              <option key={n} value={n}>
                Zuständig: {n}
              </option>
            ))}
            <option value="__none">Ohne Zuständigen</option>
          </select>
          <div className="seg" role="group" aria-label="Sortierung">
            <button type="button" className={view === "dring" ? "on" : ""} onClick={() => setView("dring")} title="Nach Muss-bis-Termin: Das Dringendste steht oben">
              Dringlichkeit
            </button>
            <button type="button" className={view === "auftrag" ? "on" : ""} onClick={() => setView("auftrag")} title="Nach Aufträgen gruppiert">
              Aufträge
            </button>
          </div>
          <input type="search" placeholder="Suchen" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 170 }} aria-label="Suchen" />
        </div>
      </div>

      <div className="card rise" style={{ "--i": 1 }}>
        <div className="scroll av-scroll">
          <table className="tbl avtbl" style={{ minWidth: 1100 }}>
            <thead>
              <tr>
                <th className="avh">
                  <div className="avh-in">
                    <span style={{ height: 36 }} />
                    <span>Position</span>
                  </div>
                </th>
                <th className="avh">
                  <div className="avh-in">
                    <AppTile id="liefertermin" size={36} i={0} />
                    <span>Liefertermin</span>
                  </div>
                </th>
                <th className="avh">
                  <div className="avh-in">
                    <AppTile id="planung" size={36} i={1} />
                    <span>Planung</span>
                  </div>
                </th>
                <th className="avh">
                  <div className="avh-in">
                    <AppTile id="muss" size={36} i={2} />
                    <span>Muss bis</span>
                  </div>
                </th>
                {AV_ITEMS.map((it, ix) => (
                  <th className="avh" key={it.id}>
                    <div className="avh-in">
                      <AppTile id={it.id} size={36} i={ix + 3} />
                      <span>{it.label}</span>
                    </div>
                  </th>
                ))}
                <th>Bereit ab</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={COLS}>
                    <div className="empty">
                      <div className="ring">
                        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      </div>
                      <b style={{ color: "var(--ink)", font: "600 18px var(--f-display)" }}>{person ? "Nichts für diese Auswahl" : filter === "alle" ? "Keine Positionen" : filter === "bald" ? "Nichts startet unvorbereitet" : "Alles bereit"}</b>
                      <span>
                        {person
                          ? "Für diese Person ist nichts offen. Wähle oben „Zuständig: alle“."
                          : filter === "alle"
                          ? "Es gibt keine offenen Positionen."
                          : filter === "bald"
                          ? "In den nächsten 7 Tagen startet nichts, was nicht bereit ist."
                          : "Für alle offenen Positionen ist die Arbeitsvorbereitung abgeschlossen."}
                      </span>
                    </div>
                  </td>
                </tr>
              )}
              {view === "dring" &&
                sorted.map((r, ix) =>
                  dataRow(r, true, bands[ix], {
                    first: ix === 0 || groupKey(sorted[ix - 1].o) !== groupKey(r.o),
                    last: ix === sorted.length - 1 || groupKey(sorted[ix + 1].o) !== groupKey(r.o),
                  })
                )}
              {view === "auftrag" &&
                groups.map((g) => {
                  const due = g.rows.map((r) => r.o.due).filter(Boolean).sort()[0];
                  const readyN = g.rows.filter((r) => r.sum.ready).length;
                  return (
                    <React.Fragment key={g.key}>
                      <tr className="gh">
                        <td colSpan={COLS}>
                          <div className="ghead">
                            <span className="gnum">{g.label}</span>
                            {due ? (
                              <span className={"gdue" + (due < today ? " late" : daysBetween(today, due) <= 7 ? " soon" : "")} title={due < today ? "Liefertermin überschritten" : "Liefertermin"}>
                                <svg width="15" height="15" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <rect x="5" y="7" width="22" height="20" rx="3" />
                                  <path d="M5 13h22M11 4v5M21 4v5" />
                                </svg>
                                Liefertermin {fmtShort(due)}
                              </span>
                            ) : (
                              <span className="gdue none">ohne Liefertermin</span>
                            )}
                            <span className="gmeta">
                              {g.rows[0].o.customer ? g.rows[0].o.customer + " · " : ""}
                              {g.rows.length} {g.rows.length === 1 ? "Position" : "Positionen"} · {readyN} bereit
                            </span>
                          </div>
                        </td>
                      </tr>
                      {g.rows.map((r) => dataRow(r, false))}
                    </React.Fragment>
                  );
                })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="rise" style={{ "--i": 2, marginTop: 12, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.6 }}>
        „Muss bis“ ist der Tag, bis zu dem alles bereit sein muss: Start auf der Maschine minus {leadDays} {leadDays === 1 ? "Tag" : "Tage"} Vorlauf (einstellbar unter Planung, Einstellungen). Ein Klick auf einen Status schaltet ihn weiter (offen, in Arbeit, bereit). Ein Klick auf die Zeile öffnet die Details mit Termin, Zuständigem und Notiz. Der späteste Termin der offenen Punkte ist das „Bereit ab“: Bis dahin wartet die Position in der Planung. Fehlt etwas, ist das nur eine Warnung.
      </div>
    </>
  );
}

// Positionen, die in den nächsten 7 Tagen starten sollen, aber noch nicht bereit sind (für die Zahl am Reiter)
export function avUrgentCount(orders, checks, planStart, today) {
  return orders.filter((o) => {
    if (o.done || LANE_IDS.includes(o.machine)) return false;
    const plan = planStart.get(o.id);
    if (!plan || daysBetween(today, plan.start) > 7) return false;
    return !avSummary(checks, o.id).ready;
  }).length;
}
