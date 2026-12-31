import test from 'node:test';
import A from 'node:assert';
import { Engine as E } from '../supabase/functions/review-tool/engine.js';
const T = (d, h, m = 0) => +new Date(2027, 0, d, h, m); // Jan 4 2027 is a Monday, Jan 10 a Sunday
const start = (t, set) => { const s = E.create(t, set); const { customer: c } = E.add(s, { name: 'Maria Lopez', phone: '(555) 014-1111', consent: true }); return [s, c]; };
const kinds = c => c.msgs.filter(m => m.from === 'us').map(m => m.kind);

test('thanks, ask, one reminder, then nothing', () => {
  const [s, c] = start(T(4, 10)); E.advance(s, T(30, 12));
  A.deepEqual(kinds(c), ['thanks', 'ask', 'remind']);
  A.deepEqual(c.msgs.map(m => m.at), [T(4, 11), T(4, 13), T(7, 13)]);
  A.match(c.msgs[0].text, /STOP/); A.doesNotMatch(c.msgs[0].text, /example/); A.match(c.msgs[1].text, /example\/review\/1/);
});
test('no reminder after the link is opened', () => {
  const [s, c] = start(T(4, 10)); E.advance(s, T(4, 14)); E.click(s, c); E.advance(s, T(30, 12));
  A.deepEqual(kinds(c), ['thanks', 'ask']);
});
test('STOP ends everything and the number cannot come back', () => {
  const [s, c] = start(T(4, 10)); E.advance(s, T(4, 11)); E.receive(s, c, 'Stop'); E.advance(s, T(30, 12));
  A.deepEqual(kinds(c), ['thanks', 'stopped']); A.equal(E.write(s, c, 'hi'), false);
  A.match(E.add(s, { name: 'M', phone: '+1 555 014 1111', consent: true }).error, /asked not/);
});
test('an unhappy answer flags the owner and does not change who gets asked', () => {
  const [s, c] = start(T(4, 10)); E.advance(s, T(4, 11)); E.receive(s, c, 'It is still leaking'); A.equal(c.waiting, true);
  E.advance(s, T(4, 13)); A.deepEqual(kinds(c), ['thanks', 'ask']);
});
test('no permission, no texts', () => {
  const s = E.create(T(4, 10)); const { customer: c } = E.add(s, { name: 'A', phone: '5550141111', consent: false });
  E.advance(s, T(30, 12)); A.equal(c.msgs.length, 0); A.equal(E.write(s, c, 'x'), false);
});
test('stays inside texting hours, later on Sundays', () => {
  const [s, c] = start(T(9, 19, 30)); E.advance(s, T(20, 12)); // Saturday evening
  A.deepEqual(c.msgs.map(m => m.at), [T(10, 12), T(10, 14), T(13, 14)]);
  A.equal(E.fit(T(5, 3), s.settings), T(5, 9)); A.equal(E.fit(T(5, 20), s.settings), T(6, 9));
});
test('opt-out wording', () => {
  for (const t of ['STOP', 'stop.', 'Unsubscribe', 'please stop', 'Stop texting me', "don’t text me again", 'wrong number', 'end']) A.ok(E.wantsOut(t), t);
  for (const t of ['Stop by anytime!', 'It wont stop leaking', 'Can we cancel Friday?', 'In the end it was great', 'Thanks!']) A.ok(!E.wantsOut(t), t);
});
test('replies: good ones post themselves, low ones and stand-ins wait', () => {
  const [s, c] = start(T(4, 10));
  const mk = (n, ai) => { const r = E.review(s, c, n, ''); E.draft(s, r, 'Thanks', ai); return r; };
  const a = mk(5, true), b = mk(3, true), d = mk(5, false); E.advance(s, T(4, 10, 14)); A.equal(a.status, 'scheduled');
  E.advance(s, T(8, 10)); A.deepEqual([a, b, d].map(r => r.status), ['posted', 'waiting', 'waiting']);
  s.settings.auto = 'none'; A.equal(mk(5, true).status, 'waiting');
});
test('names with $ and missing link are safe', () => {
  const [s, c] = start(T(4, 10), { ask: 'Review us?' }); c.name = '$& Bo';
  A.match(E.fill('ask', c, s.settings), /^Review us\? ced/); A.match(E.fill('thanks', c, s.settings), /^Hi \$&,/);
});
test('billed texts', () => { A.equal(E.segments('a'.repeat(160)), 1); A.equal(E.segments('a'.repeat(161)), 2); A.equal(E.segments('🙂'.repeat(36)), 2);
  const [s, c] = start(T(4, 10)); console.log(['thanks', 'ask', 'remind'].map(k => [k, E.fill(k, c, s.settings).length, E.segments(E.fill(k, c, s.settings))])); });
test('uses the business time zone and never sends a stale thank-you', () => {
  const s = E.create(0, { tz: 'America/Chicago' }).settings;
  A.equal(E.fit(Date.UTC(2027, 0, 5, 3), s), Date.UTC(2027, 0, 5, 15));  // 9 PM Monday Central -> 9 AM Tuesday
  A.equal(E.fit(Date.UTC(2027, 0, 10, 16), s), Date.UTC(2027, 0, 10, 18)); // 10 AM Sunday -> noon
  A.equal(E.fit(Date.UTC(2027, 5, 5, 13), s), Date.UTC(2027, 5, 5, 14));   // summer time
  const [st, c] = start(T(4, 10)); st.now = T(8, 10); A.match(E.next(st, c).done, /too long ago/);
});
test('past customers: three every 20 minutes, one request that says who we are, one reminder', () => {
  const s = E.create(T(4, 19, 30)); const turns = E.drip(8, s.now, s.settings);
  A.deepEqual(turns, [T(4, 19, 30), T(4, 19, 30), T(4, 19, 30), T(4, 19, 50), T(4, 19, 50), T(4, 19, 50), T(5, 9), T(5, 9)]);
  const { customer: c } = E.add(s, { name: 'Al B', phone: '5550142222', consent: true, past: true, doneAt: turns[7] });
  E.advance(s, T(30, 12)); A.deepEqual(kinds(c), ['ask', 'remind']); A.equal(c.msgs[0].at, T(5, 9)); A.match(c.msgs[0].text, /Cedar Hill.*STOP/);
});
