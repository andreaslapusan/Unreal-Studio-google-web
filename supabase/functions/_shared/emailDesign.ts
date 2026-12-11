/**
 * Email design #2 (Andreas TG21427, 7-dic-2026) — ONE source for every automatic email.
 * Pure TS (no Deno/browser APIs): imported by the edge functions (../_shared/emailDesign.ts)
 * AND by the admin panel (lib/, pages/, components/) so previews == sent mail.
 * Rules: Nexa stack, café noir #3F2305 / almond #F3E5D8 / silver #AEADAD, logo from a public
 * HTTPS URL, one-line clickable footer, muted terracotta ONLY for overdue/shortfall figures,
 * never a construction-progress percentage.
 */

export const B = '#3F2305', AL = '#F3E5D8', SI = '#AEADAD', WH = '#FFFFFF';
export const ALERT = '#A8432F';      // muted terracotta: overdue / shortfall only
export const ALERT_BG = '#F7E9E4';
export const ALERT_ON_DARK = '#F2B8A8';
const LOGO = 'https://unrealstudiobali.com/img/Logos/logo-06.png';
const FB = "'Helvetica Neue',Helvetica,Arial,sans-serif";
export const HV = `font-family:'Nexa Heavy','Nexa',${FB};font-weight:800;`;
export const BK = `font-family:'Nexa Book','Nexa',${FB};font-weight:400;`;
export const XL = `font-family:'Nexa Extra Light','Nexa',${FB};font-weight:300;`;

export type Lang = 'es' | 'en' | 'ro' | 'id';
export const lang2 = (l?: string | null): Lang => (['es', 'en', 'ro', 'id'].includes(String(l || '').slice(0, 2)) ? String(l).slice(0, 2) : 'es') as Lang;
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

// New strings introduced by design #2 (eyebrows + summary labels). Email body wording stays where it was.
const TX: Record<Lang, Record<string, string>> = {
  es: {
    ey_welcome: 'Bienvenida', ey_access: 'Acceso al portal', ey_password: 'Contraseña', ey_reminder: 'Recordatorio de pago', ey_overdue: 'Pago vencido',
    ey_calendar: 'Calendario de pagos', ey_pending: 'Pagos pendientes', ey_receipt: 'Comprobante de pago', ey_report: 'Reporte de obra', ey_team: 'Equipo',
    ey_agency: 'Portal de agencias', ey_lead: 'Cliente registrado', ey_won: 'Buenas noticias', ey_lost: 'Actualización de cliente', ey_request: 'Vuestra solicitud',
    ey_commission: 'Comisión', ey_reportAg: 'Reporte de obra · agencias', ey_collab: 'Solicitud de colaboración', ey_emailChange: 'Cambio de email',
    total: 'Total', received: 'Recibido', pending: 'Pendiente', balance: 'Saldo', expected: 'Previsto', yourUnit: 'Tu unidad', yourProps: 'Tus {n} propiedades',
    allUnits: 'Resumen de todas tus unidades', planPaid: '{pct} % del total abonado · {a} de {b} pagos', receivedOn: 'Recibido el {d}', nextDue: 'Próximo vencimiento',
    missing: 'Faltan {x}', overdueN: 'Vencido hace {n} días', overdue: 'Vencido', upcoming: 'Próximo', totalThese: 'Total de estos pagos', amountDue: 'Importe del pago', prevPending: 'Pendiente de pagos anteriores', totalPending: 'Total pendiente',
    yourBalance: 'Su saldo por la diferencia', newReport: 'Nuevo reporte de obra', property: 'Propiedad', reportDate: 'Fecha del reporte', propsIntro: 'Estos son los pagos pendientes de tus {n} propiedades, del más urgente al menos urgente:',
    bookCall: 'Reservar llamada',
    proof: 'Prueba de registro', agency: 'Agencia', dateUtc: 'Fecha (UTC)', price: 'Precio', commissionPct: 'Comisión {pct} %', status: 'Estado', due: 'fecha límite',
    sendOnly: 'Correo de solo envío · no respondas a este mensaje.', changeLang: 'Para cambiar el idioma, entra en tu portal de cliente.',
  },
  en: {
    ey_welcome: 'Welcome', ey_access: 'Portal access', ey_password: 'Password', ey_reminder: 'Payment reminder', ey_overdue: 'Overdue payment',
    ey_calendar: 'Payment schedule', ey_pending: 'Pending payments', ey_receipt: 'Payment receipt', ey_report: 'Construction report', ey_team: 'Team',
    ey_agency: 'Agency portal', ey_lead: 'Client registered', ey_won: 'Good news', ey_lost: 'Client update', ey_request: 'Your request',
    ey_commission: 'Commission', ey_reportAg: 'Construction report · agencies', ey_collab: 'Partnership request', ey_emailChange: 'Email change',
    total: 'Total', received: 'Received', pending: 'Pending', balance: 'Balance', expected: 'Expected', yourUnit: 'Your unit', yourProps: 'Your {n} properties',
    allUnits: 'Summary of all your units', planPaid: '{pct} % of the total paid · {a} of {b} payments', receivedOn: 'Received on {d}', nextDue: 'Next due',
    missing: '{x} short', overdueN: 'Overdue by {n} days', overdue: 'Overdue', upcoming: 'Upcoming', totalThese: 'Total of these payments', amountDue: 'Payment amount', prevPending: 'Outstanding from earlier payments', totalPending: 'Total outstanding',
    yourBalance: 'Your balance for the difference', newReport: 'New construction report', property: 'Property', reportDate: 'Report date', propsIntro: 'These are the pending payments for your {n} properties, from most to least urgent:',
    bookCall: 'Book a call',
    proof: 'Proof of registration', agency: 'Agency', dateUtc: 'Date (UTC)', price: 'Price', commissionPct: 'Commission {pct} %', status: 'Status', due: 'deadline',
    sendOnly: "Send-only address · please don't reply to this message.", changeLang: 'To change the language, log in to your client portal.',
  },
  ro: {
    ey_welcome: 'Bun venit', ey_access: 'Acces la portal', ey_password: 'Parolă', ey_reminder: 'Memento de plată', ey_overdue: 'Plată restantă',
    ey_calendar: 'Calendar de plăți', ey_pending: 'Plăți în așteptare', ey_receipt: 'Chitanță de plată', ey_report: 'Raport de construcție', ey_team: 'Echipă',
    ey_agency: 'Portalul agențiilor', ey_lead: 'Client înregistrat', ey_won: 'Vești bune', ey_lost: 'Actualizare client', ey_request: 'Solicitarea voastră',
    ey_commission: 'Comision', ey_reportAg: 'Raport de construcție · agenții', ey_collab: 'Cerere de colaborare', ey_emailChange: 'Schimbare de email',
    total: 'Total', received: 'Primit', pending: 'De plată', balance: 'Sold', expected: 'Prevăzut', yourUnit: 'Unitatea ta', yourProps: 'Cele {n} proprietăți ale tale',
    allUnits: 'Rezumatul tuturor unităților tale', planPaid: '{pct} % din total achitat · {a} din {b} plăți', receivedOn: 'Primit pe {d}', nextDue: 'Următoarea scadență',
    missing: 'Lipsesc {x}', overdueN: 'Restantă de {n} zile', overdue: 'Restant', upcoming: 'Următor', totalThese: 'Totalul acestor plăți', amountDue: 'Suma plății', prevPending: 'Restanțe din plățile anterioare', totalPending: 'Total de plată',
    yourBalance: 'Soldul tău pentru diferență', newReport: 'Raport nou de construcție', property: 'Proprietate', reportDate: 'Data raportului', propsIntro: 'Acestea sunt plățile în așteptare pentru cele {n} proprietăți ale tale, de la cea mai urgentă la cea mai puțin urgentă:',
    bookCall: 'Programați apelul',
    proof: 'Dovada înregistrării', agency: 'Agenție', dateUtc: 'Data (UTC)', price: 'Preț', commissionPct: 'Comision {pct} %', status: 'Stare', due: 'termen',
    sendOnly: 'Adresă doar pentru trimitere · te rugăm să nu răspunzi la acest mesaj.', changeLang: 'Pentru a schimba limba, accesează portalul tău de client.',
  },
  id: {
    ey_welcome: 'Selamat datang', ey_access: 'Akses portal', ey_password: 'Kata sandi', ey_reminder: 'Pengingat pembayaran', ey_overdue: 'Pembayaran terlambat',
    ey_calendar: 'Jadwal pembayaran', ey_pending: 'Pembayaran tertunda', ey_receipt: 'Bukti pembayaran', ey_report: 'Laporan konstruksi', ey_team: 'Tim',
    ey_agency: 'Portal agensi', ey_lead: 'Klien terdaftar', ey_won: 'Kabar baik', ey_lost: 'Pembaruan klien', ey_request: 'Permintaan Anda',
    ey_commission: 'Komisi', ey_reportAg: 'Laporan konstruksi · agensi', ey_collab: 'Permintaan kerja sama', ey_emailChange: 'Perubahan email',
    total: 'Total', received: 'Diterima', pending: 'Sisa', balance: 'Saldo', expected: 'Seharusnya', yourUnit: 'Unit Anda', yourProps: '{n} properti Anda',
    allUnits: 'Ringkasan semua unit Anda', planPaid: '{pct} % dari total terbayar · {a} dari {b} pembayaran', receivedOn: 'Diterima {d}', nextDue: 'Jatuh tempo berikutnya',
    missing: 'Kurang {x}', overdueN: 'Terlambat {n} hari', overdue: 'Terlambat', upcoming: 'Berikutnya', totalThese: 'Total pembayaran ini', amountDue: 'Jumlah pembayaran', prevPending: 'Sisa pembayaran sebelumnya', totalPending: 'Total sisa',
    yourBalance: 'Saldo Anda untuk selisihnya', newReport: 'Laporan konstruksi baru', property: 'Properti', reportDate: 'Tanggal laporan', propsIntro: 'Berikut pembayaran tertunda untuk {n} properti Anda, dari yang paling mendesak:',
    bookCall: 'Jadwalkan panggilan',
    proof: 'Bukti pendaftaran', agency: 'Agensi', dateUtc: 'Tanggal (UTC)', price: 'Harga', commissionPct: 'Komisi {pct} %', status: 'Status', due: 'batas waktu',
    sendOnly: 'Email khusus pengiriman · mohon jangan membalas pesan ini.', changeLang: 'Untuk mengubah bahasa, masuk ke portal klien Anda.',
  },
};
export const tx = (lang: string | null | undefined, key: string, vars: Record<string, string | number> = {}) =>
  String(TX[lang2(lang)][key] ?? TX.es[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

// ---------- page ----------
export interface WrapOpts { lang?: string | null; eyebrow?: string; note?: string; mail?: string; preheader?: string }
const a = (href: string, text: string, extra = '') => `<a href="${href}" style="color:${B};text-decoration:underline;${extra}">${text}</a>`;

/** Full HTML document. `inner` = body blocks (h/p/kv/dark/ptable/btn…) — no header/footer. */
export function brandWrap(subject: string, inner: string, o: WrapOpts = {}): string {
  const L = lang2(o.lang);
  const mail = o.mail || 'hello@unrealstudiobali.com';
  const note = o.note ?? tx(L, 'sendOnly');
  const ey = o.eyebrow ? eyebrow(esc(o.eyebrow)) : '';
  return `<!doctype html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title>`
    + `<style>@media (max-width:620px){.px{padding-left:20px!important;padding-right:20px!important}.pt td{padding-left:2px!important;padding-right:2px!important;font-size:10px!important}.pt .th{white-space:normal!important;letter-spacing:.4px!important;font-size:8px!important}.sv{font-size:15px!important;line-height:20px!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-all!important}.kl{width:105px!important;letter-spacing:.6px!important}.big{font-size:28px!important;line-height:34px!important}}</style></head>`
    + `<body style="margin:0;padding:0;background:${AL};">`
    + (o.preheader ? `<div style="display:none;max-height:0;overflow:hidden;">${esc(o.preheader)}</div>` : '')
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${AL};"><tr><td align="center" style="padding:32px 12px;">`
    + `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;">`
    + `<tr><td align="center" style="padding:6px 0 26px;"><a href="https://unrealstudiobali.com"><img src="${LOGO}" width="176" height="55" alt="UNREAL Studio" style="display:block;width:176px;height:55px;border:0;"></a></td></tr>`
    + `<tr><td class="px" style="background:${WH};border-radius:20px;padding:40px 36px;color:${B};${BK}">${ey}${inner}</td></tr>`
    + `<tr><td align="center" style="padding:28px 24px 8px;${BK}color:${B};">`
    + `<div style="font-size:12px;line-height:20px;">${a('https://instagram.com/unrealstudiobali', 'Instagram: @unrealstudiobali', HV)} &nbsp;·&nbsp; ${a('mailto:' + mail, mail)} &nbsp;·&nbsp; ${a('https://unrealstudiobali.com', 'unrealstudiobali.com')}</div>`
    + `<div style="font-size:11px;line-height:18px;margin-top:6px;color:#7A6A5A;">Bali, Indonesia</div>`
    + `<div style="font-size:11px;line-height:18px;margin-top:10px;color:#7A6A5A;">${note ? note + '<br>' : ''}© ${new Date().getFullYear()} Unreal Studio · Bali</div>`
    + `</td></tr></table></td></tr></table></body></html>`;
}

// ---------- blocks (strings are HTML: callers escape user data) ----------
/** Section label + rule at the top of the card (first block of `inner`). */
export const eyebrow = (t: string) => `<div style="${HV}font-size:10px;letter-spacing:2.4px;color:${B};text-transform:uppercase;">${t}.</div><div style="height:1px;line-height:1px;background:${B};margin:12px 0 28px;font-size:0;">&nbsp;</div>`;
export const h = (t: string) => `<div style="${HV}font-size:24px;line-height:30px;color:${B};">${t}</div>`;
export const p = (t: string, top = 12, size = 15, extra = '') => `<p style="${BK}margin:${top}px 0 0;font-size:${size}px;line-height:${Math.round(size * 1.6)}px;color:${B};${extra}">${t}</p>`;
export const small = (t: string, top = 18) => p(t, top, 12, 'opacity:.6;');
export const note = (t: string, top = 22) => `<div style="margin-top:${top}px;background:${AL};border-left:3px solid ${B};border-radius:10px;padding:14px 16px;${BK}font-size:13px;line-height:20px;color:${B};">${t}</div>`;
export const alertNote = (t: string, top = 16) => `<div style="margin-top:${top}px;border:1px solid ${ALERT};border-radius:12px;padding:12px 14px;${HV}font-size:11px;line-height:17px;color:${ALERT};">${t}</div>`;
export const btn = (label: string, href: string) => `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:32px auto 0;"><tr><td style="background:${B};border-radius:999px;"><a href="${href}" style="display:inline-block;padding:15px 34px;${HV}font-size:13px;letter-spacing:1.2px;color:${WH};text-decoration:none;">${label} &rarr;</a></td></tr></table>`;
export const link = (href: string, text?: string) => `<a href="${href}" style="color:${B};text-decoration:underline;word-break:break-all;">${text ?? esc(href.replace(/^https?:\/\//, ''))}</a>`;

export const kv = (pairs: [string, string][], top = 22) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${top}px;">${pairs.map(([k, v]) =>
  `<tr><td class="kl" style="padding:10px 12px 10px 0;border-bottom:1px solid ${AL};${BK}font-size:11px;letter-spacing:1.4px;text-transform:uppercase;color:${SI};width:190px;vertical-align:top;line-height:16px;">${k}</td>`
  + `<td style="padding:10px 0;border-bottom:1px solid ${AL};${HV}font-size:14px;line-height:20px;color:${B};word-break:break-all;">${v}</td></tr>`).join('')}</table>`;

export const bullets = (items: string[], top = 14) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:${top}px;">${items.map((i) =>
  `<tr><td style="width:22px;vertical-align:top;padding:5px 0;"><span style="display:inline-block;width:6px;height:6px;border-radius:6px;background:${B};margin-top:7px;"></span></td><td style="padding:5px 0;${BK}font-size:15px;line-height:22px;color:${B};">${i}</td></tr>`).join('')}</table>`;

export interface Stat { label: string; value: string; emph?: boolean; color?: string }
/** Brown summary card. progress = [pct 0-100, caption] — payments only, never construction. */
export function dark(label: string, title: string | null, stats: Stat[] = [], o: { progress?: [number, string]; extra?: string; top?: number } = {}) {
  const tds = stats.map((s, i) => `<td${i === stats.length - 1 && stats.length > 1 ? ' align="right"' : ''} style="vertical-align:top;padding-right:8px;">`
    + `<div style="${BK}font-size:10px;letter-spacing:1.4px;color:${s.emph ? AL : SI};text-transform:uppercase;">${s.label}</div>`
    + `<div class="sv" style="${s.emph ? HV : XL}font-size:20px;line-height:26px;color:${s.color || (s.emph ? AL : WH)};margin-top:4px;white-space:nowrap;">${s.value}</div></td>`).join('');
  const pr = o.progress ? (() => { const pct = Math.max(1, Math.min(100, Math.round(o.progress![0]))); return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;"><tr>`
    + `<td width="${pct}%" style="height:6px;line-height:6px;font-size:0;background:${AL};border-radius:${pct === 100 ? '6px' : '6px 0 0 6px'};">&nbsp;</td>`
    + (pct < 100 ? `<td width="${100 - pct}%" style="height:6px;line-height:6px;font-size:0;background:#5C4128;border-radius:0 6px 6px 0;">&nbsp;</td>` : '')
    + `</tr></table><div style="${BK}font-size:11px;color:${SI};margin-top:8px;">${o.progress![1]}</div>`; })() : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${o.top ?? 30}px;background:${B};border-radius:16px;"><tr><td style="padding:24px;">`
    + `<div style="${BK}font-size:11px;letter-spacing:1.6px;color:${AL};text-transform:uppercase;">${label}</div>`
    + (title ? `<div style="${HV}font-size:20px;line-height:26px;color:${WH};margin-top:6px;">${title}</div>` : '')
    + (tds ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;"><tr>${tds}</tr></table>` : '')
    + pr + (o.extra || '') + `</td></tr></table>`;
}

export const darkLine = (label: string, value: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:18px;border-top:1px solid #5C4128;"><tr>`
  + `<td style="padding-top:14px;${BK}font-size:12px;color:${SI};">${label}</td><td align="right" style="padding-top:14px;${XL}font-size:15px;color:${WH};white-space:nowrap;">${value}</td></tr></table>`;

export const bigFigure = (label: string, amount: string, subLabel: string, subValue: string, status: string, alert = false, top = 24) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${top}px;background:${AL};border-radius:16px;"><tr><td align="center" style="padding:24px;">`
  + `<div style="${BK}font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:${B};opacity:.7;">${label}</div>`
  + `<div class="big" style="${HV}font-size:34px;line-height:42px;color:${B};margin-top:6px;">${amount}</div>`
  + `<div style="${BK}font-size:12px;color:${B};opacity:.7;margin-top:10px;">${subLabel}</div>`
  + `<div style="${HV}font-size:16px;color:${B};margin-top:2px;">${subValue}</div>`
  + `<div style="${HV}font-size:13px;color:${alert ? ALERT : B};margin-top:10px;">${status}</div></td></tr></table>`;

export const unitHead = (name: string, sub: string, top = 34) => `<div style="margin-top:${top}px;${HV}font-size:16px;line-height:22px;color:${B};">${name}</div><div style="${BK}font-size:12px;color:${B};opacity:.65;margin-top:2px;">${sub}</div>`;

export const propBlock = (name: string, sub: string, amount: string, status: string, alert: boolean) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px;background:${alert ? ALERT_BG : AL};border-radius:14px;"><tr>`
  + `<td style="padding:18px 20px;vertical-align:top;"><div style="${HV}font-size:15px;color:${B};">${name}</div><div style="${BK}font-size:12px;color:${B};opacity:.7;margin-top:3px;">${sub}</div>`
  + `<div style="${HV}font-size:12px;color:${alert ? ALERT : B};margin-top:8px;">${status}</div></td>`
  + `<td align="right" style="padding:18px 20px;vertical-align:top;${HV}font-size:20px;color:${B};white-space:nowrap;">${amount}</td></tr></table>`;

// ---------- payment table ----------
export type PayState = 'paid' | 'next' | 'future' | 'overdue' | 'short';
export interface PayRow { label: string; sub?: string; due: string; amount: string; recv: string; recvZero: boolean; bal: string; balZero: boolean; state: PayState }
export interface PayCols { concept: string; due: string; amount: string; received: string; balance: string; total: string }
const TH = `padding:0 8px 10px;${HV}font-size:9px;letter-spacing:1.6px;text-transform:uppercase;color:${SI};border-bottom:1px solid ${B};white-space:nowrap;`;
export function ptable(rows: PayRow[], cols: PayCols, tot: { amount: string; recv: string; bal: string; alert: boolean }, top = 26) {
  const head = `<tr><td style="${TH}padding-left:10px;padding-right:0;">&nbsp;</td><td class="th" style="${TH}">${cols.concept}</td><td class="th" style="${TH}">${cols.due}</td>`
    + `<td class="th" align="right" style="${TH}">${cols.amount}</td><td class="th" align="right" style="${TH}">${cols.received}</td><td class="th" align="right" style="${TH}padding-right:10px;">${cols.balance}</td></tr>`;
  const body = rows.map((r) => {
    const bad = r.state === 'overdue' || r.state === 'short';
    const hi = bad || r.state === 'next';
    const bg = r.state === 'next' ? AL : bad ? ALERT_BG : WH;
    const dot = r.state === 'paid' ? `width:8px;height:8px;background:${B};` : bad ? `width:8px;height:8px;background:${ALERT};` : r.state === 'next' ? `width:6px;height:6px;border:1px solid ${B};` : `width:6px;height:6px;border:1px solid ${SI};`;
    const c = `padding:14px 8px;border-bottom:1px solid ${AL};font-size:13px;line-height:16px;color:${B};white-space:nowrap;`;
    const sub = r.sub ? `<br><span style="${BK}font-size:11px;color:${bad ? ALERT : B};${bad ? '' : 'opacity:.7;'}">${r.sub}</span>` : '';
    const balS = r.balZero ? `${BK}color:${SI};` : bad ? `${HV}color:${ALERT};` : HV;
    return `<tr style="background:${bg};"><td width="18" style="${c}${hi ? 'border-radius:12px 0 0 12px;' : ''}padding-left:10px;padding-right:0;vertical-align:top;"><span style="display:inline-block;border-radius:8px;${dot}"></span></td>`
      + `<td style="${c}${HV}white-space:normal;">${r.label}${sub}</td><td style="${c}${BK}">${r.due}</td>`
      + `<td align="right" style="${c}${BK}">${r.amount}</td><td align="right" style="${c}${BK}${r.recvZero ? `color:${SI};` : ''}">${r.recv}</td>`
      + `<td align="right" style="${c}${balS}${hi ? 'border-radius:0 12px 12px 0;' : ''}padding-right:10px;">${r.bal}</td></tr>`;
  }).join('');
  const t = `padding:18px 8px 0;${HV}font-size:13px;color:${B};white-space:nowrap;`;
  const foot = `<tr><td style="padding:18px 0 0 10px;">&nbsp;</td><td colspan="2" style="${t}">${cols.total}</td><td align="right" style="${t}">${tot.amount}</td>`
    + `<td align="right" style="${t}">${tot.recv}</td><td align="right" style="${t}padding-right:10px;${tot.alert ? `color:${ALERT};` : ''}">${tot.bal}</td></tr>`;
  return `<table class="pt" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${top}px;border-collapse:separate;border-spacing:0;">${head}${body}${foot}</table>`;
}
