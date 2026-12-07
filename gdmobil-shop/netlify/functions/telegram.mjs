// GDMobil – двупосочен Telegram бот (уеб кука /api/telegram).
// • Бутони под известията за поръчки и ремонти → смяна на статуса (клиентът получава имейл, както от админ панела).
// • Команди: справки за оборота, чакащи заявки, часове, търсене на продукт, смяна на цена и наличност.
// • Отговаря само в чата от TELEGRAM_CHAT_ID; Telegram се проверява по таен ключ в заглавката.
// Свързване: админ панел → Табло → „Свържи командите на бота“ (POST /api/telegram?setup с паролата).
import { getStore } from "@netlify/blobs";
import { randomBytes } from "node:crypto";
import { adminAuth } from "../lib/auth.mjs";
import { tg, notify, tgOn, tgChat, hookSecret, statusKeyboard } from "../lib/telegram.mjs";
import { updateOrder, statusLabels } from "./orders.mjs";
import {
  sofiaDay, eur, periodReport, pendingReport, appointmentsReport, loadBase, loadOverrides,
  findProducts, productOf, gkey, productText, variantChoices, variantState, applyChange,
} from "../lib/shopbot.mjs";

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const REF_RX = /\b((?:GD|R|Z|W)-\d{6}-\d{4})\b/i;
const siteOf = (req) => (process.env.URL || new URL(req.url).origin).replace(/\/$/, "");

const COMMANDS = [
  ["today", "Оборот и заявки днес"], ["yesterday", "Оборот вчера"], ["week", "Последните 7 дни"], ["month", "Този месец"],
  ["pending", "Чакащи поръчки и ремонти"], ["appointments", "Часове в сервиза днес и утре"], ["order", "Поръчка по номер: /order GD-…"],
  ["ttn", "Товарителница: /ttn GD-… номер"], ["find", "Търси продукт: /find s26 ultra"],
  ["price", "Нова цена: /price s26 ultra 1199"], ["stock", "В наличност: /stock a56"], ["nostock", "По заявка: /nostock a56"], ["help", "Всички команди"],
];
const ALIAS = { днес: "today", вчера: "yesterday", седмица: "week", месец: "month", чакащи: "pending", часове: "appointments", час: "appointments", поръчка: "order", ттн: "ttn", търси: "find", цена: "price", има: "stock", наличност: "stock", няма: "nostock", помощ: "help", start: "help" };
const HELP = `🤖 Команди на GDMobil бота

📊 Справки
/today – днес · /yesterday – вчера
/week – последните 7 дни · /month – този месец
/pending – чакащи поръчки и ремонти
/appointments – часове в сервиза днес и утре

🛒 Поръчки
/order GD-261207-1850 – подробности и бутони за статус
/ttn GD-261207-1850 1234567890 – товарителница (клиентът получава имейл)
Под всяко ново известие има бутони за смяна на статуса.

🏷️ Продукти
/find s26 ultra – цени и наличност
/price s26 ultra 1199 – нова цена (избираш варианта с бутон)
/stock a56 – в наличност · /nostock a56 – по заявка

Може и на кирилица без наклонена черта: „днес“, „чакащи“, „цена a56 329“, „няма a56“.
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
const kb = (o) => statusKeyboard(o, statusLabels(o.type));

async function reply(chat, text, keyboard) { return notify(text, keyboard, chat); }

// ---------- команди ----------
async function command(store, req, chat, text) {
  const raw = text.trim().replace(/^\//, "").replace(/^(\S+)@\S+/, "$1");
  const [first, ...rest] = raw.split(/\s+/);
  let cmd = first.toLowerCase();
  cmd = ALIAS[cmd] || cmd;
  const arg = rest.join(" ").trim();
  const index = () => store.get("index", { type: "json" }).then((x) => x || []);
  const today = sofiaDay(new Date());

  if (!COMMANDS.some(([c]) => c === cmd)) {
    const m = raw.match(REF_RX); // само номер на поръчка
    if (m) return command(store, req, chat, "order " + m[1]);
    if (text.trim().startsWith("/") || raw.length < 2) return reply(chat, "Не разбрах командата. Напиши /help за списъка.");
    return command(store, req, chat, "find " + raw); // обикновен текст = търсене на продукт
  }
  if (cmd === "help") return reply(chat, HELP);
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
  // ---------- продукти ----------
  let value = null, q = arg;
  if (cmd === "price") {
    const m = arg.match(/^(.*\S)\s+(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur|евро|лв)?$/i);
    if (!m) return reply(chat, "Напиши модела и новата цена: /price s26 ultra 1199");
    q = m[1]; value = Math.round(Number(m[2].replace(",", ".")) * 100) / 100;
    if (!(value > 0) || value > 20000) return reply(chat, "Цената не изглежда вярна.");
  }
  if (!q) return reply(chat, `Напиши и модела, напр. /${cmd} galaxy a56`);
  const [base, o] = await Promise.all([loadBase(siteOf(req)), loadOverrides()]);
  const found = findProducts(base, o, q);
  if (!found.length) return reply(chat, `Не намерих „${q}“. Опитай с по-малко думи, напр. „s26 ultra“.`);
  const op = cmd === "price" ? "price" : cmd === "stock" ? "stock" : cmd === "nostock" ? "stock" : "find";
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
  const what = op === "price" ? `нова цена ${eur(value)}` : value ? "в наличност" : "по заявка";
  const rows = [];
  for (const c of variantChoices(p)) rows.push([{ text: c.label.slice(0, 60), callback_data: "a|" + (await saveAction(store, { kind: "apply", op, value, g: p.g, ids: c.ids, name: p.name, label: c.label })) }]);
  if (rows.length === 1 && p.rows.length === 1) rows[0][0].text = `✓ Потвърди: ${what}`;
  return reply(chat, `${info}\n\nЗа кои варианти: ${what}?`, rows);
}

// ---------- бутони ----------
async function callback(store, req, q) {
  const chat = String(q.message?.chat?.id || "");
  const [kind, a, b] = String(q.data || "").split("|");
  const answer = (text) => tg("answerCallbackQuery", { callback_query_id: q.id, text: text ? String(text).slice(0, 190) : undefined });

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
    const [base, o] = await Promise.all([loadBase(siteOf(req)), loadOverrides()]);
    const rows = (base.rows || []).filter((r) => gkey(r) === act.g);
    if (!rows.length) return answer("Продуктът не е намерен");
    const p = productOf(act.g, rows);
    if (act.kind === "pick") { await answer(); return productStep(store, chat, p, o, act.op, act.value); }
    if (act.kind === "apply") {
      if (act.done) return answer("Вече е направено");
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
export default async (req, context) => {
  const url = new URL(req.url);
  // ---------- свързване от админ панела ----------
  if (url.searchParams.has("setup")) {
    const deny = await adminAuth(req, context); if (deny) return deny;
    if (!tgOn()) return json({ ok: false, error: "Липсват TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID" });
    const hook = await tg("setWebhook", { url: siteOf(req) + "/api/telegram", secret_token: hookSecret(), allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
    const cmds = await tg("setMyCommands", { commands: COMMANDS.map(([command, description]) => ({ command, description })) });
    const me = await tg("getMe", {});
    if (hook) await notify("🤖 Командите на бота са включени. Напиши /help, за да видиш какво може.");
    return json({ ok: !!hook && !!cmds, bot: me?.username || "" });
  }
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!tgOn() || req.headers.get("x-telegram-bot-api-secret-token") !== hookSecret()) return json({ error: "forbidden" }, 403);
  const u = await req.json().catch(() => null);
  const store = getStore({ name: "gdmobil-orders", consistency: "strong" });
  try {
    if (u?.callback_query) {
      if (String(u.callback_query.message?.chat?.id) !== tgChat()) return json({ ok: true });
      await callback(store, req, u.callback_query);
    } else if (u?.message?.text) {
      const chat = String(u.message.chat.id);
      if (chat !== tgChat()) { await notify("Този бот работи само в чата на магазина.", null, chat); return json({ ok: true }); }
      await command(store, req, chat, u.message.text);
    }
  } catch (e) {
    console.log("telegram", String(e?.stack || e).slice(0, 500));
    if (u?.message?.chat?.id) await notify("⚠️ Възникна грешка. Опитай отново или използвай админ панела.", null, String(u.message.chat.id));
  }
  return json({ ok: true }); // винаги 200, за да не повтаря Telegram заявката
};

export const config = { path: "/api/telegram" };
