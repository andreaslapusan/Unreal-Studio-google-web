-- Test SQL de las reglas por titular, en un Postgres DESECHABLE (nunca contra la BD real).
-- Lo corre scripts/esign/sql/run_sql_test.sh: stubs mínimos + migraciones de firma + asserts.
\set ON_ERROR_STOP 1
do $$
declare pepe uuid; cp uuid; real_c uuid; real_cp uuid; doc uuid; real_doc uuid; r jsonb;
begin
  -- Pepe (principal) y María (copropietaria, en holders + extra_emails), ficha de prueba
  insert into clients(name,email,extra_emails,holders,esign_test) values
    ('Pepe Test','pepe@test.local','{maria@test.local}','[{"name":"Pepe Test","email":"pepe@test.local"},{"name":"María Test","email":"maria@test.local"}]',true)
    returning id into pepe;
  insert into client_projects(client_id,unit_number) values (pepe,'Casa 10') returning id into cp;
  insert into client_sign_docs(client_project_id,kind,title,drive_file_id,source_path,source_sha256,status)
    values (cp,'contract','Contract','f1','x','abc','ready') returning id into doc;
  -- cliente REAL (sin esign_test): no debe ver ni poder firmar nada
  insert into clients(name,email) values ('Real','real@client.com') returning id into real_c;
  insert into client_projects(client_id) values (real_c) returning id into real_cp;
  insert into client_sign_docs(client_project_id,kind,title,drive_file_id,source_path,source_sha256,status)
    values (real_cp,'contract','Real contract','f2','x','abc','ready') returning id into real_doc;

  assert sign_required_emails(cp) = array['maria@test.local','pepe@test.local'], 'required = Pepe + María';

  perform set_config('test.email','pepe@test.local',true);
  assert esign_can_sign(doc) is not null, 'Pepe can sign';
  r := client_my_sign_docs();
  assert jsonb_array_length(r)=1 and r->0->>'my_name'='Pepe Test', 'Pepe sees 1 doc, name prefilled with HIS name: '||r;
  assert (select count(*) from jsonb_array_elements(r->0->'signers'))=2, 'two signers listed';

  perform set_config('test.email','intruder@test.local',true);
  assert esign_can_sign(doc) is null, 'wrong user cannot sign';
  assert jsonb_array_length(client_my_sign_docs())=0, 'wrong user sees nothing';

  -- Pepe firma → solo su firma; María aún pendiente; Pepe no puede volver a firmar (ni por María)
  insert into client_sign_events(doc_id,signer_email,signer_name,initials_path,signature_path,consent_text,seen_sha256)
    values (doc,'pepe@test.local','Pepe Test','i','s','c','abc');
  perform set_config('test.email','pepe@test.local',true);
  assert esign_can_sign(doc) is null, 'Pepe cannot sign twice / for María';
  r := client_my_sign_docs()->0;
  assert (r->>'i_signed')::bool and r->>'status'='ready', 'partial: still ready';
  assert (select count(*) from jsonb_array_elements(r->'signers') s where s->>'signed_at' is null and s->>'name'='María Test')=1, 'María pending by name: '||r;

  perform set_config('test.email','maria@test.local',true);
  assert esign_can_sign(doc) is not null, 'María can sign with HER login';
  assert client_my_sign_docs()->0->>'my_name'='María Test', 'María prefilled with her own name';

  -- Puerta: el cliente real no ve ni firma nada, aunque el doc esté 'ready'
  perform set_config('test.email','real@client.com',true);
  assert not can_read_sign_doc(real_doc) and esign_can_sign(real_doc) is null and jsonb_array_length(client_my_sign_docs())=0, 'gate blocks real clients';
  -- …hasta que se marque esign_test
  update clients set esign_test=true where id=real_c;
  assert can_read_sign_doc(real_doc), 'esign_test opens the gate';
  -- holder_participants manda sobre holders
  update client_projects set holder_participants='[{"email":"Pepe@test.local"}]' where id=cp;
  assert sign_required_emails(cp) = array['pepe@test.local'], 'holder_participants restricts signers';
  assert not has_function_privilege('authenticated','public.esign_holder_name(uuid,text)','execute')
     and not has_function_privilege('authenticated','public.sign_required_emails(uuid)','execute'), 'helpers not callable by clients';
  raise notice 'OK sql: required=Pepe+María, wrong user blocked, no double/proxy signing, partial stays ready, names per signer, gate blocks real clients';
end $$;
