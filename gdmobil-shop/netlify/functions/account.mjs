// GDMobil – профили на клиентите: регистрация, вход, данни за доставка, любими, „моят телефон“ и история на заявките.
// • Паролите се пазят само като scrypt отпечатък със сол; сесията е в HttpOnly бисквитка (Secure, SameSite=Lax).
// • Заявките се свързват с профила само ако клиентът знае номера и последните 4 цифри от телефона (както при проследяването).
// • Профилът се изтрива изцяло от самия клиент (Профил → Изтрий профила).
// Хранилище: Netlify Blobs „gdmobil-accounts“: u/<id> – профил, e/<хеш на имейла> – индекс, s/<хеш на токена> – сесия, r/<хеш> – смяна на паролата, f/<хеш> – неуспешни опити.
import { getStore } from "@netlify/blobs";
import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { sendMail, mailEnabled, layout, storeInfo, siteUrl } from "../lib/mail.mjs";
import { withAlert } from "../lib/alert.mjs";
import { STATUSES } from "./orders.mjs";

const scrypt = promisify(_scrypt);
const SESSION_DAYS = 60;
const COOKIE = "gdm_s";
const MAX_FAILS = 8, FAIL_WINDOW = 15 * 60 * 1000;

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const clean = (s, n = 200) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const digits = (s) => String(s || "").replace(/\D/g, "");
const sha = (s) => createHash("sha256").update("gdm-acc:" + s).digest("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const EMAIL_RX = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const REF_RX = /^(GD|R|Z|W)-\d{6}-\d{4}$/;
const MODEL_RX = /^[a-z0-9][a-z0-9-]{0,60}$/;

const accStore = () => getStore({ name: "gdmobil-accounts", consistency: "strong" });
const ordStore = () => getStore({ name: "gdmobil-orders", consistency: "strong" });

async function hashPw(pw, salt = randomBytes(16).toString("hex")) {
  const h = await scrypt(String(pw).normalize("NFKC"), salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt, hash: h.toString("hex") };
}
async function pwOk(pw, rec) {
  if (!rec?.salt) { await hashPw(pw); return false; } // еднакво време, дори без профил
  const { hash } = await hashPw(pw, rec.salt);
  return timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(rec.hash, "hex"));
}
const pwWeak = (pw) => typeof pw !== "string" || pw.length < 8 || pw.length > 200;

const cookieOf = (req) => (req.headers.get("cookie") || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === COOKIE)?.[1] || "";
const setCookie = (token, maxAge) => `${COOKIE}=${token}; Path=/api/account; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

async function newSession(store, uid) {
  const token = randomBytes(32).toString("base64url");
  await store.setJSON("s/" + sha(token), { uid, exp: Date.now() + SESSION_DAYS * 864e5 });
  return setCookie(token, SESSION_DAYS * 86400);
}
async function currentUser(store, req) {
  const token = cookieOf(req);
  if (!token || token.length > 100) return null;
  const s = await store.get("s/" + sha(token), { type: "json" });
  if (!s || s.exp < Date.now()) return null;
  const u = await store.get("u/" + s.uid, { type: "json" });
  return u ? { u, skey: "s/" + sha(token) } : null;
}

// ограничение на опитите: по IP и по имейл
async function tooMany(store, key) {
  const r = await store.get("f/" + sha(key), { type: "json" });
  return r && Date.now() - r.first < FAIL_WINDOW && r.n >= MAX_FAILS;
}
async function fail(store, key) {
  const k = "f/" + sha(key), now = Date.now();
  const r = await store.get(k, { type: "json" });
  const fresh = r && now - r.first < FAIL_WINDOW;
  await store.setJSON(k, { n: (fresh ? r.n : 0) + 1, first: fresh ? r.first : now });
}

const publicUser = (u) => ({
  email: u.email, name: u.name || "", phone: u.phone || "", address: u.address || {}, model: u.model || "", favs: u.favs || [],
  marketing: !!u.marketing, createdAt: u.createdAt, invoice: u.invoice || null,
});

async function ordersOf(u) {
  const store = ordStore();
  const list = await Promise.all((u.refs || []).slice(0, 60).map((ref) => store.get("o/" + ref, { type: "json" }).catch(() => null)));
  return list.filter(Boolean).map((o) => ({
    ref: o.ref, type: o.type, status: o.status, statusLabel: STATUSES[o.type]?.[o.status] || o.status, createdAt: o.createdAt,
    total: o.total ?? null, title: o.title || "", device: o.device || "", items: (o.items || []).slice(0, 6).map((i) => ({ name: i.name, variant: i.variant || "", qty: i.qty })),
    phone4: digits(o.customer?.phone).slice(-4),
  })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

// свързва заявки по номер + последни 4 цифри от телефона
async function linkRefs(u, refs) {
  const store = ordStore();
  const have = new Set(u.refs || []);
  for (const x of (Array.isArray(refs) ? refs : []).slice(0, 20)) {
    const ref = clean(x?.ref, 20).toUpperCase(), p4 = digits(x?.phone).slice(-4);
    if (!REF_RX.test(ref) || p4.length !== 4 || have.has(ref)) continue;
    const o = await store.get("o/" + ref, { type: "json" }).catch(() => null);
    if (o && digits(o.customer?.phone).slice(-4) === p4) have.add(ref);
  }
  u.refs = [...have].slice(-200);
}

function cleanProfile(b, u) {
  if ("name" in b) u.name = clean(b.name, 80);
  if ("phone" in b) u.phone = clean(b.phone, 30).replace(/[^\d+ ()-]/g, "");
  if (b.address && typeof b.address === "object") {
    const a = b.address;
    u.address = { city: clean(a.city, 60), street: clean(a.street, 160), zip: digits(a.zip).slice(0, 4), method: ["econt", "speedy", "address", "pickup"].includes(a.method) ? a.method : "", office: clean(a.office, 160) };
  }
  if ("model" in b) u.model = MODEL_RX.test(String(b.model || "")) ? b.model : "";
  if (Array.isArray(b.favs)) u.favs = [...new Set(b.favs.filter((x) => typeof x === "string" && /^[a-z0-9-]{1,120}$/.test(x)))].slice(0, 300);
  if ("marketing" in b) u.marketing = !!b.marketing;
  if ("invoice" in b) {
    const v = b.invoice;
    u.invoice = v && typeof v === "object" ? { company: clean(v.company, 160), eik: digits(v.eik).slice(0, 13), vat: clean(v.vat, 20).toUpperCase().replace(/[^A-Z0-9]/g, ""), mol: clean(v.mol, 120), address: clean(v.address, 240) } : null;
  }
}

const handler = async (req, context) => {
  const store = accStore();
  const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
  if (req.method === "GET") {
    const cur = await currentUser(store, req);
    if (!cur) return json({ user: null });
    return json({ user: publicUser(cur.u), orders: await ordersOf(cur.u), mail: mailEnabled() });
  }
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ error: "bad_request" }, 400);
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || "");

  if (action === "register") {
    if (await tooMany(store, "ip:" + ip)) return json({ error: "Твърде много опити. Опитай пак след 15 минути." }, 429);
    const email = clean(b.email, 254).toLowerCase();
    if (!EMAIL_RX.test(email)) return json({ error: "Невалиден имейл." }, 400);
    if (pwWeak(b.password)) return json({ error: "Паролата трябва да е поне 8 знака." }, 400);
    if (!b.consent) return json({ error: "Нужно е съгласие с общите условия и политиката за поверителност." }, 400);
    await fail(store, "ip:" + ip); // всяка регистрация брои към лимита от един IP
    const ekey = "e/" + sha(email);
    if (await store.get(ekey)) { await wait(400); return json({ error: "Вече има профил с този имейл. Влез или възстанови паролата." }, 409); }
    const id = randomBytes(12).toString("hex");
    const u = { id, email, pw: await hashPw(b.password), createdAt: new Date().toISOString(), refs: [], favs: [], consentAt: new Date().toISOString() };
    cleanProfile(b, u);
    await linkRefs(u, b.refs);
    await store.setJSON("u/" + id, u);
    await store.set(ekey, id);
    const cookie = await newSession(store, id);
    if (mailEnabled()) {
      const S = await storeInfo();
      await sendMail({ to: email, subject: "Добре дошъл в GDMobil", html: layout(S, { title: "Профилът ти е готов", intro: `Здравей${u.name ? ", " + u.name : ""}! Вече можеш да следиш поръчките и ремонтите си, да пазиш любими продукти и да поръчваш по-бързо.`, button: { text: "Към профила", url: siteUrl(S) + "/#/profil" }, preheader: "Профилът ти в GDMobil е създаден." }) }).catch(() => {});
    }
    return json({ ok: true, user: publicUser(u), orders: await ordersOf(u) }, 200, { "set-cookie": cookie });
  }

  if (action === "login") {
    const email = clean(b.email, 254).toLowerCase();
    if (await tooMany(store, "ip:" + ip) || await tooMany(store, "em:" + email)) return json({ error: "Твърде много опити. Опитай пак след 15 минути." }, 429);
    const id = EMAIL_RX.test(email) ? await store.get("e/" + sha(email)) : null;
    const u = id ? await store.get("u/" + id, { type: "json" }) : null;
    if (!(await pwOk(String(b.password || ""), u?.pw)) || !u) {
      await fail(store, "ip:" + ip); await fail(store, "em:" + email); await wait(500);
      return json({ error: "Грешен имейл или парола." }, 401);
    }
    await linkRefs(u, b.refs);
    if (Array.isArray(b.favs) && b.favs.length) cleanProfile({ favs: [...(u.favs || []), ...b.favs] }, u);
    if (!u.model && b.model) cleanProfile({ model: b.model }, u);
    await store.setJSON("u/" + u.id, u);
    return json({ ok: true, user: publicUser(u), orders: await ordersOf(u) }, 200, { "set-cookie": await newSession(store, u.id) });
  }

  if (action === "forgot") {
    const email = clean(b.email, 254).toLowerCase();
    if (await tooMany(store, "ip:" + ip)) return json({ error: "Твърде много опити. Опитай пак след 15 минути." }, 429);
    await fail(store, "ip:" + ip);
    if (!mailEnabled()) return json({ error: "nomail" }, 503);
    const id = EMAIL_RX.test(email) ? await store.get("e/" + sha(email)) : null;
    if (id) {
      const token = randomBytes(32).toString("base64url");
      await store.setJSON("r/" + sha(token), { uid: id, exp: Date.now() + 3600e3 });
      const S = await storeInfo();
      await sendMail({ to: email, subject: "Нова парола за GDMobil", html: layout(S, { title: "Смяна на паролата", intro: "Някой (надяваме се ти) поиска нова парола за профила в GDMobil. Връзката важи 1 час. Ако не си бил ти, просто не прави нищо.", button: { text: "Избери нова парола", url: `${siteUrl(S)}/#/vhod?reset=${token}` }, preheader: "Връзка за нова парола – важи 1 час." }) });
    }
    return json({ ok: true }); // еднакъв отговор – не издава дали има профил
  }

  if (action === "reset") {
    const token = clean(b.token, 100);
    const r = token ? await store.get("r/" + sha(token), { type: "json" }) : null;
    if (!r || r.exp < Date.now()) return json({ error: "Връзката е изтекла. Поискай нова." }, 400);
    if (pwWeak(b.password)) return json({ error: "Паролата трябва да е поне 8 знака." }, 400);
    const u = await store.get("u/" + r.uid, { type: "json" });
    if (!u) return json({ error: "Профилът не е намерен." }, 404);
    u.pw = await hashPw(b.password);
    await store.setJSON("u/" + u.id, u);
    await store.delete("r/" + sha(token));
    return json({ ok: true, user: publicUser(u), orders: await ordersOf(u) }, 200, { "set-cookie": await newSession(store, u.id) });
  }

  // ---------- нужен е вход ----------
  const cur = await currentUser(store, req);
  if (!cur) return json({ error: "Влез в профила си." }, 401);
  const u = cur.u;

  if (action === "logout") {
    await store.delete(cur.skey);
    return json({ ok: true }, 200, { "set-cookie": setCookie("", 0) });
  }
  if (action === "update") {
    cleanProfile(b, u);
    await store.setJSON("u/" + u.id, u);
    return json({ ok: true, user: publicUser(u) });
  }
  if (action === "link") {
    await linkRefs(u, b.refs);
    await store.setJSON("u/" + u.id, u);
    return json({ ok: true, orders: await ordersOf(u) });
  }
  if (action === "password") {
    if (await tooMany(store, "em:" + u.email)) return json({ error: "Твърде много опити. Опитай пак след 15 минути." }, 429);
    if (!(await pwOk(String(b.current || ""), u.pw))) { await fail(store, "em:" + u.email); return json({ error: "Текущата парола е грешна." }, 401); }
    if (pwWeak(b.password)) return json({ error: "Новата парола трябва да е поне 8 знака." }, 400);
    u.pw = await hashPw(b.password);
    await store.setJSON("u/" + u.id, u);
    return json({ ok: true });
  }
  if (action === "delete") {
    if (!(await pwOk(String(b.password || ""), u.pw))) { await fail(store, "em:" + u.email); return json({ error: "Грешна парола." }, 401); }
    await store.delete("u/" + u.id);
    await store.delete("e/" + sha(u.email));
    await store.delete(cur.skey);
    return json({ ok: true }, 200, { "set-cookie": setCookie("", 0) });
  }
  return json({ error: "unknown_action" }, 400);
};

export default withAlert("account", handler);
export const config = { path: "/api/account" };
