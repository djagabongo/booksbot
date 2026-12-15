/* GDMobil – зарежда настройките от админ панела и стартира магазина.
   Настройките идват от /api/settings (Netlify Blobs). Ако не са достъпни
   (локално отваряне, без интернет), магазинът тръгва с данните по подразбиране. */
(() => {
  "use strict";
  const KEY = "gdm2_overrides";
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };
  const write = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };

  // цени, наличност, скрити/изтрити продукти, варианти и редакции – за списък от групи
  function applyGroups(o, groups) {
    o = o || {};
    const prices = o.prices || {}, stock = o.stock || {}, hidden = new Set([...(o.hidden || []), ...(o.deleted || [])]);
    const vadd = o.vadd || {}, vedits = o.vedits || {}, vdel = new Set((o.vdel || []).map(String));
    const VI = { storage: 1, ram: 2, color: 3, conn: 4, model: 12 };
    const str = (x) => String(x ?? "").slice(0, 80);
    groups.forEach((g) => {
      (Array.isArray(vadd[g.s]) ? vadd[g.s] : []).forEach((x) => {
        if (!x || !x.id) return;
        g.v.push([Number(x.id), str(x.storage), str(x.ram), str(x.color), str(x.conn), null, x.img || (g.v[0] && g.v[0][6]) || "", "", 0, 1, [], null, str(x.model), str(x.vmk)]);
      });
      g.v.forEach((v) => { const e = vedits[v[0]]; if (e && typeof e === "object") for (const k in VI) if (k in e) v[VI[k]] = str(e[k]); });
      if (vdel.size) g.v = g.v.filter((v) => !vdel.has(String(v[0])));
    });
    groups = groups.filter((g) => g.v.length && !hidden.has(g.s));
    groups.forEach((g) => g.v.forEach((v) => {
      if (prices[v[0]] != null && prices[v[0]] !== "") v[5] = Number(prices[v[0]]);
      if (stock[v[0]] === 0 || stock[g.s] === 0) v[9] = 0;
    }));
    const soon = new Set(Array.isArray(o.soon) ? o.soon : []); // „Очаква се“ от админ панела
    groups.forEach((g) => { if (soon.has(g.s)) g.so = 1; });
    const ed = o.edits && typeof o.edits === "object" ? o.edits : {};
    const ok = (u) => typeof u === "string" && /^(media\/[a-z0-9]+\.(webp|jpg|png)|https:\/\/[^\s"'<>]+)$/.test(u);
    const gal = (e) => (Array.isArray(e.gal) ? e.gal.filter(ok) : null);
    groups.forEach((g) => {
      const e = ed[g.s]; if (!e) return;
      if (e.n && String(e.n).trim()) g.n = String(e.n).trim();
      if (typeof e.d === "string" && e.d.trim()) g.d = e.d.trim();
      if (/^[A-G]$/.test(e.ec || "")) g.ec = e.ec; else if (e.ec === "-") delete g.ec; // енергиен клас от админ панела ("-" = без етикет)
      const gl = gal(e);
      g.v.forEach((v) => {
        const vi = e.vimg && e.vimg[v[0]];
        if (ok(vi)) v[6] = vi; else if (ok(e.img)) v[6] = e.img;
        if (gl) v[10] = gl;
      });
    });
    return groups;
  }

  function apply(o) {
    if (!o || typeof o !== "object") return;
    const S = window.STORE, L = (window.LABELS = window.LABELS || {}), C = window.CATALOG;
    // 1) магазин: контакти, работно време, доставка, начална страница, социални мрежи
    if (o.store && typeof o.store === "object") {
      const st = o.store;
      ["phone", "email", "address", "viber", "orderEndpoint", "heroSlug", "tagline"].forEach((k) => { if (typeof st[k] === "string" && st[k].trim()) S[k] = st[k].trim(); });
      if (typeof st.viber === "string") S.viber = st.viber.replace(/\D/g, "");
      if (typeof st.whatsapp === "string") S.whatsapp = st.whatsapp.replace(/\D/g, "");
      if (typeof st.orderEndpoint === "string") S.orderEndpoint = st.orderEndpoint.trim();
      ["deliveryOffice", "deliveryAddress", "freeShipOver"].forEach((k) => { if (k in st) S[k] = st[k] === "" || st[k] == null ? null : Number(st[k]); });
      if (st.shipMode === "fixed" || st.shipMode === "tariff") S.shipMode = st.shipMode;
      if (typeof st.codFeeShown === "boolean") S.codFeeShown = st.codFeeShown;
      if (Array.isArray(st.hours) && st.hours.length === 3) S.hours = st.hours.map((r) => [String(r[0]), String(r[1])]);
      if (Array.isArray(st.featured) && st.featured.length) S.featured = st.featured.map(String);
      if (Array.isArray(st.heroSlides) && st.heroSlides.length) S.heroSlides = st.heroSlides.filter((x) => x && typeof x === "object");
      if (st.social && typeof st.social === "object") S.social = { ...S.social, ...st.social };
      if (Array.isArray(st.repairPrices) && st.repairPrices.length) { window.REPAIR_PRICES = st.repairPrices.filter((r) => r && r.m && Array.isArray(r.p)); window.syncRepairRanges?.(); }
      if (typeof st.aiChat === "boolean") S.aiChat = st.aiChat;
      if (Array.isArray(st.tradeIn)) S.tradeIn = st.tradeIn.filter((r) => r && typeof r.m === "string" && Array.isArray(r.p)).map((r) => ({ b: String(r.b || "").slice(0, 30), m: r.m.slice(0, 60), p: r.p.slice(0, 3).map((x) => Number(x) || 0) }));
      if (st.maintenance && typeof st.maintenance === "object") {
        const m = st.maintenance, u = Date.parse(m.until);
        S.maintenance = { on: m.on === true, until: Number.isFinite(u) ? u : 0, text: typeof m.text === "string" ? m.text.slice(0, 400) : "" };
      }
      if (st.heroImage === "auto" || (st.heroSlug && st.heroSlug !== "samsung-galaxy-s26-ultra-model-119473")) S.heroImage = "";
      if (st.phone) S.phoneIntl = "+359" + st.phone.replace(/\D/g, "").replace(/^0/, "");
    }
    // 2) етикети и намаления
    if (o.labels && typeof o.labels === "object") {
      if (Array.isArray(o.labels.new)) L.new = o.labels.new;
      if (Array.isArray(o.labels.hot)) L.hot = o.labels.hot;
      if (o.labels.sale && typeof o.labels.sale === "object") L.sale = o.labels.sale;
      if (Array.isArray(o.labels.newAdd)) L.newAdd = o.labels.newAdd;
      if (Array.isArray(o.labels.newRemove)) L.newRemove = o.labels.newRemove;
    }
    // 3) продукти, добавени ръчно от админ панела
    if (C) {
      const padd = o.padd && typeof o.padd === "object" ? o.padd : {};
      for (const s in padd) {
        const d = padd[s];
        if (!d || !d.n || C.groups.some((g) => g.s === s) || !/^[a-z0-9-]{3,90}$/.test(s)) continue;
        C.groups.push({ s, n: String(d.n).slice(0, 160), b: String(d.b || "").slice(0, 40), c: ["phones", "tablets", "accessories"].includes(d.c) ? d.c : "accessories",
          mk: "", sc: String(d.sc || "").slice(0, 40), cm: Array.isArray(d.cm) ? d.cm.map(String) : [], v: [] });
      }
      C.groups = applyGroups(o, C.groups);
      const hidden = new Set([...(o.hidden || []), ...(o.deleted || [])]), prices = o.prices || {}, stock = o.stock || {};
      C.items = C.items.filter((i) => !hidden.has(i.s));
      C.items.forEach((i) => {
        if (prices[i.i] != null && prices[i.i] !== "") i.p = Number(prices[i.i]);
        if (stock[i.i] === 0 || stock[i.s] === 0) i.st = 0;
        if (Array.isArray(o.soon) && o.soon.includes(i.s)) i.so = 1;
      });
    }
    // 4) блог от админ панела (замества статиите в assets/content.js); черновите не се показват
    if (Array.isArray(o.blog) && window.CONTENT) {
      const okHref = (h) => typeof h === "string" && /^(#\/|\/(?!\/)|https:\/\/)/.test(h);
      const KINDS = ["p", "h2", "ul", "tip", "cta", "compare", "products", "repairs"];
      window.CONTENT.blog = o.blog.filter((g) => g && !g.draft && /^[a-z0-9-]{1,90}$/.test(g.slug) && typeof g.title === "string" && g.title.trim() && Array.isArray(g.blocks))
        .map((g) => ({ slug: g.slug, tag: String(g.tag || "").slice(0, 40), date: /^\d{4}-\d{2}-\d{2}$/.test(g.date) ? g.date : "", minutes: Math.max(1, Number(g.minutes) || 1),
          title: g.title.slice(0, 200), desc: String(g.desc || "").slice(0, 400),
          img: typeof g.img === "string" && /^((assets|media)\/[\w\/.-]+\.(webp|jpe?g|png|svg)|[a-f0-9]{20}|cs\d+)$/.test(g.img) ? g.img : "",
          credit: g.credit && typeof g.credit.by === "string" && /^https:\/\/[^\s"<>]+$/.test(g.credit.src || "") ? { by: g.credit.by.slice(0, 80), lic: String(g.credit.lic || "").slice(0, 40), src: g.credit.src } : null,
          blocks: g.blocks.filter((b) => Array.isArray(b) && KINDS.includes(b[0]) && (b[0] !== "cta" || (b[1] && okHref(b[1].href)))) }));
    }
    // 5) отзиви и статистика
    // връзка за отзив в Google Business Profile по подразбиране (админът може да я смени)
    window.REVIEWS = { writeUrl: "https://g.page/r/CebpscEiju0iEBM/review", ...(o.reviews && typeof o.reviews === "object" ? o.reviews : {}) };
    if (!window.REVIEWS.writeUrl) window.REVIEWS.writeUrl = "https://g.page/r/CebpscEiju0iEBM/review";
    if (o.analytics && typeof o.analytics === "object") window.ANALYTICS = o.analytics;
  }

  // ---------- „Сайтът се обновява“ с обратно броене (включва се от админ панела) ----------
  function maintenance() {
    const m = window.STORE.maintenance;
    if (!m || !m.on || (m.until && Date.now() >= m.until)) return false;
    // админът (влязъл в панела в този браузър през последните 12 ч.) вижда сайта нормално
    let admin = 0; try { admin = +localStorage.getItem("gdm_admin_seen") || 0; } catch {}
    if (Date.now() - admin < 12 * 3600e3) { window.GDM_MNT_PREVIEW = m; return false; }
    const S = window.STORE, e = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const tel = (S.phone || "").replace(/\s/g, "");
    const box = document.createElement("div");
    box.className = "mnt"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-labelledby", "mntH");
    const when = m.until ? new Date(m.until).toLocaleString("bg-BG", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "";
    box.innerHTML = `<div class="mnt__card">
      <img class="mnt__logo" src="assets/img/logo-h.webp" alt="GDMobil" height="34">
      <div class="mnt__gear" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/></svg></div>
      <h1 id="mntH">Обновяваме сайта</h1>
      <p class="mnt__txt">${e(m.text || "Подготвяме нещо ново и по-удобно за теб. Магазинът и сервизът работят както обикновено.")}</p>
      ${m.until ? `<div class="mnt__cd" aria-live="off">${["дни", "часа", "мин", "сек"].map((l, i) => `<div><b data-cd="${i}">00</b><span>${l}</span></div>`).join("")}</div>
      <p class="mnt__when">Отваряме: <b>${e(when)}</b></p>` : `<p class="mnt__when"><b>Връщаме се съвсем скоро.</b></p>`}
      <div class="mnt__contact">
        ${tel ? `<a class="mnt__btn" href="tel:${e(tel)}">📞 ${e(S.phone)}</a>` : ""}
        ${S.email ? `<a class="mnt__btn mnt__btn--ghost" href="mailto:${e(S.email)}">✉️ ${e(S.email)}</a>` : ""}
      </div>
      ${S.address ? `<p class="mnt__addr">📍 ${e(S.address)}</p>` : ""}
    </div>`;
    const put = () => { document.body.appendChild(box); document.documentElement.classList.add("mnt-on"); };
    document.body ? put() : addEventListener("DOMContentLoaded", put);
    document.title = "Обновяваме сайта | GDMobil";
    if (m.until) {
      const tick = () => {
        let s = Math.max(0, Math.round((m.until - Date.now()) / 1000));
        if (!s) { clearInterval(t); setTimeout(() => location.reload(), 1500); }
        const v = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60];
        v.forEach((n, i) => { const el = box.querySelector(`[data-cd="${i}"]`); if (el) el.textContent = String(n).padStart(2, "0"); });
        box.querySelector(".mnt__cd > div").hidden = v[0] === 0;
      };
      const t = setInterval(tick, 1000); tick();
    }
    // ако админът отвори сайта по-рано – страницата се презарежда сама
    setInterval(() => fetch("/api/settings", { cache: "no-cache" }).then((r) => r.ok && r.json()).then((o) => {
      const n = o && o.store && o.store.maintenance;
      if (!n || n.on !== true || (Date.parse(n.until) || 0) !== (m.until || 0)) { try { localStorage.removeItem("gdm2_overrides"); } catch {} location.reload(); }
    }).catch(() => {}), 60000);
    return true;
  }

  function start(o) {
    apply(o);
    if (maintenance()) return;
    const base = document.querySelector("base") ? "/" : "";
    const s = document.createElement("script");
    s.src = base + "assets/app.js";
    document.body.appendChild(s);
    // аксесоарите – отделен файл, зарежда се паралелно и се добавя, щом пристигне
    const ready = (groups) => { window.CATALOG_ACC_READY = groups; dispatchEvent(new CustomEvent("gdm:acc", { detail: groups })); };
    if (window.CATALOG_ACC) return ready(applyGroups(o, window.CATALOG_ACC));
    const a = document.createElement("script");
    a.src = base + "assets/catalog-acc.js";
    a.onload = () => ready(applyGroups(o, window.CATALOG_ACC || []));
    a.onerror = () => ready([]); // няма отделен файл (напр. при разработка) – каталогът е пълен
    document.body.appendChild(a);
  }

  if (!/^https?:$/.test(location.protocol)) return start(null);
  // Винаги се взимат актуалните настройки от сървъра (изтрити/скрити продукти, цени).
  // Запомнените се ползват само ако сървърът не отговори до 1,2 с или няма връзка.
  // Ако админ панелът в този браузър току-що е записал промени (до 2 мин.), те се ползват веднага.
  const box = read(), cached = box && box.t ? box.o : box;
  let done = false;
  const go = (o) => { if (!done) { done = true; start(o); } };
  if (box && box.admin && Date.now() - box.t < 120000) go(cached);
  const timer = setTimeout(() => go(cached), 1200);
  // един повторен опит при временна грешка на сървъра (напр. 502 при „студен старт“)
  const getSettings = () => fetch("/api/settings", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null));
  getSettings().catch(() => null).then((o) => o || getSettings())
    .then((o) => { if (o) write({ t: Date.now(), o }); clearTimeout(timer); go(o || cached); })
    .catch(() => { clearTimeout(timer); go(cached); });
})();
