// GDMobil – профили на клиентите: регистрация, вход, данни за доставка, любими, „моят телефон“ и история на заявките.
// • Паролите се пазят само като scrypt отпечатък със сол; сесията е в HttpOnly бисквитка (Secure, SameSite=Lax).
// • Заявките се свързват с профила само ако клиентът знае номера и последните 4 цифри от телефона (както при проследяването).
// • Профилът се изтрива изцяло от самия клиент (Профил → Изтрий профила).
// Хранилище: Netlify Blobs „gdmobil-accounts“: u/<id> – профил, e/<хеш на имейла> – индекс, s/<хеш на токена> – сесия, r/<хеш> – смяна на паролата, f/<хеш> – неуспешни опити.
import { getStore } from "@netlify/blobs";
import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual, createPrivateKey, sign as cryptoSign } from "node:crypto";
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

async function newSession(store, uid, gen = 0) {
  const token = randomBytes(32).toString("base64url");
  await store.setJSON("s/" + sha(token), { uid, gen, exp: Date.now() + SESSION_DAYS * 864e5 });
  return setCookie(token, SESSION_DAYS * 86400);
}
async function currentUser(store, req) {
  const token = cookieOf(req);
  if (!token || token.length > 100) return null;
  const s = await store.get("s/" + sha(token), { type: "json" });
  if (!s || s.exp < Date.now()) return null;
  const u = await store.get("u/" + s.uid, { type: "json" });
  return u && (s.gen || 0) === (u.gen || 0) ? { u, skey: "s/" + sha(token) } : null; // смяна на паролата прекратява старите сесии
}

// ограничение на опитите: по IP и по имейл
async function tooMany(store, key) {
  const r = await store.get("f/" + sha(key), { type: "json" });
  const max = key.startsWith("ip:") ? MAX_FAILS * 4 : MAX_FAILS; // от един IP (напр. мобилен оператор) може да има много хора
  return r && Date.now() - r.first < FAIL_WINDOW && r.n >= max;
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
  hasPw: !!u.pw, google: !!u.google, apple: !!u.apple,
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


// ---------- вход с Google и Apple (OAuth 2.0 / OpenID Connect, без външни скриптове в сайта) ----------
// Google: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. Пренасочване: <сайт>/api/account/google/callback
// Apple: APPLE_CLIENT_ID (Services ID), APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (.p8). Пренасочване: <сайт>/api/account/apple/callback
const PROV = {
  google: {
    on: () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    auth: () => process.env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth",
    token: () => process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token",
    iss: ["https://accounts.google.com", "accounts.google.com"],
    id: () => process.env.GOOGLE_CLIENT_ID,
    secret: () => process.env.GOOGLE_CLIENT_SECRET,
    params: { scope: "openid email profile", prompt: "select_account" },
  },
  apple: {
    on: () => !!(process.env.APPLE_CLIENT_ID && process.env.APPLE_TEAM_ID && process.env.APPLE_KEY_ID && process.env.APPLE_PRIVATE_KEY),
    auth: () => process.env.APPLE_AUTH_URL || "https://appleid.apple.com/auth/authorize",
    token: () => process.env.APPLE_TOKEN_URL || "https://appleid.apple.com/auth/token",
    iss: ["https://appleid.apple.com"],
    id: () => process.env.APPLE_CLIENT_ID,
    secret: () => appleSecret(),
    params: { scope: "name email", response_mode: "form_post" },
  },
};
export const providers = () => ({ google: PROV.google.on(), apple: PROV.apple.on() });
const b64u = (x) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
function appleSecret() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u({ alg: "ES256", kid: process.env.APPLE_KEY_ID }), body = b64u({ iss: process.env.APPLE_TEAM_ID, iat: now, exp: now + 300, aud: "https://appleid.apple.com", sub: process.env.APPLE_CLIENT_ID });
  const key = createPrivateKey(String(process.env.APPLE_PRIVATE_KEY).replace(/\\n/g, "\n"));
  const sig = cryptoSign("sha256", Buffer.from(head + "." + body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${head}.${body}.${sig}`;
}
const origin = (req) => (process.env.URL && !/localhost/.test(new URL(req.url).host) ? process.env.URL : new URL(req.url).origin).replace(/\/$/, "");
const back = (req, hash, cookies = []) => {
  const h = new Headers({ location: origin(req) + "/" + hash, "cache-control": "no-store" });
  cookies.forEach((c) => h.append("set-cookie", c));
  return new Response(null, { status: 303, headers: h });
};
const stateCookie = (name, val, maxAge) => `gdm_o${name}=${val}; Path=/api/account/${name}; HttpOnly; Secure; SameSite=${name === "apple" ? "None" : "Lax"}; Max-Age=${maxAge}`;
const cookieVal = (req, k) => (req.headers.get("cookie") || "").split(/;\s*/).map((c) => c.split("=")).find(([n]) => n === k)?.[1] || "";

async function oauth(req, store, name, step) {
  const P = PROV[name];
  if (!P?.on()) return back(req, "#/vhod?err=off");
  const redirect = `${origin(req)}/api/account/${name}/callback`;
  if (step === "start") {
    const state = randomBytes(18).toString("base64url"), nonce = randomBytes(18).toString("base64url");
    const u = new URL(P.auth());
    Object.entries({ client_id: P.id(), redirect_uri: redirect, response_type: "code", state, nonce, ...P.params }).forEach(([k, v]) => u.searchParams.set(k, v));
    const h = new Headers({ location: u.toString(), "cache-control": "no-store" });
    h.append("set-cookie", stateCookie(name, `${state}.${nonce}`, 600));
    return new Response(null, { status: 302, headers: h });
  }
  // callback (Google – GET, Apple – POST form)
  let q;
  if (req.method === "POST") q = new URLSearchParams(await req.text());
  else q = new URL(req.url).searchParams;
  const clear = stateCookie(name, "", 0);
  const [state, nonce] = cookieVal(req, "gdm_o" + name).split(".");
  if (q.get("error")) return back(req, "#/vhod?err=cancel", [clear]);
  if (!state || q.get("state") !== state || !q.get("code")) return back(req, "#/vhod?err=state", [clear]);
  const r = await fetch(P.token(), {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: redirect, client_id: P.id(), client_secret: P.secret() }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  const tok = r && r.ok ? await r.json().catch(() => null) : null;
  // id_token идва директно от доставчика по TLS с нашия client_secret, затова проверяваме полетата, без подписа (OIDC, т. 3.1.3.7)
  let c = null;
  try { c = JSON.parse(Buffer.from(String(tok?.id_token).split(".")[1], "base64url").toString()); } catch {}
  const aud = Array.isArray(c?.aud) ? c.aud : [c?.aud];
  if (!c || !P.iss.includes(c.iss) || !aud.includes(P.id()) || c.exp * 1000 < Date.now() || (c.nonce && c.nonce !== nonce) || !c.sub) return back(req, "#/vhod?err=token", [clear]);
  const email = String(c.email || "").toLowerCase();
  const verified = c.email_verified === true || c.email_verified === "true";
  // името от Apple идва само при първия вход, в полето user
  let appleName = "";
  try { const au = JSON.parse(q.get("user") || "null"); appleName = [au?.name?.firstName, au?.name?.lastName].filter(Boolean).join(" "); } catch {}
  const pkey = (name === "google" ? "g/" : "a/") + sha(c.sub);
  let id = await store.get(pkey);
  let byEmail = false;
  if (!id && email && verified) { id = await store.get("e/" + sha(email)); byEmail = !!id; } // съществуващ профил със същия потвърден имейл
  let u = id ? await store.get("u/" + id, { type: "json" }) : null;
  if (u && byEmail && !u.verified) { u.pw = null; u.gen = (u.gen || 0) + 1; } // имейлът не е бил потвърден – паролата и старите сесии отпадат (защита от чужда регистрация с този имейл)
  if (!u) {
    if (!email || !verified) return back(req, "#/vhod?err=email", [clear]);
    id = randomBytes(12).toString("hex");
    u = { id, email, pw: null, createdAt: new Date().toISOString(), refs: [], favs: [], consentAt: new Date().toISOString(), name: clean(c.name || appleName, 80) };
    await store.set("e/" + sha(email), id);
  }
  u[name] = sha(c.sub);
  u.verified = true;
  if (!u.name && (c.name || appleName)) u.name = clean(c.name || appleName, 80);
  await store.setJSON("u/" + u.id, u);
  await store.set(pkey, u.id);
  return back(req, "#/profil?via=" + name, [clear, await newSession(store, u.id, u.gen || 0)]);
}

const handler = async (req, context) => {
  const store = accStore();
  const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
  const m = new URL(req.url).pathname.match(/^\/api\/account\/(google|apple)(?:\/(callback))?\/?$/);
  if (m) return oauth(req, store, m[1], m[2] || "start");
  if (req.method === "GET") {
    const cur = await currentUser(store, req);
    if (!cur) return json({ user: null, providers: providers(), mail: mailEnabled() });
    return json({ user: publicUser(cur.u), orders: await ordersOf(cur.u), mail: mailEnabled(), providers: providers() });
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
    const cookie = await newSession(store, id, 0);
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
    return json({ ok: true, user: publicUser(u), orders: await ordersOf(u) }, 200, { "set-cookie": await newSession(store, u.id, u.gen || 0) });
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
    u.verified = true; u.gen = (u.gen || 0) + 1;
    await store.setJSON("u/" + u.id, u);
    await store.delete("r/" + sha(token));
    return json({ ok: true, user: publicUser(u), orders: await ordersOf(u) }, 200, { "set-cookie": await newSession(store, u.id, u.gen || 0) });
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
    if (u.pw && !(await pwOk(String(b.current || ""), u.pw))) { await fail(store, "em:" + u.email); return json({ error: "Текущата парола е грешна." }, 401); }
    if (pwWeak(b.password)) return json({ error: "Новата парола трябва да е поне 8 знака." }, 400);
    u.pw = await hashPw(b.password);
    u.gen = (u.gen || 0) + 1;
    await store.setJSON("u/" + u.id, u);
    await store.delete(cur.skey);
    return json({ ok: true, user: publicUser(u) }, 200, { "set-cookie": await newSession(store, u.id, u.gen) });
  }
  if (action === "delete") {
    if (u.pw ? !(await pwOk(String(b.password || ""), u.pw)) : String(b.confirm || "").trim().toUpperCase() !== "ИЗТРИЙ") { await fail(store, "em:" + u.email); return json({ error: u.pw ? "Грешна парола." : "Напиши ИЗТРИЙ за потвърждение." }, 401); }
    await store.delete("u/" + u.id);
    if (u.google) await store.delete("g/" + u.google);
    if (u.apple) await store.delete("a/" + u.apple);
    await store.delete("e/" + sha(u.email));
    await store.delete(cur.skey);
    return json({ ok: true }, 200, { "set-cookie": setCookie("", 0) });
  }
  return json({ error: "unknown_action" }, 400);
};

export default withAlert("account", handler);
export const config = { path: ["/api/account", "/api/account/*"] };
