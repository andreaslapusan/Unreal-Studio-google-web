-- Self-check de 20261129120000_qc_module.sql (RLS + trigger de estados + storage). Correr ENTERO (sq.sh rw o Management API)
-- DESPUÉS de aplicar la migración. Todo va dentro de begin…rollback: crea 3 empleados de prueba y los deshace.
-- Si algo no cuadra lanza excepción; si todo cuadra, la última select devuelve 'OK'.
begin;

insert into employees (email, full_name, active, permissions) values
  ('qc.check.a@example.invalid', 'QC check A (inspector)', true, '{"qc": true}'),
  ('qc.check.b@example.invalid', 'QC check B (mandor)',    true, '{"qc": true}'),
  ('qc.check.n@example.invalid', 'QC check N (sin qc)',    true, '{}');
select set_config('qc.project', (select id::text from projects order by created_at limit 1), true);

-- 1) Sin permiso qc: no ve nada y no puede insertar.
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"qc.check.n@example.invalid"}', true);
do $$
begin
  assert (select count(*) from qc_inspections) = 0, 'sin qc ve inspecciones';
  begin
    insert into qc_inspections (project_id, unit_label) values (current_setting('qc.project')::uuid, 'QC-CHECK');
    raise exception 'FAIL: sin qc pudo insertar';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('qc-photos', 'qc/check/x.webp');
    raise exception 'FAIL: sin qc pudo escribir en storage';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 2) A (con qc) crea inspección + defecto → evento 'created'; 'fixed' sin foto después falla; open→closed falla.
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"qc.check.a@example.invalid"}', true);
do $$
declare v_i uuid; v_d uuid; v_d2 uuid;
begin
  insert into qc_inspections (project_id, unit_label) values (current_setting('qc.project')::uuid, 'QC-CHECK') returning id into v_i;
  assert (select inspector_id from qc_inspections where id = v_i) = (select id from employees where email = 'qc.check.a@example.invalid'), 'inspector_id por defecto';
  insert into qc_defects (inspection_id, title, status) values (v_i, 'check', 'closed') returning id into v_d;
  assert (select status from qc_defects where id = v_d) = 'open', 'el insert no forzó open';
  assert (select count(*) from qc_events where defect_id = v_d and type = 'created') = 1, 'falta evento created';
  begin
    update qc_defects set status = 'fixed' where id = v_d;
    raise exception 'FAIL: fixed sin foto después';
  exception when check_violation then null;
  end;
  insert into qc_defects (inspection_id, title) values (v_i, 'check 2') returning id into v_d2;
  begin
    update qc_defects set status = 'closed' where id = v_d2;
    raise exception 'FAIL: open -> closed permitido';
  exception when invalid_parameter_value then null;
  end;
  perform set_config('qc.defect', v_d::text, true);
end $$;
reset role;

-- 3) B (qc, no inspector): sube foto después y marca fixed; NO puede verificar.
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"qc.check.b@example.invalid"}', true);
do $$
declare v_d uuid := current_setting('qc.defect')::uuid;
begin
  insert into qc_photos (defect_id, kind, path) values (v_d, 'after', 'qc/check/after.webp');
  update qc_defects set status = 'fixed' where id = v_d;
  begin
    update qc_defects set status = 'verified' where id = v_d;
    raise exception 'FAIL: no inspector verificó';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from qc_defects where id = v_d;
  end;
  assert exists (select 1 from qc_defects where id = v_d), 'un empleado pudo borrar un defecto';
end $$;
reset role;

-- 4) A (inspector): fixed → verified → closed; quedan 3 eventos de estado.
set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"qc.check.a@example.invalid"}', true);
do $$
declare v_d uuid := current_setting('qc.defect')::uuid;
begin
  update qc_defects set status = 'verified' where id = v_d;
  update qc_defects set status = 'closed' where id = v_d;
  assert (select count(*) from qc_events where defect_id = v_d and type = 'status') = 3, 'deberían ser 3 eventos de estado';
  assert (select verified_by from qc_defects where id = v_d) = 'qc.check.a@example.invalid', 'verified_by';
  begin
    insert into qc_events (defect_id, type) values (v_d, 'edit');
    raise exception 'FAIL: escritura directa en qc_events';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 5) anon: sin acceso.
set local role anon;
do $$
begin
  perform 1 from qc_inspections limit 1;
  raise exception 'FAIL: anon lee qc_inspections';
exception when insufficient_privilege then null;
end $$;
reset role;

select 'OK' as qc_rls;
rollback;
