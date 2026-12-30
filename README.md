# Mango Marketing CRM

A static page (`docs/`) with its data in the `mango-crm` Supabase project. Only accounts listed in
`crm_members` can read or change anything; `supabase/setup.sql` (already applied) enforces that.

## Going live
1. Supabase > mango-crm > Authentication: turn off "Allow new users to sign up".
2. Publish `docs/` (GitHub: Settings > Pages > main, /docs), then set Authentication > URL Configuration > Site URL to its address.
3. Invite both emails (Authentication > Users). Each person picks a password from the email.
4. Put the two emails in `supabase/add-members.sql` and run it.
5. In the old CRM: Automations > Full backup. In this one: Automations > Load a backup.

## CRM home page

`docs/home/` is the page with one button per CRM, at https://nsocia01.github.io/mango-crm/home/. To add a button, copy a line in the `CRMS` list in `docs/home/index.html`. The page is public, so it holds only names and links.

## Website leads

`supabase/website-leads.sql` (already applied) lets the Mango Marketing website add a lead: a deal, a note with their message, and a reply task. It can't read or change anything. Over 30 requests an hour are refused, and the website's Google Sheet copy still catches those.

Never commit a backup file or the secret/service_role key.
