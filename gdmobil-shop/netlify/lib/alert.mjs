// GDMobil – известие в Telegram при грешка в сървърна функция.
// Най-много едно съобщение на 30 минути за всяка функция (останалите се броят и се казват в следващото).
// В съобщението има само името на функцията, адреса (без параметрите) и първите редове от грешката – без лични данни.
import { getStore } from "@netlify/blobs";
import { tg, tgChat, tgOn } from "./telegram.mjs";

const QUIET_MS = 30 * 60 * 1000;

export async function reportError(fn, err, where = "") {
  const text = String(err?.stack || err || "").split("\n").slice(0, 3).join("\n").slice(0, 600);
  console.error("[alert]", fn, where, text);
  if (!tgOn()) return false;
  try {
    let store = null, last = null;
    const key = "alert/" + fn, now = Date.now();
    try { store = getStore({ name: "gdmobil-orders", consistency: "strong" }); last = await store.get(key, { type: "json" }); } catch { store = null; } // без хранилище – известие без ограничение
    if (store && last && now - last.at < QUIET_MS) { await store.setJSON(key, { ...last, skipped: (last.skipped || 0) + 1 }).catch(() => {}); return false; }
    if (store) await store.setJSON(key, { at: now, skipped: 0 }).catch(() => {});
    const more = last?.skipped ? `\n(+${last.skipped} още подобни преди това)` : "";
    await tg("sendMessage", { chat_id: tgChat(), disable_web_page_preview: true,
      text: `⚠️ Грешка в сървъра: ${fn}${where ? " · " + where : ""}\n${text}${more}\n\nАко се повтаря, пиши на програмиста. Следващо известие за тази функция – след 30 мин.` });
    return true;
  } catch { return false; }
}

/** Обвива функцията: хвърлена грешка или отговор 5xx → известие. Клиентът получава 500, както и преди. */
export const withAlert = (fn, handler) => async (req, context) => {
  const where = (() => { try { return new URL(req.url).pathname; } catch { return ""; } })();
  try {
    const r = await handler(req, context);
    if (r instanceof Response && r.status >= 500) await reportError(fn, `Отговор ${r.status}`, where);
    return r;
  } catch (e) {
    await reportError(fn, e, where);
    return new Response(JSON.stringify({ error: "server_error" }), { status: 500, headers: { "content-type": "application/json" } });
  }
};
