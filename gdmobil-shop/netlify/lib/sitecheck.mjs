// GDMobil – нощна проверка на сайта и каталога (без AI). Пуска се от hourly.mjs в 03:xx и с /check в Telegram.
// Търси: затворен сайт („Обновяване“) от много време, страници с грешка, цени 0 или странни, продукти без снимка,
// ръчно добавени продукти без цена/описание, счупени качени снимки, изтекли, но включени промо кодове, липсващи настройки.
import { loadBase, loadOverrides, gkey, eur, sofiaDay } from "./shopbot.mjs";

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };

async function status(url, ms = 12000) {
  try {
    const r = await fetch(url, { method: "GET", signal: AbortSignal.timeout(ms), headers: { "cache-control": "no-cache" } });
    return r.status;
  } catch (e) { return e?.name === "TimeoutError" ? "timeout" : "error"; }
}

export async function siteCheck(site, store) {
  const issues = [], notes = [];
  const [base, o] = await Promise.all([loadBase(site).catch(() => null), loadOverrides()]);

  // 1) затворен сайт
  const m = o.store?.maintenance;
  if (m?.on) {
    const until = Date.parse(m.until), since = Date.parse(m.since || o._savedAt || "");
    const fmt = (t) => new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(t);
    if (!until || until > Date.now()) issues.push(`🛠 Сайтът е ЗАТВОРЕН за клиентите („Обновяваме сайта“)${since ? " от " + fmt(since) : ""}${until ? " до " + fmt(until) : " без таймер"}. Ако не е нарочно: /open`);
  }

  // 2) страници
  const pages = ["/", "/p/samsung-galaxy-s26-ultra-model-119473/", "/feeds/base.json", "/feeds/products.xml", "/sitemap.xml", "/robots.txt", "/api/settings", "/admin.html"];
  const st = await Promise.all(pages.map((p) => status(site + p)));
  pages.forEach((p, i) => { if (st[i] !== 200) issues.push(`🌐 ${p} → ${st[i]}`); });

  // 3) каталог
  if (!base?.rows?.length) issues.push("📦 Каталогът (feeds/base.json) не се зарежда.");
  else {
    const off = new Set([...(o.hidden || []), ...(o.deleted || [])]);
    const price = (r) => (o.prices?.[r.id] != null && o.prices[r.id] !== "" ? Number(o.prices[r.id]) : r.p);
    const groups = new Map();
    for (const r of base.rows) { if (off.has(r.s) || off.has(gkey(r))) continue; const k = gkey(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const zero = [], cheap = [], odd = [], noImg = [];
    for (const [g, rows] of groups) {
      const ps = rows.map(price);
      rows.forEach((r, i) => {
        if (!(ps[i] > 0)) zero.push(r.t);
        else if (r.c !== "accessories" && ps[i] < 15) cheap.push(`${r.t} – ${eur(ps[i])}`);
        if (!r.im) noImg.push(r.t);
      });
      const md = median(ps.filter((p) => p > 0));
      if (rows.length > 1 && md) rows.forEach((r, i) => { if (ps[i] > 0 && (ps[i] > md * 3 || ps[i] < md / 3)) odd.push(`${r.t} – ${eur(ps[i])} (другите ~${eur(md)})`); });
      const sale = Number(o.labels?.sale?.[g] || 0);
      if (sale > 40) notes.push(`💸 ${rows[0].t.split(" ").slice(0, 5).join(" ")}: намаление −${sale}% – нарочно ли е?`);
    }
    const list = (title, arr) => arr.length && issues.push(`${title} (${arr.length}):\n${arr.slice(0, 6).map((x) => "• " + x).join("\n")}${arr.length > 6 ? "\n• …" : ""}`);
    list("💶 Цена 0 или празна", zero);
    list("💶 Телефон/таблет под 15 €", cheap);
    list("💶 Цена, много различна от другите варианти", odd);
    if (noImg.length > 20) notes.push(`🖼 ${noImg.length} артикула без снимка в каталога.`);
  }

  // 4) ръчно добавени продукти
  const padd = o.padd || {};
  for (const [s, d] of Object.entries(padd)) {
    if ((o.hidden || []).includes(s) || (o.deleted || []).includes(s)) continue;
    const vs = (o.vadd?.[s] || []).filter(Boolean);
    const miss = [];
    if (!vs.length) miss.push("няма вариант");
    if (vs.length && !vs.some((v) => Number(o.prices?.[v.id]) > 0)) miss.push("няма цена");
    if (!o.edits?.[s]?.img && !vs.some((v) => v.img)) miss.push("няма снимка");
    if (!o.edits?.[s]?.d) miss.push("няма описание");
    if (miss.length) issues.push(`🆕 „${d.n}“ (добавен ръчно): ${miss.join(", ")}`);
  }

  // 5) качени снимки (до 40)
  const media = new Set();
  for (const e of Object.values(o.edits || {})) { if (e?.img) media.add(e.img); (e?.gal || []).forEach((x) => media.add(x)); }
  for (const vs of Object.values(o.vadd || {})) (vs || []).forEach((v) => v?.img && media.add(v.img));
  const ml = [...media].filter((u) => /^media\//.test(u)).slice(0, 40);
  const ms = await Promise.all(ml.map((u) => status(`${site}/${u}`, 8000)));
  const bad = ml.filter((_, i) => ms[i] !== 200);
  if (bad.length) issues.push(`🖼 Качени снимки, които не се отварят (${bad.length}): ${bad.slice(0, 4).join(", ")}`);

  // 6) промо кодове
  const today = sofiaDay(new Date());
  const expired = (o.promos || []).filter((p) => p.active !== false && p.until && p.until < today).map((p) => p.code);
  if (expired.length) notes.push(`🎟️ Изтекли, но включени промо кодове (клиентите не могат да ги ползват): ${expired.join(", ")} – изключи с /promo КОД off.`);

  // 7) настройки
  const env = [["BREVO_API_KEY", "имейлите до клиенти"], ["MAIL_FROM", "подателя на имейлите"], ["BREVO_LIST_ID", "бюлетина"], ["ANTHROPIC_API_KEY", "AI чата и агентите"]]
    .filter(([k]) => !process.env[k]).map(([k, w]) => `${k} (${w})`);
  if (env.length) notes.push(`⚙️ Липсват в Netlify: ${env.join(", ")}.`);
  if (store) {
    const idx = (await store.get("index", { type: "json" }).catch(() => null)) || [];
    const old = idx.filter((x) => x.status === "new" && x.type !== "newsletter" && Date.now() - Date.parse(x.createdAt) > 2 * 864e5 && Date.now() - Date.parse(x.createdAt) < 60 * 864e5);
    if (old.length) notes.push(`⏳ ${old.length} заявки стоят „нови“ над 2 дни: ${old.slice(0, 5).map((x) => x.ref).join(", ")} – /pending`);
  }

  const text = issues.length || notes.length
    ? `🔍 Проверка на сайта – ${issues.length ? issues.length + " проблема" : "без грешки"}${notes.length ? `, ${notes.length} бележки` : ""}\n\n${[...issues, ...notes].join("\n\n")}`
    : "🔍 Проверка на сайта: всичко е наред – страниците отговарят, цените и снимките са в ред.";
  return { issues, notes, text };
}
