// GDMobil – „Снимай и виж цена“ в сервиза.
//   POST /api/estimate { image: base64 JPEG, model: "Apple iPhone 13" }
//     → Claude разглежда снимката и казва КАКВО изглежда повредено (дисплей, батерия, букса, заден капак, камера).
//       Цената НЕ идва от AI – сайтът я взима от ценоразписа на магазина по модела и вида ремонт.
//   POST /api/estimate { photo: true, ref: "R-…", image } → снимката отива в Telegram към вече изпратено запитване за ремонт.
import Anthropic from "@anthropic-ai/sdk";
import { getStore } from "@netlify/blobs";
import { tgFile, tgOn } from "../lib/telegram.mjs";
import { withAlert } from "../lib/alert.mjs";

const MODEL = "claude-opus-5-5";
const MAX_B64 = 1_400_000; // ~1 MB снимка (браузърът я смалява до 1024 px)
const LIMIT_PER_10_MIN = 6;
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
const hits = new Map();
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8" } });

// Видовете ремонт – същият ред като REPAIR_COLS в assets/data.js
const KINDS = ["display", "battery", "port", "back", "camera"];
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["phone_visible", "damage", "note"],
  properties: {
    phone_visible: { type: "boolean", description: "Има ли на снимката телефон или таблет" },
    damage: { type: "array", items: { type: "string", enum: KINDS }, description: "Видимите повреди, най-вероятната първа; празно, ако не се вижда повреда" },
    note: { type: "string", description: "1–2 изречения на български: какво се вижда на снимката. Без цени и без обещания." },
  },
};
const PROMPT = (model) => `Ти помагаш на сервиз за телефони в Гоце Делчев. Клиентът е качил снимка на устройството си${model ? ` (по думите му: ${model})` : ""}.
Определи кои от тези видове ремонт изглеждат нужни според това, което се ВИЖДА на снимката:
- display: счупено/напукано стъкло на екрана, петна, линии или черен екран
- battery: подута батерия (повдигнат капак или екран, процеп в корпуса)
- port: повредена или замърсена букса за зареждане
- back: счупен или напукан заден капак/стъкло
- camera: счупено стъкло на камерата или видима повреда на камерата
Не предполагай повреди, които не се виждат. Ако снимката не е на телефон или таблет, phone_visible=false и damage=[].
Не споменавай цени, срокове или марки части – крайната оценка е след преглед в сервиза.`;

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 600_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > LIMIT_PER_10_MIN;
}
const jpegOk = (b64) => typeof b64 === "string" && b64.length > 100 && b64.length <= MAX_B64 && /^\/9j\//.test(b64); // JPEG започва с FF D8 FF

const handler = async (req, context) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const ip = context?.ip || req.headers.get("x-nf-client-connection-ip") || "unknown";
  if (rateLimited(ip)) return json({ error: "rate_limited" }, 429);
  const b = await req.json().catch(() => null);
  if (!b || !jpegOk(b.image)) return json({ error: "bad_request" }, 400);

  // снимка към вече изпратено запитване за ремонт (само веднъж, само до 2 часа след него)
  if (b.photo) {
    const ref = String(b.ref || "");
    if (!/^R-[A-Z0-9-]{4,20}$/.test(ref)) return json({ error: "bad_request" }, 400);
    if (!tgOn()) return json({ error: "not_configured" }, 503);
    const store = getStore({ name: "gdmobil-orders", consistency: "strong" });
    const o = await store.get("o/" + ref, { type: "json" }).catch(() => null);
    if (!o || o.type !== "repair" || o.photo || Date.now() - Date.parse(o.createdAt) > 2 * 3600e3) return json({ error: "not_allowed" }, 403);
    const sent = await tgFile(Buffer.from(b.image, "base64"), `${ref}.jpg`, `📷 Снимка към ремонт ${ref} – ${o.customer?.name || ""}\n${o.device || ""}`, null, undefined, "image/jpeg");
    if (!sent) return json({ error: "not_sent" }, 502);
    o.photo = new Date().toISOString();
    await store.setJSON("o/" + ref, o);
    return json({ ok: true });
  }

  if (!client) return json({ error: "not_configured" }, 503);
  const model = String(b.model || "").replace(/[^\p{L}\p{N} +().-]/gu, "").slice(0, 60);
  try {
    const r = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b.image } },
        { type: "text", text: PROMPT(model) },
      ] }],
    });
    if (r.stop_reason === "refusal") return json({ error: "refused" }, 422);
    const text = r.content.filter((x) => x.type === "text").map((x) => x.text).join("");
    let out;
    try { out = JSON.parse(text); } catch { return json({ error: "upstream" }, 502); }
    const damage = [...new Set((Array.isArray(out.damage) ? out.damage : []).filter((d) => KINDS.includes(d)))];
    return json({ phone: !!out.phone_visible, damage: damage.map((d) => KINDS.indexOf(d)), note: String(out.note || "").slice(0, 400) });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return json({ error: "busy" }, 429);
    if (error instanceof Anthropic.AuthenticationError) return json({ error: "not_configured" }, 503);
    if (error instanceof Anthropic.APIError) return json({ error: "upstream", status: error.status }, 502);
    return json({ error: "server" }, 500);
  }
};

export const config = { path: "/api/estimate" };

export default withAlert("estimate", handler);
