CREATE OR REPLACE FUNCTION public.set_partner_personal_link_slug()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
  base text;
  candidate text;
  suffix int := 0;
begin
  if new.personal_link_slug is not null and new.personal_link_slug <> '' then
    return new;
  end if;

  -- one slug at a time: two approvals with the same name used to pick the same slug and hit the unique constraint
  perform pg_advisory_xact_lock(hashtext('listing_partners.personal_link_slug'));

  base := nullif(public.slugify(new.agency_name), '');
  if base is null then
    base := 'partner';
  end if;

  candidate := base;
  while exists (
    select 1 from public.listing_partners
    where personal_link_slug = candidate
      and id is distinct from new.id
  ) loop
    suffix := suffix + 1;
    candidate := base || '-' || suffix::text;
  end loop;

  new.personal_link_slug := candidate;
  return new;
end;
$function$;
