-- Run after both accounts exist (Authentication > Users). Replace the two emails.
insert into public.crm_members (user_id, name)
select id, case lower(email) when 'NATHAN_EMAIL' then 'Nathan' else 'Tanner' end
from auth.users where lower(email) in ('NATHAN_EMAIL', 'TANNER_EMAIL')
on conflict (user_id) do update set name = excluded.name;
select m.name, u.email from public.crm_members m join auth.users u on u.id = m.user_id; -- expect two rows
