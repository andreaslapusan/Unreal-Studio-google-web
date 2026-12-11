/**
 * Cuerpos (INTERIOR) de los correos al cliente que se montan en el panel admin — diseño 2.
 * Puros: reciben `t` (i18n.getFixedT del idioma del destinatario) y datos ya resueltos, así los
 * usa el panel (vista previa = correo enviado) y el script de render de prueba. La cabecera/footer
 * la pone send-client-email con el mismo módulo (supabase/functions/_shared/emailDesign.ts).
 * Nunca incluir % de avance de obra.
 */
import { eyebrow, h, p, small, kv, bullets, dark, darkLine, bigFigure, unitHead, propBlock, ptable, btn, link, tx, esc, ALERT, ALERT_ON_DARK, type PayRow, type PayState } from '../supabase/functions/_shared/emailDesign.ts';
import { nextCarryOf } from './paymentBalance.ts';

export type TFn = (key: string, vars?: Record<string, unknown>) => string;
type Money = (n: number, currency: string) => string;

// ---------- bienvenida ----------
export function welcomeBody(t: TFn, lang: string, d: { firstName: string; portalUrl: string; email: string; tempPassword?: string | null }) {
  const name = (d.firstName || '').trim();
  const pairs: [string, string][] = [[t('emails.welcome.access'), link(d.portalUrl)], [t('emails.welcome.emailLabel'), esc(d.email)]];
  if (d.tempPassword) pairs.push([t('emails.welcome.tempPassword'), esc(d.tempPassword)]);
  return eyebrow(tx(lang, 'ey_welcome'))
    + h(name ? t('emails.welcome.greetingName', { name: esc(name) }) : t('emails.welcome.greeting'))
    + p(t('emails.welcome.intro'))
    + bullets([t('emails.welcome.b1'), t('emails.welcome.b2'), t('emails.welcome.b3')])
    + kv(pairs) + small(t('emails.welcome.security')) + btn(t('emails.welcome.cta'), d.portalUrl);
}

// ---------- aviso de reporte (manual) ----------
export function reportBody(t: TFn, lang: string, d: { name: string; project: string; unit?: string | null; portalUrl: string }) {
  return eyebrow(tx(lang, 'ey_report')) + h(t('emails.report.hi', { name: esc(d.name) }))
    + p(t('emails.report.body', { project: `<b>${esc(d.project)}</b>` }))
    + dark(tx(lang, 'newReport'), esc(d.project), d.unit ? [{ label: tx(lang, 'property'), value: esc(d.unit), emph: true }] : [])
    + btn(t('emails.report.cta'), d.portalUrl);
}

// ---------- recordatorio manual (una o varias propiedades) ----------
// carry = lo que queda de pagos anteriores (solo en el próximo pago, no en uno vencido; ver nextCarryOf)
export interface ReminderItem { project: string; label: string; amount: number; currency: string; dueStr: string; d: number; carry?: number }
const carryLine = (lang: string, x: ReminderItem, money: Money) => (x.carry || 0) > 0.009
  ? `${tx(lang, 'prevPending')}: ${money(x.carry!, x.currency)} · <b>${tx(lang, 'totalPending')}: ${money(x.amount + x.carry!, x.currency)}</b>` : '';
export function reminderBody(t: TFn, lang: string, d: { name: string; lead: string; items: ReminderItem[]; portalUrl: string; money: Money }) {
  const { items, money } = d;
  const status = (x: ReminderItem) => x.d > 0 ? t('emails.reminder.daysLeft', { n: x.d }) : x.d === 0 ? t('emails.reminder.dueToday') : t('emails.reminder.daysOverdue', { n: Math.abs(x.d) });
  const overdue = items[0].d <= 0;
  let body: string;
  if (items.length === 1) {
    const x = items[0];
    body = p(t('emails.reminder.paymentFor', { project: `<b>${esc(x.project)}</b>`, label: esc(x.label) }), 6)
      + bigFigure(esc(x.label), money(x.amount, x.currency), t('emails.reminder.deadlineLabel'), esc(x.dueStr), status(x), x.d <= 0)
      + (carryLine(lang, x, money) ? p(carryLine(lang, x, money), 12, 14) : '');
  } else {
    body = p(tx(lang, 'propsIntro', { n: items.length }), 10)
      + items.map((x) => propBlock(esc(x.project), `${esc(x.label)} · ${tx(lang, 'due')} ${esc(x.dueStr)}${carryLine(lang, x, money) ? '<br>' + carryLine(lang, x, money) : ''}`, money(x.amount, x.currency), status(x), x.d <= 0)).join('');
    const cur = items[0].currency;
    if (items.every((x) => x.currency === cur)) {
      const sum = (f: (x: ReminderItem) => boolean) => items.filter(f).reduce((s, x) => s + x.amount, 0);
      const od = sum((x) => x.d <= 0), up = sum((x) => x.d > 0), cr = items.reduce((s, x) => s + (x.carry || 0), 0);
      const stats = [...(od ? [{ label: tx(lang, 'overdue'), value: money(od, cur) }] : []), ...(up ? [{ label: tx(lang, 'upcoming'), value: money(up, cur) }] : []), ...(cr > 0.009 ? [{ label: tx(lang, 'prevPending'), value: money(cr, cur) }] : []), { label: tx(lang, 'total'), value: money(od + up + cr, cur), emph: true }];
      body += dark(tx(lang, 'totalThese'), null, stats, { top: 18 });
    }
  }
  return eyebrow(tx(lang, overdue ? 'ey_overdue' : 'ey_reminder')) + h(t('emails.reminder.hi', { name: esc(d.name) })) + p(d.lead)
    + body + small(t('emails.reminder.recommendation')) + btn(t('emails.reminder.cta'), d.portalUrl);
}

// ---------- calendario de pagos / descuadre ----------
export interface CalPayment { label: string; due_date: string | null; amount: number; credited: number; received: boolean; paid_at?: string | null; bank_fee?: number | null }
export interface CalUnit { title: string; currency: string; payments: CalPayment[] }
export function calendarBody(t: TFn, lang: string, d: { mode: 'calendar' | 'shortfall'; name: string; units: CalUnit[]; portalUrl: string; money: Money; today: string; fmtDate: (iso: string) => string }) {
  const { money, fmtDate } = d;
  const K = d.mode === 'shortfall' ? 'emails.shortfall' : 'emails.calendar';
  const cols = { concept: t('emails.calendar.colConcept'), due: t('emails.calendar.colDue'), amount: t('emails.calendar.colAmount'), received: t('emails.calendar.colReceived'), balance: t('emails.calendar.colBalance'), total: t('emails.calendar.total') };
  const days = (iso: string) => Math.round((Date.parse(iso.slice(0, 10) + 'T12:00:00Z') - Date.parse(d.today + 'T12:00:00Z')) / 86400000);
  const sums = (u: CalUnit) => { const tA = u.payments.reduce((s, x) => s + Number(x.amount), 0); const tR = u.payments.reduce((s, x) => s + x.credited, 0); return { tA, tR }; };
  const table = (u: CalUnit, top?: number) => {
    let nextSet = false;
    // Arrastre al próximo pago: misma regla que el portal (credited = neto + comisión → received_amount).
    const nc = nextCarryOf(u.payments.map((x, i) => ({ id: String(i), received: x.received, amount: Number(x.amount), received_amount: x.received ? x.credited : null, due_date: x.due_date })), d.today);
    const rows: PayRow[] = u.payments.map((x, i) => {
      const bal = Number(x.amount) - x.credited;
      let state: PayState = 'future'; let sub = '';
      if (x.received && bal > 0.009) { state = 'short'; sub = tx(lang, 'missing', { x: money(bal, u.currency) }); }
      else if (x.received) { state = 'paid'; sub = x.paid_at ? tx(lang, 'receivedOn', { d: fmtDate(x.paid_at) }) : ''; }
      else if (x.due_date && days(x.due_date) < 0) { state = 'overdue'; sub = tx(lang, 'overdueN', { n: Math.abs(days(x.due_date)) }); }
      else if (!nextSet) {
        state = 'next'; sub = tx(lang, 'nextDue'); nextSet = true;
        if (nc.id === String(i) && nc.carry > 0.009) sub += `<br>${tx(lang, 'prevPending')}: ${money(nc.carry, u.currency)}<br><b>${tx(lang, 'totalPending')}: ${money(Number(x.amount) + nc.carry, u.currency)}</b>`;
      }
      return { label: esc(x.label), sub, due: x.due_date ? fmtDate(x.due_date) : '—', amount: money(Number(x.amount), u.currency), recv: money(x.credited, u.currency), recvZero: x.credited <= 0.009, bal: money(bal, u.currency), balZero: Math.abs(bal) <= 0.009, state };
    });
    const { tA, tR } = sums(u);
    return ptable(rows, cols, { amount: money(tA, u.currency), recv: money(tR, u.currency), bal: money(tA - tR, u.currency), alert: rows.some((r) => r.state === 'overdue' || r.state === 'short') }, top);
  };
  const stats = (tA: number, tR: number, cur: string) => [{ label: tx(lang, 'total'), value: money(tA, cur) }, { label: tx(lang, 'received'), value: money(tR, cur) }, { label: tx(lang, 'pending'), value: money(tA - tR, cur), emph: true }];
  let body = '';
  if (d.mode === 'shortfall') {
    for (const u of d.units) {
      const rec = u.payments.filter((x) => x.received);
      const exp = rec.reduce((s, x) => s + Number(x.amount), 0), got = rec.reduce((s, x) => s + x.credited, 0);
      const fees = rec.reduce((s, x) => s + Number(x.bank_fee || 0), 0);
      const { tA, tR } = sums(u);
      body += dark(esc(u.title), tx(lang, 'yourBalance'), [{ label: tx(lang, 'expected'), value: money(exp, u.currency) }, { label: tx(lang, 'received'), value: money(got, u.currency) }, { label: tx(lang, 'balance'), value: money(got - exp, u.currency), emph: true, color: ALERT_ON_DARK }],
        { extra: fees > 0 ? darkLine(t('emails.shortfall.feesCovered'), money(fees, u.currency)) : '' })
        + table(u)
        + kv([[t('emails.shortfall.toCover'), `<span style="color:${ALERT};">${money(exp - got, u.currency)}</span>`], [t('emails.shortfall.balance'), money(tA - tR, u.currency)]]);
    }
    body += p(t('emails.shortfall.outro'), 18);
  } else if (d.units.length === 1) {
    const u = d.units[0]; const { tA, tR } = sums(u);
    const paid = u.payments.filter((x) => x.received).length;
    body = dark(tx(lang, 'yourUnit'), esc(u.title), stats(tA, tR, u.currency), { progress: [tA ? (tR / tA) * 100 : 0, tx(lang, 'planPaid', { pct: tA ? Math.round((tR / tA) * 100) : 0, a: paid, b: u.payments.length })] }) + table(u);
  } else {
    const cur = d.units[0]?.currency;
    if (d.units.every((u) => u.currency === cur)) {
      const all = d.units.flatMap((u) => u.payments);
      const tA = all.reduce((s, x) => s + Number(x.amount), 0), tR = all.reduce((s, x) => s + x.credited, 0);
      body = dark(tx(lang, 'yourProps', { n: d.units.length }), tx(lang, 'allUnits'), stats(tA, tR, cur), { progress: [tA ? (tR / tA) * 100 : 0, tx(lang, 'planPaid', { pct: tA ? Math.round((tR / tA) * 100) : 0, a: all.filter((x) => x.received).length, b: all.length })] });
    }
    d.units.forEach((u, i) => {
      const { tA, tR } = sums(u);
      body += unitHead(`${i + 1} · ${esc(u.title)}`, `${tx(lang, 'total')} ${money(tA, u.currency)} · ${tx(lang, 'received')} ${money(tR, u.currency)} · ${tx(lang, 'pending')} ${money(tA - tR, u.currency)}`) + table(u, 14);
    });
  }
  return eyebrow(tx(lang, d.mode === 'shortfall' ? 'ey_pending' : 'ey_calendar')) + h(t('emails.calendar.hi', { name: esc(d.name) })) + p(t(K + '.intro'))
    + body + btn(t('emails.calendar.cta'), d.portalUrl);
}

// ---------- comprobante de pago (recibí) ----------
// prevOwed/totalOwed solo si hay deuda de pagos anteriores ya vencidos (si no, el correo queda igual que antes).
export function receiptBody(t: TFn, lang: string, d: { name: string; concept: string; unit: string; due: string; received: string; pending: string; pendingPositive: boolean; prevOwed?: string; totalOwed?: string; paidDate?: string; dueDate?: string; number: string; portalUrl: string }) {
  const pairs: [string, string][] = [];
  if (d.paidDate) pairs.push([t('emails.recibi.paymentDate'), esc(d.paidDate)]);
  if (d.dueDate) pairs.push([t('emails.recibi.dueDate'), esc(d.dueDate)]);
  pairs.push([t('emails.recibi.number'), esc(d.number)]);
  return eyebrow(tx(lang, 'ey_receipt')) + h(t('emails.recibi.title')) + p(t('emails.recibi.hi', { name: esc(d.name) }))
    + dark(esc(d.concept), esc(d.unit) || null, [{ label: tx(lang, 'amountDue'), value: d.due }, { label: t('emails.recibi.amountReceived'), value: d.received }, { label: tx(lang, 'pending'), value: d.pending, emph: true, ...(d.pendingPositive ? { color: ALERT_ON_DARK } : {}) }], { top: 24, extra: d.prevOwed ? darkLine(tx(lang, 'prevPending'), d.prevOwed) + darkLine(`<b>${tx(lang, 'totalPending')}</b>`, `<b>${d.totalOwed ?? ''}</b>`) : '' })
    + kv(pairs) + p(t('emails.recibi.downloadInstruction'), 18, 14) + btn(t('emails.recibi.cta'), d.portalUrl);
}

