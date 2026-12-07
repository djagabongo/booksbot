// GDMobil – месечен бюлетин: AI агентът пише текста и избира 3 продукта, кодът взима цените и снимките от каталога,
// собственикът преглежда в Telegram (тестово писмо до себе си) и одобрява. Изпраща се като кампания в Brevo към списъка BREVO_LIST_ID.
import { newsListId, sendMail, mailEnabled } from "./mail.mjs";
import { gkey, productOf, variantState } from "./shopbot.mjs";

const API = (process.env.BREVO_API_URL || "https://api.brevo.com/v3/smtp/email").replace(/\/smtp\/email$/, "");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** Бутоните под черновата в Telegram. */
export const newsKeyboard = (id) => [
  [{ text: "📧 Тестово писмо до мен", callback_data: `n|test|${id}` }, { text: "🔁 Нов вариант", callback_data: `n|again|${id}` }],
  [{ text: "✅ Изпрати на абонатите", callback_data: `n|send|${id}` }, { text: "✖️ Откажи", callback_data: `n|no|${id}` }],
];
const money = (n) => new Intl.NumberFormat("bg-BG", { maximumFractionDigits: 2 }).format(n) + " €";

/** Продукт от каталога по product_key: име, адрес, снимка, цена (с намалението), стара цена. null ако го няма или е скрит. */
export function pickOf(base, o, key, site) {
  const off = new Set([...(o.deleted || []), ...(o.hidden || [])]);
  const rows = (base.rows || []).filter((r) => gkey(r) === key && !off.has(r.s) && !off.has(gkey(r)));
  if (!rows.length) return null;
  const st = rows.map((r) => ({ r, s: variantState(r, o) })).filter((x) => x.s.base != null && !x.s.hidden);
  const live = st.filter((x) => x.s.stock);
  const use = live.length ? live : st;
  if (!use.length) return null;
  const best = use.reduce((a, b) => (b.s.final < a.s.final ? b : a));
  const im = rows.find((r) => r.im)?.im || "";
  return {
    key, name: productOf(key, rows).name, url: `${site}/p/${key}/`,
    img: im ? (/^https?:/.test(im) ? im : `${site}/${im.replace(/^\//, "")}`) : "",
    price: best.s.final, old: best.s.pct > 0 ? best.s.base : null, from: new Set(use.map((x) => x.s.final)).size > 1, inStock: live.length > 0,
  };
}

/** HTML на писмото (по шаблона email/bulletin.html). {{ mirror }} и {{ unsubscribe }} ги попълва Brevo. */
export function renderNewsletter(d, site) {
  const btn = (text, url) => `<a href="${esc(url)}" style="display:inline-block;background:#ff5a1f;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:999px">${esc(text)}</a>`;
  const col = (p, i, n) => `<td class="col" width="${Math.floor(100 / n)}%" valign="top" style="padding:0 ${i === n - 1 ? 0 : 6}px 0 ${i === 0 ? 0 : 6}px">
          <a href="${esc(p.url)}" style="text-decoration:none;color:#141414">
            <div style="background:#f3f1ec;border-radius:14px;padding:12px;text-align:center">${p.img ? `<img src="${esc(p.img)}" alt="${esc(p.name)}" width="150" style="width:100%;max-width:150px;height:auto;border:0">` : ""}</div>
            <p style="margin:10px 0 2px;font-size:14px;font-weight:bold;line-height:1.3">${esc(p.name)}</p>
            <p style="margin:0;font-size:14px;color:#ff5a1f;font-weight:bold">${p.from ? "от " : ""}${esc(money(p.price))}${p.old ? ` <span style="color:#999;font-weight:normal;text-decoration:line-through">${esc(money(p.old))}</span>` : ""}</p>
          </a>
        </td>`;
  const para = (t) => String(t || "").split(/\n{2,}/).map((x) => x.trim()).filter(Boolean)
    .map((x) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#3a3a3a">${esc(x).replace(/\n/g, "<br>")}</p>`).join("");
  const picks = d.picks || [];
  return `<!doctype html>
<html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(d.subject)}</title>
<style>@media (max-width:600px){.col{display:block!important;width:100%!important;padding:0 0 16px!important}.pad{padding-left:18px!important;padding-right:18px!important}.h1{font-size:24px!important}}</style></head>
<body style="margin:0;background:#f3f1ec;font-family:Arial,Helvetica,sans-serif;color:#141414">
<div style="display:none;max-height:0;overflow:hidden">${esc(d.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f1ec;padding:20px 10px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
  <tr><td style="padding:0 6px 10px;font-size:12px;color:#777;text-align:right">Не се вижда добре? <a href="{{ mirror }}" style="color:#777">Отвори в браузъра</a></td></tr>
  <tr><td style="background:#ffffff;border-radius:20px;overflow:hidden"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    <tr><td class="pad" style="background:#0f0f10;padding:18px 28px"><a href="${site}/" style="color:#ffffff;font-size:22px;font-weight:bold;text-decoration:none">GD<span style="color:#ff5a1f">Mobil</span></a><span style="color:#9a9a9a;font-size:12px;padding-left:8px">магазин и сервиз · Гоце Делчев</span></td></tr>
    <tr><td class="pad" style="padding:30px 28px 10px">
      ${d.eyebrow ? `<p style="margin:0 0 8px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#ff5a1f;font-weight:bold">${esc(d.eyebrow)}</p>` : ""}
      <h1 class="h1" style="margin:0 0 12px;font-size:28px;line-height:1.2">${esc(d.title)}</h1>
      ${para(d.intro)}
      ${d.button?.text ? btn(d.button.text, d.button.url) : ""}
    </td></tr>
    ${picks.length ? `<tr><td class="pad" style="padding:26px 28px 6px"><h2 style="margin:0 0 14px;font-size:18px">${esc(d.picks_title || "Избрано за теб")}</h2>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${picks.map((p, i) => col(p, i, picks.length)).join("")}</tr></table>
      <p style="margin:10px 0 0;font-size:12px;color:#777">Цените са към датата на писмото и може да се променят. Актуалната цена е в сайта.</p></td></tr>` : ""}
    <tr><td class="pad" style="padding:22px 28px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff1ea;border-radius:16px"><tr><td style="padding:18px 20px">
      <p style="margin:0 0 6px;font-size:16px;font-weight:bold">Сервиз на място</p>
      <p style="margin:0 0 10px;font-size:14px;line-height:1.55;color:#3a3a3a">${esc(d.service || "Дисплей, батерия, букса за зареждане и още. Казваме цената преди ремонта и ремонтираме само след твоето потвърждение.")}</p>
      <a href="${site}/service/" style="color:#ff5a1f;font-weight:bold;font-size:14px;text-decoration:none">Цени и записване на час →</a>
    </td></tr></table></td></tr>
    <tr><td class="pad" style="padding:20px 28px 26px;font-size:14px;line-height:1.6;color:#3a3a3a">
      Магазинът е на <b>ул. „Солун“ 21, Гоце Делчев</b> · <a href="tel:0893933338" style="color:#141414">0893 933 338</a><br>
      Поръчки онлайн на <a href="${site}/" style="color:#141414">gdmobil.bg</a>
    </td></tr>
  </table></td></tr>
  <tr><td style="padding:16px 10px;font-size:12px;line-height:1.6;color:#777;text-align:center">
    Получаваш това писмо, защото си се абонирал/а за бюлетина на GDMobil.<br>
    ИН-ТЕЛ ЕООД · ул. „Солун“ 21, 2900 Гоце Делчев · <a href="mailto:office@gdmobil.bg" style="color:#777">office@gdmobil.bg</a><br>
    <a href="{{ unsubscribe }}" style="color:#777">Отписване от бюлетина</a>
  </td></tr>
</table></td></tr></table></body></html>`;
}

/** Тестово писмо до собственика (връзките на Brevo се заменят с адреси на сайта). */
export async function newsletterTest(d, site) {
  if (!mailEnabled()) return false;
  const html = renderNewsletter(d, site).replace(/\{\{\s*mirror\s*\}\}/g, site + "/").replace(/\{\{\s*unsubscribe\s*\}\}/g, site + "/unsubscribe/");
  return sendMail({ to: process.env.MAIL_OWNER || process.env.MAIL_FROM, subject: "[Тест] " + d.subject, html });
}

/** Създава кампания в Brevo и я изпраща веднага. Връща { ok, id } или { ok:false, error }. */
export async function newsletterSend(d, site) {
  const list = newsListId();
  if (!list) return { ok: false, error: "Липсва BREVO_LIST_ID в Netlify (номерът на списъка в Brevo → Contacts → Lists)." };
  if (!process.env.BREVO_API_KEY || !process.env.MAIL_FROM) return { ok: false, error: "Липсват BREVO_API_KEY или MAIL_FROM." };
  const H = { "api-key": process.env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" };
  try {
    const r = await fetch(`${API}/emailCampaigns`, {
      method: "POST", headers: H, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        name: `GDMobil бюлетин ${new Date().toISOString().slice(0, 10)} (${d.id})`, subject: d.subject, previewText: d.preheader || undefined,
        sender: { name: "GDMobil", email: process.env.MAIL_FROM }, replyTo: process.env.MAIL_FROM,
        htmlContent: renderNewsletter(d, site), recipients: { listIds: [list] }, inlineImageActivation: false,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.id) return { ok: false, error: `Brevo отказа кампанията (${r.status}${j.message ? ": " + String(j.message).slice(0, 160) : ""}).` };
    const s = await fetch(`${API}/emailCampaigns/${j.id}/sendNow`, { method: "POST", headers: H, signal: AbortSignal.timeout(15000) });
    if (!s.ok) {
      const e = await s.json().catch(() => ({}));
      return { ok: false, id: j.id, error: `Кампанията е създадена (№ ${j.id}), но не тръгна (${s.status}${e.message ? ": " + String(e.message).slice(0, 160) : ""}). Изпрати я ръчно от Brevo → Campaigns.` };
    }
    return { ok: true, id: j.id };
  } catch (e) {
    return { ok: false, error: "Няма връзка с Brevo: " + String(e).slice(0, 120) };
  }
}
