-- Lets the public website add a lead, and nothing else. Safe to run more than once.
-- Visitors still can't read, change or delete anything in the CRM.
create or replace function public.submit_lead(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  f_name  text := left(btrim(regexp_replace(coalesce(p->>'name',''), '\s+', ' ', 'g')), 150);
  f_biz   text := left(btrim(regexp_replace(coalesce(p->>'business',''), '\s+', ' ', 'g')), 150);
  f_email text := left(lower(btrim(coalesce(p->>'email',''))), 254);
  f_phone text := left(btrim(coalesce(p->>'phone','')), 40);
  f_date  text := case when p->>'preferred_date' ~ '^\d{4}-\d{2}-\d{2}$' then p->>'preferred_date' else '' end;
  f_time  text := left(btrim(coalesce(p->>'preferred_time','')), 100);
  f_goals text := left(btrim(coalesce(p->>'goals','')), 3000);
  now_ms  bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  v_id    text; v_who text; v_new boolean := false; v_wants text;
begin
  if jsonb_typeof(p) is distinct from 'object' or f_name = '' or f_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(f_phone) < 7 then
    raise exception 'Please check your name, email and phone number.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('submit_lead')); -- one at a time, so the checks below hold
  if (select count(*) from public.crm_docs where col = 'notes' and data->>'by' = 'Website'
      and updated_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many requests right now.' using errcode = '53400'; -- a spam flood; the Google Sheet still gets it
  end if;

  v_wants := concat_ws(', ', nullif(f_date,''), nullif(f_time,''));
  -- Someone who writes again while their deal is open gets a note on it, not a second deal.
  select id, data->>'company' into v_id, v_who from public.crm_docs
   where col = 'deals' and lower(data->>'email') = f_email and data->>'stage' in ('New lead','Checkup booked','Proposal sent')
   order by updated_at desc limit 1;
  if v_id is null then
    v_new := true;
    v_id := left(replace(gen_random_uuid()::text, '-', ''), 16);
    v_who := coalesce(nullif(f_biz,''), f_name);
    insert into public.crm_docs (col, id, data) values ('deals', v_id, jsonb_build_object(
      'company', v_who, 'contact', f_name, 'email', f_email, 'phone', f_phone, 'service', '', 'value', '', 'setup', '',
      'owner', '', 'source', 'Website', 'next', case when v_wants = '' then '' else 'Asked for ' || v_wants end,
      'stage', 'New lead', 'stageAt', now_ms, 'created', now_ms, 'by', 'Website'));
  end if;
  insert into public.crm_docs (col, id, data) values ('notes', left(replace(gen_random_uuid()::text, '-', ''), 16), jsonb_build_object(
    't', 'deal', 'rid', v_id, 'by', 'Website', 'at', now_ms, 'sys', false,
    'text', concat_ws(E'\n', 'Consultation request from ' || f_name || ' (' || f_phone || ')', 'Asked for: ' || nullif(v_wants,''), nullif(f_goals,''))));
  -- No owner, so it shows on both partners' lists. At most one open per deal.
  if v_new or not exists (select 1 from public.crm_docs where col = 'tasks' and data->'link'->>'id' = v_id
      and data->>'by' = 'Website' and coalesce((data->>'done')::boolean, false) = false and coalesce((data->>'dismissed')::boolean, false) = false) then
    insert into public.crm_docs (col, id, data) values ('tasks', left(replace(gen_random_uuid()::text, '-', ''), 16), jsonb_build_object(
      'title', 'Reply to ' || f_name || case when v_new then '''s consultation request' else ', who wrote again from the website' end,
      'owner', '', 'due', to_char((now() at time zone 'America/Chicago')::date + 1, 'YYYY-MM-DD'),
      'link', jsonb_build_object('t', 'deal', 'id', v_id, 'name', v_who),
      'auto', 'New lead', 'done', false, 'created', now_ms, 'by', 'Website'));
  end if;
  return '{"ok": true}'::jsonb; -- says nothing about whether we already knew them
end $$;
revoke all on function public.submit_lead(jsonb) from public;
grant execute on function public.submit_lead(jsonb) to anon, authenticated;
