-- Lets the CRM save the Subscriptions tab. Run once, BEFORE the new page is published.
-- Changes no existing records. Safe to run more than once. Not applied yet.
alter table public.crm_docs drop constraint if exists crm_docs_col_check;
alter table public.crm_docs add constraint crm_docs_col_check
  check (col in ('deals','clients','tasks','services','notes','invoices','subscriptions','config'));
