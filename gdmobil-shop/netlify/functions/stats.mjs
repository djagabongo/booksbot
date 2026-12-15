// GDMobil – собствена анонимна статистика: кои модели се разглеждат и какво търсят клиентите
// (включително търсения без резултат – „Търсени, но ги няма“). Пазят се само общи бройки по дни,
// без IP адреси, бисквитки или друга лична информация. Данните се трият след 120 дни.
import { getStore } from "@netlify/blobs";
import { adminAuth } from "../lib/auth.mjs";
import { withAlert } from "../lib/alert.mjs";

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const SLUG_RX = /^[a-z0-9][a-z0-9-]{1,160}$/;
const MAX_KEYS = 3000;
const hits = new Map();
const limited = (ip) => {
  const now = Date.now(), list = (hits.get(ip) || []).filter((t) => now - t < 600_000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 120;
};
export const sofiaDay = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia" }).format(d);
const statsStore = () => getStore({ name: "gdmobil-stats", consistency: "strong" });

/** Нормализира търсене; връща "" за неща, които приличат на лични данни (имейл, телефон, номер на заявка). */
export function cleanQuery(q) {
  const t = String(q || "").toLowerCase().replace(/[\u0000-\u001f<>"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (t.length < 2 || /@|\d{6,}|(gd|r|z|w)-\d{6}/i.test(t.replace(/\s/g, ""))) return "";
  return t;
}
const bump = (m, k) => { if (k in m || Object.keys(m).length < MAX_KEYS) m[k] = (m[k] || 0) + 1; };

/** Обобщение за последните N дни: { views, searches, zero } като [ключ, брой], подредени. */
export async function statsSummary(days = 7, endDay = sofiaDay()) {
  const store = statsStore(), v = {}, s = {}, z = {};
  const end = Date.parse(endDay + "T12:00:00Z");
  for (let i = 0; i < days; i++) {
    const d = await store.get("d/" + sofiaDay(new Date(end - i * 864e5)), { type: "json" }).catch(() => null);
    if (!d) continue;
    for (const [k, n] of Object.entries(d.v || {})) v[k] = (v[k] || 0) + n;
    for (const [k, n] of Object.entries(d.s || {})) s[k] = (s[k] || 0) + n;
    for (const [k, n] of Object.entries(d.z || {})) z[k] = (z[k] || 0) + n;
  }
  const top = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n);
  return { days, views: top(v, 50), searches: top(s, 50), zero: top(z, 50) };
}

const handler = async (req, context) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const deny = await adminAuth(req, context); if (deny) return deny;
    const days = Math.max(1, Math.min(90, parseInt(url.searchParams.get("days")) || 7));
    return json(await statsSummary(days));
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
  if (limited(ip)) return json({ ok: true }); // тихо – не е грешка за посетителя
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return json({ error: "bad_request" }, 400);
  const store = statsStore(), key = "d/" + sofiaDay();
  const d = (await store.get(key, { type: "json" }).catch(() => null)) || { v: {}, s: {}, z: {} };
  if (b.e === "view" && SLUG_RX.test(String(b.s || ""))) bump(d.v, b.s);
  else if (b.e === "search") {
    const q = cleanQuery(b.q);
    if (!q) return json({ ok: true });
    bump(d.s, q);
    if (Number(b.n) === 0) bump(d.z, q);
  } else return json({ error: "bad_request" }, 400);
  await store.setJSON(key, d);
  return json({ ok: true });
};

/** Изтрива дните по-стари от 120 дни (вика се от сутрешния отчет). */
export async function cleanupStats() {
  const store = statsStore(), limit = sofiaDay(new Date(Date.now() - 120 * 864e5));
  const { blobs } = await store.list({ prefix: "d/" });
  for (const x of blobs) if (x.key.slice(2) < limit) await store.delete(x.key);
}

export const config = { path: "/api/stats" };

export default withAlert("stats", handler);
