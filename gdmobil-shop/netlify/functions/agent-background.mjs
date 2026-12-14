// GDMobil – фонова функция за AI агентите (Netlify Background Function: отговаря веднага с 202 и работи до 15 минути).
// Пуска се само от другите функции на сайта (таен ключ x-agent-key). Резултатът отива в Telegram.
import Anthropic from "@anthropic-ai/sdk";
import { agentKey, agentsOn } from "../lib/agentstart.mjs";
import { runTask, sendLong } from "../lib/agents.mjs";

export default async (req) => {
  if (req.method !== "POST" || !agentsOn() || req.headers.get("x-agent-key") !== agentKey()) return new Response("forbidden", { status: 403 });
  const p = await req.json().catch(() => null);
  if (!p?.task) return new Response("bad request", { status: 400 });
  const site = (process.env.URL || new URL(req.url).origin).replace(/\/$/, "");
  try {
    await runTask(p, site);
  } catch (e) {
    console.log("agent", p.task, String(e?.stack || e).slice(0, 800));
    if (["cart_mail", "tradein"].includes(p.task) && !p.plainOnly) { try { await runTask({ ...p, plainOnly: true, task: p.task }, site); } catch {} } // без AI: обикновеното писмо / снимките
    if (["draft_live", "draft_order", "cart_mail"].includes(p.task)) return new Response("error", { status: 500 }); // черновите не са спешни – без съобщение
    const why = e instanceof Anthropic.AuthenticationError ? "ключът ANTHROPIC_API_KEY не е валиден"
      : e instanceof Anthropic.RateLimitError ? "твърде много заявки към Claude – опитай след малко"
      : e instanceof Anthropic.APIError ? `грешка от Claude (${e.status})` : "вътрешна грешка";
    await sendLong(`⚠️ AI агентът не успя: ${why}. Командите на бота работят както досега.`);
  }
  return new Response("ok");
};
