/** Denah asli per proyek/tipe unit (Drive ARCHITECT/…/FLOOR PLAN + LISTINGS 2D, 29-nov-2026).
 * Imágenes en el bucket PRIVADO qc-photos bajo qc/templates/ (subidas con ~/jobs/qc-plans/upload_templates.py);
 * se firman como cualquier otra ruta qc/… (signQcPaths). Clave = projects.id.
 * shortcut: lista en código, no tabla; si el equipo tiene que añadir planos sin deploy, pasar a tabla qc_plan_templates.
 * Proyectos sin plantillas: cada inspección sube sus planos por planta (EmpleadosQCInspection). */

import { QC_COMMON } from './qc';

/** Plantas en orden (planta baja, primera, segunda, cubierta, master plan). Texto: empleados.qc.planFloor.<key>. */
export const QC_FLOORS = ['gf', 'ff', 'sf', 'roof', 'site'] as const;
export type QcPlanFloor = typeof QC_FLOORS[number];
/** Orden de una planta (desconocidas al final). */
export const floorRank = (f: string) => { const k = (QC_FLOORS as readonly string[]).indexOf(f); return k < 0 ? 99 : k; };
export interface QcPlanTemplate { unitType: string; floor: QcPlanFloor; path: string }

const T = (unitType: string, floor: QcPlanFloor, file: string): QcPlanTemplate => ({ unitType, floor, path: `qc/templates/${file}.webp` });

export const QC_PLAN_TEMPLATES: Record<string, QcPlanTemplate[]> = {
  // Golf Bay Lofts: Type 1 = 2 unidades, Type 2 = 6 unidades (BALANGAN LOFT PROJECT.pdf p.26/27/34/35)
  '6135a2a8-939b-434c-b726-63d1748fe749': [
    T('Loft Type 1', 'gf', 'golf-bay-lofts-type1-gf'), T('Loft Type 1', 'ff', 'golf-bay-lofts-type1-ff'),
    T('Loft Type 2', 'gf', 'golf-bay-lofts-type2-gf'), T('Loft Type 2', 'ff', 'golf-bay-lofts-type2-ff'),
    T('Master plan', 'site', 'golf-bay-lofts-master-gf'),
  ],
  'ea9a7aad-cfcb-4df9-abd5-eeb5fad72b46': [ // Golf Bay Villa 3BR
    T('Villa 3BR', 'gf', 'golf-bay-villa-3br-gf'), T('Villa 3BR', 'ff', 'golf-bay-villa-3br-ff'),
  ],
  '1b9fc348-49ba-4f7c-81ea-866df26d0e61': [ // Golf Bay Apartments
    T('Apartment', 'gf', 'golf-bay-apartments-gf'), T('Apartment', 'ff', 'golf-bay-apartments-ff'),
  ],
  '70868008-5f9c-4ec4-90fc-4f2f57f09ea8': [ // Amante Villas Pandawa 1BR
    T('Villa 1BR', 'gf', 'amante-1br-gf'), T('Master plan', 'site', 'amante-master'),
  ],
  // Deseo: tipos de negocio (client_projects.unit_type). C = "GROUND FLOOR PLAN TYPE C" (Drive: TYPE-A (LIVING ROOM));
  // D = unidades 6 y 25 (Drive: DESEO-MELASTI TYPE-C = "UNIT 6 TYPE-A DETAIL PLAN").
  '9674fe2c-8497-4043-b0e4-9e7294a0f779': [
    T('Type A', 'gf', 'deseo-type-a'), T('Type B', 'gf', 'deseo-type-b'), T('Type C', 'gf', 'deseo-type-c'),
    T('Type D (unit 6 & 25)', 'gf', 'deseo-type-d-unit6-25'), T('Master plan', 'site', 'deseo-master'),
  ],
  '5493f1d5-2f6a-4afd-b588-e32dda4a61e1': [ // Venaso 3BR
    T('Villa 3BR', 'gf', 'venaso-3br-gf'), T('Villa 3BR', 'ff', 'venaso-3br-ff'), T('Master plan', 'site', 'venaso-master'),
  ],
};

export const qcPlanTemplates = (projectId: string): QcPlanTemplate[] => QC_PLAN_TEMPLATES[projectId] ?? [];

/** Tipos de unidad del proyecto en orden, sin el master plan. */
export const qcUnitTypes = (projectId: string): string[] =>
  [...new Set(qcPlanTemplates(projectId).filter((p) => p.floor !== 'site').map((p) => p.unitType))];

/** Planos de una inspección nueva: todas las plantas del tipo + el master plan (zonas comunes: solo el master plan). */
export function qcPlansFor(projectId: string, unitType: string): { floor: QcPlanFloor; path: string }[] {
  const tpl = qcPlanTemplates(projectId);
  const own = unitType === QC_COMMON ? [] : tpl.filter((p) => p.unitType === unitType && p.floor !== 'site');
  const list = [...own, ...tpl.filter((p) => p.floor === 'site')];
  return list.sort((a, b) => floorRank(a.floor) - floorRank(b.floor)).map(({ floor, path }) => ({ floor, path }));
}

/** projects.floor_plans son PDFs/Drive /preview: solo sirven como denah si son imagen. */
export const isImageUrl = (u: string) => /\.(png|jpe?g|webp|gif)(\?|#|$)/i.test(u);
