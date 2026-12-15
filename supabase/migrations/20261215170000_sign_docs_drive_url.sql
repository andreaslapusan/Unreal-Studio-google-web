-- client_my_sign_docs devuelve también drive_folder_url (carpeta junto a los docs a firmar en la ventana Documentos)
create or replace function public.client_my_sign_docs() returns jsonb
language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'client_project_id',d.client_project_id,'kind',d.kind,'seq',d.seq,'title',d.title,
    'project_name',p.name,'unit_number',cp.unit_number,'drive_folder_url',cp.drive_folder_url,
    'status',d.status,'signed_at',d.signed_at,'cert_code',d.cert_code,'signed_sha256',d.signed_sha256,'page_count',d.page_count,
    'required',public.sign_required_emails(d.client_project_id),
    'signed_by',(select coalesce(jsonb_agg(jsonb_build_object('email',e.signer_email,'name',e.signer_name,'at',e.signed_at)),'[]') from client_sign_events e where e.doc_id=d.id),
    'i_signed',exists(select 1 from client_sign_events e where e.doc_id=d.id and e.signer_email=public.app_email()),
    'i_must_sign',public.app_email() = any(public.sign_required_emails(d.client_project_id))
  ) order by p.name, d.kind desc, d.seq),'[]')
  from client_sign_docs d join client_projects cp on cp.id=d.client_project_id
    left join projects p on p.id::text=cp.project_id::text
  where public.can_read_sign_doc(d.id) and not public.is_admin();
$$;
