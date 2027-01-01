import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';

// Dashboard en tiempo casi-real de la Raspberry Pi de casa (Madrid). Lee la fila pi_status (id=1) que
// alimenta el daemon ~/jobs/pi_metrics_push.py cada ~8s. Solo lectura; es una herramienta interna de ops.
type PiData = Record<string, any>;
const PORTAL_NAMES: Record<string, string> = { idealista: 'Idealista', fotocasa: 'Fotocasa', habitaclia: 'Habitaclia', pisos: 'pisos.com', indomio: 'Indomio' };

const fmtUptime = (s: number): string => {
  if (!s) return '—';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};
const tempColor = (t: number): string => (t >= 78 ? 'text-red-600' : t >= 68 ? 'text-amber-500' : 'text-emerald-600');
const barColor = (p: number): string => (p >= 90 ? 'bg-red-500' : p >= 70 ? 'bg-amber-500' : 'bg-emerald-500');

const Stat: React.FC<{ label: string; value: React.ReactNode; sub?: string; color?: string }> = ({ label, value, sub, color }) => (
  <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
    <div className="text-[11px] font-black uppercase tracking-widest text-primary/40">{label}</div>
    <div className={`text-3xl font-bold mt-1 ${color || 'text-primary'}`}>{value}</div>
    {sub && <div className="text-xs text-primary/50 mt-1">{sub}</div>}
  </div>
);
const Gauge: React.FC<{ label: string; pct: number; sub: string }> = ({ label, pct, sub }) => (
  <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
    <div className="text-[11px] font-black uppercase tracking-widest text-primary/40">{label}</div>
    <div className="text-3xl font-bold mt-1 text-primary">{pct}%</div>
    <div className="text-xs text-primary/50 mt-1">{sub}</div>
    <div className="h-2 rounded-full bg-gray-100 mt-2 overflow-hidden"><div className={`h-full ${barColor(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
  </div>
);
const Badge: React.FC<{ ok: boolean | null | undefined; label: string }> = ({ ok, label }) => (
  <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold ${ok === true ? 'bg-emerald-50 text-emerald-700' : ok === false ? 'bg-red-50 text-red-600' : 'bg-gray-100 text-primary/50'}`}>
    <span className={`w-2.5 h-2.5 rounded-full ${ok === true ? 'bg-emerald-500' : ok === false ? 'bg-red-500' : 'bg-gray-400'}`} />{label}
  </div>
);

// Cuentas Claude (ops.claude_accounts, lo escribe ~/jobs/claude_accounts_collect.py cada 5 min). Ámbar ≥75 %, rojo ≥90 %.
const usageColor = (p: number): string => (p >= 90 ? 'bg-red-500' : p >= 75 ? 'bg-amber-500' : 'bg-emerald-500');
const fmtWhen = (ts?: number | null, withDate = true): string =>
  ts ? new Date(ts * 1000).toLocaleString('es-ES', withDate ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }) : '—';
const UsageBar: React.FC<{ label: string; w?: { pct: number; resets_at?: number | null } | null }> = ({ label, w }) => {
  const pct = w?.pct ?? 0;
  return (
    <div>
      <div className="flex justify-between text-xs text-primary/60"><span>{label}</span><span className="font-bold text-primary">{w ? `${pct}%` : '0%'}</span></div>
      <div className="h-2 rounded-full bg-gray-100 mt-1 overflow-hidden"><div className={`h-full ${usageColor(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
      <div className="text-[10px] text-primary/40 mt-0.5">{w?.resets_at ? `se reinicia ${fmtWhen(w.resets_at)}` : 'sin uso en esta ventana'}</div>
    </div>
  );
};
const ClaudeAccounts: React.FC<{ acc: any }> = ({ acc }) => (
  <div>
    <div className="text-[11px] font-black uppercase tracking-widest text-primary/40 mb-2">Cuentas Claude · uso</div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {(acc.accounts || []).map((a: any) => {
        const out = (a.exhausted_until && a.exhausted_until * 1000 > Date.now()) || a.status === 'rejected';
        return (
          <div key={a.id} className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-primary">{a.name}</div>
                <div className="text-xs text-primary/50">{a.where}</div>
              </div>
              <span className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-widest ${out ? 'bg-red-50 text-red-600' : a.active ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-primary/50'}`}>
                {out ? 'Agotada' : a.active ? 'Activa' : 'En espera'}
              </span>
            </div>
            <UsageBar label="5 horas" w={a.five_hour} />
            <UsageBar label="Semana" w={a.seven_day} />
            <div className="text-[11px] text-primary/50 space-y-0.5">
              {out && a.exhausted_until && <div className="text-red-600 font-bold">Pausada hasta {fmtWhen(a.exhausted_until)}</div>}
              <div>Token: {a.token_type || '—'} · caduca {a.token_expires ? new Date(a.token_expires * 1000).toLocaleDateString('es-ES') : '—'}</div>
              <div>{a.ok ? 'Actualizado' : '⚠ Sin respuesta · último dato'} {fmtWhen(a.updated, false)}</div>
            </div>
          </div>
        );
      })}
    </div>
  </div>
);

const PiDashboard: React.FC = () => {
  const [d, setD] = useState<PiData | null>(null);
  const [updatedAt, setUpdatedAt] = useState('');
  const [stale, setStale] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval>>();

  const load = async () => {
    const { data } = await supabase.from('pi_status').select('data,ops,updated_at').eq('id', 1).maybeSingle();
    if (data) { setD({ ...((data as any).data || {}), ...((data as any).ops || {}) }); setUpdatedAt((data as any).updated_at); }
  };
  useEffect(() => { void load(); timer.current = setInterval(() => void load(), 500); return () => clearInterval(timer.current); }, []);
  useEffect(() => {
    const t = setInterval(() => { if (updatedAt) setStale(Math.round((Date.now() - new Date(updatedAt).getTime()) / 1000)); }, 500);
    return () => clearInterval(t);
  }, [updatedAt]);

  if (!d) return <div className="text-primary/50 p-8">Cargando estado del Pi…</div>;
  const live = stale < 25;
  // Flags de vcgencmd get_throttled (d.throttled, p.ej. "0x80000"). Bit 0 = bajo
  // voltaje AHORA (eso sí es problema de alimentación); bits 0-3 = algún recorte
  // activo ahora (voltaje/freq/temp). 0x80000 = solo "hubo límite de temperatura
  // alguna vez" → NO es fallo de corriente, por eso Alimentación debe salir verde.
  const thr = typeof d.throttled === 'string' ? (parseInt(d.throttled, 16) || 0) : 0;
  const powerOk = (thr & 0x1) === 0;            // bajo voltaje ahora mismo
  const throttlingNow = (thr & 0xF) !== 0;      // algún recorte activo ahora
  const powerLabel = powerOk ? 'Alimentación OK' : 'Alimentación: bajo voltaje';
  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold text-primary">Technology</h2>
      {d.claude_accounts?.accounts && <ClaudeAccounts acc={d.claude_accounts} />}

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h3 className="text-xl font-bold text-primary">Raspberry Pi · Madrid</h3>
          <div className="text-sm text-primary/50">IP {d.ip || '—'} · Tailscale {d.tailscale_ip || '—'} · uptime {fmtUptime(d.uptime_s)}</div>
        </div>
        <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-black uppercase tracking-widest ${live ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
          <span className={`w-2 h-2 rounded-full ${live ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />{live ? 'En vivo' : `Hace ${stale}s`}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Temperatura" value={`${d.temp_c ?? '—'}°C`} color={tempColor(d.temp_c)} sub={throttlingNow ? '⚠ Throttling' : 'Sin throttling'} />
        <Stat label="CPU" value={`${d.load_pct ?? 0}%`} sub={`carga ${(d.load || []).join(' / ')} · ${d.cpu_mhz || 0} MHz`} />
        <Gauge label="RAM" pct={d.mem_pct || 0} sub={`${d.mem_used_mb} / ${d.mem_total_mb} MB`} />
        <Gauge label="Disco" pct={d.disk_pct || 0} sub={`${d.disk_used_gb} / ${d.disk_total_gb} GB`} />
        {d.ext_disk_present && (
          <Gauge label="Disco externo" pct={d.ext_disk_pct || 0}
            sub={`${d.ext_disk_used_gb} / ${Math.round(d.ext_disk_total_gb)} GB`} />
        )}
      </div>

      <div>
        <div className="text-[11px] font-black uppercase tracking-widest text-primary/40 mb-2">Servicios</div>
        <div className="flex flex-wrap gap-2">
          <Badge ok={powerOk} label={powerLabel} />
          <Badge ok={d.tailscale_up} label="Tailscale (VPN casa)" />
          <Badge ok={d.adguard_up} label="AdGuard (DNS / anuncios)" />
          <Badge ok={d.tunnel_up} label="Túnel SSH" />
          <Badge ok={d.cdp_up} label="Navegador residencial" />
          <Badge ok={d.pi_unreachable ? false : true} label="Pi accesible" />
        </div>
      </div>

      {Array.isArray(d.tasks) && d.tasks.length > 0 && (
        <div>
          <div className="text-[11px] font-black uppercase tracking-widest text-primary/40 mb-2">Tareas activas en la Pi</div>
          <div className="flex flex-wrap gap-2">
            {d.tasks.map((tk: any, i: number) => <Badge key={i} ok={tk.on} label={tk.name} />)}
          </div>
        </div>
      )}

      <div>
        <div className="text-[11px] font-black uppercase tracking-widest text-primary/40 mb-2">Internet</div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Stat label="Bajada" value={d.speed_down_mbps != null ? `${d.speed_down_mbps} Mbps` : '—'} color="text-emerald-600" />
          <Stat label="Subida" value={d.speed_up_mbps != null ? `${d.speed_up_mbps} Mbps` : '—'} />
          <Stat label="Ping" value={d.ping_ms != null ? `${d.ping_ms} ms` : '—'} />
          <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
            <div className="text-[11px] font-black uppercase tracking-widest text-primary/40">IP pública</div>
            <div className="text-base font-bold mt-1 text-primary break-all">{d.pub_ip || '—'}</div>
            <div className="text-xs text-primary/50 mt-1">{d.isp || ''}{d.city ? ' · ' + d.city : ''}</div>
          </div>
        </div>
        {(d.speed_down_mbps != null) && <div className="text-[10px] text-primary/30 mt-1">Velocidad medida cada ~30 min.</div>}
      </div>

      {Array.isArray(d.devices) && d.devices.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
          <div className="text-[11px] font-black uppercase tracking-widest text-primary/40 mb-3">Dispositivos conectados ({d.device_count ?? d.devices.length})</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2">
            {d.devices.map((dev: any, i: number) => (
              <div key={i} className="flex items-center justify-between text-sm border-b border-gray-50 pb-1.5 gap-2">
                <span className="font-medium text-primary truncate">{dev.name || dev.vendor || 'Dispositivo'}</span>
                <span className="text-xs text-primary/40 font-mono shrink-0">{dev.ip}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {d.presence && (
        <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <div className="text-[11px] font-black uppercase tracking-widest text-primary/40">Presencia en casa · ondas WiFi</div>
            <Badge ok={d.presence.status === 'movimiento' || d.presence.status === 'alguien en casa' ? true : d.presence.std == null ? null : false} label={d.presence.status} />
          </div>
          {Array.isArray(d.presence.series) && d.presence.series.length > 1 && (() => {
            const s: number[] = d.presence.series; const max = Math.max(2, ...s);
            const pts = s.map((v, i) => `${(i / (s.length - 1)) * 100},${30 - (v / max) * 28}`).join(' ');
            return <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="w-full h-16"><polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" className="text-emerald-600" /></svg>;
          })()}
          <div className="text-xs text-primary/50 mt-2">
            Movimiento WiFi: agitación {d.presence.std ?? '—'} (fondo {d.presence.base ?? '—'}){d.presence.rssi ? ` · señal Pi↔router ${d.presence.rssi} dBm` : ''}
            {d.presence.last_motion ? ` · último movimiento ${new Date(d.presence.last_motion * 1000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : ''}
          </div>
          <div className="text-[10px] text-primary/30 mt-1">Detecta presencia por cómo varía la señal WiFi entre la Pi y el router cuando alguien se mueve (WiFi sensing). No depende de qué dispositivos haya conectados.</div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <div className="text-[11px] font-black uppercase tracking-widest text-primary/40">Scraper inmobiliarias · rotación de portales (15 min c/u)</div>
          <Badge ok={d.scraper_running} label={d.scraper_status || (d.scraper_running ? 'En marcha' : 'Parado')} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 items-start">
          <div><div className="text-2xl font-bold text-primary">{d.agencies_scraped ?? 0}</div><div className="text-xs text-primary/50">inmobiliarias sacadas</div></div>
          <div><div className="text-2xl font-bold text-primary">{d.agencies_pushed_qm ?? 0}</div><div className="text-xs text-primary/50">nuevas → QuickMail</div></div>
          <div className="col-span-2 sm:col-span-1"><div className="text-[11px] font-mono text-primary/40 break-all leading-snug">{d.scraper_last || ''}</div></div>
        </div>
        {d.portal_counts && (
          <div className="mt-4">
            <div className="text-xs text-primary/50 mb-2">
              En turno: <span className="font-bold text-primary">{PORTAL_NAMES[d.scraper_portal] || d.scraper_portal || '—'}</span>
              {d.turn_ends ? ` · hasta ${new Date(d.turn_ends * 1000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : ''}
              {d.turn_n ? ` · turno ${d.turn_n}` : ''}
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(d.portal_counts as Record<string, number>).map(([p, n]) => (
                <div key={p} className={`px-3 py-1.5 rounded-xl text-sm border ${p === d.scraper_portal ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold' : 'bg-gray-50 border-gray-100 text-primary/70'}`}>
                  {p === d.scraper_portal && <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 mr-1.5 animate-pulse" />}
                  {PORTAL_NAMES[p] || p} <span className="font-mono">{n}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {d.dns_today != null && (
        <div className="grid grid-cols-2 gap-4">
          <Stat label="Consultas DNS hoy" value={d.dns_today} />
          <Stat label="Anuncios bloqueados hoy" value={d.blocked_today ?? 0} color="text-emerald-600" />
        </div>
      )}

      <div className="text-[11px] text-primary/30">En vivo (~1 s) desde casa. Última lectura: {updatedAt ? new Date(updatedAt).toLocaleTimeString() : '—'}.</div>
    </div>
  );
};

export default PiDashboard;
