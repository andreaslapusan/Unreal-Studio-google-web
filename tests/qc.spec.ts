// Unit test (sin navegador) del módulo QC: transiciones (= trigger SQL), botones por rol, agrupados e informe.
// npx playwright test tests/qc.spec.ts --project=chromium-desktop
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QC_TRANSITIONS, nextStatuses, groupByRoom, groupByAssignee, progressOf, sortByPriority, checklistFor, qcErrorKey, defaultRoomsFor, checkProgress, guessRoom, qcActorName, qcDate, QC_ROOM_CATEGORIES, QC_TEMPLATES, QC_CATEGORIES, type QcDefect, type QcInspection, type QcStatus } from '../lib/qc';
import { buildQcReportHtml } from '../lib/qcReport';
import { QC_PLAN_TEMPLATES, qcUnitTypes, isImageUrl } from '../lib/qcPlans';

const d = (over: Partial<QcDefect>): QcDefect => ({
  id: Math.random().toString(36).slice(2), inspection_id: 'i1', room: null, pin_x: null, pin_y: null, category: 'other',
  subcategory: null, title: 'x', description: null, priority: 'normal', assignee_name: null, assignee_company: null,
  assignee_wa: null, due_date: null, status: 'open', last_note: null, reopen_count: 0, fixed_at: null, fixed_by: null,
  verified_at: null, verified_by: null, closed_at: null, created_by: 'a@b.c', created_at: '2026-11-29T00:00:00Z',
  updated_at: '2026-11-29T00:00:00Z', qc_photos: [], qc_events: [], ...over,
});

test('QC_TRANSITIONS is exactly the trigger table in the migration', () => {
  const sql = readFileSync(join(test.info().project.testDir, '..', 'supabase/migrations/20261129120000_qc_module.sql'), 'utf8');
  const block = sql.slice(sql.indexOf('v_ok := (old.status, new.status) in ('), sql.indexOf('if not v_ok'));
  const pairs = [...block.matchAll(/\('(\w+)','(\w+)'\)/g)].map((m) => `${m[1]}>${m[2]}`).sort();
  const ts = (Object.entries(QC_TRANSITIONS) as [QcStatus, QcStatus[]][]).flatMap(([a, bs]) => bs.map((b) => `${a}>${b}`)).sort();
  expect(pairs.length).toBeGreaterThan(10);
  expect(ts).toEqual(pairs);
});

test('nextStatuses hides inspector-only and dispute actions', () => {
  const worker = { isInspector: false, isStaff: false };
  const insp = { isInspector: true, isStaff: false };
  const staff = { isInspector: false, isStaff: true };
  expect(nextStatuses('open', worker)).toEqual(['in_progress', 'fixed', 'disputed']);
  expect(nextStatuses('fixed', worker)).toEqual([]);
  expect(nextStatuses('fixed', insp)).toEqual(['verified', 'reopened']);
  expect(nextStatuses('verified', insp)).toEqual(['closed', 'reopened']);
  expect(nextStatuses('disputed', insp)).toEqual([]);
  expect(nextStatuses('disputed', staff)).toEqual(['open', 'closed']);
  expect(nextStatuses('closed', staff)).toEqual(['reopened']);
});

test('grouping, progress and priority sort', () => {
  const list = [
    d({ room: 'Baño 1', priority: 'cosmetic', assignee_name: 'Wayan' }),
    d({ room: 'Cocina', priority: 'safety', status: 'fixed' }),
    d({ room: null, priority: 'high', status: 'closed', assignee_name: 'Made', assignee_company: 'PT X' }),
  ];
  const rooms = groupByRoom(list, [{ id: 'r1', name: 'Cocina', type: 'kitchen' }, { id: 'r2', name: 'Baño 1', type: 'bathroom' }]);
  expect(rooms.map((r) => r[0])).toEqual(['Cocina', 'Baño 1', '']);
  expect(groupByAssignee(list).map((r) => r[0])).toEqual(['Made · PT X', 'Wayan', '']);
  expect(progressOf(list)).toEqual({ open: 1, fixed: 1, verified: 1 });
  expect(sortByPriority(list).map((x) => x.priority)).toEqual(['safety', 'high', 'cosmetic']);
  expect(checklistFor('bathroom').map((i) => i.key)).toContain('walls');
  expect(checklistFor('pool').map((i) => i.key)).not.toContain('walls');
  expect(qcErrorKey('qc: after photo required')).toBe('afterPhoto');
  expect(qcErrorKey('qc: transition open -> closed not allowed')).toBe('transition');
});

test('report escapes text and the client version has no contractor data', () => {
  const insp = {
    id: 'i1', project_id: 'p', unit_label: 'GBL-01', type: 'handover', inspector_id: null, inspection_date: '2026-11-29',
    status: 'in_progress', floor_plan: null, rooms: [], checklist: {}, notes: null, client_name: null, client_signature_path: null,
    signed_at: null, created_by: 'a', created_at: '', updated_at: '',
  } as QcInspection;
  const defects = [
    d({ title: '<script>alert(1)</script>', assignee_name: 'Mandor Secreto', assignee_company: 'PT Contratista' }),
    d({ title: 'ok', status: 'verified', assignee_name: 'Otro' }),
  ];
  const t = (k: string) => k;
  const client = buildQcReportHtml({ inspection: insp, defects, projectName: 'P', urls: {}, mode: 'client', t });
  expect(client).not.toContain('<script>alert');
  expect(client).toContain('&lt;script&gt;');
  expect(client).not.toContain('Mandor Secreto');
  expect(client).not.toContain('PT Contratista');
  const contractor = buildQcReportHtml({ inspection: insp, defects, projectName: 'P', urls: {}, mode: 'contractor', t });
  expect(contractor).toContain('Mandor Secreto · PT Contratista');
  expect(contractor).not.toContain('Otro'); // verificado → fuera de la lista pendiente
});

test('denah asli por proyecto: rutas qc/templates, tipos sin master plan, solo imágenes de projects', () => {
  const all = Object.values(QC_PLAN_TEMPLATES).flat();
  expect(all.every((p) => /^qc\/templates\/[a-z0-9-]+\.webp$/.test(p.path))).toBe(true); // la policy de lectura exige qc/%
  expect(qcUnitTypes('9674fe2c-8497-4043-b0e4-9e7294a0f779')).toEqual(['Type A', 'Type B', 'Type C', 'Type D (unit 6 & 25)']);
  expect(qcUnitTypes('nope')).toEqual([]);
  expect(isImageUrl('https://drive.google.com/file/d/x/preview')).toBe(false);
  expect(isImageUrl('https://x.supabase.co/a/plan.pdf')).toBe(false);
  expect(isImageUrl('https://x.supabase.co/a/plan.webp?t=1')).toBe(true);
});

test('v2 helpers: rooms per unit type, checklist progress, room guess, names, dates', () => {
  const r3 = defaultRoomsFor('Villa 3BR');
  expect(r3.filter((r) => r.key === 'bedroom').map((r) => r.n)).toEqual([1, 2, 3]);
  expect(r3.filter((r) => r.key === 'bathroom')).toHaveLength(3);
  expect(defaultRoomsFor('Type A').filter((r) => r.key === 'bedroom')).toHaveLength(1);
  const rooms = [{ id: 'r1', name: 'Dapur', type: 'kitchen' as const }, { id: 'r2', name: 'Kolam', type: 'pool' as const }];
  const total = checklistFor('kitchen').length + checklistFor('pool').length;
  expect(checkProgress({ rooms, checklist: { 'r1:walls': 'ok', 'r2:pump_filter': 'na', 'zz:x': 'ok' } })).toEqual({ done: 2, total });
  expect(guessRoom([{ room: 'Dapur', pin_x: 0.5, pin_y: 0.5 }], 0.52, 0.5)).toBe('Dapur');
  expect(guessRoom([{ room: 'Dapur', pin_x: 0.5, pin_y: 0.5 }], 0.9, 0.9)).toBeNull();
  expect(qcActorName('smoke_admin@x.com')).toBe('Smoke Admin');
  expect(qcDate('2026-11-29', 'en-GB')).toBe('29 Nov 2026');
  // cada categoría visible por estancia existe, y cada plantilla apunta a una categoría válida
  const cats = new Set<string>(QC_CATEGORIES);
  expect(Object.values(QC_ROOM_CATEGORIES).flat().every((c) => cats.has(c))).toBe(true);
  expect(QC_TEMPLATES.every((tp) => cats.has(tp.category))).toBe(true);
});

// ───────────── v3 (30-nov): plantas, firma contratista, hoja A4 horizontal, Excel, i18n ─────────────
import { inspectionPlans, defectFloor, zonesFor, QC_QUICK, qcTemplate, QC_CHECKLIST, type QcZone } from '../lib/qc';
import { qcPlansFor } from '../lib/qcPlans';
import { buildQcSiteSheetHtml, qcSheetRows, qcSheetXlsxRows, QC_SHEET_COLS, QC_SHEET_ROWS_PER_PAGE } from '../lib/qcReport';
import { buildXlsx } from '../lib/xlsx';
import { unzipSync, strFromU8 } from 'fflate';

const insp3 = (over: Partial<QcInspection> = {}) => ({
  id: 'i1', project_id: 'p', unit_label: 'GBL-01', type: 'pre_delivery', inspector_id: null, inspection_date: '2026-11-30',
  status: 'in_progress', floor_plan: 'qc/a.webp', floor_plans: [{ floor: 'gf', path: 'qc/a.webp' }, { floor: 'ff', path: 'qc/b.webp' }],
  rooms: [], checklist: {}, notes: null, client_name: null, client_signature_path: null, signed_at: null, created_by: 'a', created_at: '', updated_at: '', ...over,
}) as QcInspection;

test('v3 floors: plans per floor, v2 fallback, defects keep their floor', () => {
  expect(inspectionPlans(insp3()).map((p) => p.floor)).toEqual(['gf', 'ff']);
  expect(inspectionPlans(insp3({ floor_plans: [] }))).toEqual([{ floor: 'gf', path: 'qc/a.webp' }]);
  expect(inspectionPlans(insp3({ floor_plans: [], floor_plan: null }))).toEqual([]);
  const plans = inspectionPlans(insp3());
  expect(defectFloor({ floor: 'ff' }, plans)).toBe('ff');
  expect(defectFloor({ floor: null }, plans)).toBe('gf');
  // Villa 3BR Golf Bay: planta baja + primera, sin master plan; Venaso: + master plan al final; zonas comunes: solo master plan
  expect(qcPlansFor('ea9a7aad-cfcb-4df9-abd5-eeb5fad72b46', 'Villa 3BR').map((p) => p.floor)).toEqual(['gf', 'ff']);
  expect(qcPlansFor('5493f1d5-2f6a-4afd-b588-e32dda4a61e1', 'Villa 3BR').map((p) => p.floor)).toEqual(['gf', 'ff', 'site']);
  expect(qcPlansFor('6135a2a8-939b-434c-b726-63d1748fe749', 'common').map((p) => p.floor)).toEqual(['site']);
  expect(qcPlansFor('unknown', 'x')).toEqual([]);
});

test('v3 zones: unit type, all-units and common do not mix', () => {
  const z = (unit_type: string, name: string, sort = 0): QcZone => ({ id: name, project_id: 'p', unit_type, floor: null, name, type: 'all', sort });
  const zs = [z('*', 'Terrace', 2), z('Loft Type 1', 'Living', 1), z('common', 'Pool'), z('Loft Type 2', 'Other')];
  expect(zonesFor(zs, 'Loft Type 1').map((x) => x.name)).toEqual(['Living', 'Terrace']);
  expect(zonesFor(zs, 'common').map((x) => x.name)).toEqual(['Pool']);
  expect(zonesFor([], 'Loft Type 1')).toEqual([]);
});

test('v3 quick texts point to templates; owner examples present; sign-off error key', () => {
  expect(QC_QUICK.every((k) => !!qcTemplate(k))).toBe(true);
  expect(QC_QUICK).toEqual(expect.arrayContaining(['touch_up_paint', 'grout_missing', 'tile_loose']));
  expect(qcTemplate('no_surge_protection')?.priority).toBe('safety');
  expect(qcErrorKey('qc: contractor sign-off required')).toBe('contractorSign');
});

test('v3 migration: verify needs contractor sign-off, transitions unchanged, down restores v2', () => {
  const dir = join(test.info().project.testDir, '..', 'supabase/migrations');
  const up = readFileSync(join(dir, '20261130120000_qc_v3_levels_signoff_zones.sql'), 'utf8');
  const down = readFileSync(join(dir, '20261130120000_qc_v3_levels_signoff_zones.down.sql'), 'utf8');
  const pairs = (sql: string) => [...sql.slice(sql.indexOf('v_ok := (old.status'), sql.indexOf('if not v_ok')).matchAll(/\('(\w+)','(\w+)'\)/g)].map((m) => m[0]).sort();
  const v2 = readFileSync(join(dir, '20261129120000_qc_module.sql'), 'utf8');
  expect(pairs(up)).toEqual(pairs(v2));
  expect(up).toContain("contractor sign-off required");
  expect(up).not.toMatch(/\bdrop (table|column)\b/i); // solo aditiva
  expect(down).not.toContain('contractor sign-off required');
});

test('v3 site sheet: A4 landscape, no notes column, paginated with header + page numbers, blank sheet', () => {
  const t = (k: string, o?: Record<string, unknown>) => (o ? `${k}:${o.n}/${o.total}` : k);
  const i = insp3({ contractor_name: 'Aswin' });
  const defects = Array.from({ length: 10 }, (_, k) => d({ id: `d${k}`, title: `T${k}`, room: 'Living', floor: k % 2 ? 'ff' : 'gf', created_at: `2026-11-30T0${k}:00:00Z` }));
  defects[3] = { ...defects[3], status: 'verified', verified_name: 'Baron', verified_at: '2026-11-30T10:00:00Z', contractor_signed_name: 'Aswin', contractor_signed_at: '2026-11-30T09:00:00Z' };
  defects[0] = { ...defects[0], title: '<b>x</b>', qc_photos: [{ id: 'p', defect_id: 'd0', kind: 'before', path: 'qc/p.webp', created_by: 'a', created_at: '' }] };
  const num = new Map(defects.map((x, k) => [x.id, k + 1]));
  const data = { inspection: i, defects, urls: { 'qc/p.webp': 'https://signed/p' }, t, lang: 'en-GB', num };
  const rows = qcSheetRows(data, true);
  expect(rows).toHaveLength(9); // el confirmado por Unreal sale de la hoja
  expect(rows[0].photo).toBe('https://signed/p');
  expect(rows[1].location).toBe('empleados.qc.planFloor.ff · Living');
  const html = buildQcSiteSheetHtml(rows, { project: 'Golf Bay', unit: 'GBL-01', contractor: 'Aswin', date: '30/11/2026' }, t);
  expect(html).toContain('@page{size:A4 landscape');
  expect(html).toContain('-webkit-line-clamp:3'); // filas de alto fijo: textos largos no rompen la paginación
  expect(html).not.toMatch(/note/i);
  expect(html).not.toContain('<b>x</b>');
  expect(html.match(/<section class="pg">/g)).toHaveLength(2);
  expect(html.match(/<thead>/g)).toHaveLength(2); // cabecera repetida en cada página
  expect(html).toContain("admin.qc.sheet.page:2/2");
  expect(html.match(/<tr class="r">/g)).toHaveLength(2 * QC_SHEET_ROWS_PER_PAGE); // última página rellenada con filas vacías
  expect(Number(/\.qs td\{[^}]*font-size:(\d+)pt/.exec(html)?.[1])).toBeGreaterThanOrEqual(12);
  const blank = buildQcSiteSheetHtml([], { project: 'Golf Bay', unit: '', contractor: '', date: '' }, t, 3);
  expect(blank.match(/<section class="pg">/g)).toHaveLength(3);
  expect(blank).not.toContain('<img');
  // Excel: mismas columnas; incluye lo confirmado con nombre; foto = nº de fotos
  const all = qcSheetRows(data, false);
  const x = qcSheetXlsxRows(all, defects, num, t);
  expect(x[0]).toEqual(QC_SHEET_COLS.map((c) => `admin.qc.sheet.col.${c}`));
  expect(x).toHaveLength(11);
  expect(x[4][9]).toBe('Baron · 30 Nov 2026');
  expect(x[1][4]).toBe('1');
  const files = unzipSync(buildXlsx(x, 'GBL-01'));
  expect(Object.keys(files)).toContain('xl/worksheets/sheet1.xml');
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
  expect(sheet).toContain('&lt;b&gt;x&lt;/b&gt;');
  expect(sheet).toContain('r="J11"');
});

test('v3 i18n: every QC key the code uses exists and is non-empty in es/en/ro/id', () => {
  const root = join(test.info().project.testDir, '..');
  const get = (o: Record<string, unknown>, k: string) => k.split('.').reduce<unknown>((n, p) => (n as Record<string, unknown> | undefined)?.[p], o);
  const keys = [
    ...QC_QUICK.map((k) => `empleados.qc.tpl.${k}`), ...QC_TEMPLATES.map((tp) => `empleados.qc.tpl.${tp.key}`),
    ...QC_CATEGORIES.map((c) => `empleados.qc.cat.${c}`),
    ...Object.values(QC_CHECKLIST).flat().flatMap((it) => [`empleados.qc.check.${it.key}`, `empleados.qc.checkTitle.${it.key}`]),
    ...['gf', 'ff', 'sf', 'roof', 'site'].map((f) => `empleados.qc.planFloor.${f}`),
    ...['pool', 'bar', 'reception', 'toilet', 'garden', 'parking'].map((r) => `empleados.qc.roomDefault.${r}`),
    ...QC_SHEET_COLS.map((c) => `admin.qc.sheet.col.${c}`),
  ];
  // claves literales t('…') de los ficheros QC tocados en v3
  for (const f of ['components/admin/QcPanel.tsx', 'components/qc/QcDefectList.tsx', 'components/qc/QcCounts.tsx', 'components/qc/QcSheet.tsx', 'components/admin/QcZonesModal.tsx', 'components/qc/QcDefectSheet.tsx', 'components/qc/QcInspectionForm.tsx', 'components/qc/QcDefectForm.tsx', 'pages/EmpleadosQCInspection.tsx', 'lib/qcReport.ts']) {
    keys.push(...[...readFileSync(join(root, f), 'utf8').matchAll(/\bt\('((?:empleados\.qc|admin\.qc)\.[\w.]+)'/g)].map((m) => m[1]));
  }
  for (const lang of ['es', 'en', 'ro', 'id']) {
    const json = JSON.parse(readFileSync(join(root, `locales/${lang}.json`), 'utf8'));
    const ok = (k: string) => { const v = get(json, k) ?? get(json, `${k}_other`); return typeof v === 'string' && !!v.trim(); }; // plurales i18next
    const missing = [...new Set(keys)].filter((k) => !ok(k));
    expect(missing, lang).toEqual([]);
  }
});

import { QC_DUE_DAYS, qcDefaultDue, isOverdue, qcTally } from '../lib/qc';

test('v4 audit templates: unique keys, no duplicate texts, every audit fault covered, valid category/priority', () => {
  const keys = QC_TEMPLATES.map((tp) => tp.key);
  expect(new Set(keys).size).toBe(keys.length);
  const en = JSON.parse(readFileSync(join(test.info().project.testDir, '..', 'locales/en.json'), 'utf8')).empleados.qc.tpl;
  const texts = keys.map((k) => en[k].toLowerCase());
  expect(new Set(texts).size).toBe(texts.length);
  for (const k of ['wall_not_square', 'water_infiltration', 'no_drip_edge', 'switch_misaligned', 'pool_filter_backwash', 'vo_unapproved', 'workers_short', 'ppe_missing']) expect(keys).toContain(k);
  expect(QC_TEMPLATES.every((tp) => (QC_CATEGORIES as readonly string[]).includes(tp.category))).toBe(true);
  expect(qcTemplate('concrete_defective')?.priority).toBe('safety');
});

test('v4 deadlines: default by severity, overdue only while waiting on the contractor', () => {
  expect(QC_DUE_DAYS).toEqual({ safety: 2, high: 2, normal: 7, cosmetic: 14 });
  expect(qcDefaultDue('safety', '2026-11-30')).toBe('2026-12-02');
  expect(qcDefaultDue('normal', '2026-11-30')).toBe('2026-12-07');
  expect(qcDefaultDue('cosmetic', '2026-12-25')).toBe('2027-01-08');
  expect(isOverdue(d({ due_date: '2026-11-29' }), '2026-11-30')).toBe(true);
  expect(isOverdue(d({ due_date: '2026-11-30' }), '2026-11-30')).toBe(false); // vence hoy: aún en plazo
  expect(isOverdue(d({ due_date: '2026-11-01', status: 'reopened' }), '2026-11-30')).toBe(true);
  expect(isOverdue(d({ due_date: '2026-11-01', status: 'fixed' }), '2026-11-30')).toBe(false); // espera a Unreal
  expect(isOverdue(d({ due_date: null }), '2026-11-30')).toBe(false);
  // hoja: columna de fecha límite y la vencida en rojo
  const t = (k: string) => k;
  const defects = [d({ id: 'a', due_date: '2026-11-01' }), d({ id: 'b', due_date: '2026-12-30' })];
  const rows = qcSheetRows({ inspection: insp3(), defects, urls: {}, t, lang: 'en-GB', num: new Map([['a', 1], ['b', 2]]) }, true, '2026-11-30');
  expect(rows.map((r) => [r.due, !!r.late])).toEqual([['1 Nov 2026', true], ['30 Dec 2026', false]]);
  expect(buildQcSiteSheetHtml(rows, { project: '', unit: '', contractor: '', date: '' }, t)).toContain('<td class="late">1 Nov 2026</td>');
  expect(QC_SHEET_COLS.indexOf('due')).toBe(QC_SHEET_COLS.indexOf('reported') + 1);
});

test('v4 recurrence: contractor x fault, reopens first', () => {
  const list = [
    d({ assignee_company: 'Aswin', subcategory: 'wall_not_square', reopen_count: 2, inspection_id: 'p1' }),
    d({ assignee_company: 'Aswin', subcategory: 'wall_not_square', reopen_count: 1, inspection_id: 'p2' }),
    d({ assignee_company: 'HGP', subcategory: 'pipe_leak', inspection_id: 'p1' }),
    d({ assignee_company: 'HGP', subcategory: 'pipe_leak', inspection_id: 'p1' }),
  ];
  const r = qcTally(list, (x) => `${x.assignee_company} · ${x.subcategory}`, (x) => x.inspection_id);
  expect(r).toEqual([
    { key: 'Aswin · wall_not_square', defects: 2, reopens: 3, projects: 2 },
    { key: 'HGP · pipe_leak', defects: 2, reopens: 0, projects: 1 },
  ]);
  expect(qcErrorKey('qc: before and after photos required')).toBe('proofPhotos');
  expect(qcErrorKey('qc: after photo required')).toBe('afterPhoto');
});

test('v4 migration: additive, transitions unchanged, sign needs after photo, verify needs both, digest is data-only', () => {
  const dir = join(test.info().project.testDir, '..', 'supabase/migrations');
  const up = readFileSync(join(dir, '20261130140000_qc_v4_deadlines_proof.sql'), 'utf8');
  const down = readFileSync(join(dir, '20261130140000_qc_v4_deadlines_proof.down.sql'), 'utf8');
  const v2 = readFileSync(join(dir, '20261129120000_qc_module.sql'), 'utf8');
  const pairs = (sql: string) => [...sql.slice(sql.indexOf('v_ok := (old.status'), sql.indexOf('if not v_ok')).matchAll(/\('(\w+)','(\w+)'\)/g)].map((m) => m[0]).sort();
  expect(pairs(up)).toEqual(pairs(v2));
  expect(up).not.toMatch(/\bdrop (table|column)\b/i);
  expect(up).toContain('before and after photos required');
  expect(up).toMatch(/when 'safety' then 2 when 'high' then 2 when 'cosmetic' then 14 else 7/);
  expect(up).toContain("d.status in ('open', 'in_progress', 'reopened')"); // = QC_CHASE
  expect(up).not.toMatch(/net\.http|http_post|pg_net/i); // no envía nada
  expect(up).toMatch(/revoke all on function public\.qc_overdue_digest\(int\) from public, anon/);
  expect(down).toContain('drop function if exists public.qc_overdue_digest(int)');
  expect(down).not.toContain('before and after photos required');
  expect(down).toContain('contractor sign-off required');
});
