// GDMobil – настройки от админ панела (цени, намаления, етикети, контакти, отзиви, статистика).
// Съхраняват се в Netlify Blobs. Четенето е публично, записът изисква паролата
// от променливата на средата ADMIN_PASSWORD (Netlify → Site configuration → Environment variables).
import { getStore } from "@netlify/blobs";
import { adminAuth } from "../lib/auth.mjs";
import { applyEntry } from "../lib/shopbot.mjs";
import { createHash, timingSafeEqual } from "node:crypto";
import { withAlert } from "../lib/alert.mjs";

const KEY = "overrides";
const MAX_BYTES = 1_000_000;

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", ...headers },
  });

function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD || "";
  if (real.length < 8) return false;
  const a = createHash("sha256").update(String(given || "")).digest();
  const b = createHash("sha256").update(real).digest();
  return timingSafeEqual(a, b);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const handler = async (req, context) => {
  const store = getStore({ name: "gdmobil-settings", consistency: "strong" });
  const url = new URL(req.url);

  if (req.method === "GET") {
    let data;
    try { data = await store.get(KEY, { type: "json" }); }
    catch { await wait(250); try { data = await store.get(KEY, { type: "json" }); } catch { return json({ error: "unavailable" }, 503, { "cache-control": "no-store", "retry-after": "2" }); } }
    data ||= {};
    if (req.headers.has("x-admin-password")) {
      const deny = await adminAuth(req, context); if (deny) return deny;
      return json(data, 200, { "cache-control": "no-store" });
    }
    delete data.promos; // промо кодовете не се показват публично – проверяват се в /api/orders?promo=
    delete data.chat; // указанията за чат асистента се ползват само от сървъра
    // без кеш – изтриване, скриване и нови цени се виждат веднага след „Запази“
    return json(data, 200, { "cache-control": "no-store" });
  }

  if (req.method === "POST") {
    if ((process.env.ADMIN_PASSWORD || "").length < 8) return json({ error: "not_configured" }, 503);
    const deny = await adminAuth(req, context); if (deny) return deny; // с заключване след 5 грешни опита
    if (url.searchParams.has("check")) return json({ ok: true });

    const text = await req.text();
    if (text.length > MAX_BYTES) return json({ error: "too_large" }, 413);
    let data;
    try { data = JSON.parse(text); } catch { return json({ error: "bad_json" }, 400); }
    if (!data || typeof data !== "object" || Array.isArray(data)) return json({ error: "bad_json" }, 400);

    // промени от Telegram бота след зареждането на админ панела не се губят при „Запази“
    const base = req.headers.get("x-base") || "";
    let applied = [];
    if (/^\d{4}-\d{2}-\d{2}T/.test(base)) {
      try { applied = ((await store.get("botlog", { type: "json" })) || []).filter((e) => e.at > base); } catch {}
      applied.forEach((e) => applyEntry(data, e));
    }
    data._savedAt = new Date().toISOString();
    await store.setJSON(KEY, data);
    await store.setJSON(`history/${data._savedAt}`, data); // история на промените
    return json({ ok: true, savedAt: data._savedAt, applied }, 200, { "cache-control": "no-store" });
  }

  return json({ error: "method_not_allowed" }, 405, { allow: "GET, POST" });
};

export const config = { path: "/api/settings" };

export default withAlert("settings", handler);
