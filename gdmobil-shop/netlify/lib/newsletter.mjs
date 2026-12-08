// GDMobil – месечен бюлетин: AI агентът пише текста и избира 3 продукта, кодът взима цените и снимките от каталога,
// собственикът преглежда в Telegram (тестово писмо до себе си) и одобрява. Изпраща се като кампания в Brevo към списъка BREVO_LIST_ID.
import { newsListId, sendMail, mailEnabled, storeInfo, emailHead, emailButton, C, FONT, DISPLAY } from "./mail.mjs";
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

/** HTML на писмото. {{ mirror }} и {{ unsubscribe }} ги попълва Brevo. S – данните на магазина (адрес, телефон, работно време). */
export function renderNewsletter(d, site, S = {}) {
  const addr = S.address || "ул. „Солун“ 21, Гоце Делчев", phone = S.phone || "0893 933 338", email = S.email || "office@gdmobil.bg";
  const hours = (S.hours || [["Пон. – Пет.", "09:30 – 18:00"], ["Събота", "10:00 – 14:00"]]).filter(([, h]) => !/почив/i.test(h)).map(([a, h]) => `${a} ${h}`).join(" · ");
  const maps = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("GDMobil " + addr);
  const picks = d.picks || [];
  const priceH = (p, size) => `<span style="font-family:${DISPLAY};font-size:${size}px;font-weight:700;color:${C.ink}" class="tx">${p.from ? `<span style="font-family:${FONT};font-size:${Math.round(size * .55)}px;font-weight:500;color:${C.mute}" class="mu">от </span>` : ""}${esc(money(p.price))}</span>${p.old ? `<br><span class="mu" style="font-family:${FONT};font-size:13px;color:${C.mute};text-decoration:line-through">${esc(money(p.old))}</span>` : ""}`;
  const badge = (p) => {
    const t = p.old ? `−${Math.round((1 - p.price / p.old) * 100)}%` : "Избрано";
    return `<span style="display:inline-block;padding:5px 10px;border-radius:999px;background:${p.old ? C.ember : C.ink};${p.old ? `background-image:linear-gradient(135deg,#ff3d1f,${C.ember2});` : ""}font-family:${FONT};font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#ffffff">${t}</span>`;
  };
  const imgBox = (p, h) => `<a href="${esc(p.url)}" style="text-decoration:none;display:block"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" valign="middle" class="soft" height="${h}" style="height:${h}px;background:${C.soft};background-image:radial-gradient(circle at 50% 35%,#ffffff 0%,${C.soft} 70%);border-radius:20px;padding:14px">${p.img ? `<img src="${esc(p.img)}" alt="${esc(p.name)}" height="${h - 28}" style="display:block;height:${h - 28}px;width:auto;max-width:100%;margin:0 auto;border:0">` : `<span style="font-family:${DISPLAY};font-size:30px;color:#d6d1c8">GD</span>`}</td></tr></table></a>`;
  // първият продукт – голяма карта, другите два – един до друг
  const [f, ...rest] = picks;
  const featured = f ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="ln" style="border:1px solid ${C.line};border-radius:24px;margin:0 0 14px"><tr>
    <td class="stack stack-pad" width="48%" valign="middle" style="padding:14px">${imgBox(f, 230)}</td>
    <td class="stack" width="52%" valign="middle" style="padding:18px 22px 18px 8px">${badge(f)}
      <p class="tx" style="margin:12px 0 10px;font-family:${DISPLAY};font-size:20px;line-height:1.25;font-weight:700;color:${C.ink}">${esc(f.name)}</p>
      <p style="margin:0 0 18px;line-height:1.2">${priceH(f, 26)}</p>
      ${emailButton("Виж модела", f.url, { dark: true })}</td></tr></table>` : "";
  const small = rest.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${rest.map((p, i) => `<td class="stack stack-pad" width="50%" valign="top" style="padding:0 ${i ? 0 : 7}px 0 ${i ? 7 : 0}px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="ln" style="border:1px solid ${C.line};border-radius:24px"><tr><td style="padding:12px">${imgBox(p, 170)}</td></tr>
    <tr><td style="padding:4px 18px 20px">${badge(p)}
      <p class="tx" style="margin:10px 0 8px;font-family:${FONT};font-size:15.5px;line-height:1.3;font-weight:700;color:${C.ink}"><a href="${esc(p.url)}" style="color:${C.ink};text-decoration:none" class="tx">${esc(p.name)}</a></p>
      <p style="margin:0 0 12px;line-height:1.2">${priceH(p, 19)}</p>
      <a href="${esc(p.url)}" style="font-family:${FONT};font-size:13.5px;font-weight:700;color:${C.ember};text-decoration:none">Виж модела →</a></td></tr></table></td>`).join("")}</tr></table>` : "";
  const para = (t) => String(t || "").split(/\n{2,}/).map((x) => x.trim()).filter(Boolean)
    .map((x) => `<p style="margin:0 0 14px;font-family:${FONT};font-size:16px;line-height:1.65;color:#d9d4cc">${esc(x).replace(/\n/g, "<br>")}</p>`).join("");
  return `${emailHead(d.subject)}
<body class="bg" style="margin:0;padding:0;background:${C.paper}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(d.preheader)}${"&#847;&zwnj;&nbsp;".repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${C.paper}"><tr><td align="center" style="padding:18px 12px 34px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px">
  <tr><td class="mu" style="padding:0 8px 12px;font-family:${FONT};font-size:12px;color:${C.mute};text-align:right">Не се вижда добре? <a href="{{ mirror }}" style="color:${C.mute}">Отвори в браузъра</a></td></tr>

  <!-- корица -->
  <tr><td bgcolor="${C.ink}" class="px" style="background:${C.ink};background-image:radial-gradient(110% 120% at 100% 0%,rgba(255,90,31,.65) 0%,rgba(255,90,31,0) 50%),radial-gradient(80% 90% at 0% 100%,rgba(255,138,61,.22) 0%,rgba(255,138,61,0) 60%);border-radius:30px 30px 0 0;padding:28px 40px 44px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td valign="middle"><a href="${site}/" style="text-decoration:none"><img src="${site}/assets/img/email/logo-light.png" width="140" height="33" alt="GDMobil" style="display:block;width:140px;height:auto;border:0;color:#ffffff;font:700 20px ${FONT}"></a></td>
      ${d.eyebrow ? `<td valign="middle" align="right"><span style="display:inline-block;padding:7px 13px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.07);font-family:${FONT};font-size:11.5px;letter-spacing:.1em;text-transform:uppercase;color:#ffb48f;font-weight:700">${esc(d.eyebrow)}</span></td>` : ""}
    </tr></table>
    <h1 class="h1" style="margin:44px 0 18px;font-family:${DISPLAY};font-size:38px;line-height:1.08;letter-spacing:-.025em;font-weight:700;color:#ffffff">${esc(d.title)}</h1>
    ${para(d.intro)}
    ${d.button?.text ? `<div style="padding-top:10px">${emailButton(d.button.text, d.button.url)}</div>` : ""}
  </td></tr>
  <tr><td style="height:5px;line-height:5px;font-size:0;background:${C.ember};background-image:linear-gradient(90deg,#ff3d1f,${C.ember},${C.ember2},#ffc27a)">&nbsp;</td></tr>

  ${picks.length ? `<!-- продукти -->
  <tr><td class="card px" bgcolor="#ffffff" style="background:#ffffff;padding:38px 40px 26px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr>
      <td valign="bottom"><p class="mu" style="margin:0 0 6px;font-family:${FONT};font-size:11.5px;letter-spacing:.12em;text-transform:uppercase;color:${C.ember};font-weight:700">Подбрано от магазина</p>
        <h2 class="tx" style="margin:0;font-family:${DISPLAY};font-size:23px;line-height:1.2;letter-spacing:-.015em;font-weight:700;color:${C.ink}">${esc(d.picks_title || "Избрано за теб")}</h2></td>
      <td valign="bottom" align="right" class="hide-m"><span class="mu" style="font-family:${DISPLAY};font-size:34px;font-weight:700;color:${C.line}">0${picks.length}</span></td>
    </tr></table>
    ${featured}${small}
    <p class="mu" style="margin:16px 0 0;font-family:${FONT};font-size:12px;line-height:1.5;color:${C.mute}">Цените са към датата на писмото и може да се променят – актуалната цена и наличността са в сайта.</p>
  </td></tr>` : ""}

  <!-- сервиз -->
  <tr><td class="card px" bgcolor="#ffffff" style="background:#ffffff;padding:10px 40px 14px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.ink}" style="background:${C.ink};background-image:radial-gradient(90% 140% at 100% 100%,rgba(255,90,31,.45) 0%,rgba(255,90,31,0) 60%);border-radius:24px"><tr><td style="padding:28px 28px 30px">
      <p style="margin:0 0 8px;font-family:${FONT};font-size:11.5px;letter-spacing:.12em;text-transform:uppercase;color:#ffb48f;font-weight:700">Сервиз GDMobil</p>
      <p style="margin:0 0 10px;font-family:${DISPLAY};font-size:21px;line-height:1.25;font-weight:700;color:#ffffff">Счупен екран или слаба батерия?</p>
      <p style="margin:0 0 18px;font-family:${FONT};font-size:14.5px;line-height:1.6;color:#cfcac2">${esc(d.service || "Казваме цената преди ремонта и ремонтираме само след твоето потвърждение. Ремонт на място в Гоце Делчев или по куриер от цяла България.")}</p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr>${["Дисплей", "Батерия", "Букса", "Заден капак"].map((x) => `<td style="padding:0 6px 6px 0"><span style="display:inline-block;padding:6px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.18);font-family:${FONT};font-size:12.5px;color:#f1efeb;white-space:nowrap">${x}</span></td>`).join("")}</tr></table>
      <a href="${site}/service/" style="font-family:${FONT};font-size:14.5px;font-weight:700;color:#ffffff;text-decoration:none;border-bottom:2px solid ${C.ember};padding-bottom:2px">Цени по модел и записване на час →</a>
    </td></tr></table>
  </td></tr>

  <!-- магазинът -->
  <tr><td class="card px" bgcolor="#ffffff" style="background:#ffffff;padding:14px 40px 36px;border-radius:0 0 30px 30px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="soft" style="background:${C.soft};border-radius:24px"><tr>
      <td class="stack" valign="top" style="padding:24px 26px">
        <p class="mu" style="margin:0 0 6px;font-family:${FONT};font-size:11.5px;letter-spacing:.12em;text-transform:uppercase;color:${C.mute};font-weight:700">Ела в магазина</p>
        <p class="tx" style="margin:0 0 6px;font-family:${DISPLAY};font-size:17px;font-weight:700;color:${C.ink}">${esc(addr)}</p>
        <p class="mu" style="margin:0;font-family:${FONT};font-size:13.5px;line-height:1.6;color:${C.mute}">${esc(hours)}<br><a href="tel:${esc(phone.replace(/\s/g, ""))}" style="color:${C.ink};font-weight:700;text-decoration:none" class="tx">${esc(phone)}</a></p>
      </td>
      <td class="stack" valign="middle" align="right" style="padding:0 26px 24px 0">${emailButton("Упътване", maps, { dark: true })}</td>
    </tr></table>
  </td></tr>

  <!-- долна част (задължителна) -->
  <tr><td align="center" class="mu" style="padding:26px 16px 0;font-family:${FONT};font-size:12px;line-height:1.7;color:${C.mute}">
    <img src="${site}/assets/img/email/logo-dark.png" width="96" alt="GDMobil" class="lg-dark" style="display:block;width:96px;height:auto;margin:0 auto 12px;border:0">
    Получаваш това писмо, защото си се абонирал/а за бюлетина на GDMobil.<br>
    ИН-ТЕЛ ЕООД · ${esc(addr)} · <a href="mailto:${esc(email)}" style="color:${C.mute}">${esc(email)}</a><br>
    <a href="{{ unsubscribe }}" style="color:${C.mute};font-weight:700">Отписване от бюлетина</a> · <a href="${site}/" style="color:${C.mute}">gdmobil.bg</a>
  </td></tr>
</table></td></tr></table></body></html>`;
}

/** Тестово писмо до собственика (връзките на Brevo се заменят с адреси на сайта). */
export async function newsletterTest(d, site) {
  if (!mailEnabled()) return false;
  const html = renderNewsletter(d, site, await storeInfo()).replace(/\{\{\s*mirror\s*\}\}/g, site + "/").replace(/\{\{\s*unsubscribe\s*\}\}/g, site + "/unsubscribe/");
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
        htmlContent: renderNewsletter(d, site, await storeInfo()), recipients: { listIds: [list] }, inlineImageActivation: false,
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
