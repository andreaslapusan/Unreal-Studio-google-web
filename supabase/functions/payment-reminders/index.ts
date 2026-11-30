/**
 * payment-reminders — cron diario. Secuencia de recordatorios de pago por cada
 * pago no recibido, en hora de Bali (UTC+8), EN EL IDIOMA DEL CLIENTE:
 *   ANTES: 14d (b14), 7d (b7), 2d (b2), 1d (b1) y el día del vencimiento (due).
 *   DESPUÉS: diario los días 1–7 (a1…a7) y luego cada 7 días (a14, a21…)
 *   hasta que se marque pagado.
 *   RECUPERACIÓN b7 (Andreas 30-nov): si faltan 1–6 días y el b7 nunca salió
 *   (pago creado tarde / cron caído), se envía ya un aviso tipo b7 y se marca b7.
 *   Body opcional: {test_to, payment_id?, lang?} = envía UN b7 de prueba solo a
 *   test_to sin marcar nada; {dry_run:true, today?} = lista lo que se enviaría.
 * Cada etapa se envía una vez (reminder_stages_sent). Solo a emails reales.
 */
// @ts-nocheck — runtime Deno
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const FROM_DEFAULT = "Unreal Studio <no.reply@unrealstudiobali.com>";
const PORTAL_BASE = Deno.env.get("PORTAL_BASE") ?? "https://unrealstudiobali.com";
const BALI_TZ = "Asia/Makassar";

const TR = {"es": {"b14_subject": "Tu próximo pago vence en 14 días", "b14_lead": "Te recordamos que se acerca la fecha límite de tu próximo pago.", "b14_when": "Quedan 14 días para la fecha límite.", "b1_subject": "Tu próximo pago vence mañana", "b1_lead": "Tu próximo pago vence mañana. Si aún no lo has iniciado, este es un buen momento para hacerlo.", "b1_when": "Queda 1 día para la fecha límite.", "b7_subject": "Tu próximo pago vence en 7 días", "b7_lead": "Te recordamos que se acerca la fecha límite de tu próximo pago.", "b7_when": "Quedan 7 días para la fecha límite.", "b2_subject": "Tu próximo pago vence en 2 días", "b2_lead": "Tu próximo pago está muy próximo a su fecha límite.", "b2_when": "Quedan 2 días para la fecha límite.", "due_subject": "Tu pago vence hoy", "due_lead": "Hoy es la fecha límite para que el importe quede recibido por Unreal Studio. Si tienes cualquier dificultad para completarlo, ponte en contacto con nuestro equipo cuanto antes para que podamos ayudarte y evitar posibles penalizaciones por demora.", "due_when": "La fecha límite es hoy.", "a1_subject": "Tu pago venció ayer — estamos para ayudarte", "a1_lead": "Tu pago venció ayer y aún no nos consta recibido. Si tienes cualquier dificultad o duda, por favor ponte en contacto con nuestro equipo cuanto antes; te ayudaremos a regularizarlo y a evitar posibles penalizaciones por demora.", "a1_when": "Lleva 1 día de retraso.", "a3_subject": "Tu pago ha vencido — estamos para ayudarte", "a3_lead": "Tu pago venció hace 3 días y aún no nos consta recibido. Si tienes cualquier dificultad o duda, por favor ponte en contacto con nuestro equipo cuanto antes; te ayudaremos a regularizarlo y a evitar posibles penalizaciones por demora.", "a3_when": "Lleva 3 días de retraso.", "aN_subject": "Tu pago lleva {{n}} días vencido", "aN_lead": "Tu pago lleva {{n}} días vencido y aún no nos consta recibido. Te pedimos que regularices la situación lo antes posible. Si necesitas ayuda, escríbenos y lo resolvemos juntos.", "aN_when": "Lleva {{n}} días de retraso.", "hi": "Hola {{name}},", "paymentFor": "Pago correspondiente a {{project}} — {{label}}.", "deadlineLabel": "Fecha límite para que el importe sea recibido por Unreal Studio:", "recommendation": "Por los tiempos de las transferencias internacionales, te recomendamos iniciar el pago con varios días de margen para que llegue a tiempo. Si ya lo has realizado, puedes ignorar este mensaje. ¡Gracias!", "cta": "Ver mi portal", "obraTitle": "Avance de obra", "obraProgress": "Progreso de construcción:", "obraPhotos": "Ver las últimas fotos de obra →", "footer": "¿Dudas? Responde a este correo: hello@unrealstudiobali.com", "bN_subject": "Tu próximo pago vence en {{n}} días", "bN_when": "Quedan {{n}} días para la fecha límite.", "deadlineNote": "Importante: la fecha que figura en tu calendario de pagos es la fecha límite en la que el pago debe estar ya RECIBIDO en nuestra cuenta (no la fecha en que envías la transferencia). Si no lo hemos recibido para entonces, se devengarán intereses de demora por cada día de retraso desde esa fecha límite, que se acumulan por cada pago."}, "en": {"b14_subject": "Your next payment is due in 14 days", "b14_lead": "We remind you that the deadline for your next payment is approaching.", "b14_when": "There are 14 days left until the deadline.", "b1_subject": "Your next payment is due tomorrow", "b1_lead": "Your next payment is due tomorrow. If you haven't started it yet, now is a good time to do so.", "b1_when": "There is 1 day left until the deadline.", "b7_subject": "Your next payment is due in 7 days", "b7_lead": "We remind you that the deadline for your next payment is approaching.", "b7_when": "There are 7 days left until the deadline.", "b2_subject": "Your next payment is due in 2 days", "b2_lead": "Your next payment is very close to its deadline.", "b2_when": "There are 2 days left until the deadline.", "due_subject": "Your payment is due today", "due_lead": "Today is the deadline for the amount to be received by Unreal Studio. If you have any difficulty completing it, please contact our team as soon as possible so we can help you and avoid possible late penalties.", "due_when": "The deadline is today.", "a1_subject": "Your payment was due yesterday — we're here to help", "a1_lead": "Your payment was due yesterday and we still haven't received it. If you have any difficulty or doubt, please contact our team as soon as possible; we'll help you regularize it and avoid possible late penalties.", "a1_when": "It's been 1 day overdue.", "a3_subject": "Your payment is overdue — we're here to help", "a3_lead": "Your payment was due 3 days ago and we still haven't received it. If you have any difficulty or doubt, please contact our team as soon as possible; we'll help you regularize it and avoid possible late penalties.", "a3_when": "It's been 3 days overdue.", "aN_subject": "Your payment has been overdue for {{n}} days", "aN_lead": "Your payment has been overdue for {{n}} days and we still haven't received it. We ask you to regularize the situation as soon as possible. If you need help, write to us and we'll resolve it together.", "aN_when": "It's been {{n}} days overdue.", "hi": "Hello {{name}},", "paymentFor": "Payment for {{project}} — {{label}}.", "deadlineLabel": "Deadline for the amount to be received by Unreal Studio:", "recommendation": "Due to international transfer times, we recommend starting the payment with several days of margin so it arrives on time. If you've already done it, you can ignore this message. Thanks!", "cta": "View my portal", "obraTitle": "Construction progress", "obraProgress": "Construction progress:", "obraPhotos": "View the latest construction photos →", "footer": "Doubts? Reply to this email: hello@unrealstudiobali.com", "bN_subject": "Your next payment is due in {{n}} days", "bN_when": "There are {{n}} days left until the deadline.", "deadlineNote": "Important: the date shown in your payment calendar is the deadline by which the payment must have already ARRIVED in our account (not the date you send the transfer). If we have not received it by then, late-payment interest will accrue for each day of delay from that deadline, accumulating for each payment."}, "ro": {"b14_subject": "Următoarea ta plată expiră în 14 zile", "b14_lead": "Îți reamintim că se apropie termenul limită pentru următoarea ta plată.", "b14_when": "Mai sunt 14 zile până la termenul limită.", "b1_subject": "Următoarea ta plată expiră mâine", "b1_lead": "Următoarea ta plată expiră mâine. Dacă nu ai inițiat-o încă, acum este un moment bun.", "b1_when": "Mai este 1 zi până la termenul limită.", "b7_subject": "Următoarea ta plată expiră în 7 zile", "b7_lead": "Îți reamintim că se apropie termenul limită pentru următoarea ta plată.", "b7_when": "Mai sunt 7 zile până la termenul limită.", "b2_subject": "Următoarea ta plată expiră în 2 zile", "b2_lead": "Următoarea ta plată este foarte aproape de termenul limită.", "b2_when": "Mai sunt 2 zile până la termenul limită.", "due_subject": "Plata ta expiră astăzi", "due_lead": "Astăzi este termenul limită pentru a primi suma de către Unreal Studio. Dacă întâmpini dificultăți în a o finaliza, te rog să ne contactezi cât mai curând posibil pentru a te ajuta și a evita eventualele penalități pentru întârziere.", "due_when": "Termenul limită este astăzi.", "a1_subject": "Plata ta a expirat ieri — suntem aici pentru a te ajuta", "a1_lead": "Plata ta a expirat ieri și încă nu am primit confirmarea. Dacă întâmpini dificultăți sau ai dubii, te rog să ne contactezi cât mai curând posibil; te vom ajuta să regularizezi situația și să eviți eventualele penalități pentru întârziere.", "a1_when": "Este 1 zi de întârziere.", "a3_subject": "Plata ta a expirat — suntem aici pentru a te ajuta", "a3_lead": "Plata ta a expirat acum 3 zile și încă nu am primit confirmarea. Dacă ai întâmpinat dificultăți sau ai dubii, te rog să ne contactezi cât mai curând posibil; te vom ajuta să regularizezi situația și să eviți eventualele penalități pentru întârziere.", "a3_when": "Sunt 3 zile de întârziere.", "aN_subject": "Plata ta a expirat de {{n}} zile", "aN_lead": "Plata ta a expirat de {{n}} zile și încă nu am primit confirmarea. Te rugăm să regularizezi situația cât mai curând posibil. Dacă ai nevoie de ajutor, scrie-ne și o să rezolvăm împreună.", "aN_when": "Sunt {{n}} zile de întârziere.", "hi": "Salut {{name}},", "paymentFor": "Plată pentru {{project}} — {{label}}.", "deadlineLabel": "Termenul limită pentru a primi suma de către Unreal Studio:", "recommendation": "Din cauza timpilor de transfer internațional, te recomandăm să inițiezi plata cu câteva zile înainte pentru a ajunge la timp. Dacă ai făcut deja plata, poți ignora acest mesaj. Mulțumim!", "cta": "Vizualizează portalul meu", "obraTitle": "Stadiul lucrărilor", "obraProgress": "Progresul construcției:", "obraPhotos": "Vizualizează ultimele fotografii de pe șantier →", "footer": "Întrebări? Răspunde la acest e-mail: hello@unrealstudiobali.com", "bN_subject": "Următoarea ta plată expiră în {{n}} zile", "bN_when": "Mai sunt {{n}} zile până la termenul limită.", "deadlineNote": "Important: data din calendarul tău de plăți este termenul limită până la care plata trebuie să fi AJUNS deja în contul nostru (nu data la care trimiți transferul). Dacă nu am primit-o până atunci, se vor aplica dobânzi de întârziere pentru fiecare zi de întârziere de la acel termen, cumulate pentru fiecare plată."}, "id": {"b14_subject": "Pembayaran Anda Jatuh Tempo dalam 14 Hari", "b14_lead": "Kami mengingatkan Anda bahwa batas waktu pembayaran Anda sudah dekat.", "b14_when": "Tersisa 14 hari hingga batas waktu.", "b1_subject": "Pembayaran Anda Jatuh Tempo Besok", "b1_lead": "Pembayaran Anda jatuh tempo besok. Jika Anda belum memulainya, sekarang adalah waktu yang tepat.", "b1_when": "Tersisa 1 hari hingga batas waktu.", "b7_subject": "Pembayaran Anda Jatuh Tempo dalam 7 Hari", "b7_lead": "Kami mengingatkan Anda bahwa batas waktu pembayaran Anda sudah dekat.", "b7_when": "Tersisa 7 hari hingga batas waktu.", "b2_subject": "Pembayaran Anda Jatuh Tempo dalam 2 Hari", "b2_lead": "Pembayaran Anda sudah sangat dekat dengan batas waktu.", "b2_when": "Tersisa 2 hari hingga batas waktu.", "due_subject": "Pembayaran Anda Jatuh Tempo Hari Ini", "due_lead": "Hari ini adalah batas waktu untuk pembayaran Anda diterima oleh Unreal Studio. Jika Anda mengalami kesulitan, hubungi tim kami secepatnya agar kami dapat membantu Anda dan menghindari denda keterlambatan.", "due_when": "Batas waktu adalah hari ini.", "a1_subject": "Pembayaran Anda Jatuh Tempo Kemarin — Kami Siap Membantu", "a1_lead": "Pembayaran Anda jatuh tempo kemarin dan belum kami terima. Jika Anda mengalami kesulitan atau keraguan, hubungi tim kami secepatnya; kami akan membantu Anda menyelesaikannya dan menghindari denda keterlambatan.", "a1_when": "Telah 1 hari keterlambatan.", "a3_subject": "Pembayaran Anda Telah Jatuh Tempo — Kami Siap Membantu", "a3_lead": "Pembayaran Anda telah jatuh tempo 3 hari yang lalu dan belum kami terima. Jika Anda mengalami kesulitan atau keraguan, hubungi tim kami secepatnya; kami akan membantu Anda menyelesaikannya dan menghindari denda keterlambatan.", "a3_when": "Telah 3 hari keterlambatan.", "aN_subject": "Pembayaran Anda Telah Jatuh Tempo Selama {{n}} Hari", "aN_lead": "Pembayaran Anda telah jatuh tempo selama {{n}} hari dan belum kami terima. Kami meminta Anda untuk menyelesaikan masalah ini secepat mungkin. Jika Anda membutuhkan bantuan, tulis kepada kami dan kita selesaikan bersama.", "aN_when": "Telah {{n}} hari keterlambatan.", "hi": "Halo {{name}},", "paymentFor": "Pembayaran untuk {{project}} — {{label}}.", "deadlineLabel": "Batas waktu untuk pembayaran diterima oleh Unreal Studio:", "recommendation": "Karena waktu transfer internasional, kami sarankan Anda untuk memulai pembayaran beberapa hari sebelumnya agar dapat diterima tepat waktu. Jika Anda sudah melakukan pembayaran, Anda dapat mengabaikan pesan ini. Terima kasih!", "cta": "Lihat Portal Saya", "obraTitle": "Perkembangan Proyek", "obraProgress": "Progres konstruksi:", "obraPhotos": "Lihat foto-foto proyek terbaru →", "footer": "Pertanyaan? Balas surel ini: hello@unrealstudiobali.com", "bN_subject": "Pembayaran Anda Jatuh Tempo dalam {{n}} Hari", "bN_when": "Tersisa {{n}} hari hingga batas waktu.", "deadlineNote": "Penting: tanggal di kalender pembayaran Anda adalah batas waktu di mana pembayaran harus sudah DITERIMA di rekening kami (bukan tanggal Anda mengirim transfer). Jika belum kami terima pada tanggal tersebut, bunga keterlambatan akan dikenakan untuk setiap hari keterlambatan sejak batas waktu tersebut, dan terakumulasi untuk setiap pembayaran."}};
function tr(lang, key, vars) {
  const L = (lang || "es").slice(0, 2);
  let s = (TR[L] && TR[L][key]) || TR.es[key] || key;
  if (vars) for (const k of Object.keys(vars)) s = s.replaceAll("{{" + k + "}}", String(vars[k]));
  return s;
}

function smtpConfigured() { return Boolean(Deno.env.get("SMTP_HOST") && Deno.env.get("SMTP_USER") && Deno.env.get("SMTP_PASS")); }
async function sendMail(msg) {
  const host = Deno.env.get("SMTP_HOST"); const user = Deno.env.get("SMTP_USER"); const pass = Deno.env.get("SMTP_PASS");
  if (!host || !user || !pass) throw new Error("SMTP not configured");
  const port = Number(Deno.env.get("SMTP_PORT") ?? "465");
  const from = Deno.env.get("MAIL_FROM") ?? FROM_DEFAULT;
  const UNSUB = { "List-Unsubscribe": "<mailto:hello@unrealstudiobali.com?subject=unsubscribe>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  const toText = (h) => String(h || "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();
  const client = new SMTPClient({ connection: { hostname: host, port, tls: port === 465, auth: { username: user, password: pass } } });
  try { await client.send({ from, to: msg.to, replyTo: "hello@unrealstudiobali.com", subject: msg.subject, content: toText(msg.html) || msg.subject, html: msg.html, headers: UNSUB }); }
  finally { await client.close(); }
}

const fmtMoney = (n, c) => { try { return new Intl.NumberFormat(c === "IDR" ? "id-ID" : "es-ES", { style: "currency", currency: c || "IDR", maximumFractionDigits: 0, useGrouping: "always" }).format(n); } catch { return `${c} ${n}`; } };
const fmtDate = (s, lang) => { try { return new Date(s + "T00:00:00").toLocaleDateString((lang || "es").slice(0,2), { day: "2-digit", month: "long", year: "numeric" }); } catch { return s; } };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function baliToday() { return new Date().toLocaleDateString("en-CA", { timeZone: BALI_TZ }); }
function daysBetween(a, b) { return Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000); }

function stageFor(daysUntil, lang) {
  // ANTES del vencimiento
  if (daysUntil === 14) return { key: "b14", subject: tr(lang,"b14_subject"), lead: tr(lang,"b14_lead"), when: tr(lang,"b14_when"), tone: "calm" };
  if (daysUntil === 7) return { key: "b7", subject: tr(lang,"b7_subject"), lead: tr(lang,"b7_lead"), when: tr(lang,"b7_when"), tone: "calm" };
  if (daysUntil === 2) return { key: "b2", subject: tr(lang,"b2_subject"), lead: tr(lang,"b2_lead"), when: tr(lang,"b2_when"), tone: "calm" };
  if (daysUntil === 1) return { key: "b1", subject: tr(lang,"b1_subject"), lead: tr(lang,"b1_lead"), when: tr(lang,"b1_when"), tone: "calm" };
  if (daysUntil === 0) return { key: "due", subject: tr(lang,"due_subject"), lead: tr(lang,"due_lead"), when: tr(lang,"due_when"), tone: "alert" };
  // DESPUÉS del vencimiento
  if (daysUntil === -1) return { key: "a1", subject: tr(lang,"a1_subject"), lead: tr(lang,"a1_lead"), when: tr(lang,"a1_when"), tone: "alert" };
  if (daysUntil === -3) return { key: "a3", subject: tr(lang,"a3_subject"), lead: tr(lang,"a3_lead"), when: tr(lang,"a3_when"), tone: "alert" };
  // Días 2 y 4–7 tras el vencimiento: aviso diario genérico.
  if (daysUntil <= -2 && daysUntil >= -7) { const n = Math.abs(daysUntil); return { key: `a${n}`, subject: tr(lang,"aN_subject",{n}), lead: tr(lang,"aN_lead",{n}), when: tr(lang,"aN_when",{n}), tone: "alert" }; }
  // A partir de ahí, cada 7 días (14, 21, 28…) hasta que se marque pagado.
  if (daysUntil <= -14 && Math.abs(daysUntil) % 7 === 0) { const n = Math.abs(daysUntil); return { key: `a${n}`, subject: tr(lang,"aN_subject",{n}), lead: tr(lang,"aN_lead",{n}), when: tr(lang,"aN_when",{n}), tone: "alert" }; }
  return null;
}

// Recuperación b7 con los días reales que faltan (3–6; los días 1–2 ya tienen b1/b2).
function catchupStage(daysUntil, lang) { const n = daysUntil; return { key: "b7", subject: tr(lang,"bN_subject",{n}), lead: tr(lang,"b7_lead"), when: tr(lang,"bN_when",{n}), tone: "calm" }; }
const BEFORE = new Set(["b14","b7","b2","b1","due"]);
// Qué enviar hoy para un pago: máx 1 correo por pago y corrida. marks = etapas a registrar.
function planFor(daysUntil, already) {
  const st = stageFor(daysUntil, "es");
  const missB7 = daysUntil >= 1 && daysUntil <= 6 && !already.includes("b7");
  if (st && !already.includes(st.key)) return { stage: (l) => stageFor(daysUntil, l), marks: missB7 ? [st.key, "b7"] : [st.key] };
  if (missB7 && daysUntil >= 3) return { stage: (l) => catchupStage(daysUntil, l), marks: ["b7"] };
  return null;
}

const DISCLAIMER = {
  es: "Aviso importante: los retrasos en la recepción de los pagos por parte de Unreal Studio conllevan penalizaciones por demora y pueden suponer la cancelación del contrato.",
  en: "Important notice: delays in Unreal Studio receiving payments incur late-payment penalties and may result in cancellation of the contract.",
  ro: "Notă importantă: întârzierile în primirea plăților de către Unreal Studio implică penalități de întârziere și pot duce la anularea contractului.",
  id: "Pemberitahuan penting: keterlambatan penerimaan pembayaran oleh Unreal Studio dikenakan denda keterlambatan dan dapat mengakibatkan pembatalan kontrak.",
};

function reminderHtml(r, st, lang) {
  const unit = r.unit_number ? ` · ${esc(r.unit_number)}` : "";
  const name = esc(r.client_name || "");
  const alert = st.tone === "alert";
  const obra = (typeof r.completion_percent === "number" || r.construction_update_url)
    ? `<div style="background:#fff;border:1px solid rgba(63,35,5,.12);border-radius:12px;padding:18px 20px;margin:18px 0"><div style="font-size:11px;letter-spacing:1.5px;color:rgba(63,35,5,.5);text-transform:uppercase;margin-bottom:8px">${tr(lang,"obraTitle")}</div>${typeof r.completion_percent === "number" ? `<div style="font-size:13px;margin-bottom:8px">${tr(lang,"obraProgress")} <b>${r.completion_percent}%</b></div><div style="height:8px;background:rgba(63,35,5,.1);border-radius:99px;overflow:hidden;margin-bottom:4px"><div style="height:100%;width:${Math.max(0, Math.min(100, r.completion_percent))}%;background:#3F2305"></div></div>` : ""}${r.construction_update_url ? `<div style="margin-top:12px"><a href="${PORTAL_BASE}/cliente" style="color:#3F2305;font-weight:700;font-size:13px">${tr(lang,"obraPhotos")}</a></div>` : ""}</div>` : "";
  return `
<div style="max-width:600px;margin:0 auto;background:#F3E5D8;padding:30px;font-family:Manrope,Arial,sans-serif;color:#3F2305">
  <div style="text-align:center;margin-bottom:22px">
    <div style="font-family:'DM Serif Display',Georgia,serif;font-size:24px;font-weight:700;color:#3F2305;letter-spacing:.3px">Unreal Studio Bali</div>
    <div style="font-family:'Cormorant Garamond',Georgia,serif;font-style:italic;font-weight:300;font-size:13px;color:rgba(63,35,5,.55);margin-top:2px">Beyond the Ordinary, Inside the Unreal</div>
  </div>
  <div style="background:#fff;border-radius:16px;padding:32px 30px">
    <h1 style="font-family:'DM Serif Display',Georgia,serif;font-size:23px;margin:0 0 10px">${tr(lang,"hi",{name})}</h1>
    <p style="font-size:15px;line-height:1.7;color:rgba(63,35,5,.85);margin:0 0 6px">${st.lead}</p>
    <p style="font-size:15px;line-height:1.7;color:rgba(63,35,5,.85);margin:0 0 4px">${tr(lang,"paymentFor",{project:`<b>${esc(r.project_name || "")}${unit}</b>`, label: esc(r.payment_label || "")})}</p>
    <div style="background:${alert ? "#fbeaea" : "#F3E5D8"};border-radius:12px;padding:18px 20px;margin:20px 0;text-align:center">
      <div style="font-size:12px;letter-spacing:1px;color:rgba(63,35,5,.6);text-transform:uppercase">${esc(r.payment_label || "")}</div>
      <div style="font-size:30px;font-weight:800;margin:6px 0">${fmtMoney(Number(r.amount), r.currency || "IDR")}</div>
      <div style="font-size:13px;color:rgba(63,35,5,.7)">${tr(lang,"deadlineLabel")}</div>
      <div style="font-size:16px;font-weight:700;margin-top:2px">${fmtDate(r.due_date, lang)}</div>
      <div style="font-size:13px;font-weight:700;margin-top:8px;color:${alert ? "#c0392b" : "#3F2305"}">${st.when}</div>
    </div>
    ${BEFORE.has(st.key) ? `<p style="font-size:13px;line-height:1.6;color:#3F2305;background:#F3E5D8;border-left:3px solid #3F2305;border-radius:8px;padding:12px 14px;margin:0 0 12px">${tr(lang,"deadlineNote")}</p>` : ""}
    <p style="font-size:13px;line-height:1.6;color:rgba(63,35,5,.7);margin:0 0 4px">${tr(lang,"recommendation")}</p>
    ${alert ? `<p style="font-size:10.5px;line-height:1.5;color:#a94442;background:#fbeaea;border:1px solid #e6c9c9;border-radius:10px;padding:10px 12px;margin:14px 0 0"><b>${DISCLAIMER[lang] || DISCLAIMER.es}</b></p>` : ""}
    <div style="text-align:center;margin-top:26px"><a href="${PORTAL_BASE}/cliente" style="display:inline-block;background:#3F2305;color:#fff;text-decoration:none;padding:13px 28px;border-radius:99px;font-weight:700;font-size:14px">${tr(lang,"cta")}</a></div>
  </div>
  <div style="text-align:center;font-size:11px;color:rgba(63,35,5,.5);margin-top:16px">Unreal Studio · Bali, Indonesia<br>${tr(lang,"footer")}</div>
</div>`.replace(/>\s+</g, "><").replace(/<p style="(?![^"]*text-align)/g,'<p style="text-align:justify;').trim();
}

function authorized(req) {
  const auth = req.headers.get("Authorization") ?? "";
  const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (svc && auth === `Bearer ${svc}`) return true;
  const secret = Deno.env.get("CRON_SECRET");
  if (secret && req.headers.get("x-cron-secret") === secret) return true;
  return false;
}

Deno.serve(async (req) => {
  if (!authorized(req)) return new Response("Unauthorized", { status: 401 });
  const supabase = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const { data, error } = await supabase.rpc("payment_reminders_candidates");
  if (error) return new Response(JSON.stringify({ success: false, error: error.message }), { status: 500 });
  const candidates = data?.payments ?? [];
  // Independencia total entre titulares: 1 correo SEPARADO por titular, cada uno
  // con SU nombre. holders [{name,email}] si existen; si no, email principal +
  // extra_emails (con el nombre de la ficha). Dedupe por email.
  const titularsOf = (r) => {
    const out = [];
    const fb = r?.lang || "es";
    const hs = Array.isArray(r?.client_holders) ? r.client_holders : null;
    const holderByEmail = (em) => (hs || []).find((h) => (h?.email || "").trim().toLowerCase() === em);
    // Participantes de ESTA propiedad definidos => el recordatorio va SOLO a esos
    // emails, tomándolos VERBATIM (aunque ya no casen con un holder), nunca a nadie.
    const hp = Array.isArray(r?.holder_participants) && r.holder_participants.length ? r.holder_participants : null;
    if (hp) {
      for (const x of hp) { const em = (x?.email || "").trim(); if (!em || !em.includes("@")) continue; const h = holderByEmail(em.toLowerCase()); out.push({ name: (h?.name || r?.client_name || "").trim(), email: em, lang: (h?.lang || fb) }); }
    } else if (hs && hs.length) {
      for (const h of hs) { const em = (h?.email || "").trim(); if (em && em.includes("@")) out.push({ name: (h?.name || r?.client_name || "").trim(), email: em, lang: (h?.lang || fb) }); }
    }
    if (!out.length && !hp) {
      const pe = (r?.client_email || "").trim(); if (pe && pe.includes("@")) out.push({ name: (r?.client_name || "").trim(), email: pe, lang: fb });
      for (const e of (r?.client_extra_emails || [])) { const em = (e || "").trim(); if (em && em.includes("@")) out.push({ name: (r?.client_name || "").trim(), email: em, lang: fb }); }
    }
    const seen = new Set();
    return out.filter((x) => { const k = x.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  };

  const body = await req.json().catch(() => ({})) || {};
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  if (body.dry_run === true) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(body.today || "") ? body.today : baliToday();
    const plan = [];
    for (const r of candidates) {
      const d = daysBetween(day, String(r.due_date).slice(0, 10));
      const pl = planFor(d, r.reminder_stages_sent || []);
      if (pl) plan.push({ payment_id: r.payment_id, client: r.client_name, project: r.project_name, unit: r.unit_number, label: r.payment_label, due_date: r.due_date, days_until: d, marks: pl.marks, subject: pl.stage(r.lang || "es").subject, recipients: titularsOf(r).map((t) => t.email) });
    }
    return json({ success: true, dry_run: true, today: day, plan });
  }
  if (!smtpConfigured()) return new Response(JSON.stringify({ success: false, error: "transport_not_configured", candidates: candidates.length }), { status: 503 });
  if (body.test_to) {
    const to = String(body.test_to).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json({ success: false, error: "invalid test_to" }, 400);
    const today0 = baliToday();
    const up = candidates.filter((r) => daysBetween(today0, String(r.due_date).slice(0, 10)) >= 0).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
    const r = body.payment_id ? candidates.find((x) => x.payment_id === body.payment_id) : (up[0] || candidates[0]);
    if (!r) return json({ success: false, error: "no_candidate" }, 404);
    const lang = ["es","en","ro","id"].includes(body.lang) ? body.lang : (["es","en","ro","id"].includes(r.lang) ? r.lang : "es");
    const st = stageFor(7, lang);
    // Prueba: solo a test_to, NO marca etapas.
    try { await sendMail({ to, subject: `[PRUEBA] ${st.subject} · Unreal Studio`, html: reminderHtml(r, st, lang) }); }
    catch (e) { return json({ success: false, error: String(e) }, 502); }
    return json({ success: true, test: true, to, payment_id: r.payment_id, client: r.client_name, project: r.project_name, due_date: r.due_date, lang, stage: "b7", marked: false });
  }
  const today = baliToday();
  let sent = 0; const failed = [];
  for (const r of candidates) {
    const daysUntil = daysBetween(today, String(r.due_date).slice(0, 10));
    const plan = planFor(daysUntil, r.reminder_stages_sent || []);
    if (!plan) continue;
    let anySent = false;
    for (const tt of titularsOf(r)) {
      // Cada titular en SU idioma (subject + cuerpo).
      const tlang = ["es","en","ro","id"].includes(tt.lang) ? tt.lang : (r.lang || "es");
      const st = plan.stage(tlang);
      try {
        await sendMail({ to: tt.email, subject: `${st.subject} · Unreal Studio`, html: reminderHtml({ ...r, client_name: tt.name }, st, tlang) });
        sent++; anySent = true;
      } catch (e) { failed.push(`${r.payment_id} ${tt.email}: ${String(e)}`); }
    }
    // La etapa se marca una vez por pago (no por destinatario) si al menos uno salió.
    if (anySent) for (const k of plan.marks) { const { error: me } = await supabase.rpc("payment_reminder_mark_stage", { p_payment_id: r.payment_id, p_stage: k }); if (me) failed.push(`mark ${r.payment_id} ${k}: ${me.message}`); }
  }
  return new Response(JSON.stringify({ success: true, sent, failed }), { headers: { "Content-Type": "application/json" } });
});
