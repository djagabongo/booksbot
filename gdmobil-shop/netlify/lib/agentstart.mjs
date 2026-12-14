// GDMobil – пускане на AI агент във фонова функция (до 15 минути работа, без да чака Telegram или клиента).
import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

export const agentsOn = () => !!(process.env.ANTHROPIC_API_KEY && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
/** Таен ключ между функциите – изчислява се от токена на бота. */
export const agentKey = () => createHash("sha256").update("gdm-agent:" + (process.env.TELEGRAM_BOT_TOKEN || "")).digest("hex").slice(0, 48);

const DEFAULTS = { drafts: true, weekly: true, newsletter: true, cartai: true, gbp: true, check: true };
export async function agentConfig() {
  try { return { ...DEFAULTS, ...((await getStore({ name: "gdmobil-orders", consistency: "strong" }).get("agent/config", { type: "json" })) || {}) }; }
  catch { return DEFAULTS; }
}

/**
 * Изпраща задача към /.netlify/functions/agent-background. Фоновата функция отговаря веднага с 202.
 * Опитва адреса на текущото публикуване, DEPLOY_URL и основния адрес (заявка към собствения домейн понякога не минава).
 */
export async function startAgent(payload, context) {
  if (!agentsOn()) return false;
  const bases = [
    process.env.AGENT_BASE || "", // само за локални тестове
    context?.deploy?.id && context?.site?.name ? `https://${context.deploy.id}--${context.site.name}.netlify.app` : "",
    process.env.DEPLOY_URL || "",
    process.env.URL || "",
  ].filter((b, i, a) => b && a.indexOf(b) === i);
  for (const b of bases) {
    try {
      const r = await fetch(b.replace(/\/$/, "") + "/.netlify/functions/agent-background", {
        method: "POST", headers: { "content-type": "application/json", "x-agent-key": agentKey() },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(5000),
      });
      if (r.status === 202 || r.ok) return true;
    } catch {}
  }
  return false;
}
