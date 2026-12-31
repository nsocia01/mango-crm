// The rules that decide which text goes out, to whom and when. No screen code here,
// so the same file can drive real texting later.
export const Engine = (() => {
  const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;

  const defaults = {
    business: 'Cedar Hill Plumbing', owner: 'Rob', phone: '(555) 014-2277',
    link: 'cedarhillplumbing.example/review',
    thanks: "Hi {first}, it's {owner} with {business}. Thank you for having us out today. Is everything working the way it should?",
    ask: 'Hey {first}, could we get a quick review? It helps us build trust with our customers. Thank you so much! {link}',
    past: "Hi {first}, it's {owner} with {business}. If you have a minute, would you share how we did in a quick Google review? {link}",
    remind: 'Hi {first}, {owner} again. If you have a minute, a quick review would really help us out: {link}',
    thanksHours: 1, askHours: 2, remindDays: 3,
    open: 9, close: 20, sundayOpen: 12,
    auto: 'good', // 'good' = post replies to 4 and 5 stars by themselves, 'none' = the owner approves every reply
    replyMinutes: 15,
    tz: '', // blank = this computer's time zone
  };

  const create = (now, settings = {}) => ({ now, nextId: 1, settings: { ...defaults, ...settings }, customers: [], reviews: [] });
  const digits = p => { const d = String(p).replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d; };

  // Moves a time forward to the next moment texting is allowed, in the business's own time zone.
  function fit(t, s) {
    const clock = new Intl.DateTimeFormat('en-US', { timeZone: s.tz || undefined, weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
    const allowed = x => {
      const p = Object.fromEntries(clock.formatToParts(x).map(q => [q.type, q.value]));
      return +p.hour < s.close && +p.hour >= (p.weekday === 'Sun' ? Math.max(s.open, s.sundayOpen) : s.open);
    };
    for (let i = 0; i < 200 && !allowed(t); i++) t = (Math.floor(t / HOUR) + 1) * HOUR; // on to the next full hour
    return t;
  }

  function fill(kind, c, s) {
    if (kind === 'ask' && c.past) kind = 'past'; // their first text from us, so it says who we are
    let t = s[kind];
    if (kind !== 'thanks' && !t.includes('{link}')) t += ' {link}';
    if (['thanks', 'past'].includes(kind) && !/\bSTOP\b/.test(t)) t += ' Reply STOP to opt out.';
    const v = { first: c.name.trim().split(/\s+/)[0], owner: s.owner, business: s.business, link: c.link || s.link + '/' + c.id };
    return t.replace(/\{(first|owner|business|link)\}/g, (_, k) => v[k]);
  }

  // Asks a phone company would treat as "stop texting me", including plain-English ones.
  const wantsOut = t => {
    t = t.trim().toLowerCase().replace(/[’]/g, "'");
    return /^(please )?(stop|stop ?all|quit|end|revoke|opt[ -]?out|cancel|unsubscribe)( please)?[.!\s]*$/.test(t)
      || /\b(stop|quit)\s+(text|messag|contact|send|bother)/.test(t)
      || /\b(don't|dont|do not|never)\s+(text|message|contact)\s+(me|us|this)/.test(t)
      || /\b(unsubscribe|opt me out|take me off|remove me|remove my number|leave me alone|wrong number)\b/.test(t);
  };

  const sent = (c, kind) => c.msgs.find(m => m.kind === kind);

  // What happens next for one customer: {kind, at} or {done: reason}.
  function next(state, c) {
    const s = state.settings, at = t => fit(Math.max(t, state.now), s);
    if (c.stopped) return { done: 'Asked us to stop. No more texts.' };
    if (!c.consent) return { done: 'No permission to text, so nothing goes out.' };
    if (c.reviewId) return { done: 'Left a review.' };
    if (c.clickedAt) return { done: 'Opened the review link. No reminder needed.' };
    const a = sent(c, 'thanks'), b = sent(c, 'ask');
    if (!a && !c.past) {
      const due = c.doneAt + s.thanksHours * HOUR;
      // "Thanks for having us out today" makes no sense days later, for example after an outage.
      return state.now > due + 2 * DAY ? { done: 'The job was too long ago for a thank-you text.' } : { kind: 'thanks', at: at(due) };
    }
    if (!b) return { kind: 'ask', at: at(c.past ? c.doneAt : a.at + s.askHours * HOUR) };
    if (!sent(c, 'remind')) return { kind: 'remind', at: at(b.at + s.remindDays * DAY) };
    return { done: 'Reminder sent. We stop here.' };
  }

  function nextEvent(state) {
    let best = null;
    const see = e => { if (!best || e.at < best.at) best = e; };
    for (const c of state.customers) { const n = next(state, c); if (n.kind) see({ ...n, customer: c }); }
    for (const r of state.reviews) if (r.status === 'scheduled') see({ kind: 'reply', at: Math.max(r.replyAt, state.now), review: r });
    return best;
  }

  // Moves the clock and sends everything that falls due on the way.
  function advance(state, to) {
    const out = [];
    for (let e; (e = nextEvent(state)) && e.at <= to;) {
      state.now = e.at;
      if (e.kind === 'reply') { e.review.status = 'posted'; e.review.postedAt = e.at; }
      else e.customer.msgs.push({ at: e.at, from: 'us', kind: e.kind, text: fill(e.kind, e.customer, state.settings) });
      out.push(e);
    }
    state.now = Math.max(state.now, to);
    return out;
  }

  // Past customers are asked a few at a time during texting hours, never all at once.
  const EVERY = 20 * MIN, EACH = 3;
  function drip(n, from, s) {
    const out = [];
    for (let t = fit(from, s); out.length < n; t = fit(t + EVERY, s)) for (let i = 0; i < EACH && out.length < n; i++) out.push(t);
    return out;
  }

  function add(state, { name, phone, job = '', consent, past = false, doneAt = state.now }) {
    if (!name.trim()) return { error: 'Add a name.' };
    if (digits(phone).length !== 10) return { error: 'Add a 10-digit cell number.' };
    const same = state.customers.find(c => digits(c.phone) === digits(phone));
    if (same) return { error: same.stopped ? same.name + ' asked not to be texted, so this number stays off the list.' : same.name + ' is already on the list with this number.' };
    const c = { id: (state.nextId++).toString(36), name: name.trim(), phone: phone.trim(), job: job.trim(), consent: !!consent, past, doneAt, msgs: [] };
    state.customers.unshift(c);
    return { customer: c };
  }

  function receive(state, c, text) {
    c.msgs.push({ at: state.now, from: 'them', text });
    if (c.stopped) return;
    if (wantsOut(text)) {
      c.stopped = true; c.waiting = false;
      c.msgs.push({ at: state.now, from: 'us', kind: 'stopped', text: state.settings.business + ": You're opted out and won't get any more texts from us." });
    } else c.waiting = true;
  }

  function write(state, c, text) {
    if (c.stopped || !c.consent) return false;
    c.msgs.push({ at: state.now, from: 'us', kind: 'person', text }); c.waiting = false;
    return true;
  }

  const click = (state, c) => { c.clickedAt ??= state.now; };

  function review(state, c, stars, text) {
    const r = { id: 'r' + state.nextId++, name: c.name, stars, text, at: state.now, reply: '', status: 'writing' };
    c.reviewId = r.id; state.reviews.unshift(r);
    return r;
  }

  // Low reviews and stand-in replies always wait for a person.
  function draft(state, r, reply, byClaude) {
    r.reply = reply; r.byClaude = byClaude;
    const auto = byClaude && state.settings.auto === 'good' && r.stars >= 4;
    r.status = auto ? 'scheduled' : 'waiting';
    if (auto) r.replyAt = state.now + state.settings.replyMinutes * MIN;
  }
  const hold = r => { r.status = 'waiting'; delete r.replyAt; };
  const post = (state, r) => { if (!r.reply.trim()) return false; r.status = 'posted'; r.postedAt = state.now; return true; };

  // How many texts the phone company bills for one message.
  function segments(t) {
    const plain = /^[\n\r !-Z_a-z¡£¥§¿ÄÅÆÇÉÑÖØÜßàäåæèéìñòöøùü€\[\]{}\\^~|]*$/.test(t);
    const n = plain ? t.length + (t.match(/[€\[\]{}\\^~|]/g) || []).length : t.length;
    return plain ? (n <= 160 ? 1 : Math.ceil(n / 153)) : (n <= 70 ? 1 : Math.ceil(n / 67));
  }

  return { MIN, HOUR, DAY, EVERY, defaults, create, fit, drip, fill, wantsOut, next, nextEvent, advance, add, receive, write, click, review, draft, hold, post, segments };
})();
