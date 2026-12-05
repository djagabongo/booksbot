// GDMobil – проверка на паролата за админ панела (ADMIN_PASSWORD) със заключване:
// след MAX_FAILS грешни опита от един IP адрес в рамките на 15 минути входът се заключва за 15 минути.
// Опитите се пазят в Netlify Blobs („gdmobil-security“) като отпечатък на IP адреса, не като самия адрес.
import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";

const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

export function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD || "";
  if (real.length < 8) return false;
  const a = createHash("sha256").update(String(given || "")).digest();
  const b = createHash("sha256").update(real).digest();
  return timingSafeEqual(a, b);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (d, s) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const ipOf = (req, context) => context?.ip || req.headers.get("x-nf-client-connection-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
const keyOf = (ip) => "fail/" + createHash("sha256").update("gdm:" + ip).digest("hex").slice(0, 32);

async function notifyLock(ip) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return;
  const text = `⚠️ GDMobil: входът в админ панела е заключен за 15 минути след ${MAX_FAILS} грешни пароли (IP ${ip}). Ако не си бил ти, смени ADMIN_PASSWORD в Netlify.`;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chat, text }), signal: AbortSignal.timeout(5000),
  }).catch(() => {});
}

/** Проверява x-admin-password. Връща null при вярна парола, иначе готов отговор (401 или 429). */
export async function adminAuth(req, context) {
  const store = getStore({ name: "gdmobil-security", consistency: "strong" });
  const ip = ipOf(req, context), key = keyOf(ip), now = Date.now();
  let rec = null;
  try { rec = await store.get(key, { type: "json" }); } catch {}
  if (rec && rec.until > now) {
    return json({ error: "locked", retryAfter: Math.ceil((rec.until - now) / 1000) }, 429);
  }
  if (passwordOk(req.headers.get("x-admin-password"))) {
    if (rec) await store.delete(key).catch(() => {});
    return null;
  }
  const fresh = rec && now - rec.first < WINDOW_MS;
  const n = (fresh ? rec.n : 0) + 1;
  const until = n >= MAX_FAILS ? now + LOCK_MS : 0;
  await store.setJSON(key, { n, first: fresh ? rec.first : now, until }).catch(() => {});
  if (until) await notifyLock(ip);
  await wait(900); // забавяне срещу налучкване
  return until ? json({ error: "locked", retryAfter: LOCK_MS / 1000 }, 429) : json({ error: "unauthorized", left: MAX_FAILS - n }, 401);
}
