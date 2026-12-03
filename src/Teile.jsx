import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Ico, Thumb, partImg, useToast } from "./ui.jsx";
import { odooLink, splitProduct } from "./bdeLib.js";
import { daysBetween, fmtShort } from "./lib.js";
import { pollEvery } from "./poll.js";

// Meine nächsten Teile: was als Nächstes zu tun ist, aus Planung, Arbeitsvorbereitung und Odoo.
// Je Teil: Bild, Auftrag, Artikel, meine offenen Tätigkeiten, Liefertermin, ob die Arbeitsvorbereitung bereit ist, Zeichnung.
// Darunter (falls zuständig) die offene Arbeitsvorbereitung und für die Planung die Zahl der nicht eingeplanten Positionen.
// Arbeitsvorbereitung je Punkt: eigener Termin (rot überfällig, gelb heute), "Neu" bzw. "Termin geändert", wer ihn zugewiesen hat
// und "Erledigt" (setzt den Punkt auf bereit). Neue Punkte gelten nach kurzem Ansehen als gesehen (Zahl an "Mein Arbeitsplatz").
export const AV_SEEN = "av-gesehen"; // Ereignis: Zahl der neuen AV-Punkte neu laden
const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

const DrawingDialog = lazy(() =>
  import("./PartDocs.jsx").then((m) => ({
    default: function DrawingDialog({ o, onClose }) {
      const { loading, files, error } = m.useFiles(o.odoo_id);
      if (loading) return <div className="kov" onClick={onClose}><div className="kbox card">Zeichnung wird aus Odoo geladen …</div></div>;
      if (error || !files.length)
        return (
          <div className="kov" onClick={onClose}>
            <div className="kbox card">{error ? `Dateien konnten nicht geladen werden: ${error}` : "Zu diesem Teil liegt in Odoo keine Zeichnung."}</div>
          </div>
        );
      return <m.FilesDialog o={o} files={files} start="pdf" onClose={onClose} />;
    },
  }))
);

function dueText(due, today) {
  if (!due) return { cls: "", text: "" };
  const d = daysBetween(today, due);
  const date = due.slice(0, 4) === today.slice(0, 4) ? fmtShort(due) : `${fmtShort(due)}${due.slice(0, 4)}`;
  return { cls: d < 0 ? "bad" : d <= 3 ? "warn" : "", text: d < 0 ? `Liefertermin ${date} überschritten` : d === 0 ? "Liefertermin heute" : `Liefertermin ${date}` };
}

// Termin eines AV-Punkts: "seit 2 Tagen fällig" (rot), "heute" (gelb), "bis morgen", "bis Fr 05.12."
function avDue(due, today) {
  if (!due) return { cls: "", text: "ohne Termin" };
  const d = daysBetween(today, due);
  if (d < 0) return { cls: "bad", text: d === -1 ? "seit gestern fällig" : `seit ${-d} Tagen fällig` };
  if (d === 0) return { cls: "warn", text: "heute fällig" };
  if (d === 1) return { cls: "", text: "bis morgen" };
  const dt = new Date(`${due}T12:00:00Z`);
  return { cls: "", text: `bis ${WD[dt.getUTCDay()]} ${fmtShort(due)}` };
}

export default function Teile({ viewId, today, canStart, onStart, goTo }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [drawing, setDrawing] = useState(null);
  const [openInfo, setOpenInfo] = useState(null);
  const [busy, setBusy] = useState(null);
  const seenSent = useRef(false);
  const load = useCallback(() => {
    fetch(`/api/bde/teile${viewId ? `?id=${viewId}` : ""}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setData)
      .catch(() => setData(null));
  }, [viewId]);
  useEffect(() => {
    load();
    return pollEvery(load, 60 * 1000);
  }, [load]);
  // Eigene neue Punkte gelten als gesehen, wenn die Seite ein paar Sekunden sichtbar war (die Markierung bleibt bis zum nächsten Laden)
  const neu = data && data.own ? data.avNeu || 0 : 0;
  useEffect(() => {
    if (!neu) {
      seenSent.current = false;
      return undefined;
    }
    if (seenSent.current) return undefined;
    const t = setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      seenSent.current = true;
      fetch("/api/bde/av/gesehen", { method: "POST" })
        .then(() => window.dispatchEvent(new Event(AV_SEEN)))
        .catch(() => {});
    }, 4000);
    return () => clearTimeout(t);
  }, [neu]);
  if (!data || !data.name) return null;

  const erledigt = async (it, x) => {
    setBusy(`${it.orderId}|${x.id}`);
    try {
      const r = await fetch("/api/bde/av/erledigt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: it.orderId, item: x.id }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Konnte nicht gespeichert werden");
      toast(`${x.label} für ${it.fa} ist bereit`);
      window.dispatchEvent(new Event(AV_SEEN));
      load();
    } catch (e) {
      toast(e.message);
    } finally {
      setBusy(null);
    }
  };

  const avLines = (it, infoFrom) => (
    <ul className="avp">
      {(it.items || []).map((x) => {
        const d = avDue(x.due, today);
        return (
          <li key={x.id} className={`avp-i${x.neu && !infoFrom ? " neu" : ""}`}>
            {x.neu && !infoFrom && <span className="avp-neu">{x.hint === "termin" ? "Termin geändert" : "Neu"}</span>}
            <b>{x.label}</b>
            {x.status === "in_arbeit" && <span className="avp-st">in Arbeit</span>}
            <span className={`avp-due ${d.cls}`}>{d.text}</span>
            {x.by && <span className="avp-by">von {x.by}</span>}
            {!infoFrom && (
              <button type="button" className="btn sm avp-ok" disabled={!!busy} onClick={() => erledigt(it, x)} title={`${x.label} auf „bereit“ setzen (sieht man sofort in der Arbeitsvorbereitung)`}>
                {busy === `${it.orderId}|${x.id}` ? "…" : "Erledigt"}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );

  const row = (it, kind, infoFrom) => {
    const p = splitProduct(it.product);
    const due = dueText(it.due, today);
    const next = kind === "teil" && !infoFrom ? it.steps.find((st) => st.workorderId && st.state !== "done") || null : null;
    return (
      <div className={`card part${infoFrom ? " info" : ""}`} key={`${kind}-${it.orderId}`}>
        <Thumb src={partImg({ odoo_id: it.odooId })} size={52} />
        <div className="part-main">
          <div className="part-top">
            <b className="mono">{it.fa}</b>
            <span className="part-name">{p.name || ""}</span>
            {it.quantity != null && <span className="part-qty">{String(it.quantity).replace(".", ",")} Stk.</span>}
            {infoFrom && <span className="part-by">macht {infoFrom}</span>}
          </div>
          <div className="part-meta">
            {kind === "teil" &&
              it.steps.map((st) => (
                <span key={st.id} className={`chip${st.state === "blocked" ? " wait" : st.state === "progress" ? " run" : ""}`} title={st.state === "blocked" ? "der Arbeitsgang davor ist noch offen" : ""}>
                  {st.label}
                </span>
              ))}
            {it.machine && <span className="part-m">{it.machine}</span>}
            {it.noMachine && <span className="part-m">noch ohne Maschine</span>}
            {kind === "av" && !it.planned && <span className="part-m">noch nicht eingeplant</span>}
            {due.text && <span className={`part-due ${due.cls}`}>{due.text}</span>}
          </div>
          {kind === "teil" && (
            <div className={`part-av ${it.avReady ? "ok" : "open"}`}>{it.avReady ? "Vorbereitung bereit" : `Vorbereitung fehlt: ${it.avOpen.join(", ")}`}</div>
          )}
          {kind === "av" && avLines(it, infoFrom)}
        </div>
        <div className="part-act">
          {it.odooId && (
            <button type="button" className="btn sm" onClick={() => setDrawing({ odoo_id: it.odooId, order_no: it.fa, product: it.product })}>
              Zeichnung
            </button>
          )}
          {next && canStart && (
            <button type="button" className="btn sm primary" onClick={() => onStart(next)}>
              {next.label} starten
            </button>
          )}
          {it.odooId && data.odooUrl && (
            <a className="olink" href={odooLink(data.odooUrl, it.odooId)} target="_blank" rel="noreferrer" title="Fertigungsauftrag in Odoo öffnen" aria-label="Fertigungsauftrag in Odoo öffnen">
              <Ico n="ext" s={16} />
            </a>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {data.planning && data.planning.unplanned > 0 && (
        <button type="button" className="card plan-hint" onClick={() => goTo && goTo("planung")}>
          <b>{data.planning.unplanned}</b> {data.planning.unplanned === 1 ? "Position ist" : "Positionen sind"} noch nicht eingeplant
          {data.planning.ready > 0 ? `, ${data.planning.ready} davon in der Arbeitsvorbereitung bereit` : ""}
          <span className="go">Zur Planung →</span>
        </button>
      )}
      {(data.items.length > 0 || data.av.length === 0) && (
        <section className="bsec">
          <h2>Meine nächsten Teile</h2>
          {data.items.length === 0 && <div className="bnote quiet">Gerade ist nichts für dich eingeplant.</div>}
          <div className="brecent">{data.items.map((it) => row(it, "teil"))}</div>
          {data.more > 0 && <div className="part-more">und {data.more} weitere in der Planung</div>}
        </section>
      )}
      {data.av.length > 0 && (
        <section className="bsec">
          <h2>
            Arbeitsvorbereitung <span className="cntb quiet">{data.avTotal}</span>
            {data.avNeu > 0 && <span className="avp-neu head">{data.avNeu} neu</span>}
          </h2>
          <div className="brecent">{data.av.map((it) => row(it, "av"))}</div>
          {data.avTotal > data.av.length && <div className="part-more">und {data.avTotal - data.av.length} weitere in der Arbeitsvorbereitung</div>}
        </section>
      )}
      {data.info && data.info.some((x) => x.total > 0) && (
        <section className="bsec quiet-sec">
          <h2 className="info-h">Zur Info</h2>
          {data.info
            .filter((x) => x.total > 0)
            .map((x) => {
              const key = `${x.source}|${x.scope}`;
              const open = openInfo === key;
              return (
                <div key={key} className="info-block">
                  <button type="button" className="btn quiet info-toggle" onClick={() => setOpenInfo(open ? null : key)}>
                    {x.scope === "av" ? "Arbeitsvorbereitung" : "Teile"} von {x.source}: {x.total} offen {open ? "▴" : "▾"}
                  </button>
                  {open && <div className="brecent">{x.items.map((it) => row(it, x.scope === "av" ? "av" : "teil", x.source))}</div>}
                </div>
              );
            })}
        </section>
      )}
      {drawing && (
        <Suspense fallback={null}>
          <DrawingDialog o={drawing} onClose={() => setDrawing(null)} />
        </Suspense>
      )}
    </>
  );
}
