# Verkaufsreife Kratos Dashboard (Stand 10.11.2026)

Geprüft: Code in `kratos-dashboard/` (nur gelesen), Live-Seite nur per GET auf `/login`, `/impressum`, `/datenschutz`, `/robots.txt`. Keine Logins, keine Scans, nichts geändert. Pfade unten sind relativ zu `kratos-dashboard/`. Rechtliche Punkte sind nur benannt, keine Rechtsberatung. Aufwand: S = bis 2 Tage, M = 3 bis 10 Tage, L = mehr als 10 Tage (Einzelentwickler mit KI-Unterstützung, grobe Schätzung).

## 1. Kurzfazit

Das Dashboard ist ein gutes Werkzeug für genau einen Betrieb, aber noch kein Produkt: Maschinen, Mitarbeiter samt Odoo-IDs, Odoo-Konventionen, Feiertage, Logo und Domain stehen fest im Code, und es gibt keinerlei Rechts- und Vertragsunterlagen (Impressum, Datenschutzerklärung, AVV, Bedingungen, Preise). Es gibt kein Mandantenkonzept: eine SQLite-Datei, eine Odoo-Verbindung über globale Umgebungsvariablen, ein gemeinsames Passwort statt Einzelkonten. Variante B (SaaS) braucht dadurch einen weitgehenden Umbau und ist grob doppelt so teuer wie Variante A. **Empfehlung: Variante A (eine Installation je Kunde) aus einer Codebasis mit Kundenkonfiguration**, B erst nach 3 bis 5 zahlenden A-Kunden. Ohne Odoo läuft nur die Planung, alles rund um Stempeln, Aufgaben, Anwesenheit, Stücklisten und Zeichnungen bricht, daher ist für Kunden ohne Odoo ein eigener Datenhaltungs-Adapter nötig (Kapitel 7).

## 2. Checkliste

| Punkt | Status | Beleg |
|---|---|---|
| Impressum | fehlt | Live `/impressum` liefert 401 (Login-Wand); in `src` kein Treffer; Login-Fuß nur "Kratos Precision GmbH" (`server/login.html:75`) |
| Datenschutzerklärung | fehlt | wie oben, `/datenschutz` 401, kein Treffer in `src`/`docs` |
| Nutzungsbedingungen/AGB/Vertrag | fehlt | kein Treffer; kein LICENSE/README im Projekt |
| Cookie-Hinweis | nicht nötig, aber Information fehlt | Cookies `kratos_sess` (`server/login.js:63`) und `bde` (`server/bde.js:393`), beide HttpOnly, funktional notwendig; localStorage nur Oberflächen-Einstellungen (`kratos-look2`, `kratos-rail`, `kratos-assist`, `kratos-av-*`, `kratos-view-weeks`, `kratos-dashboard-theme`, `kratos-bde-mini`) und Kiosk-Gerätschlüssel `kratos-bde-kiosk` (`src/Kiosk.jsx:14,20,134`); kein Tracking, keine Analyse gefunden. Nennung in der Datenschutzerklärung nötig |
| AVV | fehlt | nirgends |
| Unterauftragnehmer-Liste | fehlt | Beteiligte laut Code: Hostinger (Server), Odoo-Hoster des Kunden (hier `kratosdata.odoo.com`, `src/planLogic.js:27`), Talos-Dienst `odoo-mcp.kratos-precision.de` (`server/talosChat.js:7`) und dahinter vermutlich Anthropic (im Dashboard-Code nicht sichtbar, Projekt `odoo-mcp` nicht geprüft), Mitarbeiterfotos aus Odoo (`server/bdePhotos.js:1`). Schriften lokal (`@fontsource`, `src/main.jsx:3`), keine Google-Fonts/CDN-Hosts in `index.html`/CSS/JS gefunden (grep nach `https://` ergab nur die zwei Odoo-Links und die Talos-URL) |
| Serverstandort | nicht dokumentiert | Live-Header `Server: LiteSpeed`, `platform: hostinger`; Rechenzentrum nicht prüfbar |
| Löschkonzept | teilweise | Feedback-Bilder 90 Tage (`server/feedback.js:21,66-76`), erledigte To-dos 30 Tage (`server/meineNotizen.js:13,17`); Notizen, Feedback-Texte, Namen, Backups (`server/backupAuto.js:6-8`) ohne Frist; keine Löschung je Person |
| Datenexport für Kunden | teilweise | `GET /api/backup` (`server/index.js:1036`) = nur Planung; To-dos/Notizen/Feedback bewusst nicht enthalten (`server/meineNotizen.js:5-6`); SQLite-Tagessicherung vorhanden, aber nur für den Betreiber nutzbar |
| Beschäftigtendaten | Hinweis nötig | Anwesenheit, Stempelzeiten, Team-Tafel "wer ist da", Maschinenzeit-Prüfung "Buchungen fehlen" (`server/bdeMachines.js:~28-34`), Fotos, Namen. Zu klären (nur benannt): Beschäftigtendatenschutz (§ 26 BDSG), Mitbestimmung Betriebsrat falls vorhanden, Information der Beschäftigten |
| Mandantentrennung | fehlt | siehe Befund 6 |
| Rollen | teilweise | nur zwei Rollen über Odoo-IDs: Team und Leitung (`server/bde.js:43-45`); für die Planung/Admin-Funktionen keine Rollen, jeder mit dem Passwort darf alles (`server/index.js:395-1076`) |
| Nutzer einladen/entfernen, PIN-Verwaltung | fehlt | Mitarbeiter fest im Code (`src/staffLib.js:10-18`), IDs per Umgebungsvariable (`server/bde.js:43-44`); PIN liegt in Odoo (`server/bde.js:454`), keine Verwaltung in der App |
| Onboarding ohne Entwickler | fehlt | kein Einrichtungsassistent, kein README; Einrichtung per hPanel-Variablen (`docs/bde.md:53-74`), Odoo-Regeln von Hand (`docs/odoo-regeln.md`) |
| Passwort vergessen / E-Mail-Versand | fehlt | kein Treffer für SMTP/nodemailer/Reset; Passwort nur als Umgebungsvariable (`server/index.js:216`) |
| Bezahlung/Abo/Testphase/Kündigung/Löschung nach Vertragsende | fehlt | nichts im Code oder Doku |
| Hilfe/Handbuch | vorhanden (Anwender) | Hilfeseite `public/anleitung/` (Kapitel ampel, av, fraesen, leitung, planung, programmierung, qs, ruesten, schritt, stempeln), eingebettet über `src/App.jsx:366`, erzeugt aus Demo-Daten (`scripts/anleitung/README.md`); kein Admin-/Einrichtungshandbuch |
| Kontaktweg | teilweise | In-App-Feedback (`server/feedback.js`); keine Support-Adresse, keine Hotline |
| Änderungsprotokoll/Status-Seite | fehlt | kein Treffer (119 Commits, aber kein CHANGELOG) |
| Lizenz der App | fehlt | kein LICENSE, `package.json` `"private": true` |
| Lizenzen Abhängigkeiten | vorhanden, Hinweise fehlen | alle direkten Pakete MIT/Apache/OFL, eines LGPL (Befund 24) |
| Tests | teilweise | 12 Testskripte `scripts/test*.mjs` gegen `scripts/mockOdoo.mjs`; nicht ausgeführt, keine CI erkennbar |

## 3. Befundtabelle

Aufwand je Befund gilt für die Lösung in einer Installation (Variante A), sofern nichts anderes steht.

| Nr | Schwere | Befund | Beleg | Lösungsvorschlag | Aufwand |
|---|---|---|---|---|---|
| 1 | kritisch | Kein Impressum, keine Datenschutzerklärung, keine Nutzungsbedingungen erreichbar; selbst die öffentliche Anmeldeseite hat keinen Link | Live `/impressum`, `/datenschutz`: 401; `server/login.html:75`; `server/login.js:90-127` (nur Login öffentlich) | Öffentliche Seiten `/impressum`, `/datenschutz`, `/bedingungen` vor die Login-Wand, Links im Login-Fuß und in der App; Texte vom Anwalt | S (Technik), Texte extern |
| 2 | kritisch | Kein AVV, keine TOM-Beschreibung, keine Unterauftragnehmer-Liste, obwohl Beschäftigtendaten verarbeitet werden und Sie als Betreiber Auftragsverarbeiter wären | Checkliste oben | AVV-Vorlage, TOM-Blatt, Unterauftragnehmer-Liste (Hostinger, Anthropic/Talos falls aktiv, Odoo-Hoster als Kundenseite); Serverstandort klären und nennen | M (Anwalt) |
| 3 | kritisch | Kein Vertragsmodell: Preis, Abo, Testphase, Kündigung, Datenlöschung/-herausgabe nach Vertragsende, SLA | nichts vorhanden | Vertrags- und Preismodell festlegen, Löschprozedur und Exportpaket als Skript, SLA realistisch (Werktag, keine Verfügbarkeitszusage) | M |
| 4 | kritisch | Maschinen fest im Code (DMU 40 EVO, DMU 50, M1, H800U) in Server und Oberfläche, inkl. Fotos und Farben | `server/index.js:30`; `src/lib.js:2-5`; `server/bdeAmpel.js:11-12`; `server/bdeParts.js:17-20`; `server/bdeActions.js:14`; `server/odooSync.js:31,33`; `src/arbeitsplan.js:7`; `src/Overlays.jsx:99`; `src/staffLib.js:~42`; `public/machines/*.webp`; 40 Treffer von `MACHINES` in `src` | Tabelle `machines` (id, Name, Kurzname, Farbe, Bild, Odoo-Arbeitsplatz-IDs), Server liefert sie über `/api/config`, alle Listen daraus ableiten | M |
| 5 | kritisch | Mitarbeiter, Rollen und Odoo-Mitarbeiter-IDs fest im Code (Frank=3, Nino=11, Aurel=2, Alex B.=5, Thomas=14, Dardan=10, Alex M.=1), Standardzuständigkeiten mit Namen, einmaliger Seed "Nino -> Frank" | `src/staffLib.js:10-18,36-59`; `src/avLib.js:4`; `src/Planning.jsx:116`; `server/staff.js:37-41`; `server/bde.js:43-44` (Standard-IDs); `docs/bde.md:19` | Tabelle `staff` (Name, Odoo-ID oder lokale ID, Rolle, aktiv) mit Pflegemaske für die Leitung; Standard-Zuständigkeiten leer starten | M |
| 6 | kritisch (nur Variante B) | Kein Mandantenkonzept: eine SQLite-Datei, keine `tenant_id` in den 21 Tabellen, eine Odoo-Verbindung aus globalen Umgebungsvariablen in vier getrennten Clients, globale Caches, Sitzung ohne Firma | `server/index.js:37-39`; `server/odooClient.js:62-64`; `server/odooSync.js:60-62`; `server/odooFiles.js:30-32`; `server/partImages.js:23-25`; Cache `server/bde.js` (Team 25 s) | Nicht nachrüsten, sondern Variante A wählen; für B siehe Etappen in Kapitel 6 | L |
| 7 | hoch | Anmeldung = ein gemeinsames Passwort für alle; ohne `APP_PASSWORD` ist die ganze App offen (fail-open); jeder mit Passwort darf Aufträge ändern/löschen und per `/api/restore` ALLE Daten ersetzen | `server/login.js:6,27`; `server/index.js:216,566,1076-1119` | Einzelkonten oder zumindest je Kunde Pflicht-Passwort (Start verweigern ohne); `/api/restore` nur Leitung; Rollen auch an Planungs-Routen | M |
| 8 | hoch | Sperre nach Fehlversuchen nutzt die erste Adresse aus `X-Forwarded-For` und ist damit vom Client frei wählbar; bei gemeinsamem Passwort ist das Brute-Force-Schutz auf dem Papier (nicht aktiv getestet, Live-Scan war ausgeschlossen) | `server/login.js:64,100,106` | `trust proxy` setzen und `req.ip` nutzen (wie in `server/bde.js:429`) | S |
| 9 | hoch | Odoo-Konventionen des Betriebs fest verdrahtet: Projekt "01 Fertigungsplanung", Stufen "Geliefert & Abgerechnet"/"Nachkalkulation", Stationsnamen, FA-Präfix `FA%`, Auftragsnummer-Muster `^[A-Z]\d{3,}$`, Stücklistencode `MUSTER`, Arbeitsgangnamen (Fräs, Rüst, Programmier, QS), Projekt "Gemeinkosten", Aktivitätstyp 6 | `server/odooSync.js:27-37,77,88,163,559`; `server/bde.js:56-75`; `server/bdeOverhead.js:15`; `server/bdeTasks.js:13`; `docs/odoo-regeln.md` | Eine Datei `customer.config` je Kunde mit diesen Werten; Prüfskript, das sie gegen das Kunden-Odoo testet | M |
| 10 | hoch | Voraussetzungen im Kunden-Odoo sind umfangreich und nur von Hand herstellbar: Odoo 19 JSON-2, Fertigung mit Arbeitsgängen und Mitarbeiter-Stempeln, Anwesenheit mit Kiosk-Schlüssel, PIN und Ausweisnummer je Mitarbeiter, Arbeitsplatz je Maschine plus "… Rüsten", Automatisierungsregeln in Python (Arbeitsplatz-IDs 6, 10, 1, 5 fest), Qualitätsmodul optional | `docs/bde.md:70-72`; `docs/odoo-regeln.md` (ops-Liste); `server/odooClient.js:35-36,62`; `server/bde.js:193-206`; `server/bdeLaufzeit.js:396-405` | Odoo-Voraussetzungsliste und automatischer Vorabcheck (Version, Module, Felder, Arbeitsplätze); Regeln als Importdatei statt Handarbeit. Ob die Module (mrp_workorder, quality) Enterprise sind, nicht geprüft | M |
| 11 | hoch | Ohne Odoo ist nur die Planung nutzbar; Stempeln, Kiosk, Aufgaben, Stücklisten, Zeichnungen, Mitarbeiter und die Anmeldung per PIN brechen | Kapitel 7; 102 Odoo-Aufrufe in 13 `server/bde*.js`-Dateien | Adapter mit eigener Datenhaltung, siehe Kapitel 7 | L |
| 12 | hoch | KI-Assistent hängt an einem Kratos-eigenen Dienst (`odoo-mcp.kratos-precision.de`) mit Kratos-Schlüssel; Texte nennen KRATOS; Daten von Kunden würden über Ihre Infrastruktur zu einem KI-Anbieter fließen | `server/talosChat.js:7-8`; `server/talosPlan.js:423-425`; `src/Overlays.jsx:287`; `public/talos.jpg` | Für Kunden standardmäßig aus (geht: ohne `TALOS_KEY_DASHBOARD` meldet `/api/talos/status` `on:false`, `server/talosChat.js:11`); als Zusatzmodul mit eigener AVV-Stufe und eigener Instanz anbieten | S (abschalten) / L (Modul) |
| 13 | hoch | Beschäftigtendatenschutz: Anwesenheit, Arbeitszeiten, Leistungsvergleich (Maschinenzeit gegen Buchungen), Tafel "wer ist da", Fotos werden verarbeitet; Zweck, Rechtsgrundlage, Information der Beschäftigten, Mitbestimmung (Betriebsrat) sind Sache des Kunden, aber dafür liefern Sie weder Muster noch Abschaltmöglichkeiten | `server/bde.js:1-12`; `server/bdeMachines.js`; `server/bdePhotos.js` | Funktionen je Kunde abschaltbar (Konfiguration), Muster-Information für Beschäftigte und Betriebsvereinbarungs-Hinweis; juristisch prüfen lassen | M |
| 14 | hoch | Kein Onboarding und keine Kontenverwaltung: kein Einrichtungsassistent, kein E-Mail-Versand, kein "Passwort vergessen", keine Nutzer einladen/entfernen; Ersteinrichtung nur durch Sie | `server/index.js:216`; kein SMTP im Code; `docs/bde.md:53-74` | Setup-Skript je Kunde (Umgebung erzeugen, Datenbank anlegen, Prüfung), Verwaltungsseite für Mitarbeiter/Maschinen, Passwortwechsel durch Admin; E-Mail erst in Variante B nötig | M |
| 15 | hoch | Keine Doku für Dritte: kein README; die Variablentabelle nennt `APP_PASSWORD`, `APP_USER`, `ODOO_URL`, `ODOO_API_KEY`, `ODOO_DB`, `DB_PATH`, `TALOS_*`, `BACKUP_*` nicht (nur verstreut); kein Update- und Migrationsprozess | `docs/bde.md:55-66` (nur `BDE_*`); `server/index.js:37` (DB_PATH-Warnung nur als Kommentar); Datenbankänderungen per `ALTER TABLE`-Flicken ohne Versionsnummer `server/index.js:137-176` | README, vollständige Variablenliste, Betriebshandbuch (Einrichten, Sichern, Aktualisieren, Wiederherstellen), Schema-Versionstabelle | M |
| 16 | hoch | Betriebsrisiko Hosting: Shared-Node-Hosting, SQLite-Datei im Deploy-Ordner (Datenverlust bei falschem `DB_PATH`), Sicherung nur auf demselben Server, kein Monitoring/Status, `node:sqlite` (Node >=22) ist ein junger Baustein | `server/index.js:34-37`; `server/backupAuto.js:8-10`; `package.json` engines; Live-Header Hostinger/LiteSpeed | Je Kunde fester Betriebsweg (z. B. eigener kleiner VPS mit Docker, Offsite-Backup, Uptime-Prüfung); Reife von `node:sqlite` vor Verkauf neu prüfen (nicht geprüft) | M |
| 17 | hoch | Marke und Domain fest: Titel, Logo, Favicons, Login-Video/-Bild der Kratos-Halle, Odoo-Direktlinks auf `kratosdata.odoo.com` (führen beim Kunden ins Leere oder zu Kratos), Markierungen in Odoo-Daten "über Kratos BDE" und "· Kratos BDE" (Umbenennung würde Altbestand unlesbar machen), Cookie-/Speicher-/Backup-Namen | `index.html:10`; `server/login.html:8,67-75`; `src/ui.jsx:25`; `src/App.jsx:136`; `src/planLogic.js:27-28`; `server/bdeTasks.js:46-48`; `server/bdeQuestions.js:11,17`; `server/bdeOverhead.js:7,17-19`; `public/login/*`; `server/index.js:1040,1056,1082` | Marke aus Konfiguration (Name, Logo, Farbe, Odoo-Basis-URL); Markierungstexte als feste interne Kennung belassen oder konfigurierbar mit Migration | M |
| 18 | mittel | Löschkonzept lückenhaft: Notizen, Feedback-Texte und Namen ohne Frist, Backups bis ca. 200 Tage mit Personendaten, keine Löschung einzelner Personen beim Ausscheiden | `server/feedback.js:6`; `server/meineNotizen.js:5-8`; `server/backupAuto.js:6-8` | Aufbewahrungsfristen festlegen und im Code/der Erklärung abbilden; Skript "Person entfernen" | S |
| 19 | mittel | Datenexport für Kunden und Auskunft je Person fehlt: JSON-Export enthält nur Planungsdaten, Zeiten liegen im Kunden-Odoo | `server/index.js:1036-1056`; `server/meineNotizen.js:5-6` | Exportpaket (Planung als CSV/JSON plus SQLite-Kopie), Auskunftsexport je Mitarbeiter | S |
| 20 | mittel | Datenschutz-relevant: Service Worker legt Planungsdaten im Gerät ab (Liste `DATA_RE`), laut Kommentar nichts Persönliches; Kiosk-Gerätschlüssel liegt im localStorage | `public/sw.js:1-8,17`; `src/Kiosk.jsx:20,134` | In Datenschutzerklärung und TOM aufnehmen; Kioskschlüssel regelmäßig erneuern | S |
| 21 | mittel | Feiertage nur Bayern | `src/holidays.js:22-24`; `src/Planning.jsx:236-242` | Bundesland je Kunde einstellen (Feiertagsliste nach Land) | S |
| 22 | mittel | Sitzungen nicht widerrufbar: Schlüssel aus Passwort plus fester Konstante, 30 Tage gültig, Abmelden löscht nur das Cookie; Passwortwechsel ist der einzige Widerruf | `server/login.js:14,32,55-60` | Sitzungsliste in der Datenbank, oder Schlüssel je Kunde zufällig und rotierbar | S |
| 23 | mittel | Offene CORS-Regel für alle Herkünfte, Express-Kennung im Header, keine eigenen Sicherheits-Header (live nur `Content-Security-Policy: upgrade-insecure-requests`), Upload-Grenze 10 MB | `server/index.js:218-219`; Live `curl -I /login` | CORS entfernen (gleiche Herkunft), `helmet`-artige Header, HSTS | S |
| 24 | mittel | Lizenzhinweise fehlen: `occt-import-js` 0.0.23 steht unter LGPL-2.1 (WASM, `public/occt`, 7,5 MB) und löst Pflichten bei Weitergabe aus (Lizenztext, Hinweis, Austauschbarkeit); Schriften OFL-1.1 und `pdfjs-dist` Apache-2.0 brauchen Lizenz-/Hinweistext; kein Dritt-Lizenz-Verzeichnis; App selbst ohne Lizenz | `node_modules/*/package.json` (alle direkten Pakete gelesen: MIT: cors, express, fflate, react, react-dom, three, Vite-Plugin-Paket, concurrently, cross-env, vite; Apache-2.0: pdfjs-dist; OFL-1.1: drei @fontsource; LGPL-2.1: occt-import-js); Transitive Pakete nicht geprüft | Seite "Drittsoftware" mit Lizenztexten; LGPL-Nutzung rechtlich prüfen; eigene Nutzungslizenz festlegen | S |
| 25 | mittel | Herkunft von Medien unklar: Maschinenfotos, Werkshalle-Video und -Bild, Hilfe-Bilder (aus Demo-Daten, aber mit Test-Odoo-Namen). Bildrechte an Maschinenfotos der Hersteller nicht prüfbar | `public/machines/*.webp`; `public/login/halle.mp4`, `halle.webp`; `scripts/anleitung/README.md` | Eigene Fotos je Kunde, Hersteller-Fotos nur mit Nachweis; Hilfebilder mit neutralen Demo-Daten neu erzeugen | S |
| 26 | mittel | Support nicht tragfähig: kein Support-Kontakt, kein Änderungsprotokoll, keine Status-Seite, Betrieb hängt an einer Person und an Shared-Hosting | Checkliste | Support-Zeiten und Reaktionszeit vertraglich begrenzen, Support-Adresse, CHANGELOG, einfache Status-/Uptime-Prüfung, Vertretungsregelung | M |
| 27 | mittel | Wartbarkeit: `src/Planning.jsx` 3618 Zeilen, `server/index.js` 1134 Zeilen mit Schema-Pflege, vier voneinander abgeschriebene Odoo-Clients; Tests nur als Skripte (12 Dateien), nicht gelaufen. Positiv: durchgehend deutsche Kommentare, Odoo-Schreibzugriffe über feste Erlaubnisliste | `server/odooClient.js:15-36`; `server/odooSync.js:60-73`; `server/odooFiles.js:30-40`; `server/partImages.js:23-33` | Odoo-Zugriff in einen Client, Planning aufteilen, Tests in CI, Schema-Versionierung | M |
| 28 | niedrig | Voreinstellungen von Kratos: Benutzername `kratos`, Basic-Auth-Rückfall, Cookie `kratos_sess`, Signaturkonstante | `server/index.js:216`; `server/login.js:14,32,133` | Benennung neutral und je Kunde | S |
| 29 | niedrig | Fremdnamen in der Oberfläche: "Mastercam" (Av.jsx), Maschinenhersteller (DMG, DMU, POS), "Odoo" in Texten; in diesem Projekt keine Treffer auf Cerpro, GetMyInvoices, Spanflug, FormControl (grep über `src`, `server`, `public`, `docs`, `scripts` ohne Binärdateien) | `src/Av.jsx:23`; `src/lib.js:2-5` | Nennung beschreibend halten, Hinweis "Odoo ist Marke von Odoo S.A." und Markenrichtlinie prüfen (nur benannt) | S |
| 30 | niedrig | Zeitzone und Sprache fest: `Europe/Berlin`, `de_DE`, nur Deutsch; für Zielmarkt Deutschland ausreichend | `server/bde.js:25`; `server/odooClient.js:84-86` | Bei Kunden außerhalb DE konfigurierbar machen | S |
| 31 | niedrig | Talos-Planungsschnittstelle trägt das Geheimnis im URL-Pfad und liegt vor dem Login; nur aktiv, wenn gesetzt | `server/talosPlan.js:5,400-402` | Für Kunden abgeschaltet lassen oder Header-Schlüssel statt Pfad | S |

**Zahl der Befunde:** kritisch 6, hoch 11, mittel 10, niedrig 4, insgesamt 31.

## 4. Fest verdrahtete KRATOS-Daten

| Was | Fundstelle | Muss einstellbar werden |
|---|---|---|
| Maschinen-IDs und Namen | `server/index.js:30`; `src/lib.js:2-5`; `server/bdeAmpel.js:11-12`; `server/bdeParts.js:17-20`; `server/bdeActions.js:14`; `src/staffLib.js` (`responsible`) | ja |
| Maschinenfotos, Farben | `public/machines/*.webp`; `src/lib.js` | ja |
| Odoo-Arbeitsplatzname je Maschine | `src/arbeitsplan.js:7`; `server/odooSync.js:31,33`; `server/bdeAmpel.js:12`; Variable `BDE_MACHINES` (`server/bdeMachines.js:38`) | ja |
| Spuren: QS, "Extern Fertigung", "Extern Oberfläche" | `server/index.js:32` | ja |
| Wochenkapazität 40 h | `server/index.js:33` | ja (Standard, ohnehin in der Oberfläche änderbar) |
| Mitarbeiter, Odoo-IDs, Rollen | `src/staffLib.js:10-18`; `src/avLib.js:4`; `server/bde.js:43-44` | ja |
| Standardzuständigkeiten mit Namen (Material Frank, Werkzeuge Nino, QS Aurel ...) | `src/staffLib.js:36-59` | ja |
| Einarbeitung Nino/Frank (einmaliger Seed) | `server/staff.js:37-41`; `src/Planning.jsx:116` | ja, entfernen |
| Feiertage Bayern | `src/holidays.js:22-24` | ja |
| Odoo-Links `kratosdata.odoo.com` | `src/planLogic.js:27-28` | ja |
| Odoo-Konventionen (Projekt "01 Fertigungsplanung", Stufennamen, FA-Präfix, A-Nummern, MUSTER, Arbeitsgangnamen) | `server/odooSync.js:27-37,77,88,163,559`; `server/bde.js:56-75` | ja |
| Projekt "Gemeinkosten", Aktivitätstyp 6 | `server/bdeOverhead.js:15`; `server/bdeTasks.js:13` (beide schon per Variable) | schon einstellbar |
| Markierungstexte "über Kratos BDE", "· Kratos BDE" | `server/bdeTasks.js:46-48`; `server/bdeQuestions.js:11,17`; `server/bdeOverhead.js:17-19` | nein, intern lassen (sonst Altdaten-Bruch), aber nicht sichtbar machen |
| Arbeitsplatz-IDs 6, 10, 1, 5 in der Odoo-Regel | `docs/odoo-regeln.md` (ops-Liste) | ja (je Kunde anpassen) |
| Titel, Name, Logo, Favicons | `index.html:10`; `src/App.jsx:136`; `src/ui.jsx:25`; `server/login.html:8,67-75`; `public/favicon-*.svg` | ja |
| Login-Hintergrund (Halle) | `public/login/halle.*` | ja |
| KI-Assistent: Name "Talos", Bild, URL, Text "von Kratos" | `server/talosChat.js:7`; `src/Overlays.jsx:287`; `public/talos.jpg`; `server/talosPlan.js:423-425` | ja (oder aus) |
| Benutzername, Cookie-, Speicher-, Cache-, Backup-Namen | `server/index.js:216,1040`; `server/login.js:14,32`; `src/App.jsx:49`; `public/sw.js:11-13` | nein (unkritisch), nur neutralisieren |
| Firmenname im Login-Fuß | `server/login.html:75` | ja |
| Hosting, Repository, Automatisierung an Personenkonten | GitHub-Organisation KRATOS-Systems, Hostinger-Konto, n8n-Abläufe (`docs/bde-n8n-und-steuerung.md`, `BDE_REMINDER_KEY` `server/bde.js:658`), Odoo-Regeln von Hand (`docs/odoo-regeln.md`) | ja, je Kunde eigene Konten, n8n-Teil entbehrlich oder als Vorlage |

Aufwand Entkopplung gesamt: ca. 12 bis 18 Tage (Maschinen und Mitarbeiter je M, Odoo-Konventionen M, Marke M, kleine Dinge S).

## 5. Vergleich A und B in Etappen

Annahme: ein Entwickler, KI-Unterstützung, ein Pilotkunde mit Odoo. Zahlen sind Personentage, grob (Unsicherheit etwa plus/minus 40 Prozent).

**Variante A: je Kunde eine Installation**

| Etappe | Inhalt | Tage |
|---|---|---|
| A1 Recht und Vertrag | Impressum, Datenschutz, AVV, TOM, Unterauftragnehmer, Bedingungen, Preise, Löschkonzept (Texte mit Anwalt) | 6 bis 10 eigene Arbeit plus Anwalt |
| A2 Konfigurierbar | Maschinen, Mitarbeiter, Zuständigkeiten, Feiertage, Marke, Odoo-Konventionen in Kundenkonfiguration und Verwaltungsmaske | 12 bis 18 |
| A3 Absicherung | Pflicht-Passwort, X-Forwarded-For, Header, Sitzungen, Restore nur Leitung | 3 bis 5 |
| A4 Betrieb | Setup-Skript, Odoo-Vorabcheck, Regeln als Import, fester Hosting-Weg (VPS/Docker), Offsite-Backup, Monitoring, Update-Prozess | 8 bis 12 |
| A5 Dokumentation und Support | README, Betriebs- und Admin-Handbuch, Changelog, Lizenzseite, Hilfebilder neutralisieren | 4 bis 6 |
| **Summe A (nur Kunden mit Odoo)** | | **ca. 33 bis 51 Tage (6 bis 10 Wochen)** |

**Variante B: eine Instanz für mehrere Firmen**

Alles aus A, zusätzlich:

| Etappe | Inhalt | Tage |
|---|---|---|
| B1 Mandantenkern | `tenant_id` in allen 21 Tabellen, Datentrennung bei jeder Abfrage, Abfragetests auf Durchgriff | 12 bis 20 |
| B2 Odoo je Mandant | Client je Firma, getrennte Caches, Schlüsselverwaltung verschlüsselt, Ratenbegrenzung je Firma | 8 bis 12 |
| B3 Konten und Rollen | Einzelkonten, Einladung per E-Mail, Passwort vergessen, Rollen Admin/Leitung/Nutzer, Sitzungsverwaltung | 10 bis 15 |
| B4 Betreiberoberfläche | Mandant anlegen/sperren/löschen, Export und Löschung nach Vertragsende, Nutzungsübersicht | 8 bis 12 |
| B5 Abrechnung | Abo, Testphase, Kündigung (Zahlungsanbieter) | 8 bis 15 |
| B6 Betrieb und Recht | Datenbankwechsel (SQLite auf Postgres oder Datei je Mandant), Skalierung, Monitoring, 24/7-tauglicher Betrieb; Sie sind Auftragsverarbeiter für viele Firmen mit fremden Odoo-Zugangsdaten (AVV, TOM, ggf. Zertifizierung) | 10 bis 20 |
| **Summe B** | | **ca. 90 bis 145 Tage (4 bis 7 Monate)** |

**Bewertung:** Variante A braucht weniger als die Hälfte des Aufwands und weniger rechtliches Risiko (jeder Kunde hat seine eigene Datenbank und sein eigenes Odoo, keine Mandantentrennungsfehler möglich). Nachteil: Betriebsaufwand wächst mit jeder Installation (Updates, Backups, Support), ab etwa 8 bis 10 Kunden wird das teuer. Die Etappen A1 bis A5 sind auch Voraussetzung für B, es geht also nichts verloren.

## 6. Eigene Ergänzungen zur Frage "Mehrere Kunden"

- Rollen heute: Team/Leitung nur über Odoo-IDs (`server/bde.js:43-45,372-382`), nicht über Konten. PIN-Verwaltung liegt vollständig in Odoo (`server/bde.js:454`, `docs/bde.md:70`); wer Mitarbeiter anlegt: Odoo plus Code (`src/staffLib.js`).
- Aktivität der Planung (Aufträge, Maschinen, Zählerstände) hat keinerlei Personenbezug und keine Rolle (jeder mit Passwort schreibt).

## 7. Betrieb ohne Odoo

### 7.1 Kopplungsgrad

Odoo-Aufrufe: 102 Stellen `odoo.read`/`odoo.write` in 13 Dateien (`server/bde.js` 17, `bdeActions.js` 15, `bdeLaufzeit.js` 29, `bdeKiosk.js` 7, `bdeOverhead.js` 7, `bdeTasks.js` 10, `bdeMessages.js` 6, `bdeAmpel.js` 2, `bdeQuestions.js` 3, `bdeRechnung.js` 3, `bdeMachines.js`, `bdeParts.js`, `bdePhotos.js` je 1), dazu drei weitere, abgeschriebene Clients mit eigener Anmeldung in `server/odooSync.js:60-73`, `server/odooFiles.js:30-40`, `server/partImages.js:23-33`. Das Transportstück ist also nur halb zentral: `server/odooClient.js` hat eine Erlaubnisliste und Ratenbegrenzung, aber die Odoo-Modelle, Felder und Zustände ("ready", "progress", `mrp.workorder`, `hr.attendance` ...) stehen mitten in der Geschäftslogik der Routen. Es gibt keine Schnittstelle, hinter der man Odoo austauschen könnte. In der Oberfläche erwähnen 20 Dateien Odoo-Daten, die Auftragstabelle trägt Odoo-Spalten (`odoo_ref`, `odoo_id`, `odoo_hours`, `odoo_machine`, `odoo_bom`, `po_id`: `server/index.js:148-175`).

| Funktion | Ohne Odoo | Beleg |
|---|---|---|
| Planung: Maschinenbelegung, Karten, Kapazität, Wochen, freie Tage, Raten | läuft (Aufträge manuell anlegbar) | `server/index.js:395` (POST /api/orders), `:221-260` (Zählerstände), `:261-330`, `:761-800` |
| Maschinen-Board und Messwerte (Zählerstände) | läuft | `server/index.js:221-260` |
| Arbeitsvorbereitung (Checkliste, Termine, Zuständige) | läuft, Namen fest (Befund 5) | `server/index.js:978-1030`; `server/staff.js` |
| Feedback | läuft, Absendername nur mit PIN-Anmeldung (Odoo) | `server/feedback.js:7-8,29-47` |
| Eigene To-dos und Notizen | Speicher läuft (`my_todos`, `my_notes` in SQLite), aber der Zugang hängt an der PIN-Anmeldung über Odoo und `employee_id` ist die Odoo-Mitarbeiternummer | `server/meineNotizen.js:30-48`; `server/bde.js:454` |
| Automatischer Auftragsabgleich, Material-/Liefer-/Stücklistenstatus, Fräszeit-Übernahme | bricht (läuft leer) | `server/odooSync.js:75-110,544-560` |
| Maschine umhängen schreibt Arbeitsplatz in Odoo | teilweise (Planung ja, Odoo-Teil entfällt) | `server/index.js:404-418`; `server/bdeLaufzeit.js:500-505` |
| Stempeln, Team-Tafel, Mein Arbeitsplatz, Stundenkarte | bricht | `server/bde.js:158-181,483-505`; `server/bdeActions.js:24-35` |
| Anmeldung per PIN, Fotos, Ausweisnummer | bricht (PIN wird in Odoo geprüft) | `server/bde.js:454`; `server/bdePhotos.js:27` |
| Kiosk Kommen/Gehen, Anwesenheit | bricht | `server/bdeKiosk.js:3-8,57` (Odoo-Anwesenheitsweg `/hr_attendance/...`, `server/odooClient.js:38-39`) |
| Aufgaben und Rückfragen (Aktivitäten) | bricht | `server/bdeTasks.js:1-3,70`; `server/bdeQuestions.js:50,115` (Teilspeicher `task_messages` in SQLite) |
| Zeiten ohne Auftrag (Gemeinkosten) | bricht | `server/bdeOverhead.js:29-70` (Projekt, Aufgaben, Stundenzettel) |
| Laufzeit je Aufspannung, Arbeitsgänge fertig melden, Auftrag abschließen, weiterer Arbeitsschritt | bricht (Laufzeiten stehen als Notiz im Odoo-Auftrag) | `server/bdeLaufzeit.js:9-13,168,326-328,380,436-442` |
| Stücklisten, MUSTER-Kennzeichnung | bricht | `server/odooSync.js:37-50,83` |
| Zeichnungen und Dateien am Artikel, Teilebilder | bricht (Zwischenspeicher `part_files`, `file_cache`, `part_images` nur Kopien) | `server/odooFiles.js:46-66`; `server/partImages.js` |
| Rechnungsvorbereitung | bricht | `server/bdeRechnung.js:7,20-37` |
| KI-Assistent | unabhängig von Odoo, hängt aber am Talos-Dienst | `server/talosChat.js:7` |
| Backup, Offline-Stand | läuft | `server/backupAuto.js`; `public/sw.js` |

### 7.2 Eigene Datenhaltung heute

SQLite (`server/index.js:37-39`), 21 Tabellen: `readings`, `settings`, `free_days`, `free_days_seeded`, `week_capacity`, `orders`, `plan_settings`, `plan_rates`, `av_checks`, `staff_defaults`, `staff_info`, `order_staff`, `my_todos`, `my_notes`, `feedback`, `task_messages`, `task_reads`, `odoo_seen`, `odoo_sync`, sowie Zwischenspeicher `part_files`, `file_cache`, `part_images`. Das ist die Planungsseite und die persönlichen Sachen.

Nur in Odoo liegen (die App schreibt laut `server/bde.js:3-4` ausdrücklich keine Zeiten): Mitarbeiterstamm mit PIN, Ausweisnummer, Foto, Resturlaub und Arbeitszeitmodell; Anwesenheit (`hr.attendance`); Stempelzeiten und Maschinenläufe (`mrp.workcenter.productivity`); Fertigungsaufträge, Arbeitsgänge und Laufzeiten (als Notizen im Auftrag); Stücklisten und Arbeitspläne; Aufgaben als Aktivitäten; Zeichnungen und Anhänge; Verkaufs- und Einkaufsaufträge; Projekt/Stundenzettel für Gemeinkosten; Reklamationen.

### 7.3 Aufwand für einen Odoo-Adapter mit eigener Datenhaltung als Standard

Zielbild: Eine Schnittstelle "Betriebsdaten" mit Methoden wie `mitarbeiter()`, `pinPruefen()`, `anwesenheit()`, `arbeitsgaenge()`, `starten()/stoppen()`, `offeneAuftraege()`, `aufgaben()`, `dateien()`. Standard-Umsetzung: eigene SQLite-Tabellen. Optional: Odoo-Konnektor als zweite Umsetzung des gleichen Vertrags.

| Etappe | Inhalt | Aufwand |
|---|---|---|
| E0 Schnitt legen | Die vier Odoo-Clients zu einem zusammenführen; die 102 Aufrufe nach Fachbegriffen gruppieren (Mitarbeiter, Anwesenheit, Arbeitsgang/Zeit, Auftrag, Aufgabe, Datei, Projekt-Zeiten); Schnittstelle definieren; Odoo-Umsetzung dahinter verschieben, bestehende Tests grün halten | L (ca. 10 bis 15 Tage) |
| E1 Eigene Stammdaten | Tabellen für Mitarbeiter (Name, PIN-Hash, Ausweisnummer, Rolle, Foto), Maschinen/Arbeitsplätze, Arbeitsgangvorlagen; Verwaltungsmasken; PIN-Anmeldung lokal | M (5 bis 8 Tage) |
| E2 Eigene Aufträge und Arbeitsgänge | Aufträge/Positionen aus der Planung um Arbeitsgänge, Soll-/Ist-Zeiten, Status erweitern (die Tabelle `orders` ist der Kern), Auftrag manuell/Import per CSV | L (10 bis 15 Tage) |
| E3 Eigene Zeiterfassung | Stempeln je Arbeitsgang und Maschine, Anwesenheit Kommen/Gehen, Kiosk, Wochenkarte, Prüfung gegen Zählerstände; neue Tabellen mit Aufbewahrungsfristen (Beschäftigtendaten) | L (12 bis 18 Tage) |
| E4 Aufgaben und Dateien | Aufgaben/Rückfragen als eigene Tabelle (Teilspeicher existiert), Dateiablage je Position (Zeichnung/STEP) mit Upload statt Odoo-Anhang | M (6 bis 10 Tage) |
| E5 Odoo-Konnektor | Vorhandene Logik hinter die Schnittstelle, Zuordnung Odoo-Objekte auf Standardmodell, Kundenkonfiguration (Abschnitt 4) | M (5 bis 8 Tage, ein Teil ist in E0 erledigt) |
| E6 Prüfung | Tests gegen beide Umsetzungen mit denselben Szenarien | M (4 bis 6 Tage) |
| **Summe** | | **ca. 52 bis 80 Tage (10 bis 16 Wochen)** zusätzlich zu A |

Hinweis: Das ist faktisch der Bau eines kleinen eigenen MES (Fertigungsleitstand) neben dem Odoo-Anschluss. Wer nur "Planung ohne Odoo" verkaufen will, kommt mit E0 (nur Planungsteil), E1 und dem Abschalten der Odoo-Bereiche in der Oberfläche aus: M, ca. 12 bis 18 Tage. Das ist als Einstiegsprodukt ohne Stempeln sinnvoll.

### 7.4 Empfehlung Architektur

- **Eine Codebasis, Konfiguration je Kunde**: Kundendatei (oder Konfigurationstabelle) mit Firmenname, Logo, Farbe, Bundesland, Maschinen (Name, Foto, Odoo-Arbeitsplatz), Mitarbeiter (Rolle, PIN-Verfahren), Arbeitsgangvorlagen (Rüsten, Fräsen, Programmieren, QS), Schichtmodell, Konnektor (aus/Odoo), Odoo-Konventionen, KI-Assistent an/aus, Funktionsschalter für Beschäftigtendaten (Anwesenheit, Maschinenzeit-Prüfung). Alles aus Abschnitt 4 landet hier.
- **Einzelinstanz je Kunde (Variante A) als Start**, begründet durch: kleine Kunden mit wenigen Dutzend Beschäftigten, Beschäftigtendaten mit hoher Sensibilität (Trennung "von Natur aus"), kein Risiko eines Datenübergriffs zwischen Firmen, SQLite passt zu einer Firma, Kunden-Odoo-Schlüssel bleiben beim Kunden bzw. in dessen Instanz, einfacher AVV. Je Kunde ein kleiner VPS oder Container, Updates per Skript. Aufwand wie A (ca. 33 bis 51 Tage) plus Adapter-Weg 7.3 je nach Produktumfang.
- **Mandantenfähigkeit (B) erst später**, wenn Betrieb je Kunde zur Last wird (ab ca. 8 bis 10 Kunden) und der Adapter existiert; dann ist B1 bis B6 (ca. 56 bis 94 Tage zusätzlich) sinnvoll, weil bis dahin die Konfigurationsschicht und die eigene Datenhaltung stehen. Zwei Dinge schon jetzt so bauen, dass B nicht verbaut wird: alle Kundenwerte nur aus der Konfiguration lesen (keine Konstanten im Code), Datenzugriff nur über die neue Schnittstelle.
- Im Vertrieb ehrlich trennen: "Planung und Kennzahlen ohne Odoo" (sofort nach A1 bis A5 plus Teil E) und "Betriebsdatenerfassung mit Odoo" (nach A1 bis A5 plus E5); die eigene Zeiterfassung (E2/E3) erst bei Nachfrage.

## 8. Nicht geprüft (mit Grund)

- Live-App hinter dem Login: keine Zugangsdaten, daher keine Funktionsprüfung, keine Sicht auf Oberflächentexte nach Login; nur `/login`, `/impressum`, `/datenschutz`, `/robots.txt` per GET (alle außer `/login` 401).
- Serverstandort/Rechenzentrum bei Hostinger und dortige Verträge: nicht aus dem Code erkennbar.
- `odoo-mcp` (Talos-Kern, Anthropic-Anbindung, Datenfluss): anderes Projekt, nicht Teil der Prüfung; Aussage "vermutlich Anthropic" beruht auf Projektkontext, nicht auf Dashboard-Code.
- Ob die genutzten Odoo-Module (Arbeitsgänge mit Mitarbeiter-Stempeln, Qualität, Anwesenheits-Kiosk) Enterprise-Funktionen sind und ob JSON-2 in allen Odoo-19-Ausführungen (Online, Odoo.sh, On-Premise, Community) verfügbar ist: nicht geprüft, vor Zusage klären.
- Brute-Force-Schutz hinter Proxy (Befund 8): nur aus dem Code abgeleitet, kein aktiver Test (Scans ausgeschlossen).
- Transitive npm-Lizenzen und bekannte Schwachstellen (`npm audit`): nicht ausgeführt (nur lesen, und `package.json`/Lockdatei dürfen nicht angefasst werden); es wurden nur die 14 direkten Pakete aus `node_modules` gelesen.
- Reife von `node:sqlite` in Node 24 für Dauerbetrieb: nicht neu recherchiert.
- Bild-/Videorechte, Inhalt der Hilfe-Screenshots (binär): Herkunft nicht prüfbar, Inhalt nicht Bild für Bild angesehen.
- Tests (`scripts/test*.mjs`): nicht ausgeführt (würden Dateien/Ports berühren).
- Ordner `design/`, `package.json`, `package-lock.json`: wie angewiesen nicht angefasst (nur `package.json` gelesen).
- Rechtliche Bewertungen (DSGVO, Beschäftigtendatenschutz, Betriebsrat, Markenrecht Odoo/DMG): nur benannt, nicht bewertet.
