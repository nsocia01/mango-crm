// Runs the real database rules and the real server against a throwaway Postgres.
// DATABASE_URL must point at an empty test database, never the CRM's. DENO is the path to deno.
import test, { after, before } from 'node:test';
import A from 'node:assert';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import postgres from 'postgres';
import * as T from '../supabase/functions/review-tool/core.js';

const url = process.env.DATABASE_URL;
if (!/localhost|127\.0\.0\.1/.test(url ?? '')) throw new Error('Use a local test database.');
const sql = postgres(url, { onnotice() {} }), H = 36e5, D = 24 * H;
const file = f => fs.readFileSync(new URL('../supabase/' + f, import.meta.url), 'utf8');
let t = Date.UTC(2027, 0, 4, 16), texts = [], failText = false, posted = [], found = []; // Monday 10 AM Central
const env = { sql, now: () => t, sendText: async m => { if (failText) throw new Error('carrier said no'); texts.push(m); return 'SM' + texts.length; },
  google: { list: async () => found, reply: async (n, c) => { posted.push([n, c]); } },
  writeReply: async r => { if (r.comment === 'boom') throw new Error('no'); return 'Thanks, ' + r.reviewer; } };
const biz = async (extra = {}) => (await sql`insert into review_businesses ${sql({ name: 'Cedar Hill', owner_name: 'Rob', phone: '555', owner_cell: '+15550140000', text_from: '+1555014' + String(Math.random()).slice(2, 6), review_page: 'https://x.example/review/', live: true, ...extra })} returning *`)[0];
const kinds = async b => (await sql`select kind from review_messages m join review_customers c on c.id = m.customer_id where business_id = ${b.id} order by m.id`).map(r => r.kind).join();
const wipe = async () => { await sql`delete from review_businesses`; texts = []; posted = []; found = []; failText = false; t = Date.UTC(2027, 0, 4, 16); };
const job = (b, n = '5550141111', o = {}) => T.jobDone(env, b.job_key, { name: 'Maria L', phone: n, consent: true, ...o });

before(async () => {
  await sql.unsafe(`create schema if not exists auth; create table if not exists auth.users(id uuid primary key);
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    do $$ begin create role anon; create role authenticated; exception when duplicate_object then null; end $$;
    grant usage on schema auth, public to anon, authenticated;`);
  for (const f of ['setup.sql', 'review-tool.sql', 'review-tool.sql']) await sql.unsafe(file(f));
});
after(() => sql.end());

test('the whole sequence, once each', async () => {
  await wipe(); const b = await biz(); A.equal((await job(b)).added, true); A.equal((await job(b)).added, false);
  await T.tick(env); A.equal(texts.length, 0);
  t += H; await Promise.all([T.tick(env), T.tick(env), T.tick(env)]); A.equal(texts.length, 1); // overlapping runs
  t += 2 * H; await T.tick(env); t += 2.9 * D; await T.tick(env); A.equal(texts.length, 2);
  t += .2 * D; await T.tick(env); t += 9 * D; await T.tick(env); A.equal(texts.length, 3);
  A.match(texts[1].body, /https:\/\/x\.example\/review\/\?c=[0-9a-f]{12}$/); A.equal(texts[0].to, '+15550141111');
});
test('opening the link stops the reminder', async () => {
  await wipe(); const b = await biz(); await job(b); t += H; await T.tick(env); t += 2 * H; await T.tick(env);
  await T.opened(env, texts[1].body.split('c=')[1]); await T.opened(env, "x' or 1=1"); t += 5 * D; await T.tick(env); A.equal(await kinds(b), 'thanks,ask');
});
test('stop is final; other answers alert the owner once', async () => {
  await wipe(); const b = await biz(); await job(b); t += H; await T.tick(env);
  const m = { from: '+15550141111', to: b.text_from, body: 'still leaks', id: 'a' };
  await T.textIn(env, m); await T.textIn(env, m); A.equal(texts.filter(x => x.to === b.owner_cell).length, 1);
  await T.textIn(env, { ...m, body: 'Stop', id: 'b' }); t += 5 * D; await T.tick(env);
  A.equal(await kinds(b), 'thanks,in,in'); A.equal((await job(b)).added, false);
});
test('practice mode sends nothing, and switching on later does not surprise anyone', async () => {
  await wipe(); const b = await biz({ live: false }); await job(b); t += H; await T.tick(env); A.equal(await kinds(b), 'thanks'); A.equal(texts.length, 0);
  await sql`update review_businesses set live = true`; t += 3 * H; await T.tick(env); A.equal(texts.length, 0);
});
test('a failed text is not repeated and does not lead to the next one', async () => {
  await wipe(); const b = await biz(); await job(b); failText = true; t += H; await T.tick(env); failText = false; t += 3 * H; await T.tick(env); A.equal(texts.length, 0);
  A.equal((await sql`select error from review_messages`)[0].error, 'carrier said no');
});
test('job reports need a real key, a cell number and consent', async () => {
  await wipe(); const b = await biz(); A.equal((await T.jobDone(env, 'x', {})).status, 401); A.equal((await T.jobDone(env, crypto.randomUUID(), {})).status, 401);
  A.equal((await job(b, '123')).status, 400); A.equal((await job(b, undefined, { consent: 'yes' })).status, 400); A.equal((await T.jobDone(env, b.job_key, null)).status, 400);
});
test('past customers go out slowly, once, and only with permission', async () => {
  await wipe(); const b = await biz(), p = (n, o) => ({ name: 'P' + n, phone: '555014' + (2000 + n), consent: true, ...o });
  await job(b, '5550142000'); const list = [0, 1, 2, 3, 4, 5].map(n => p(n)).concat(p(6, { consent: false }), p(1), { name: 'x' });
  A.deepEqual(await T.pastCustomers(env, b.job_key, list), { status: 200, added: 5, skipped: 4 });
  A.equal((await T.pastCustomers(env, b.job_key, list)).added, 0);
  await T.tick(env); A.equal(texts.length, 3); await T.tick(env); A.equal(texts.length, 3); t += 20 * 6e4; await T.tick(env); A.equal(texts.length, 5);
  A.equal((await T.pastCustomers(env, 'x', list)).status, 401); A.equal((await T.pastCustomers(env, b.job_key, {})).status, 400);
});
test('replies: 4 and 5 stars post after 15 minutes, the rest wait', async () => {
  await wipe(); const g = (name, stars, o) => ({ name, stars, reviewer: 'Al', comment: '', replied: false, ...o });
  await biz({ google_location: 'accounts/1/locations/2' });
  found = [g('r5', 5), g('r2', 2), g('done', 5, { replied: true }), g('err', 5, { comment: 'boom' })];
  await T.tick(env); await T.tick(env); A.equal(posted.length, 0); t += 16 * 6e4; await T.tick(env); await T.tick(env);
  A.deepEqual(posted, [['r5', 'Thanks, Al']]);
  await sql`update review_replies set status = 'scheduled', reply = 'Sorry' where google_name = 'r2'`; await T.tick(env); A.equal(posted[1][1], 'Sorry');
  A.equal((await sql`select status from review_replies where google_name = 'err'`)[0].status, 'waiting');
  t += 30 * D; found = []; await T.tick(env); A.equal((await sql`select 1 from review_replies`).length, 0);
});
test('only CRM members can see any of it', async () => {
  await wipe(); await biz(); const me = crypto.randomUUID(); await sql`insert into auth.users values (${me})`; await sql`insert into crm_members values (${me}, 'Nathan')`;
  const as = (role, uid) => sql.begin(async q => { await q.unsafe(`set local role ${role}`); await q`select set_config('test.uid', ${uid}, true)`; return (await q`select * from review_businesses`).length; });
  A.equal(await as('authenticated', me), 1); A.equal(await as('authenticated', crypto.randomUUID()), 0); await A.rejects(as('anon', me), /permission denied/);
});
test('the real server starts and guards its doors', { skip: !process.env.DENO }, async () => {
  await wipe(); const b = await biz({ live: false }), port = 8931, base = `http://127.0.0.1:${port}/review-tool`;
  const p = spawn(process.env.DENO, ['run', '-A', new URL('../supabase/functions/review-tool/index.ts', import.meta.url).pathname], { stdio: 'inherit', env: { ...process.env, PORT: port, SUPABASE_DB_URL: url, TICK_SECRET: 's3', TWILIO_TOKEN: 'tok', PUBLIC_URL: 'https://pub.example/review-tool' } });
  try {
    const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', body, headers });
    for (let i = 0; ; i++) try { await post('/none'); break; } catch (e) { if (i > 60) throw e; await new Promise(r => setTimeout(r, 250)); }
    A.equal((await post('/tick')).status, 401); A.deepEqual(await (await post('/tick', '', { 'x-tick-secret': 's3' })).json(), { texts: 0, reviews: 0, replies: 0 });
    A.equal((await post('/job', 'not json', { 'x-job-key': b.job_key })).status, 400);
    A.equal((await post('/job', JSON.stringify({ name: 'Al', phone: '555 014 3333', consent: true }), { 'x-job-key': b.job_key })).status, 200);
    const f = { From: '+15550143333', To: b.text_from, Body: 'stop', MessageSid: 'SMx' };
    const sig = createHmac('sha1', 'tok').update('https://pub.example/review-tool/sms' + Object.keys(f).sort().map(k => k + f[k]).join('')).digest('base64');
    A.equal((await post('/sms', new URLSearchParams(f), { 'x-twilio-signature': 'bad' })).status, 401);
    A.equal((await post('/sms', new URLSearchParams(f), { 'x-twilio-signature': sig })).status, 200);
    const [c] = await sql`select * from review_customers`; A.ok(c.stopped_at);
    A.equal((await post('/opened', c.code)).status, 200); A.ok((await sql`select clicked_at from review_customers`)[0].clicked_at);
  } finally { p.kill(); }
});
