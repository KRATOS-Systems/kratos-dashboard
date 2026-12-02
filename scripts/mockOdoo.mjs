// Test-Odoo für die Betriebsdatenerfassung: bildet die benutzten Odoo-19-Schnittstellen im Speicher nach (JSON-2 und den Kiosk-Weg),
// damit Stempeln, Wechseln, Endzeit und Kommen/Gehen ohne echtes Odoo geprüft werden können. Nichts davon erreicht die echte Instanz.
//
// Start:  node scripts/mockOdoo.mjs   (Port 8069, Kiosk-Schlüssel "mocktoken")
// Danach den Server mit BDE_ODOO_URL=http://localhost:8069 BDE_ODOO_API_KEY=test BDE_WRITE=1 starten.
// GET /__log zeigt alle schreibenden Aufrufe, GET /__state die Daten.

import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 8069);
const API_USER = 2;
const now = () => Date.now();
const fmt = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
const parse = (s) => Date.parse(s.replace(" ", "T") + "Z");
const ago = (h) => fmt(now() - h * 3600000);
const day = (n) => new Date(now() + n * 86400000).toISOString().slice(0, 10);

// Welche Felder verweisen auf welches Modell (für [id, Name] und Pfade wie production_id.name)
const M2O = {
  "hr.employee": { user_id: "res.users", resource_calendar_id: "resource.calendar" },
  "hr.attendance": { employee_id: "hr.employee" },
  "mrp.workorder": { production_id: "mrp.production", workcenter_id: "mrp.workcenter", product_id: "product.product" },
  "mrp.production": { product_id: "product.product", bom_id: "mrp.bom" },
  "sale.order": { partner_id: "res.partner" },
  "mrp.workcenter.productivity": { employee_id: "hr.employee", user_id: "res.users", workorder_id: "mrp.workorder", workcenter_id: "mrp.workcenter", production_id: "mrp.production" },
  "hr.leave.allocation": { employee_id: "hr.employee" },
  "quality.alert": { product_id: "product.product", product_tmpl_id: "product.template", production_id: "mrp.production" },
  "product.product": { product_tmpl_id: "product.template" },
  "mail.activity": { activity_type_id: "mail.activity.type", user_id: "res.users", create_uid: "res.users" },
  "res.users": { partner_id: "res.partner" },
  "project.task": { project_id: "project.project", stage_id: "project.task.type", sale_order_id: "sale.order" },
  "account.analytic.line": { project_id: "project.project", task_id: "project.task", employee_id: "hr.employee" },
  "discuss.channel.member": { partner_id: "res.partner", channel_id: "discuss.channel" },
  "mail.message": { author_id: "res.partner" },
  "mail.notification": { res_partner_id: "res.partner", mail_message_id: "mail.message" },
};
const O2M = { "product.template": { product_variant_ids: ["product.product", "product_tmpl_id"] } };

const T = {
  "res.users": [{ id: 2, name: "Alexander Meimeteas", partner_id: 3 }, { id: 25, name: "Frank Häckl", partner_id: 41 }, { id: 30, name: "Aurel Rama", partner_id: 42 }, { id: 29, name: "Nino Posset", partner_id: 43 }],
  // Zeiten ohne Auftrag: Projekt Gemeinkosten mit Aufgaben, Stundenzettel
  "project.project": [{ id: 1, name: "Internal" }, { id: 18, name: "Gemeinkosten" }, { id: 6, name: "01 Fertigungsplanung" }],
  "project.task.type": [{ id: 68, name: "DMG M1" }, { id: 46, name: "DMG 40 EVO" }, { id: 42, name: "Geliefert & Abgerechnet" }],
  "project.task": [
    { id: 3, name: "Time Off", project_id: 1, sequence: 10 },
    { id: 699, name: "AV / Planung allgemein", project_id: 18, sequence: 10 },
    { id: 700, name: "QS allgemein", project_id: 18, sequence: 10 },
    { id: 701, name: "Instandhaltung", project_id: 18, sequence: 10 },
    { id: 702, name: "Unterbrechung", project_id: 18, sequence: 10 },
    // Odoo-Fertigungsplanung: A01365 steht offen auf der M1 (Original) und als Kopie bei 40 EVO, A00958 ist schon geliefert
    { id: 900, name: "A01365 - AV LT: 30.10. (Kopie)", project_id: 6, stage_id: 46, state: "03_approved", sale_order_id: 1365 },
    { id: 901, name: "A01365 - AV LT: 30.10.", project_id: 6, stage_id: 68, state: "03_approved", sale_order_id: 1365 },
    { id: 902, name: "A00958 - AV Rahmenvertrag", project_id: 6, stage_id: 42, state: "03_approved", sale_order_id: 958 },
  ],
  "account.analytic.line": [
    { id: 2600, name: "07:00–07:30 · Kratos BDE", date: day(0), unit_amount: 0.5, employee_id: 1, project_id: 18, task_id: 701, create_date: ago(3) },
  ],
  // Odoo-Nachrichten: Chats und Posteingang (für das kleine Fenster)
  "res.partner": [{ id: 3, name: "Alexander Meimeteas" }, { id: 41, name: "Frank Häckl" }, { id: 42, name: "Aurel Rama" }, { id: 43, name: "Nino Posset" }],
  "discuss.channel": [
    { id: 70, name: "Frank Häckl, Aurel Rama", channel_type: "chat" },
    { id: 71, name: "Fertigung", channel_type: "group" },
    { id: 72, name: "allgemein", channel_type: "channel" },
    { id: 73, name: "Frank Häckl, Nino Posset", channel_type: "chat" },
  ],
  "discuss.channel.member": [
    { id: 1, partner_id: 42, channel_id: 70, message_unread_counter: 2 },
    { id: 2, partner_id: 41, channel_id: 70, message_unread_counter: 0 },
    { id: 3, partner_id: 42, channel_id: 71, message_unread_counter: 1 },
    { id: 4, partner_id: 42, channel_id: 72, message_unread_counter: 5 },
    { id: 5, partner_id: 43, channel_id: 73, message_unread_counter: 1 },
  ],
  "mail.message": [
    { id: 900, model: "discuss.channel", res_id: 70, message_type: "comment", author_id: 41, body: "<p>Kannst du kurz in die Halle kommen? Die <b>Spannbacken</b> passen nicht.</p>", date: ago(0.2), record_name: false, subject: false },
    { id: 901, model: "discuss.channel", res_id: 71, message_type: "comment", author_id: 43, body: "<p>Material für FA01307 ist da</p>", date: ago(1), record_name: false, subject: false },
    { id: 902, model: "discuss.channel", res_id: 73, message_type: "comment", author_id: 41, body: "<p>Privat an Nino</p>", date: ago(0.5), record_name: false, subject: false },
    { id: 903, model: "mrp.production", res_id: 1307, message_type: "comment", author_id: 3, body: "<p>@Aurel Rama bitte Erstmuster vor Serienstart prüfen</p>", date: ago(2), record_name: "FA01307", subject: false },
    // Programmlaufzeiten des früheren Auftrags FA01100 (Wiederholteil), wie die App sie als Notiz ablegt
    { id: 910, model: "mrp.production", res_id: 1100, message_type: "comment", author_id: 3, body: "<p><b>Aufspannungen:</b> 2 (Aurel Rama, 29.09.2026)</p>", date: ago(24 * 30), record_name: "FA01100", subject: false },
    { id: 911, model: "mrp.production", res_id: 1100, message_type: "comment", author_id: 3, body: "<p><b>Laufzeit Aufspannung 1:</b> 7:30 Min:Sek für 1 Teil = 7:30 je Stück (Aurel Rama, 29.09.2026)</p>", date: ago(24 * 30), record_name: "FA01100", subject: false },
    { id: 912, model: "mrp.production", res_id: 1100, message_type: "comment", author_id: 3, body: "<p><b>Laufzeit Aufspannung 2:</b> 12:00 Min:Sek für 2 Teile = 6:00 je Stück (Aurel Rama, 29.09.2026)</p>", date: ago(24 * 30), record_name: "FA01100", subject: false },
  ],
  "mail.notification": [
    { id: 1, res_partner_id: 42, mail_message_id: 903, notification_type: "inbox", is_read: false },
    { id: 2, res_partner_id: 43, mail_message_id: 903, notification_type: "inbox", is_read: true },
  ],
  "resource.calendar": [{ id: 1, name: "Standard 40h / Woche", hours_per_week: 40 }, { id: 8, name: "Standard 30h/ Woche", hours_per_week: 30 }],
  "res.company": [{ id: 1, name: "KRATOS", attendance_kiosk_key: "mocktoken" }],
  "hr.employee": [
    { id: 1, name: "Alexander Meimeteas", user_id: 2, barcode: "0001730224", pin: "1111", resource_calendar_id: 1, total_overtime: 12.5 },
    { id: 2, name: "Aurel Rama", user_id: 30, barcode: "0001707183", pin: "2222", resource_calendar_id: 1, total_overtime: 3.25 },
    { id: 3, name: "Frank Häckl", user_id: 25, barcode: "0000698310", pin: "3333", resource_calendar_id: 1, total_overtime: -1.5 },
    { id: 5, name: "Alexander Barsukov", user_id: false, barcode: false, pin: false, resource_calendar_id: 1, total_overtime: 0 },
    { id: 10, name: "Dardan Rama", user_id: false, barcode: false, pin: false, resource_calendar_id: 1, total_overtime: 0 },
    { id: 11, name: "Nino Posset", user_id: 29, barcode: "0001729396", pin: "4444", resource_calendar_id: 8, total_overtime: 6 },
    { id: 14, name: "Thomas", user_id: false, barcode: false, pin: false, resource_calendar_id: 1, total_overtime: 0 },
  ],
  "mrp.workcenter": [
    // mit MOCK_POOL_NEU=1 heißen die Sammelplätze wie seit dem 17.11.2026 in Odoo
    { id: 1, name: process.env.MOCK_POOL_NEU ? "Fräsen (Maschine offen)" : "FRÄSEN" },
    { id: 5, name: "QUALITÄTSSICHERUNG (QS)" },
    { id: 6, name: "CAM-PROGRAMMIERUNG" },
    { id: 10, name: process.env.MOCK_POOL_NEU ? "Rüsten (Maschine offen)" : "RÜSTEN" },
    { id: 14, name: "DMU 40 EVO" },
    { id: 16, name: "DMU 40 EVO Rüsten" },
    { id: 15, name: "DMG M1" },
    { id: 17, name: "DMG M1 Rüsten" },
    { id: 21, name: "DMU 50" },
    { id: 22, name: "DMU 50 Rüsten" },
    // nur mit MOCK_ARBEITSPLAN=1 (Umstellen der Maschine beim Ziehen der Karte): POS H 800 U samt Rüsten
    ...(process.env.MOCK_ARBEITSPLAN ? [{ id: 23, name: "POS H 800 U" }, { id: 24, name: "POS H 800 U Rüsten" }] : []),
  ],
  "product.template": [{ id: 70, name: "Grundplatte" }, { id: 71, name: "Motorplatte" }],
  // Stücklisten: 901 normal, 902 mit der Referenz MUSTER (Platzhalterwerte)
  "mrp.bom": [{ id: 901, name: "Grundplatte", code: false }, { id: 902, name: "Motorplatte", code: "MUSTER" }],
  "product.product": [
    { id: 2901, name: "Grundplatte Bauteilaufnahme", default_code: "KSS.P2322-361", product_tmpl_id: 70 },
    { id: 2902, name: "Motorplatte für RFID", default_code: "212-12-025_R4", product_tmpl_id: 71 },
  ],
  "mrp.production": [
    { id: 1307, name: "FA01307", product_id: 2901, state: "confirmed", origin: "A01365", product_qty: 10, qty_producing: 0 },
    { id: 1070, name: "FA01070", product_id: 2902, state: "progress", origin: "A00958" },
    // früherer, erledigter Auftrag desselben Artikels (Wiederholteil)
    { id: 1100, name: "FA01100", product_id: 2901, state: "done", origin: "A01100" },
    // offener Auftrag, der in keiner Odoo-Planungsaufgabe steht (nur mit MOCK_A01378=1, für POST /api/odoo/nachholen)
    // Arbeitspläne zum Umstellen der Maschine (nur mit MOCK_ARBEITSPLAN=1): 1310 noch nichts begonnen, 1311 Fräsen läuft, 1312 zwei Fräsen, 1313 Sammelplätze, 1314 wie 1310
    ...(process.env.MOCK_ARBEITSPLAN
      ? [1310, 1311, 1312, 1313, 1314, 1315].map((id) => ({ id, name: `FA0${id}`, product_id: 2902, state: "confirmed", origin: `A0${id + 100}`, product_qty: 5, qty_producing: 0 }))
      : []),
    // Vollständigkeit der Kundenaufträge (nur mit MOCK_ENTWURF=1), nach den echten Fällen vom 12.11.2026:
    //   Entwürfe zu bestätigten Kundenaufträgen (müssen in die AV, überfällig): FA01322 (A01422), FA01309 (A01385), FA01334 (A01444)
    //   draußen bleiben: FA01323 (nur Angebot), FA00364 (Altlast 2025), FA01300 (geliefert), FA00978 (storniert), FA01391 (Testauftrag)
    //   FA01122 (A01162): bestätigt und alt, für das einmalige Nachholen; FA01023 (A01043): erledigt, Lieferung offen
    ...(process.env.MOCK_ENTWURF
      ? [
          { id: 1322, name: "FA01322", product_id: 2903, state: "draft", origin: "A01422", product_qty: 60, date_deadline: "2026-11-05 08:00:00", create_date: "2026-10-27 09:00:00" },
          { id: 1309, name: "FA01309", product_id: 2904, state: "draft", origin: "A01385", product_qty: 2, date_deadline: "2026-11-05 07:00:00", create_date: "2026-10-21 09:00:00" },
          { id: 1334, name: "FA01334", product_id: 2905, state: "draft", origin: "A01444", product_qty: 8, date_deadline: "2026-11-06 14:00:00", create_date: "2026-10-27 14:00:00" },
          { id: 1323, name: "FA01323", product_id: 2902, state: "draft", origin: "A01423", product_qty: 5, create_date: ago(24) },
          { id: 1324, name: "FA00364", product_id: 2901, state: "draft", origin: "A00380", product_qty: 1, create_date: "2025-04-14 13:01:16" },
          { id: 1300, name: "FA01300", product_id: 2901, state: "draft", origin: "A01406", product_qty: 1, create_date: "2026-10-14 09:00:00" },
          { id: 978, name: "FA00978", product_id: 2901, state: "draft", origin: "A00978", product_qty: 3, create_date: "2026-01-08 09:00:00" },
          { id: 1391, name: "FA01391", product_id: 2906, state: "confirmed", origin: "TEST Arbeitsplan, nicht fertigen", product_qty: 10, create_date: ago(24) },
          { id: 1122, name: "FA01122", product_id: 2902, state: "confirmed", origin: "A01162", product_qty: 12, date_deadline: "2026-05-14 14:00:00", create_date: "2026-04-21 08:00:00" },
          { id: 1023, name: "FA01023", product_id: 2901, state: "done", origin: "A01043", product_qty: 4, create_date: "2026-02-11 14:00:00" },
        ]
      : []),
    ...(process.env.MOCK_A01378 ? [{ id: 1302, name: "FA01302", product_id: 2902, state: "confirmed", origin: "A01378" }, { id: 1304, name: "FA01304", product_id: 2902, state: "confirmed", origin: "A01379" }] : []),
  ],
  "mrp.workorder": [
    // Fräsen von FA01302 auf der DMU 40 EVO mit 10 Stunden Plan (nur mit MOCK_A01378=1)
    ...(process.env.MOCK_A01378 ? [{ id: 6514, name: "Fräsen", sequence: 2, production_id: 1304, workcenter_id: 14, product_id: 2902, state: "blocked", duration_expected: 60000, duration: 0, qty_production: 1000 }, { id: 6513, name: "Fräsen", sequence: 2, production_id: 1302, workcenter_id: 14, product_id: 2902, state: "blocked", duration_expected: 600, duration: 0, qty_production: 4 }] : []),
    ...(process.env.MOCK_ARBEITSPLAN
      ? [
          // 1310 und 1314: Rüsten und Fräsen auf der EVO, noch nichts begonnen
          ...[1310, 1314].flatMap((p, k) => [
            { id: 7100 + k * 10, name: "Rüsten", sequence: 1, production_id: p, workcenter_id: 16, product_id: 2902, state: "ready", duration_expected: 60, duration: 0 },
            { id: 7101 + k * 10, name: "Fräsen", sequence: 2, production_id: p, workcenter_id: 14, product_id: 2902, state: "blocked", duration_expected: 300, duration: 0, qty_production: 5 },
            { id: 7102 + k * 10, name: "Qualitätssicherung", sequence: 3, production_id: p, workcenter_id: 5, product_id: 2902, state: "blocked", duration_expected: 0, duration: 0 },
          ]),
          // 1311: Rüsten fertig, Fräsen läuft schon mit Zeit
          { id: 7200, name: "Rüsten", sequence: 1, production_id: 1311, workcenter_id: 16, product_id: 2902, state: "done", duration_expected: 60, duration: 45 },
          { id: 7201, name: "Fräsen", sequence: 2, production_id: 1311, workcenter_id: 14, product_id: 2902, state: "progress", duration_expected: 300, duration: 30, qty_production: 5 },
          // 1312: zwei Fräsen, eins auf der EVO, das zweite auf der M1
          { id: 7300, name: "Rüsten", sequence: 1, production_id: 1312, workcenter_id: 16, product_id: 2902, state: "ready", duration_expected: 60, duration: 0 },
          { id: 7301, name: "Fräsen", sequence: 2, production_id: 1312, workcenter_id: 14, product_id: 2902, state: "blocked", duration_expected: 300, duration: 0, qty_production: 5 },
          { id: 7302, name: "Rüsten", sequence: 3, production_id: 1312, workcenter_id: 17, product_id: 2902, state: "blocked", duration_expected: 60, duration: 0 },
          { id: 7303, name: "Fräsen", sequence: 4, production_id: 1312, workcenter_id: 15, product_id: 2902, state: "blocked", duration_expected: 300, duration: 0, qty_production: 5 },
          // 1313: Sammelplätze FRÄSEN und RÜSTEN
          { id: 7400, name: "Rüsten", sequence: 1, production_id: 1313, workcenter_id: 10, product_id: 2902, state: "ready", duration_expected: 60, duration: 0 },
          { id: 7401, name: "Fräsen", sequence: 2, production_id: 1313, workcenter_id: 1, product_id: 2902, state: "blocked", duration_expected: 300, duration: 0, qty_production: 5 },
          // 1315: in Arbeitsgänge aufgeteilt (wie FA01354 am 02.12.2026): AG 1 noch auf den Platzhaltern, AG 2 schon auf der M1
          { id: 7500, name: "Rüsten", sequence: 1, production_id: 1315, workcenter_id: 10, product_id: 2902, state: "blocked", duration_expected: 0, duration: 0 },
          { id: 7501, name: "Fräsen", sequence: 2, production_id: 1315, workcenter_id: 1, product_id: 2902, state: "blocked", duration_expected: 0, duration: 0, qty_production: 5 },
          { id: 7502, name: "Rüsten", sequence: 3, production_id: 1315, workcenter_id: 17, product_id: 2902, state: "blocked", duration_expected: 60, duration: 0 },
          { id: 7503, name: "Fräsen", sequence: 4, production_id: 1315, workcenter_id: 15, product_id: 2902, state: "blocked", duration_expected: 660, duration: 0, qty_production: 5 },
        ]
      : []),
    { id: 5000, name: "Fräsen", production_id: 1100, workcenter_id: 1, product_id: 2901, state: "done", duration_expected: 60, duration: 300, qty_production: 10 },
    { id: 6531, name: "Programmierung", sequence: 0, production_id: 1307, workcenter_id: 6, product_id: 2901, state: "ready", duration_expected: 900, duration: 0 },
    { id: 6532, name: "Rüsten", sequence: 1, production_id: 1307, workcenter_id: 10, product_id: 2901, state: "blocked", duration_expected: 120, duration: 0 },
    { id: 6533, name: "Fräsen", sequence: 2, production_id: 1307, workcenter_id: 1, product_id: 2901, state: "blocked", duration_expected: 60, duration: 0, qty_production: 10 },
    { id: 6534, name: "Qualitätssicherung", sequence: 3, production_id: 1307, workcenter_id: 5, product_id: 2901, state: "blocked", duration_expected: 0, duration: 0 },
    { id: 5590, name: "Fräsen", production_id: 1070, workcenter_id: 1, product_id: 2902, state: "progress", duration_expected: 0, duration: 0 },
    { id: 5591, name: "Qualitätssicherung", production_id: 1070, workcenter_id: 5, product_id: 2902, state: "ready", duration_expected: 60, duration: 0 },
  ],
  "mrp.workcenter.productivity": [
    // vergessener Maschinenlauf (wie FA01070 seit Juni)
    { id: 4157, employee_id: 2, user_id: 30, workorder_id: 5590, workcenter_id: 1, production_id: 1070, date_start: ago(24 * 140), date_end: false, description: false },
    // Aurel: Programmierung gestern beendet (für "Weiter")
    { id: 4200, employee_id: 2, user_id: 30, workorder_id: 6531, workcenter_id: 6, production_id: 1307, date_start: ago(26), date_end: ago(24), description: false },
  ],
  "hr.attendance": [
    { id: 1, employee_id: 2, check_in: ago(3), check_out: false, worked_hours: 0 },
    { id: 2, employee_id: 3, check_in: ago(2), check_out: false, worked_hours: 0 },
  ],
  "hr.leave.allocation": [
    { id: 14, employee_id: 2, number_of_days: 30, leaves_taken: 23, state: "validate", date_from: "2026-01-01", date_to: "2027-03-31" },
    { id: 8, employee_id: 3, number_of_days: 30, leaves_taken: 24, state: "validate", date_from: "2026-01-01", date_to: "2026-12-31" },
  ],
  "sale.order": [{ id: 1365, name: "A01365" }, { id: 958, name: "A00958" }, { id: 1378, name: "A01378" },
    ...(process.env.MOCK_ENTWURF
      ? [
          { id: 1422, name: "A01422", state: "sale", delivery_status: "pending", partner_id: 136, date_order: "2026-10-27 08:30:00", commitment_date: "2026-11-05 08:00:00" },
          { id: 1385, name: "A01385", state: "sale", delivery_status: "pending", partner_id: 187, date_order: "2026-10-21 09:42:04", commitment_date: "2026-11-05 07:00:00", client_order_ref: "723835" },
          { id: 1444, name: "A01444", state: "sale", delivery_status: "pending", partner_id: 138, date_order: "2026-10-27 14:10:53", commitment_date: "2026-11-06 14:00:00" },
          { id: 1423, name: "A01423", state: "draft", partner_id: 138, date_order: "2026-10-26 14:11:33" },
          { id: 380, name: "A00380", state: "sale", delivery_status: "pending", partner_id: 138, date_order: "2025-04-14 10:00:00" },
          { id: 1406, name: "A01406", state: "sale", delivery_status: "full", partner_id: 138, date_order: "2026-10-14 08:00:00" },
          { id: 978, name: "A00978", state: "cancel", delivery_status: false, partner_id: 138, date_order: "2026-01-08 08:00:00" },
          { id: 1162, name: "A01162", state: "sale", delivery_status: "pending", partner_id: 136, date_order: "2026-04-21 06:25:04", commitment_date: "2026-05-14 14:00:00" },
          // gefertigt, aber noch nicht geliefert
          { id: 1043, name: "A01043", state: "sale", delivery_status: "pending", partner_id: 138, date_order: "2026-02-11 13:36:21", commitment_date: "2026-03-06 13:00:00" },
          // weder Fertigungsauftrag noch Einkauf
          { id: 1109, name: "A01109", state: "sale", delivery_status: "pending", partner_id: 108, date_order: "2026-03-16 10:27:03", commitment_date: "2026-04-13 11:00:00" },
          // nur Servicetechniker: es gibt nichts zu fertigen, gehört nicht in die Warnliste
          { id: 9991, name: "A09991", state: "sale", delivery_status: "pending", partner_id: 108, date_order: "2026-10-20 09:00:00", commitment_date: "2026-11-10 09:00:00" },
          // nur Einkauf (Fremdfertigung)
          { id: 1446, name: "A01446", state: "sale", delivery_status: "pending", partner_id: 138, date_order: "2026-11-02 12:00:11", commitment_date: "2026-11-18 11:00:00" },
        ]
      : []),
  ],
  "mail.activity.type": [{ id: 1, name: "To-do" }, { id: 2, name: "Anruf" }, { id: 4, name: "E-Mail" }],
  "mail.activity": [
    { id: 501, activity_type_id: 1, user_id: 30, create_uid: 25, summary: "Programm für Grundplatte prüfen", note: "<p>Bohrbild mit <b>Zeichnung</b> abgleichen</p>", date_deadline: day(-2), res_model: "mrp.production", res_id: 1307, res_name: "FA01307", date_done: false },
    { id: 502, activity_type_id: 2, user_id: 30, summary: "Lieferant wegen Material anrufen", note: false, date_deadline: day(0), res_model: "purchase.order", res_id: 77, res_name: "P00077", date_done: false },
    { id: 503, activity_type_id: 1, user_id: 30, summary: false, note: false, date_deadline: day(3), res_model: "knowledge.article", res_id: 5, res_name: "Arbeitsanweisung Rüsten", date_done: false },
    { id: 504, activity_type_id: 1, user_id: 25, summary: "Prüfplan freigeben", note: false, date_deadline: day(1), res_model: "mrp.production", res_id: 1070, res_name: "FA01070", date_done: false },
  ],
  "quality.alert": [{ id: 1, name: "QA001", title: "Bohrung Ø8 außer Toleranz", product_id: false, product_tmpl_id: 70, production_id: false, date_close: false }],
};
// Zur Vollständigkeitsprüfung: Kunden, weitere Artikel und der Einkauf (nur mit MOCK_ENTWURF=1)
if (process.env.MOCK_ENTWURF) {
  T["res.partner"].push({ id: 136, name: "Ernst Meck GmbH" }, { id: 186, name: "ACS Armoured Car Systems GmbH", is_company: true, phone: "+49 9131 555 0100", email: "info@acs.example" }, { id: 187, name: "ACS Armoured Car Systems GmbH, Markus Fuss", email: "einkauf@acs.example", phone: "+49 9131 555 0142", parent_id: 186, function: "Einkauf", type: "contact" }, { id: 188, name: "Petra Lang", parent_id: 186, function: "Disposition", phone: "+49 9131 555 0150", email: "p.lang@acs.example", type: "contact" }, { id: 138, name: "Schneider Gmbh & Co. KG" }, { id: 108, name: "Konecranes GmbH" });
  M2O["res.partner"] = { ...(M2O["res.partner"] || {}), parent_id: "res.partner" };
  T["product.product"].push(
    { id: 2903, name: "Flach 40x20, 70lg.", default_code: "89058665", product_tmpl_id: 70 },
    { id: 2904, name: "Bundbuchse", default_code: "SK966-114100.005.0", product_tmpl_id: 70 },
    { id: 2905, name: "Führungsschlitten", default_code: "042-69-017", product_tmpl_id: 70 },
    { id: 2906, name: "TEST Arbeitsplan", default_code: false, product_tmpl_id: 70 }
  );
  T["purchase.order"] = [
    { id: 602, name: "P00602", origin: "A01446", state: "purchase", receipt_status: "pending", partner_id: 138, date_order: "2026-11-03 11:00:00" },
    // Material für Fertigungsaufträge: FA01334 bestellt, Ware kommt in 12 Tagen; FA01122 nur angefragt; FA01309 schon eingegangen
    { id: 620, name: "P00620", origin: "FA01334", state: "purchase", receipt_status: "pending", partner_id: 138, date_order: ago(48), date_planned: day(12) + " 07:00:00" },
    { id: 621, name: "P00621", origin: "FA01122, FA09999", state: "draft", receipt_status: false, partner_id: 138, date_order: ago(24), date_planned: day(3) + " 07:00:00" },
    { id: 622, name: "P00622", origin: "FA01309", state: "purchase", receipt_status: "full", partner_id: 187, date_order: ago(72), date_planned: day(-1) + " 07:00:00" },
  ];
  T["purchase.order.line"] = [];
  // Positionen der Kundenaufträge (für die Regel "nur Dienstleistung"): A01109 hat Ware, A09991 nur Servicetechniker
  T["sale.order.line"] = [
    { id: 90001, order_id: 1109, product_id: 2901, product_type: "consu", product_uom_qty: 2, display_type: false },
    { id: 90002, order_id: 9991, product_id: 2901, product_type: "service", product_uom_qty: 5, display_type: false },
  ];
  M2O["sale.order.line"] = { order_id: "sale.order", product_id: "product.product" };
  // Früher erledigter Fertigungsauftrag der Motorplatte (Teil 2902): 4 Stück, Rüsten 60 min, Fräsen 240 min gestempelt (für den Stunden-Vorschlag)
  T["mrp.production"].push({ id: 1050, name: "FA01050", product_id: 2902, state: "done", origin: "A01050", product_qty: 4, qty_producing: 4 });
  T["mrp.workorder"].push(
    { id: 5050, name: "Rüsten", sequence: 1, production_id: 1050, workcenter_id: 16, product_id: 2902, state: "done", duration_expected: 60, duration: 60, qty_production: 4 },
    { id: 5051, name: "Fräsen", sequence: 2, production_id: 1050, workcenter_id: 14, product_id: 2902, state: "done", duration_expected: 200, duration: 240, qty_production: 4, date_finished: ago(47) }
  );
  // Aurel hat auf dem Fräsen von FA01050 gestempelt; der Auftrag wurde beendet, bevor die Laufzeit eingetragen war (zum Nachtragen)
  T["mrp.workcenter.productivity"].push({ id: 4300, employee_id: 2, user_id: 30, workorder_id: 5051, workcenter_id: 14, production_id: 1050, date_start: ago(52), date_end: ago(48), description: false });
  M2O["purchase.order"] = { partner_id: "res.partner" };
  M2O["purchase.order.line"] = { order_id: "purchase.order", product_id: "product.product" };
}
// Fremdfertigung mit Kunde (nur mit MOCK_ENTWURF=1 und MOCK_FREMD=1): A01446 (Hof) wird komplett bei Industrieservice Edel gefertigt (P00602)
if (process.env.MOCK_ENTWURF && process.env.MOCK_FREMD) {
  T["res.partner"].push({ id: 490, name: "Hof Sonderanlagenbau GmbH, Henrik Weber" }, { id: 214, name: "Industrieservice Edel" });
  T["sale.order"].find((s) => s.name === "A01446").partner_id = 490;
  // P00602 gibt es schon (Einkauf zu A01446); frisch angelegt, damit der erste Abgleich ihn übernimmt
  Object.assign(T["purchase.order"].find((p) => p.id === 602), { create_date: ago(2), partner_id: 214 });
  T["purchase.order.line"].push({ id: 1768, order_id: 602, name: "[06-670-3332] ABDECKFLANSCH", product_id: 2901, product_qty: 8, qty_received: 0, date_planned: day(2) + " 11:00:00", display_type: false });
  T["sale.order.line"].push({ id: 90010, order_id: 1446, product_id: 2901, product_type: "consu", product_uom_qty: 8, display_type: false });
}
// AV-Aktionen (nur mit MOCK_ABLAUF=1): FA01340 (A01440, 8 Stück) im Entwurf, Musterstückliste 903 (alles 60 min), kein Material;
// FA01341 hat zwei offene Fräsen auf „Fräsen (Maschine offen)“ (Maschinenabgleich der Musterstückliste)
if (process.env.MOCK_ABLAUF) {
  T["product.category"] = [{ id: 15, complete_name: "All / Rohmaterial / Zuschnitt" }, { id: 16, complete_name: "All / Rohmaterial / Stangenware" }];
  T["uom.uom"] = [{ id: 1, name: "Einheit(en)" }, { id: 6, name: "mm" }];
  T["stock.route"] = [{ id: 5, name: "Einkaufen" }, { id: 1, name: "Auffüllung nach Auftrag (Auftragsfertigung)" }];
  T["res.partner"].push({ id: 233, name: "SRS-Stahl", is_company: true }, { id: 242, name: "EHG Stahl.Metall Aichach GmbH", is_company: true }, { id: 126, name: "BIKAR METALLE", is_company: true }, { id: 245, name: "Vink König Deutschland GmbH", is_company: true });
  T["product.template"].push({ id: 72, name: "Führungsschlitten Test" });
  T["product.product"].push({ id: 2907, name: "[042-69-099] Führungsschlitten Test", default_code: "042-69-099", product_tmpl_id: 72 });
  T["mrp.bom"].push({ id: 903, name: "MUSTER: Führungsschlitten Test", code: "MUSTER", product_tmpl_id: 72, operation_ids: [3300, 3301, 3302, 3303], bom_line_ids: [] });
  T["mrp.routing.workcenter"] = [
    { id: 3300, bom_id: 903, name: "Programmieren", workcenter_id: 6, time_cycle_manual: 60 },
    { id: 3301, bom_id: 903, name: "Rüsten", workcenter_id: 22, time_cycle_manual: 60 },
    { id: 3302, bom_id: 903, name: "Fräsen", workcenter_id: 21, time_cycle_manual: 60 },
    { id: 3303, bom_id: 903, name: "QS Endprüfung", workcenter_id: 5, time_cycle_manual: 60 },
  ];
  T["mrp.bom.line"] = [];
  T["stock.move"] = [];
  T["mrp.production"].push(
    { id: 1340, name: "FA01340", product_id: 2907, state: "draft", origin: "A01440", product_qty: 8, bom_id: 903, move_raw_ids: [], location_src_id: 8, production_location_id: 15, picking_type_id: 11, company_id: 1, date_deadline: day(20) + " 08:00:00", create_date: ago(5) },
    { id: 1341, name: "FA01341", product_id: 2902, state: "confirmed", origin: "A01441", product_qty: 4, qty_producing: 0 }
  );
  T["mrp.workorder"].push(
    { id: 7400, name: "Programmieren", sequence: 0, production_id: 1340, workcenter_id: 6, product_id: 2907, state: "ready", duration_expected: 60, duration: 0 },
    { id: 7401, name: "Rüsten", sequence: 1, production_id: 1340, workcenter_id: 22, product_id: 2907, state: "blocked", duration_expected: 60, duration: 0 },
    { id: 7402, name: "Fräsen", sequence: 2, production_id: 1340, workcenter_id: 21, product_id: 2907, state: "blocked", duration_expected: 480, duration: 0 },
    { id: 7403, name: "QS Endprüfung", sequence: 3, production_id: 1340, workcenter_id: 5, product_id: 2907, state: "blocked", duration_expected: 60, duration: 0 },
    { id: 7410, name: "Rüsten", sequence: 1, production_id: 1341, workcenter_id: 18, product_id: 2902, state: "ready", duration_expected: 60, duration: 0 },
    { id: 7411, name: "Fräsen", sequence: 2, production_id: 1341, workcenter_id: 19, product_id: 2902, state: "blocked", duration_expected: 120, duration: 0 },
    { id: 7412, name: "Rüsten", sequence: 3, production_id: 1341, workcenter_id: 18, product_id: 2902, state: "blocked", duration_expected: 60, duration: 0 },
    { id: 7413, name: "Fräsen", sequence: 4, production_id: 1341, workcenter_id: 19, product_id: 2902, state: "blocked", duration_expected: 120, duration: 0 }
  );
  T["sale.order"].push({ id: 1440, name: "A01440", state: "sale", partner_id: 138, delivery_status: "pending", date_order: ago(30), commitment_date: day(20) + " 08:00:00" }, { id: 1441, name: "A01441", state: "sale", partner_id: 138, delivery_status: "pending", date_order: ago(30), commitment_date: day(25) + " 08:00:00" });
  M2O["mrp.bom"] = { product_tmpl_id: "product.template" };
  M2O["mrp.routing.workcenter"] = { bom_id: "mrp.bom", workcenter_id: "mrp.workcenter" };
  M2O["mrp.bom.line"] = { bom_id: "mrp.bom", product_id: "product.product", product_uom_id: "uom.uom" };
  M2O["stock.move"] = { product_id: "product.product", raw_material_production_id: "mrp.production", product_uom: "uom.uom" };
  M2O["product.product"] = { ...M2O["product.product"], uom_id: "uom.uom" };
  M2O["mrp.production"] = { ...M2O["mrp.production"], location_src_id: "stock.location", production_location_id: "stock.location" };
  T["stock.location"] = [{ id: 8, name: "WH/Lager" }, { id: 15, name: "Virtual Locations/Production" }];
  if (!T["mrp.workcenter"].some((w) => w.id === 19)) T["mrp.workcenter"].push({ id: 18, name: "Rüsten (Maschine offen)" }, { id: 19, name: "Fräsen (Maschine offen)" });
}
// Extern & Wareneingang (nur mit MOCK_ENTWURF=1 und MOCK_EXTERN=1), nach den echten Fällen vom 18.11.2026:
//   P00581 AV CNC Milling (Rumänien, englisch) 7 Tage überfällig; P00601 Erwin Telle Material für FA01322, 1 Tag überfällig;
//   P00582 CNC Kolodziej morgen fällig; P00557 bestätigt ohne Wareneingang (Altlast); FA01122 hat "Strahlen extern" ohne Bestellung
if (process.env.MOCK_ENTWURF && process.env.MOCK_EXTERN) {
  T["res.country"] = [{ id: 57, name: "Deutschland" }, { id: 186, name: "Rumänien" }];
  T["res.partner"].push(
    { id: 508, name: "AV CNC MILLING S.R.L.", email: "office@avcnc.example", phone: "+40 744 000 111", lang: "en_US", country_id: 186 },
    { id: 230, name: "CNC Kolodziej", email: "info@kolodziej.example", lang: "de_DE", country_id: 57 },
    { id: 781, name: "Erwin Telle GmbH", email: "info@telle.example", phone: "+49 911 000 222", lang: "de_DE", country_id: 57 },
    { id: 782, name: "Erwin Telle GmbH, Jörg Mühlbauer", email: false, parent_id: 781, lang: "de_DE" },
    { id: 242, name: "EHG Stahl.Metall Aichach GmbH", email: "verkauf@ehg.example", lang: "de_DE", country_id: 57 }
  );
  T["purchase.order"].push(
    { id: 581, name: "P00581", origin: "A01419 / ANF-000012", partner_id: 508, partner_ref: "B-000003", state: "purchase", receipt_status: "pending", date_order: ago(24 * 23), date_approve: ago(24 * 23), date_planned: day(-7) + " 08:00:00" },
    { id: 601, name: "P00601", origin: "FA01322", partner_id: 782, partner_ref: "Angebot 61423946", state: "purchase", receipt_status: "pending", date_order: ago(24 * 6), date_approve: ago(24 * 6), date_planned: day(-1) + " 07:00:00" },
    { id: 582, name: "P00582", origin: "A01429 / ANF-000009", partner_id: 230, partner_ref: "B-000004", state: "purchase", receipt_status: "pending", date_order: ago(24 * 22), date_approve: ago(24 * 22), date_planned: day(1) + " 08:00:00" },
    { id: 557, name: "P00557", origin: "A01335", partner_id: 242, state: "purchase", receipt_status: false, date_order: ago(24 * 57), date_approve: ago(24 * 57) },
    { id: 540, name: "P00540", origin: "A01300", partner_id: 508, state: "purchase", receipt_status: "full", date_order: ago(24 * 60), date_approve: ago(24 * 60) },
    { id: 541, name: "P00541", origin: "A01301", partner_id: 508, state: "purchase", receipt_status: "full", date_order: ago(24 * 40), date_approve: ago(24 * 40) }
  );
  T["purchase.order.line"].push(
    { id: 1725, order_id: 581, name: "[05842.100-123] Auflagepad", product_id: false, product_qty: 48, qty_received: 0, date_planned: day(-7) + " 08:00:00", display_type: false },
    { id: 1727, order_id: 581, name: "[05842.100-519] Greifbacke", product_id: false, product_qty: 12, qty_received: 4, date_planned: day(-7) + " 08:00:00", display_type: false },
    { id: 1767, order_id: 601, name: "POM-C schwarz (25x45x50)", product_id: false, product_qty: 60, qty_received: 0, date_planned: day(-1) + " 07:00:00", display_type: false },
    { id: 1734, order_id: 582, name: "[2023-17314] Mitnehmer", product_id: false, product_qty: 1, qty_received: 0, date_planned: day(1) + " 08:00:00", display_type: false }
  );
  T["stock.picking"] = [
    { id: 1213, name: "WH/IN/00437", picking_type_code: "incoming", state: "assigned", partner_id: 508, purchase_id: 581, scheduled_date: day(-7) + " 08:00:00", date_deadline: day(-7) + " 08:00:00", date_done: false },
    { id: 1262, name: "WH/IN/00448", picking_type_code: "incoming", state: "assigned", partner_id: 782, purchase_id: 601, scheduled_date: day(-1) + " 07:00:00", date_deadline: day(-1) + " 07:00:00", date_done: false },
    { id: 1216, name: "WH/IN/00438", picking_type_code: "incoming", state: "assigned", partner_id: 230, purchase_id: 582, scheduled_date: day(1) + " 08:00:00", date_deadline: day(1) + " 08:00:00", date_done: false },
    { id: 866, name: "WH/IN/00296", picking_type_code: "incoming", state: "draft", partner_id: 242, purchase_id: false, scheduled_date: "2026-04-17 12:11:38", date_deadline: false, date_done: false },
    // erledigt (Lieferanten-Bewertung): AV CNC einmal 3 Tage zu spät, einmal pünktlich
    { id: 1100, name: "WH/IN/00390", picking_type_code: "incoming", state: "done", partner_id: 508, purchase_id: 540, scheduled_date: day(-50) + " 08:00:00", date_deadline: day(-50) + " 08:00:00", date_done: day(-47) + " 10:00:00" },
    { id: 1101, name: "WH/IN/00395", picking_type_code: "incoming", state: "done", partner_id: 508, purchase_id: 541, scheduled_date: day(-30) + " 08:00:00", date_deadline: day(-30) + " 08:00:00", date_done: day(-31) + " 10:00:00" },
  ];
  M2O["stock.picking"] = { partner_id: "res.partner", purchase_id: "purchase.order" };
  M2O["res.partner"] = { parent_id: "res.partner", country_id: "res.country" };
  T["mrp.workcenter"].push({ id: 3, name: "OBERFLÄCHENBEHANDLUNG (EXTERN)" });
  T["mrp.workorder"].push({ id: 8000, name: "Strahlen extern", sequence: 3, production_id: 1122, workcenter_id: 3, product_id: 2902, state: "blocked", duration_expected: 0, duration: 0 });
}
// Versand und Abrechnung (nur mit MOCK_VERSAND=1): A01501 teilweise geliefert (4 von 10 Halter, heute), A01502 vollständig geliefert (heute),
// davon 2 von 5 Deckeln berechnet, EMPB-Zeile mit „3 von 1 geliefert“ (darf nicht als offen zählen), A01503 vor 40 Tagen geliefert und nie berechnet,
// A01504 komplett berechnet. Lieferung L00902 hängt nur über die Herkunft am Auftrag (sale_id leer, wie im echten Odoo).
if (process.env.MOCK_VERSAND) {
  T["product.product"].push({ id: 3101, name: "Halter", default_code: "V-100", product_tmpl_id: 80 }, { id: 3102, name: "Deckel", default_code: "V-200", product_tmpl_id: 81 }, { id: 3103, name: "Erstmusterprüfbericht", default_code: "EMPB", product_tmpl_id: 82 }, { id: 3104, name: "Lasche", default_code: "V-300", product_tmpl_id: 83 });
  T["sale.order"].push(
    { id: 1501, name: "A01501", state: "sale", amount_untaxed: 125, delivery_status: "partial", invoice_status: "to invoice", date_order: ago(240), commitment_date: day(5) + " 08:00:00" },
    { id: 1502, name: "A01502", state: "sale", amount_untaxed: 350, delivery_status: "full", invoice_status: "to invoice", date_order: ago(240), commitment_date: day(-1) + " 08:00:00" },
    { id: 1503, name: "A01503", state: "sale", amount_untaxed: 60, delivery_status: "full", invoice_status: "to invoice", date_order: ago(1500), commitment_date: day(-45) + " 08:00:00" },
    { id: 1504, name: "A01504", state: "sale", amount_untaxed: 24, delivery_status: "full", invoice_status: "invoiced", date_order: ago(1500), commitment_date: day(-30) + " 08:00:00" }
  );
  T["sale.order.line"] = T["sale.order.line"] || [];
  T["sale.order.line"].push(
    { id: 95001, order_id: 1501, product_id: 3101, name: "[V-100] Halter", product_uom_qty: 10, qty_delivered: 4, qty_invoiced: 0, price_unit: 12.5, display_type: false, product_type: "consu" },
    { id: 95002, order_id: 1502, product_id: 3102, name: "[V-200] Deckel", product_uom_qty: 5, qty_delivered: 5, qty_invoiced: 2, price_unit: 40, display_type: false, product_type: "consu" },
    { id: 95003, order_id: 1502, product_id: 3103, name: "[EMPB] Erstmusterprüfbericht", product_uom_qty: 1, qty_delivered: 3, qty_invoiced: 1, price_unit: 150, display_type: false, product_type: "consu" },
    { id: 95004, order_id: 1503, product_id: 3104, name: "[V-300] Lasche", product_uom_qty: 20, qty_delivered: 20, qty_invoiced: 0, price_unit: 3, display_type: false, product_type: "consu" },
    { id: 95005, order_id: 1504, product_id: 3104, name: "[V-300] Lasche", product_uom_qty: 8, qty_delivered: 8, qty_invoiced: 8, price_unit: 3, display_type: false, product_type: "consu" }
  );
  M2O["sale.order.line"] = { order_id: "sale.order", product_id: "product.product" };
  T["stock.picking"] = T["stock.picking"] || [];
  T["stock.picking"].push(
    { id: 9901, name: "L00901", picking_type_code: "outgoing", state: "done", date_done: ago(1), sale_id: 1501, origin: "A01501", backorder_id: false },
    { id: 9903, name: "L00903", picking_type_code: "outgoing", state: "assigned", date_done: false, sale_id: 1501, origin: "A01501", backorder_id: 9901 },
    { id: 9902, name: "L00902", picking_type_code: "outgoing", state: "done", date_done: ago(1), sale_id: false, origin: "A01502", backorder_id: false },
    { id: 9904, name: "L00904", picking_type_code: "outgoing", state: "done", date_done: ago(40 * 24), sale_id: 1503, origin: "A01503", backorder_id: false },
    { id: 9905, name: "L00905", picking_type_code: "outgoing", state: "done", date_done: ago(30 * 24), sale_id: 1504, origin: "A01504", backorder_id: false }
  );
  M2O["stock.picking"] = { ...(M2O["stock.picking"] || {}), sale_id: "sale.order", backorder_id: "stock.picking" };
}
// Automatik nach dem Wareneingang und genauere Abrechnung (nur mit MOCK_AUTOMATIK=1):
// P00701 (Fremdfertigung A01601) komplett eingegangen, P00702 (A01602) 12 von 20 eingegangen, P00703 Lohnarbeit Eloxal zu FA01603 zurück.
// A01605: zwei Zeilen desselben Teils, eine Rechnungszeile nicht verknüpft, die Rechnungen decken aber alles (wie A01086).
// A01606/A01607: Duplikat (gleicher Kunde, gleiche Bestellnummer 4711): Lieferung auf A01607, Rechnung auf A01606 (wie A01233/A01091).
// A01608: Auftrag über 0 €. A01609: wirklich offen (keine Rechnung).
if (process.env.MOCK_AUTOMATIK) {
  for (const k of ["purchase.order", "purchase.order.line", "stock.picking", "account.move", "sale.order.line"]) T[k] = T[k] || [];
  T["res.partner"].push({ id: 701, name: "Fremdfertiger GmbH" }, { id: 702, name: "Eloxal Müller" }, { id: 703, name: "Kunde Sieben GmbH" });
  T["product.product"].push({ id: 3201, name: "Welle", default_code: "W-1", product_tmpl_id: 90 }, { id: 3202, name: "Flansch", default_code: "F-2", product_tmpl_id: 91 }, { id: 3203, name: "Eloxieren schwarz", default_code: "LOHN-ELOX", product_tmpl_id: 92 }, { id: 3204, name: "Platte", default_code: "P-4", product_tmpl_id: 93 });
  T["purchase.order"].push(
    { id: 701, name: "P00701", origin: "A01601", partner_id: 701, state: "purchase", receipt_status: "full", date_approve: ago(24 * 20), date_planned: day(-3) + " 08:00:00" },
    { id: 702, name: "P00702", origin: "A01602", partner_id: 701, state: "purchase", receipt_status: "partial", date_approve: ago(24 * 20), date_planned: day(-2) + " 08:00:00" },
    { id: 703, name: "P00703", origin: "FA01603", partner_id: 702, state: "purchase", receipt_status: "full", date_approve: ago(24 * 5), date_planned: day(-1) + " 08:00:00" }
  );
  T["purchase.order.line"].push(
    { id: 7011, order_id: 701, product_id: 3201, name: "[W-1] Welle", product_qty: 12, qty_received: 12, display_type: false },
    { id: 7021, order_id: 702, product_id: 3202, name: "[F-2] Flansch", product_qty: 20, qty_received: 12, display_type: false },
    { id: 7031, order_id: 703, product_id: 3203, name: "[LOHN-ELOX] Eloxieren schwarz", product_qty: 6, qty_received: 6, display_type: false }
  );
  M2O["purchase.order"] = { partner_id: "res.partner" };
  M2O["purchase.order.line"] = { order_id: "purchase.order", product_id: "product.product" };
  T["stock.picking"].push(
    { id: 9711, name: "WH/IN/00701", picking_type_code: "incoming", state: "done", date_done: ago(30), purchase_id: 701, origin: "P00701" },
    { id: 9712, name: "WH/IN/00702", picking_type_code: "incoming", state: "done", date_done: ago(30), purchase_id: 702, origin: "P00702" },
    { id: 9713, name: "WH/IN/00703", picking_type_code: "incoming", state: "done", date_done: ago(2), purchase_id: 703, origin: "P00703" }
  );
  M2O["stock.picking"] = { ...(M2O["stock.picking"] || {}), partner_id: "res.partner", purchase_id: "purchase.order", sale_id: "sale.order", backorder_id: "stock.picking" };
  T["sale.order"].push(
    { id: 1605, name: "A01605", state: "sale", partner_id: 703, delivery_status: "full", invoice_status: "to invoice", date_order: ago(300), amount_untaxed: 200, invoice_ids: [8601, 8602], client_order_ref: "KS-1" },
    { id: 1606, name: "A01606", state: "sale", partner_id: 703, delivery_status: false, invoice_status: "invoiced", date_order: ago(600), amount_untaxed: 300, invoice_ids: [8603], client_order_ref: "4711", origin: "4711" },
    { id: 1607, name: "A01607", state: "sale", partner_id: 703, delivery_status: "full", invoice_status: "to invoice", date_order: ago(300), amount_untaxed: 300, invoice_ids: [], client_order_ref: false, origin: "4711" },
    { id: 1608, name: "A01608", state: "sale", partner_id: 703, delivery_status: "full", invoice_status: "to invoice", date_order: ago(300), amount_untaxed: 0, invoice_ids: [], client_order_ref: "KS-8" },
    { id: 1609, name: "A01609", state: "sale", partner_id: 703, delivery_status: "full", invoice_status: "to invoice", date_order: ago(300), amount_untaxed: 80, invoice_ids: [], client_order_ref: "KS-9" }
  );
  T["sale.order.line"].push(
    { id: 96051, order_id: 1605, product_id: 3204, name: "[P-4] Platte", product_uom_qty: 10, qty_delivered: 10, qty_invoiced: 10, price_unit: 10, display_type: false, product_type: "consu" },
    { id: 96052, order_id: 1605, product_id: 3204, name: "[P-4] Platte", product_uom_qty: 10, qty_delivered: 10, qty_invoiced: 0, price_unit: 10, display_type: false, product_type: "consu" },
    { id: 96061, order_id: 1606, product_id: 3204, name: "[P-4] Platte", product_uom_qty: 30, qty_delivered: 0, qty_invoiced: 30, price_unit: 10, display_type: false, product_type: "consu" },
    { id: 96071, order_id: 1607, product_id: 3204, name: "[P-4] Platte", product_uom_qty: 30, qty_delivered: 30, qty_invoiced: 0, price_unit: 10, display_type: false, product_type: "consu" },
    { id: 96081, order_id: 1608, product_id: 3204, name: "[P-4] Platte", product_uom_qty: 5, qty_delivered: 5, qty_invoiced: 0, price_unit: 0, display_type: false, product_type: "consu" },
    { id: 96091, order_id: 1609, product_id: 3204, name: "[P-4] Platte", product_uom_qty: 8, qty_delivered: 8, qty_invoiced: 0, price_unit: 10, display_type: false, product_type: "consu" }
  );
  M2O["sale.order.line"] = { order_id: "sale.order", product_id: "product.product" };
  T["account.move"].push(
    { id: 8601, name: "INV/2026/09001", move_type: "out_invoice", state: "posted", amount_untaxed: 100 },
    { id: 8602, name: "INV/2026/09002", move_type: "out_invoice", state: "posted", amount_untaxed: 100 },
    { id: 8603, name: "INV/2026/09003", move_type: "out_invoice", state: "posted", amount_untaxed: 300 }
  );
}
// Feiertage/Betriebsruhe und Abwesenheiten (nur mit MOCK_ABWESEND=1): Betriebsruhe in 8 und 9 Tagen (UTC wie Odoo), Aurel 3 Tage krank, Nino Urlaub beantragt
if (process.env.MOCK_ABWESEND) {
  T["resource.calendar.leaves"] = [
    { id: 1, name: "Betriebsruhe", date_from: day(7) + " 23:00:00", date_to: day(9) + " 22:59:00", resource_id: false, time_type: "leave" },
    { id: 2, name: "FA01307 - Fräsen", date_from: day(1) + " 08:00:00", date_to: day(1) + " 09:00:00", resource_id: 30, time_type: "other" },
  ];
  T["hr.leave"] = [
    { id: 1, employee_id: 2, date_from: day(3) + " 07:00:00", date_to: day(5) + " 15:30:00", state: "validate", holiday_status_id: [2, "Krankheit"], number_of_days: 3 },
    { id: 2, employee_id: 11, date_from: day(12) + " 07:00:00", date_to: day(12) + " 15:30:00", state: "confirm", holiday_status_id: [1, "Urlaub"], number_of_days: 1 },
  ];
  M2O["hr.leave"] = { employee_id: "hr.employee" };
}
const log = [];
const nextId = (m) => Math.max(0, ...T[m].map((r) => r.id)) + 1;
const byId = (m, id) => T[m].find((r) => r.id === id);
const nameOf = (m, id) => {
  const r = byId(m, id);
  if (r && m === "product.product" && process.env.MOCK_CODES && r.default_code) return `[${r.default_code}] ${r.name}`; // wie das echte Odoo
  return r ? (m === "mrp.workorder" ? `${byId("mrp.production", r.production_id)?.name} - ${r.name}` : r.name) : "";
};

// berechnete Felder
function computed(model, r, f) {
  if (model === "hr.employee" && f === "attendance_state") return T["hr.attendance"].some((a) => a.employee_id === r.id && !a.check_out) ? "checked_in" : "checked_out";
  if (model === "hr.employee" && f === "hours_today")
    return T["hr.attendance"].filter((a) => a.employee_id === r.id).reduce((s, a) => s + ((a.check_out ? parse(a.check_out) : now()) - parse(a.check_in)) / 3600000, 0);
  if (model === "mrp.production" && f === "workorder_ids") return T["mrp.workorder"].filter((w) => w.production_id === r.id).map((w) => w.id);
  if (model === "mrp.workorder" && f === "production_state") return byId("mrp.production", r.production_id)?.state;
  if (model === "mrp.workcenter.productivity" && f === "duration") return r.date_end ? (parse(r.date_end) - parse(r.date_start)) / 60000 : 0;
  return undefined;
}
function value(model, r, f) {
  const c = computed(model, r, f);
  return c !== undefined ? c : r[f];
}
function out(model, r, fields) {
  const o = { id: r.id };
  (fields && fields.length ? fields : Object.keys(r)).forEach((f) => {
    const v = value(model, r, f);
    const target = M2O[model] && M2O[model][f];
    o[f] = target ? (v ? [v, nameOf(target, v)] : false) : v === undefined ? false : v;
  });
  return o;
}
// Pfad wie "production_id.product_id.name" -> Liste von Werten
function pathValues(model, r, path) {
  const [head, ...rest] = path.split(".");
  if (!rest.length && O2M[model] && O2M[model][head]) return pathValues(model, r, head + ".id");
  if (!rest.length) return [value(model, r, head)];
  if (M2O[model] && M2O[model][head]) {
    const t = M2O[model][head];
    const sub = byId(t, value(model, r, head));
    return sub ? pathValues(t, sub, rest.join(".")) : [false];
  }
  if (O2M[model] && O2M[model][head]) {
    const [t, inv] = O2M[model][head];
    const subs = T[t].filter((x) => x[inv] === r.id);
    return rest.length === 1 && rest[0] === "id" ? subs.map((s) => s.id) : subs.flatMap((s) => pathValues(t, s, rest.join(".")));
  }
  return [false];
}
function term(model, r, [f, op, v]) {
  let path = f;
  if (O2M[model] && O2M[model][f.split(".")[0]] && !f.includes(".")) path = f + ".id";
  const vals = pathValues(model, r, path);
  const one = (x) => {
    switch (op) {
      case "=":
        return v === false ? !x : x === v;
      case "!=":
        return v === false ? !!x : x !== v;
      case "in":
        return v.includes(x);
      case "not in":
        return !v.includes(x);
      case "<":
        return x !== false && x < v;
      case "<=":
        return x !== false && x <= v;
      case ">":
        return x !== false && x > v;
      case ">=":
        return x !== false && x >= v;
      case "ilike":
        return typeof x === "string" && x.toLowerCase().includes(String(v).toLowerCase());
      case "=ilike":
        return typeof x === "string" && new RegExp("^" + String(v).replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === "%" ? c : "\\" + c)).replace(/%/g, ".*") + "$", "i").test(x);
      case "=like":
        return typeof x === "string" && new RegExp("^" + String(v).replace(/%/g, ".*") + "$").test(x);
      default:
        throw new Error("Operator " + op);
    }
  };
  return op === "not in" || op === "!=" ? vals.every(one) : vals.some(one);
}
function match(model, r, domain) {
  const stack = [];
  for (let i = domain.length - 1; i >= 0; i--) {
    const d = domain[i];
    if (d === "|" || d === "&") {
      const a = stack.pop();
      const b = stack.pop();
      stack.push(d === "|" ? a || b : a && b);
    } else if (d === "!") stack.push(!stack.pop());
    else stack.push(term(model, r, d));
  }
  return stack.every(Boolean);
}
function search(model, { domain = [], order, limit, offset = 0 }) {
  let rows = T[model].filter((r) => match(model, r, domain));
  if (order) {
    const [f, dir] = order.split(",")[0].trim().split(/\s+/);
    rows = rows.slice().sort((a, b) => {
      const x = value(model, a, f);
      const y = value(model, b, f);
      return (x > y ? 1 : x < y ? -1 : 0) * (dir === "desc" ? -1 : 1);
    });
  }
  return rows.slice(offset, limit ? offset + limit : undefined);
}
function recomputeWo(woId) {
  const wo = byId("mrp.workorder", woId);
  wo.duration = T["mrp.workcenter.productivity"].filter((p) => p.workorder_id === woId).reduce((s, p) => s + computed("mrp.workcenter.productivity", p, "duration"), 0);
}

function call(model, method, p) {
  if (!T[model]) throw new Error(`Modell ${model} gibt es im Test-Odoo nicht`);
  switch (method) {
    case "search_read":
      return search(model, p).map((r) => out(model, r, p.fields));
    case "read":
      return p.ids.map((id) => byId(model, id)).filter(Boolean).map((r) => out(model, r, p.fields));
    case "search_count":
      return search(model, { domain: p.domain }).length;
    case "fields_get":
      return {};
    case "button_finish": {
      const wo = byId("mrp.workorder", p.ids[0]);
      if (["done", "cancel"].includes(wo.state)) throw new Error("Arbeitsgang ist schon erledigt");
      wo.state = "done";
      log.push({ at: fmt(now()), call: `mrp.workorder.button_finish(${wo.id})` });
      return true;
    }
    case "button_mark_done": {
      const rec = byId(model, p.ids[0]);
      log.push({ at: fmt(now()), call: `${model}.button_mark_done(${rec.id})` });
      if (rec.wizard) return { type: "ir.actions.act_window", res_model: "mrp.consumption.warning" };
      rec.state = "done";
      return true;
    }
    case "start_employee": {
      const wo = byId("mrp.workorder", p.ids[0]);
      if (["done", "cancel"].includes(wo.state)) throw new Error("Arbeitsgang ist erledigt");
      const emp = byId("hr.employee", p.employee_id);
      T["mrp.workcenter.productivity"].push({ id: nextId("mrp.workcenter.productivity"), employee_id: emp.id, user_id: API_USER, workorder_id: wo.id, workcenter_id: wo.workcenter_id, production_id: wo.production_id, date_start: fmt(now()), date_end: false, description: false });
      wo.state = "progress";
      log.push({ at: fmt(now()), call: `mrp.workorder.start_employee(${wo.id}, employee ${emp.id})` });
      return true;
    }
    case "stop_employee": {
      const woId = p.ids[0];
      T["mrp.workcenter.productivity"].filter((x) => x.workorder_id === woId && !x.date_end && p.employee_ids.includes(x.employee_id)).forEach((x) => (x.date_end = fmt(now())));
      recomputeWo(woId);
      log.push({ at: fmt(now()), call: `mrp.workorder.stop_employee(${woId}, employees ${p.employee_ids})` });
      return true;
    }
    case "activity_schedule": {
      const rec = byId(model, p.ids[0]);
      T["mail.activity"].push({ id: nextId("mail.activity"), activity_type_id: 1, create_uid: API_USER, user_id: p.user_id, summary: p.summary, note: p.note, date_deadline: p.date_deadline, res_model: model, res_id: rec.id, res_name: rec.name, date_done: false });
      log.push({ at: fmt(now()), call: `${model}.activity_schedule(${rec.name}, user ${p.user_id}, "${p.summary}", ${p.date_deadline})` });
      return true;
    }
    case "create": {
      const ids = p.vals_list.map((v) => {
        const id = nextId(model);
        T[model].push({ ...v, id, create_date: fmt(now()), ...(model === "mrp.workorder" ? { state: v.state || "blocked" } : {}) });
        if (model === "product.template") T["product.product"].push({ id: nextId("product.product"), name: v.name, default_code: false, product_tmpl_id: id, uom_id: v.uom_id || 1 });
        return id;
      });
      log.push({ at: fmt(now()), call: `${model}.create(${JSON.stringify(p.vals_list)}) -> ${ids}` });
      return ids;
    }
    case "message_post": {
      const rec = byId(model, p.ids[0]);
      T["mail.message"].push({ id: nextId("mail.message"), model, res_id: p.ids[0], message_type: p.message_type || "comment", author_id: 3, body: `<p>${String(p.body).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`, date: fmt(now()), record_name: rec ? rec.name : false, subject: false });
      log.push({ at: fmt(now()), call: `${model}.message_post(${p.ids}, ${p.subtype_xmlid}${p.body_is_html ? ", html" : ""}): ${String(p.body).replace(/<[^>]+>/g, " ").slice(0, 120)}` });
      return 1;
    }
    case "action_feedback": {
      p.ids.forEach((id) => (byId(model, id).date_done = new Date().toISOString().slice(0, 10)));
      log.push({ at: fmt(now()), call: `${model}.action_feedback(${p.ids}, "${p.feedback}")` });
      return true;
    }
    case "action_confirm": {
      p.ids.forEach((id) => (byId(model, id).state = "confirmed"));
      log.push({ at: fmt(now()), call: `${model}.action_confirm(${p.ids})` });
      return true;
    }
    case "write": {
      if (model === "mrp.production" && p.vals.move_raw_ids) {
        p.ids.forEach((id) => {
          const rec = byId(model, id);
          p.vals.move_raw_ids.forEach(([, , v]) => {
            const mid = nextId("stock.move");
            T["stock.move"].push({ ...v, id: mid, raw_material_production_id: id, state: rec.state === "draft" ? "draft" : "confirmed" });
            rec.move_raw_ids = [...(rec.move_raw_ids || []), mid];
          });
        });
        log.push({ at: fmt(now()), call: `${model}.write(${p.ids}, ${JSON.stringify(p.vals)})` });
        return true;
      }
      p.ids.forEach((id) => Object.assign(byId(model, id), p.vals));
      if (model === "mrp.workcenter.productivity") p.ids.forEach((id) => recomputeWo(byId(model, id).workorder_id));
      log.push({ at: fmt(now()), call: `${model}.write(${p.ids}, ${JSON.stringify(p.vals)})` });
      return true;
    }
    default:
      throw new Error(`Methode ${method} gibt es im Test-Odoo nicht`);
  }
}

function kiosk(route, p) {
  if (p.token !== T["res.company"][0].attendance_kiosk_key) return {};
  if (route === "/hr_attendance/attendance_barcode_scanned") {
    const emp = T["hr.employee"].find((e) => e.barcode === p.barcode);
    if (!emp) return {};
    const open = T["hr.attendance"].find((a) => a.employee_id === emp.id && !a.check_out);
    if (open) {
      open.check_out = fmt(now());
      open.worked_hours = (parse(open.check_out) - parse(open.check_in)) / 3600000;
    } else T["hr.attendance"].push({ id: nextId("hr.attendance"), employee_id: emp.id, check_in: fmt(now()), check_out: false, worked_hours: 0 });
    log.push({ at: fmt(now()), call: `kiosk ${open ? "check_out" : "check_in"} employee ${emp.id}` });
    return { id: emp.id, employee_name: emp.name, attendance_state: open ? "checked_out" : "checked_in", hours_today: computed("hr.employee", emp, "hours_today"), total_overtime: emp.total_overtime };
  }
  return {};
}

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      try {
        if (req.method === "GET" && req.url === "/__log") return send(200, log);
        if (req.method === "GET" && req.url === "/__state") return send(200, T);
        const p = body ? JSON.parse(body) : {};
        const m = /^\/json\/2\/([\w.]+)\/(\w+)$/.exec(req.url);
        if (m) {
          if (!/^bearer /i.test(req.headers.authorization || "")) return send(401, { message: "Kein Schlüssel" });
          return send(200, call(m[1], m[2], p));
        }
        if (req.url.startsWith("/hr_attendance/")) return send(200, { jsonrpc: "2.0", id: p.id, result: kiosk(req.url, p.params || {}) });
        send(404, { message: "Unbekannter Weg" });
      } catch (err) {
        send(422, { message: err.message });
      }
    });
  })
  .listen(PORT, () => console.log(`Test-Odoo läuft auf http://localhost:${PORT}`));
