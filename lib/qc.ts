/**
 * Módulo QC / reportes de obra (inspecciones de entrega). Lógica pura y tipos: sin React ni supabase.
 * La tabla de transiciones es la MISMA que el trigger `qc_defect_guard`
 * (supabase/migrations/20261129120000_qc_module.sql): si cambias una, cambia la otra.
 */

export type QcType = 'pre_delivery' | 'handover' | 'reinspection' | 'warranty';
export type QcInspectionStatus = 'in_progress' | 'completed' | 'archived';
export type QcStatus = 'open' | 'in_progress' | 'fixed' | 'verified' | 'closed' | 'reopened' | 'disputed';
export type QcPriority = 'safety' | 'high' | 'normal' | 'cosmetic';
export type QcRoomType = 'all' | 'bathroom' | 'kitchen' | 'mep' | 'pool' | 'exterior';

export interface QcRoom { id: string; name: string; type: QcRoomType; floor?: string | null }
/** Plano de una planta: floor = gf|ff|sf|roof|site (lib/qcPlans › QC_FLOORS). */
export interface QcFloorPlan { floor: string; path: string }

export interface QcInspection {
  id: string;
  project_id: string;
  unit_label: string;
  type: QcType;
  inspector_id: string | null;
  inspection_date: string;
  status: QcInspectionStatus;
  floor_plan: string | null;
  /** v3: un plano por planta; vacío en inspecciones v2 → inspectionPlans() cae a floor_plan. */
  floor_plans?: QcFloorPlan[];
  contractor_name?: string | null;
  contractor_wa?: string | null;
  rooms: QcRoom[];
  checklist: Record<string, string>; // "<roomId>:<itemKey>" → 'ok' | 'na' | <defect uuid>
  notes: string | null;
  client_name: string | null;
  client_signature_path: string | null;
  signed_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface QcPhoto { id: string; defect_id: string; kind: 'before' | 'after'; path: string; created_by: string; created_at: string }
export interface QcEvent { id: number; defect_id: string; type: 'created' | 'status' | 'edit'; from_status: QcStatus | null; to_status: QcStatus | null; note: string | null; actor: string; created_at: string }

export interface QcDefect {
  id: string;
  inspection_id: string;
  room: string | null;
  /** Planta del pin (QcFloorPlan.floor); null = primera planta de la inspección. */
  floor?: string | null;
  pin_x: number | null;
  pin_y: number | null;
  category: string;
  subcategory: string | null;
  title: string;
  description: string | null;
  priority: QcPriority;
  assignee_name: string | null;
  assignee_company: string | null;
  assignee_wa: string | null;
  due_date: string | null;
  status: QcStatus;
  last_note: string | null;
  reopen_count: number;
  fixed_at: string | null; fixed_by: string | null;
  verified_at: string | null; verified_by: string | null;
  /** Cadena de firma: contratista da por hecho (hora del servidor) → Unreal confirma (verified, con nombre). */
  contractor_signed_at?: string | null;
  contractor_signed_name?: string | null;
  verified_name?: string | null;
  closed_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  qc_photos?: QcPhoto[];
  qc_events?: QcEvent[];
}

export const QC_TYPES: QcType[] = ['pre_delivery', 'handover', 'reinspection', 'warranty'];
export const QC_STATUSES: QcStatus[] = ['open', 'in_progress', 'fixed', 'verified', 'closed', 'reopened', 'disputed'];
export const QC_PRIORITY_ORDER: QcPriority[] = ['safety', 'high', 'normal', 'cosmetic'];

export const QC_TRANSITIONS: Record<QcStatus, QcStatus[]> = {
  open: ['in_progress', 'fixed', 'disputed'],
  reopened: ['in_progress', 'fixed', 'disputed'],
  in_progress: ['fixed', 'disputed'],
  fixed: ['verified', 'reopened'],
  verified: ['closed', 'reopened'],
  closed: ['reopened'],
  disputed: ['open', 'closed'],
};
const INSPECTOR_ONLY: QcStatus[] = ['verified', 'closed', 'reopened'];

/** Botones de estado que puede pulsar este usuario (el trigger vuelve a decidir en servidor). */
export function nextStatuses(status: QcStatus, who: { isInspector: boolean; isStaff: boolean }): QcStatus[] {
  if (status === 'disputed') return who.isStaff ? QC_TRANSITIONS.disputed : [];
  return QC_TRANSITIONS[status].filter((s) => !INSPECTOR_ONLY.includes(s) || who.isInspector || who.isStaff);
}

/** Abiertos = aún no arreglados (barra de la lista de inspecciones). */
export const QC_DONE: QcStatus[] = ['verified', 'closed'];

// 18 chips del research (§4) + 'other' (default de la BD).
export const QC_CATEGORIES = [
  'paint', 'crack', 'tile', 'silicone', 'leak', 'damp', 'doors_windows', 'electrical', 'plumbing',
  'hot_water', 'noise', 'smell', 'ac', 'pool', 'roof', 'kitchen', 'cleaning', 'safety', 'design', 'structure', 'other',
] as const;

export const QC_ROOM_TYPES: QcRoomType[] = ['all', 'bathroom', 'kitchen', 'mep', 'pool', 'exterior'];

export interface QcCheckItem { key: string; category: string }
/** Checklist inicial por tipo de estancia (research §4). Textos en locales: empleados.qc.check.<key>. */
export const QC_CHECKLIST: Record<QcRoomType, QcCheckItem[]> = {
  all: [
    { key: 'walls', category: 'crack' },
    { key: 'paint', category: 'paint' },
    { key: 'ceiling_paint', category: 'paint' },
    { key: 'edges_corners', category: 'paint' },
    { key: 'floor', category: 'tile' },
    { key: 'surfaces_burns', category: 'tile' },
    { key: 'doors_windows', category: 'doors_windows' },
    { key: 'sockets', category: 'electrical' },
    { key: 'lights', category: 'electrical' },
    { key: 'led_concealed', category: 'electrical' },
    { key: 'ac', category: 'ac' },
    { key: 'as_drawn', category: 'design' },
  ],
  bathroom: [
    { key: 'silicone', category: 'silicone' },
    { key: 'wall_tiles', category: 'tile' },
    { key: 'slope', category: 'tile' },
    { key: 'shower', category: 'leak' },
    { key: 'hot_water', category: 'hot_water' },
    { key: 'wc', category: 'plumbing' },
    { key: 'fan_smell', category: 'smell' },
  ],
  kitchen: [
    { key: 'cabinets', category: 'kitchen' },
    { key: 'counter_silicone', category: 'silicone' },
    { key: 'sink', category: 'plumbing' },
    { key: 'appliances', category: 'kitchen' },
  ],
  mep: [
    { key: 'circuits', category: 'electrical' },
    { key: 'pressure', category: 'plumbing' },
    { key: 'water_hammer', category: 'noise' },
    { key: 'drain_smell', category: 'smell' },
    { key: 'surge_stabilizer', category: 'safety' },
  ],
  pool: [
    { key: 'pump_filter', category: 'pool' },
    { key: 'pool_lights', category: 'electrical' },
    { key: 'pool_level', category: 'pool' },
  ],
  exterior: [
    { key: 'roof', category: 'roof' },
    { key: 'terraces', category: 'roof' },
    { key: 'render', category: 'crack' },
    { key: 'railings', category: 'safety' },
    { key: 'final_clean', category: 'cleaning' },
  ],
};

/** Ítems de una estancia: las interiores (general, baño, cocina) llevan también los generales. */
export function checklistFor(type: QcRoomType): QcCheckItem[] {
  const own = type === 'all' ? [] : QC_CHECKLIST[type];
  return ['all', 'bathroom', 'kitchen'].includes(type) ? [...QC_CHECKLIST.all, ...own] : own;
}

/** Plantillas rápidas de título por categoría (research §4 + reunión 30-nov). Texto en empleados.qc.tpl.<key>. */
export const QC_TEMPLATES: { key: string; category: string; priority?: QcPriority }[] = [
  { key: 'repaint_wall', category: 'paint' }, { key: 'paint_drips', category: 'paint' }, { key: 'paint_on_fittings', category: 'paint' },
  { key: 'wall_crack', category: 'crack' }, { key: 'ceiling_crack', category: 'crack' },
  { key: 'tile_hollow', category: 'tile' }, { key: 'tile_broken', category: 'tile' }, { key: 'grout_missing', category: 'tile' },
  { key: 'silicone_missing', category: 'silicone' }, { key: 'silicone_dirty', category: 'silicone' },
  { key: 'leak_under_sink', category: 'leak' }, { key: 'shower_screen_leak', category: 'leak' },
  { key: 'damp_stain', category: 'damp' }, { key: 'mould', category: 'damp' },
  { key: 'door_not_closing', category: 'doors_windows' }, { key: 'lock_broken', category: 'doors_windows' }, { key: 'window_seal', category: 'doors_windows' },
  { key: 'socket_dead', category: 'electrical' }, { key: 'lamp_crooked', category: 'electrical' }, { key: 'switch_crooked', category: 'electrical' },
  { key: 'low_pressure', category: 'plumbing' }, { key: 'drain_slow', category: 'plumbing' }, { key: 'wc_running', category: 'plumbing' },
  { key: 'no_hot_water', category: 'hot_water' },
  { key: 'pump_noise', category: 'noise' }, { key: 'drain_smell', category: 'smell' },
  { key: 'ac_not_cooling', category: 'ac' }, { key: 'ac_dripping', category: 'ac' },
  { key: 'pool_tile_hollow', category: 'pool' }, { key: 'pool_level_drops', category: 'pool' },
  { key: 'gutter_loose', category: 'roof' }, { key: 'terrace_puddle', category: 'roof' },
  { key: 'cabinet_misaligned', category: 'kitchen' }, { key: 'worktop_damaged', category: 'kitchen' },
  { key: 'needs_cleaning', category: 'cleaning' }, { key: 'railing_loose', category: 'safety' },
  // 30-nov (reunión obra): fallos típicos de Golf Bay / Venaso
  { key: 'touch_up_paint', category: 'paint' }, { key: 'ceiling_paint', category: 'paint' }, { key: 'edge_filler', category: 'paint' },
  { key: 'paint_on_door', category: 'paint' }, { key: 'frame_residue', category: 'paint', priority: 'cosmetic' },
  { key: 'tile_loose', category: 'tile' }, { key: 'stone_grout', category: 'tile' }, { key: 'burn_mark', category: 'tile' },
  { key: 'fitting_gap', category: 'electrical' }, { key: 'bulb_missing', category: 'electrical' }, { key: 'led_exposed', category: 'electrical' },
  { key: 'no_surge_protection', category: 'safety', priority: 'safety' }, { key: 'window_adjust', category: 'doors_windows' },
  { key: 'not_as_drawing', category: 'design' }, { key: 'wrong_material', category: 'design' },
  { key: 'plastics_left', category: 'cleaning' }, { key: 'furniture_legs', category: 'cleaning' }, { key: 'protection_left', category: 'cleaning' },
  // 30-nov (auditoría 2,5 años de fallos de obra, ~/jobs/qc/AUDIT-FALLOS-OBRA): solo las que no estaban ya
  { key: 'wall_not_square', category: 'structure', priority: 'high' }, { key: 'plaster_not_flush', category: 'structure' },
  { key: 'setting_out_wrong', category: 'structure', priority: 'high' }, { key: 'concrete_defective', category: 'structure', priority: 'safety' },
  { key: 'tile_crooked_base', category: 'tile', priority: 'high' },
  { key: 'water_infiltration', category: 'leak', priority: 'high' }, { key: 'pipe_leak', category: 'leak', priority: 'high' },
  { key: 'damp_fix_cause', category: 'damp', priority: 'high' }, { key: 'batako_low_wall', category: 'damp', priority: 'high' },
  { key: 'no_slope_drain', category: 'roof', priority: 'high' }, { key: 'no_vapour_barrier', category: 'roof', priority: 'high' },
  { key: 'no_drip_edge', category: 'doors_windows', priority: 'high' }, { key: 'opening_size_wrong', category: 'doors_windows', priority: 'high' },
  { key: 'door_stop_missing', category: 'doors_windows', priority: 'cosmetic' },
  { key: 'basin_off_centre', category: 'plumbing' }, { key: 'wc_loose', category: 'plumbing' }, { key: 'garden_drainage', category: 'plumbing', priority: 'high' },
  { key: 'pool_filter_backwash', category: 'pool', priority: 'high' }, { key: 'pool_light', category: 'pool' },
  { key: 'socket_missing', category: 'electrical' }, { key: 'switch_misaligned', category: 'electrical' }, { key: 'switch_logic', category: 'electrical' },
  { key: 'wire_exposed', category: 'electrical', priority: 'safety' }, { key: 'mcb_tripping', category: 'electrical', priority: 'high' },
  { key: 'exterior_light_missing', category: 'electrical' },
  { key: 'render_patchy', category: 'paint' }, { key: 'no_approved_sample', category: 'design' },
  { key: 'kitchen_sizes', category: 'kitchen', priority: 'high' }, { key: 'item_missing', category: 'other' },
  { key: 'vo_unapproved', category: 'design', priority: 'high' },
  { key: 'slippery_floor', category: 'safety', priority: 'safety' }, { key: 'ppe_missing', category: 'safety', priority: 'safety' },
  { key: 'workers_short', category: 'other', priority: 'high' },
];

/** Textos rápidos de 2-3 palabras arriba del formulario (Andreas: "touch-up paint", "grout", "loose tile"). Elegir uno pone título + categoría. */
export const QC_QUICK: string[] = [
  'touch_up_paint', 'grout_missing', 'tile_loose', 'tile_broken', 'ceiling_paint', 'edge_filler', 'paint_on_door', 'fitting_gap',
  'bulb_missing', 'burn_mark', 'stone_grout', 'window_adjust', 'led_exposed', 'damp_stain', 'not_as_drawing', 'needs_cleaning',
];
export const qcTemplate = (key: string) => QC_TEMPLATES.find((tp) => tp.key === key);

/** Plazo por defecto según severidad (auditoría §2.3): crítico 2 días, normal 7, leve 14. Editable en el formulario.
 * Misma tabla que el trigger qc_defect_guard (20261130140000_qc_v4_deadlines_proof.sql). */
export const QC_DUE_DAYS: Record<QcPriority, number> = { safety: 2, high: 2, normal: 7, cosmetic: 14 };
const addDays = (ymd: string, n: number) => {
  const dt = new Date(`${ymd}T12:00:00Z`); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10);
};
export const qcDefaultDue = (p: QcPriority, today: string) => addDays(today, QC_DUE_DAYS[p]);
/** Estados que esperan al contratista (los que se persiguen; = qc_overdue_digest). 'fixed' ya espera a Unreal. */
export const QC_CHASE: QcStatus[] = ['open', 'in_progress', 'reopened'];
/** Vencido = esperando al contratista y la fecha límite (Bali, YYYY-MM-DD) ya pasó. */
export const isOverdue = (d: Pick<QcDefect, 'status' | 'due_date'>, today: string) =>
  !!d.due_date && QC_CHASE.includes(d.status) && d.due_date < today;

/** Recurrencia (auditoría §2.12): nº de defectos, reaperturas y proyectos por clave (contratista, contratista × plantilla…). */
export function qcTally<T extends Pick<QcDefect, 'reopen_count'>>(list: T[], key: (d: T) => string, project: (d: T) => string) {
  const m = new Map<string, { key: string; defects: number; reopens: number; projects: Set<string> }>();
  for (const d of list) {
    const k = key(d);
    const r = m.get(k) ?? { key: k, defects: 0, reopens: 0, projects: new Set<string>() };
    r.defects++; r.reopens += d.reopen_count || 0; r.projects.add(project(d));
    m.set(k, r);
  }
  return [...m.values()].map((r) => ({ key: r.key, defects: r.defects, reopens: r.reopens, projects: r.projects.size }))
    .sort((a, b) => b.reopens - a.reopens || b.defects - a.defects || a.key.localeCompare(b.key));
}

/** Las 6 categorías más probables por tipo de estancia (chips visibles; el resto tras "Lainnya…"). */
export const QC_ROOM_CATEGORIES: Record<QcRoomType, string[]> = {
  all: ['paint', 'crack', 'tile', 'doors_windows', 'electrical', 'damp'],
  bathroom: ['silicone', 'leak', 'tile', 'plumbing', 'hot_water', 'smell'],
  kitchen: ['kitchen', 'silicone', 'plumbing', 'tile', 'electrical', 'paint'],
  mep: ['electrical', 'plumbing', 'noise', 'smell', 'hot_water', 'ac'],
  pool: ['pool', 'leak', 'tile', 'electrical', 'crack', 'safety'],
  exterior: ['roof', 'crack', 'paint', 'damp', 'leak', 'safety'],
};

/** Estancias iniciales según el tipo de unidad: "3BR" → 3 dormitorios + 3 baños; sin "NBR", 1 de cada.
 * shortcut: deducido del nombre del tipo (lib/qcPlans); si un proyecto tiene otra distribución, se edita en la pestaña Ruangan. */
export function defaultRoomsFor(unitType: string): { key: string; n?: number; type: QcRoomType }[] {
  const br = Number(/(\d)\s*BR/i.exec(unitType)?.[1] || 1);
  const many = (key: string, type: QcRoomType) => Array.from({ length: br }, (_, k) => ({ key, n: k + 1, type }));
  return [
    { key: 'living', type: 'all' }, { key: 'kitchen', type: 'kitchen' },
    ...many('bedroom', 'all'), ...many('bathroom', 'bathroom'),
    { key: 'mep', type: 'mep' }, { key: 'pool', type: 'pool' }, { key: 'exterior', type: 'exterior' },
  ];
}

/** "Unidad" de zonas comunes (piscina, bar, recepción… de Lofts o cualquier proyecto con zonas compartidas). */
export const QC_COMMON = 'common';
export const QC_COMMON_ROOMS: { key: string; type: QcRoomType }[] = [
  { key: 'pool', type: 'pool' }, { key: 'bar', type: 'kitchen' }, { key: 'reception', type: 'all' },
  { key: 'toilet', type: 'bathroom' }, { key: 'garden', type: 'exterior' }, { key: 'parking', type: 'exterior' },
];

/** Zona configurada por admin (tabla qc_zones). unit_type: tipo exacto, 'common' o '*' (todas las unidades). */
export interface QcZone { id: string; project_id: string; unit_type: string; floor: string | null; name: string; type: QcRoomType; sort: number }
/** Zonas que aplican a un tipo de unidad; [] = no hay configuración → usar los valores por defecto. */
export const zonesFor = (zones: QcZone[], unitType: string): QcZone[] =>
  zones.filter((z) => z.unit_type === unitType || (z.unit_type === '*' && unitType !== QC_COMMON))
    .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));

/** Planos de la inspección por planta (v2: solo floor_plan → una planta 'gf'). */
export function inspectionPlans(i: Pick<QcInspection, 'floor_plan' | 'floor_plans'>): QcFloorPlan[] {
  if (i.floor_plans?.length) return i.floor_plans;
  return i.floor_plan ? [{ floor: 'gf', path: i.floor_plan }] : [];
}
/** Planta efectiva de un defecto: sin planta (v2 o sin pin) = la primera de la inspección. */
export const defectFloor = (d: Pick<QcDefect, 'floor'>, plans: QcFloorPlan[]) => d.floor || plans[0]?.floor || '';

/** Puntos del checklist marcados / totales de una inspección (lista y barra final). */
export function checkProgress(i: Pick<QcInspection, 'rooms' | 'checklist'>): { done: number; total: number } {
  let done = 0; let total = 0;
  for (const r of i.rooms ?? []) for (const it of checklistFor(r.type)) { total++; if ((i.checklist ?? {})[`${r.id}:${it.key}`]) done++; }
  return { done, total };
}

/** Estancia del pin más cercano (≤ 12 % del plano) al tocar el plano; si no hay, null. */
export function guessRoom(defects: Pick<QcDefect, 'room' | 'pin_x' | 'pin_y'>[], x: number, y: number): string | null {
  let best: string | null = null; let bd = 0.12;
  for (const d of defects) {
    if (!d.room || d.pin_x == null || d.pin_y == null) continue;
    const dist = Math.hypot(Number(d.pin_x) - x, Number(d.pin_y) - y);
    if (dist < bd) { bd = dist; best = d.room; }
  }
  return best;
}

/** Grupos de estado para los chips de filtro y los contadores. */
export const QC_STATUS_GROUPS: Record<'open' | 'fixed' | 'verified', QcStatus[]> = {
  open: ['open', 'in_progress', 'reopened', 'disputed'],
  fixed: ['fixed'],
  verified: ['verified', 'closed'],
};

/** "smoke_admin@x.com" → "Smoke Admin" (el historial muestra nombres, no emails). */
export const qcActorName = (actor: string) =>
  (actor || '').split('@')[0].split(/[._-]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || actor;

const asDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v));
/** "29 Nov 2026" (fecha corta, igual en toda la app QC). */
export const qcDate = (v: string | null | undefined, lang: string) =>
  v ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(asDate(v)) : '';
/** "29 Nov, 08.53" (historial). */
export const qcDateTime = (v: string, lang: string) =>
  new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(v));

export function countByStatus(defects: Pick<QcDefect, 'status'>[]): Record<QcStatus, number> {
  const out = Object.fromEntries(QC_STATUSES.map((s) => [s, 0])) as Record<QcStatus, number>;
  for (const d of defects) out[d.status] = (out[d.status] ?? 0) + 1;
  return out;
}

/** Barra abiertos / arreglados / verificados. */
export function progressOf(defects: Pick<QcDefect, 'status'>[]): { open: number; fixed: number; verified: number } {
  const c = countByStatus(defects);
  return { open: c.open + c.in_progress + c.reopened + c.disputed, fixed: c.fixed, verified: c.verified + c.closed };
}

const prioRank = (p: QcPriority) => QC_PRIORITY_ORDER.indexOf(p);
export function sortByPriority<T extends Pick<QcDefect, 'priority' | 'due_date' | 'created_at'>>(list: T[]): T[] {
  return [...list].sort((a, b) =>
    prioRank(a.priority) - prioRank(b.priority)
    || (a.due_date || '9999').localeCompare(b.due_date || '9999')
    || a.created_at.localeCompare(b.created_at));
}

/** Agrupa por estancia en el orden de `rooms`; lo que no tiene estancia va al final con clave ''. */
export function groupByRoom<T extends Pick<QcDefect, 'room'>>(defects: T[], rooms: QcRoom[] = []): [string, T[]][] {
  const order = rooms.map((r) => r.name);
  const map = new Map<string, T[]>();
  for (const d of defects) {
    const k = d.room || '';
    map.set(k, [...(map.get(k) ?? []), d]);
  }
  const rank = (k: string) => (k === '' ? 1e9 : order.includes(k) ? order.indexOf(k) : 1e6);
  return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
}

/** Agrupa por asignado (nombre + empresa); "sin asignar" (clave '') al final. */
export function groupByAssignee<T extends Pick<QcDefect, 'assignee_name' | 'assignee_company'>>(defects: T[]): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const d of defects) {
    const k = [d.assignee_name, d.assignee_company].map((x) => (x || '').trim()).filter(Boolean).join(' · ');
    map.set(k, [...(map.get(k) ?? []), d]);
  }
  return [...map.entries()].sort((a, b) => (a[0] === '' ? 1 : 0) - (b[0] === '' ? 1 : 0) || a[0].localeCompare(b[0]));
}

/** Ruta privada en el bucket qc-photos: qc/<inspección>/<defecto|plan|sign>/<ts>.<ext> */
export function qcPhotoPath(inspectionId: string, sub: string, ext = 'webp'): string {
  return `qc/${inspectionId}/${sub}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
}

/** Error del trigger → clave i18n empleados.qc.err.* */
export function qcErrorKey(message: string | undefined | null): string {
  const m = message || '';
  if (m.includes('after photo required')) return 'afterPhoto';
  if (m.includes('only the inspector')) return 'onlyInspector';
  if (m.includes('only admin resolves disputes')) return 'onlyAdmin';
  if (m.includes('contractor sign-off required')) return 'contractorSign';
  if (m.includes('before and after photos required')) return 'proofPhotos';
  if (m.includes('not allowed')) return 'transition';
  return 'generic';
}

export const QC_STATUS_COLOR: Record<QcStatus, { pin: string; chip: string }> = {
  open: { pin: '#dc2626', chip: 'bg-red-50 text-red-700' },
  reopened: { pin: '#b91c1c', chip: 'bg-red-100 text-red-800' },
  in_progress: { pin: '#2563eb', chip: 'bg-blue-50 text-blue-700' },
  fixed: { pin: '#d97706', chip: 'bg-amber-50 text-amber-800' },
  verified: { pin: '#16a34a', chip: 'bg-green-50 text-green-700' },
  closed: { pin: '#6b7280', chip: 'bg-gray-100 text-gray-600' },
  disputed: { pin: '#7c3aed', chip: 'bg-violet-50 text-violet-700' },
};
export const QC_PRIORITY_COLOR: Record<QcPriority, string> = {
  safety: 'bg-red-600 text-white',
  high: 'bg-orange-100 text-orange-800',
  normal: 'bg-gray-100 text-gray-700',
  cosmetic: 'bg-sky-50 text-sky-700',
};
