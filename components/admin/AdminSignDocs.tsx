/** Admin · firma electrónica de una asignación (client_project): detectar contrato/anexos en la carpeta Drive
 * (lo hace el worker scripts/esign/esign_worker.py, cada 2 min), revisar tipo/nº/título y marcar "listo para firmar".
 * Un documento con alguna firma ya no se puede editar (lo impide admin_sign_doc_update). */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../../lib/supabase';
import { openSignDoc } from '../../lib/esign';
import AsyncButton from '../AsyncButton';

interface Row { id: string; kind: 'contract' | 'annex'; seq: number; title: string; status: string; page_count: number | null; cert_code: string | null; error: string | null; source_path: string | null }

export default function AdminSignDocs({ cpId, hasDrive }: { cpId: string; hasDrive: boolean }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('client_sign_docs').select('id,kind,seq,title,status,page_count,cert_code,error,source_path')
      .eq('client_project_id', cpId).order('kind', { ascending: false }).order('seq');
    setRows((data as Row[]) || []);
  }, [cpId]);
  useEffect(() => { void load(); }, [load]);

  const detect = async () => {
    const { error } = await supabase.rpc('admin_sign_request_detect', { p_cp: cpId });
    setMsg(error ? error.message : t('esign.admin.detectQueued'));
  };
  const save = async (r: Row, status = r.status) => {
    const { error } = await supabase.rpc('admin_sign_doc_update', { p_id: r.id, p_kind: r.kind, p_seq: r.seq, p_title: r.title, p_status: status });
    setMsg(error ? t('esign.admin.locked') : '');
    await load();
  };
  const edit = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const field = 'px-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold';

  return (
    <div className="space-y-3" data-testid="admin-esign">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="block text-[10px] font-black uppercase text-gray-400">{t('esign.admin.title')}</span>
        <AsyncButton onClick={detect} disabled={!hasDrive} className="text-amber-700 bg-amber-50 hover:bg-amber-100 transition px-3 py-2 rounded-lg text-xs font-bold flex items-center gap-1 disabled:opacity-40">
          <span translate="no" className="material-symbols-outlined text-base leading-none">find_in_page</span>{t('esign.admin.detect')}
        </AsyncButton>
      </div>
      {msg && <p className="text-xs text-primary/60">{msg}</p>}
      {!rows.length && <p className="text-xs text-gray-400 italic">{t('esign.admin.none')}</p>}
      {rows.map((r) => {
        const locked = !['detected', 'ready', 'void'].includes(r.status);
        return (
          <div key={r.id} className="bg-gray-50 border border-gray-100 rounded-2xl p-3 flex flex-col gap-2">
            <div className="flex gap-2 flex-wrap items-center">
              <select value={r.kind} disabled={locked} onChange={(e) => edit(r.id, { kind: e.target.value as Row['kind'] })} className={field}>
                <option value="contract">{t('esign.contract')}</option><option value="annex">{t('esign.annex', { n: '' })}</option>
              </select>
              {r.kind === 'annex' && <input type="number" min={0} value={r.seq} disabled={locked} onChange={(e) => edit(r.id, { seq: Number(e.target.value) || 0 })} className={`${field} w-16`} aria-label="#" />}
              <input value={r.title} disabled={locked} onChange={(e) => edit(r.id, { title: e.target.value })} className={`${field} flex-1 min-w-[160px]`} />
              <span className="text-[10px] text-gray-400">{r.page_count ?? '?'} p.</span>
            </div>
            <div className="flex gap-2 flex-wrap items-center">
              <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${r.status === 'signed' ? 'bg-green-100 text-green-700' : r.status === 'ready' ? 'bg-amber-100 text-amber-700' : r.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-gray-200 text-gray-600'}`}>{t(`esign.admin.st_${r.status}`)}</span>
              {r.cert_code && <span className="text-[10px] font-mono text-gray-500">{r.cert_code}</span>}
              {r.error && <span className="text-[10px] text-red-700 break-words">{r.error}</span>}
              <span className="flex-1" />
              {r.source_path && <AsyncButton onClick={() => openSignDoc(r.id, 'source')} className="text-primary bg-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('esign.view')}</AsyncButton>}
              {r.status === 'signed' && <AsyncButton onClick={() => openSignDoc(r.id, 'signed')} className="text-green-700 bg-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('esign.downloadSigned')}</AsyncButton>}
              {!locked && <AsyncButton onClick={() => save(r)} className="text-primary bg-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('esign.admin.save')}</AsyncButton>}
              {r.status === 'detected' && <AsyncButton onClick={() => save(r, 'ready')} className="bg-primary text-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('esign.admin.markReady')}</AsyncButton>}
              {(r.status === 'detected' || r.status === 'ready') && <AsyncButton onClick={() => save(r, 'void')} className="text-red-600 bg-red-50 px-3 py-1.5 rounded-lg text-xs font-bold">{t('esign.admin.void')}</AsyncButton>}
              {r.status === 'failed' && <AsyncButton onClick={() => save(r, 'sealing')} className="text-red-700 bg-white px-3 py-1.5 rounded-lg text-xs font-bold">{t('esign.admin.retry')}</AsyncButton>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
