-- Undoes 20261227200000_lead_contact_message. The messages stored so far are lost (they stay in the CRM notes).
begin;
set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.record_attribution(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_hdr   jsonb;
  v_ip    text;
  v_type  text := coalesce(nullif(p->>'event_type', ''), 'visit');
  v_ref   text := nullif(trim(coalesce(p->>'partner', '')), '');
  v_pid   uuid;
  v_email text := nullif(lower(trim(coalesce(p->>'email', ''))), '');
begin
  if v_type not in ('visit','form_submit') then return jsonb_build_object('status', 'invalid'); end if;
  begin v_hdr := current_setting('request.headers', true)::jsonb; exception when others then v_hdr := null; end;
  v_ip := coalesce(nullif(trim(v_hdr->>'cf-connecting-ip'), ''),
                   nullif(trim(regexp_replace(coalesce(v_hdr->>'x-forwarded-for', ''), '^.*,', '')), ''));
  if v_ref is not null then
    select id into v_pid from listing_partners
     where (personal_link_slug = v_ref or id::text = v_ref) and status = 'approved' and deleted_at is null limit 1;
  end if;
  if v_email is not null and (select count(*) from lead_attributions where contact_email = v_email
                               and created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  if v_ip is not null and (select count(*) from lead_attributions where ip = v_ip
                            and created_at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('status', 'rate_limited');
  end if;
  insert into lead_attributions (utm_source, partner_id, property_slug, utm_campaign, utm_medium, event_type,
                                 contact_email, contact_phone, contact_name, user_agent, referrer, ip)
  values (left(coalesce(nullif(p->>'utm_source', ''), 'web_form'), 100), v_pid, left(p->>'property_slug', 200),
          left(p->>'utm_campaign', 200), left(p->>'utm_medium', 200), v_type, v_email,
          left(p->>'phone', 60), left(p->>'name', 200), left(v_hdr->>'user-agent', 500), left(p->>'referrer', 500), v_ip);
  return jsonb_build_object('status', 'ok');
end;
$function$;

alter table public.lead_attributions drop column if exists contact_message;
revoke select on public.lead_attributions from anon, authenticated; -- also drops the column grants
grant select on public.lead_attributions to anon, authenticated;

commit;
