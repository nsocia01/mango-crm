// What the review tool does on each run. Everything that touches the outside world
// (database, texting, Google, Claude, the clock) is passed in, so tests can stand in for it.
import { Engine } from './engine.js';

export const cell = p => { const d = String(p ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? '+1' + d : null; };
const short = e => String(e?.message ?? e).slice(0, 300);

const settingsOf = b => ({ ...Engine.defaults, ...b.settings, business: b.name, owner: b.owner_name, phone: b.phone, tz: b.tz });

// Sends the thank-yous, review requests and reminders that are due.
export async function sendDue({ sql, sendText, now }) {
  const rows = await sql`
    select c.*, to_jsonb(b) as b,
      coalesce((select jsonb_object_agg(m.kind, floor(extract(epoch from m.at) * 1000)) from review_messages m
        where m.customer_id = c.id and m.kind <> 'in' and m.status <> 'failed'), '{}') as sent,
      exists (select 1 from review_messages m where m.customer_id = c.id
        and (m.status = 'failed' or (b.live and m.status = 'practice'))) as skip
    from review_customers c join review_businesses b on b.id = c.business_id
    where c.consent and c.stopped_at is null and c.clicked_at is null
      and c.done_at > ${new Date(now() - 30 * Engine.DAY)}
      and not exists (select 1 from review_messages m where m.customer_id = c.id and m.kind = 'remind')
    order by c.done_at limit 500`;
  let count = 0;
  for (const r of rows) {
    if (r.skip) continue; // a failed text is left for a person; someone from a practice run never gets real texts
    const b = r.b, settings = settingsOf(b), t = now();
    const customer = {
      name: r.name, consent: true, past: r.past, doneAt: +r.done_at, link: `${b.review_page}?c=${r.code}`,
      msgs: Object.entries(r.sent).map(([kind, at]) => ({ kind, at: Number(at) })),
    };
    const next = Engine.next({ now: t, settings }, customer);
    if (!next.kind || next.at > t) continue;
    // Claim it first, checking again that they haven't opted out or opened the link a moment ago.
    // If this run dies halfway, the text is not tried twice.
    const body = Engine.fill(next.kind, customer, settings);
    const [claim] = await sql`
      insert into review_messages (customer_id, kind, body, status, at)
      select id, ${next.kind}, ${body}, 'sending', ${new Date(t)} from review_customers
       where id = ${r.id} and consent and stopped_at is null and clicked_at is null
      on conflict do nothing returning id`;
    if (!claim) continue;
    count++;
    if (!b.live) { await sql`update review_messages set status = 'practice' where id = ${claim.id}`; continue; }
    try {
      const id = await sendText({ from: b.text_from, to: r.phone, body });
      await sql`update review_messages set status = 'sent', provider_id = ${id} where id = ${claim.id}`;
    } catch (e) {
      await sql`update review_messages set status = 'failed', error = ${short(e)} where id = ${claim.id}`;
    }
  }
  return count;
}

// Picks up new Google reviews and gets a reply ready for each.
export async function readReviews({ sql, google, writeReply, now }) {
  let count = 0;
  for (const b of await sql`select * from review_businesses where live and google_location is not null`) {
    let found;
    try { found = await google.list(b.google_location); } catch (e) { console.error('Reading reviews failed for', b.id, short(e)); continue; }
    for (const g of found) {
      if (g.replied) continue;
      const [known] = await sql`select 1 from review_replies where google_name = ${g.name}`;
      if (known) continue;
      const s = settingsOf(b);
      let reply = '', error = null;
      try { reply = await writeReply({ business: b.name, owner: b.owner_name, phone: b.phone, ...g }); } catch (e) { error = short(e); }
      const auto = reply && s.auto === 'good' && g.stars >= 4; // everything else waits for the owner
      await sql`insert into review_replies (google_name, business_id, reviewer, stars, comment, reply, status, reply_at, error, seen_at)
        values (${g.name}, ${b.id}, ${g.reviewer}, ${g.stars}, ${g.comment}, ${reply}, ${auto ? 'scheduled' : 'waiting'},
          ${auto ? new Date(now() + s.replyMinutes * Engine.MIN) : null}, ${error}, ${new Date(now())}) on conflict do nothing`;
      count++;
    }
  }
  return count;
}

// Posts replies whose time has come. An approved reply is one a partner set to 'scheduled'.
export async function postReplies({ sql, google, now }) {
  const due = await sql`update review_replies r set status = 'posting' from review_businesses b
    where b.id = r.business_id and r.status = 'scheduled' and r.reply <> '' and coalesce(r.reply_at, '-infinity') <= ${new Date(now())}
    returning r.google_name, r.reply, b.live`;
  for (const r of due) {
    let status = 'practice', error = null;
    if (r.live) try { await google.reply(r.google_name, r.reply); status = 'posted'; } catch (e) { status = 'failed'; error = short(e); }
    await sql`update review_replies set status = ${status}, error = ${error} where google_name = ${r.google_name}`;
  }
  return due.length;
}

export async function tick(env) {
  const texts = await sendDue(env);
  const reviews = env.google ? await readReviews(env) : 0;
  const replies = env.google ? await postReplies(env) : 0;
  await env.sql`delete from review_replies where seen_at < ${new Date(env.now() - 29 * Engine.DAY)}`;
  return { texts, reviews, replies };
}

// A business reports a finished job. This is what starts the texts.
export async function jobDone({ sql, now }, key, p) {
  if (!/^[0-9a-f-]{36}$/i.test(key ?? '')) return { status: 401, error: 'Unknown key.' };
  const [b] = await sql`select id from review_businesses where job_key = ${key}`;
  if (!b) return { status: 401, error: 'Unknown key.' };
  const name = String(p?.name ?? '').trim().slice(0, 100), phone = cell(p?.phone);
  if (!name || !phone) return { status: 400, error: 'A name and a 10-digit cell number are needed.' };
  if (p.consent !== true) return { status: 400, error: 'The customer has to agree to texts first.' };
  const at = new Date(now());
  const [added] = await sql`insert into review_customers (business_id, name, phone, job, consent, consent_at, done_at)
    values (${b.id}, ${name}, ${phone}, ${String(p.job ?? '').slice(0, 200)}, true, ${at}, ${at})
    on conflict (business_id, phone) do nothing returning id`;
  return { status: 200, added: !!added }; // a number already on the list, or opted out, is left alone
}

// The one-time send to people the business served before. Each person must have agreed to texts.
export async function pastCustomers({ sql, now }, key, list) {
  if (!/^[0-9a-f-]{36}$/i.test(key ?? '')) return { status: 401, error: 'Unknown key.' };
  const [b] = await sql`select * from review_businesses where job_key = ${key}`;
  if (!b) return { status: 401, error: 'Unknown key.' };
  if (!Array.isArray(list) || !list.length || list.length > 1000) return { status: 400, error: 'Send 1 to 1,000 people at a time.' };
  const people = new Map();
  for (const p of list) { const phone = cell(p?.phone), name = String(p?.name ?? '').trim().slice(0, 100); if (phone && name && p.consent === true) people.set(phone, name); }
  const at = new Date(now());
  const added = await sql.begin(async q => {
    await q`select 1 from review_businesses where id = ${b.id} for update`; // two lists at once would share the same turns
    const have = new Set((await q`select phone from review_customers where business_id = ${b.id}`).map(r => r.phone));
    const fresh = [...people].filter(([phone]) => !have.has(phone));
    const [{ last }] = await q`select max(done_at) as last from review_customers where business_id = ${b.id} and past`;
    const turns = Engine.drip(fresh.length, Math.max(now(), last ? +last + Engine.EVERY : 0), settingsOf(b));
    if (fresh.length) await q`insert into review_customers ${q(fresh.map(([phone, name], i) => ({ business_id: b.id, name, phone, consent: true, consent_at: at, past: true, done_at: new Date(turns[i]) })))} on conflict do nothing`;
    return fresh.length;
  });
  return { status: 200, added, skipped: list.length - added };
}

// Their review link was opened, so no reminder.
export async function opened({ sql, now }, code) {
  if (/^[0-9a-f]{12}$/.test(code ?? '')) await sql`update review_customers set clicked_at = coalesce(clicked_at, ${new Date(now())}) where code = ${code}`;
}

// A customer texted back.
export async function textIn({ sql, sendText, now }, { from, to, body, id }) {
  const [c] = await sql`select c.*, b.live, b.owner_cell, b.text_from from review_customers c join review_businesses b on b.id = c.business_id
    where b.text_from = ${to} and c.phone = ${from}`;
  if (!c) return;
  const at = new Date(now());
  const [first] = await sql`insert into review_messages (customer_id, kind, body, status, provider_id, at)
    values (${c.id}, 'in', ${body.slice(0, 2000)}, 'received', ${id}, ${at}) on conflict do nothing returning id`;
  if (!first) return; // the phone company delivered it twice
  if (Engine.wantsOut(body)) { await sql`update review_customers set stopped_at = coalesce(stopped_at, ${at}), waiting = false where id = ${c.id}`; return; }
  await sql`update review_customers set waiting = true where id = ${c.id}`;
  if (c.live && c.owner_cell && !c.stopped_at)
    await sendText({ from: c.text_from, to: c.owner_cell, body: `${c.name} (${c.phone}) texted back: ${body.slice(0, 250)}` }).catch(e => console.error('Owner alert failed', short(e)));
}
