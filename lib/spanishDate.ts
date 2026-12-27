// Sin imports a propósito: scripts/check-payment-balance.ts lo ejecuta con node.
const ES_MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** "Mes AAAA" o "D de mes de AAAA" en español → la misma fecha en `locale`; cualquier otro texto, tal cual. */
export function spanishDateIn(s: string, locale: string): string {
  const m = /^(?:(\d{1,2})\s+(?:de\s+)?)?([a-záéíóú]+)\s+(?:de\s+)?(\d{4})$/i.exec((s || '').trim());
  const i = m ? ES_MONTHS.indexOf(m[2].toLowerCase().replace('setiembre', 'septiembre')) : -1;
  if (!m || i < 0) return s;
  const d = new Date(Date.UTC(+m[3], i, +(m[1] ?? 15)));
  if (d.getUTCMonth() !== i) return s; // "31 de febrero": no se inventa otra fecha
  return d.toLocaleDateString(locale, { ...(m[1] ? { day: 'numeric' as const } : {}), month: 'long', year: 'numeric', timeZone: 'UTC' });
}
