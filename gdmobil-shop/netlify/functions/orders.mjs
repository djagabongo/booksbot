// GDMobil – поръчки, запитвания, ремонти и абонаменти.
// • Записва всяко изпращане в Netlify Blobs (магазинът вече не губи заявки).
// • Изпраща известие в Telegram, ако са зададени TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID.
// • Клиентът проследява статуса по номер + последните 4 цифри от телефона.
// • Админ панелът (ADMIN_PASSWORD) вижда списъка и сменя статусите.
import { getStore } from "@netlify/blobs";
import { adminAuth } from "../lib/auth.mjs";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { runDaily } from "./daily.mjs";
import { morningReport } from "./morning.mjs";
import { low30For } from "../lib/prices.mjs";
import { loadBase, loadOverrides, variantState } from "../lib/shopbot.mjs";
import { notify, statusKeyboard, tgFile } from "../lib/telegram.mjs";
import { vapidKeys, cleanSub, pushOrder } from "../lib/push.mjs";
import { startAgent, agentsOn, agentConfig } from "../lib/agentstart.mjs";
import { issueInvoice, getInvoice, invoiceIndex, proformaOf, invoicePdf, invoicePdfBase64, pdfName, sellerInfo, invoicesReady } from "../lib/invoice.mjs";
import { sendMail, mailTest, mailEnabled, brevoContact, newsListId, layout, rows, itemsTable, storeInfo, siteUrl, eur, when } from "../lib/mail.mjs";
import { withAlert } from "../lib/alert.mjs";

export const STATUSES = {
  order: { new: "Приета", confirmed: "Потвърдена", shipped: "Изпратена", ready: "Готова за вземане", done: "Завършена", cancelled: "Отказана" },
  repair: { new: "Приета", diagnostics: "Диагностика", quote: "Изпратена оферта", repairing: "В ремонт", ready: "Готов за вземане", done: "Завършен", cancelled: "Отказан" },
  inquiry: { new: "Получено", answered: "Отговорено", closed: "Затворено" },
  withdrawal: { new: "Получен", accepted: "Приет", returned: "Стоката е върната", refunded: "Сумата е възстановена", closed: "Затворен" },
};
const TYPE_LABEL = { order: "🛒 Нова поръчка", repair: "🔧 Запитване за ремонт", inquiry: "✉️ Ново запитване", newsletter: "📰 Нов абонат", withdrawal: "↩️ ОТКАЗ ОТ ДОГОВОР" };

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const clean = (s, n = 2000) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, n);
const digits = (s) => String(s || "").replace(/\D/g, "");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const hits = new Map();

function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD || "";
  if (real.length < 8) return false;
  const a = createHash("sha256").update(String(given || "")).digest();
  const b = createHash("sha256").update(real).digest();
  return timingSafeEqual(a, b);
}
function limited(key, max) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 600_000);
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length > max;
}
function newRef(type) {
  const d = new Date();
  const p = type === "order" ? "GD" : type === "repair" ? "R" : type === "withdrawal" ? "W" : "Z";
  return `${p}-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${randomInt(1000, 10000)}`;
}

const notifyTelegram = (text, keyboard) => notify(text, keyboard);

const publicView = (o) => ({
  ref: o.ref, type: o.type, status: o.status, statusLabel: STATUSES[o.type]?.[o.status] || o.status, createdAt: o.createdAt,
  history: (o.history || []).map((h) => ({ status: h.status, label: STATUSES[o.type]?.[h.status] || h.status, at: h.at, note: h.note || "" })),
  items: (o.items || []).map((i) => ({ name: i.name, variant: i.variant, qty: i.qty })), total: o.total ?? null,
  delivery: o.delivery || "", tracking: o.tracking || "", device: o.device || "", appointment: o.appointment || "",
  steps: stepsOf(o), push: Array.isArray(o.push) && o.push.length > 0,
});
const SLOT_RX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const WNO_RX = /^GK-\d{4}-\d{5}$/;
const CID_RX = /^[a-z0-9]{12}$/;
// данни за фактура (по желание на клиента при поръчка)
function cleanInvoice(v) {
  if (!v || typeof v !== "object") return null;
  const inv = { company: clean(v.company, 160), eik: digits(v.eik).slice(0, 13), vat: clean(v.vat, 20).toUpperCase().replace(/[^A-Z0-9]/g, ""), mol: clean(v.mol, 120), address: clean(v.address, 240) };
  return inv.company && [9, 10, 13].includes(inv.eik.length) && inv.mol && inv.address ? inv : null;
}
const summary = (o) => ({ ref: o.ref, type: o.type, status: o.status, createdAt: o.createdAt, name: o.customer?.name || "", phone: o.customer?.phone || "", total: o.total ?? null, title: o.title || "", invoice: !!o.invoice,
  items: (o.items || []).map((i) => ({ id: i.id, name: i.name, qty: i.qty, price: i.price })), promo: o.promo?.code || "", discount: o.promo?.discount || 0, appointment: o.appointment || "" });
const KIND = { order: "поръчка", repair: "заявка за ремонт", inquiry: "запитване", withdrawal: "заявление за отказ от договора" };

// ---------- промо кодове (дефинирани в админ панела → Промо кодове) ----------
async function findPromo(store, code) {
  code = String(code || "").trim().toUpperCase();
  if (!code) return null;
  let list = [];
  try { list = ((await getStore({ name: "gdmobil-settings" }).get("overrides", { type: "json" })) || {}).promos || []; } catch {}
  const p = list.find((x) => String(x.code || "").toUpperCase() === code);
  if (!p || p.active === false) return null;
  if (p.until && new Date(p.until + "T23:59:59+02:00") < new Date()) return null;
  if (p.limit > 0) {
    const used = Number(await store.get("promo-uses/" + code)) || 0;
    if (used >= p.limit) return null;
  }
  return { code, kind: p.kind === "fixed" ? "fixed" : "percent", value: Number(p.value) || 0, scope: p.scope || "all", min: Number(p.min) || 0, title: p.title || "" };
}

// ---------- имейли до клиента и магазина ----------
/** Етапите на заявката за лентата с напредъка в писмата (null – без лента). */
function stepsOf(o) {
  if (o.status === "cancelled") return null;
  const pickup = o.status === "ready" || (o.status !== "shipped" && /вземане|магазин/i.test(o.delivery || ""));
  const M = {
    order: [["Приета", "Потвърдена", pickup ? "Готова за вземане" : "Изпратена", "Завършена"], { new: 0, confirmed: 1, shipped: 2, ready: 2, done: 3 }],
    repair: [["Приета", "Диагностика", "Оферта", "В ремонт", "Готов", "Завършен"], { new: 0, diagnostics: 1, quote: 2, repairing: 3, ready: 4, done: 5 }],
    withdrawal: [["Получен", "Приет", "Стоката е върната", "Сумата е възстановена"], { new: 0, accepted: 1, returned: 2, refunded: 3, closed: 3 }],
  }[o.type];
  return M && M[1][o.status] != null ? { labels: M[0], at: M[1][o.status] } : null;
}
const KICKER = { order: "Поръчка", repair: "Ремонт", inquiry: "Запитване", withdrawal: "Отказ от договор" };
async function mailNew(o) {
  if (!mailEnabled()) return;
  const S = await storeInfo(), site = siteUrl(S);
  const track = `${site}/#/track?ref=${encodeURIComponent(o.ref)}&phone=${digits(o.customer.phone).slice(-4)}`;
  const details = rows([
    ["Номер", o.ref], o.appointment && ["Час в сервиза", when(o.appointment)], o.device && ["Устройство", o.device],
    o.delivery && ["Получаване", o.delivery], o.payment && ["Плащане", o.payment], o.promo && ["Промо код", `${o.promo.code} (−${eur(o.promo.discount)})`],
    o.invoice && ["Фактура за", `${o.invoice.company}, ЕИК ${o.invoice.eik}${o.invoice.vat ? ", ДДС № " + o.invoice.vat : ""}, МОЛ ${o.invoice.mol}, ${o.invoice.address}`],
  ]);
  const jobs = [];
  if (o.customer.email) {
    jobs.push(sendMail({
      to: { email: o.customer.email, name: o.customer.name }, replyTo: S.email,
      subject: o.type === "withdrawal" ? `Потвърждение за отказ от договора ${o.ref}` : o.appointment ? `Час за сервиз ${o.ref} – ${when(o.appointment)}` : `Получихме твоята ${KIND[o.type]} ${o.ref}`,
      html: layout(S, {
        title: o.type === "withdrawal" ? "Получихме отказа ти от договора" : o.appointment ? "Часът ти е запазен" : `Благодарим, ${o.customer.name.split(" ")[0]}!`,
        intro: o.type === "withdrawal" ? `Отказът е получен на ${when(o.createdAt)}. Това писмо е потвърждението на траен носител. Ще се свържем с теб за връщането на стоката; възстановяваме дължимите суми до 14 дни от получаването на отказа, като можем да изчакаме да получим стоката обратно или доказателство, че е изпратена.` : o.type === "order" ? "Получихме заявката ти. Ще ти се обадим, за да потвърдим наличността, сумата и срока." :
          o.appointment ? "Очакваме те в сервиза. Ако не можеш да дойдеш, обади ни се, за да преместим часа." : "Получихме съобщението ти и ще отговорим възможно най-скоро.",
        body: details + itemsTable(o.items, o.total), button: { text: "Проследи статуса", url: track },
        kicker: `${o.appointment ? "Час в сервиза" : KICKER[o.type] || "Заявка"} · ${o.ref}`, steps: o.appointment ? null : stepsOf(o),
        footer: "Отговори на това писмо, ако имаш въпрос.",
      }),
    }));
  }
  jobs.push(sendMail({
    to: process.env.MAIL_OWNER || process.env.MAIL_FROM, replyTo: o.customer.email || undefined,
    subject: `${o.type === "withdrawal" ? "↩️ ОТКАЗ ОТ ДОГОВОР" : o.appointment ? "📅 Час за сервиз" : o.type === "order" ? "🛒 Нова поръчка" : o.type === "repair" ? "🔧 Ремонт" : "✉️ Запитване"} ${o.ref} – ${o.customer.name}${o.total != null ? " – " + eur(o.total) : ""}`,
    html: layout(S, { title: `${o.title || o.ref}`, body: `<pre style="white-space:pre-wrap;font:14px/1.5 Arial,sans-serif;margin:0">${String(o.text).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</pre>`,
      button: { text: "Отвори в админ панела", url: `${site}/admin.html` }, kicker: `За магазина · ${o.ref}` }),
  }));
  await Promise.all(jobs);
}
async function mailStatus(o, note) {
  if (!mailEnabled() || !o.customer?.email) return false;
  const S = await storeInfo(), site = siteUrl(S);
  const label = STATUSES[o.type]?.[o.status] || o.status;
  return sendMail({
    to: { email: o.customer.email, name: o.customer.name }, replyTo: S.email,
    subject: `${o.ref}: ${label}`,
    html: layout(S, {
      title: label, kicker: `${KICKER[o.type] || "Заявка"} · ${o.ref}`, steps: stepsOf(o), intro: `Има ново по твоята ${KIND[o.type] || "заявка"} <b>${o.ref}</b>.`,
      body: rows([["Статус", label], note && ["Съобщение", note], o.tracking && ["Товарителница", o.tracking], o.appointment && ["Час", when(o.appointment)]]) + itemsTable(o.items, o.total),
      button: { text: "Виж подробности", url: `${site}/#/track?ref=${encodeURIComponent(o.ref)}&phone=${digits(o.customer.phone).slice(-4)}` },
    }),
  });
}

/** Изпраща фактура или проформа на клиента като PDF приложение. */
export async function mailDocument(inv) {
  if (!mailEnabled() || !inv?.email) return false;
  const S = await storeInfo();
  const what = inv.kind === "invoice" ? `Фактура № ${inv.no}` : "Проформа фактура";
  return sendMail({
    to: { email: inv.email, name: inv.buyer?.name || "" }, replyTo: S.email,
    subject: `${what} към поръчка ${inv.ref}`,
    html: layout(S, { title: what, kicker: `Поръчка · ${inv.ref}`, intro: `Прикачена е ${inv.kind === "invoice" ? "фактурата" : "проформа фактурата"} към поръчка <b>${inv.ref}</b> на стойност <b>${eur(inv.total)}</b>.`, body: inv.kind === "proforma" ? "<p>Проформата не е данъчен документ. Фактурата се издава след плащане или доставка.</p>" : "" }),
    attachment: [{ name: pdfName(inv), content: await invoicePdfBase64(inv) }],
  });
}
const pdfResponse = (bytes, name) => new Response(bytes, { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "no-store" } });

// ⚠️ необичайни поръчки: голяма сума или няколко поръчки от един телефон за 24 часа
const BIG_ORDER = Number(process.env.BIG_ORDER_EUR) || 2000;
async function orderWarnings(o, index) {
  const w = [];
  if (o.total >= BIG_ORDER) w.push(`⚠️ Голяма поръчка: ${eur(o.total)} – потвърди по телефона преди изпращане.`);
  const ph = digits(o.customer.phone).slice(-9);
  const same = index.filter((x) => x.type === "order" && x.ref !== o.ref && digits(x.phone).slice(-9) === ph && Date.now() - Date.parse(x.createdAt) < 864e5).length;
  if (same >= 2) w.push(`⚠️ ${same + 1} поръчки от телефон ${o.customer.phone} за последните 24 часа.`);
  return w.length ? w.join("\n") + "\n\n" : "";
}

/** Нова или променена гаранционна карта. Връща { warranty } или { error }. Ползва се и от Telegram бота. */
export async function saveWarranty(store, b = {}) {
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 40).map((i) => ({
    name: clean(i?.name, 200), variant: clean(i?.variant, 120), id: clean(i?.id, 40), imei: clean(i?.imei, 60),
    months: Math.min(120, Math.max(1, Math.round(Number(i?.months) || 24))),
  })).filter((i) => i.name);
  const name = clean(b.customer?.name, 120);
  if (!items.length || !name) return { error: "missing" };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : new Date().toISOString().slice(0, 10);
  let no = WNO_RX.test(b.no || "") ? b.no : "";
  const old = no ? await store.get("w/" + no, { type: "json" }) : null;
  if (no && !old) return { error: "not_found" };
  if (!no) { // пореден номер за годината: GK-2026-00001
    const y = date.slice(0, 4), seq = (Number(await store.get("wseq/" + y)) || 0) + 1;
    await store.set("wseq/" + y, String(seq));
    no = `GK-${y}-${String(seq).padStart(5, "0")}`;
  }
  const w = {
    no, date, createdAt: old?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
    ref: clean(b.ref, 40), doc: clean(b.doc, 80), note: clean(b.note, 600),
    customer: { name, phone: clean(b.customer?.phone, 40), email: clean(b.customer?.email, 120) }, items,
  };
  await store.setJSON("w/" + no, w);
  const index = ((await store.get("windex", { type: "json" })) || []).filter((x) => x.no !== no);
  index.unshift({ no, date, ref: w.ref, name, phone: w.customer.phone, items: items.map((i) => ({ name: i.name, imei: i.imei, months: i.months })) });
  index.sort((a, c) => c.no.localeCompare(a.no));
  await store.setJSON("windex", index.slice(0, 5000));
  if (w.ref && w.ref !== old?.ref) { // връзка от поръчката към картата
    const o = await store.get("o/" + w.ref, { type: "json" });
    if (o) { o.warranties = [...new Set([...(o.warranties || []), no])]; await store.setJSON("o/" + w.ref, o); }
  }
  return { warranty: w };
}

/** Смяна на статус / товарителница / бележка. Връща { order, mailed } или null. Ползва се и от Telegram бота. */
export async function updateOrder(store, ref, body = {}) {
  const o = await store.get("o/" + ref, { type: "json" });
  if (!o) return null;
  const before = { status: o.status, tracking: o.tracking };
  if (body.status && STATUSES[o.type]?.[body.status] && body.status !== o.status) {
    o.status = body.status;
    o.history.push({ status: body.status, at: new Date().toISOString(), note: clean(body.note, 1200) });
  } else if (body.note) {
    o.history.push({ status: o.status, at: new Date().toISOString(), note: clean(body.note, 1200) });
  }
  if (o.appointment && ["cancelled", "done"].includes(o.status)) await store.delete("slot/" + o.appointment); // освобождава часа
  if (typeof body.tracking === "string") o.tracking = clean(body.tracking, 120);
  if (typeof body.internalNote === "string") o.internalNote = clean(body.internalNote, 2000);
  await store.setJSON("o/" + ref, o);
  const index = (await store.get("index", { type: "json" })) || [];
  const i = index.findIndex((x) => x.ref === ref);
  if (i > -1) index[i] = summary(o);
  await store.setJSON("index", index);
  const changed = before.status !== o.status || before.tracking !== o.tracking || !!clean(body.note, 1200);
  const mailed = changed && body.notify !== false ? await mailStatus(o, clean(body.note, 1200)) : false;
  let pushed = 0;
  if (changed && body.notify !== false && o.push?.length) {
    try {
      const n = o.push.length, label = STATUSES[o.type]?.[o.status] || o.status;
      const kind = o.type === "order" ? "Поръчка" : o.type === "repair" ? "Ремонт" : "Заявка";
      const note = clean(body.note, 1200);
      pushed = await pushOrder(store, o, {
        title: `${kind} ${o.ref}: ${label}`,
        body: note ? note.slice(0, 180) : o.status === "ready" ? "Можеш да минеш да го вземеш – ул. „Солун“ 21, Гоце Делчев." : o.tracking && before.tracking !== o.tracking ? "Товарителница: " + o.tracking : "Натисни за подробности.",
        url: `/#/track?ref=${encodeURIComponent(o.ref)}&phone=${digits(o.customer?.phone).slice(-4)}`,
      });
      if (o.push.length !== n) await store.setJSON("o/" + ref, o); // изтрити изтекли абонаменти
    } catch (e) { console.error("push", e?.message); }
  }
  return { order: o, mailed, pushed };
}
export const statusLabels = (type) => STATUSES[type] || {};

const handler = async (req, context) => {
  const store = getStore({ name: "gdmobil-orders", consistency: "strong" });
  const url = new URL(req.url);
  const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
  const admin = req.headers.has("x-admin-password");

  // ---------- админ ----------
  if (admin) {
    const deny = await adminAuth(req, context); if (deny) return deny;
    if (req.method === "GET" && url.searchParams.has("list")) {
      const index = (await store.get("index", { type: "json" })) || [];
      return json({ orders: index.slice(0, 1000), statuses: STATUSES });
    }
    if (req.method === "GET" && url.searchParams.has("watches")) {
      const { blobs } = await store.list({ prefix: "watch/" });
      const list = await Promise.all(blobs.map(async (b) => ({ key: b.key, ...(await store.get(b.key, { type: "json" })) })));
      return json({ watches: list });
    }
    if (req.method === "POST" && url.searchParams.has("watch_del")) {
      const body = await req.json().catch(() => ({}));
      const keys = (Array.isArray(body.keys) ? body.keys : []).filter((k) => typeof k === "string" && k.startsWith("watch/")).slice(0, 500);
      await Promise.all(keys.map((k) => store.delete(k)));
      return json({ ok: true, deleted: keys.length });
    }
    if (req.method === "POST" && url.searchParams.has("rundaily")) return json(await runDaily());
    if (req.method === "POST" && url.searchParams.has("tgmorning")) return json(await morningReport(siteUrl(await storeInfo()), { force: true }));
    // ---------- фактури и проформи ----------
    if (req.method === "GET" && url.searchParams.has("invlist")) {
      const S = await sellerInfo();
      return json({ invoices: await invoiceIndex(), ready: invoicesReady(S), next: String(Math.max((Number(await store.get("invseq")) || 0) + 1, S.start || 0)).padStart(10, "0") });
    }
    if (req.method === "GET" && url.searchParams.has("invpdf")) {
      const inv = /^\d{10}$/.test(url.searchParams.get("invpdf")) && (await getInvoice(url.searchParams.get("invpdf")));
      return inv ? pdfResponse(await invoicePdf(inv), pdfName(inv)) : json({ error: "not_found" }, 404);
    }
    if (req.method === "GET" && url.searchParams.has("proforma")) {
      const inv = await proformaOf(url.searchParams.get("proforma"));
      return inv ? pdfResponse(await invoicePdf(inv), pdfName(inv)) : json({ error: "not_found" }, 404);
    }
    if (req.method === "POST" && url.searchParams.has("invissue")) {
      const r = await issueInvoice(url.searchParams.get("invissue"));
      return r.error ? json({ error: r.error }, 400) : json({ ok: true, no: r.invoice.no, invoice: r.invoice });
    }
    if (req.method === "POST" && url.searchParams.has("invmail")) {
      const k = url.searchParams.get("invmail");
      const inv = /^\d{10}$/.test(k) ? await getInvoice(k) : await proformaOf(k);
      if (!inv) return json({ error: "not_found" }, 404);
      if (!inv.email) return json({ error: "Клиентът няма имейл." }, 400);
      return json({ ok: await mailDocument(inv), to: inv.email });
    }
    if (req.method === "GET" && url.searchParams.has("invcsv")) {
      const list = await invoiceIndex();
      const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const csv = "\ufeff" + ["Номер;Дата;Поръчка;Получател;ЕИК;Основа;ДДС;Общо", ...list.map((x) => [x.no, x.date, x.ref, x.buyer, x.eik, x.net, x.vat, x.total].map(q).join(";"))].join("\r\n");
      return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="fakturi.csv"' } });
    }
    if (req.method === "POST" && url.searchParams.has("tgtest")) return json({ ok: await notifyTelegram("✅ GDMobil: Telegram известията работят. Тук ще идват новите поръчки, запитвания и записани часове.") });
    if (req.method === "GET" && url.searchParams.has("newsletter")) {
      const { blobs } = await store.list({ prefix: "newsletter/" });
      const list = await Promise.all(blobs.map(async (b) => (await store.get(b.key, { type: "json" })) || { email: b.key.slice(11) }));
      return json({ list: list.sort((a, b) => String(b.consentAt).localeCompare(String(a.consentAt))), brevoList: newsListId() });
    }
    if (req.method === "POST" && url.searchParams.has("newsletter_sync")) {
      const { blobs } = await store.list({ prefix: "newsletter/" });
      let ok = 0;
      for (let i = 0; i < blobs.length; i += 5) ok += (await Promise.all(blobs.slice(i, i + 5).map((b) => brevoContact(b.key.slice(11), true)))).filter(Boolean).length;
      return json({ ok, total: blobs.length });
    }
    if (req.method === "POST" && url.searchParams.has("mailtest")) return json(await mailTest(await storeInfo()));
    if (req.method === "GET" && url.searchParams.has("mailcheck")) return json({ mail: mailEnabled(), telegram: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) });
    if (req.method === "GET" && url.searchParams.has("promouses")) {
      const { blobs } = await store.list({ prefix: "promo-uses/" });
      const out = {};
      for (const b of blobs) out[b.key.slice(11)] = Number(await store.get(b.key)) || 0;
      return json({ uses: out });
    }
    // ---------- гаранционни карти ----------
    if (req.method === "GET" && url.searchParams.has("warranties")) {
      const list = (await store.get("windex", { type: "json" })) || [];
      return json({ list, terms: (await store.get("wterms")) || "" });
    }
    if (req.method === "GET" && WNO_RX.test(url.searchParams.get("wno") || "")) {
      const w = await store.get("w/" + url.searchParams.get("wno"), { type: "json" });
      return w ? json(w) : json({ error: "not_found" }, 404);
    }
    if (req.method === "POST" && url.searchParams.has("wterms")) {
      const body = await req.json().catch(() => ({}));
      await store.set("wterms", clean(body.terms, 6000));
      return json({ ok: true });
    }
    if (req.method === "POST" && url.searchParams.has("warranty")) {
      const r = await saveWarranty(store, await req.json().catch(() => ({})));
      return r.error ? json({ error: r.error }, r.error === "missing" ? 400 : 404) : json({ ok: true, warranty: r.warranty });
    }
    if (req.method === "POST" && WNO_RX.test(url.searchParams.get("warranty_del") || "")) {
      const no = url.searchParams.get("warranty_del");
      const w = await store.get("w/" + no, { type: "json" });
      await store.delete("w/" + no);
      await store.setJSON("windex", ((await store.get("windex", { type: "json" })) || []).filter((x) => x.no !== no));
      if (w?.ref) {
        const o = await store.get("o/" + w.ref, { type: "json" });
        if (o?.warranties) { o.warranties = o.warranties.filter((x) => x !== no); await store.setJSON("o/" + w.ref, o); }
      }
      return json({ ok: true });
    }
    if (req.method === "GET" && url.searchParams.get("ref")) {
      const o = await store.get("o/" + url.searchParams.get("ref"), { type: "json" });
      return o ? json(o) : json({ error: "not_found" }, 404);
    }
    if (req.method === "POST" && url.searchParams.get("update")) {
      const body = await req.json().catch(() => ({}));
      const r = await updateOrder(store, url.searchParams.get("update"), body);
      return r ? json({ ok: true, order: r.order, mailed: r.mailed }) : json({ error: "not_found" }, 404);
    }
    return json({ error: "bad_request" }, 400);
  }

  // ---------- най-ниска цена през 30-те дни преди сегашната (публично) ----------
  if (req.method === "GET" && url.searchParams.get("low30")) {
    const ids = url.searchParams.get("low30").split(",").map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, 200);
    try { return json(await low30For(ids), 200, { "cache-control": "public, max-age=3600" }); } catch { return json({}); }
  }

  // ---------- проверка на промо код (публично) ----------
  if (req.method === "GET" && url.searchParams.has("promo")) {
    if (limited("promo:" + ip, 20)) return json({ error: "rate_limited" }, 429);
    const p = await findPromo(store, url.searchParams.get("promo"));
    if (!p) { await wait(300); return json({ error: "invalid" }, 404); }
    return json(p);
  }

  // ---------- заети часове за сервиза (публично, без лични данни) ----------
  if (req.method === "GET" && url.searchParams.get("slots")) {
    const day = url.searchParams.get("slots");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ error: "bad_request" }, 400);
    const { blobs } = await store.list({ prefix: "slot/" + day });
    return json({ taken: blobs.map((b) => b.key.slice(-5)) });
  }

  // ---------- push известия за статуса (публично, с номер + 4 цифри от телефона) ----------
  if (req.method === "GET" && url.searchParams.has("vapid")) {
    const k = await vapidKeys(store);
    return json({ key: k.publicKey }, 200, { "cache-control": "public, max-age=3600" });
  }
  if (req.method === "POST" && url.searchParams.has("push")) {
    if (limited("push:" + ip, 20)) return json({ error: "rate_limited" }, 429);
    const b = await req.json().catch(() => null);
    const ref = clean(b?.ref, 40).toUpperCase(), phone = digits(b?.phone);
    if (!ref || phone.length < 4) return json({ error: "bad_request" }, 400);
    const o = await store.get("o/" + ref, { type: "json" });
    if (!o || digits(o.customer?.phone).slice(-4) !== phone.slice(-4)) { await wait(400); return json({ error: "not_found" }, 404); }
    const ep = typeof b.endpoint === "string" ? b.endpoint : "";
    const list = (Array.isArray(o.push) ? o.push : []);
    if (b.off) {
      o.push = list.filter((s) => s.endpoint !== ep);
    } else {
      const sub = cleanSub(b.sub);
      if (!sub) return json({ error: "bad_request" }, 400);
      o.push = [...list.filter((s) => s.endpoint !== sub.endpoint), sub].slice(-5);
    }
    await store.setJSON("o/" + ref, o);
    if (!b.off && b.test) {
      try { await pushOrder(store, o, { title: `Известията са включени ✓`, body: `Ще ти пишем тук при всяка промяна по ${ref}.`, url: `/#/track?ref=${encodeURIComponent(ref)}&phone=${phone.slice(-4)}` }); } catch {}
      if ((o.push || []).length !== (await store.get("o/" + ref, { type: "json" }))?.push?.length) await store.setJSON("o/" + ref, o);
    }
    return json({ ok: true, on: !b.off });
  }

  // ---------- проследяване (публично) ----------
  if (req.method === "GET") {
    const ref = clean(url.searchParams.get("ref"), 40).toUpperCase(), phone = digits(url.searchParams.get("phone"));
    if (!ref || phone.length < 4) return json({ error: "bad_request" }, 400);
    if (limited("track:" + ip, 30)) return json({ error: "rate_limited" }, 429);
    const o = await store.get("o/" + ref, { type: "json" });
    if (!o || digits(o.customer?.phone).slice(-4) !== phone.slice(-4)) { await wait(400); return json({ error: "not_found" }, 404); }
    return json(publicView(o));
  }

  // ---------- нова заявка ----------
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (limited("new:" + ip, 12)) return json({ error: "rate_limited" }, 429);
  const b = await req.json().catch(() => null);
  if (!b || !["order", "repair", "inquiry", "newsletter", "watch", "withdrawal", "unsubscribe", "cart"].includes(b.type)) return json({ error: "bad_request" }, 400);

  if (b.type === "cart") { // напомняне за незавършена поръчка – само със съгласие; празен имейл = изтриване
    const cid = String(b.cid || "");
    if (!CID_RX.test(cid)) return json({ error: "bad_request" }, 400);
    const email = clean(b.email, 200).toLowerCase();
    if (!email || !b.consent) { await store.delete("cart/" + cid); return json({ ok: true }); }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "bad_request" }, 400);
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20).map((i) => ({ slug: /^[\w-]{1,160}$/.test(i.slug || "") ? i.slug : "", id: clean(i.id, 30), name: clean(i.name, 200), variant: clean(i.variant, 120), qty: Math.max(1, Math.min(99, parseInt(i.qty) || 1)), price: Number(i.price) || 0 })).filter((i) => i.name);
    if (!items.length) return json({ error: "bad_request" }, 400);
    await store.setJSON("cart/" + cid, { email, items, at: new Date().toISOString() });
    return json({ ok: true });
  }

  if (b.type === "unsubscribe") { // отписване от бюлетина и от известията за намаление
    const email = clean(b.email, 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "bad_request" }, 400);
    await store.delete("newsletter/" + email);
    await brevoContact(email, false); // и от списъка за бюлетина в Brevo
    await store.setJSON("nomail/" + email, { at: new Date().toISOString() }); // и без писма след ремонт
    const { blobs } = await store.list({ prefix: "watch/" });
    for (const x of blobs) { const w = await store.get(x.key, { type: "json" }); if (w?.email === email) await store.delete(x.key); }
    const { blobs: carts } = await store.list({ prefix: "cart/" });
    for (const x of carts) { const c = await store.get(x.key, { type: "json" }); if (c?.email === email) await store.delete(x.key); }
    return json({ ok: true });
  }

  if (b.type === "watch") {
    const email = clean(b.email, 200).toLowerCase();
    const slug = clean(b.slug, 160), id = clean(b.id, 30);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !b.consent || !/^[\w-]+$/.test(slug)) return json({ error: "bad_request" }, 400);
    const h = createHash("sha256").update(email).digest("hex").slice(0, 16);
    await store.setJSON(`watch/${slug}/${h}`, { email, slug, id, name: clean(b.name, 200), variant: clean(b.variant, 120), price: Number(b.price) || null, at: new Date().toISOString() });
    return json({ ok: true });
  }

  if (b.type === "newsletter") {
    const email = clean(b.email, 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !b.consent) return json({ error: "bad_request" }, 400);
    await store.setJSON("newsletter/" + email, { email, consentAt: new Date().toISOString() });
    await brevoContact(email, true); // в списъка за бюлетина в Brevo (ако е настроен)
    await notifyTelegram(`${TYPE_LABEL.newsletter}\n${email}`);
    return json({ ok: true });
  }

  const customer = { name: clean(b.customer?.name, 120), phone: clean(b.customer?.phone, 40), email: clean(b.customer?.email, 200) };
  if (!customer.name || digits(customer.phone).length < 6) return json({ error: "bad_request" }, 400);
  const appointment = b.type === "repair" && SLOT_RX.test(b.appointment || "") ? b.appointment : "";
  if (appointment) {
    if (new Date(appointment + ":00+02:00") < new Date()) return json({ error: "slot_past" }, 400);
    if (await store.get("slot/" + appointment)) return json({ error: "slot_taken" }, 409);
  }
  const invoice = b.type === "order" ? cleanInvoice(b.invoice) : null;
  if (b.type === "order" && b.invoice && !invoice) return json({ error: "bad_request" }, 400);
  if (b.type === "order" && CID_RX.test(String(b.cid || ""))) await store.delete("cart/" + b.cid);
  let promo = null;
  if (b.type === "order" && b.promo) {
    const p = await findPromo(store, b.promo);
    if (!p) return json({ error: "promo_invalid" }, 400);
    promo = { code: p.code, discount: Math.max(0, Math.round((Number(b.discount) || 0) * 100) / 100) };
  }
  // неналичните (и „Очаква се“) не могат да се поръчат – проверка и на сървъра
  if (b.type === "order" && Array.isArray(b.items) && b.items.length) {
    try {
      const [base, ov] = await Promise.all([loadBase(new URL(req.url).origin), loadOverrides()]);
      const soon = new Set(ov.soon || []), byId = new Map((base.rows || []).map((r) => [String(r.id), r]));
      const gone = b.items.map((i) => byId.get(String(i.id))).filter((r) => r && (variantState(r, ov).stock === 0 || ov.stock?.[r.g || r.s] === 0 || soon.has(r.g || r.s)));
      if (gone.length) return json({ error: "out_of_stock", items: gone.map((r) => r.t).slice(0, 10) }, 409);
    } catch {} // ако каталогът не се зареди, не спираме поръчката – магазинът я потвърждава ръчно
  }
  let ref = /^(GD|R|Z|W)-\d{6}-\d{4}$/.test(b.ref || "") ? b.ref : newRef(b.type);
  if (await store.get("o/" + ref)) ref = newRef(b.type);
  const now = new Date().toISOString();
  const o = {
    ref, type: b.type, status: "new", createdAt: now, history: [{ status: "new", at: now, note: "" }],
    customer, title: clean(b.title, 200), text: clean(b.text, 6000), device: clean(b.device, 120),
    items: (Array.isArray(b.items) ? b.items : []).slice(0, 50).map((i) => ({ id: clean(i.id, 30), name: clean(i.name, 200), variant: clean(i.variant, 200), qty: Math.max(1, Math.min(99, parseInt(i.qty) || 1)), price: Number(i.price) || 0 })),
    total: typeof b.total === "number" ? b.total : null, delivery: clean(b.delivery, 300), payment: clean(b.payment, 80), tracking: "", appointment, ...(promo ? { promo } : {}), ...(invoice ? { invoice } : {}),
  };
  // trade-in: данни за стария телефон + до 3 снимки (за AI оценката и за Telegram)
  if (b.type === "inquiry" && b.kind === "tradein") {
    const t = b.tradein || {};
    const photos = (Array.isArray(b.photos) ? b.photos : []).filter((x) => typeof x === "string" && x.length > 100 && x.length <= 1_400_000 && /^\/9j\//.test(x)).slice(0, 3);
    o.kind = "tradein";
    o.tradein = { model: clean(t.model, 80), storage: clean(t.storage, 20), condition: ["excellent", "good", "fair", "broken"].includes(t.condition) ? t.condition : "",
      battery: Math.max(0, Math.min(100, parseInt(t.battery) || 0)) || null, works: !!t.works, box: !!t.box, note: clean(t.note, 800), photos: photos.length };
    if (!o.tradein.model) return json({ error: "bad_request" }, 400);
    for (let i = 0; i < photos.length; i++) await store.set(`tp/${ref}/${i}`, Buffer.from(photos[i], "base64"));
  }
  if (promo) await store.set("promo-uses/" + promo.code, String((Number(await store.get("promo-uses/" + promo.code)) || 0) + 1));
  if (appointment) await store.setJSON("slot/" + appointment, { ref });
  await store.setJSON("o/" + ref, o);
  const index = (await store.get("index", { type: "json" })) || [];
  index.unshift(summary(o));
  await store.setJSON("index", index.slice(0, 5000));
  const warn = o.type === "order" ? await orderWarnings(o, index) : "";
  const [notified] = await Promise.all([
    notifyTelegram(warn + `${appointment ? "📅 Записан час за сервиз" : o.kind === "tradein" ? "✉️ Trade-in заявка" : TYPE_LABEL[o.type]} ${ref}\n\n${o.text}`, [...statusKeyboard(o, STATUSES[o.type] || {}), [{ text: "✍️ Отговори на клиента", callback_data: "r|" + ref }], ...(o.invoice ? [[{ text: "📄 Проформа", callback_data: "f|pf|" + ref }, { text: "🧾 Фактура", callback_data: "f|inv|" + ref }]] : [])]),
    mailNew(o),
  ]);
  // AI чернова на отговор за запитванията и заявките за ремонт без час (ако е включено в /agents)
  if (o.kind === "tradein") { // AI оценка по снимките (или само снимките в Telegram, ако AI е изключен)
    if (!(agentsOn() && (await startAgent({ task: "tradein", ref }, context)))) {
      for (let i = 0; i < (o.tradein.photos || 0); i++) { const buf = await store.get(`tp/${ref}/${i}`, { type: "arrayBuffer" }); if (buf) await tgFile(buf, `${ref}-${i + 1}.jpg`, i ? "" : `📷 Trade-in ${ref}`, null, undefined, "image/jpeg"); }
    }
  } else if ((o.type === "inquiry" || (o.type === "repair" && !appointment)) && o.customer?.email && agentsOn() && (await agentConfig()).drafts) await startAgent({ task: "draft_order", ref }, context);
  return json({ ok: true, ref, notified });
};

export const config = { path: "/api/orders" };

export default withAlert("orders", handler);
