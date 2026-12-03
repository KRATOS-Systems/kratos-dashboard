import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from "react";
import { DEFAULT_WEEK_CAPACITY, SHIFT_MODELS, todayStr } from "./lib.js";
import Planning from "./Planning.jsx";
import Dashboard from "./Dashboard.jsx";
import Team from "./Team.jsx";
import Arbeitsplatz from "./Arbeitsplatz.jsx";
import Kiosk from "./Kiosk.jsx";
import LaufzeitHost from "./Laufzeit.jsx";
import { useOffline } from "./offline.js";
import { FeedbackDialog, useFeedbackCount } from "./Feedback.jsx";
import { MiniProvider, BDE_CHANGED } from "./MiniWindow.jsx";
import { AV_SEEN } from "./Teile.jsx";
import { pollEvery } from "./poll.js";
import { Palette, Alerts, alertsList } from "./Overlays.jsx";
import { BrandMark, WordMark, Ico, SparkIcon, SvgDefs, ToastProvider } from "./ui.jsx";
import Assist from "./Assist.jsx";
import { useBdeSession } from "./bdeLib.js";

// Die Planung ist die erste Seite und öffnet beim Start
const PAGES = [
  { id: "planung", label: "Produktionsplanung", icon: "plan" },
  { id: "av", label: "Arbeitsvorbereitung", icon: "av" },
  { id: "steuerung", label: "Steuerung", icon: "steuer", leitung: true },
  { id: "dashboard", label: "Dashboard", icon: "dash" },
  { id: "team", label: "Team", icon: "team" },
  { id: "platz", label: "Mein Arbeitsplatz", icon: "user" },
];
// Einstellungen dieses Geräts (Look, Leiste); ohne Speicher gilt die Standardansicht
const lsGet = (k) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k, v) => {
  try {
    window.localStorage.setItem(k, v);
  } catch {
    /* ohne Speicher gilt die Standardansicht */
  }
};
// Neue AV-Punkte des angemeldeten Mitarbeiters (zugewiesen oder Termin geändert, noch nicht gesehen): Zahl an "Mein Arbeitsplatz"
function useAvNeu(page) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () =>
      fetch("/api/bde/av/neu")
        .then((r) => (r.ok ? r.json() : { neu: 0 }))
        .then((d) => setN(d.neu || 0))
        .catch(() => {});
    load();
    window.addEventListener(AV_SEEN, load);
    window.addEventListener(BDE_CHANGED, load);
    const stop = pollEvery(load, 60 * 1000);
    return () => {
      window.removeEventListener(AV_SEEN, load);
      window.removeEventListener(BDE_CHANGED, load);
      stop();
    };
  }, [page]);
  return n;
}
const PLAN_PAGES = ["planung", "av", "steuerung"];
// "#team/vollbild" = Team-Tafel ohne Seitenleiste (Tablet an der Maschine), "#kiosk" = Terminal für Kommen und Gehen
const readHash = () => window.location.hash.replace(/^#/, "");
const readPage = () => {
  const id = readHash().split("/")[0];
  return id === "kiosk" || id === "hilfe" || PAGES.some((p) => p.id === id) ? id : "planung";
};
const readKiosk = () => readHash() === "team/vollbild" || readHash() === "kiosk";

// Die App merkt sich die zuletzt gewählte Darstellung; ohne gespeicherte Wahl startet sie im dunklen Modus
const THEME_STORAGE_KEY = "kratos-dashboard-theme";
function initialMode() {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    /* ohne Speicher gilt dunkel */
  }
  return "dark";
}

export default function App() {
  const [mode, setMode] = useState(initialMode);
  // Neuer Look (Glas-Flächen, schmale Leiste) ist der Start; gespeichert wird nur die ausdrückliche Wahl ("alt") im Menü, nicht der Standard.
  // Die schmale Leiste klappt beim Darüberfahren auf; "Leiste immer offen" (Schalter im Menü oder Klick aufs Logo) hält sie dauerhaft offen.
  const [look, setLook] = useState(() => (lsGet("kratos-look2") === "alt" ? "alt" : "neu"));
  const [railPinned, setRailPinned] = useState(() => lsGet("kratos-rail") === "1");
  const [assistOpen, setAssistOpen] = useState(() => lsGet("kratos-assist") === "1");
  const [railHover, setRailHover] = useState(false);
  const [touch, setTouch] = useState(() => typeof window !== "undefined" && window.matchMedia("(hover: none)").matches);
  const hoverTimer = useRef(null);
  useEffect(() => {
    document.documentElement.dataset.look = look;
  }, [look]);
  const chooseLook = (v) => {
    setLook(v);
    lsSet("kratos-look2", v);
  };
  useEffect(() => {
    const mq = window.matchMedia("(hover: none)");
    const on = () => setTouch(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const railWide = look === "neu" && (railPinned || touch);
  const openRail = (e) => {
    if (look !== "neu" || railWide || (e && e.buttons)) return; // beim Ziehen (Maustaste gedrückt) nicht aufklappen
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setRailHover(true), 140);
  };
  const closeRail = () => {
    clearTimeout(hoverTimer.current);
    setRailHover(false);
  };
  const toggleAssist = () => {
    const v = !assistOpen;
    setAssistOpen(v);
    lsSet("kratos-assist", v ? "1" : "0");
  };
  const togglePin = () => {
    const v = !railPinned;
    setRailPinned(v);
    lsSet("kratos-rail", v ? "1" : "0");
  };
  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-theme", mode);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      /* egal */
    }
  }, [mode]);
  const toggleMode = () => {
    const r = document.documentElement;
    r.classList.add("theming");
    setMode((m) => (m === "dark" ? "light" : "dark"));
    setTimeout(() => r.classList.remove("theming"), 450);
  };

  const [page, setPage] = useState(readPage);
  // Steuerung nur für die Leitung (mit PIN angemeldet). Hat sich die Leitung auf diesem Gerät einmal angemeldet, bleibt der Eintrag
  // in der Leiste, auch wenn die Anmeldung abläuft (es geht um Übersicht, nicht um Schutz: die Daten sind dieselben).
  const bdeSession = useBdeSession(page);
  const [steuerungSichtbar, setSteuerungSichtbar] = useState(() => lsGet("kratos-steuerung") === "1");
  useEffect(() => {
    if (bdeSession && bdeSession.leitung && !steuerungSichtbar) {
      setSteuerungSichtbar(true);
      lsSet("kratos-steuerung", "1");
    }
  }, [bdeSession, steuerungSichtbar]);
  const [kiosk, setKiosk] = useState(readKiosk);
  const [anim, setAnim] = useState(true);
  useEffect(() => {
    const onHash = () => {
      setPage(readPage());
      setKiosk(readKiosk());
      setAnim(true);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!anim) return undefined;
    const t = setTimeout(() => setAnim(false), 1600);
    return () => clearTimeout(t);
  }, [anim, page]);
  useEffect(() => {
    document.title = page === "kiosk" ? "Kratos Kiosk" : page === "hilfe" ? "Kratos Hilfe" : `Kratos ${PAGES.find((p) => p.id === page).label}`;
    window.scrollTo(0, 0);
  }, [page]);
  const goTo = useCallback((id) => {
    if (window.location.hash === `#${id}`) {
      setPage(readPage());
      setKiosk(readKiosk());
      setAnim(true);
    } else window.location.hash = id;
  }, []);

  const today = useMemo(() => todayStr(), []);
  const [weekCap, setWeekCap] = useState({}); // Schichtmodell (Stunden) je Woche. Schlüssel = Montag der Ablesung, ab dem es für die KOMMENDE Woche gilt
  const [capLoaded, setCapLoaded] = useState(false);
  useEffect(() => {
    fetch("/api/week-capacity")
      .then((r) => r.json())
      .then((d) => setWeekCap(d.capacities))
      .catch(() => {})
      .finally(() => setCapLoaded(true));
  }, []);
  function saveCapacity(date, hours) {
    setWeekCap((c) => ({ ...c, [date]: hours }));
    fetch("/api/week-capacity", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date, capacity_hours: hours }),
    }).catch((err) => console.error("Speichern fehlgeschlagen", err));
  }
  function deleteCapacity(date) {
    setWeekCap((c) => {
      const next = { ...c };
      delete next[date];
      return next;
    });
    fetch(`/api/week-capacity/${date}`, { method: "DELETE" }).catch((err) => console.error("Löschen fehlgeschlagen", err));
  }

  // Schichtmodell der laufenden Woche: der zuletzt eingetragene Wert bis heute (gilt, bis ein neuer eingetragen wird)
  const shiftNow = useMemo(() => {
    const last = Object.keys(weekCap)
      .filter((d) => d <= today)
      .sort()
      .pop();
    const hours = last ? weekCap[last] : DEFAULT_WEEK_CAPACITY;
    const model = SHIFT_MODELS.find((s) => s.hours === hours);
    return { hours, label: model ? model.label : "Eigener Wert" };
  }, [weekCap, today]);

  // Daten der Planung für Suche, Hinweise und Talos
  const [shared, setShared] = useState(null);
  const [avCount, setAvCount] = useState(0);
  const [newCount, setNewCount] = useState({ plan: 0, av: 0 }); // neu aus Odoo übernommene Positionen
  const [openReq, setOpenReq] = useState(null);
  const openPosition = useCallback(
    (id, p) => {
      if (p) goTo(p);
      else if (page === "dashboard") goTo("planung");
      setOpenReq({ id, n: Date.now() });
    },
    [goTo, page]
  );

  const [showSearch, setShowSearch] = useState(false);
  const [talosQ, setTalosQ] = useState(null);
  const [showAlerts, setShowAlerts] = useState(false);
  const [showData, setShowData] = useState(false);
  const offline = useOffline();
  const [showFeedback, setShowFeedback] = useState(false);
  const [fbNew, reloadFbNew] = useFeedbackCount();
  const avNeu = useAvNeu(page);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setTalosQ(null);
        setShowSearch((v) => !v);
      } else if (e.key === "Escape") {
        setShowSearch(false);
        setShowAlerts(false);
        setShowData(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // „Mehr“ in der Leiste: auf diesem Gerät gemerkt
  const [moreOpen, setMoreOpenRaw] = useState(() => lsGet("kratos-mehr") === "1");
  const setMoreOpen = (f) =>
    setMoreOpenRaw((v) => {
      const n = typeof f === "function" ? f(v) : f;
      lsSet("kratos-mehr", n ? "1" : "0");
      return n;
    });
  // Suchfeld und Hilfe oben auf den Seiten (Bedienhilfe.jsx) melden sich per Ereignis
  useEffect(() => {
    const suche = () => {
      setTalosQ(null);
      setShowSearch(true);
    };
    const gehe = (e) => e.detail && goTo(e.detail);
    window.addEventListener("kratos-suche", suche);
    window.addEventListener("kratos-gehe", gehe);
    return () => {
      window.removeEventListener("kratos-suche", suche);
      window.removeEventListener("kratos-gehe", gehe);
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // Zähler der Hinweise: ohne die heute ausgeblendeten (Overlays.hideAlert meldet Änderungen per Ereignis)
  const [alertVer, setAlertVer] = useState(0);
  useEffect(() => {
    const f = () => setAlertVer((v) => v + 1);
    window.addEventListener("kratos-hinweise", f);
    return () => window.removeEventListener("kratos-hinweise", f);
  }, []);
  const alertTotal = useMemo(() => (shared ? alertsList(shared).reduce((a, g) => a + g.items.length, 0) : 0), [shared, alertVer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Markierung der aktiven Seite in der Navigation
  const navRef = useRef(null);
  const [indY, setIndY] = useState(0);
  useLayoutEffect(() => {
    const nav = navRef.current;
    const on = nav && nav.querySelector("button.on");
    if (on) setIndY(on.offsetTop + (on.offsetHeight - 20) / 2);
  }, [page, avCount, newCount]);

  return (
    <ToastProvider>
      <MiniProvider goTo={goTo}>
      <SvgDefs />
      <div className={`app${kiosk ? " kiosk" : ""}${railWide ? " rail-wide" : ""}${look === "neu" && assistOpen && !kiosk ? " assist-open" : ""}`}>
        {!kiosk && <aside className={`side${railHover || railWide ? " open" : ""}`} onMouseEnter={openRail} onMouseLeave={closeRail}>
          <div className="side-in">
          <div className="brand" onClick={look === "neu" && !touch ? togglePin : undefined} title={look === "neu" && !touch ? (railPinned ? "Leiste wieder schmal stellen" : "Leiste offen halten") : undefined}>
            <BrandMark size={34} />
            <div>
              <WordMark width={92} />
              <small>PRODUKTION</small>
            </div>
          </div>
          <nav className="nav" ref={navRef} aria-label="Hauptnavigation">
            <i className="navind" style={{ transform: `translateY(${indY}px)` }} />
            {PAGES.filter((p) => !p.leitung || steuerungSichtbar || page === p.id).map((p) => (
              <button key={p.id} type="button" className={page === p.id ? "on" : ""} onClick={() => goTo(p.id)} title={p.label}>
                <Ico n={p.icon} />
                <span>{p.label}</span>
                {(() => {
                  const nNew = p.id === "av" ? newCount.av : p.id === "planung" ? newCount.plan : 0;
                  const urgent = p.id === "av" ? avCount : 0;
                  if (p.id === "platz" && avNeu > 0)
                    return (
                      <span className="badges">
                        <span className="badge" title={`${avNeu} ${avNeu === 1 ? "Aufgabe" : "Aufgaben"} aus der Arbeitsvorbereitung neu für dich`}>
                          {avNeu}
                        </span>
                      </span>
                    );
                  if (!nNew && !urgent) return null;
                  return (
                    <span className="badges">
                      {nNew > 0 && (
                        <span className="badge new" title={`${nNew} neu aus Odoo übernommen`}>
                          +{nNew}
                        </span>
                      )}
                      {urgent > 0 && (
                        <span className="badge" title={`${urgent} Position(en) starten in den nächsten 7 Tagen und sind noch nicht bereit`}>
                          {urgent}
                        </span>
                      )}
                    </span>
                  );
                })()}
              </button>
            ))}
          </nav>
          <div className="side-foot">
            <button
              type="button"
              className="ghost-dark"
              aria-label="Suchen"
              onClick={() => {
                setTalosQ(null);
                setShowSearch(true);
              }}
            >
              <Ico n="search" />
              <span className="lbl">Suchen</span>
              <kbd>Strg K</kbd>
            </button>
            <button type="button" className="ghost-dark" aria-label="Hinweise" onClick={() => setShowAlerts((v) => !v)} data-alertbtn>
              <Ico n="bell" />
              <span className="lbl">Hinweise</span>
              {alertTotal > 0 && (
                <span className="cnt2" key={alertTotal}>
                  {alertTotal}
                </span>
              )}
            </button>
            <button type="button" className={`ghost-dark assist-sw${assistOpen ? " on" : ""}`} aria-label="Assistent" onClick={toggleAssist}>
              <SparkIcon s={18} />
              <span className="lbl">Assistent</span>
            </button>
            {/* Selten gebraucht: unter „Mehr“, damit die Leiste ruhig bleibt */}
            <button type="button" className={`ghost-dark more-sw${moreOpen ? " on" : ""}`} aria-expanded={moreOpen} aria-label="Mehr" onClick={() => setMoreOpen((v) => !v)} title="Hilfe, Feedback, Datensicherung, Hell/Dunkel, Ansicht">
              <Ico n="more" />
              <span className="lbl">{moreOpen ? "Weniger" : "Mehr"}</span>
              {!moreOpen && fbNew > 0 && (
                <span className="cnt2" key={fbNew}>
                  {fbNew}
                </span>
              )}
            </button>
            {moreOpen && (
            <div className="side-more">
            <button type="button" className={`ghost-dark${page === "hilfe" ? " on" : ""}`} aria-label="Hilfe" onClick={() => goTo("hilfe")}>
              <Ico n="help" />
              <span className="lbl">Hilfe</span>
            </button>
            <button type="button" className="ghost-dark" aria-label="Feedback" onClick={() => setShowFeedback(true)}>
              <Ico n="chat" />
              <span className="lbl">Feedback</span>
              {fbNew > 0 && (
                <span className="cnt2" key={fbNew}>
                  {fbNew}
                </span>
              )}
            </button>
            <button type="button" className="ghost-dark" onClick={() => setShowData(true)}>
              <Ico n="save" />
              <span className="lbl">Datensicherung</span>
            </button>
            <button type="button" className="ghost-dark" onClick={toggleMode}>
              <Ico n={mode === "dark" ? "sun" : "moon"} />
              <span className="lbl">{mode === "dark" ? "Hell" : "Dunkel"}</span>
            </button>
            {!touch && (
              <button
                type="button"
                className={`ghost-dark pin-sw${railPinned ? " on" : ""}`}
                aria-pressed={railPinned}
                aria-label="Leiste immer offen"
                onClick={togglePin}
                title={railPinned ? "Leiste ist immer offen. Klicken: nur beim Darüberfahren öffnen" : "Leiste öffnet beim Darüberfahren. Klicken: immer offen halten"}
              >
                <Ico n="pin" />
                <span className="lbl">{railPinned ? "Leiste: immer offen" : "Leiste: automatisch"}</span>
              </button>
            )}
            <button type="button" className="ghost-dark look-sw" onClick={() => chooseLook(look === "neu" ? "alt" : "neu")} title="Zwischen neuem und altem Look wechseln">
              <Ico n="spark" />
              <span className="lbl">{look === "neu" ? "Alter Look" : "Neuer Look"}</span>
            </button>
            </div>
            )}
          </div>
          </div>
        </aside>}
        <main className={`main${anim ? " anim" : ""}`} key={PLAN_PAGES.includes(page) ? "plan" : page}>
          {PLAN_PAGES.includes(page) && (
            <Planning
              section={page}
              today={today}
              shift={shiftNow}
              weekCap={weekCap}
              onSaveShift={saveCapacity}
              onDeleteShift={deleteCapacity}
              onAvCount={setAvCount}
              onNewCount={setNewCount}
              onShared={setShared}
              openReq={openReq}
              onOpenHandled={() => setOpenReq(null)}
              goTo={goTo}
              openTalos={(q) => {
                setTalosQ(q);
                setShowSearch(true);
              }}
            />
          )}
          {page === "team" && <Team kiosk={kiosk} goTo={goTo} />}
          {page === "platz" && <Arbeitsplatz goTo={goTo} />}
          {page === "kiosk" && <Kiosk />}
          {page === "hilfe" && <iframe className="help-frame" title="Hilfe und Anleitungen" src={`/anleitung/?embed=1${readHash().split("/")[1] ? "#" + readHash().split("/")[1] : ""}`} />}
          {page === "dashboard" && capLoaded && <Dashboard weekCap={weekCap} saveCapacity={saveCapacity} today={today} shared={shared} openTalos={(q) => { setTalosQ(q); setShowSearch(true); }} />}
        </main>
      </div>
      {look === "neu" && assistOpen && !kiosk && (
        <Assist
          shared={shared}
          onClose={toggleAssist}
          onOpenPosition={openPosition}
          onAsk={(q) => {
            setTalosQ(q);
            setShowSearch(true);
          }}
        />
      )}
      {showSearch && (
        <Palette
          shared={shared}
          initialTalos={talosQ}
          onClose={() => setShowSearch(false)}
          onOpenPosition={(id) => {
            setShowSearch(false);
            openPosition(id);
          }}
          onGoPage={(id) => {
            setShowSearch(false);
            goTo(id);
          }}
        />
      )}
      {showAlerts && (
        <Alerts
          shared={shared}
          onClose={() => setShowAlerts(false)}
          onOpenPosition={(id) => {
            setShowAlerts(false);
            openPosition(id);
          }}
        />
      )}
      {showData && <DataDialog onClose={() => setShowData(false)} />}
      {showFeedback && <FeedbackDialog onClose={() => setShowFeedback(false)} onChanged={reloadFbNew} />}
      <LaufzeitHost />
      {offline.offline && <OfflineBar at={offline.at} />}
      </MiniProvider>
    </ToastProvider>
  );
}

// Hinweis, wenn der Server nicht erreichbar ist und der letzte gemerkte Stand gezeigt wird (siehe public/sw.js, src/offline.js)
function OfflineBar({ at }) {
  const when = at ? new Date(at).toLocaleString("de-DE", { timeZone: "Europe/Berlin", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div className="offline-bar" role="status">
      <div>
        <b>Server nicht erreichbar.</b> {when ? `Du siehst den Stand von ${when} Uhr.` : "Es kann sein, dass nicht alles angezeigt wird."} Änderungen werden jetzt nicht gespeichert.
      </div>
      <button type="button" className="btn sm" onClick={() => window.location.reload()}>
        Erneut versuchen
      </button>
    </div>
  );
}

// Datensicherung: Backup herunterladen oder einspielen (ersetzt alle Daten, erst nach Bestätigung)
function DataDialog({ onClose }) {
  const [restore, setRestore] = useState(null); // { backup, counts, created, name } oder { error }
  async function onRestoreFile(ev) {
    const file = ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      const res = await fetch("/api/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backup, dryRun: true }),
      });
      const data = await res.json();
      setRestore(res.ok ? { backup, counts: data.counts, created: data.created, name: file.name } : { error: data.error });
    } catch {
      setRestore({ error: "Die Datei konnte nicht gelesen werden" });
    }
  }
  // Herunterladen, Einspielen und Sichern nur für die Leitung (mit PIN angemeldet); der Server prüft das auch (server/index.js)
  const [leitung, setLeitung] = useState(null);
  useEffect(() => {
    fetch("/api/bde/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setLeitung(!!(j && j.leitung)))
      .catch(() => setLeitung(false));
  }, []);
  const [auto, setAuto] = useState(null); // Stand der automatischen Sicherung
  const [autoBusy, setAutoBusy] = useState(false);
  const [autoErr, setAutoErr] = useState("");
  const loadAuto = () =>
    fetch("/api/backup/status")
      .then((r) => (r.ok ? r.json() : null))
      .then(setAuto)
      .catch(() => {});
  useEffect(() => {
    loadAuto();
  }, []);
  async function runAuto() {
    setAutoBusy(true);
    setAutoErr("");
    try {
      const res = await fetch("/api/backup/run", { method: "POST" });
      if (!res.ok) setAutoErr((await res.json().catch(() => ({}))).error || "Die Sicherung ist fehlgeschlagen");
      await loadAuto();
    } catch {
      setAutoErr("Keine Verbindung zum Server");
    }
    setAutoBusy(false);
  }
  const fmtDay = (d) => d.split("-").reverse().join(".");
  async function doRestore() {
    const res = await fetch("/api/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backup: restore.backup }),
    });
    const data = await res.json();
    if (res.ok) window.location.reload();
    else setRestore({ error: data.error });
  }
  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Datensicherung">
        <h3>Datensicherung</h3>
        {leitung === false && (
          <div className="note warn" style={{ marginBottom: 16 }}>
            Die Datensicherung enthält alle Daten und darf nur von der Leitung geladen oder eingespielt werden. Bitte zuerst unter „Mein Arbeitsplatz“ mit PIN anmelden (Frank oder Alexander).
          </div>
        )}
        {auto && (
          <div className="note" style={{ marginBottom: 16 }}>
            <b>Automatische Sicherung{auto.auto ? "" : " (ausgeschaltet)"}</b>
            <div style={{ marginTop: 4 }}>
              {auto.latest ? (
                <>
                  Letzte Sicherung: {fmtDay(auto.latest.day)} ({Math.max(1, Math.round(auto.latest.size / 1024))} KB). Es liegen {auto.files.length} Sicherungen auf dem Server, jede Nacht kommt eine neue dazu, die ältesten werden gelöscht.
                </>
              ) : (
                "Noch keine Sicherung vorhanden. Die erste wird kurz nach dem Start angelegt."
              )}
            </div>
            {auto.lastError && <div style={{ color: "var(--bad)", marginTop: 4 }}>Letzter Fehler: {auto.lastError}</div>}
            {autoErr && <div style={{ color: "var(--bad)", marginTop: 4 }}>{autoErr}</div>}
            <div className="actions" style={{ marginTop: 10 }}>
              <button type="button" className="btn sm" disabled={autoBusy || leitung === false} onClick={runAuto}>
                {autoBusy ? "Sichere …" : "Jetzt sichern"}
              </button>
              {auto.latest && leitung && (
                <a className="btn sm" href="/api/backup/auto/latest" download>
                  <Ico n="down" s={14} />
                  Letzte Sicherung laden
                </a>
              )}
            </div>
          </div>
        )}
        <p>Speichert alle Zählerstände, Aufträge, Arbeitsvorbereitung und Einstellungen als Datei.</p>
        {leitung && (
        <div className="actions">
          <a className="btn primary" href="/api/backup" download>
            <Ico n="down" s={16} />
            Backup herunterladen
          </a>
          <label className="btn" style={{ cursor: "pointer" }}>
            Backup einspielen
            <input type="file" accept=".json,application/json" onChange={onRestoreFile} style={{ display: "none" }} />
          </label>
        </div>
        )}
        {restore && (
          <div className="note" style={{ marginTop: 16, borderColor: restore.error ? "var(--bad)" : "var(--warn)" }}>
            {restore.error ? (
              <>
                <b style={{ color: "var(--bad)" }}>{restore.error}</b>
                <div className="actions" style={{ marginTop: 10 }}>
                  <button type="button" className="btn sm" onClick={() => setRestore(null)}>
                    Schließen
                  </button>
                </div>
              </>
            ) : (
              <>
                <b>
                  Backup {restore.created ? `vom ${restore.created.slice(0, 10)}` : restore.name} enthält: {restore.counts.readings} Zählerstände, {restore.counts.orders} Positionen, {restore.counts.free_days} freie Tage
                </b>
                <div style={{ color: "var(--bad)", marginTop: 6 }}>
                  Achtung: Beim Einspielen werden ALLE aktuellen Daten durch den Inhalt der Datei ersetzt. Lade vorher ein aktuelles Backup herunter, wenn du die jetzigen Daten behalten willst.
                </div>
                <div className="actions" style={{ marginTop: 10 }}>
                  <button type="button" className="btn sm" style={{ background: "var(--bad)", color: "#fff", borderColor: "var(--bad)" }} onClick={doRestore}>
                    Jetzt einspielen
                  </button>
                  <button type="button" className="btn sm" onClick={() => setRestore(null)}>
                    Abbrechen
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        <div className="actions" style={{ marginTop: 18, justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose}>
            Schließen
          </button>
        </div>
      </div>
    </div>
  );
}
