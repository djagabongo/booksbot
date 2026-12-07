// GDMobil – сутрешен отчет в Telegram (всеки ден около 8:05 българско време).
// Вчерашният оборот, чакащите заявки, днешните часове в сервиза и продуктите „по заявка“ от админ панела.
// Изчиства и изтеклите бутони на бота (tgact/).
import { getStore } from "@netlify/blobs";
import { notify, tgOn } from "../lib/telegram.mjs";
import { sofiaDay, periodReport, pendingReport, appointmentsReport, loadBase, loadOverrides } from "../lib/shopbot.mjs";

export async function morningReport(site, { force = false } = {}) {
  if (!tgOn()) return { skipped: "telegram" };
  const store = getStore({ name: "gdmobil-orders", consistency: "strong" });
  const today = sofiaDay(new Date()), key = "morning/" + today;
  if (!force && (await store.get(key))) return { skipped: "sent" };
  const y = sofiaDay(new Date(Date.now() - 864e5));
  const index = (await store.get("index", { type: "json" })) || [];
  const parts = [`☀️ Добро утро! Отчет за ${today.slice(8)}.${today.slice(5, 7)}`];
  parts.push(periodReport(index, y, y, "Вчера").replace(/^📊 /, "📊 "));
  const p = pendingReport(index);
  parts.push(p.refs.length ? p.text.split("\n").filter((l) => l.trim() && !/^(🛒|🔧|✉️|↩️)\s|^…$/.test(l)).join("\n").trim() + "\n(подробно: /pending)" : p.text);
  parts.push(await appointmentsReport(store, [today]));
  try {
    const [base, o] = await Promise.all([loadBase(site), loadOverrides()]);
    const manual = new Set(Object.entries(o.stock || {}).filter(([, v]) => v === 0).map(([id]) => id));
    const names = new Map();
    for (const r of base.rows || []) if (manual.has(String(r.id)) && !(o.hidden || []).includes(r.s) && !(o.deleted || []).includes(r.s)) names.set(r.g || r.s, r.t.replace(/\s+\d+\s*[GT]B.*$/i, ""));
    if (names.size) parts.push(`⏳ По заявка (зададени от теб): ${names.size}\n${[...names.values()].slice(0, 8).map((n) => "• " + n).join("\n")}${names.size > 8 ? "\n…" : ""}\nВърни в наличност с /stock модел`);
  } catch (e) { console.log("morning stock", String(e).slice(0, 200)); }
  const ok = await notify(parts.join("\n\n"));
  if (ok) await store.set(key, "1");
  // изтекли бутони
  try {
    const { blobs } = await store.list({ prefix: "tgact/" });
    for (const b of blobs) { const a = await store.get(b.key, { type: "json" }); if (!a || Date.now() - Date.parse(a.at) > 2 * 864e5) await store.delete(b.key); }
  } catch {}
  return { ok };
}

export default async () => {
  const site = (process.env.URL || "https://gdmobil.bg").replace(/\/$/, "");
  console.log("morning", JSON.stringify(await morningReport(site)));
};

// 6:05 UTC = 8:05 зимно / 9:05 лятно българско време
export const config = { schedule: "5 6 * * *" };
