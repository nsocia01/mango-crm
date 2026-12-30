// Signs in to the CRM with a made-up Supabase, so the check never touches real data.
const now = Date.now(), day = new Date().toLocaleDateString("en-CA");
const docs = [
  ...Array.from({ length: 40 }, (_, i) => ({ col: "tasks", id: `t${i}`, data: { title: `Sample task ${i}`, owner: "Nathan", due: day, done: false, link: null, created: now } })),
  ...Array.from({ length: 15 }, (_, i) => ({ col: "deals", id: `d${i}`, data: { company: `Sample deal ${i}`, stage: "New lead", stageAt: now, created: now, owner: "Tanner" } })),
  ...Array.from({ length: 12 }, (_, i) => ({ col: "subscriptions", id: `s${i}`, data: { name: `Sample tool ${i}`, status: i % 2 ? "Proposed" : "Active", cost: 10 + i, cycle: i % 3 ? "Monthly" : "Yearly", login: "sample@example.com", created: now } })),
];
const user = { id: "00000000-0000-0000-0000-000000000001", email: "sample@example.com", aud: "authenticated", app_metadata: {}, user_metadata: {} };
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export async function before(page) {
  await page.route(/supabase\.co/, async (route) => {
    const req = route.request(), url = req.url();
    const send = (body) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }, body: JSON.stringify(body) });
    if (req.method() === "OPTIONS") return send({});
    if (url.includes("/token")) { const exp = Math.floor(now / 1000) + 3600; return send({ access_token: `${part({ alg: "HS256" })}.${part({ sub: user.id, role: "authenticated", exp })}.c2ln`, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "r", user }); }
    if (url.includes("crm_members")) return send({ name: "Nathan" });
    if (url.includes("crm_docs") && req.method() === "GET") return send(url.includes("id=eq.") ? null : docs.filter((d) => { const c = /col=eq\.(\w+)/.exec(url)?.[1]; return !c || c === d.col; }));
    return send({});
  });
}
export async function ready(page) {
  await page.fill("[name=email]", user.email);
  await page.fill("[name=password]", "made-up-password");
  await page.click(".login .pri");
  await page.waitForSelector("text=Overdue tasks");
}
export const actions = [
  { name: "ticking a task", run: (page) => page.locator(".chk").first().click(), maxRedraws: 1, maxRequests: 1 },
  { name: "changing tabs", run: (page) => page.evaluate(() => { location.hash = "pipeline"; }), maxRedraws: 1, maxRequests: 0 },
  { name: "opening subscriptions", run: (page) => page.evaluate(() => { location.hash = "subscriptions"; }), maxRedraws: 1, maxRequests: 0 },
];
