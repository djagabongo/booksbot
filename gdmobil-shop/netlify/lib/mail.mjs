// GDMobil – изпращане на имейли чрез Brevo (безплатно до 300 писма на ден).
// Нужни променливи в Netlify: BREVO_API_KEY и MAIL_FROM (потвърден подател в Brevo, напр. office@gdmobil.bg).
// По избор: MAIL_OWNER – къде да идват известията за нови поръчки (по подразбиране MAIL_FROM).
import { getStore } from "@netlify/blobs";

const API = process.env.BREVO_API_URL || "https://api.brevo.com/v3/smtp/email";
export const mailEnabled = () => !!(process.env.BREVO_API_KEY && process.env.MAIL_FROM);

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const eur = (n) => (n == null ? "—" : new Intl.NumberFormat("bg-BG", { style: "currency", currency: "EUR" }).format(n));
export const when = (iso) => new Date(iso).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

const DEFAULT_HOURS = [["Пон. – Пет.", "09:30 – 18:00"], ["Събота", "10:00 – 14:00"], ["Неделя", "Почивен ден"]];
const DEFAULT_STORE = { name: "GDMobil", phone: "0893 933 338", email: "office@gdmobil.bg", address: "ул. „Солун“ 21, Гоце Делчев", siteUrl: "https://gdmobil.bg", hours: DEFAULT_HOURS };
export async function storeInfo() {
  try {
    const o = (await getStore({ name: "gdmobil-settings" }).get("overrides", { type: "json" })) || {};
    const st = o.store || {};
    return { ...DEFAULT_STORE, ...Object.fromEntries(Object.entries(st).filter(([, v]) => typeof v === "string" && v.trim())), hours: Array.isArray(st.hours) && st.hours.length === 3 ? st.hours : DEFAULT_HOURS };
  } catch {
    return DEFAULT_STORE;
  }
}
export const siteUrl = (S) => (process.env.URL || S.siteUrl || DEFAULT_STORE.siteUrl).replace(/\/$/, "");

// ---------- дизайн на писмата ----------
// Таблици и вградени стилове (Gmail, Outlook, Apple Mail); шрифтовете на сайта (Onest, Unbounded) се зареждат там, където пощата позволява,
// иначе Helvetica/Arial. Тъмен режим за Apple Mail и iOS чрез prefers-color-scheme.
export const C = { ink: "#111113", ember: "#ff5a1f", ember2: "#ff8a3d", paper: "#efece6", soft: "#f6f4f0", line: "#e9e5de", mute: "#76726b", text: "#2b2a28" };
export const FONT = "'Onest','Helvetica Neue',Helvetica,Arial,sans-serif";
export const DISPLAY = "'Unbounded','Helvetica Neue',Helvetica,Arial,sans-serif";
export const emailHead = (title) => `<!doctype html><html lang="bg"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;700&family=Unbounded:wght@600;700&display=swap" rel="stylesheet">
<style>
body{margin:0;padding:0;-webkit-text-size-adjust:100%}a{color:${C.ember}}img{border:0;display:block}
@media (max-width:620px){.px{padding-left:22px!important;padding-right:22px!important}.h1{font-size:26px!important;line-height:1.18!important}.stack{display:block!important;width:100%!important;box-sizing:border-box}.stack-pad{padding:0 0 12px!important}.hide-m{display:none!important}}
@media (prefers-color-scheme:dark){.bg{background:#0b0b0c!important}.card{background:#161618!important}.tx{color:#f1efeb!important}.mu{color:#a29e97!important}.soft{background:#1f1f22!important}.ln{border-color:#2c2c30!important}.lg-dark{display:none!important}}
</style></head>`;
const pre = (t) => t ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(t)}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>` : "";
/** Бутон, който работи и в Outlook (таблица + градиент с плътен цвят като резерва). */
export const emailButton = (text, url, { dark = false } = {}) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${dark ? C.ink : C.ember}" style="border-radius:999px;background:${dark ? C.ink : C.ember};${dark ? "" : `background-image:linear-gradient(135deg,#ff3d1f 0%,${C.ember} 45%,${C.ember2} 100%);`}box-shadow:0 10px 24px -10px rgba(255,90,31,.7)">
<a href="${esc(url)}" style="display:inline-block;padding:15px 30px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px">${esc(text)}&nbsp;&nbsp;→</a></td></tr></table>`;

/** Лента с напредъка на заявката: steps = { labels: [...], at: индекс } или null. */
export function progress(steps) {
  if (!steps?.labels?.length) return "";
  const n = steps.labels.length, at = Math.max(0, Math.min(n - 1, steps.at));
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px"><tr>${steps.labels.map((l, i) => `<td width="${Math.floor(100 / n)}%" valign="top" style="padding:0 ${i < n - 1 ? 4 : 0}px 0 0">
<div style="height:6px;border-radius:999px;background:${i <= at ? C.ember : C.line};${i <= at ? `background-image:linear-gradient(90deg,${C.ember},${C.ember2});` : ""}font-size:0;line-height:0" class="${i <= at ? "" : "ln soft"}">&nbsp;</div>
<div class="${i === at ? "tx" : "mu"}" style="padding-top:8px;font-family:${FONT};font-size:11.5px;line-height:1.3;${i === at ? `color:${C.ink};font-weight:700` : `color:${i < at ? C.text : "#a8a39b"}`}">${i < at ? "✓ " : ""}${esc(l)}</div></td>`).join("")}</tr></table>`;
}

/**
 * Обвивка на писмото: тъмна шапка с логото и заглавието, бяла карта със съдържанието, лента с контакти и долна част.
 * kicker – малък надпис над заглавието (напр. номерът на заявката); steps – лента с напредъка; preheader – текстът в списъка с писма.
 */
export function layout(S, { title, intro = "", body = "", button = null, footer = "", kicker = "", steps = null, preheader = "" }) {
  const site = siteUrl(S);
  const tel = String(S.phone).replace(/\s/g, "");
  const hours = (S.hours || DEFAULT_HOURS).filter(([, h]) => !/почив/i.test(h)).map(([d, h]) => `${d} ${h}`).join(" · ");
  const strip = [
    ["Магазин и сервиз", esc(S.address), "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("GDMobil " + S.address)],
    ["Обади се", esc(S.phone), "tel:" + tel],
    ["Онлайн", esc(site.replace(/^https?:\/\//, "")), site + "/"],
  ];
  return `${emailHead(title)}
<body class="bg" style="margin:0;padding:0;background:${C.paper}">${pre(preheader || String(intro).replace(/<[^>]+>/g, "").slice(0, 140))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${C.paper}"><tr><td align="center" style="padding:28px 12px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td bgcolor="${C.ink}" class="px" style="background:${C.ink};background-image:radial-gradient(120% 160% at 100% 0%,rgba(255,90,31,.55) 0%,rgba(255,90,31,0) 52%),radial-gradient(90% 120% at 0% 100%,rgba(255,138,61,.18) 0%,rgba(255,138,61,0) 60%);border-radius:26px 26px 0 0;padding:26px 36px 34px">
  <a href="${site}/" style="text-decoration:none"><img src="${site}/assets/img/email/logo-light.png" width="140" height="33" alt="GDMobil" style="display:block;width:140px;height:auto;border:0;color:#ffffff;font:700 20px ${FONT}"></a>
  ${kicker ? `<div style="margin:30px 0 0"><span style="display:inline-block;padding:6px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);font-family:${FONT};font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#ffb48f;font-weight:700">${esc(kicker)}</span></div>` : ""}
  <h1 class="h1" style="margin:${kicker ? 14 : 30}px 0 0;font-family:${DISPLAY};font-size:30px;line-height:1.15;letter-spacing:-.02em;font-weight:700;color:#ffffff">${esc(title)}</h1>
</td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${C.ember};background-image:linear-gradient(90deg,#ff3d1f,${C.ember},${C.ember2},#ffc27a)">&nbsp;</td></tr>
<tr><td class="card px" bgcolor="#ffffff" style="background:#ffffff;padding:30px 36px 8px">
  ${intro ? `<p class="tx" style="margin:0 0 20px;font-family:${FONT};font-size:16px;line-height:1.6;color:${C.text}">${intro}</p>` : ""}
  ${progress(steps)}
  <div class="tx" style="font-family:${FONT};color:${C.text}">${body}</div>
</td></tr>
${button ? `<tr><td class="card px" bgcolor="#ffffff" style="background:#ffffff;padding:10px 36px 30px">${emailButton(button.text, button.url)}</td></tr>` : `<tr><td class="card" bgcolor="#ffffff" style="background:#ffffff;height:22px;font-size:0;line-height:0">&nbsp;</td></tr>`}
<tr><td class="card px" bgcolor="#ffffff" style="background:#ffffff;padding:0 36px 30px;border-radius:0 0 26px 26px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="soft" style="background:${C.soft};border-radius:18px"><tr>
  ${strip.map(([k, v, href], i) => `<td class="stack stack-pad" width="33%" valign="top" style="padding:16px ${i < 2 ? 8 : 18}px 16px ${i ? 8 : 18}px"><div class="mu" style="font-family:${FONT};font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${C.mute};font-weight:700">${k}</div><a href="${esc(href)}" class="tx" style="font-family:${FONT};font-size:13.5px;line-height:1.4;color:${C.ink};text-decoration:none;font-weight:500">${v}</a></td>`).join("")}
  </tr></table>
  ${hours ? `<p class="mu" style="margin:12px 4px 0;font-family:${FONT};font-size:12.5px;color:${C.mute}">Работно време: ${esc(hours)}</p>` : ""}
</td></tr>
<tr><td align="center" style="padding:22px 18px 0;font-family:${FONT};font-size:12px;line-height:1.65;color:${C.mute}" class="mu">
  ${footer ? footer + "<br>" : ""}GDMobil · ИН-ТЕЛ ЕООД · ${esc(S.address)} · <a href="mailto:${esc(S.email)}" style="color:${C.mute}">${esc(S.email)}</a>
</td></tr>
</table></td></tr></table></body></html>`;
}

/** Карта с редове [етикет, стойност] */
export const rows = (list) => {
  const r = list.filter((x) => x && x[1] !== "" && x[1] != null);
  return r.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="soft" style="background:${C.soft};border-radius:18px;margin:0 0 18px"><tr><td style="padding:6px 20px">${r
    .map(([k, v], i) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="mu ${i ? "ln" : ""}" style="padding:12px 0;${i ? `border-top:1px solid ${C.line};` : ""}font-family:${FONT};font-size:13px;color:${C.mute};width:38%;vertical-align:top">${esc(k)}</td><td class="tx ${i ? "ln" : ""}" style="padding:12px 0;${i ? `border-top:1px solid ${C.line};` : ""}font-family:${FONT};font-size:14.5px;font-weight:700;color:${C.ink};vertical-align:top">${esc(v)}</td></tr></table>`)
    .join("")}</td></tr></table>` : "";
};

export const itemsTable = (items = [], total = null) => items.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px">${items
  .map((i) => `<tr><td class="tx ln" style="padding:14px 0;border-bottom:1px solid ${C.line};font-family:${FONT};font-size:14.5px;line-height:1.4;color:${C.ink};font-weight:700">${esc(i.name)}${i.variant ? `<br><span class="mu" style="color:${C.mute};font-size:12.5px;font-weight:400">${esc(i.variant)}</span>` : ""}</td><td class="tx ln" style="padding:14px 0 14px 12px;border-bottom:1px solid ${C.line};text-align:right;white-space:nowrap;font-family:${FONT};font-size:14px;color:${C.text}">${i.qty} × ${eur(i.price)}</td></tr>`)
  .join("")}${total != null ? `<tr><td class="mu" style="padding:16px 0 0;font-family:${FONT};font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:${C.mute};font-weight:700">Общо</td><td class="tx" style="padding:16px 0 0;text-align:right;font-family:${DISPLAY};font-size:22px;font-weight:700;color:${C.ink};white-space:nowrap">${eur(total)}</td></tr>` : ""}</table>` : "";

/** Списък в Brevo за бюлетина (BREVO_LIST_ID – номерът на списъка в Brevo → Contacts → Lists). */
export const newsListId = () => (/^\d{1,9}$/.test(process.env.BREVO_LIST_ID || "") ? Number(process.env.BREVO_LIST_ID) : 0);
/** Добавя (add=true) или маха абонат от списъка в Brevo. Връща true/false; никога не хвърля грешка. */
export async function brevoContact(email, add) {
  const id = newsListId();
  if (!id || !process.env.BREVO_API_KEY || !email) return false;
  const base = API.replace(/\/smtp\/email$/, "");
  try {
    const r = await fetch(add ? `${base}/contacts` : `${base}/contacts/lists/${id}/contacts/remove`, {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(add ? { email, listIds: [id], updateEnabled: true } : { emails: [email] }),
      signal: AbortSignal.timeout(8000),
    });
    return r.ok || r.status === 204;
  } catch {
    return false;
  }
}

/** Тестово писмо от админа: връща и причината от Brevo, ако бъде отказано (без ключа). */
export async function mailTest(S) {
  if (!mailEnabled()) return { ok: false, error: "Липсват BREVO_API_KEY или MAIL_FROM" };
  const to = process.env.MAIL_OWNER || process.env.MAIL_FROM;
  try {
    const r = await fetch(API, {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: "GDMobil", email: process.env.MAIL_FROM }, to: [{ email: to }],
        subject: "Тест: имейлите от сайта работят",
        htmlContent: layout(S, { title: "Имейлите работят ✓", kicker: "Тестово писмо", intro: "Това е тестово писмо от админ панела на сайта. Оттук ще тръгват потвържденията на поръчки, заявки и записани часове към клиентите." }),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return { ok: true, to };
    const d = await r.json().catch(() => ({}));
    return { ok: false, status: r.status, error: String(d.message || d.code || r.statusText).slice(0, 300) };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 200) };
  }
}

/** Изпраща писмо. Връща true/false; никога не хвърля грешка. */
export async function sendMail({ to, subject, html, replyTo, attachment }) {
  if (!mailEnabled() || !to) return false;
  try {
    const r = await fetch(API, {
      method: "POST",
      headers: { "api-key": process.env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { name: "GDMobil", email: process.env.MAIL_FROM },
        to: (Array.isArray(to) ? to : [to]).map((e) => (typeof e === "string" ? { email: e } : e)),
        subject, htmlContent: html, ...(replyTo ? { replyTo: { email: replyTo } } : {}), ...(attachment ? { attachment } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) await noteMailFail(r.status, (await r.json().catch(() => ({}))).message || r.statusText);
    return r.ok;
  } catch (e) {
    await noteMailFail(0, String(e));
    return false;
  }
}

/** Последната грешка от Brevo – проверява се на всеки час и идва като предупреждение в Telegram. */
async function noteMailFail(status, error) {
  try { await getStore({ name: "gdmobil-orders", consistency: "strong" }).setJSON("health/mailfail", { at: new Date().toISOString(), status, error: String(error || "").slice(0, 300) }); } catch {}
}
