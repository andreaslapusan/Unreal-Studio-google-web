-- What the visitor wrote in the contact form (reason, budget, timeframe, message) was only sent through WhatsApp:
-- if they did not press send there, it was lost. It is now stored with the lead and ghl-sync adds it to the CRM note.
-- Old site + new function: no 'message' key, the column stays null. New site + old function: the extra key is ignored.
-- Undo: 20261227200000_lead_contact_message.down.sql
begin;
set local lock_timeout = '5s';

alter table public.lead_attributions add column if not exists contact_message text
  constraint lead_attributions_contact_message_len check (length(contact_message) <= 4000);

-- la_partner_read lets an agency read its own leads: every column it could read stays readable, the message does not.
-- shortcut: a column added later needs its own grant select, or it is only readable by service_role.
revoke select on public.lead_attributions from anon, authenticated;
grant select (id, contact_email, contact_phone, contact_name, utm_source, partner_id, property_slug, utm_campaign, utm_medium,
              event_type, ghl_contact_id, investor_id, user_agent, referrer, ip_country, created_at, ip)
  on public.lead_attributions to anon, authenticated;

-- Live function of 27-Dec-2026 plus contact_message; nothing else changes (create or replace keeps its grants).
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
                                 contact_email, contact_phone, contact_name, contact_message, user_agent, referrer, ip)
  values (left(coalesce(nullif(p->>'utm_source', ''), 'web_form'), 100), v_pid, left(p->>'property_slug', 200),
          left(p->>'utm_campaign', 200), left(p->>'utm_medium', 200), v_type, v_email,
          left(p->>'phone', 60), left(p->>'name', 200),
          left(nullif(trim(p->>'message'), ''), 4000), left(v_hdr->>'user-agent', 500), left(p->>'referrer', 500), v_ip);
  return jsonb_build_object('status', 'ok');
end;
$function$;

commit;
