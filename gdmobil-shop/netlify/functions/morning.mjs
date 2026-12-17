// GDMobil – сутрешен отчет в Telegram (всеки ден около 8:05 българско време).
// Вчерашният оборот, чакащите заявки, днешните часове в сервиза и продуктите „по заявка“ от админ панела.
// Изчиства и изтеклите бутони на бота (tgact/).
import { getStore } from "@netlify/blobs";
import { notify, tgOn } from "../lib/telegram.mjs";
import { startAgent } from "../lib/agentstart.mjs";
import { statsSummary, cleanupStats } from "./stats.mjs";
import { sofiaDay, periodReport, pendingReport, appointmentsReport, loadBase, loadOverrides, compareReport, staleRepairs } from "../lib/shopbot.mjs";
import { withAlert } from "../lib/alert.mjs";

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
  // ремонти, които стоят
  let stale = [];
  try { stale = await staleRepairs(store, index); } catch {}
  const SL = { ready: "готов за вземане", diagnostics: "в диагностика", quote: "чака отговор на оферта" };
  if (stale.length) parts.push(`🐢 Ремонти, които стоят (${stale.length}):\n${stale.slice(0, 10).map((x) => `• ${x.ref} · ${x.name} · ${x.phone}${x.device ? " · " + x.device : ""} – ${SL[x.status]} от ${x.days} дни`).join("\n")}`);
  try {
    const [base, o] = await Promise.all([loadBase(site), loadOverrides()]);
    const manual = new Set(Object.entries(o.stock || {}).filter(([, v]) => v === 0).map(([id]) => id));
    const names = new Map();
    for (const r of base.rows || []) if (manual.has(String(r.id)) && !(o.hidden || []).includes(r.s) && !(o.deleted || []).includes(r.s)) names.set(r.g || r.s, r.t.replace(/\s+\d+\s*[GT]B.*$/i, ""));
    if (names.size) parts.push(`⏳ По заявка (зададени от теб): ${names.size}\n${[...names.values()].slice(0, 8).map((n) => "• " + n).join("\n")}${names.size > 8 ? "\n…" : ""}\nВърни в наличност с /stock модел`);
  } catch (e) { console.log("morning stock", String(e).slice(0, 200)); }
  const staleKb = [];
  for (let i = 0; i < Math.min(stale.length, 6); i += 3) staleKb.push(stale.slice(i, i + 3).map((x) => ({ text: x.ref, callback_data: "o|" + x.ref })));
  const ok = await notify(parts.join("\n\n"), staleKb);
  if (ok) await store.set(key, "1");
  // седмичен (понеделник) и месечен (1-во число) отчет със сравнение
  const D = (n) => sofiaDay(new Date(Date.now() - n * 864e5));
  const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", weekday: "short" }).format(new Date());
  if (weekday === "Mon" || force) {
    await notify(compareReport(index, `Миналата седмица (${D(7).slice(8)}.${D(7).slice(5, 7)} – ${D(1).slice(8)}.${D(1).slice(5, 7)})`, D(7), D(1), D(14), D(8), "Седмицата преди това"));
    try { await notify(await weeklyInterest(site, store, index, force ? today : D(1))); } catch (e) { console.log("weekly interest", String(e).slice(0, 200)); }
  }
  if (today.endsWith("-01") || force) {
    const end = D(1), start = end.slice(0, 8) + "01";
    const pEnd = sofiaDay(new Date(Date.parse(start + "T12:00:00Z") - 864e5)), pStart = pEnd.slice(0, 8) + "01";
    const M = ["", "януари", "февруари", "март", "април", "май", "юни", "юли", "август", "септември", "октомври", "ноември", "декември"];
    await notify(compareReport(index, force && !today.endsWith("-01") ? `Този месец до ${end.slice(8)}.${end.slice(5, 7)} (проба)` : `Месец ${M[Number(end.slice(5, 7))]} ${end.slice(0, 4)}`, start, end, pStart, pEnd, `${M[Number(pEnd.slice(5, 7))][0].toUpperCase() + M[Number(pEnd.slice(5, 7))].slice(1)}`));
  }
  // AI агенти в понеделник: анализ на седмицата и публикации (изключват се от /agents в бота)
  if (weekday === "Mon" && !force) await startAgent({ task: "weekly" });
  // 1-во число: AI подготвя месечния бюлетин – тръгва към абонатите само след одобрение в Telegram
  if (today.endsWith("-01") && !force) await startAgent({ task: "newsletter", auto: true });
  try { // броячите на AI агентите
    for (const b of (await store.list({ prefix: "agent/count/" })).blobs) if (b.key.slice(12) < D(10)) await store.delete(b.key);
  } catch {}
  // разговорите от чата на сайта се пазят до 30 дни
  try {
    const chat = getStore({ name: "gdmobil-chatlog", consistency: "strong" });
    for (const pre of ["live/", "tgmsg/"]) {
      const { blobs } = await chat.list({ prefix: pre });
      for (const b of blobs) { const c = await chat.get(b.key, { type: "json" }); if (!c || Date.now() - Date.parse(c.at) > 30 * 864e5) await chat.delete(b.key); }
    }
  } catch {}
  try { await cleanupStats(); } catch {}
  // изтекли бутони
  try {
    const { blobs } = await store.list({ prefix: "tgact/" });
    for (const b of blobs) { const a = await store.get(b.key, { type: "json" }); if (!a || Date.now() - Date.parse(a.at) > 2 * 864e5) await store.delete(b.key); }
  } catch {}
  return { ok };
}

/** Седмичен отчет „какво интересува клиентите“: най-гледани модели, търсения (и без резултат), приключени ремонти. */
export async function weeklyInterest(site, store, index, endDay) {
  const st = await statsSummary(7, endDay);
  const [base, o] = await Promise.all([loadBase(site), loadOverrides()]);
  const names = new Map();
  for (const r of base.rows || []) if (!names.has(r.s)) names.set(r.s, r.t.replace(/\s+\d+\s*[GT]B.*$/i, ""));
  for (const [slug, e] of Object.entries(o.edits || {})) if (e && e.n) names.set(slug, e.n);
  // ремонти, завършени през последните 7 дни
  const from = Date.now() - 7 * 864e5;
  let done = 0, ready = 0;
  for (const x of index.slice(0, 600)) {
    if (x.type !== "repair" || !["done", "ready"].includes(x.status)) continue;
    const r = await store.get("o/" + x.ref, { type: "json" }).catch(() => null);
    const h = [...(r?.history || [])].reverse().find((y) => y.status === x.status);
    if (h && Date.parse(h.at) >= from) x.status === "done" ? done++ : ready++;
  }
  const line = (a, f) => a.map(([k, n], i) => `${i + 1}. ${f(k)} – ${n}`).join("\n");
  const parts = ["🔎 Какво интересуваше клиентите (последните 7 дни)"];
  parts.push(st.views.length ? `👀 Най-разглеждани модели:\n${line(st.views.slice(0, 8), (k) => names.get(k) || k)}` : "👀 Още няма данни за разглежданията.");
  if (st.searches.length) parts.push(`🔍 Най-търсено в сайта:\n${line(st.searches.slice(0, 8), (k) => `„${k}“`)}`);
  parts.push(st.zero.length ? `❗ Търсени, но ги няма (0 резултата):\n${line(st.zero.slice(0, 10), (k) => `„${k}“`)}\nПомисли дали да ги заредиш или да добавиш думата в описанието.` : "✅ Няма търсения без резултат.");
  parts.push(`🔧 Ремонти: завършени ${done}, готови за вземане ${ready}.`);
  parts.push("Подробно: админ панел → Статистика.");
  return parts.join("\n\n");
}

const handler = async () => {
  const site = (process.env.URL || "https://gdmobil.bg").replace(/\/$/, "");
  console.log("morning", JSON.stringify(await morningReport(site)));
};

// 6:05 UTC = 8:05 зимно / 9:05 лятно българско време
export const config = { schedule: "5 6 * * *" };

export default withAlert("morning", handler);
