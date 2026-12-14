// GDMobil – справки, търсене на продукти и промени по цени/наличност за Telegram бота.
import { getStore } from "@netlify/blobs";

export const sofiaDay = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia" }).format(d); // YYYY-MM-DD
const sofiaTime = (iso) => new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const eur = (n) => (Math.round(Number(n) * 100) / 100).toLocaleString("bg-BG", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }) + " €";
const TYPE = { order: "🛒", repair: "🔧", inquiry: "✉️", withdrawal: "↩️" };

// ---------- справки по поръчките (от индекса) ----------
const inDays = (x, from, to) => { const d = sofiaDay(new Date(x.createdAt)); return d >= from && d <= to; };

/** Оборот и брой заявки за периода [from, to] (дни YYYY-MM-DD, българско време). */
export function periodReport(index, from, to, title) {
  const list = index.filter((x) => x.createdAt && inDays(x, from, to));
  const orders = list.filter((x) => x.type === "order" && x.status !== "cancelled");
  const cancelled = list.filter((x) => x.type === "order" && x.status === "cancelled").length;
  const sum = orders.reduce((a, x) => a + (Number(x.total) || 0), 0);
  const done = orders.filter((x) => x.status === "done");
  const repairs = list.filter((x) => x.type === "repair"), inq = list.filter((x) => x.type === "inquiry");
  const top = new Map();
  for (const o of orders) for (const i of o.items || []) top.set(i.name, (top.get(i.name) || 0) + (i.qty || 1));
  const best = [...top].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return [
    `📊 ${title}`,
    `🛒 Поръчки: ${orders.length}${orders.length ? ` за ${eur(sum)}` : ""}${done.length ? ` (завършени ${done.length} за ${eur(done.reduce((a, x) => a + (Number(x.total) || 0), 0))})` : ""}`,
    cancelled ? `✖️ Отказани: ${cancelled}` : "",
    `🔧 Ремонти: ${repairs.length}${repairs.filter((x) => x.appointment).length ? ` (с час: ${repairs.filter((x) => x.appointment).length})` : ""}`,
    `✉️ Запитвания: ${inq.length}`,
    best.length ? `\nНай-поръчвани:\n${best.map(([n, q]) => `• ${n} – ${q} бр.`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

const ago = (iso) => { const h = (Date.now() - Date.parse(iso)) / 36e5; return h < 1 ? "преди <1 ч" : h < 24 ? `преди ${Math.round(h)} ч` : `преди ${Math.round(h / 24)} дни`; };
const line = (x) => `${TYPE[x.type] || ""} ${x.ref} · ${x.name || "—"} · ${x.phone || ""}${x.total != null ? " · " + eur(x.total) : ""} · ${ago(x.createdAt)}`;

/** Заявки, по които се чака действие от магазина. Връща { text, refs }. */
export function pendingReport(index) {
  const recent = index.filter((x) => x.type !== "newsletter" && Date.now() - Date.parse(x.createdAt) < 90 * 864e5);
  const groups = [
    ["Нови – не са обработени", recent.filter((x) => x.status === "new")],
    ["Потвърдени поръчки, още не са изпратени", recent.filter((x) => x.type === "order" && x.status === "confirmed")],
    ["Ремонти в работа", recent.filter((x) => x.type === "repair" && ["diagnostics", "quote", "repairing"].includes(x.status))],
    ["Чакат клиента да вземе", recent.filter((x) => x.status === "ready")],
    ["Откази от договор в процес", recent.filter((x) => x.type === "withdrawal" && ["accepted", "returned"].includes(x.status))],
  ].filter(([, l]) => l.length);
  if (!groups.length) return { text: "✅ Няма чакащи поръчки и заявки.", refs: [] };
  const refs = [];
  const text = "⏳ Чакащи\n" + groups.map(([t, l]) => {
    l.slice(0, 12).forEach((x) => refs.push(x.ref));
    return `\n${t} (${l.length}):\n${l.slice(0, 12).map(line).join("\n")}${l.length > 12 ? "\n…" : ""}`;
  }).join("\n");
  return { text, refs: refs.slice(0, 12) };
}

/** Записани часове за сервиза за дадените дни. */
export async function appointmentsReport(store, days) {
  const out = [];
  for (const day of days) {
    const { blobs } = await store.list({ prefix: "slot/" + day });
    const rows = [];
    for (const b of blobs.sort((a, c) => a.key.localeCompare(c.key))) {
      const ref = (await store.get(b.key, { type: "json" }))?.ref;
      const o = ref && (await store.get("o/" + ref, { type: "json" }));
      if (!o || ["cancelled", "done"].includes(o.status)) continue;
      rows.push(`• ${o.appointment.slice(11)} – ${o.customer?.name || ""} · ${o.customer?.phone || ""}${o.device ? " · " + o.device : ""} (${o.ref})`);
    }
    const label = day === sofiaDay(new Date()) ? "Днес" : day === sofiaDay(new Date(Date.now() + 864e5)) ? "Утре" : day;
    out.push(`📅 ${label} (${day.slice(8)}.${day.slice(5, 7)}): ${rows.length ? "\n" + rows.join("\n") : "няма записани часове"}`);
  }
  return out.join("\n\n");
}

// ---------- каталог ----------
export async function loadBase(site) {
  // заявка към собствения домейн понякога не минава от функциите – опитваме и адреса на публикуването
  const bases = [site, process.env.DEPLOY_URL, process.env.URL].filter((x, i, a) => x && a.indexOf(x) === i);
  let last = null;
  for (const b of bases) {
    try {
      const r = await fetch(b.replace(/\/$/, "") + "/feeds/base.json", { signal: AbortSignal.timeout(6000) });
      if (r.ok) return await r.json();
      last = new Error("base.json " + r.status);
    } catch (e) { last = e; }
  }
  throw last || new Error("base.json");
}
export const settingsStore = () => getStore({ name: "gdmobil-settings", consistency: "strong" });
export async function loadOverrides() {
  try { return (await settingsStore().get("overrides", { type: "json" })) || {}; } catch { return {}; }
}

const norm = (s) => String(s || "").toLowerCase().replace(/[„“"()]/g, " ").replace(/\+/g, " plus ").replace(/\s+/g, " ").trim();
const groupName = (rows) => {
  const t = rows.map((r) => r.t);
  let p = t[0] || "";
  for (const x of t) while (p && !x.startsWith(p)) p = p.slice(0, -1);
  p = p.replace(/\s+\S*$/, (m) => (t.length > 1 ? "" : m)).trim();
  return (t.length > 1 ? p : t[0]).replace(/\s+\d+\s*[GT]B\s*$/i, "").replace(/\s+(за|for|с|и|–|-)$/i, "").trim() || t[0];
};

/** Ключ на модела: групата, а за единичните артикули – самият адрес. */
export const gkey = (r) => r.g || r.s;
export const productOf = (g, rows) => ({ g, rows, name: groupName(rows) });

/** Търси модели по думи. Връща [{ g, name, rows }], най-добрите първи. */
export function findProducts(base, o, query) {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const off = new Set([...(o.deleted || [])]);
  const groups = new Map();
  for (const r of base.rows || []) {
    if (off.has(gkey(r)) || off.has(r.s)) continue;
    const hay = " " + norm(r.t + " " + (r.sub || "") + " " + (r.b || "")) + " "; // подкатегорията: „калъф“ намира и „Кейс …“
    if (!words.every((w) => hay.includes(w))) continue;
    if (!groups.has(gkey(r))) groups.set(gkey(r), []);
    groups.get(gkey(r)).push(r);
  }
  let list = [...groups].map(([g, rows]) => productOf(g, rows));
  // „a56“ → самият телефон; аксесоари само ако са поискани („кейс a56“) или няма устройство
  const wantsAcc = /кейс|калъф|протектор|стъкл|зарядн|кабел|слушалк|стойк|каишк|power|банк|адаптер|case|glass/i.test(query);
  const devices = list.filter((x) => x.rows[0].c !== "accessories");
  if (!wantsAcc && devices.length) list = devices;
  // точното име на модела напред; телефоните и таблетите преди аксесоарите
  const q = norm(query);
  const score = (x) => (norm(x.name) === q ? 0 : norm(x.name).endsWith(q) ? 1 : 2) * 10 + (x.rows[0].c === "accessories" ? 5 : 0) + norm(x.name).length / 1000;
  return list.sort((a, b) => score(a) - score(b));
}

/** Текуща цена и наличност на вариант според настройките. */
export function variantState(r, o) {
  const base = o.prices?.[r.id] != null && o.prices[r.id] !== "" ? Number(o.prices[r.id]) : r.p;
  const pct = Number(o.labels?.sale?.[r.id] ?? o.labels?.sale?.[r.s] ?? 0);
  const final = pct > 0 && pct < 100 ? Math.round(base * (100 - pct)) / 100 : base;
  const stock = o.stock?.[r.id] === 0 ? 0 : r.st === 0 ? 0 : 1;
  return { base, pct, final, stock, hidden: (o.hidden || []).includes(r.s) };
}
export const variantLabel = (r, name) => r.t.startsWith(name) ? r.t.slice(name.length).trim() || "основен" : r.t;

/** Описание на модела с вариантите (за отговор в Telegram). */
export function productText(p, o) {
  const st = p.rows.map((r) => ({ r, ...variantState(r, o) }));
  const lines = st.slice(0, 25).map((x) => `• ${variantLabel(x.r, p.name)} – ${eur(x.final)}${x.pct ? ` (−${x.pct}% от ${eur(x.base)})` : ""}${x.stock ? "" : " · по заявка"}`);
  const checked = o.checked?.[p.g];
  return `📱 ${p.name}${st[0]?.hidden ? " (скрит в сайта)" : ""}\n${lines.join("\n")}${st.length > 25 ? `\n… още ${st.length - 25}` : ""}${checked ? `\nЦените са проверени на ${checked.split("-").reverse().join(".")}` : ""}`;
}

/** Групи варианти за бутоните: всички, по памет и (ако са малко) поотделно. */
export function variantChoices(p) {
  const out = [];
  if (p.rows.length > 1) out.push({ label: `Всички варианти (${p.rows.length})`, ids: p.rows.map((r) => r.id) });
  const mems = new Map();
  p.rows.forEach((r) => r.mem && mems.set(r.mem, [...(mems.get(r.mem) || []), r.id]));
  if (mems.size > 1 && mems.size < p.rows.length) for (const [m, ids] of mems) out.push({ label: `${m} (${ids.length})`, ids });
  if (p.rows.length <= 8) p.rows.forEach((r) => out.push({ label: variantLabel(r, p.name), ids: [r.id] }));
  return out.slice(0, 14);
}

/**
 * Промяна на цена или наличност (както от админ панела) + отбелязване, че цените са проверени.
 * Записва се и в „botlog“, за да не я загуби админ панел, отворен преди промяната.
 */
export async function applyChange({ op, ids = [], value, g, entries = [] }) {
  const store = settingsStore();
  const o = (await store.get("overrides", { type: "json" })) || {};
  const at = new Date().toISOString(), day = sofiaDay(new Date());
  const log = [];
  for (const e of entries) { log.push({ at, ...e }); applyEntry(o, e); }
  for (const id of ids) {
    log.push({ at, op, id: String(id), value });
    applyEntry(o, { op, id: String(id), value });
  }
  if (g) { log.push({ at, op: "checked", id: g, value: day }); applyEntry(o, { op: "checked", id: g, value: day }); }
  o._savedAt = at;
  await store.setJSON("overrides", o);
  await store.setJSON(`history/${at}`, o);
  const old = (await store.get("botlog", { type: "json" })) || [];
  await store.setJSON("botlog", [...old.filter((e) => Date.now() - Date.parse(e.at) < 30 * 864e5), ...log].slice(-500));
  return o;
}
export function applyEntry(o, e) {
  if (e.op === "price") { o.prices ||= {}; o.prices[e.id] = Number(e.value); }
  if (e.op === "stock") { o.stock ||= {}; if (Number(e.value) === 0) o.stock[e.id] = 0; else delete o.stock[e.id]; }
  if (e.op === "checked") { o.checked ||= {}; o.checked[e.id] = e.value; }
  if (e.op === "maintenance" && e.value && typeof e.value === "object") { o.store ||= {}; o.store.maintenance = e.value; } // „Обновяване“ от Telegram
  // нов продукт от AI агента „Нов продукт“ (същите полета като „+ Нов продукт“ в админ панела)
  if (e.op === "padd" && e.value && typeof e.value === "object") { o.padd ||= {}; o.padd[e.id] = e.value; }
  if (e.op === "vadd" && Array.isArray(e.value)) { o.vadd ||= {}; o.vadd[e.id] = e.value; }
  if (e.op === "edits" && e.value && typeof e.value === "object") { o.edits ||= {}; o.edits[e.id] = { ...(o.edits[e.id] || {}), ...e.value }; }
  if (e.op === "newAdd") { o.labels ||= {}; o.labels.newAdd = [...new Set([...(o.labels.newAdd || []), e.id])]; }
  if (e.op === "sale") { // намаление в % за целия модел (ключ = адресът на модела)
    o.labels ||= {}; o.labels.sale ||= {};
    if (Number(e.value) > 0) o.labels.sale[e.id] = Math.min(90, Number(e.value)); else delete o.labels.sale[e.id];
  }
  if (e.op === "promo" && e.value && e.value.code) { // нов или променен промо код
    o.promos ||= [];
    const i = o.promos.findIndex((x) => String(x.code || "").toUpperCase() === e.value.code);
    if (i > -1) o.promos[i] = { ...o.promos[i], ...e.value }; else o.promos.unshift({ scope: "all", min: "", until: "", limit: "", title: "", active: true, ...e.value });
  }
}

// ---------- сравнение на периоди (седмичен и месечен отчет) ----------
function stats(index, from, to) {
  const list = index.filter((x) => x.createdAt && inDays(x, from, to));
  const orders = list.filter((x) => x.type === "order");
  const ok = orders.filter((x) => x.status !== "cancelled");
  const top = new Map();
  for (const o of ok) for (const i of o.items || []) top.set(i.name, (top.get(i.name) || 0) + (i.qty || 1));
  return {
    n: ok.length, sum: ok.reduce((a, x) => a + (Number(x.total) || 0), 0), cancelled: orders.length - ok.length, all: orders.length,
    repairs: list.filter((x) => x.type === "repair").length, inquiries: list.filter((x) => x.type === "inquiry").length,
    top: [...top].sort((a, b) => b[1] - a[1]).slice(0, 5),
  };
}
const diff = (a, b) => (b ? ` (${a >= b ? "▲" : "▼"} ${Math.round(Math.abs(a - b) / b * 100)}%)` : a ? " (▲ нови)" : "");
/** Отчет за период с сравнение с предходния: [from, to] срещу [pFrom, pTo]. */
export function compareReport(index, title, from, to, pFrom, pTo, prevLabel) {
  const a = stats(index, from, to), b = stats(index, pFrom, pTo);
  return [
    `📈 ${title}`,
    `🛒 Поръчки: ${a.n}${diff(a.n, b.n)} · оборот ${eur(a.sum)}${diff(a.sum, b.sum)}`,
    `${prevLabel}: ${b.n} поръчки за ${eur(b.sum)}`,
    a.all ? `✖️ Отказани: ${a.cancelled} от ${a.all} (${Math.round(a.cancelled / a.all * 100)}%)` : "",
    `🔧 Ремонти: ${a.repairs}${diff(a.repairs, b.repairs)} · ✉️ Запитвания: ${a.inquiries}`,
    a.n ? `Средна поръчка: ${eur(a.sum / a.n)}` : "",
    a.top.length ? `\nНай-продавани:\n${a.top.map(([n, q]) => `• ${n} – ${q} бр.`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
}

// ---------- ремонти, които стоят ----------
const sinceStatus = (o) => Date.parse([...(o.history || [])].reverse().find((h) => h.status === o.status)?.at || o.createdAt);
/** Ремонти „Готов за вземане“ над 3 дни и в „Диагностика“ / „Изпратена оферта“ над 2 дни. */
export async function staleRepairs(store, index) {
  const out = [];
  for (const x of index.slice(0, 1500)) {
    if (x.type !== "repair" || !["ready", "diagnostics", "quote"].includes(x.status)) continue;
    const o = await store.get("o/" + x.ref, { type: "json" });
    if (!o || o.status !== x.status) continue;
    const days = (Date.now() - sinceStatus(o)) / 864e5;
    if ((o.status === "ready" && days > 3) || (o.status !== "ready" && days > 2)) out.push({ ref: o.ref, status: o.status, days: Math.floor(days), name: o.customer?.name || "", phone: o.customer?.phone || "", device: o.device || "" });
  }
  return out;
}

// ---------- „Кажи ми при намаление“ ----------
export async function watchingReport(store) {
  const { blobs } = await store.list({ prefix: "watch/" });
  const by = new Map();
  for (const b of blobs) {
    const w = await store.get(b.key, { type: "json" });
    if (!w) continue;
    const k = w.slug || b.key.split("/")[1];
    const e = by.get(k) || { name: w.name || k, n: 0, prices: [] };
    e.n++; if (w.price) e.prices.push(Number(w.price));
    by.set(k, e);
  }
  if (!by.size) return "👀 Никой не чака намаление в момента.";
  const list = [...by.values()].sort((a, b) => b.n - a.n);
  return `👀 Чакат намаление (${blobs.length} абонамента за ${by.size} продукта):\n` +
    list.slice(0, 15).map((e) => `• ${e.name} – ${e.n} ${e.n === 1 ? "човек" : "души"}${e.prices.length ? ` (при цена ${eur(Math.min(...e.prices))})` : ""}`).join("\n") +
    (list.length > 15 ? "\n…" : "") + "\n\nПусни намаление с /sale модел 10 – всички абонати получават имейл при следващата дневна проверка.";
}
