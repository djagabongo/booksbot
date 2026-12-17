// GDMobil – двупосочен Telegram бот (уеб кука /api/telegram).
// • Бутони под известията за поръчки и ремонти → смяна на статуса (клиентът получава имейл, както от админ панела).
// • Команди: справки за оборота, чакащи заявки, часове, търсене на продукт, смяна на цена и наличност.
// • Отговаря само в чата от TELEGRAM_CHAT_ID; Telegram се проверява по таен ключ в заглавката.
// Свързване: админ панел → Табло → „Свържи командите на бота“ (POST /api/telegram?setup с паролата).
import { withAlert, reportError } from "../lib/alert.mjs";
import { getStore } from "@netlify/blobs";
import { randomBytes } from "node:crypto";
import { adminAuth } from "../lib/auth.mjs";
import { tg, tgFile, notify, tgOn, tgChat, hookSecret, statusKeyboard } from "../lib/telegram.mjs";
import { issueInvoice, getInvoice, proformaOf, invoicePdf, pdfName, sellerInfo, invoicesReady } from "../lib/invoice.mjs";
import { updateOrder, statusLabels, saveWarranty, mailDocument } from "./orders.mjs";
import { startAgent, agentsOn, agentConfig } from "../lib/agentstart.mjs";
import { newsletterTest, newsletterSend } from "../lib/newsletter.mjs";
import { showDraft, publishDraft } from "../lib/agents-more.mjs";
import { newsListId } from "../lib/mail.mjs";
import { morningReport } from "./morning.mjs";
import {
  sofiaDay, eur, periodReport, pendingReport, appointmentsReport, loadBase, loadOverrides,
  findProducts, productOf, gkey, productText, variantChoices, variantState, applyChange, watchingReport,
} from "../lib/shopbot.mjs";

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const REF_RX = /\b((?:GD|R|Z|W)-\d{6}-\d{4})\b/i;
const siteOf = (req) => (process.env.URL || new URL(req.url).origin).replace(/\/$/, "");

const COMMANDS = [
  ["menu", "Меню с бутони за всичко"], ["start", "Покажи бутоните отдолу"], ["today", "Оборот и заявки днес"], ["yesterday", "Оборот вчера"], ["week", "Последните 7 дни"], ["month", "Този месец"],
  ["pending", "Чакащи поръчки и ремонти"], ["appointments", "Часове в сервиза днес и утре"], ["order", "Поръчка по номер: /order GD-…"],
  ["ttn", "Товарителница: /ttn GD-… номер"], ["find", "Търси продукт: /find s26 ultra"],
  ["price", "Нова цена: /price s26 ultra 1199"], ["stock", "В наличност: /stock a56"], ["nostock", "По заявка: /nostock a56"],
  ["quote", "Оферта за ремонт: /quote R-… 89 2 дни"], ["note", "Бележка към клиента: /note GD-… текст"],
  ["sale", "Намаление: /sale s26 ultra 10"], ["promo", "Промо код: /promo KOLEDA10 10% до 31.12"], ["promos", "Промо кодовете и използванията"],
  ["watching", "Кой чака намаление"], ["close", "Затвори сайта: /close 2ч · /close до 18:30"], ["open", "Отвори сайта веднага"], ["site", "Сайтът отворен ли е"], ["warranty", "Гаранционна карта: /warranty GD-… IMEI 24"],
  ["ai", "Въпрос към AI асистента (или просто пиши)"], ["posts", "AI: публикации за мрежите"], ["analyze", "AI: анализ на седмицата"],
  ["review", "AI: отговор на отзив: /review текст"], ["newsletter", "AI: месечен бюлетин за абонатите"],
  ["newproduct", "AI: нов продукт от линк или снимка"], ["olx", "AI: обява за OLX / Marketplace"], ["gbp", "AI: пост за Google Business"],
  ["tech", "AI: помощ за ремонт: /tech модел симптом"], ["check", "Проверка на сайта за грешки"], ["agents", "Настройки на AI агентите"], ["help", "Всички команди"],
];
const ALIAS = { днес: "today", вчера: "yesterday", седмица: "week", месец: "month", чакащи: "pending", часове: "appointments", час: "appointments", поръчка: "order", ттн: "ttn", търси: "find", цена: "price", има: "stock", наличност: "stock", няма: "nostock", помощ: "help", start: "start", меню: "menu",
  оферта: "quote", бележка: "note", намаление: "sale", промо: "promo", кодове: "promos", следят: "watching", гаранция: "warranty",
  аи: "ai", агент: "ai", асистент: "ai", публикации: "posts", постове: "posts", анализ: "analyze", отзив: "review", агенти: "agents", бюлетин: "newsletter",
  нов: "newproduct", новпродукт: "newproduct", обява: "olx", олх: "olx", google: "gbp", гугъл: "gbp", техник: "tech", ремонт: "tech", проверка: "check", провери: "check",
  затвори: "close", затворисайта: "close", обновяване: "close", отвори: "open", отворисайта: "open", сайт: "site", сайта: "site" };
const HELP = `🤖 Команди на GDMobil бота
📋 /menu – меню с бутони за всичко (или бутонът „📋 Меню“ отдолу)

📊 Справки
/today – днес · /yesterday – вчера
/week – последните 7 дни · /month – този месец
/pending – чакащи поръчки и ремонти
/appointments – часове в сервиза днес и утре

🛒 Поръчки
/order GD-261207-1850 – подробности и бутони за статус
/ttn GD-261207-1850 1234567890 – товарителница (клиентът получава имейл)
/note GD-261207-1850 Телефонът пристига в четвъртък – бележка (имейл + „Проследяване“)
/quote R-261207-1234 89 2 дни – оферта за ремонт (статус „Изпратена оферта“ + имейл)
/warranty GD-261207-1850 356789012345678 24 – гаранционна карта с IMEI и месеци
Под всяко ново известие има бутони за смяна на статуса и „✍️ Отговори на клиента“ – пишеш свободен текст и той стига до клиента (имейл + известие + „Проследяване“). „Reply“ на известието прави същото.

💬 Чат от сайта
Когато клиент натисне „Пиши на колега“, въпросът идва тук. Отговори с „Reply“ – отговорът се появява в чата на сайта.

🏷️ Продукти
/find s26 ultra – цени и наличност
/price s26 ultra 1199 – нова цена (избираш варианта с бутон)
/stock a56 – в наличност · /nostock a56 – по заявка
/sale s26 ultra 10 – намаление 10% за модела (0 = без намаление)
/watching – кой чака намаление

🛠 Сайтът в процес на обновяване
/close 2ч – затвори сайта за 2 часа (може „30мин“, „до 18:30“, „до 10.12 09:00“; без време – докато не го отвориш)
/open – отвори сайта веднага · /site – отворен ли е
Клиентите виждат екран с таймер до откриването; сайтът се отваря сам, когато времето изтече.

🎟️ Промо кодове
/promo KOLEDA10 10% до 31.12 – нов код (може и „15€“, „над 100“, „телефони“, „50 пъти“)
/promo KOLEDA10 off – изключи · on – включи
/promos – всички кодове и колко пъти са използвани

🧠 AI агенти
Пиши свободно, напр. „колко Samsung продадохме този месец?“, „кои ремонти закъсняват?“, „сложи 5% на A-серията“ – асистентът проверява данните и предлага действия с бутон.
/posts [тема] – публикации за Facebook/Instagram/Google
/analyze – анализ на седмицата с препоръки
/review текст на отзива – отговор на отзив в Google
/newsletter [тема] – месечен бюлетин: преглед, тест до теб и изпращане до абонатите с бутон
/newproduct линк 24.99 – нов продукт от страницата на доставчика (или снимка с надпис „нов продукт 24.99“)
/olx iphone 16 128gb – обява за OLX / Marketplace (и за употребяван: /olx употребяван iPhone 13 128GB батерия 86% 650€)
/gbp [тема] – пост за Google Business (Google Maps)
/tech galaxy a55 не зарежда R-… – помощ за диагностика и вътрешна бележка към ремонта
/check – проверка на сайта (страници, цени, снимки, затворен сайт); пуска се и всяка нощ
/ai нов – започни нов разговор · /agents – настройки
Към „Пиши на колега“ и новите запитвания идва чернова на отговор с бутон „Изпрати“. В понеделник сутрин – анализ и публикации, на 1-во число – чернова на бюлетина.
Агентите не променят нищо сами – само след твоя бутон.

Може и на кирилица без наклонена черта: „днес“, „чакащи“, „цена a56 329“, „няма a56“, „анализ“, „публикации“.
Промените по цените се виждат в сайта до минута и се отбелязват като проверени.`;

// ---------- кратки действия за бутоните (callback_data е до 64 байта) ----------
async function saveAction(store, a) {
  const key = randomBytes(6).toString("base64url");
  await store.setJSON("tgact/" + key, { ...a, at: new Date().toISOString() });
  return key;
}

async function orderText(o) {
  const L = statusLabels(o.type);
  const head = `${{ order: "🛒 Поръчка", repair: "🔧 Ремонт", inquiry: "✉️ Запитване", withdrawal: "↩️ Отказ от договор" }[o.type] || ""} ${o.ref}\nСтатус: ${L[o.status] || o.status}${o.tracking ? `\nТоварителница: ${o.tracking}` : ""}`;
  return `${head}\n\n${o.text || ""}`.slice(0, 3900);
}
const replyRow = (o) => [{ text: "✍️ Отговори на клиента", callback_data: "r|" + o.ref }];
const kb = (o) => [...statusKeyboard(o, statusLabels(o.type)), replyRow(o), ...(o.type === "order" && o.status !== "cancelled" ? [[{ text: "📄 Проформа", callback_data: "f|pf|" + o.ref }, { text: `🧾 Фактура${o.invoices?.length ? " ✓" : ""}`, callback_data: "f|inv|" + o.ref }]] : [])];

async function reply(chat, text, keyboard) { return notify(text, keyboard, chat); }

async function storeInfoSafe() {
  try { const { storeInfo } = await import("../lib/mail.mjs"); return await storeInfo(); } catch { return { phone: "0893 933 338" }; }
}

async function sendNote(store, chat, ref, note) {
  const o = await store.get("o/" + ref, { type: "json" });
  if (!o) return reply(chat, `Няма заявка ${ref}.`);
  // запитване, на което отговаряме за първи път → статус „Отговорено“
  const r = await updateOrder(store, ref, { note, ...(o.type === "inquiry" && o.status === "new" ? { status: "answered" } : {}) });
  const how = [r.mailed && "✉️ имейл", r.pushed && "🔔 известие"].filter(Boolean).join(" и ");
  return reply(chat, `✅ ${ref}: отговорът е изпратен${how ? " – " + how : ""} и се вижда в „Проследяване“.${o.customer?.email ? (r.mailed ? "" : "\n⚠️ Имейлът не тръгна – провери Brevo или се обади: " + (o.customer?.phone || "")) : `\nКлиентът няма имейл – обади се: ${o.customer?.phone || ""}`}\n\n„${note.slice(0, 300)}${note.length > 300 ? "…" : ""}“`, kb(r.order));
}

async function warrantyCmd(store, req, chat, arg) {
  const m = arg.match(/^((?:GD|R|Z|W)-\d{6}-\d{4})(?:\s+([0-9A-Za-z/-]{6,40}))?(?:\s+(\d{1,3})\s*(?:м|мес|месеца)?)?(?:\s+(нова))?$/i);
  if (!m) return reply(chat, "Напиши: /warranty GD-261207-1850 356789012345678 24\n(IMEI и месеците са по желание – по подразбиране 24 месеца)");
  const ref = m[1].toUpperCase(), o = await store.get("o/" + ref, { type: "json" });
  if (!o) return reply(chat, `Няма заявка ${ref}.`);
  if (o.warranties?.length && !m[4]) return reply(chat, `Към ${ref} вече има карта: ${o.warranties.join(", ")}.\nЗа още една добави „нова“ накрая.`);
  const months = Math.min(120, Number(m[3]) || 24);
  const items = (o.items || []).map((i, k) => ({ name: i.name, variant: i.variant, id: i.id, imei: k === 0 && m[2] ? m[2] : "", months }));
  if (!items.length) items.push({ name: o.device || "Устройство", imei: m[2] || "", months });
  const r = await saveWarranty(store, { ref, customer: o.customer, items, date: sofiaDay(new Date()) });
  if (r.error) return reply(chat, "Картата не можа да бъде издадена (липсват данни).");
  return reply(chat, `🧾 Гаранционна карта ${r.warranty.no}\n${items.map((i) => `• ${i.name}${i.imei ? " · IMEI " + i.imei : ""} · ${i.months} мес.`).join("\n")}\nКлиент: ${o.customer?.name || ""}\n\nПечат: ${siteOf(req)}/admin.html#w=${r.warranty.no}`);
}

async function promosList(store, chat) {
  const o = await loadOverrides();
  const P = o.promos || [];
  if (!P.length) return reply(chat, "Няма промо кодове. Създай с /promo KOLEDA10 10% до 31.12");
  const lines = [];
  for (const p of P.slice(0, 25)) {
    const code = String(p.code || "").toUpperCase(), used = Number(await store.get("promo-uses/" + code)) || 0;
    const expired = p.until && new Date(p.until + "T23:59:59+02:00") < new Date();
    lines.push(`${p.active === false ? "⏸" : expired ? "⌛" : "✅"} ${code} – ${p.kind === "fixed" ? eur(p.value) : p.value + "%"}${p.until ? ` до ${p.until.split("-").reverse().join(".")}` : ""}${p.min ? `, над ${eur(p.min)}` : ""} · използван ${used}${p.limit ? "/" + p.limit : ""} пъти`);
  }
  return reply(chat, `🎟️ Промо кодове\n${lines.join("\n")}\n\n✅ активен · ⏸ изключен · ⌛ изтекъл`);
}

const SCOPE = { телефони: "phones", аксесоари: "accessories", таблети: "tablets" };
async function promoCmd(store, chat, arg) {
  const [rawCode, ...rest] = arg.split(/\s+/);
  const code = String(rawCode || "").toUpperCase();
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) return reply(chat, "Напиши: /promo KOLEDA10 10% до 31.12\nКодът е от 3 до 20 латински букви и цифри.");
  const o = await loadOverrides();
  const exists = (o.promos || []).find((x) => String(x.code || "").toUpperCase() === code);
  const t = rest.join(" ").toLowerCase();
  if (/^(off|изключи|спри)$/.test(t) || /^(on|включи|пусни)$/.test(t)) {
    if (!exists) return reply(chat, `Няма код ${code}.`);
    const on = /^(on|включи|пусни)$/.test(t);
    await applyChange({ entries: [{ op: "promo", id: code, value: { code, active: on } }] });
    return reply(chat, `🎟️ ${code} е ${on ? "включен" : "изключен"}.`);
  }
  const v = t.match(/(\d+(?:[.,]\d{1,2})?)\s*(%|€|eur|евро|лв)/);
  if (!v) return reply(chat, "Липсва отстъпката: напр. „10%“ или „15€“.");
  const kind = v[2] === "%" ? "percent" : "fixed", value = Number(v[1].replace(",", "."));
  if (kind === "percent" && (value <= 0 || value > 90)) return reply(chat, "Процентът трябва да е между 1 и 90.");
  let until = "";
  const d = t.match(/до\s+(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?/);
  if (d) {
    const now = new Date(), y0 = Number(sofiaDay(now).slice(0, 4));
    let y = d[3] ? Number(d[3].length === 2 ? "20" + d[3] : d[3]) : y0;
    until = `${y}-${d[2].padStart(2, "0")}-${d[1].padStart(2, "0")}`;
    if (!d[3] && until < sofiaDay(now)) until = `${y + 1}${until.slice(4)}`;
    if (isNaN(Date.parse(until))) return reply(chat, "Датата не е вярна. Пример: до 31.12");
  }
  const min = Number((t.match(/над\s+(\d+(?:[.,]\d+)?)/) || [])[1]?.replace(",", ".")) || "";
  const limit = Number((t.match(/(\d+)\s*пъти/) || [])[1]) || "";
  const scope = Object.entries(SCOPE).find(([k]) => t.includes(k))?.[1] || "all";
  const promo = { code, kind, value, until, min, limit, scope, active: true, title: exists?.title || "" };
  await applyChange({ entries: [{ op: "promo", id: code, value: promo }] });
  return reply(chat, `🎟️ ${exists ? "Променен" : "Нов"} промо код ${code}: −${kind === "percent" ? value + "%" : eur(value)}${scope !== "all" ? ` (само ${Object.keys(SCOPE).find((k) => SCOPE[k] === scope)})` : ""}${min ? `, при поръчка над ${eur(min)}` : ""}${until ? `, до ${until.split("-").reverse().join(".")} вкл.` : ", без краен срок"}${limit ? `, най-много ${limit} пъти` : ""}.\nКлиентите го въвеждат при поръчката. Изключване: /promo ${code} off`);
}

// ---------- меню с бутони ----------
const B = (text, data) => ({ text, callback_data: data });
const MENUS = {
  main: ["📋 Меню на GDMobil бота\nИзбери раздел:", [
    [B("📊 Справки", "m|rep"), B("🛒 Поръчки", "m|ord")],
    [B("🏷️ Продукти", "m|prod"), B("🎟️ Промо кодове", "m|promo")],
    [B("🧠 AI агенти", "m|ai"), B("⚙️ Настройки", "m|set")],
  ]],
  rep: ["📊 Справки", [
    [B("Днес", "c|today"), B("Вчера", "c|yesterday")],
    [B("Последните 7 дни", "c|week"), B("Този месец", "c|month")],
    [B("⏳ Чакащи заявки", "c|pending"), B("📅 Часове в сервиза", "c|appointments")],
    [B("⬅️ Назад", "m|main")],
  ]],
  ord: ["🛒 Поръчки и ремонти", [
    [B("🔎 Поръчка по номер", "p|order"), B("⏳ Чакащи", "c|pending")],
    [B("🚚 Товарителница", "p|ttn"), B("📝 Бележка до клиента", "p|note")],
    [B("💬 Оферта за ремонт", "p|quote"), B("🧾 Гаранционна карта", "p|warranty")],
    [B("⬅️ Назад", "m|main")],
  ]],
  prod: ["🏷️ Продукти", [
    [B("🔎 Търси продукт", "p|find"), B("🏷️ Смени цена", "p|price")],
    [B("✅ В наличност", "p|stock"), B("⏳ По заявка", "p|nostock")],
    [B("💸 Намаление", "p|sale"), B("👀 Кой чака намаление", "c|watching")],
    [B("⬅️ Назад", "m|main")],
  ]],
  promo: ["🎟️ Промо кодове", [
    [B("📋 Всички кодове", "c|promos"), B("➕ Нов код", "p|promo")],
    [B("⏸ Изключи код", "p|promooff"), B("▶️ Включи код", "p|promoon")],
    [B("⬅️ Назад", "m|main")],
  ]],
  ai: ["🧠 AI агенти\nМожеш и просто да пишеш на бота свободно.", [
    [B("💬 Питай асистента", "p|ai"), B("🧹 Нов разговор", "c|ainew")],
    [B("📣 Публикации за седмицата", "c|posts"), B("📣 Публикации по тема", "p|posts")],
    [B("📈 Анализ на седмицата", "c|analyze"), B("⭐ Отговор на отзив", "p|review")],
    [B("✉️ Бюлетин за месеца", "c|newsletter"), B("✉️ Бюлетин по тема", "p|newsletter")],
    [B("🆕 Нов продукт", "p|newproduct"), B("📋 Обява OLX", "p|olx")],
    [B("📍 Пост Google Business", "c|gbp"), B("🔧 Помощ за ремонт", "p|tech")],
    [B("🔍 Проверка на сайта", "c|check"), B("⬅️ Назад", "m|main")],
  ]],
  set: ["⚙️ Настройки", [
    [B("🛠 Затвори сайта", "m|mnt"), B("🔓 Отвори сайта", "c|open")],
    [B("🧠 AI агенти – вкл./изкл.", "c|agents"), B("☀️ Сутрешен отчет сега", "c|morning")],
    [B("⌨️ Покажи долните бутони", "c|showkb"), B("🙈 Скрий долните бутони", "c|hidekb")],
    [B("❓ Всички команди", "c|help"), B("⬅️ Назад", "m|main")],
  ]],
};
MENUS.mnt = ["🛠 Затвори сайта за обновяване\nКлиентите виждат екран с таймер; сайтът се отваря сам след това.", [
  [B("30 мин", "x|30m"), B("1 час", "x|1h"), B("2 часа", "x|2h")],
  [B("6 часа", "x|6h"), B("До утре 09:00", "x|tm"), B("Без таймер", "x|none")],
  [B("📊 Сега отворен ли е?", "c|site"), B("⬅️ Назад", "m|set")],
]];
// команди, които искат още данни: бот пита, ти отговаряш в полето
const PROMPTS = {
  order: ["Номер на поръчката", "GD-261207-1850"], ttn: ["Номер на поръчката и товарителницата", "GD-261207-1850 1055123456"],
  note: ["Номер и бележка до клиента", "GD-261207-1850 Телефонът пристига в четвъртък"], quote: ["Номер, цена и срок", "R-261207-1234 89 2 дни"],
  warranty: ["Номер, IMEI и месеци", "GD-261207-1850 356789012345678 24"], find: ["Модел", "galaxy a56"], price: ["Модел и нова цена", "s26 ultra 1149"],
  stock: ["Модел, който е в наличност", "a56"], nostock: ["Модел, който е по заявка", "a56"], sale: ["Модел и % намаление (0 = махни)", "s26 ultra 10"],
  promo: ["Код, отстъпка и по желание срок, минимум, брой", "KOLEDA10 10% до 31.12"], promooff: ["Кой код да изключа", "KOLEDA10"], promoon: ["Кой код да включа", "KOLEDA10"],
  ai: ["Въпрос към асистента", "колко продадохме тази седмица?"],
  newproduct: ["Линк към продукта при доставчика и цена в €", "https://… 24.99"], olx: ["Продукт от сайта или описание на употребяван телефон", "iphone 16 128gb"],
  tech: ["Модел и симптом (и номер R-…, ако има)", "galaxy a55 не зарежда, ток 0.1A"], posts: ["Тема на публикациите", "коледни подаръци"], newsletter: ["Тема на бюлетина", "подаръци за празниците"], review: ["Текстът на отзива", "Много бързо ми смениха екрана!"],
};
const BOTTOM = { "📋 Меню": "menu", "📊 Днес": "today", "⏳ Чакащи": "pending", "🧠 Питай AI": "?ai" };
const bottomKb = () => ({ keyboard: [[{ text: "📋 Меню" }, { text: "📊 Днес" }], [{ text: "⏳ Чакащи" }, { text: "🧠 Питай AI" }]], resize_keyboard: true, is_persistent: true });

const sendMenu = (chat, key = "main") => reply(chat, MENUS[key][0], MENUS[key][1]);
function askFor(chat, cmd) {
  const [label, ex] = PROMPTS[cmd];
  return tg("sendMessage", { chat_id: chat, text: `✏️ /${cmd} – ${label}\nНапиши го в полето отдолу. Пример: ${ex}`, reply_markup: { force_reply: true, input_field_placeholder: ex.slice(0, 64) } });
}
/** Отговор на въпрос от менюто („✏️ /команда – …“). */
function promptAnswer(m) {
  const head = String(m.reply_to_message?.text || "");
  const np = head.match(/^✏️ \/npprice ([a-f0-9]{10}) – /);
  if (np) return `npprice ${np[1]} ${String(m.text || "").trim()}`;
  const c = (head.match(/^✏️ \/(\w+) – /) || [])[1];
  if (!c || !PROMPTS[c]) return null;
  const t = String(m.text || "").trim();
  if (c === "promooff" || c === "promoon") return `promo ${t} ${c === "promooff" ? "off" : "on"}`;
  return `${c} ${t}`;
}

// ---------- „Reply“ в Telegram: отговор в чата на сайта или бележка към поръчка ----------
async function onReply(store, chat, m) {
  const id = m.reply_to_message?.message_id;
  const text = String(m.text || "").trim();
  const chatlog = getStore({ name: "gdmobil-chatlog", consistency: "strong" });
  const map = id && (await chatlog.get("tgmsg/" + id, { type: "json" }));
  if (map?.cid) {
    const c = (await chatlog.get("live/" + map.cid, { type: "json" })) || { msgs: [] };
    c.msgs.push({ who: "s", text: text.slice(0, 1500), at: new Date().toISOString() });
    c.at = new Date().toISOString();
    await chatlog.setJSON("live/" + map.cid, c);
    return reply(chat, "✓ Изпратено в чата на клиента. Ако страницата му е затворена, ще го види, когато отвори чата отново.");
  }
  // само отговор на известие за една заявка (не на справка със списък): първият ред без предупрежденията
  const head = String(m.reply_to_message?.text || "").split("\n").find((l) => l.trim() && !l.startsWith("⚠️")) || "";
  const ref = /^(🛒|🔧|✉️|↩️|📅|📝|🚚|💬|✍️ Отговор към клиента|🤖 Чернова на отговор за )/.test(head) ? (head.match(REF_RX) || [])[1] : null;
  if (ref && !text.startsWith("/")) return sendNote(store, chat, ref.toUpperCase(), text);
  return null;
}

// ---------- команди ----------
async function command(store, req, chat, text, context) {
  const btn = BOTTOM[text.trim()];
  if (btn === "?ai") return askFor(chat, "ai");
  if (btn) text = btn;
  const raw = text.trim().replace(/^\//, "").replace(/^(\S+)@\S+/, "$1");
  const [first, ...rest] = raw.split(/\s+/);
  let cmd = first.toLowerCase();
  cmd = ALIAS[cmd] || cmd;
  const arg = rest.join(" ").trim();
  const index = () => store.get("index", { type: "json" }).then((x) => x || []);
  const today = sofiaDay(new Date());

  if (cmd === "npprice") { // цена за чернова на нов продукт
    const m = arg.match(/^([a-f0-9]{10})\s+(\d+(?:[.,]\d{1,2})?)/);
    const np = m && (await store.get("np/" + m[1], { type: "json" }));
    if (!np) return reply(chat, "Не намерих черновата. Напиши цената като число, напр. 24.99.");
    const price = Math.round(Number(m[2].replace(",", ".")) * 100) / 100;
    if (!(price > 0) || price > 20000) return reply(chat, "Цената не изглежда вярна.");
    np.price = price; await store.setJSON("np/" + np.id, np);
    return showDraft(store, siteOf(req), np);
  }
  if (!COMMANDS.some(([c]) => c === cmd)) {
    const m = raw.match(REF_RX); // само номер на поръчка
    if (m && raw.length < 20) return command(store, req, chat, "order " + m[1], context);
    if (text.trim().startsWith("/") || raw.length < 2) return reply(chat, "Не разбрах командата. Напиши /help за списъка.");
    // кратко име на модел („a56“, „iphone 16 pro“) = търсене; всичко друго – към AI асистента
    if (raw.split(/\s+/).length <= 3 && !/\?/.test(raw)) {
      const [base, o] = await Promise.all([loadBase(siteOf(req)), loadOverrides()]);
      if (findProducts(base, o, raw).length || !agentsOn()) return command(store, req, chat, "find " + raw, context);
    }
    if (!agentsOn()) return command(store, req, chat, "find " + raw, context);
    return toAgent(chat, { task: "ask", text: raw }, context);
  }
  if (cmd === "ai") {
    if (/^(нов|new|reset|изчисти)$/i.test(arg)) { await store.delete("agent/conv"); return reply(chat, "🧠 Нов разговор с асистента. Питай каквото искаш."); }
    if (!arg) return reply(chat, "Пиши въпроса си, напр. „колко поръчки имахме тази седмица?“ – може и без /ai.");
    return toAgent(chat, { task: "ask", text: arg }, context);
  }
  if (cmd === "posts") return toAgent(chat, { task: "posts", topic: arg }, context, "📣 Подготвям публикациите – до 1–2 минути…");
  if (cmd === "newsletter") return toAgent(chat, { task: "newsletter", topic: arg }, context, "✉️ Подготвям бюлетина – до 2–3 минути…");
  if (cmd === "analyze") return toAgent(chat, { task: "analyze" }, context, "📈 Анализирам продажбите, клиентите и каталога – до 2–3 минути…");
  if (cmd === "review") {
    if (arg.length < 5) return reply(chat, "Постави текста на отзива: /review Много бързо ми смениха екрана…");
    return toAgent(chat, { task: "review", text: arg }, context, "⭐ Пиша отговор…");
  }
  if (cmd === "agents") return agentsMenu(store, chat);
  if (cmd === "help") return reply(chat, HELP);
  if (cmd === "site") return reply(chat, await siteState(), mntKb(await siteOn()));
  if (cmd === "open") {
    const was = await siteOn();
    await applyChange({ entries: [{ op: "maintenance", id: "site", value: { on: false, until: "", text: "" } }] });
    return reply(chat, was ? "🔓 Сайтът е отворен за клиентите (до минута се вижда навсякъде)." : "🔓 Сайтът вече е отворен.");
  }
  if (cmd === "close") {
    const until = parseUntil(arg);
    if (until === null) return reply(chat, "Не разбрах времето. Пример: /close 2ч · /close 30мин · /close до 18:30 · /close до 10.12 09:00 · /close (без таймер)");
    if (until && until <= Date.now()) return reply(chat, "Това време вече е минало. Пример: /close до 18:30");
    if (until && until - Date.now() > 31 * 864e5) return reply(chat, "Най-много 31 дни напред.");
    const cur = (await loadOverrides()).store?.maintenance || {};
    await applyChange({ entries: [{ op: "maintenance", id: "site", value: { on: true, until: until ? new Date(until).toISOString() : "", text: cur.text || "", since: new Date().toISOString() } }] });
    return reply(chat, `🛠 Сайтът е затворен за клиентите${until ? " до " + sofiaWhen(until) + ".\nОтваря се сам, когато времето изтече." : " (без таймер)."}\nТи (в браузъра с админ панела) го виждаш нормално.`, mntKb(true));
  }
  if (cmd === "menu") return sendMenu(chat);
  if (raw.toLowerCase() === "start" || cmd === "start") {
    await tg("sendMessage", { chat_id: chat, text: "👋 Здравей! Бутоните отдолу са винаги под ръка, а „📋 Меню“ отваря всичко.", reply_markup: bottomKb() });
    return sendMenu(chat);
  }
  if (cmd === "today") return reply(chat, periodReport(await index(), today, today, `Днес (${today.slice(8)}.${today.slice(5, 7)})`));
  if (cmd === "yesterday") { const d = sofiaDay(new Date(Date.now() - 864e5)); return reply(chat, periodReport(await index(), d, d, `Вчера (${d.slice(8)}.${d.slice(5, 7)})`)); }
  if (cmd === "week") return reply(chat, periodReport(await index(), sofiaDay(new Date(Date.now() - 6 * 864e5)), today, "Последните 7 дни"));
  if (cmd === "month") return reply(chat, periodReport(await index(), today.slice(0, 8) + "01", today, "Този месец"));
  if (cmd === "pending") {
    const p = pendingReport(await index());
    const rows = [];
    for (let i = 0; i < p.refs.length; i += 3) rows.push(p.refs.slice(i, i + 3).map((r) => ({ text: r, callback_data: "o|" + r })));
    return reply(chat, p.text, rows);
  }
  if (cmd === "appointments") return reply(chat, await appointmentsReport(store, [today, sofiaDay(new Date(Date.now() + 864e5))]));
  if (cmd === "order") {
    const ref = (arg.match(REF_RX) || [])[1]?.toUpperCase();
    if (!ref) return reply(chat, "Напиши номера: /order GD-261207-1850");
    const o = await store.get("o/" + ref, { type: "json" });
    return o ? reply(chat, await orderText(o), kb(o)) : reply(chat, `Няма заявка ${ref}.`);
  }
  if (cmd === "ttn") {
    const m = arg.match(/^((?:GD|R|Z|W)-\d{6}-\d{4})\s+(.{4,60})$/i);
    if (!m) return reply(chat, "Напиши: /ttn GD-261207-1850 1234567890");
    const ref = m[1].toUpperCase(), o = await store.get("o/" + ref, { type: "json" });
    if (!o) return reply(chat, `Няма заявка ${ref}.`);
    const body = { tracking: m[2].trim() };
    if (o.type === "order" && ["new", "confirmed"].includes(o.status)) body.status = "shipped";
    const r = await updateOrder(store, ref, body);
    return reply(chat, `🚚 ${ref}: товарителница ${body.tracking}${body.status ? " · статус „Изпратена“" : ""}\n${r.mailed ? "✉️ Клиентът получи имейл." : "Клиентът няма имейл – обади се или изпрати SMS."}`, kb(r.order));
  }
  if (cmd === "note") {
    const m = arg.match(/^((?:GD|R|Z|W)-\d{6}-\d{4})\s+([\s\S]{2,300})$/i);
    if (!m) return reply(chat, "Напиши: /note GD-261207-1850 Телефонът пристига в четвъртък");
    return sendNote(store, chat, m[1].toUpperCase(), m[2].trim());
  }
  if (cmd === "quote") {
    const m = arg.match(/^((?:GD|R|Z|W)-\d{6}-\d{4})\s+(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|евро)?\s*(.{0,80})$/i);
    if (!m) return reply(chat, "Напиши: /quote R-261207-1234 89 2 дни");
    const ref = m[1].toUpperCase(), o = await store.get("o/" + ref, { type: "json" });
    if (!o) return reply(chat, `Няма заявка ${ref}.`);
    const price = Number(m[2].replace(",", ".")), term = m[3].trim();
    const S = await storeInfoSafe();
    const note = `Цена на ремонта: ${eur(price)}${term ? ` · Срок: ${term}` : ""}. Ремонтираме само след твоето потвърждение – обади се на ${S.phone} или отговори на това писмо.`;
    const r = await updateOrder(store, ref, { status: o.type === "repair" ? "quote" : undefined, note });
    return reply(chat, `💬 ${ref}: оферта ${eur(price)}${term ? ", " + term : ""}${o.type === "repair" ? " · статус „Изпратена оферта“" : ""}\n${r.mailed ? "✉️ Клиентът получи имейл." : `Клиентът няма имейл – обади се: ${o.customer?.phone || ""}`}`, kb(r.order));
  }
  if (cmd === "warranty") return warrantyCmd(store, req, chat, arg);
  if (cmd === "watching") return reply(chat, await watchingReport(store));
  // ---------- нови AI агенти ----------
  if (cmd === "newproduct") {
    const url = (arg.match(/https?:\/\/\S+/i) || [])[0] || "";
    const rest = arg.replace(url, " ").trim();
    const pm = rest.match(/(?:^|\s)(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:€|eur|евро)?\s*$/i);
    if (!url) return askFor(chat, "newproduct");
    return toAgent(chat, { task: "newproduct", url, text: rest.replace(pm?.[0] || "", "").trim(), price: pm ? Number(pm[1].replace(",", ".")) : null }, context, "🆕 Чета страницата и правя картата на продукта… (до минута)");
  }
  if (cmd === "olx") return arg ? toAgent(chat, { task: "olx", text: arg }, context) : askFor(chat, "olx");
  if (cmd === "gbp") return toAgent(chat, { task: "gbp", topic: arg }, context);
  if (cmd === "tech") return arg ? toAgent(chat, { task: "tech", text: arg }, context) : askFor(chat, "tech");
  if (cmd === "check") return toAgent(chat, { task: "check" }, context, "🔍 Проверявам сайта… (до минута)");
  if (cmd === "promos") return promosList(store, chat);
  if (cmd === "promo") return promoCmd(store, chat, arg);
  // ---------- продукти ----------
  let value = null, q = arg;
  if (cmd === "price") {
    const m = arg.match(/^(.*\S)\s+(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|евро|лв)?$/i);
    if (!m) return reply(chat, "Напиши модела и новата цена: /price s26 ultra 1199");
    q = m[1]; value = Math.round(Number(m[2].replace(",", ".")) * 100) / 100;
    if (!(value > 0) || value > 20000) return reply(chat, "Цената не изглежда вярна.");
  }
  if (cmd === "sale") {
    const m = arg.match(/^(.*\S)\s+(\d{1,2})\s*%?$/);
    if (!m) return reply(chat, "Напиши модела и процента: /sale s26 ultra 10 (0 = без намаление)");
    q = m[1]; value = Number(m[2]);
    if (value > 90) return reply(chat, "Намалението може да е до 90%.");
  }
  if (!q) return reply(chat, `Напиши и модела, напр. /${cmd} galaxy a56`);
  const [base, o] = await Promise.all([loadBase(siteOf(req)), loadOverrides()]);
  const found = findProducts(base, o, q);
  if (!found.length) return reply(chat, `Не намерих „${q}“. Опитай с по-малко думи, напр. „s26 ultra“.`);
  const op = cmd === "price" ? "price" : cmd === "stock" ? "stock" : cmd === "nostock" ? "stock" : cmd === "sale" ? "sale" : "find";
  if (cmd === "stock") value = 1; if (cmd === "nostock") value = 0;
  if (found.length > 1) {
    const top = found.slice(0, 8);
    const rows = [];
    for (const p of top) rows.push([{ text: p.name.slice(0, 60), callback_data: "a|" + (await saveAction(store, { kind: "pick", op, value, g: p.g, q })) }]);
    return reply(chat, `Намерих ${found.length} модела за „${q}“${found.length > 8 ? " (първите 8)" : ""}. Избери:`, rows);
  }
  return productStep(store, chat, found[0], o, op, value);
}

/** Показва модела и бутоните за избор на варианти (или само информацията при /find). */
async function productStep(store, chat, p, o, op, value) {
  const info = productText(p, o);
  if (op === "find") {
    return reply(chat, info, [[
      { text: "🏷️ Смени цена", callback_data: "a|" + (await saveAction(store, { kind: "askprice", g: p.g, name: p.name })) },
      { text: "✅ Наличен", callback_data: "a|" + (await saveAction(store, { kind: "pick", op: "stock", value: 1, g: p.g })) },
      { text: "⏳ По заявка", callback_data: "a|" + (await saveAction(store, { kind: "pick", op: "stock", value: 0, g: p.g })) },
    ]]);
  }
  if (op === "sale") {
    const ex = p.rows.slice(0, 3).map((r) => { const st = variantState(r, { ...o, labels: { ...(o.labels || {}), sale: { ...(o.labels?.sale || {}), [p.g]: value } } }); return `${eur(st.base)} → ${eur(value ? st.final : st.base)}`; });
    const cur = o.labels?.sale?.[p.g];
    return reply(chat, `${info}\n\n${value ? `Намаление −${value}% за целия модел${cur ? ` (сега −${cur}%)` : ""}.\nПример: ${ex.join(", ")}` : `Махане на намалението${cur ? ` (сега −${cur}%)` : " (няма намаление в момента)"}.`}\nНай-ниската цена за 30 дни се показва автоматично.`,
      [[{ text: value ? `✓ Потвърди −${value}%` : "✓ Махни намалението", callback_data: "a|" + (await saveAction(store, { kind: "apply", op: "sale", value, g: p.g, ids: [], name: p.name, label: "целия модел" })) }]]);
  }
  const what = op === "price" ? `нова цена ${eur(value)}` : value ? "в наличност" : "по заявка";
  const rows = [];
  for (const c of variantChoices(p)) rows.push([{ text: c.label.slice(0, 60), callback_data: "a|" + (await saveAction(store, { kind: "apply", op, value, g: p.g, ids: c.ids, name: p.name, label: c.label })) }]);
  if (rows.length === 1 && p.rows.length === 1) rows[0][0].text = `✓ Потвърди: ${what}`;
  return reply(chat, `${info}\n\nЗа кои варианти: ${what}?`, rows);
}

// ---------- AI агенти ----------
async function toAgent(chat, payload, context, wait) {
  if (!process.env.ANTHROPIC_API_KEY) return reply(chat, "AI агентите използват ANTHROPIC_API_KEY (същия като чата в сайта). Добави го в Netlify и пусни сайта отново.");
  const ok = await startAgent(payload, context);
  if (!ok) return reply(chat, "⚠️ AI агентът не можа да стартира. Опитай отново след малко.");
  if (wait) return reply(chat, wait);
  return tg("sendChatAction", { chat_id: chat, action: "typing" });
}
const agentsKb = (cfg) => [
  [{ text: `${cfg.drafts ? "✅" : "⬜"} Чернови на отговори (чат и запитвания)`, callback_data: "g|drafts" }],
  [{ text: `${cfg.weekly ? "✅" : "⬜"} Понеделник: анализ и публикации`, callback_data: "g|weekly" }],
  [{ text: `${cfg.newsletter ? "✅" : "⬜"} 1-во число: чернова на бюлетина`, callback_data: "g|newsletter" }],
  [{ text: `${cfg.cartai ? "✅" : "⬜"} Лично писмо за незавършена поръчка`, callback_data: "g|cartai" }],
  [{ text: `${cfg.gbp ? "✅" : "⬜"} Понеделник: пост за Google Business`, callback_data: "g|gbp" }],
  [{ text: `${cfg.check ? "✅" : "⬜"} Нощна проверка на сайта (03:00)`, callback_data: "g|check" }],
];
async function agentsMenu(store, chat) {
  if (!agentsOn()) return reply(chat, "AI агентите са изключени – липсва ANTHROPIC_API_KEY в Netlify.");
  const cfg = await agentConfig();
  const used = Number(await store.get("agent/count/" + sofiaDay(new Date()))) || 0;
  return reply(chat, `🧠 AI агенти (Claude)\nДнес: ${used} от ${Number(process.env.AGENT_DAILY_LIMIT) || 150} пускания (лимитът се сменя с AGENT_DAILY_LIMIT в Netlify).\n\nАгентите само предлагат – промени и съобщения до клиенти тръгват след твоя бутон.\nНатисни, за да включиш или изключиш:`, agentsKb(cfg));
}

/** Изпълнява едно потвърдено предложение на агент. Връща ред за отчета. */
async function execAgent(store, req, act) {
  if (act.op === "inote") {
    const o = await store.get("o/" + act.ref, { type: "json" });
    if (!o) return `✖️ ${act.ref}: няма такава заявка`;
    const day = new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date());
    await updateOrder(store, act.ref, { internalNote: `${o.internalNote ? o.internalNote + "\n" : ""}[${day}] ${act.note}`.slice(-2000), notify: false });
    return `✅ ${act.label} (вижда се само в админ панела)`;
  }
  if (act.op === "order") {
    const r = await updateOrder(store, act.ref, { status: act.status, note: act.note, tracking: act.tracking });
    if (!r) return `✖️ ${act.ref}: няма такава заявка`;
    const mail = act.note || act.status || act.tracking ? (r.mailed ? " · ✉️ имейл до клиента" : r.order.customer?.email ? "" : " · клиентът няма имейл") : "";
    return `✅ ${act.label}${mail}`;
  }
  if (act.op === "promo") { await applyChange({ entries: [{ op: "promo", id: act.promo.code, value: act.promo }] }); return `✅ ${act.label}`; }
  if (act.op === "sale") { await applyChange({ entries: [{ op: "sale", id: act.g, value: act.value }], g: act.g }); return `✅ ${act.label}`; }
  const base = await loadBase(siteOf(req));
  const ids = (act.ids || []).filter((id) => (base.rows || []).some((r) => r.id === id && gkey(r) === act.g));
  if (!ids.length) return `✖️ ${act.name}: продуктът вече не е в каталога`;
  await applyChange({ op: act.op, ids, value: act.value, g: act.g });
  return `✅ ${act.label}`;
}

async function agentCallback(store, req, q, chat, key, act, answer, context) {
  const dropButton = () => {
    const kbd = (q.message?.reply_markup?.inline_keyboard || []).map((r) => r.filter((b) => b.callback_data !== q.data)).filter((r) => r.length);
    return tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: kbd } });
  };
  if (act.kind === "repost") { await answer("Пиша нов вариант…"); return startAgent({ task: "post_again", topic: act.topic || "", text: act.text }, context); }
  if (act.kind === "again") { await answer("Пиша нов вариант…"); return startAgent({ task: act.task, text: act.text, topic: act.text, previous: act.prev }, context); }
  if (act.kind === "npprice") { await answer(); return tg("sendMessage", { chat_id: chat, text: `✏️ /npprice ${act.id} – Цена в € за „${String(act.name).slice(0, 80)}“\nНапиши я в полето отдолу. Пример: 24.99`, reply_markup: { force_reply: true, input_field_placeholder: "24.99" } }); }
  if (act.kind === "npdrop" || act.kind === "nppub") {
    const np = await store.get("np/" + act.id, { type: "json" });
    if (!np || np.status !== "draft") return answer(np?.status === "published" ? "Вече е публикуван" : "Черновата я няма");
    if (act.kind === "npdrop") { await store.setJSON("np/" + act.id, { ...np, status: "dropped" }); await answer("Отказано"); await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }); return; }
    if (!np.price) return answer("Първо задай цена");
    await answer("Публикувам…");
    await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
    return reply(chat, await publishDraft(store, siteOf(req), np, applyChange));
  }
  if (act.done) return answer("Вече е направено");
  if (act.kind === "livesend") {
    const chatlog = getStore({ name: "gdmobil-chatlog", consistency: "strong" });
    const c = await chatlog.get("live/" + act.cid, { type: "json" });
    if (!c) return answer("Разговорът вече не съществува");
    c.msgs.push({ who: "s", text: act.text, at: new Date().toISOString() });
    c.at = new Date().toISOString();
    await chatlog.setJSON("live/" + act.cid, c);
    await store.setJSON("tgact/" + key, { ...act, done: true });
    await answer("✓ Изпратено в чата");
    await dropButton();
    return reply(chat, "✓ Отговорът е в чата на клиента.");
  }
  if (act.kind === "notesend") {
    const o = await store.get("o/" + act.ref, { type: "json" });
    if (!o) return answer("Заявката не е намерена");
    const r = await updateOrder(store, act.ref, { note: act.text, status: o.type === "inquiry" && o.status === "new" ? "answered" : undefined });
    await store.setJSON("tgact/" + key, { ...act, done: true });
    await answer(r.mailed ? "✓ Изпратено" : "Записано");
    await dropButton();
    return reply(chat, `📝 ${act.ref}: отговорът е записан${r.mailed ? " и изпратен по имейл" : " (⚠️ имейлът не тръгна – провери Brevo)"}.`);
  }
  const list = act.kind === "agentall" ? act.keys : [key];
  const lines = [];
  for (const k of list) {
    const x = k === key ? act : await store.get("tgact/" + k, { type: "json" });
    if (!x || x.done) continue;
    try { lines.push(await execAgent(store, req, x)); } catch (e) { lines.push(`✖️ ${x.label}: грешка`); console.log("agent exec", String(e).slice(0, 200)); }
    await store.setJSON("tgact/" + k, { ...x, done: true });
  }
  await store.setJSON("tgact/" + key, { ...act, done: true });
  await answer(lines.length ? "✓ Готово" : "Вече е направено");
  if (act.kind === "agentall") await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  else await dropButton();
  if (lines.length) return reply(chat, lines.join("\n") + (lines.some((l) => /цена|наличност|по заявка|−\d|намаление|Промо/.test(l)) ? "\nВижда се в сайта до минута." : ""));
}

// ---------- месечен бюлетин (черновата я прави AI агентът) ----------
async function newsCallback(store, req, q, chat, a, id, answer, context) {
  if (!/^[a-f0-9]{10}$/.test(id || "")) return answer();
  const d = await store.get("news/" + id, { type: "json" });
  if (!d) return answer("Черновата не е намерена");
  const site = siteOf(req);
  const drop = () => tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
  if (d.status === "sent") { await answer("Вече е изпратен"); return drop(); }
  if (a === "test") {
    await answer("Изпращам…");
    const ok = await newsletterTest(d, site);
    return reply(chat, ok ? `📧 Тестовото писмо е изпратено на ${process.env.MAIL_OWNER || process.env.MAIL_FROM}.` : "⚠️ Тестовото писмо не тръгна – провери Brevo (BREVO_API_KEY и MAIL_FROM) в админ панела.");
  }
  if (a === "again") {
    await answer("Пиша нов вариант…"); await drop();
    await store.setJSON("news/" + id, { ...d, status: "replaced" });
    return toAgent(chat, { task: "newsletter", topic: d.topic || "", previous: `${d.subject}\n${d.title}\n${d.intro}\nПродукти: ${(d.picks || []).map((p) => p.name).join(", ")}` }, context, "✉️ Пиша нов вариант – до 2–3 минути…");
  }
  if (a === "no") { await store.setJSON("news/" + id, { ...d, status: "cancelled" }); await answer("Отказан"); await drop(); return reply(chat, "✖️ Бюлетинът е отказан."); }
  if (d.status !== "draft") { await answer("Черновата вече не е активна"); return drop(); }
  if (a === "send") {
    await answer();
    if (!newsListId()) return reply(chat, "⚠️ Липсва BREVO_LIST_ID в Netlify – номерът на списъка с абонати в Brevo (Contacts → Lists). Добави го и пусни сайта отново.");
    return reply(chat, `✅ Да изпратя ли „${d.subject}“ на всички абонати от списъка в Brevo (№ ${newsListId()})?\nПисмото не може да се върне след изпращане.`,
      [[{ text: "✅ Да, изпрати сега", callback_data: `n|go|${id}` }, { text: "Не", callback_data: `n|keep|${id}` }]]);
  }
  if (a === "keep") { await answer("Добре"); return drop(); }
  if (a === "go") {
    await store.setJSON("news/" + id, { ...d, status: "sending" }); // срещу двойно натискане
    await answer("Изпращам…"); await drop();
    const r = await newsletterSend(d, site);
    await store.setJSON("news/" + id, { ...d, status: r.ok ? "sent" : r.id ? "failed" : "draft", campaignId: r.id || null, sentAt: r.ok ? new Date().toISOString() : null });
    return reply(chat, r.ok ? `✅ Бюлетинът „${d.subject}“ тръгна към абонатите (кампания № ${r.id} в Brevo). Отварянията и кликовете са в Brevo → Campaigns.` : "⚠️ " + r.error, r.ok || r.id ? null : newsKeyboardLite(id));
  }
  return answer();
}
const newsKeyboardLite = (id) => [[{ text: "✅ Опитай пак", callback_data: `n|send|${id}` }, { text: "📧 Тест до мен", callback_data: `n|test|${id}` }]];

// ---------- фактури и проформи ----------
async function sendDoc(chat, inv) {
  const kbd = inv.email ? [[{ text: "✉️ Изпрати на клиента", callback_data: `f|${inv.kind === "invoice" ? "mi" : "mp"}|${inv.kind === "invoice" ? inv.no : inv.ref}` }]] : [];
  const cap = `${inv.kind === "invoice" ? `🧾 Фактура № ${inv.no}` : "📄 Проформа"} · ${inv.ref} · ${eur(inv.total)}\n${inv.buyer.name}${inv.buyer.eik ? ", ЕИК " + inv.buyer.eik : ""}${inv.email ? "" : "\nКлиентът няма имейл – препрати файла сам."}`;
  const ok = await tgFile(await invoicePdf(inv), pdfName(inv), cap, kbd, chat);
  if (!ok) return reply(chat, "⚠️ Файлът не можа да бъде изпратен. Отвори го от админ панела → Поръчки.");
}
async function docCallback(store, q, chat, a, ref, answer) {
  if (a === "pf") { const inv = await proformaOf(ref); await answer(); return inv ? sendDoc(chat, inv) : reply(chat, "Поръчката не е намерена."); }
  if (a === "inv") {
    const o = await store.get("o/" + ref, { type: "json" });
    if (!o) return answer("Поръчката не е намерена");
    await answer();
    const last = o.invoices?.length && (await getInvoice(o.invoices[o.invoices.length - 1]));
    if (last) return sendDoc(chat, last);
    const S = await sellerInfo();
    if (!invoicesReady(S)) return reply(chat, "🧾 Фактурите още не са включени.\nАдмин панел → Магазин и доставка → Фактури: задай началния номер (съгласуван със счетоводството) и отметни „Фактурите са включени“.");
    const next = String(Math.max((Number(await store.get("invseq")) || 0) + 1, S.start)).padStart(10, "0");
    const buyer = o.invoice ? `${o.invoice.company}, ЕИК ${o.invoice.eik}` : `${o.customer?.name || ""} (физическо лице)`;
    return reply(chat, `🧾 Да издам ли фактура № ${next}?\nПоръчка ${ref} · ${eur(o.total)}\nПолучател: ${buyer}\n\nФактурата не може да се изтрие – при грешка се издава кредитно известие.`,
      [[{ text: "✓ Издай фактурата", callback_data: "f|ok|" + ref }, { text: "✖️ Отказ", callback_data: "f|no|" + ref }]]);
  }
  if (a === "no") { await answer("Отказано"); return tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }); }
  if (a === "ok") {
    const o = await store.get("o/" + ref, { type: "json" });
    if (o?.invoices?.length) { await answer("Вече е издадена"); return sendDoc(chat, await getInvoice(o.invoices[o.invoices.length - 1])); }
    const r = await issueInvoice(ref);
    if (r.error) { await answer(); return reply(chat, "⚠️ " + r.error); }
    await answer("✓ Издадена");
    await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
    return sendDoc(chat, r.invoice);
  }
  if (a === "mi" || a === "mp") {
    const inv = a === "mi" ? await getInvoice(ref) : await proformaOf(ref);
    if (!inv) return answer("Документът не е намерен");
    const ok = await mailDocument(inv);
    await answer(ok ? "✓ Изпратено на " + inv.email : "Имейлът не тръгна");
    if (ok) await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
    return reply(chat, ok ? `✉️ ${a === "mi" ? "Фактурата" : "Проформата"} е изпратена на ${inv.email}.` : "⚠️ Имейлът не тръгна – провери Brevo в админ панела.");
  }
  return answer();
}

// ---------- бутони ----------
async function callback(store, req, q, context) {
  const chat = String(q.message?.chat?.id || "");
  const [kind, a, b] = String(q.data || "").split("|");
  const answer = (text) => tg("answerCallbackQuery", { callback_query_id: q.id, text: text ? String(text).slice(0, 190) : undefined });

  if (kind === "m" && MENUS[a]) { // подменю – сменя същото съобщение
    await answer();
    return tg("editMessageText", { chat_id: chat, message_id: q.message.message_id, text: MENUS[a][0], reply_markup: { inline_keyboard: MENUS[a][1] } });
  }
  if (kind === "p" && PROMPTS[a]) { await answer(); return askFor(chat, a); }
  if (kind === "c") { // команда без допълнителни данни
    await answer();
    if (a === "ainew") return command(store, req, chat, "ai нов", context);
    if (a === "morning") { const r = await morningReport(siteOf(req), { force: true }); return r?.ok ? null : reply(chat, "Отчетът не можа да бъде изпратен."); }
    if (a === "showkb") return tg("sendMessage", { chat_id: chat, text: "⌨️ Бутоните са отдолу.", reply_markup: bottomKb() });
    if (a === "hidekb") return tg("sendMessage", { chat_id: chat, text: "🙈 Скрити. Върни ги с /start или от Меню → Настройки.", reply_markup: { remove_keyboard: true } });
    if (COMMANDS.some(([c]) => c === a)) return command(store, req, chat, a, context);
    return;
  }
  if (kind === "g") { // включване/изключване на AI функциите
    const cfg = await agentConfig();
    if (!["drafts", "weekly", "newsletter", "cartai", "gbp", "check"].includes(a)) return answer();
    cfg[a] = !cfg[a];
    await store.setJSON("agent/config", cfg);
    await answer(cfg[a] ? "Включено" : "Изключено");
    return tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: agentsKb(cfg) } });
  }
  if (kind === "x" && !REF_RX.test(a || "")) { // затваряне на сайта от менюто
    await answer();
    const arg = { "30m": "30мин", "1h": "1ч", "2h": "2ч", "6h": "6ч", tm: "до утре 09:00", none: "" }[a];
    if (arg !== undefined) return command(store, req, chat, "close " + arg, context);
  }
  if (kind === "f") return docCallback(store, q, chat, a, b, answer);
  if (kind === "n") return newsCallback(store, req, q, chat, a, b, answer, context);
  if (kind === "o") { // покажи поръчка
    const o = await store.get("o/" + a, { type: "json" });
    await answer();
    return o ? reply(chat, await orderText(o), kb(o)) : reply(chat, `Няма заявка ${a}.`);
  }
  if (kind === "x") { // потвърждение преди отказ
    await answer();
    return tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [[
      { text: "✖️ Да, откажи", callback_data: `s|${a}|${b}` }, { text: "↩️ Назад", callback_data: `k|${a}` },
    ]] } });
  }
  if (kind === "r") { // ✍️ свободен отговор към клиента
    const o = await store.get("o/" + a, { type: "json" });
    if (!o) return answer("Заявката не е намерена");
    await answer();
    const c = o.customer || {}, push = Array.isArray(o.push) && o.push.length;
    const via = [c.email && "✉️ имейл", push && "🔔 известие в браузъра", "📄 „Проследяване“ на сайта"].filter(Boolean).join(" + ");
    return tg("sendMessage", { chat_id: chat, text: `✍️ Отговор към клиента · ${o.ref}\n${c.name || ""}${c.phone ? " · " + c.phone : ""}\nНапиши отговора в полето отдолу (свободен текст).\nЩе стигне до клиента чрез: ${via}.${c.email ? "" : "\n⚠️ Клиентът няма имейл – ако е спешно, обади се."}`,
      reply_markup: { force_reply: true, input_field_placeholder: "Здравейте! …" } });
  }
  if (kind === "k") { // върни бутоните
    const o = await store.get("o/" + a, { type: "json" });
    await answer();
    return o && tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: kb(o) } });
  }
  if (kind === "s") { // смяна на статуса
    const cur = await store.get("o/" + a, { type: "json" });
    if (!cur) return answer("Заявката не е намерена");
    if (cur.status === b) { await answer("Вече е с този статус"); return tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: kb(cur) } }); }
    const r = await updateOrder(store, a, { status: b });
    const L = statusLabels(r.order.type);
    const time = new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date());
    const mail = r.order.customer?.email ? (r.mailed ? " · ✉️ имейл до клиента" : " · ⚠️ имейлът не тръгна") : " · клиентът няма имейл";
    await answer(`${L[b]}${r.mailed ? " – клиентът е уведомен" : ""}`);
    const text = `${String(q.message.text || "").slice(0, 3700)}\n\n➜ ${L[b]} (${time})${mail}`;
    await tg("editMessageText", { chat_id: chat, message_id: q.message.message_id, text, disable_web_page_preview: true, reply_markup: { inline_keyboard: kb(r.order) } });
    if (b === "shipped" && !r.order.tracking) await reply(chat, `Изпрати номера на товарителницата така:\n/ttn ${a} 1234567890`);
    return;
  }
  if (kind === "a") { // действие с продукт
    const act = await store.get("tgact/" + a, { type: "json" });
    if (!act || Date.now() - Date.parse(act.at) > 2 * 864e5) return answer("Бутонът е изтекъл – напиши командата отново");
    if (act.kind === "askprice") { await answer(); return reply(chat, `Напиши новата цена така:\n/price ${act.name} 999`); }
    if (["agent", "agentall", "livesend", "notesend", "repost", "again", "npprice", "npdrop", "nppub"].includes(act.kind)) return agentCallback(store, req, q, chat, a, act, answer, context);
    const [base, o] = await Promise.all([loadBase(siteOf(req)), loadOverrides()]);
    const rows = (base.rows || []).filter((r) => gkey(r) === act.g);
    if (!rows.length) return answer("Продуктът не е намерен");
    const p = productOf(act.g, rows);
    if (act.kind === "pick") { await answer(); return productStep(store, chat, p, o, act.op, act.value); }
    if (act.kind === "apply") {
      if (act.done) return answer("Вече е направено");
      if (act.op === "sale") {
        await applyChange({ entries: [{ op: "sale", id: act.g, value: act.value }], g: act.g });
        await store.setJSON("tgact/" + a, { ...act, done: true });
        await answer("✓ Записано");
        await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
        return reply(chat, act.value ? `🏷️ ${act.name}: намаление −${act.value}%. Вижда се в сайта до минута; абонатите от „Кажи ми при намаление“ получават имейл при дневната проверка (17:05).` : `🏷️ ${act.name}: намалението е махнато.`);
      }
      const ids = act.ids.filter((id) => rows.some((r) => r.id === id));
      const o2 = await applyChange({ op: act.op, ids, value: act.value, g: act.g });
      await store.setJSON("tgact/" + a, { ...act, done: true });
      const sale = ids.map((id) => variantState(rows.find((r) => r.id === id), o2)).find((x) => x.pct);
      await answer("✓ Записано");
      await tg("editMessageReplyMarkup", { chat_id: chat, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } });
      const what = act.op === "price" ? `цена ${eur(act.value)}${sale ? ` (с намалението −${sale.pct}% клиентът вижда ${eur(sale.final)})` : ""}` : act.value ? "в наличност" : "по заявка";
      return reply(chat, `✅ ${act.name} · ${act.label}: ${what}.\nВижда се в сайта до минута. Цените са отбелязани като проверени днес.`);
    }
  }
  return answer();
}
const handler = async (req, context) => {
  const url = new URL(req.url);
  // ---------- свързване от админ панела ----------
  if (url.searchParams.has("setup")) {
    const deny = await adminAuth(req, context); if (deny) return deny;
    if (!tgOn()) return json({ ok: false, error: "Липсват TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID" });
    const hook = await tg("setWebhook", { url: siteOf(req) + "/api/telegram", secret_token: hookSecret(), allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
    const cmds = await tg("setMyCommands", { commands: COMMANDS.map(([command, description]) => ({ command, description })) });
    const me = await tg("getMe", {});
    if (hook) {
      await tg("sendMessage", { chat_id: tgChat(), text: "🤖 Командите на бота са включени. Бутоните отдолу са винаги под ръка, а „📋 Меню“ отваря всичко.", reply_markup: bottomKb() });
      await sendMenu(tgChat());
    }
    return json({ ok: !!hook && !!cmds, bot: me?.username || "" });
  }
  // ---------- проверка на бота от админ панела ----------
  if (url.searchParams.has("diag")) {
    const deny = await adminAuth(req, context); if (deny) return deny;
    const out = { token: !!process.env.TELEGRAM_BOT_TOKEN, chat: !!tgChat(), claudeKey: !!process.env.ANTHROPIC_API_KEY };
    if (!out.token) return json(out);
    const [me, info] = await Promise.all([tg("getMe", {}), tg("getWebhookInfo", {})]);
    out.bot = me?.username || null;
    out.webhook = info ? { ok: info.url === siteOf(req) + "/api/telegram", url: info.url || "", pending: info.pending_update_count || 0,
      lastError: info.last_error_message || "", lastErrorAt: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null } : null;
    if (out.chat) out.chatOk = !!(await tg("getChat", { chat_id: tgChat() }));
    if (out.claudeKey) {
      try {
        const r = await fetch("https://api.anthropic.com/v1/models?limit=1", { headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(8000) });
        out.claude = r.ok ? "ok" : "грешка " + r.status;
      } catch { out.claude = "няма връзка"; }
    }
    out.agentStart = agentsOn() ? await startAgent({ task: "ping" }, context) : false;
    return json(out);
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!tgOn() || req.headers.get("x-telegram-bot-api-secret-token") !== hookSecret()) return json({ error: "forbidden" }, 403);
  const u = await req.json().catch(() => null);
  const store = getStore({ name: "gdmobil-orders", consistency: "strong" });
  try {
    if (u?.callback_query) {
      if (String(u.callback_query.message?.chat?.id) !== tgChat()) return json({ ok: true });
      await callback(store, req, u.callback_query, context);
    } else if (u?.message?.photo?.length || /^image\//.test(u?.message?.document?.mime_type || "")) {
      // снимка на продукт или кутия → AI агент „Нов продукт“ (надпис: „нов продукт 24.99“ или само цена)
      const chat = String(u.message.chat.id);
      if (chat !== tgChat()) return json({ ok: true });
      const cap = String(u.message.caption || "").trim();
      const fileId = u.message.photo?.length ? u.message.photo[u.message.photo.length - 1].file_id : u.message.document.file_id;
      if (cap && !/^\/?(newproduct|нов\s*продукт|нов)(?=\s|$)|^\d/i.test(cap)) await reply(chat, "📷 Снимката е получена. За нов продукт изпрати я с надпис „нов продукт 24.99“.");
      else {
        const rest = cap.replace(/^\/?(newproduct|нов\s*продукт|нов)(?=\s|$)/i, "").trim();
        const pm = rest.match(/(?:^|\s)(\d{1,5}(?:[.,]\d{1,2})?)\s*(?:€|eur|евро)?\s*$/i);
        await toAgent(chat, { task: "newproduct", photo: fileId, text: rest.replace(pm?.[0] || "", "").trim(), price: pm ? Number(pm[1].replace(",", ".")) : null }, context, "🆕 Разглеждам снимката и правя картата на продукта… (до минута)");
      }
    } else if (u?.message?.text) {
      const chat = String(u.message.chat.id);
      if (chat !== tgChat()) { await notify("Този бот работи само в чата на магазина.", null, chat); return json({ ok: true }); }
      const pa = u.message.reply_to_message && promptAnswer(u.message);
      if (pa) { await command(store, req, chat, pa, context); return json({ ok: true }); }
      if (u.message.reply_to_message && (await onReply(store, chat, u.message))) return json({ ok: true });
      await command(store, req, chat, u.message.text, context);
    }
  } catch (e) {
    console.log("telegram", String(e?.stack || e).slice(0, 500));
    await reportError("telegram", e);
    if (u?.message?.chat?.id) await notify("⚠️ Възникна грешка. Опитай отново или използвай админ панела.", null, String(u.message.chat.id));
  }
  return json({ ok: true }); // винаги 200, за да не повтаря Telegram заявката
};

export const config = { path: "/api/telegram" };

// ---------- режим „Обновяване“ ----------
const sofiaWhen = (t) => new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", weekday: "short", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(t));
/** Час по българско време → UTC милисекунди. */
function sofiaTime(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return guess - (shown - guess);
}
/** „2ч“, „30мин“, „1.5 часа“, „до 18:30“, „до утре 9“, „до 10.12 09:00“ → време; празно → 0 (без таймер); неразбрано → null. */
export function parseUntil(arg) {
  const t = String(arg || "").trim().toLowerCase().replace(",", ".");
  if (!t) return 0;
  let m = t.match(/^(\d+(?:\.\d+)?)\s*(мин|минути|m|min|ч|час|часа|h)\.?$/);
  if (m) return Date.now() + Number(m[1]) * (/^(мин|минути|m|min)$/.test(m[2]) ? 60e3 : 3600e3);
  m = t.match(/^до\s+(?:(утре)\s+)?(?:(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s+)?(\d{1,2})(?::(\d{2}))?(?:\s*ч\.?)?$/);
  if (!m) return null;
  const now = new Date(), today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia" }).format(now).split("-").map(Number);
  let [y, mo, d] = today;
  const h = Number(m[5]), mi = Number(m[6] || 0);
  if (h > 23 || mi > 59) return null;
  if (m[2]) { d = Number(m[3] ? m[2] : d); mo = Number(m[3]); y = Number(m[4] || y); }
  let ts = sofiaTime(y, mo, d, h, mi);
  if (m[1]) ts = sofiaTime(y, mo, d + 1, h, mi);
  else if (!m[2] && ts <= Date.now()) ts = sofiaTime(y, mo, d + 1, h, mi); // „до 09:00“ след 9 ч. = утре
  else if (m[2] && !m[4] && ts <= Date.now() - 864e5) ts = sofiaTime(y + 1, mo, d, h, mi); // дата без година в миналото = догодина
  return ts;
}
async function siteOn() {
  const m = (await loadOverrides()).store?.maintenance;
  return !!(m && m.on && (!m.until || Date.parse(m.until) > Date.now()));
}
async function siteState() {
  const m = (await loadOverrides()).store?.maintenance;
  if (m && m.on && (!m.until || Date.parse(m.until) > Date.now())) return `🛠 Сайтът е ЗАТВОРЕН за клиентите${m.until ? " до " + sofiaWhen(Date.parse(m.until)) : " (без таймер)"}.`;
  return "✅ Сайтът е отворен за клиентите.";
}
const mntKb = (on) => (on ? [[B("🔓 Отвори сега", "c|open"), B("⏱ Смени времето", "m|mnt")]] : [[B("🛠 Затвори сайта", "m|mnt")]]);

export default withAlert("telegram", handler);
