// GDMobil – ежедневна задача (Netlify Scheduled Function, всеки ден в 17:05 българско време).
// 0) Записва цените за деня (история за правилото „най-ниска цена през последните 30 дни“).
// 1) Напомня по имейл за утрешните часове в сервиза.
// 2) Пише на абонатите от „Кажи ми при намаление“, ако цената е паднала, и ги изтрива от списъка.
// 3) Еднократно напомняне за незавършена поръчка (само ако клиентът го е поискал в поръчката); после записът се изтрива.
// 4) Еднократно писмо 7–14 дни след завършен ремонт: „Всичко наред ли е?“ + връзка за отзив в Google
//    (изключва се от админ панела → Отзиви; не се праща на отписани имейли).
// Работи само ако са зададени BREVO_API_KEY и MAIL_FROM (виж netlify/lib/mail.mjs).
import { getStore } from "@netlify/blobs";
import { sendMail, mailEnabled, layout, rows, itemsTable, storeInfo, siteUrl, eur, when } from "../lib/mail.mjs";
import { snapshotPrices } from "../lib/prices.mjs";
import { notify } from "../lib/telegram.mjs";
import { startAgent, agentsOn } from "../lib/agentstart.mjs";
import { withAlert } from "../lib/alert.mjs";

const sofiaDay = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia" }).format(d); // YYYY-MM-DD


/** Писмото за незавършена поръчка. extra = { intro, picks: [{ name, url, img, price }] } от AI агента (по желание). */
export async function sendCartMail(x, S, site, extra = {}) {
  const total = Math.round(x.items.reduce((a, i) => a + (Number(i.price) || 0) * i.qty, 0) * 100) / 100;
  const e = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const picks = (extra.picks || []).slice(0, 2);
  const more = picks.length ? `<p style="font-size:14px;margin:18px 0 8px"><b>Може да ти потрябва и:</b></p>` + picks.map((p) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px"><tr>
${p.img ? `<td width="72" valign="middle"><img src="${e(p.img)}" width="64" height="64" alt="" style="width:64px;height:64px;object-fit:contain;border-radius:10px;background:#f4f2ee"></td>` : ""}
<td valign="middle" style="font-size:14px;line-height:1.4"><a href="${e(p.url)}" style="color:#0f0f12;font-weight:700;text-decoration:none">${e(p.name)}</a><br><span style="color:#ff5a1f;font-weight:700">${p.from ? "от " : ""}${eur(p.price)}</span></td></tr></table>`).join("") : "";
  return sendMail({
    to: x.email, replyTo: S.email, subject: "Поръчката ти в GDMobil не е завършена",
    html: layout(S, {
      title: "Забрави ли нещо?", kicker: "Твоята количка",
      intro: (extra.intro ? e(extra.intro) + " " : "Започна поръчка в GDMobil, но не я изпрати. ") + "Продуктите са по-долу – цените и наличността се потвърждават от магазина при поръчка. Ако имаш въпрос, обади се или отговори на това писмо.",
      body: itemsTable(x.items, total) + `<p style="font-size:13.5px;margin:0 0 6px">${x.items.filter((i) => i.slug).slice(0, 5).map((i) => `<a href="${site}/p/${i.slug}/" style="color:#ff5a1f">${e(i.name)}</a>`).join(" · ")}</p>` + more,
      button: { text: "Към количката", url: `${site}/#cart` },
      footer: `Получаваш това писмо еднократно, защото го поиска при поръчката. Имейлът ти е изтрит от този списък. <a href="${site}/unsubscribe/?email=${encodeURIComponent(x.email)}" style="color:#777">Отписване от всички известия</a>`,
    }),
  });
}

export async function runDaily() {
  const report = { reminders: 0, priceAlerts: 0, carts: 0, cartsExpired: 0, followups: 0, skipped: !mailEnabled(), low30: 0 };
  const S = await storeInfo(), site = siteUrl(S);
  // ---------- 0) история на цените (за „най-ниска цена за 30 дни“) – винаги ----------
  try { report.low30 = await snapshotPrices(site); } catch (e) { report.priceError = String(e).slice(0, 120); }
  const store = getStore({ name: "gdmobil-orders", consistency: "strong" });
  // ---------- 5) седмично напомняне за непроверени цени (Telegram) ----------
  try { report.staleNotice = await staleNotice(store, site); } catch (e) { report.staleError = String(e).slice(0, 120); }
  // ---------- снимките от trade-in заявките се пазят 60 дни ----------
  try {
    const { blobs } = await store.list({ prefix: "tp/" });
    for (const b of blobs) {
      const m = b.key.match(/^tp\/Z-(\d\d)(\d\d)(\d\d)-/);
      if (m && Date.now() - Date.parse(`20${m[1]}-${m[2]}-${m[3]}T00:00:00Z`) > 60 * 864e5) await store.delete(b.key);
    }
  } catch {}
  // ---------- 3) незавършени поръчки ----------
  // Записите по-стари от 7 дни се изтриват винаги (и без имейли); иначе – напомняне след поне 2 часа.
  try {
    const { blobs: carts } = await store.list({ prefix: "cart/" });
    for (const c of carts) {
      const x = await store.get(c.key, { type: "json" });
      const age = x?.at ? Date.now() - Date.parse(x.at) : Infinity;
      if (!x || !(age < 7 * 864e5)) { await store.delete(c.key); report.cartsExpired++; continue; }
      if (!mailEnabled() || age < 2 * 3600e3 || !x.email || !x.items?.length) continue;
      // AI агентът пише лично писмо (с подходящи аксесоари); ако не стане до ден – обикновеното писмо
      if (agentsOn() && !x.ai) {
        x.ai = new Date().toISOString(); await store.setJSON(c.key, x);
        if (await startAgent({ task: "cart_mail", cid: c.key.slice(5) })) { report.cartsAi = (report.cartsAi || 0) + 1; continue; }
      }
      if (x.ai && Date.now() - Date.parse(x.ai) < 20 * 3600e3) continue;
      const ok = await sendCartMail(x, S, site);
      if (ok) { await store.delete(c.key); report.carts++; }
    }
  } catch (e) { report.cartError = String(e).slice(0, 120); }
  if (!mailEnabled()) return report;

  // ---------- 1) напомняния за утре ----------
  const tomorrow = sofiaDay(new Date(Date.now() + 24 * 3600 * 1000));
  const { blobs: slots } = await store.list({ prefix: "slot/" + tomorrow });
  for (const s of slots) {
    const ref = (await store.get(s.key, { type: "json" }))?.ref;
    const o = ref && (await store.get("o/" + ref, { type: "json" }));
    if (!o || !o.customer?.email || o.reminded || ["cancelled", "done"].includes(o.status)) continue;
    const ok = await sendMail({
      to: { email: o.customer.email, name: o.customer.name }, replyTo: S.email,
      subject: `Напомняне: утре в ${o.appointment.slice(11)} ч. в сервиза на GDMobil`,
      html: layout(S, {
        title: "Очакваме те утре", kicker: `Сервиз · утре в ${o.appointment.slice(11)} ч.`, intro: `Напомняме за часа ти в сервиза. Ако не можеш да дойдеш, обади се на ${S.phone}, за да го преместим.`,
        body: rows([["Час", when(o.appointment)], ["Устройство", o.device], ["Адрес", S.address], ["Номер", o.ref]]),
        button: { text: "Упътване", url: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("GDMobil " + S.address) },
      }),
    });
    if (ok) { o.reminded = new Date().toISOString(); await store.setJSON("o/" + ref, o); report.reminders++; }
  }

  // ---------- 2) известия при намаление ----------
  const { blobs: watches } = await store.list({ prefix: "watch/" });
  if (watches.length) {
    let base = null;
    try { base = await (await fetch(site + "/feeds/base.json")).json(); } catch {}
    let o = {};
    try { o = (await getStore({ name: "gdmobil-settings" }).get("overrides", { type: "json" })) || {}; } catch {}
    const byId = new Map((base?.rows || []).map((r) => [String(r.id), r]));
    const prices = o.prices || {}, sale = o.labels?.sale || {}, hidden = new Set(o.hidden || []);
    const now = (w) => {
      const r = byId.get(String(w.id)) || (base?.rows || []).find((x) => x.s === w.slug);
      if (!r || hidden.has(r.s)) return null;
      const p = prices[r.id] != null && prices[r.id] !== "" ? Number(prices[r.id]) : r.p;
      const pct = sale[r.id] ?? sale[r.s];
      return pct > 0 && pct < 100 ? Math.round(p * (100 - pct)) / 100 : p;
    };
    for (const b of watches) {
      const w = await store.get(b.key, { type: "json" });
      const price = w && now(w);
      if (!w || price == null || !(w.price > 0) || price >= w.price - 0.009) continue;
      const ok = await sendMail({
        to: w.email, replyTo: S.email, subject: `Намаление: ${w.name} – вече ${eur(price)}`,
        html: layout(S, {
          title: "Цената падна!", kicker: "Известие за цена", intro: `Продуктът, който следиш, вече е по-евтин.`,
          body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#111113" style="background:#111113;background-image:radial-gradient(90% 140% at 100% 0%,rgba(255,90,31,.5) 0%,rgba(255,90,31,0) 60%);border-radius:20px;margin:0 0 16px"><tr>
<td style="padding:22px 24px;font-family:'Onest',Helvetica,Arial,sans-serif"><div style="font-size:11.5px;letter-spacing:.1em;text-transform:uppercase;color:#ffb48f;font-weight:700">Сега</div><div style="font-family:'Unbounded',Helvetica,Arial,sans-serif;font-size:32px;font-weight:700;color:#ffffff;line-height:1.15">${eur(price)}</div><div style="font-size:14px;color:#a29e97;text-decoration:line-through">${eur(w.price)}</div></td>
<td align="right" valign="middle" style="padding:22px 24px"><span style="display:inline-block;padding:8px 14px;border-radius:999px;background:#ff5a1f;background-image:linear-gradient(135deg,#ff3d1f,#ff8a3d);font-family:'Onest',Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;color:#ffffff">−${Math.round((1 - price / w.price) * 100)}%</span></td></tr></table>`
            + rows([["Продукт", w.name], w.variant && ["Вариант", w.variant]]),
          button: { text: "Виж продукта", url: `${site}/p/${w.slug}/${w.id ? "?v=" + w.id : ""}` },
          footer: `Получаваш това писмо, защото поиска известие при намаление. Имейлът ти вече е изтрит от списъка. <a href="${site}/unsubscribe/?email=${encodeURIComponent(w.email)}" style="color:#777">Отписване от всички известия</a>`,
        }),
      });
      if (ok) { await store.delete(b.key); report.priceAlerts++; }
    }
  }

  // ---------- 4) писмо след ремонт ----------
  try { report.followups = await repairFollowups(store, S); } catch (e) { report.followupError = String(e).slice(0, 120); }
  return report;
}

// 5) Всеки понеделник: Telegram напомняне, ако има телефони/таблети с непроверени цени над 14 дни.
//    Проверката се отбелязва в админ панела (промяна на цена/наличност или „✓ Цените са актуални“).
export async function staleNotice(store, site, now = new Date()) {
  const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", weekday: "short" }).format(now);
  if (weekday !== "Mon") return 0;
  const key = "stalecheck/" + sofiaDay(now);
  if (await store.get(key)) return 0; // вече е пратено днес
  let o = {};
  try { o = (await getStore({ name: "gdmobil-settings" }).get("overrides", { type: "json" })) || {}; } catch {}
  const base = await (await fetch(site + "/feeds/base.json", { signal: AbortSignal.timeout(15000) })).json();
  const off = new Set([...(o.hidden || []), ...(o.deleted || [])]), checked = o.checked || {};
  const names = new Map();
  for (const r of base.rows || []) {
    if ((r.c !== "phones" && r.c !== "tablets") || off.has(r.s) || names.has(r.s)) continue;
    const at = Date.parse(checked[r.s] || "2026-12-07");
    if (now - at > 14 * 864e5) names.set(r.s, String(r.t || r.s).replace(/\s+\d+\s*[GT]B.*$/i, ""));
  }
  await store.setJSON(key, { n: names.size });
  if (!names.size) return 0;
  const list = [...names.values()].slice(0, 8).map((n) => "• " + n).join("\n");
  await notifyTelegram(`🏷️ GDMobil: ${names.size} телефона/таблета с цени, непроверени над 14 дни.\n${list}${names.size > 8 ? "\n…" : ""}\n\nАдмин → Табло → „Цени и наличност“: ${site}/admin.html`);
  return names.size;
}

const notifyTelegram = (text) => notify(text);

// Ремонти със статус „Завършен“ отпреди 7–14 дни, с имейл, без изпратено писмо и без отписване.
export async function repairFollowups(store, S, now = Date.now()) {
  let ov = {};
  try { ov = (await getStore({ name: "gdmobil-settings" }).get("overrides", { type: "json" })) || {}; } catch {}
  const R = ov.reviews || {};
  if (R.followup === false) return 0;
  const review = /^https:\/\/[^\s"<>]+$/.test(R.writeUrl || "") ? R.writeUrl : "https://g.page/r/CebpscEiju0iEBM/review"; // по подразбиране: Google Business Profile
  const index = (await store.get("index", { type: "json" })) || [];
  let sent = 0;
  for (const x of index.slice(0, 1500)) {
    if (x.type !== "repair" || x.status !== "done") continue;
    const o = await store.get("o/" + x.ref, { type: "json" });
    if (!o || o.status !== "done" || o.followup || !o.customer?.email) continue;
    const doneAt = Date.parse([...(o.history || [])].reverse().find((h) => h.status === "done")?.at || "");
    const age = now - doneAt;
    if (!(age >= 7 * 864e5)) continue;
    if (age > 14 * 864e5) { o.followup = "skipped"; await store.setJSON("o/" + x.ref, o); continue; } // твърде старо – не пращаме
    const email = String(o.customer.email).toLowerCase();
    if (await store.get("nomail/" + email)) { o.followup = "optout"; await store.setJSON("o/" + x.ref, o); continue; }
    const first = String(o.customer.name || "").split(" ")[0];
    const ok = await sendMail({
      to: { email, name: o.customer.name }, replyTo: S.email,
      subject: "Как е устройството след ремонта?",
      html: layout(S, {
        title: `${first ? first + ", в" : "В"}сичко наред ли е?`, kicker: `След ремонта · ${o.ref}`,
        intro: `Преди около седмица завършихме ремонта${o.device ? " на " + String(o.device).replace(/[&<>"]/g, "") : ""} (заявка ${o.ref}). Надяваме се всичко да работи както трябва. Ако забележиш проблем, отговори на това писмо или се обади на ${S.phone} – ще го прегледаме.`
          + (review ? " Ако си доволен, ще се радваме на кратък отзив в Google – помага на други хора да ни намерят." : ""),
        button: review ? { text: "Остави отзив в Google", url: review } : null,
        footer: `Получаваш това писмо еднократно, след ремонта по заявка ${o.ref}. <a href="${siteUrl(S)}/unsubscribe/?email=${encodeURIComponent(email)}" style="color:#777">Не искам повече писма от GDMobil</a>`,
      }),
    });
    if (ok) { o.followup = new Date().toISOString(); await store.setJSON("o/" + x.ref, o); sent++; }
  }
  return sent;
}

const handler = async () => {
  const report = await runDaily();
  console.log("daily", JSON.stringify(report));
};

// 15:05 UTC = 17:05 зимно / 18:05 лятно българско време
export const config = { schedule: "5 15 * * *" };

export default withAlert("daily", handler);
