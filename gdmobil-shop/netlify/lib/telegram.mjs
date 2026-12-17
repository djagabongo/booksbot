// GDMobil – обща връзка с Telegram (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID).
import { createHash } from "node:crypto";

export const tgOn = () => !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
export const tgChat = () => String(process.env.TELEGRAM_CHAT_ID || "");
/** Таен ключ за уеб куката – изчислява се от токена, не е нужна отделна променлива. */
export const hookSecret = () => createHash("sha256").update("gdm-hook:" + (process.env.TELEGRAM_BOT_TOKEN || "")).digest("hex").slice(0, 48);

/** Извиква метод от Telegram Bot API. Връща result или null. */
export async function tg(method, body, ms = 6000) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  try {
    const r = await fetch(`${process.env.TELEGRAM_API || "https://api.telegram.org"}/bot${token}/${method}`, { // TELEGRAM_API – само за локални тестове
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms),
    });
    const j = await r.json().catch(() => null);
    return j?.ok ? j.result ?? true : null;
  } catch { return null; }
}

/** Изпраща файл (напр. PDF) в чата на магазина. */
export async function tgFile(bytes, name, caption = "", keyboard = null, chat = tgChat(), type = "application/pdf") {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chat) return null;
  const fd = new FormData();
  fd.append("chat_id", chat);
  if (caption) fd.append("caption", String(caption).slice(0, 1000));
  if (keyboard?.length) fd.append("reply_markup", JSON.stringify({ inline_keyboard: keyboard }));
  fd.append("document", new Blob([bytes], { type }), name);
  try {
    const r = await fetch(`${process.env.TELEGRAM_API || "https://api.telegram.org"}/bot${token}/sendDocument`, { method: "POST", body: fd, signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => null);
    return j?.ok ? j.result : null;
  } catch { return null; }
}

/** Съобщение до чата на магазина (по желание с бутони). */
export async function notify(text, keyboard, chat = tgChat()) {
  if (!process.env.TELEGRAM_BOT_TOKEN || !chat) return false;
  const body = { chat_id: chat, text: String(text).slice(0, 4000), disable_web_page_preview: true };
  if (keyboard?.length) body.reply_markup = { inline_keyboard: keyboard };
  return !!(await tg("sendMessage", body));
}

// ---------- бутони за смяна на статуса ----------
// следващи стъпки според вида и сегашния статус
const NEXT = {
  order: { new: ["confirmed", "cancelled"], confirmed: ["shipped", "ready", "cancelled"], shipped: ["done"], ready: ["done", "cancelled"] },
  repair: { new: ["diagnostics", "repairing", "cancelled"], diagnostics: ["quote", "repairing", "cancelled"], quote: ["repairing", "cancelled"], repairing: ["ready"], ready: ["done"] },
  inquiry: { new: ["answered", "closed"], answered: ["closed"] },
  withdrawal: { new: ["accepted"], accepted: ["returned", "refunded"], returned: ["refunded"], refunded: ["closed"] },
};
const ICON = { confirmed: "✅", shipped: "🚚", ready: "📦", done: "🏁", cancelled: "✖️", diagnostics: "🔎", quote: "💬", repairing: "🔧", answered: "💬", closed: "🗂", accepted: "✅", returned: "↩️", refunded: "💶" };

export function statusKeyboard(o, labels) {
  const next = NEXT[o.type]?.[o.status] || [];
  const row = next.map((s) => ({ text: `${ICON[s] || ""} ${labels[s] || s}`.trim(), callback_data: `${s === "cancelled" ? "x" : "s"}|${o.ref}|${s}` }));
  const rows = [];
  for (let i = 0; i < row.length; i += 2) rows.push(row.slice(i, i + 2));
  return rows;
}
