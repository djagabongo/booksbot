/* ========== GDMobil – логика на магазина ========== */
(() => {
  "use strict";

  const S = window.STORE;
  const C = window.CATALOG;
  const LEGAL = window.LEGAL || {};
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt0 = new Intl.NumberFormat("bg-BG", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  const fmt2 = new Intl.NumberFormat("bg-BG", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // еднакъв формат навсякъде: цели суми без стотинки („1285 €“), иначе с два знака („14,70 €“)
  const eur = (n) => (n == null ? "" : Math.round(n * 100) % 100 ? fmt2.format(n) : fmt0.format(n));
  const plural = (n, one, many) => `${n.toLocaleString("bg-BG")} ${n === 1 ? one : many}`;
  const tel = S.phoneIntl || S.phone.replace(/\s/g, "");

  /* ---------- безопасно localStorage ---------- */
  const PREF_KEYS = new Set(["recent", "searches", "mymodel"]); // „Предпочитания“ – само със съгласие
  const store = {
    get(k, d) { try { const v = localStorage.getItem("gdm2_" + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) {
      try {
        if (PREF_KEYS.has(k) && !consent().prefs) { localStorage.removeItem("gdm2_" + k); return; }
        localStorage.setItem("gdm2_" + k, JSON.stringify(v));
      } catch {}
    },
  };
  // Съгласие за незадължителни бисквитки/локално хранилище; пита се отново след 12 месеца или при нова версия.
  const CONSENT_V = 1;
  function consent() {
    try { const c = JSON.parse(localStorage.getItem("gdm2_consent") || "null"); if (c && c.v === CONSENT_V && Date.now() - c.at < 365 * 864e5) return c; } catch {}
    return { v: 0, prefs: false, stats: false, ext: false };
  }

  /* ---------- каталог ---------- */
  const noThumb = new Set(C.noThumb || []);
  const csImg = (h, w) => `https://casestore.bg/cdn/img/products/${h.slice(3)}${h.includes("?") ? "&" : "?"}width=${w}&height=${w}`;
  const full = (h) => (!h ? "assets/img/camera.svg" : h.startsWith("cs:") ? csImg(h, 600) : /^(assets\/|https:|media\/)/.test(h) ? h : `assets/img/products/${h}.webp`);
  const thumb = (h) => (h && h.startsWith("cs:") ? csImg(h, 300) : h && h.startsWith("https:") ? h.replace(/width=\d+&height=\d+/, "width=300&height=300")
    : !h || h.startsWith("assets/") || h.startsWith("media/") || /^cs\d+$/.test(h) || noThumb.has(h) ? full(h) : `assets/img/products/${h}-sm.webp`);
  const finalPrice = (base, disc) => (base == null ? null : disc ? Math.round(base * (100 - disc)) / 100 : base);
  const CAT_NAMES = Object.fromEntries(window.CATEGORIES.map((c) => [c.key, c.name]));
  const MODEL_NAMES = Object.fromEntries(C.models.map((m) => [m.key, m.name.toLowerCase().startsWith(m.brand.toLowerCase()) ? m.name : `${m.brand} ${m.name}`]));
  const slugify = (t) => String(t).toLowerCase().replace(/\+/g, " plus").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const MODEL_BY_SLUG = new Map(C.models.map((m) => [slugify(MODEL_NAMES[m.key]), m.key]));
  // страница „Аксесоари за модел“ има за модели с поне 3 аксесоара (същото правило като в tools/build_dist.py)
  // страница „<Категория> <Марка>“ има за марки с поне 3 продукта в категорията (като в tools/build_dist.py)
  const brandPage = (c, b) => b && !b.includes(",") && slugify(b) && PRODUCTS.filter((p) => p.cat === c && p.brand === b).length >= 3 ? `/c/${c}/${slugify(b)}/` : "";
  const accPage = (k) => MODEL_NAMES[k] && PRODUCTS.filter((p) => p.cat === "accessories" && (p.compat || []).includes(k)).length >= 3 ? `/aksesoari/${slugify(MODEL_NAMES[k])}/` : "";
  // Viber и WhatsApp (номерата се задават в админ панела; празно = не се показват)
  const chatApps = (text = "") => [
    S.viber && ["viber", "Viber", `viber://chat?number=%2B${encodeURIComponent(S.viber)}${text ? "&draft=" + encodeURIComponent(text) : ""}`],
    S.whatsapp && ["whatsapp", "WhatsApp", `https://wa.me/${encodeURIComponent(S.whatsapp)}${text ? "?text=" + encodeURIComponent(text) : ""}`],
  ].filter(Boolean);
  const chatBtns = (text, cls = "") => chatApps(text).map(([k, n, u]) => `<a class="btn btn--sm msg-app msg-app--${k} ${cls}" href="${esc(u)}"${k === "whatsapp" ? ' target="_blank" rel="noopener"' : ""}>${socIcon(k)} ${n}</a>`).join("");

  const PRODUCTS = [];
  const BY_SLUG = new Map();
  const BY_ID = new Map();
  const OPT_KEYS = ["model", "storage", "color", "ram", "conn"];
  const OPT_LABEL = { model: "За модел", storage: "Вградена памет", color: "Цвят", ram: "RAM", conn: "Свързаност" };
  let cardModel = ""; // избран модел в каталога → картата отваря продукта с този модел

  const L = window.LABELS || {};
  const SALE = L.sale || {};
  const NEW_RE = (L.new || []).length ? new RegExp((L.new || []).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i") : null;
  const HOT = new Set(L.hot || []);
  const NEW_ADD = new Set(L.newAdd || []), NEW_REMOVE = new Set(L.newRemove || []);

  function addProduct(p) {
    p.variants.forEach((v) => {
      const pct = SALE[v.id] ?? SALE[p.slug];
      if (pct > 0 && pct < 100) v.disc = pct;
      v.price = finalPrice(v.base, v.disc);
      // реална стара цена от източника (напр. casestore.bg) → етикет „-X%“ и зачеркната цена
      if (!v.disc && v.old > v.price) { v.disc = Math.round((1 - v.price / v.old) * 100); v.base = v.old; }
      BY_ID.set(v.id, { p, v });
    });
    const priced = p.variants.filter((v) => v.price != null);
    p.min = priced.length ? Math.min(...priced.map((v) => v.price)) : null;
    p.def = p.variants[0];
    p.img = p.def.img;
    p.opts = {};
    for (const k of OPT_KEYS) {
      const vals = [...new Set(p.variants.map((v) => v[k]).filter(Boolean))];
      if (vals.length) p.opts[k] = vals;
    }
    p.disc = Math.max(0, ...p.variants.map((v) => v.disc || 0));
    p.tags = {
      new: NEW_ADD.has(p.slug) || (!NEW_REMOVE.has(p.slug) && !!NEW_RE && (p.cat === "phones" || p.cat === "tablets") && NEW_RE.test(p.name)),
      hot: HOT.has(p.slug),
      sale: p.disc > 0,
    };
    p.search = norm(`${p.brand} ${p.name} ${p.sub || ""} ${(p.compat || []).map((k) => MODEL_NAMES[k] || "").join(" ")}`);
    PRODUCTS.push(p);
    BY_SLUG.set(p.slug, p);
  }

  const addGroup = (g) => {
    if (BY_SLUG.has(g.s)) return;
    addProduct({
      kind: "g", slug: g.s, name: g.n, brand: g.b, cat: g.c, mk: g.mk, ec: g.ec || "", soon: !!g.so, specs: g.sp || {}, sub: g.sc, compat: g.cm, desc: g.d,
      variants: g.v.map((a) => ({ id: a[0], storage: a[1], ram: a[2], color: a[3], conn: a[4], base: a[5], img: a[6], code: a[7], disc: a[8], stock: a[9], gal: a[10] || [], old: a[11], model: a[12] || "", vmk: a[13] || "" })),
    });
  };
  C.groups.forEach(addGroup);
  // Аксесоарите идват от отделен файл след показването на страницата (по-бързо зареждане).
  let ACC_READY = false;
  for (const i of C.items) {
    addProduct({
      kind: "i", slug: i.s, name: i.n, brand: i.b, cat: i.c, soon: !!i.so, sub: i.sc, compat: i.cm, desc: i.d, specs: {},
      variants: [{ id: i.i, base: i.p, disc: i.dc, stock: i.st, img: i.im, old: i.op, gal: i.gl || [] }],
    });
  }
  const FEATURED = S.featured.map((s) => BY_SLUG.get(s)).filter(Boolean);
  const featuredRank = new Map(FEATURED.map((p, i) => [p, i]));

  /* ---------- търсене ---------- */
  function norm(s) {
    return String(s).toLowerCase().replace(/[„“"'()+,]/g, " ").replace(/\s+/g, " ");
  }
  const ALIASES = [
    [/айфон|ифон/g, "iphone"], [/айпад/g, "ipad"], [/самсунг/g, "samsung"], [/галакси/g, "galaxy"],
    [/ксиаоми|шаоми|сяоми/g, "xiaomi"], [/редми/g, "redmi"], [/гугъл|пиксел/g, "pixel"], [/хуауей|хуавей/g, "huawei"],
    [/моторола/g, "motorola"], [/нокия/g, "nokia"], [/хонор/g, "honor"], [/еърподс|ейрподс/g, "airpods"],
    [/(^| )про(?= |$)/g, "$1pro"], [/(^| )макс(?= |$)/g, "$1max"], [/(^| )ултра(?= |$)/g, "$1ultra"], [/(^| )плюс(?= |$)/g, "$1plus"],
    [/(^| )мини(?= |$)/g, "$1mini"], [/(^| )фолд(?= |$)/g, "$1fold"], [/(^| )флип(?= |$)/g, "$1flip"], [/(^| )ейр(?= |$)/g, "$1air"],
    [/зарядно/g, "заряд"], [/кейс|калъфче/g, "калъф"], [/стъкло/g, "протектор"], [/слушалка/g, "слушалк"],
  ];
  function tokens(q) {
    let s = norm(q);
    for (const [re, to] of ALIASES) s = s.replace(re, to);
    return s.split(" ").filter(Boolean);
  }
  const matches = (p, toks) => toks.every((t) => p.search.includes(t));

  /* ---------- цветове ---------- */
  const COLORS = [
    [/прозрач|transparent|clear|кристал/i, "linear-gradient(135deg,#ffffff,#d9e4ee)"],
    [/многоцвет|multi|rainbow|дъга/i, "conic-gradient(#ff5a5a,#ffd84d,#5ad17a,#4f9cff,#b36bff,#ff5a5a)"],
    [/мента|тюркоаз|mint|turquoise/i, "#7fd1c0"],
    [/кафяв|бежов|brown|beige|camel/i, "#a47e5b"],
    [/черен|black|obsidian|graphite|midnight|night|charcoal|onyx|pitch|mulberry|scarab|hematite/i, "#1f2023"],
    [/бял|white|porcelain|cream|ivory|frost|cloud dancer|silk/i, "#f1f0ec"],
    [/сребр|silver|moonstone|meteor/i, "#d4d6da"],
    [/сив|gray|grey|titanium|stellar|fog/i, "#8d9096"],
    [/бордо|burgundy|berry|wine/i, "#6e1f2e"],
    [/червен|red|coral|hibiscus/i, "#d8433c"],
    [/оранж|orange|canyon|sunset|blossom/i, "#e3793b"],
    [/злат|gold|sand|dune|mocha|cocoa|brown|umber/i, "#d6b98a"],
    [/розов|pink|rose|blush/i, "#efb6c5"],
    [/лилав|violet|purple|lavender|lilac|lotus/i, "#9a86c9"],
    [/зелен|green|olive|sage|mint|jade|pistachio|lemongrass|sprout|teal|trail|mountain/i, "#7fa37a"],
    [/син|blue|navy|indigo|denim|glacier|sky|ultramarine|icy|aqua|ice/i, "#4f74b8"],
    [/жълт|yellow/i, "#f2d04b"],
  ];
  const colorHex = (n) => (COLORS.find(([re]) => re.test(n)) || [0, "linear-gradient(135deg,#e8e8e8,#9a9a9a)"])[1];

  /* ---------- състояние ---------- */
  const state = {
    cart: store.get("cart", []),
    favs: store.get("favs", []),
    compare: store.get("compare", []),
    recent: store.get("recent", []),
  };
  const saveState = (k) => store.set(k, state[k]);

  /* ---------- икони ---------- */
  const IC = {
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    heart: '<path d="M12 21s-7.5-4.6-9.5-9.3C1 8 3.4 4.5 7 4.5c2 0 3.5 1 5 2.8 1.5-1.8 3-2.8 5-2.8 3.6 0 6 3.5 4.5 7.2C19.5 16.4 12 21 12 21z"/>',
    swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    mobile: '<rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M10.5 18.5h3"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    store: '<path d="M3 9l1.5-5h15L21 9M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0V9zM5 13v8h14v-8M10 21v-5h4v5"/>',
    truck: '<path d="M1 4h14v12H1zM15 9h4l3 3v4h-7z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    filter: '<path d="M3 5h18M6 12h12M10 19h4"/>',
    zoom: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    screen: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="m9 8 3 3 3-5"/>',
    battery: '<rect x="2" y="7" width="18" height="10" rx="2"/><path d="M22 11v2M6 10v4M10 10v4"/>',
    plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0V8zM12 18v4"/>',
    back: '<rect x="6" y="2" width="12" height="20" rx="2"/><circle cx="10" cy="6.5" r="1.5"/>',
    camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
    buttons: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M4 7v4M20 7v2"/>',
    software: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="1"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L22 14l-8 8-2.3-2.3a4 4 0 0 0-5-5L2 10l8-8z"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5V8z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
    check: '<path d="m5 12 5 5L20 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    bag: '<path d="M6 7h12l-1 13H7L6 7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    chevL: '<path d="m15 18-6-6 6-6"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    chevR: '<path d="m9 18 6-6-6-6"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
    trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  };
  const icon = (n, cls = "ic") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;

  /* ---------- общи UI елементи ---------- */
  const imgTag = (h, alt, cls = "", big) =>
    `<img class="${cls}" src="${esc(big ? full(h) : thumb(h))}" data-full="${esc(full(h))}" alt="${esc(alt)}" loading="lazy" decoding="async">`; // load/error – чрез общите обработчици по-долу (CSP забранява onload="…")
  document.addEventListener("load", (e) => { const t = e.target; if (t && t.tagName === "IMG" && t.dataset.full != null) t.classList.add("ld"); }, true);
  document.addEventListener("error", (e) => {
    const t = e.target; if (!t || t.tagName !== "IMG" || t.dataset.full == null) return;
    if (t.dataset.full && t.src.indexOf(t.dataset.full) < 0) t.src = t.dataset.full;
    else { delete t.dataset.full; t.alt = ""; t.style.visibility = "hidden"; }
  }, true);
  const isFav = (slug) => state.favs.includes(slug);
  const inCmp = (slug) => state.compare.includes(slug);
  const canCompare = (p) => p.cat === "phones" || p.cat === "tablets";
  // Двойно обозначаване: евро и лева по фиксирания курс до S.dualUntil
  const DUAL = !!S.dualUntil && new Date().toISOString().slice(0, 10) <= S.dualUntil;
  const bgn = (n) => (n == null || !DUAL ? "" : new Intl.NumberFormat("bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.round(n * (S.bgnRate || 1.95583) * 100) / 100) + " лв.");
  const bgnHtml = (n) => (DUAL && n != null ? `<small class="bgn">${bgn(n)}</small>` : "");
  // енергиен клас по ЕС етикета (Регламент (ЕС) 2023/1669): стрелка в цвета на класа + скала A–G, до цената
  const EC_COL = { A: "#00a651", B: "#50b848", C: "#bed630", D: "#fff200", E: "#fcb814", F: "#f36f21", G: "#ed1c24" };
  const ecHtml = (p, sm) => (p.ec && EC_COL[p.ec]
    ? `<span class="ec${sm ? " ec--sm" : ""}" role="img" aria-label="Енергиен клас ${p.ec} по скала от A до G" title="Енергиен клас ${p.ec} (скала A–G)"><span class="ec__sc" aria-hidden="true"><b>A</b><i></i><b>G</b></span><span class="ec__ar ec--${p.ec}" aria-hidden="true">${p.ec}</span></span>`
    : "");
  const priceHtml = (p) =>
    p.min == null
      ? `<span class="price price--ask">Цена при запитване</span>`
      : `<span class="price">${p.kind === "g" && p.variants.length > 1 ? "<small>от</small> " : ""}${eur(p.min)}</span>${
          p.disc ? `<span class="old" title="Предишна цена">${eur(oldOf(p))}</span>` : ""}${bgnHtml(p.min)}`;
  function oldOf(p) {
    const v = p.variants.find((x) => x.price === p.min) || p.def;
    return v.disc ? v.base : Math.round((p.min / (1 - p.disc / 100)) * 100) / 100;
  }

  // „Очаква се“ – само за продуктите, отбелязани така в админ панела (и само докато нямат наличен вариант)
  const isSoon = (p) => p.soon && !p.variants.some((v) => v.stock);
  // поръчва се само наличен вариант; иначе – запитване (кога ще има)
  const askHref = (p, v) => `#/inquiries?topic=${encodeURIComponent(p.name + (v && varLabel(v) ? " – " + varLabel(v) : ""))}`;
  const noBuyBtn = (p, v, cls = "btn btn--primary") => `<a class="${cls}" href="${askHref(p, v)}">${icon("chat")} ${p.soon ? "Очаква се · попитай кога" : "Няма наличност · запитване"}</a>`;
  const stockTxt = (p, v) => (v.stock ? "В наличност" : p.soon ? "Очаква се" : "По заявка");
  // само един етикет – най-важният: намаление > очаква се > ново > хит (по-спокойни карти)
  function badgesHtml(p, cls) {
    const b = p.tags.sale ? `<span class="badge badge--sale">-${p.disc}%</span>`
      : isSoon(p) ? `<span class="badge badge--soon">Очаква се</span>`
      : p.tags.new ? `<span class="badge badge--new">Ново</span>`
      : p.tags.hot ? `<span class="badge badge--hot">Хит</span>` : "";
    return b ? `<div class="${cls}">${b}</div>` : "";
  }
  // кратки характеристики за картата: екран и батерия (от каталога), иначе памет
  const keyVal = (k, v) => {
    v = String(v || "");
    if (k === "Процесор") { const m = v.match(/(Snapdragon|Dimensity|Exynos|Helio|Tensor|Kirin|Unisoc|Apple)\s[^(,]*/i); return (m ? m[0] : v).replace(/\s*\(.*$/, "").trim(); }
    return v;
  };
  const shortSpec = (v) => String(v || "").replace(/\s*\(.*$/, "").replace(/mAh.*/, "mAh").trim();
  function specChips(p) {
    if (p.cat !== "phones" && p.cat !== "tablets") return "";
    const sp = p.specs || {};
    const st = p.opts.storage || [];
    const list = [sp["Дисплей"] && shortSpec(sp["Дисплей"]), sp["Батерия"] && shortSpec(sp["Батерия"]), !sp["Батерия"] && st.length && (st.length > 1 ? `${st[0]} – ${st[st.length - 1]}` : st[0])].filter(Boolean).slice(0, 2);
    return list.length ? `<div class="card__specs">${list.map((x) => `<span>${esc(x)}</span>`).join("")}</div>` : "";
  }

  function card(p) {
    let opts = "";
    if (p.kind === "g") {
      const st = p.opts.storage || [];
      const cols = p.opts.color || [];
      opts = `<div class="card__opts">
        ${cols.length ? cardDots(p, cols) : ""}
        ${st.length ? `<span class="card__mem">${esc(st[0])}${st.length > 1 ? ` – ${esc(st[st.length - 1])}` : ""}</span>` : ""}
      </div>${p.cat === "accessories" ? `<div class="card__sub">${esc(p.sub || "")}${accModelsTxt(p)}</div>` : ""}`;
    } else {
      opts = `<div class="card__sub">${esc(p.sub || CAT_NAMES[p.cat] || "")}${p.compat && p.compat.length ? ` · ${esc(MODEL_NAMES[p.compat[0]] || "")}${p.compat.length > 1 ? ` +${p.compat.length - 1}` : ""}` : ""}</div>`;
    }
    const mv = cardModel && p.variants.find((v) => v.vmk === cardModel);
    // при избран модел цената на картата е за вариантите за този модел (не „от“ най-евтиния за друг телефон)
    const mvs = cardModel ? p.variants.filter((v) => v.vmk === cardModel && v.price != null) : [];
    const pmin = mvs.length ? Math.min(...mvs.map((v) => v.price)) : null;
    const pp = mvs.length ? { ...p, variants: mvs, min: pmin, disc: mvs.find((v) => v.price === pmin).disc || 0, def: mvs.find((v) => v.price === pmin) } : p;
    const href = `#/p/${p.slug}${mv && mv !== p.def ? `?v=${mv.id}` : ""}`;
    const action =
      p.kind === "g" && p.variants.length > 1
        ? `<a class="card__pick" href="${href}" aria-label="Избери памет и цвят на ${esc(p.name)}">Избери</a>`
        : p.min == null
          ? `<a class="card__pick" href="#/inquiries?topic=${encodeURIComponent(p.name)}" aria-label="Запитване за ${esc(p.name)}">Запитване</a>`
          : p.def.stock ? `<button class="card__pick" data-add="${p.def.id}" aria-label="Добави ${esc(p.name)} в количката">Добави</button>`
          : `<a class="card__pick" href="${askHref(p, p.def)}" aria-label="Запитване за ${esc(p.name)}">Запитване</a>`;
    return `<article class="card">
      <a class="card__media" href="${href}" tabindex="-1" aria-hidden="true">${imgTag(p.img, p.name)}</a>
      ${badgesHtml(p, "badges")}
      <div class="card__tools">
        <button class="card__tool ${isFav(p.slug) ? "on" : ""}" data-fav="${p.slug}" aria-label="Любими" aria-pressed="${isFav(p.slug)}">${icon("heart")}</button>
        ${canCompare(p) ? `<button class="card__tool ${inCmp(p.slug) ? "on" : ""}" data-cmp="${p.slug}" aria-label="Сравни" title="Сравни">${icon("swap")}</button>` : ""}
        <button class="card__tool card__tool--qv" data-qv="${p.slug}" aria-label="Бърз преглед на ${esc(p.name)}" title="Бърз преглед">${icon("eye")}</button>
      </div>
      <div class="card__body">
        <span class="card__brand">${esc(p.brand || p.sub || "")}</span>
        <a class="card__title" href="${href}"${p.name.length > 60 ? ` title="${esc(p.name)}"` : ""}>${esc(p.name.replace(new RegExp("^" + p.brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+", "i"), ""))}</a>
        ${opts}${specChips(p)}
        <div class="card__foot"><div class="card__price">${priceHtml(pp)}${ecHtml(p, true)}</div>${action}</div>
      </div>
    </article>`;
  }

  // цветни точки: с натискане (или посочване с мишката) снимката на картата сменя цвета на място
  function cardDots(p, cols) {
    const byCol = cols.slice(0, 5).map((c) => [c, p.variants.find((v) => v.color === c && v.img)]);
    const live = p.cat !== "accessories" && byCol.filter(([, v]) => v).length > 1;
    if (!live) return `<span class="dots" title="${esc(cols.join(", "))}">${cols.slice(0, 5).map((c) => `<i style="background:${colorHex(c)}"></i>`).join("")}${cols.length > 5 ? `<em>+${cols.length - 5}</em>` : ""}</span>`;
    return `<span class="dots dots--live" role="group" aria-label="Цветове">${byCol.map(([c, v]) => v
      ? `<button type="button" class="dot${v.img === p.img ? " on" : ""}" data-cdot="${p.slug}" data-vid="${v.id}" aria-label="Цвят ${esc(c)}" aria-pressed="${v.img === p.img}" title="${esc(c)}"><i style="background:${colorHex(c)}"></i></button>`
      : `<i style="background:${colorHex(c)}" title="${esc(c)}"></i>`).join("")}${cols.length > 5 ? `<em>+${cols.length - 5}</em>` : ""}</span>`;
  }
  function cardColor(btn, keep) {
    const p = BY_SLUG.get(btn.dataset.cdot), v = p && p.variants.find((x) => x.id === +btn.dataset.vid), cardEl = btn.closest(".card");
    if (!v || !cardEl) return;
    const media = cardEl.querySelector(".card__media");
    if (media && media.dataset.img !== v.img) {
      media.dataset.img = v.img;
      const im = media.querySelector("img"), next = document.createElement("span");
      next.innerHTML = imgTag(v.img, `${p.name} – ${v.color || ""}`);
      const ni = next.firstChild; ni.classList.add("card__swap");
      if (im) im.replaceWith(ni); else media.prepend(ni);
    }
    if (!keep) return;
    cardEl.querySelectorAll("[data-cdot]").forEach((b) => { const on = b === btn; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    cardEl.dataset.vid = v.id;
    cardEl.querySelectorAll("a.card__media, a.card__title, a.card__pick").forEach((a) => { a.href = `#/p/${p.slug}${v === p.def ? "" : `?v=${v.id}`}`; });
  }
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-cdot]"); if (b) { e.preventDefault(); cardColor(b, true); } });
  if (matchMedia("(hover: hover)").matches) {
    document.addEventListener("mouseover", (e) => { const b = e.target.closest?.("[data-cdot]"); if (b) cardColor(b, false); });
    document.addEventListener("mouseout", (e) => {
      const b = e.target.closest?.("[data-cdot]"); if (!b || b.contains(e.relatedTarget)) return;
      const c = b.closest(".card"), sel = c && (c.querySelector("[data-cdot].on") || c.querySelector("[data-cdot]"));
      if (sel && !(e.relatedTarget && e.relatedTarget.closest?.("[data-cdot]") && c.contains(e.relatedTarget))) cardColor(sel, false);
    });
  }

  // анонимна статистика за магазина: разгледани модели и търсения (само бройки, без лични данни; веднъж на посещение)
  const statSeen = new Set();
  function stat(e, data) {
    if (!/^https?:$/.test(location.protocol) || window.GDM_MNT_PREVIEW || /bot|crawl|spider|lighthouse|headless/i.test(navigator.userAgent)) return;
    const k = e + ":" + (data.s || String(data.q || "").toLowerCase().trim());
    if (statSeen.has(k)) return; statSeen.add(k);
    try { fetch("/api/stats", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ e, ...data }), keepalive: true }).catch(() => {}); } catch {}
  }

  function accModelsTxt(p) {
    const ms = p.opts.model || [];
    if (ms.length > 1) return ` · ${cardModel && MODEL_NAMES[cardModel] ? esc(MODEL_NAMES[cardModel].replace(/^\S+\s/, "")) + " и още " + (ms.length - 1) : ms.length + " модела"}`;
    const k = (p.compat || [])[0];
    return k && MODEL_NAMES[k] && !norm(p.name).includes(norm(MODEL_NAMES[k].replace(/^\S+\s/, ""))) ? ` · ${esc(MODEL_NAMES[k])}` : "";
  }

  const crumbs = (items) =>
    `<nav class="crumbs" aria-label="Навигация"><a href="#/">Начало</a>${items.map(([t, h]) => ` <span>/</span> ${h ? `<a href="${h}">${esc(t)}</a>` : `<span aria-current="page">${esc(t)}</span>`}`).join("")}</nav>`;

  const view = $("#view");
  // админът вижда сайта, докато за клиентите е затворен („Обновяване“ в админ панела)
  if (window.GDM_MNT_PREVIEW) {
    const m = window.GDM_MNT_PREVIEW, bar = document.createElement("div");
    bar.className = "mnt-preview";
    bar.innerHTML = `🛠 За клиентите сайтът е затворен${m.until ? " до " + esc(new Date(m.until).toLocaleString("bg-BG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })) : ""}. Виждаш го, защото си влязъл в <a href="admin.html">админ панела</a>.`;
    document.body.prepend(bar);
  }
  function setTitle(t) {
    if (t && t.length > 60) t = t.slice(0, 58).replace(/[\s,/+–-]+\S*$/, "") + "…"; // дългите имена на аксесоари – до ~60 знака в заглавието на раздела
    document.title = t ? `${t} | GDMobil` : "GDMobil — Телефони, аксесоари и сервиз в Гоце Делчев";
    document.querySelector('meta[name="robots"][data-nf]')?.remove();
  }

  /* ================= НАЧАЛО ================= */
  function pageHome(scrollTo) {
    setTitle("");
    const hero = BY_SLUG.get(S.heroSlug);
    // витрина: основният модел + моделите от слайдовете с вид "product" (редуват се); слайдовете с вид "custom" са малки карти отдолу
    const heroes = [hero && { p: hero, img: S.heroImage }, ...(S.heroSlides || []).slice(1).filter((x) => x && x.active !== false && x.type === "product")
      .map((x) => BY_SLUG.get(x.slug) && { p: BY_SLUG.get(x.slug), img: x.image || "" })].filter((x, i, a) => x && a.findIndex((y) => y && y.p === x.p) === i).slice(0, 4);
    const heroSlide = ({ p, img }, i) => `<div class="tile tile--hero hero1${i ? "" : " is-on"}" ${i ? 'aria-hidden="true" inert' : ""} data-hslide="${i}">
        <div class="tile__glow"></div>
        <div class="tile__copy">
          ${i ? `<p class="eyebrow eyebrow--dark">Ново в GDMobil</p>` : `<h1 class="eyebrow eyebrow--dark">Телефони и сервиз в Гоце Делчев</h1>`}
          <a class="display hero1__title" href="#/p/${p.slug}">${esc(p.name.replace(p.brand + " ", ""))}</a>
          <p class="hero1__lead">Ела да го пипнеш, преди да решиш. Резервирай онлайн – пазим го за теб в магазина.</p>
          <span class="tile__price hero1__price"><small>от</small> ${eur(p.min)}</span>
          <div class="tile__row hero1__btns">
            <a class="btn btn--ember" href="#/p/${p.slug}">Разгледай ${icon("arrow")}</a>
            ${inStock(p) ? `<button type="button" class="btn btn--glass" data-reserve="${p.slug}">${icon("pin")} <span>Резервирай<span class="hero1__x"> и пробвай</span></span></button>` : ""}
          </div>
        </div>
        <a href="#/p/${p.slug}" class="hero1__media" tabindex="-1" aria-hidden="true">${img ? `<img src="${esc(img)}" alt="" class="tile__phone" width="630" height="640" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}>`
          : `<span class="tile__phone tile__phone--plinth"><img src="${esc(full(p.img))}" alt="" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}></span>`}</a>
      </div>`;
    const second = BY_SLUG.get(S.featured[1]);
    const counts = Object.fromEntries(window.CATEGORIES.map((c) => [c.key, PRODUCTS.filter((p) => p.cat === c.key).length]));
    const brandCounts = {};
    PRODUCTS.filter((p) => p.cat === "phones").forEach((p) => (brandCounts[p.brand] = (brandCounts[p.brand] || 0) + 1));
    const brands = Object.entries(brandCounts).filter(([b]) => C.logos[b]).sort((a, b) => a[0].localeCompare(b[0]));
    const recent = state.recent.map((s) => BY_SLUG.get(s)).filter(Boolean);
    const hasSale = PRODUCTS.some((p) => p.tags.sale && p.cat === "phones");
    const topTabs = ["Всички", "Нови", ...(hasSale ? ["Намалени"] : []), "Apple", "Samsung", "Xiaomi", "Honor"];
    const myMk = myModel();
    const accModels = [...new Set([myMk, ...FEATURED.map((p) => p.mk)].filter((k) => k && PRODUCTS.some((x) => x.cat === "accessories" && (x.compat || []).includes(k))))].slice(0, 2);
    const accTabs = [["Препоръчани", "all"], ["Намаления", "sale"], ...accModels.map((k) => ["За " + (MODEL_NAMES[k] || k).replace(/^\S+\s/, ""), "model", k])];

    const preHero = view.querySelector(".tile--hero .tile__phone"); // готовата снимка от страницата за Google – запазва се, без да се зарежда наново
    const myKey = myModel();
    const myName = MODEL_NAMES[myKey] || "";
    view.innerHTML = `
    <section class="container home-top">
      ${heroes.length ? `<div class="hero-rot" id="heroRot">${heroes.map(heroSlide).join("")}
        ${heroes.length > 1 ? `<div class="hero-rot__dots" role="tablist" aria-label="Витрина">${heroes.map((x, i) => `<button type="button" role="tab" aria-selected="${i === 0}" aria-label="${esc(x.p.name)}" data-hdot="${i}"></button>`).join("")}</div>` : ""}</div>` : ""}
      <ul class="trust">
        <li>${icon("truck")}<span><b>Еконт и Спиди</b><small>${S.freeShipOver ? `безплатно над ${eur(S.freeShipOver)}` : "до офис, автомат или адрес"}</small></span></li>
        <li>${icon("store")}<span><b>Вземане от магазина</b><small>без такса, в Гоце Делчев</small></span></li>
        <li>${icon("shield")}<span><b>14 дни за връщане</b><small>и законова гаранция</small></span></li>
        <li>${icon("wrench")}<span><b>Сервиз на място</b><small>ясна цена преди ремонта</small></span></li>
      </ul>
      <div class="home-quick">
        <a class="qcard qcard--me" href="#/moyat-telefon">
          <span class="qcard__ic">${icon("mobile")}</span>
          <span><b>${myName ? "Моят телефон: " + esc(myName) : "Какъв телефон имаш?"}</b><small>${myName ? "Калъфи, протектори и цени за ремонт само за него" : "Избери го веднъж – показваме калъфи, протектори и ремонт само за него"}</small></span>
          ${icon("chevR", "ic qcard__go")}
        </a>
        <a class="qcard qcard--finder" href="#/nameri">
          <span class="qcard__num">3</span>
          <span><b>Не знаеш кой телефон?</b><small>3 въпроса и ти показваме най-подходящите от магазина</small></span>
          <span class="qcard__cta">Започни</span>
        </a>
        <a class="qcard qcard--svc" href="#/service#estimate">
          <span class="qcard__ic">${icon("wrench")}</span>
          <span><b>Счупен телефон?</b><small>Снимай го и виж цената от ценоразписа</small></span>
          ${icon("chevR", "ic qcard__go")}
        </a>
      </div>
    </section>

    ${promoCards()}

    <section class="container section">
      <div class="section__head"><div><span class="eyebrow">Телефони</span><h2>Подбрани смартфони</h2></div>
        <div class="seg seg--tabs" role="tablist" id="topTabs">${topTabs.map((t, i) => `<button role="tab" aria-selected="${i === 0}" data-top="${t}">${t}</button>`).join("")}</div>
      </div>
      <div class="grid grid--4" id="topGrid"></div>
      <div class="more"><a class="btn btn--ghost" id="topMore" href="#/c/phones">Всички телефони ${icon("arrow")}</a></div>
    </section>

    <section class="container section section--brands-s">
      ${logoMarquee(brands.map(([b, n]) => ({ name: b, logo: C.logos[b], href: `#/c/phones?brand=${encodeURIComponent(b)}`, sub: `${n} ${n === 1 ? "модел" : "модела"}` })), "mq--brands")}
    </section>

    <section class="container section">
      <div class="svc-card">
        <div class="svc-card__copy">
          <span class="eyebrow eyebrow--dark">Сервиз на място</span>
          <h2>Счупен телефон?<br>Снимай го.</h2>
          <p>Избери модела и какво не работи – веднага виждаш цената от нашия ценоразпис. Ремонтираме само след като потвърдиш цената и срока.</p>
          <div class="chips-row">${(window.REPAIR_COLS || []).slice(0, 5).map((c) => `<a class="chip chip--dark" href="/servis/${esc(c.slug || "")}/">${esc(c.name)}</a>`).join("")}</div>
          <div class="tile__row"><a class="btn btn--ember" href="#/service#estimate">${icon("camera")} Снимай и виж цена</a><a class="btn btn--glass" href="#/service#prices">Всички цени</a></div>
        </div>
        <ul class="band__prices">${window.REPAIRS.slice(0, 5).map((r) => `<li><span class="band__ic">${icon(r.icon)}</span><span>${esc(r.title)}</span><b>${esc(r.price)}</b></li>`).join("")}</ul>
      </div>
    </section>

    <section class="container section">
      <div class="section__head"><div><span class="eyebrow">Аксесоари</span><h2>${myName ? "Аксесоари – и за " + esc(myName.replace(/^\S+\s/, "")) : "Хитове в аксесоарите"}</h2></div>
        <div class="seg seg--tabs" role="tablist" id="accTabs">${accTabs.map(([t], i) => `<button role="tab" aria-selected="${i === 0}" data-acc="${i}">${esc(t)}</button>`).join("")}</div>
      </div>
      <div class="grid grid--4" id="accGrid"></div>
      <div class="more"><a class="btn btn--ghost" id="accMore" href="#/c/accessories">Всички аксесоари ${icon("arrow")}</a></div>
    </section>

    ${recent.length ? `<section class="container section">
      <div class="section__head"><div><span class="eyebrow">За теб</span><h2>Последно разгледани</h2></div></div>
      <div class="rail">${recent.slice(0, 8).map(card).join("")}</div></section>` : ""}

    ${contactBlock()}`;

    const drawTop = (brand) => {
      const byTag = { Нови: "new", Намалени: "sale" }[brand];
      const list = brand === "Всички" ? FEATURED
        : PRODUCTS.filter((p) => p.cat === "phones" && p.min != null && (byTag ? p.tags[byTag] : p.brand === brand)).sort((a, b) => (featuredRank.get(a) ?? 99) - (featuredRank.get(b) ?? 99) || b.min - a.min).slice(0, 8);
      $("#topGrid").innerHTML = list.map(card).join("");
      $("#topMore").href = brand === "Всички" ? "#/c/phones" : byTag ? `#/c/phones?tag=${byTag}` : `#/c/phones?brand=${encodeURIComponent(brand)}`;
      $("#topMore").innerHTML = `${brand === "Всички" ? "Всички телефони" : byTag ? (byTag === "new" ? "Всички нови модели" : "Всички намалени") : "Всички " + esc(brand)} ${icon("arrow")}`;
      $$("#topTabs [data-top]").forEach((b) => b.setAttribute("aria-selected", b.dataset.top === brand));
    };
    $("#topTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-top]"); if (b) drawTop(b.dataset.top); });
    const newHero = view.querySelector(".tile--hero .tile__phone");
    if (preHero && newHero && preHero.getAttribute("src") === newHero.getAttribute("src")) newHero.replaceWith(preHero);
    drawTop("Всички");
    initHeroRot();

    const drawAcc = (i) => {
      const [, kind, val] = accTabs[i];
      const all = PRODUCTS.filter((p) => p.cat === "accessories" && p.min != null);
      const list = (kind === "sale" ? all.filter((p) => p.disc >= 10) : kind === "model" ? all.filter((p) => (p.compat || []).includes(val)) : all)
        .sort((a, b) => accRank(a) - accRank(b));
      cardModel = kind === "model" ? val : "";
      $("#accGrid").innerHTML = (kind === "all" ? mixSubs(list) : diversify(list.slice(0, 60)).slice(0, 8)).map((x) => card(x)).join("");
      cardModel = "";
      $("#accMore").href = kind === "sale" ? "#/c/accessories?tag=sale&sort=sale" : kind === "model" ? `#/c/accessories?model=${encodeURIComponent(val)}` : "#/c/accessories";
      $$("#accTabs [data-acc]").forEach((b) => b.setAttribute("aria-selected", b.dataset.acc === String(i)));
    };
    $("#accTabs").addEventListener("click", (e) => { const b = e.target.closest("[data-acc]"); if (b) drawAcc(+b.dataset.acc); });
    drawAcc(Math.max(0, myMk ? accTabs.findIndex((t) => t[2] === myMk) : 0));
    if (scrollTo) requestAnimationFrame(() => $("#" + scrollTo)?.scrollIntoView({ behavior: "smooth" }));
  }

  function modelSelect(id, sel, attrs = "") {
    const byBrand = {};
    C.models.forEach((m) => (byBrand[m.brand] = byBrand[m.brand] || []).push(m));
    return `<select class="select" ${id ? `id="${id}"` : ""} name="model" ${attrs}><option value="">Избери устройство</option>
      ${Object.entries(byBrand).map(([b, ms]) => `<optgroup label="${esc(b)}">${ms.map((m) => `<option value="${m.key}" ${m.key === sel ? "selected" : ""}>${esc(m.brand)} ${esc(m.name)} (${m.count})</option>`).join("")}</optgroup>`).join("")}
    </select>`;
  }

  function contactBlock() {
    return `<section class="container section" id="contact">
      <div class="contact">
        <div class="contact__info">
          <span class="eyebrow">Магазин в Гоце Делчев</span>
          <h2>Заповядай при нас</h2>
          <p class="muted">${esc(S.tagline)} Вземане на поръчки без такса, консултация и сервиз на място.</p>
          <ul class="contact__list">
            <li><span class="ic-box">${icon("phone")}</span><div><small>Телефон</small><a href="tel:${tel}"><b>${esc(S.phone)}</b></a></div></li>
            ${chatApps().length ? `<li><span class="ic-box">${socIcon("viber")}</span><div><small>Пиши ни</small><div class="msg-apps">${chatBtns()}</div></div></li>` : ""}
            <li><span class="ic-box">${icon("mail")}</span><div><small>Имейл</small><a href="mailto:${esc(S.email)}"><b>${esc(S.email)}</b></a></div></li>
            <li><span class="ic-box">${icon("pin")}</span><div><small>Адрес</small><a href="${esc(S.maps)}" target="_blank" rel="noopener"><b>${esc(S.address)}</b></a></div></li>
          </ul>
        </div>
        <div class="contact__hours">
          <h3>${icon("clock")} Работно време</h3>
          <dl class="hours">${hoursHtml()}</dl>
          <a class="btn btn--primary btn--block" href="${esc(S.maps)}" target="_blank" rel="noopener">${icon("pin")} Упътване в Google Maps</a>
          <a class="btn btn--ghost btn--block" href="#/inquiries">Изпрати запитване</a>
          <button class="btn btn--ghost btn--block" data-open-chat>Попитай асистента</button>
        </div>
        <div class="map" id="map">
          <div class="map__ph">${icon("pin")}<b>${esc(S.address)}</b><span class="muted">Картата се зарежда от Google Maps само при поискване.</span>
            <button class="btn btn--primary btn--sm" data-loadmap>Покажи картата</button></div>
        </div>
      </div>
    </section>`;
  }
  // „Сензори“ идват смесено на английски и български – превеждаме и махаме повторенията
  const SENS = { accelerometer: "Ускорение", proximity: "Приближаване", "proximity (accessories only)": "Приближаване", gyro: "Жироскоп", compass: "Компас", barometer: "Барометър",
    "fingerprint (side-mounted)": "Пръстов отпечатък (отстрани)", "fingerprint scanner": "Пръстов отпечатък", fingerprint: "Пръстов отпечатък", "пръстов": "Пръстов отпечатък" };
  const specVal = (k, v) => k !== "Сензори" ? v : [...new Set(String(v).split(",").map((x) => x.trim()).filter(Boolean).map((x) => SENS[x.toLowerCase()] || x))]
    .filter((x, i, a) => !(x === "Пръстов отпечатък" && a.some((y) => y.startsWith("Пръстов отпечатък (")))).join(", ");
  const hoursHtml = () => S.hours.map(([d, h]) => `<div><dt>${esc(d)}</dt><dd>${esc(h)}</dd></div>`).join("");

  /* ================= КАТАЛОГ ================= */
  const PAGE = 24;
  const moreObs = "IntersectionObserver" in window
    ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting && cat) { moreObs.disconnect(); cat.shown += PAGE; refreshCatalog(); } }), { rootMargin: "400px" })
    : { observe() {}, disconnect() {} };
  let cat = null;

  function pageCatalog(key, q) {
    const catKey = CAT_NAMES[key] ? key : "all";
    if (!ACC_READY && (catKey !== "phones" && catKey !== "tablets" || q.get("q") || q.get("model"))) return waitAcc();
    cat = {
      key: catKey,
      brands: new Set((q.get("brand") || "").split(",").filter(Boolean)),
      sub: q.get("sub") || "",
      model: q.get("model") || "",
      mem: new Set((q.get("mem") || "").split(",").filter(Boolean)),
      q: q.get("q") || "",
      sort: q.get("sort") || "rec",
      tags: new Set((q.get("tag") || "").split(",").filter(Boolean)),
      max: +q.get("max") || 0,
      shown: PAGE,
    };
    const title = cat.q ? `Резултати за „${cat.q}“` : catKey === "all" ? "Целият каталог" : catKey === "accessories" && MODEL_NAMES[cat.model] ? `Аксесоари за ${MODEL_NAMES[cat.model]}` : cat.brands.size === 1 && CAT_NAMES[catKey] ? `${CAT_NAMES[catKey]} ${[...cat.brands][0]}` : CAT_NAMES[catKey];
    setTitle(title);
    $("#searchInput").value = cat.q;

    view.innerHTML = `<section class="container page page--cat">
      ${crumbs(catKey === "all" ? [["Каталог"]] : [["Каталог", "#/c/all"], [CAT_NAMES[catKey]]])}
      <div class="cat-head"><h1>${esc(title)}</h1><p class="muted" id="resCount"></p></div>
      <div id="myModel"></div>
      <div class="tabs">
        ${[["all", "Всички"], ...window.CATEGORIES.map((c) => [c.key, c.name])].map(([k, n]) => `<a class="chip ${k === catKey ? "active" : ""}" ${k === catKey ? 'aria-current="page"' : ""} href="#/c/${k}${cat.q ? "?q=" + encodeURIComponent(cat.q) : ""}">${esc(n)}</a>`).join("")}
      </div>
      <div class="cat-layout">
        <aside class="filters" id="filtersAside" aria-label="Филтри"></aside>
        <div class="cat-main">
          <div class="cat-toolbar">
            <button class="btn btn--ghost btn--sm filters-btn" id="openFilters">${icon("filter")} Филтри <span id="fCount"></span></button>
            <label class="search search--inline">
              <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
              <input type="search" id="catSearch" placeholder="Търси в ${esc(catKey === "all" ? "каталога" : CAT_NAMES[catKey].toLowerCase())}" value="${esc(cat.q)}" aria-label="Търси в категорията">
            </label>
            <select class="select" id="sortSel" aria-label="Подреждане">
              <option value="rec">Препоръчани</option><option value="asc">Цена: ниска → висока</option>
              <option value="desc">Цена: висока → ниска</option><option value="new">Първо новите</option>
              <option value="sale">Най-голямо намаление</option><option value="name">Име: А → Я</option>
            </select>
          </div>
          <div class="active-f" id="activeF"></div>
          <div class="grid" id="grid"></div>
          <div class="more" id="more"></div>
        </div>
      </div>
    </section>`;
    $("#sortSel").value = cat.sort;
    $("#sortSel").addEventListener("change", (e) => { cat.sort = e.target.value; refreshCatalog(); });
    let t;
    $("#catSearch").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { cat.q = e.target.value; cat.shown = PAGE; refreshCatalog(); }, 180); });
    $("#openFilters").addEventListener("click", () => openDrawer("filterDrawer"));
    refreshCatalog(true);
  }

  function baseList() {
    const toks = tokens(cat.q);
    return PRODUCTS.filter((p) => (cat.key === "all" || p.cat === cat.key) && (!toks.length || matches(p, toks)));
  }
  function filteredList(base) {
    const list = base.filter((p) =>
      (!cat.brands.size || cat.brands.has(p.brand)) &&
      (!cat.sub || p.sub === cat.sub) &&
      (!cat.model || (p.compat || []).includes(cat.model) || p.mk === cat.model) &&
      (!cat.mem.size || (p.opts.storage || []).some((s) => cat.mem.has(s))) &&
      (!cat.max || (p.min != null && p.min <= cat.max)) &&
      (!cat.tags.size || [...cat.tags].every((t) => p.tags[t])));
    const pr = (p) => (p.min == null ? Infinity : p.min);
    if (cat.sort === "asc") list.sort((a, b) => pr(a) - pr(b));
    else if (cat.sort === "desc") list.sort((a, b) => (b.min ?? -1) - (a.min ?? -1));
    else if (cat.sort === "name") list.sort((a, b) => a.name.localeCompare(b.name, "bg"));
    else if (cat.sort === "new") list.sort((a, b) => b.tags.new - a.tags.new || (b.min ?? -1) - (a.min ?? -1));
    else if (cat.sort === "sale") list.sort((a, b) => b.disc - a.disc || (a.min ?? 1e9) - (b.min ?? 1e9));
    else {
      const catRank = { phones: 0, tablets: 1, accessories: 2, cameras: 3 };
      list.sort((a, b) =>
        (featuredRank.get(a) ?? 99) - (featuredRank.get(b) ?? 99) ||
        catRank[a.cat] - catRank[b.cat] ||
        (a.cat === "accessories" ? accRank(a) - accRank(b) || a.name.localeCompare(b.name, "bg") : (b.min ?? -1) - (a.min ?? -1)));
      if (cat.key === "accessories") return diversify(list);
    }
    return list;
  }

  // аксесоари: първо за подбраните модели, после калъфи/протектори, после нови модели, накрая универсални
  const FEAT_MK = new Set(FEATURED.map((p) => p.mk).filter(Boolean));
  const SUB_RANK = { "Калъфи": 0, "Протектори": 1, "Зарядни": 2, "Слушалки": 3, "Кабели": 4, "Power Bank": 5, "Стойки": 6 };
  const NEW_MODEL_RE = /iphone (1[78]|air|duo)|galaxy (s2[56]|z (fold|flip) ?7|a[3-5][67])|redmi note 15|pixel 1[01]|xiaomi 1[56]/i;
  const accCache = new Map();
  function accRank(p) {
    if (accCache.has(p)) return accCache.get(p);
    const ks = p.compat || [];
    const model = ks.some((k) => FEAT_MK.has(k)) ? 0 : ks.some((k) => NEW_MODEL_RE.test(MODEL_NAMES[k] || "")) ? 1 : ks.length ? 3 : 4;
    // по-малко = по-напред: модел → вид → известна марка → повече варианти/модели → намаление
    const r = model * 1000 + (SUB_RANK[p.sub] ?? 9) * 60 + (p.brand ? 0 : 30) - Math.min(p.variants.length, 20) - (p.disc > 0 ? 8 : 0);
    accCache.set(p, r);
    return r;
  }
  // „Препоръчани“ на началната страница: калъфи, протектори, зарядни, слушалки… вместо само калъфи
  function mixSubs(list) {
    const order = ["Калъфи", "Протектори", "Зарядни", "Калъфи", "Слушалки", "Power Bank", "Калъфи", "Кабели"];
    const used = new Set(), out = [], brands = new Set();
    for (const sub of order) {
      const x = list.find((p) => p.sub === sub && !used.has(p) && !brands.has(p.brand + sub)) || list.find((p) => p.sub === sub && !used.has(p));
      if (x) { used.add(x); brands.add(x.brand + sub); out.push(x); }
    }
    return out.concat(list.filter((p) => !used.has(p))).slice(0, 8);
  }
  // разбърква подредбата, за да не стоят една до друга карти от една марка и вид
  function diversify(list) {
    const out = [], pool = list.slice(), last = [];
    while (pool.length) {
      let i = pool.findIndex((x, j) => j < 14 && !last.includes((x.brand || "") + "|" + x.sub));
      if (i < 0) i = 0;
      const [x] = pool.splice(i, 1);
      out.push(x);
      last.push((x.brand || "") + "|" + x.sub);
      if (last.length > 2) last.shift();
      if (out.length > 300) return out.concat(pool); // по-надолу няма нужда
    }
    return out;
  }

  function facet(base, fn) {
    const m = new Map();
    base.forEach((p) => [].concat(fn(p) || []).forEach((v) => v && m.set(v, (m.get(v) || 0) + 1)));
    return [...m.entries()];
  }

  function filtersHtml(base) {
    const brands = facet(base, (p) => p.brand).sort((a, b) => a[0].localeCompare(b[0], "bg"));
    const subs = facet(base, (p) => p.sub).sort((a, b) => b[1] - a[1]);
    const memOrder = (s) => parseFloat(s) * (s.includes("TB") ? 1024 : s.includes("MB") ? 1 / 1024 : 1);
    const mems = facet(base, (p) => p.opts.storage).filter(([v]) => !/MB/i.test(v)).sort((a, b) => memOrder(a[0]) - memOrder(b[0]));
    const prices = base.map((p) => p.min).filter((x) => x != null);
    const maxP = prices.length ? Math.ceil(Math.max(...prices) / 10) * 10 : 0;
    const check = (name, val, n, on) =>
      `<label class="check"><input type="checkbox" data-f="${name}" value="${esc(val)}" ${on ? "checked" : ""}><span>${esc(val)}</span><em>${n}</em></label>`;
    const clip = brands.length > 10;
    const TAGS = [["new", "Ново"], ["sale", "Намаление"], ["hot", "Хит"]].map(([k, n]) => [k, n, base.filter((p) => p.tags[k]).length]).filter((t) => t[2]);
    return `
      ${TAGS.length ? `<div class="fgroup"><h2 class="fgroup__h">Етикети</h2><div class="tagf">${TAGS.map(([k, n, c]) => `<label class="tagf__chip tagf__chip--${k}"><input type="checkbox" data-f="tag" value="${k}" ${cat.tags.has(k) ? "checked" : ""}><span>${n} <em>${c}</em></span></label>`).join("")}</div></div>` : ""}
      ${subs.length > 1 ? `<div class="fgroup"><h2 class="fgroup__h">Вид аксесоар</h2>
        <label class="check"><input type="radio" name="fsub" data-f="sub" value="" ${!cat.sub ? "checked" : ""}><span>Всички</span></label>
        ${subs.map(([v, n]) => `<label class="check"><input type="radio" name="fsub" data-f="sub" value="${esc(v)}" ${cat.sub === v ? "checked" : ""}><span>${esc(v)}</span><em>${n}</em></label>`).join("")}</div>` : ""}
      ${cat.key === "accessories" || cat.model ? `<div class="fgroup"><h2 class="fgroup__h">За модел</h2>${modelSelect("", cat.model, 'data-f="model" aria-label="За модел"')}</div>` : ""}
      ${brands.length > 1 ? `<div class="fgroup ${clip ? "fgroup--clip" : ""}"><h2 class="fgroup__h">Марка</h2>
        ${brands.map(([v, n]) => check("brand", v, n, cat.brands.has(v))).join("")}
        ${clip ? `<button class="link-btn" data-expand>Покажи всички (${brands.length})</button>` : ""}</div>` : ""}
      ${mems.length > 1 ? `<div class="fgroup"><h2 class="fgroup__h">Вградена памет</h2><div class="mem-grid">${mems.map(([v, n]) => check("mem", v, n, cat.mem.has(v))).join("")}</div></div>` : ""}
      ${maxP ? `<div class="fgroup"><h2 class="fgroup__h">Максимална цена</h2>
        <input type="range" data-f="max" min="0" max="${maxP}" step="${maxP > 500 ? 10 : 1}" value="${cat.max || maxP}" aria-label="Максимална цена">
        <div class="range-l"><span>0 €</span><b data-maxl>${eur(cat.max || maxP)}</b></div></div>` : ""}
      <button class="btn btn--ghost btn--block btn--sm" data-reset>Изчисти филтрите</button>`;
  }

  function refreshCatalog(first) {
    if (!cat || !$("#grid")) return;
    const base = baseList();
    const list = filteredList(base);
    const fh = filtersHtml(base);
    $("#filtersAside").innerHTML = fh;
    $("#filterBody").innerHTML = fh.replaceAll('name="fsub"', 'name="fsub2"');
    $("#resCount").textContent = plural(list.length, "продукт", "продукта");
    if (cat.q) { const q = cat.q, toks = tokens(q); clearTimeout(refreshCatalog.st); refreshCatalog.st = setTimeout(() => { if (cat && cat.q === q) stat("search", { q, n: PRODUCTS.filter((x) => matches(x, toks)).length }); }, 1500); }
    if (cat.model) setMyModel(cat.model);
    const my = myModel();
    if (cat.key === "accessories") {
      const box = $("#myModel");
      if (!box.firstChild || box.dataset.m !== cat.model) {
        box.dataset.m = cat.model;
        box.innerHTML = `<div class="for-phone${cat.model ? " for-phone--set" : ""}">
          <label class="for-phone__l" for="forPhone">${icon("mobile")}<span>За кой телефон?</span></label>
          ${modelSelect("forPhone", cat.model)}
          ${!cat.model && my && MODEL_NAMES[my] ? `<button class="chip" data-forphone="${esc(my)}">Моят ${esc(MODEL_NAMES[my])}</button>` : ""}
          ${cat.model ? `<button class="link-btn" data-forphone="">Всички модели</button>` : ""}
        </div>`;
        const goModel = (k) => { const qs = new URLSearchParams(); if (cat.sub) qs.set("sub", cat.sub); if (k) qs.set("model", k); location.hash = `#/c/accessories${qs.toString() ? "?" + qs : ""}`; };
        $("#forPhone").addEventListener("change", (e) => goModel(e.target.value));
        box.querySelectorAll("[data-forphone]").forEach((b) => b.addEventListener("click", () => goModel(b.dataset.forphone)));
      }
    } else $("#myModel").innerHTML = "";
    cardModel = cat.model || "";
    $("#grid").innerHTML = list.slice(0, cat.shown).map((x) => card(x)).join("") ||
      `<div class="empty"><p>😕 Няма продукти по тези критерии.</p><button class="btn btn--ghost" data-reset>Изчисти филтрите</button>
       <p class="muted">Не намираш търсеното? <a class="link" href="#/inquiries${cat.q ? "?topic=" + encodeURIComponent(cat.q) : ""}">Изпрати запитване</a></p></div>`;
    cardModel = "";
    const left = list.length - cat.shown;
    $("#more").innerHTML = left > 0 ? `<button class="btn btn--ghost" id="moreBtn">Покажи още ${Math.min(left, PAGE)} <small class="muted">(остават ${left})</small></button>` : "";
    $("#moreBtn")?.addEventListener("click", () => { cat.shown += PAGE; refreshCatalog(); });
    moreObs.disconnect();
    if ($("#moreBtn") && cat.shown < PAGE * 6) moreObs.observe($("#moreBtn"));
    const nf = cat.tags.size + cat.brands.size + cat.mem.size + (cat.sub ? 1 : 0) + (cat.model ? 1 : 0) + (cat.max ? 1 : 0);
    $("#fCount").textContent = nf ? `(${nf})` : "";
    $("#filterApply").textContent = `Покажи ${plural(list.length, "резултат", "резултата")}`;
    const chips = [
      ...[...cat.tags].map((t) => ["tag", t, { new: "Ново", sale: "Намаление", hot: "Хит" }[t]]),
      ...[...cat.brands].map((b) => ["brand", b, b]),
      ...[...cat.mem].map((m) => ["mem", m, m]),
      cat.sub && ["sub", cat.sub, cat.sub],
      cat.model && ["model", cat.model, "За " + (MODEL_NAMES[cat.model] || cat.model)],
      cat.max && ["max", "", "до " + eur(cat.max)],
    ].filter(Boolean);
    $("#activeF").innerHTML = chips.map(([k, v, t]) => `<button class="chip chip--x" data-unf="${k}" data-v="${esc(v)}">${esc(t)} ${icon("close")}</button>`).join("");
    const qs = new URLSearchParams();
    if (cat.q) qs.set("q", cat.q);
    if (cat.tags.size) qs.set("tag", [...cat.tags].join(","));
    if (cat.brands.size) qs.set("brand", [...cat.brands].join(","));
    if (cat.sub) qs.set("sub", cat.sub);
    if (cat.model) qs.set("model", cat.model);
    if (cat.mem.size) qs.set("mem", [...cat.mem].join(","));
    if (cat.max) qs.set("max", cat.max);
    if (cat.sort !== "rec") qs.set("sort", cat.sort);
    const h = `#/c/${cat.key}${qs.toString() ? "?" + qs : ""}`;
    if (!first && location.hash !== h) { history.replaceState(null, "", h); lastPath = routeKey(); }
  }

  function onFilterChange(e) {
    const t = e.target;
    const f = t.dataset.f;
    if (!f || !cat) return;
    if (f === "brand" || f === "mem" || f === "tag") {
      const set = f === "brand" ? cat.brands : f === "mem" ? cat.mem : cat.tags;
      t.checked ? set.add(t.value) : set.delete(t.value);
    } else if (f === "sub") cat.sub = t.value;
    else if (f === "model") cat.model = t.value;
    else if (f === "max") {
      if (e.type === "input") { $$("[data-maxl]").forEach((l) => (l.textContent = eur(+t.value))); return; }
      cat.max = +t.value >= +t.max ? 0 : +t.value;
    }
    cat.shown = PAGE;
    refreshCatalog();
  }

  /* ================= ПРОДУКТ ================= */
  const galleryOf = (p, v) => [v.img, ...(v.gal || [])].filter(Boolean);
  let specsPromise;
  function loadSpecs() {
    return (specsPromise ||= new Promise((res) => {
      if (window.SPECS) return res(window.SPECS);
      const s = document.createElement("script");
      s.src = "assets/specs.js";
      s.onload = () => res(window.SPECS || {});
      s.onerror = () => res({});
      document.head.appendChild(s);
    }));
  }

  // Избор на модел с търсене и групи по марка (за продукти с много модели, напр. OG протекторите)
  let MK_BRAND = null;
  function brandOfModel(v) {
    if (!MK_BRAND) {
      MK_BRAND = new Map(C.models.map((m) => [m.key, m.brand]));
      PRODUCTS.forEach((x) => x.mk && x.cat !== "accessories" && MK_BRAND.set(x.mk, x.brand));
    }
    return MK_BRAND.get(v.vmk) || (v.model.match(/^(iPhone|iPad|AirPods|Apple)/) ? "Apple" : v.model.match(/^Galaxy/) ? "Samsung" : v.model.split(" ")[0]);
  }
  function modelPicker(p, cur) {
    const groups = new Map();
    p.variants.forEach((v) => { if (!v.model) return; const b = brandOfModel(v); if (!groups.has(b)) groups.set(b, new Set()); groups.get(b).add(v.model); });
    const order = [...groups.keys()].sort((a, b) => (a === "Apple" ? -2 : a === "Samsung" ? -1 : 0) - (b === "Apple" ? -2 : b === "Samsung" ? -1 : 0) || a.localeCompare(b));
    const short = (b, m) => (m.toLowerCase().startsWith(b.toLowerCase() + " ") ? m.slice(b.length + 1) : m);
    return `<div class="msel">
      <button type="button" class="select msel__btn" aria-haspopup="listbox" aria-expanded="false">${esc(cur.model || "Избери модел")}</button>
      <div class="msel__pop" hidden>
        <input class="input msel__q" type="search" placeholder="Напиши модела си, напр. S26 или iPhone 17" aria-label="Търси модел" autocomplete="off">
        <div class="msel__list" role="listbox">${order.map((b) => `<div class="msel__g" data-b="${esc(b)}"><b>${esc(b)}</b>
          ${[...groups.get(b)].map((m) => `<button type="button" role="option" class="msel__opt ${m === cur.model ? "on" : ""}" aria-selected="${m === cur.model}" data-opt="model" data-val="${esc(m)}" data-s="${esc(norm(b + " " + m))}">${esc(short(b, m))}</button>`).join("")}</div>`).join("")}
          <p class="muted small msel__none" hidden>Няма такъв модел. Провери името или ни пиши.</p></div>
      </div></div>`;
  }
  function closeMsel(except) { $$(".msel__pop").forEach((p) => { if (p !== except) { p.hidden = true; p.previousElementSibling?.setAttribute("aria-expanded", "false"); } }); }
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".msel__btn");
    if (btn) {
      const pop = btn.nextElementSibling; closeMsel(pop);
      pop.hidden = !pop.hidden; btn.setAttribute("aria-expanded", !pop.hidden);
      if (!pop.hidden) { const q = pop.querySelector(".msel__q"); q.value = ""; q.dispatchEvent(new Event("input")); q.focus(); pop.querySelector(".msel__opt.on")?.scrollIntoView({ block: "center" }); }
      return;
    }
    if (!e.target.closest(".msel__pop")) closeMsel();
  });
  document.addEventListener("input", (e) => {
    if (!e.target.classList.contains("msel__q")) return;
    const pop = e.target.closest(".msel__pop"), toks = tokens(e.target.value);
    let any = false;
    pop.querySelectorAll(".msel__g").forEach((g) => {
      let vis = 0;
      g.querySelectorAll(".msel__opt").forEach((o) => { const hit = !toks.length || toks.every((t) => o.dataset.s.includes(t)); o.hidden = !hit; if (hit) vis++; });
      g.hidden = !vis; if (vis) any = true;
    });
    pop.querySelector(".msel__none").hidden = any;
  });
  document.addEventListener("keydown", (e) => {
    if (!e.target.classList?.contains("msel__q")) return;
    if (e.key === "Enter") { e.preventDefault(); e.target.closest(".msel__pop").querySelector(".msel__opt:not([hidden])")?.click(); }
    if (e.key === "Escape") { e.stopPropagation(); closeMsel(); }
  });

  // Кратко описание на аксесоар – само от данните на продукта (вид, марка, модели, ключови думи в името)
  function accDesc(p) {
    const n = p.name, has = (rx) => rx.test(n), out = [];
    const models = [...new Set(p.variants.map((v) => v.model).filter(Boolean))];
    const compat = models.length ? models : (p.compat || []).map((k) => (MODEL_NAMES[k] || "").replace(/^\S+\s/, "")).filter(Boolean);
    const forTxt = compat.length > 3 ? `${compat.length} модела телефони – избери своя по-горе` : compat.length ? compat.join(", ") : "";
    const maker = p.brand && p.brand !== "OG Premium" ? ` ${p.brand}` : "";
    const watt = (n.match(/(\d{1,3})\s?W\b/i) || [])[1], mah = (n.match(/(\d{3,5})\s?mAh/i) || [])[1], len = (n.match(/(\d(?:[.,]\d)?)\s?m\b/) || [])[1];
    const sub = p.sub || "";
    if (sub === "Калъфи") {
      out.push(`${has(/book|книга/i) ? "Калъф тип книга" : "Калъф"}${maker}${forTxt ? ` за ${forTxt}` : ""}.`);
      if (has(/magsafe|\bmag\b/i)) out.push("Съвместим с MagSafe – работи с магнитни зарядни, поставки и портфейли.");
      if (has(/book|книга/i)) out.push("Пази и екрана, когато е затворен.");
      if (has(/clear|прозрач|transparent/i)) out.push("Прозрачен – показва цвета на телефона.");
      if (has(/armor|tough|rugged|shock|defender|удар|airbag/i)) out.push("С усилена защита при изпускане.");
      if (has(/silicone|силикон|jelly|tpu/i)) out.push("Мек и приятен за хващане.");
      if (has(/leather|кож/i)) out.push("С кожена повърхност.");
      if (has(/camera protection|камера/i)) out.push("Повдигнат ръб пази и камерите.");
    } else if (sub === "Протектори") {
      const cam = has(/camera|камер|lens|обектив/i);
      out.push(`${cam ? "Протектор за камерата" : "Протектор за екрана"}${maker}${forTxt ? ` за ${forTxt}` : ""}.`);
      if (has(/privacy|затъмн|anti-peep/i)) out.push("Затъмняващ (privacy) – екранът се вижда само отпред, полезно на обществени места.");
      if (has(/glass|стъкл|закален|tempered/i)) out.push("Закалено стъкло – пази от драскотини и удари.");
      if (has(/matt|матов|anti-glare|anti-reflection/i)) out.push("Матово покритие срещу отблясъци и отпечатъци.");
      if (has(/full|edge|3d|full glass/i) && !cam) out.push("Покрива целия екран.");
    } else if (sub === "Зарядни") {
      out.push(`${has(/безжич|wireless|induction|magsafe/i) ? "Безжично зарядно" : has(/кола|car/i) ? "Зарядно за кола" : "Зарядно"}${maker}.`);
      if (watt) out.push(`Мощност до ${watt} W${has(/pd|power delivery/i) ? " с Power Delivery" : ""}.`);
      if (has(/usb-?c|type[ -]?c/i)) out.push("С изход USB-C.");
      if (has(/magsafe/i)) out.push("Съвместимо с MagSafe.");
      if (has(/gan/i)) out.push("GaN технология – по-малко и по-хладно.");
    } else if (sub === "Кабели") {
      out.push(`Кабел${maker}${has(/lightning/i) ? " с Lightning" : ""}${has(/usb-?c|type[ -]?c/i) ? " с USB-C" : ""}${len ? `, ${len.replace(".", ",")} м` : ""}.`);
      if (watt) out.push(`Поддържа зареждане до ${watt} W.`);
    } else if (sub === "Power Bank") {
      out.push(`Външна батерия${maker}${mah ? ` ${mah} mAh` : ""}.`);
      if (has(/magsafe|induction|wireless|безжич/i)) out.push("Зарежда безжично/магнитно – без кабел.");
      if (watt) out.push(`Мощност до ${watt} W.`);
    } else if (sub === "Слушалки") {
      out.push(`${has(/bluetooth|безжич|tws|wireless|airpods/i) ? "Безжични слушалки" : "Слушалки"}${maker}.`);
      if (has(/anc|шумопотис/i)) out.push("С активно шумопотискане.");
      if (has(/type[ -]?c/i)) out.push("С USB-C конектор.");
    } else {
      out.push(`${sub || "Аксесоар"}${maker}${forTxt ? ` за ${forTxt}` : ""}.`);
    }
    const colors = p.opts.color || [];
    if (colors.length > 1) out.push(`Наличен в ${colors.length} цвята.`);
    out.push("Вземи го от магазина в Гоце Делчев без такса или поръчай с доставка.");
    return out.join(" ");
  }

  // „Най-ниска цена през последните 30 дни преди намалението“ (Omnibus) – от историята на цените
  const low30Cache = new Map();
  async function fillLow30() {
    const el = $("[data-low30]"); if (!el) return;
    const id = el.dataset.low30;
    if (!low30Cache.has(id)) {
      try { const r = await fetch(`/api/orders?low30=${id}`); low30Cache.set(id, r.ok ? (await r.json())[id] || null : null); } catch { low30Cache.set(id, null); }
    }
    const v = low30Cache.get(id), cur = $("[data-low30]");
    if (cur && cur.dataset.low30 === id && v) cur.textContent = `Най-ниска цена през последните 30 дни преди намалението: ${eur(v.low, true)}${DUAL ? ` (${bgn(v.low)})` : ""}`;
  }

  function pickVariant(p, cur, k, val) {
    if (k === "model") { const v = p.variants.find((x) => x.model === val); if (v?.vmk) setMyModel(v.vmk); }
    const prio = OPT_KEYS.filter((o) => o !== k);
    const score = (v) => prio.reduce((s, o, i) => s + (v[o] === cur[o] ? 8 >> i : 0), 0);
    return p.variants.filter((v) => v[k] === val).sort((a, b) => score(b) - score(a) || (a.price ?? 1e9) - (b.price ?? 1e9))[0] || cur;
  }

  function configHtml(p, cur, compact) {
    if (p.kind !== "g") return "";
    const keys = Object.keys(p.opts).filter((k) => p.opts[k].length > 1 || k === "color");
    return `${compact ? "" : `<div class="config__head"><b>Конфигурация</b><small class="muted">${plural(p.variants.length, "вариант", "варианта")}</small></div>`}
      ${keys.map((k) => k === "model" && p.opts.model.length > 6 ? `<div class="config__row">
        <div class="config__label"><span>${OPT_LABEL[k]} <small class="muted">(${p.opts.model.length})</small></span><b>${esc(cur.model || "—")}</b></div>
        ${modelPicker(p, cur)}</div>` : `<div class="config__row">
        <div class="config__label"><span>${OPT_LABEL[k]}</span><b>${esc(cur[k] || "—")}</b></div>
        <div class="opts ${k === "color" ? "opts--color" : ""}">${p.opts[k].map((val) => {
          const target = pickVariant(p, cur, k, val);
          const exact = target[k] === val && OPT_KEYS.every((o) => o === k || target[o] === cur[o]);
          const showPrice = k !== "color" && target.price != null;
          return `<button class="opt ${cur[k] === val ? "active" : ""} ${exact ? "" : "opt--alt"}" data-opt="${k}" data-val="${esc(val)}" aria-pressed="${cur[k] === val}" ${exact ? "" : 'title="Ще смени и други опции"'}>
            ${k === "color" ? `<i class="sw" style="background:${colorHex(val)}"></i>` : ""}<span>${esc(val)}</span>${showPrice ? `<small>${eur(target.price)}</small>` : ""}</button>`;
        }).join("")}</div></div>`).join("")}
`;
  }

  // една цена (горе, под името) и един бутон (под избора на вариант) – без повторения
  function priceBox(p, cur) {
    return cur.price == null
      ? `<div class="pd__price"><span class="price price--ask">Цена при запитване</span></div>`
      : `<div class="pd__price"><span class="price">${eur(cur.price, true)}</span><small class="muted">с ДДС</small>${ecHtml(p)}
          ${cur.disc ? `<span class="old" title="Предишна цена">${eur(cur.base, true)}</span>` : ""}${bgnHtml(cur.price)}</div>
         ${cur.disc ? `<p class="low30" data-low30="${cur.id}"></p>` : ""}
         <p class="stock ${cur.stock ? "" : "stock--no"}"><i></i>${stockTxt(p, cur)}</p>`;
  }
  function buyHtml(p, cur) {
    return cur.price == null
      ? `<a class="btn btn--primary btn--lg btn--block" href="#/inquiries?topic=${encodeURIComponent(p.name)}">Изпрати запитване</a>`
      : cur.stock ? `<button class="btn btn--primary btn--lg btn--block" data-add="${cur.id}">${icon("bag")} Добави в количката</button>`
      : `${noBuyBtn(p, cur, "btn btn--primary btn--lg btn--block")}<p class="muted small nobuy">${p.soon ? "Моделът още не е пристигнал и не може да се поръча." : "В момента няма наличност и не може да се поръча."} Пиши ни и ще ти кажем кога ще има.</p>`;
  }

  const waitAcc = () => { if (!view.querySelector(".seo-pre")) view.innerHTML = `<section class="container page"><p class="muted page-loading">Зареждане…</p></section>`; };
  function pageProduct(slug, q) {
    const p = BY_SLUG.get(slug);
    if (!p) return ACC_READY ? pageNotFound() : waitAcc();
    let cur = p.variants.find((v) => v.id === +q.get("v")) || p.def;
    let gi = 0;
    setTitle(p.name);
    stat("view", { s: slug });
    state.recent = [slug, ...state.recent.filter((s) => s !== slug)].slice(0, 12);
    saveState("recent");
    setProductLd(p);

    // аксесоари за модела: първо OG Premium протекторите, после разнообразен избор (калъфи, протектори, зарядни…)
    const compatAcc = p.kind === "g" && p.mk ? (() => {
      const l = PRODUCTS.filter((x) => (x.compat || []).includes(p.mk) && x.min != null);
      const og = l.filter((x) => x.brand === "OG Premium");
      return [...og, ...diversify(l.filter((x) => !og.includes(x)).sort((a, b) => accRank(a) - accRank(b)).slice(0, 60))];
    })() : [];
    // съвместими модели с четими имена (без сурови ключове), по реда на каталога
    const MK_NAME = pageProduct.mkName || (pageProduct.mkName = new Map(PRODUCTS.filter((x) => x.mk && x.cat !== "accessories").map((x) => [x.mk, x.name])));
    const compatNames = [...new Set(p.compat || [])].map((k) => [k, MODEL_NAMES[k] || MK_NAME.get(k)]).filter(([, n]) => n);
    const similar = PRODUCTS.filter((x) => x !== p && x.cat === p.cat && (p.cat === "accessories" ? x.sub === p.sub && (x.compat || []).some((k) => (p.compat || []).includes(k)) : x.brand === p.brand))
      .sort((a, b) => Math.abs((a.min ?? 0) - (p.min ?? 0)) - Math.abs((b.min ?? 0) - (p.min ?? 0))).slice(0, 8);
    // „Сравни с подобни“: до 2 модела от други марки в същия ценови диапазон (±15%, после ±25%), по един от марка
    const rivals = canCompare(p) && p.min ? (() => {
      const fold = (x) => /Fold|Flip|Razr|Magic V\d|Mate X|Find N|Mix Flip|\bDuo\b|\bTrifold/i.test(x.name); // сгъваемите – само помежду си
      const pool = PRODUCTS.filter((x) => x !== p && x.cat === p.cat && x.brand !== p.brand && x.min && Object.keys(x.specs || {}).length >= 4 && fold(x) === fold(p));
      for (const tol of [0.15, 0.25]) {
        const near = pool.filter((x) => Math.abs(x.min - p.min) <= p.min * tol)
          .sort((a, b) => (b.def.stock ? 1 : 0) - (a.def.stock ? 1 : 0) || Math.abs(a.min - p.min) - Math.abs(b.min - p.min));
        const out = [];
        for (const x of near) if (!out.some((y) => y.brand === x.brand)) { out.push(x); if (out.length === 2) break; }
        if (out.length === 2) return out;
      }
      return [];
    })() : [];
    const recent = state.recent.slice(1).map((s) => BY_SLUG.get(s)).filter(Boolean).slice(0, 8);
    const keySpecs = ["Дисплей", "Основна камера", "Батерия", "Процесор"].filter((k) => p.specs[k]);
    // комплект: по един калъф, протектор и зарядно (в наличност, с цена) от аксесоарите за модела
    const bundle = p.cat === "phones" ? ["Калъфи", "Протектори", "Зарядни"].map((sub) => compatAcc.find((x) => x.sub === sub && x.def.price != null && x.def.stock)).filter(Boolean) : [];
    let specOpen = false;

    const preImg = view.querySelector(".seo-pre .pd__stage img") || view.querySelector("#pdImg"); // снимката от страницата за Google – остава, без мигане
    view.innerHTML = `<section class="container page">
      ${crumbs([[CAT_NAMES[p.cat], `#/c/${p.cat}`], [p.name]])}
      <div class="pd">
        <div class="pd__gallery">
          <div class="pd__main" id="pdMain">
            <button class="pd__stage" id="pdZoom" aria-label="Увеличи снимката"><img id="pdImg" alt="${esc(p.name)}"></button>
            <button class="pd__nav pd__nav--prev" data-gal="-1" aria-label="Предишна снимка">${icon("chevL")}</button>
            <button class="pd__nav pd__nav--next" data-gal="1" aria-label="Следваща снимка">${icon("chevR")}</button>
            <span class="pd__count" id="pdCount"></span>
            <span class="pd__zoom">${icon("zoom")} Увеличи</span>
          </div>
          <div class="pd__thumbs" id="pdThumbs"></div>
        </div>
        <div class="pd__info">
          <div class="pd__brand">${C.logos[p.brand] ? `<img src="${esc(C.logos[p.brand])}" alt="">` : ""}<span>${esc([p.brand, CAT_NAMES[p.cat], p.sub].filter(Boolean).join(" / "))}</span></div>
          ${badgesHtml(p, "pd__badges")}
          <h1 class="${p.name.length > 34 ? "pd__h1--long" : ""}">${esc(p.name)}</h1>
          <p class="muted pd__codes" id="pdCodes"></p>
          <div class="pd__quick" id="pdQuick"></div>
          <div class="config" id="config"></div>
          <div class="pd__buy" id="pdBuy"></div>
          ${isPhone(p) && p.min != null && inStock(p) ? `<button type="button" class="try-card" id="pdTry" data-reserve="${p.slug}">${icon("pin")}<span><b>Резервирай и ела да го пробваш</b><small>Пазим го за теб в магазина · без предплащане</small></span>${icon("arrow")}</button>` : ""}
          ${keySpecs.length ? `<div class="keyspecs"><h2 class="keyspecs__t">Накратко</h2>${keySpecs.map((k) => `<div><small>${esc(k)}</small><b title="${esc(keyVal(k, p.specs[k]))}">${esc(keyVal(k, p.specs[k]))}</b></div>`).join("")}${dims(p) ? `<button type="button" class="keyspecs__size" data-size="${p.slug}">${icon("swap")} Сравни размера</button>` : ""}</div>` : ""}
          ${p.desc ? `<div class="pd__desc pd__desc--own">${esc(p.desc).split(/\n{2,}/).map((x) => `<p>${x.replace(/\n/g, "<br>")}</p>`).join("")}</div>` : ""}
          <div class="pd__tools">
            <button class="btn btn--ghost btn--sm" data-fav="${p.slug}" id="pdFav">${icon("heart")} <span></span></button>
            ${canCompare(p) ? `<button class="btn btn--ghost btn--sm" data-cmp="${p.slug}" id="pdCmp">${icon("swap")} <span></span></button>` : ""}
            <button class="btn btn--ghost btn--sm" id="pdShare">${icon("share")} Сподели</button>
            ${p.min != null ? `<button class="btn btn--ghost btn--sm" id="pdWatch">${icon("bell")} ${store.get("watch", []).includes(p.slug) ? "Следиш цената" : "Кажи ми при намаление"}</button>` : ""}
          </div>
          <div class="pd__perks">
            <div>${icon("store")}<span><b>Вземи от магазина</b><small>Без такса · ${esc(S.address)}</small></span></div>
            <div>${icon("truck")}<span><b>Еконт или Спиди</b><small>До офис, автомат или адрес · наложен платеж · <button type="button" class="link-btn" id="pdShip">Изчисли доставката</button></small></span></div>
            <div>${icon("shield")}<span><b>Гаранция и 14 дни за отказ</b><small><a href="#/legal/returns">Условия</a></small></span></div>
            ${isPhone(p) ? `<div>${icon("swap")}<span><b>Имаш стар телефон?</b><small><a href="#/trade-in">Trade-in – приспадаме го от цената</a></small></span></div>` : ""}
            ${chatApps().length ? `<div>${socIcon("viber")}<span><b>Въпрос за продукта?</b><small class="msg-apps">${chatBtns(`Здравейте, интересувам се от ${p.name} – ${(S.siteUrl || location.origin).replace(/\/$/, "")}/p/${p.slug}/`)}</small></span></div>` : ""}
          </div>
        </div>
      </div>

      <div class="pd-section" id="specsSec"></div>

      ${makerHtml(p)}

      ${compatNames.length ? `<div class="pd-section"><h2>Съвместими модели${compatNames.length > 12 ? ` <span class="muted small">(${compatNames.length})</span>` : ""}</h2><div class="tags compat-tags">${compatNames.slice(0, 12).map(([k, n]) => `<a class="chip" href="#/c/accessories?model=${k}">${esc(n)}</a>`).join("")}</div>
        ${compatNames.length > 12 ? `<details class="compat-more"><summary>Покажи всички ${compatNames.length} модела</summary><div class="tags compat-tags">${compatNames.slice(12).map(([k, n]) => `<a class="chip" href="#/c/accessories?model=${k}">${esc(n)}</a>`).join("")}</div></details>` : ""}
        <p class="muted small">Провери точния модел и съвместимостта преди покупка.</p></div>` : ""}

      ${bundle.length ? `<div class="pd-section bundle" id="bundle"><div class="section__head"><div><span class="eyebrow">Комплект с едно натискане</span><h2>Вземи го заедно с</h2></div></div>
        <div class="bundle__box"><div class="bundle__items">
          <label class="bundle__it bundle__it--main"><input type="checkbox" checked disabled><span class="bundle__img">${imgTag(p.img, "")}</span><span class="bundle__txt"><b>${esc(p.name)}</b><small id="bundleMain"></small></span></label>
          ${bundle.map((x) => `<label class="bundle__it"><input type="checkbox" checked data-bid="${x.def.id}" data-bp="${x.def.price}"><span class="bundle__img">${imgTag(x.def.img || x.img, "")}</span><span class="bundle__txt"><b>${esc(x.name)}</b><small>${esc(x.sub || "")} · ${eur(x.def.price, true)}</small></span></label>`).join("")}
        </div><div class="bundle__sum"><span>Общо</span><b id="bundleSum"></b><button class="btn btn--primary btn--block" type="button" id="bundleAdd">${icon("bag")} Добави всичко</button><small class="muted">Аксесоарите са подбрани за ${esc(p.name.replace(p.brand + " ", ""))}. Провери съвместимостта в описанието им.</small></div></div></div>` : ""}

      ${compatAcc.length ? `<div class="pd-section"><div class="section__head"><div><span class="eyebrow">Допълни</span><h2>Аксесоари за ${esc(p.name.replace(p.brand + " ", ""))}</h2></div>
        <a class="link" href="#/c/accessories?model=${p.mk}">Всички ${compatAcc.length} ${icon("arrow")}</a></div>
        <div class="rail">${((cardModel = p.mk), "")}${compatAcc.slice(0, 12).map((x) => card(x)).join("")}${((cardModel = ""), "")}</div></div>` : ""}

      ${rivals.length ? `<div class="pd-section"><div class="section__head"><div><span class="eyebrow">Сравни преди да избереш</span><h2>Други модели около ${eur(p.min)}</h2></div></div>
        ${blockCompare([p.slug, ...rivals.map((x) => x.slug)], /^(Размер на дисплея|Тип дисплей|Чипсет|Операционна система|Основна камера|Капацитет)$/)}</div>` : ""}
      ${similar.length ? `<div class="pd-section"><div class="section__head"><div><span class="eyebrow">${p.cat === "accessories" ? "За същия модел" : "Още от " + esc(p.brand)}</span><h2>Подобни продукти</h2></div></div><div class="rail">${similar.map(card).join("")}</div></div>` : ""}
      ${recent.length ? `<div class="pd-section"><div class="section__head"><div><span class="eyebrow">За теб</span><h2>Последно разгледани</h2></div></div><div class="rail">${recent.map(card).join("")}</div></div>` : ""}
    </section>
    <div class="sticky-buy" id="stickyBuy"></div>`;

    let firstDraw = true;
    const drawGallery = () => {
      const g = galleryOf(p, cur);
      gi = Math.max(0, Math.min(gi, g.length - 1));
      let img = $("#pdImg");
      if (firstDraw && preImg && preImg.getAttribute("src") === full(g[gi])) {
        preImg.id = "pdImg"; preImg.alt = p.name; preImg.removeAttribute("width"); preImg.removeAttribute("height");
        img.replaceWith(preImg); img = preImg;
      } else if (!firstDraw) { img.classList.remove("swap"); void img.offsetWidth; img.classList.add("swap"); }
      firstDraw = false;
      if (img.getAttribute("src") !== full(g[gi])) img.src = full(g[gi]);
      $("#pdCount").textContent = g.length > 1 ? `${gi + 1} / ${g.length}` : "";
      $("#pdMain").classList.toggle("multi", g.length > 1);
      if (g.length > 1) {
        $("#pdThumbs").innerHTML = g.map((h, i) => `<button class="${i === gi ? "on" : ""}" data-gi="${i}" aria-label="Снимка ${i + 1}">${imgTag(h, "")}</button>`).join("");
      } else {
        const byColor = [];
        p.variants.forEach((v) => { if (v.img && !byColor.some((x) => x.img === v.img)) byColor.push(v); });
        $("#pdThumbs").innerHTML = byColor.length > 1
          ? byColor.map((v) => `<button class="${v.img === cur.img ? "on" : ""}" data-timg="${v.id}" aria-label="${esc(v.color || "Снимка")}">${imgTag(v.img, v.color || p.name)}</button>`).join("")
          : "";
      }
    };
    const draw = (keepGallery) => {
      if (!keepGallery) gi = 0;
      drawGallery();
      $("#pdCodes").textContent = `Артикул № ${cur.id}`;
      $("#config").innerHTML = configHtml(p, cur);
      $("#pdBuy").innerHTML = buyHtml(p, cur);
      // цената и бутонът веднага под името (на компютър купувачът не трябва да превърта през конфигурацията)
      $("#pdQuick").innerHTML = priceBox(p, cur);
      fillLow30();
      $("#stickyBuy").innerHTML = cur.price == null ? "" : `<div><b>${eur(cur.price, true)}</b><small>${esc([cur.storage, cur.color].filter(Boolean).join(" · ") || p.name)}</small></div><button class="icon-btn sticky-buy__chat" data-open-chat aria-label="Въпрос за продукта">${icon("chat")}</button>${cur.stock ? `<button class="btn btn--primary" data-add="${cur.id}">${icon("bag")} В количката</button>` : `<a class="btn btn--primary" href="${askHref(p, cur)}">Запитване</a>`}`;
      if ($("#pdTry")) { $("#pdTry").dataset.vid = cur.id; $("#pdTry").hidden = !cur.stock; }
      drawBundle();
      drawSpecs();
      syncProductTools(p);
      history.replaceState(null, "", `#/p/${p.slug}${cur !== p.def ? "?v=" + cur.id : ""}`);
      lastPath = routeKey();
    };
    const drawBundle = () => {
      if (!$("#bundle")) return;
      $("#bundleMain").textContent = cur.price == null ? "Цена при запитване" : `${[cur.storage, cur.color].filter(Boolean).join(" · ")} · ${eur(cur.price, true)}`;
      const sel = $$("#bundle [data-bid]:checked");
      const sum = (cur.price || 0) + sel.reduce((a, x) => a + +x.dataset.bp, 0);
      $("#bundleSum").textContent = eur(Math.round(sum * 100) / 100, true);
      $("#bundleAdd").disabled = cur.price == null;
      $("#bundleAdd").innerHTML = `${icon("bag")} ${sel.length ? `Добави всичко (${sel.length + 1})` : "Добави телефона"}`;
    };
    const drawSpecs = () => {
      const base = [
        cur.storage && ["Вградена памет", cur.storage], cur.ram && ["RAM", cur.ram], cur.color && ["Цвят", cur.color], cur.conn && ["Свързаност", cur.conn],
        ["Артикул №", cur.id],
      ].filter(Boolean);
      const render = (sections) => {
        const secs = [["Избрана конфигурация", base], ...sections];
        const n = secs.reduce((a, [, r]) => a + r.length, 0);
        $("#specsSec").innerHTML = `<details class="specs-det" ${specOpen ? "open" : ""}><summary><span><span class="eyebrow">Всичко за модела</span><h2>Всички характеристики</h2></span><small class="muted">${n} параметъра</small>${icon("chevR")}</summary>
          <div class="specgrid">${secs.map(([t, rows]) => `<section class="specbox"><h3>${esc(t)}</h3><dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(specVal(k, v))}</dd></div>`).join("")}</dl></section>`).join("")}</div></details>`;
        $("#specsSec details").addEventListener("toggle", (e) => { specOpen = e.target.open; });
      };
      if (p.kind !== "g") {
        const rows = Object.entries(p.specs);
        return render(rows.length ? [["Характеристики", rows]] : []);
      }
      render(Object.keys(p.specs).length ? [["Основни", Object.entries(p.specs)]] : []);
      loadSpecs().then((all) => { if (all[p.slug] && $("#specsSec") && BY_SLUG.get(parseRoute().parts[1]) === p) render(all[p.slug]); });
    };

    $("#config").addEventListener("click", (e) => { const b = e.target.closest("[data-opt]"); if (b) { cur = pickVariant(p, cur, b.dataset.opt, b.dataset.val); draw(); } });
    $("#config").addEventListener("change", (e) => { const s = e.target.closest("[data-optsel]"); if (s) { cur = pickVariant(p, cur, s.dataset.optsel, s.value); draw(); } });
    $("#pdThumbs").addEventListener("click", (e) => {
      const t = e.target.closest("[data-gi]");
      if (t) { gi = +t.dataset.gi; return drawGallery(); }
      const b = e.target.closest("[data-timg]");
      if (!b) return;
      const v = BY_ID.get(+b.dataset.timg).v;
      cur = v.color ? pickVariant(p, cur, "color", v.color) : v;
      draw();
    });
    const step = (d) => { const n = galleryOf(p, cur).length; if (n > 1) { gi = (gi + d + n) % n; drawGallery(); } };
    $$("[data-gal]").forEach((b) => b.addEventListener("click", () => step(+b.dataset.gal)));
    let sx = null;
    $("#pdMain").addEventListener("pointerdown", (e) => { sx = e.clientX; });
    $("#pdMain").addEventListener("pointerup", (e) => { if (sx != null && Math.abs(e.clientX - sx) > 40) { step(e.clientX < sx ? 1 : -1); $("#pdMain").dataset.swiped = "1"; } sx = null; });
    $("#pdZoom").addEventListener("click", () => {
      if ($("#pdMain").dataset.swiped) { delete $("#pdMain").dataset.swiped; return; }
      openZoom(galleryOf(p, cur), gi, p.name);
    });
    $("#pdShare").addEventListener("click", (e) => { e.stopPropagation(); shareMenu(p, e.currentTarget); });
    $("#pdQuick").addEventListener("click", (e) => { if (e.target.closest("[data-jump]")) $("#config").scrollIntoView({ behavior: "smooth", block: "start" }); });
    if ($("#bundle")) {
      $("#bundle").addEventListener("change", drawBundle);
      $("#bundleAdd").addEventListener("click", (e) => {
        if (cur.price == null) return;
        if (!cur.stock) return addToCart(cur.id); // показва „няма наличност“ и води към запитване
        const ids = [cur.id, ...$$("#bundle [data-bid]:checked").map((x) => +x.dataset.bid)].filter((id) => BY_ID.get(id)?.v.stock);
        ids.forEach((id) => { const l = state.cart.find((x) => x.id === id); if (l) l.qty++; else state.cart.push({ id, qty: 1 }); });
        saveState("cart"); renderCart(); flyToCart(e.currentTarget);
        track("Комплект в количката");
        toast(`✓ ${ids.length === 1 ? "Телефонът е добавен" : `Добавени са ${ids.length} продукта`} в количката`, "#cart", "Виж количката");
      });
    }
    $("#pdShip")?.addEventListener("click", () => openShipCalc({ w: Math.round(((SHIP_W[p.cat] || 0.3) + 0.2) * 10) / 10, cod: cur.price || 0, title: p.name }));
    $("#pdWatch")?.addEventListener("click", () => openWatch(p, cur));
    draw();
  }

  function openZoom(list, start, alt) {
    let i = start;
    const render = () => {
      $("#zoomImg").src = full(list[i]);
      $("#zoomCount").textContent = list.length > 1 ? `${i + 1} / ${list.length}` : "";
    };
    openModal(`<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
      <div class="zoom"><img id="zoomImg" alt="${esc(alt)}">
      ${list.length > 1 ? `<button class="pd__nav pd__nav--prev" data-z="-1" aria-label="Предишна">${icon("chevL")}</button><button class="pd__nav pd__nav--next" data-z="1" aria-label="Следваща">${icon("chevR")}</button>` : ""}
      <span class="pd__count" id="zoomCount"></span></div>`, "modal__box--img");
    render();
    $("#modalBox").onclick = (e) => { const b = e.target.closest("[data-z]"); if (b) { i = (i + +b.dataset.z + list.length) % list.length; render(); } };
    $("#modalBox").onkeydown = (e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { i = (i + (e.key === "ArrowRight" ? 1 : -1) + list.length) % list.length; render(); } };
  }

  /* ---------- бърз преглед ---------- */
  function openQuick(slug) {
    const p = BY_SLUG.get(slug);
    if (!p) return;
    let cur = p.def;
    const render = () => {
      $("#modalBox").innerHTML = `<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
        <div class="qv">
          <div class="qv__media"><img src="${esc(full(cur.img))}" alt="${esc(p.name)}" id="qvImg"></div>
          <div class="qv__info">
            <span class="card__brand">${esc(p.brand)}</span>
            ${badgesHtml(p, "pd__badges")}
            <h2>${esc(p.name)}</h2>
            ${p.kind === "g" ? `<div class="config config--compact">${configHtml(p, cur, true)}</div>` : `<p class="muted">${esc(p.sub || CAT_NAMES[p.cat])}</p>`}
            <div class="pd__buy">${buyHtml(p, cur)}</div>
            <a class="link" href="#/p/${p.slug}${cur !== p.def ? "?v=" + cur.id : ""}">Всички детайли и характеристики ${icon("arrow")}</a>
          </div>
        </div>`;
    };
    openModal("", "modal__box--wide");
    render();
    $("#modalBox").onclick = (e) => { const b = e.target.closest("[data-opt]"); if (b) { cur = pickVariant(p, cur, b.dataset.opt, b.dataset.val); render(); } };
    $("#modalBox").onchange = (e) => { const s = e.target.closest("[data-optsel]"); if (s) { cur = pickVariant(p, cur, s.dataset.optsel, s.value); render(); } };
  }

  function syncProductTools(p) {
    const f = $("#pdFav"), c = $("#pdCmp");
    if (f) { f.classList.toggle("on", isFav(p.slug)); f.querySelector("span").textContent = isFav(p.slug) ? "В любими" : "Запази в любими"; }
    if (c) { c.classList.toggle("on", inCmp(p.slug)); c.querySelector("span").textContent = inCmp(p.slug) ? "В сравнението" : "Добави за сравнение"; }
  }

  function share(p) {
    const url = location.href;
    if (navigator.share) navigator.share({ title: p.name, text: `${p.name} – GDMobil`, url }).catch(() => {});
    else navigator.clipboard?.writeText(url).then(() => toast("🔗 Линкът е копиран"), () => toast(url));
  }

  /* ================= СРАВНЕНИЕ ================= */
  function pageCompare() {
    setTitle("Сравнение");
    const items = state.compare.map((s) => BY_SLUG.get(s)).filter(Boolean);
    const keys = [...new Set(items.flatMap((p) => Object.keys(p.specs)))];
    view.innerHTML = `<section class="container page">${crumbs([["Сравнение"]])}
      <div class="cat-head"><h1>Сравнение</h1><p class="muted">${items.length ? `${items.length} от 4 модела` : ""}</p>
        ${items.length > 1 ? `<label class="switch"><input type="checkbox" id="diffOnly"><span></span>Само разликите</label>` : ""}</div>
      ${items.length ? `<div class="cmp-wrap"><table class="cmp">
        <tr><th></th>${items.map((p) => `<td><button class="icon-btn icon-btn--sm cmp__rm" data-cmp="${p.slug}" aria-label="Премахни ${esc(p.name)}">${icon("close")}</button>
          <a href="#/p/${p.slug}">${imgTag(p.img, p.name, "cmp__img")}<b>${esc(p.name)}</b></a></td>`).join("")}</tr>
        <tr><th>Цена</th>${items.map((p) => `<td>${priceHtml(p)}</td>`).join("")}</tr>
        <tr><th>Памет</th>${items.map((p) => `<td>${esc((p.opts.storage || []).join(" / ") || "—")}</td>`).join("")}</tr>
        <tr><th>Цветове</th>${items.map((p) => `<td><div class="dots">${(p.opts.color || []).map((c) => `<i title="${esc(c)}" style="background:${colorHex(c)}"></i>`).join("")}</div></td>`).join("")}</tr>
        ${keys.map((k) => { const vals = items.map((p) => p.specs[k] || "—"); return `<tr ${new Set(vals).size === 1 ? 'data-same="1"' : ""}><th>${esc(k)}</th>${vals.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`; }).join("")}
        <tr><th></th>${items.map((p) => `<td><a class="btn btn--primary btn--sm" href="#/p/${p.slug}">Избери вариант</a></td>`).join("")}</tr>
      </table></div>` : cmpEmpty()}
    </section>`;
    view.querySelectorAll("[data-cmppair]").forEach((b) => b.addEventListener("click", () => {
      state.compare = b.dataset.cmppair.split(","); saveState("compare"); setCount("#cmpCount", state.compare.length);
      track("Готово сравнение"); pageCompare(); scrollTo(0, 0);
    }));
  }
  // готови сравнения – само модели, които ги има в каталога, с характеристики и цена
  const CMP_PAIRS = [
    ["Флагманите", "samsung-galaxy-s26-ultra-model-119473", "apple-iphone-18-pro-model-136292"],
    ["Нов или миналогодишен iPhone", "apple-iphone-18-pro-model-136292", "apple-iphone-17-pro-model-103615"],
    ["Ultra срещу Ultra", "samsung-galaxy-s26-ultra-model-119473", "xiaomi-17-ultra-model-119542"],
    ["Голям или по-малък", "apple-iphone-18-pro-max-model-136316", "apple-iphone-18-pro-model-136292"],
  ];
  function cmpEmpty() {
    const ok = (s) => { const p = BY_SLUG.get(s); return p && p.min != null && Object.keys(p.specs || {}).length >= 4; };
    const pairs = CMP_PAIRS.filter(([, a, b]) => ok(a) && ok(b)).slice(0, 3);
    const pop = FEATURED.filter((p) => canCompare(p)).slice(0, 8);
    return `<div class="cmp-empty">
      <p class="muted">Още не си избрал модели. Започни с готово сравнение или добави модели с бутона „Сравни“ от картите.</p>
      ${pairs.length ? `<div class="cmp-pairs">${pairs.map(([t, a, b]) => { const A = BY_SLUG.get(a), B = BY_SLUG.get(b); return `<button type="button" class="cmp-pair" data-cmppair="${a},${b}">
        <span class="cmp-pair__t">${esc(t)}</span>
        <span class="cmp-pair__imgs"><span>${imgTag(A.img, "")}</span><i>vs</i><span>${imgTag(B.img, "")}</span></span>
        <span class="cmp-pair__n"><b>${esc(A.name.replace(A.brand + " ", ""))}</b><small>от ${eur(A.min)}</small></span>
        <span class="cmp-pair__n"><b>${esc(B.name.replace(B.brand + " ", ""))}</b><small>от ${eur(B.min)}</small></span>
        <span class="cmp-pair__go">Сравни ${icon("arrow")}</span></button>`; }).join("")}</div>` : ""}
      <div class="cmp-empty__alt"><a class="btn btn--ghost" href="#/nameri">Не знаеш какво да сравниш? 3 въпроса ${icon("arrow")}</a></div>
      ${pop.length ? `<div class="section"><div class="section__head"><div><span class="eyebrow">Популярни</span><h2>Добави модели за сравнение</h2></div></div><div class="rail">${pop.map(card).join("")}</div></div>` : ""}
    </div>`;
  }

  document.addEventListener("change", (e) => { if (e.target.id === "diffOnly") $(".cmp")?.classList.toggle("diff", e.target.checked); });

  /* ================= СЕРВИЗ ================= */
  // Илюстрации на ремонтите (вградени SVG)
  function repairArt(type) {
    const body = '<rect x="34" y="8" width="52" height="104" rx="11" class="ra-body"/>';
    const screen = '<rect x="39" y="15" width="42" height="90" rx="6" class="ra-screen"/>';
    const art = {
      screen: `${body}${screen}<path class="ra-crack" d="M52 15 58 40 49 52 62 66 55 84 63 105M58 40l14 8 9-6M62 66l19 4M49 52 39 58"/>`,
      battery: `${body}${screen}<rect x="48" y="44" width="24" height="40" rx="4" class="ra-line"/><rect x="55" y="40" width="10" height="4" rx="1" class="ra-fill"/><rect x="51" y="72" width="18" height="9" rx="2" class="ra-warn"/><path class="ra-bolt" d="M61 50 54 62h6l-2 8 8-12h-6z"/>`,
      plug: `${body}${screen}<rect x="52" y="104" width="16" height="5" rx="2" class="ra-fill"/><path class="ra-line" d="M60 112v4c0 4-3 6-8 6"/><rect x="55" y="116" width="10" height="6" rx="2" class="ra-fill" transform="translate(0 0)"/><path class="ra-spark" d="M46 98l-6-4M74 98l6-4M60 96v-6"/>`,
      back: `${body}<rect x="40" y="14" width="22" height="26" rx="6" class="ra-screen"/><circle cx="47" cy="21" r="3.5" class="ra-lens"/><circle cx="47" cy="32" r="3.5" class="ra-lens"/><circle cx="56" cy="26" r="3.5" class="ra-lens"/><path class="ra-crack" d="M86 60 70 66 74 80 58 90 64 112M70 66 60 58M74 80l12 6"/>`,
      camera: `${body}<rect x="40" y="14" width="40" height="40" rx="10" class="ra-screen"/><circle cx="60" cy="34" r="12" class="ra-lens"/><circle cx="60" cy="34" r="5" class="ra-fill"/><path class="ra-spark" d="M20 50c-4 6-4 14 0 20M12 44c-7 10-7 22 0 32M100 50c4 6 4 14 0 20M108 44c7 10 7 22 0 32"/>`,
      buttons: `${body}${screen}<rect x="86" y="30" width="5" height="16" rx="2" class="ra-warn"/><rect x="86" y="52" width="5" height="10" rx="2" class="ra-fill"/><rect x="29" y="34" width="5" height="12" rx="2" class="ra-fill"/><path class="ra-spark" d="M96 34l7-4M96 42l7 4"/>`,
      software: `${body}${screen}<circle cx="60" cy="60" r="13" class="ra-line"/><path class="ra-line" d="M60 41v-5M60 84v-5M41 60h-5M84 60h-5M47 47l-4-4M77 77l-4-4M73 47l4-4M43 77l4-4"/><circle cx="60" cy="60" r="5" class="ra-fill"/>`,
      chip: `<rect x="26" y="22" width="68" height="76" rx="8" class="ra-board"/><rect x="44" y="42" width="32" height="32" rx="4" class="ra-chip"/><path class="ra-trace" d="M44 50H32M44 58H32M44 66H32M76 50h12M76 58h12M76 66h12M52 42V30M60 42V30M68 42V30M52 74v12M60 74v12M68 74v12"/><path class="ra-bolt" d="M62 48 54 60h6l-2 8 8-12h-6z"/>`,
    };
    return `<svg class="ra" viewBox="0 0 120 128" aria-hidden="true">${art[type] || art.screen}</svg>`;
  }

  const REPAIR_KEY = (t) => (window.REPAIRS.find((r) => r.title === t) || {}).icon;

  const brandSlug = (b) => (b === "Apple" ? "iphone" : slugify(b)); // /servis/iphone/, /servis/samsung/
  function pageService(anchor, q = new URLSearchParams()) {
    setTitle("Сервиз за телефони и таблети");
    const repBrands = ["Apple", "Samsung", "Xiaomi", "Google", "Huawei", "Motorola", "Honor", "OPPO", "OnePlus", "Nokia", "Realme", "Nothing", "Vivo", "Blackview", "Ulefone", "CAT"].filter((b) => C.logos[b]);
    const phoneBrands = [...new Set(PRODUCTS.filter((p) => p.cat === "phones" || p.cat === "tablets").map((p) => p.brand))].sort((a, b) => a.localeCompare(b));
    // ценоразпис по модел – само на страниците /servis/<модел|марка>/ (идват от Google), не в общия „Сервиз“
    const PL = window.REPAIR_PRICES || [], COLS = window.REPAIR_COLS || [];
    const plBrands = [...new Set(PL.map((r) => r.b))];
    const plRow = q.get("pl") && PL.find((r) => slugify(r.b + " " + r.m) === q.get("pl"));
    const plBr = !plRow && q.get("pl") && plBrands.find((b) => brandSlug(b) === q.get("pl"));
    const rpI = COLS.findIndex((c) => c.slug && c.slug === q.get("rp")); // /servis/<ремонт>/ – колоната се отбелязва
    const showPL = !!(plRow || plBr || rpI >= 0);
    const plSection = () => `      <div class="section" id="pricelist">
        <div class="section__head"><div><span class="eyebrow">Ценоразпис</span><h2>Цени по модел</h2><p class="muted">Ориентировъчни диапазони с част и труд – по-ниската цена е с качествена съвместима част, по-високата – с оригинална. Точната цена казваме след преглед. Натисни цена, за да поискаш точна оферта. Няма го твоят модел? Пиши ни – ремонтираме и много други.</p></div></div>
        <div class="plist">
          <div class="plist__tools">
            <label class="plist__search"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input class="input" id="plQ" type="search" placeholder="Търси модел, напр. iPhone 13 или A55" aria-label="Търси модел"></label>
            <div class="plist__brands" id="plB" role="group" aria-label="Марка"></div>
          </div>
          <div class="plist__wrap"><table class="plist__table"><thead><tr><th>Модел</th>${window.REPAIR_COLS.map((c) => `<th>${esc(c.name)}</th>`).join("")}</tr></thead><tbody id="plBody"></tbody></table></div>
          <button type="button" class="btn btn--ghost btn--block" id="plMore" hidden></button>
          <p class="muted small" id="plNote"></p>
        </div>
      </div>`;
    const html = `<section class="container page">
      ${crumbs([["Сервиз"]])}
      <div class="svc-hero">
        <div>
          <span class="eyebrow eyebrow--dark">Сервиз GDMobil · Гоце Делчев</span>
          <h1>Ремонт на телефони и таблети с ясна цена</h1>
          <p class="muted svc-hero__lead">Дисплеи, батерии, букси, камери, софтуер и платки. Цената казваме преди да започнем.</p>
          <div class="hero__cta"><a class="btn btn--primary" href="#/service#estimate">${icon("camera")} Снимай и виж цена</a><a class="btn btn--ghost" href="#/service#book">${icon("clock")} Запази час</a></div>
          <p class="small muted svc-ti">Сменяш телефона? <a class="link" href="#/trade-in">Дай стария при покупка на нов (trade-in)</a></p>
          <p class="small muted svc-ti">Не си сигурен какво не работи? <a class="link" href="#/test-telefon">Тествай телефона в браузъра</a> – екран, звук, камери, зареждане.</p>
          <ul class="svc-facts">
            <li><b>8</b><span>вида ремонти</span></li>
            <li><b>от 15 €</b><span>ориентировъчно</span></li>
            <li><b>0 €</b><span>за запитване</span></li>
          </ul>
        </div>
        <figure class="svc-art"><img src="assets/img/service-hero.svg" alt="Отворен смартфон в сервиза с батерия, платка и инструменти"></figure>
      </div>

${estimateSection()}

      <div class="svc-brands">
        <span>Ремонтираме устройства на</span>
        ${logoMarquee(repBrands.map((b) => ({ name: b, logo: C.logos[b], href: PRODUCTS.some((p) => p.brand === b && p.cat !== "accessories") ? `#/c/phones?brand=${encodeURIComponent(b)}` : "#/service#book" })), "mq--sm")}
      </div>

      <div class="section" id="steps">
        <div class="section__head"><div><span class="eyebrow">Как работим</span><h2>Как протича ремонтът</h2><p class="muted">Четири ясни стъпки – знаеш цената, преди да започнем.</p></div></div>
        <ol class="svc-steps">${window.REPAIR_STEPS.map((s, i) => `<li><span class="svc-steps__n">${i + 1}</span><b>${esc(s.title)}</b>${s.time ? `<small class="svc-steps__t">${icon("clock")}${esc(s.time)}</small>` : ""}<p class="muted">${esc(s.text)}</p></li>`).join("")}</ol>
      </div>

      <div class="section" id="prices">
        <div class="section__head"><div><span class="eyebrow">Цени</span><h2>Какъв е проблемът?</h2><p class="muted">Цените са ориентировъчни. Уточняваме крайната сума, частите и срока след преглед.</p></div></div>
        <div class="repairs">${window.REPAIRS.map((r) => `<button class="repair" data-repair="${esc(r.title)}">
          <span class="repair__art">${repairArt(r.icon)}</span><b>${esc(r.title)}</b><span class="muted">${esc(r.text)}</span>
          <span class="repair__foot"><span class="repair__price${/\d/.test(r.price) ? "" : " repair__price--txt"}">${esc(r.price)}</span><span class="repair__pick">Избери ${icon("arrow")}</span></span></button>`).join("")}</div>
      </div>

${showPL ? plSection() : ""}

      <div class="section" id="calc">
        <div class="calc">
          <div class="calc__copy">
            <span class="eyebrow">Бърза оценка</span>
            <h2>Ориентировъчна цена за 20 секунди</h2>
            <p class="muted">Избери устройство, марка и проблем. Ще видиш ценовия диапазон и можеш веднага да поискаш точна оферта.</p>
          <div class="svc-gets">
            <h3>Какво получаваш</h3>
            <ul>
              <li>${icon("check")}<span><b>Оферта преди ремонта</b> – ремонтираме само след като потвърдиш цената и срока.</span></li>
              <li>${icon("check")}<span><b>Без ангажимент</b> – запитването не те задължава с ремонт или платена диагностика.</span></li>
              <li>${icon("check")}<span><b>Сервиз на място</b> – в магазина на ${esc(S.address)}.</span></li>
              <li>${icon("check")}<span><b>Законова гаранция</b> – правата ти при несъответствие не се ограничават.</span></li>
            </ul>
          </div>
          </div>
          <form class="calc__form" id="calcForm">
            <div class="seg" role="radiogroup" aria-label="Устройство">
              <label><input type="radio" name="dev" value="Телефон" checked><span>Телефон</span></label>
              <label><input type="radio" name="dev" value="Таблет"><span>Таблет</span></label>
            </div>
            <div class="two">
              <label class="field"><span>Марка</span><select class="select" name="brand">${phoneBrands.map((b) => `<option ${b === "Apple" ? "selected" : ""}>${esc(b)}</option>`).join("")}<option>Друга</option></select></label>
              <label class="field"><span>Модел (по желание)</span><input class="input" name="model" placeholder="напр. iPhone 13"></label>
            </div>
            <div class="field"><span>Проблем</span>
              <div class="calc__chips">${window.REPAIRS.map((r, i) => `<label><input type="radio" name="rep" value="${i}" ${i === 0 ? "checked" : ""}><span>${icon(r.icon)}${esc(r.title)}</span></label>`).join("")}</div>
            </div>
            <div class="calc__result" id="calcRes" aria-live="polite"></div>
          </form>
        </div>
      </div>

      <div class="section" id="book">${bookingHtml()}</div>

      <div class="section" id="courier">
        <div class="courier">
          <div class="courier__copy">
            <span class="eyebrow eyebrow--dark">Ремонт от цяла България</span>
            <h2>Не си в Гоце Делчев? Изпрати телефона по куриер.</h2>
            <p>Изпращаш устройството с Еконт или Спиди, ние го ремонтираме и го връщаме с наложен платеж. Цената потвърждаваш, преди да започнем.</p>
            <button class="btn btn--primary" id="courierGo">${icon("truck")} Заяви ремонт по куриер</button>
            <small>Адрес за изпращане: ${esc(S.company ? S.company + ", " : "")}${esc(S.address)} · тел. ${esc(S.phone)} · <button type="button" class="link-btn" id="svcShip">Колко струва куриерът?</button></small>
          </div>
          <ol class="courier__steps">${window.COURIER_STEPS.map((s, i) => `<li><span>${i + 1}</span><div><b>${esc(s.title)}</b><p>${esc(s.text)}</p></div></li>`).join("")}</ol>
        </div>
      </div>

      <div class="section svc-grid">
        <div id="form">${inquiryForm("service", q.get("model") || "", q.get("msg") || "")}</div>
        <div>
          <div id="tips">
            <span class="eyebrow">Подготовка</span>
            <h2>Съвети преди ремонт</h2>
            <ul class="tips">${window.REPAIR_TIPS.map((t) => `<li>${icon("check")}<span><b>${esc(t.t)}</b><small class="muted">${esc(t.d)}</small></span></li>`).join("")}</ul>
          </div>
        </div>
      </div>

      <div class="section" id="faq">
        <div class="section__head"><div><span class="eyebrow">Въпроси</span><h2>Често задавани въпроси за ремонта</h2></div></div>
        <div class="svc-faqwrap">
          <div class="acc svc-faq">${window.SERVICE_FAQ.map((x) => `<details><summary>${esc(x.q)}</summary><p>${esc(x.a)}</p></details>`).join("")}</div>
          <aside class="svc-contact">
            <h3>Не откри отговор?</h3>
            <div>${icon("pin")}<span><small>Сервиз и магазин</small><b>${esc(S.address)}</b></span></div>
            <div>${icon("clock")}<span><small>Работно време</small><b data-today3></b></span></div>
            <div>${icon("phone")}<span><small>Телефон</small><a href="tel:${tel}"><b>${esc(S.phone)}</b></a></span></div>
            ${chatApps().length ? `<div class="msg-apps">${chatBtns("Здравейте, имам въпрос за ремонт на ")}</div>` : ""}
            <a class="btn btn--primary btn--block" href="${esc(S.maps)}" target="_blank" rel="noopener">${icon("pin")} Упътване</a>
          </aside>
        </div>
      </div>

    </section>`;
    // Готовата страница за Google вече показва горната част – тя остава на място (без мигане), добавя се само останалото.
    const pre = view.querySelector(".seo-pre .svc-hero");
    if (pre) {
      const tmp = document.createElement("div"); tmp.innerHTML = html;
      const sec = tmp.firstElementChild, nh = sec.querySelector(".svc-hero"), ps = pre.parentElement;
      [...ps.children].forEach((ch) => ch !== pre && ch.remove());
      ps.className = sec.className;
      let after = false;
      [...sec.children].forEach((ch) => { if (ch === nh) { after = true; return; } if (after) ps.appendChild(ch); else ps.insertBefore(ch, pre); });
      [...tmp.children].slice(1).forEach((n) => view.appendChild(n));
    } else view.innerHTML = html;
    $("[data-today3]").innerHTML = todayText();
    initBooking();
    initEstimate();

    const fillForm = (repairTitle, model) => {
      const f = $("#inqForm");
      if (!f) return;
      f.querySelector("[name=type]").value = "Ремонт";
      if (model) f.querySelector("[name=model]").value = model;
      const ta = f.querySelector("[name=msg]");
      if (repairTitle && !ta.value.startsWith(repairTitle)) ta.value = `${repairTitle}: ${ta.value}`;
      $("#form").scrollIntoView({ behavior: "smooth" });
      setTimeout(() => f.querySelector(model ? "[name=msg]" : "[name=model]").focus({ preventScroll: true }), 450);
    };
    $("#prices").addEventListener("click", (e) => {
      const b = e.target.closest("[data-repair]");
      if (b) fillForm(b.dataset.repair);
    });

    let plBrand = "", plAll = false;
    // клетка от ценоразписа: число, "A – B" (диапазон), "от A" или "" (= по запитване)
    const money = (v) => {
      const t = String(v ?? "").trim().replace(/\s*[-–]\s*/, " – ");
      if (!t || !/^(от )?\d+(?:[.,]\d+)?( – \d+(?:[.,]\d+)?)?$/.test(t)) return "";
      return t + " €";
    };
    if (showPL) $("#plB").innerHTML = ["", ...plBrands].map((b) => `<button type="button" class="chip ${b === plBrand ? "active" : ""}" data-plb="${esc(b)}">${esc(b || "Всички")}</button>`).join("");
    const drawPL = () => {
      const toks = norm($("#plQ").value).split(/\s+/).filter(Boolean);
      const rows = PL.filter((r) => (!plBrand || r.b === plBrand) && toks.every((t) => norm(r.b + " " + r.m).includes(t)));
      const lim = matchMedia("(max-width: 700px)").matches ? 8 : 15; // ценоразписът е дълъг – първо най-новите модели
      const cut = !plAll && !toks.length && rows.length > lim;
      $("#plMore").hidden = !cut; $("#plMore").textContent = `Покажи всички ${rows.length} модела`;
      $("#plBody").innerHTML = (cut ? rows.slice(0, lim) : rows).map((r) => `<tr><th scope="row"><small>${esc(r.b)}</small>${esc(r.m)}</th>${COLS.map((c, i) => `<td data-label="${esc(c.name)}">${money(r.p[i]) ? `<button type="button" data-plm="${esc(r.b + " " + r.m)}" data-plr="${esc(c.repair)}">${money(r.p[i])}</button>` : `<button type="button" class="plist__ask" data-plm="${esc(r.b + " " + r.m)}" data-plr="${esc(c.repair)}">запитване</button>`}</td>`).join("")}</tr>`).join("")
        || `<tr><td colspan="${COLS.length + 1}" class="plist__none">Няма го в списъка? <button type="button" class="link-btn" data-plm="${esc($("#plQ").value)}" data-plr="">Поискай оферта за „${esc($("#plQ").value)}“</button></td></tr>`;
      $("#plNote").textContent = `${rows.length} модела · цените са ориентировъчни, в евро с ДДС, с включена част и труд. Точната цена и срокът се потвърждават след преглед.`;
      $$("#plB [data-plb]").forEach((b) => b.classList.toggle("active", b.dataset.plb === plBrand));
    };
    if (plRow) { $("#plQ").value = plRow.m; plBrand = plRow.b; setTitle(`Ремонт на ${plRow.b} ${plRow.m} – цени`); }
    if (plBr) { plBrand = plBr; setTitle(`Ремонт на ${plBr === "Apple" ? "iPhone" : plBr + " телефони"} – цени`); }
    if (rpI >= 0) { const c = COLS[rpI]; setTitle(`${c.repair}${plBr ? " на " + (plBr === "Apple" ? "iPhone" : plBr) : ""} – цени по модел`); $(".plist__table")?.classList.add("plist--hl" + (rpI + 2)); }
    if (showPL) drawPL();
    if (showPL) $("#plQ").addEventListener("input", drawPL);
    if (showPL) $("#plMore").addEventListener("click", () => { plAll = true; drawPL(); });
    if (showPL) $("#plB").addEventListener("click", (e) => { const b = e.target.closest("[data-plb]"); if (b) { plBrand = b.dataset.plb; drawPL(); } });
    if (showPL) $("#plBody").addEventListener("click", (e) => { const b = e.target.closest("[data-plm]"); if (b) fillForm(b.dataset.plr, b.dataset.plm.trim()); });
    // точна цена по модел за калкулатора
    const plFind = (txt, repairTitle) => {
      const t = norm(txt).replace(/\s+/g, " ").trim(); if (t.length < 3) return null;
      const ci = COLS.findIndex((c) => c.repair === repairTitle); if (ci < 0) return null;
      const byLen = (a, b) => b.m.length - a.m.length;
      const r = PL.filter((r) => t.includes(norm(r.m))).sort(byLen)[0] || PL.filter((r) => norm(r.b + " " + r.m).includes(t)).sort((a, b) => a.m.length - b.m.length)[0];
      return r && money(r.p[ci]) ? { name: r.b + " " + r.m, price: money(r.p[ci]) } : null;
    };

    $("#svcShip").addEventListener("click", () => openShipCalc({ w: 0.7, cod: 0, title: "Изпращане на телефон" }));
    $("#courierGo").addEventListener("click", () => {
      fillForm("Ремонт по куриер");
      const f = $("#inqForm"), ta = f && f.querySelector("[name=msg]");
      if (ta && !/куриер/i.test(ta.value)) ta.value = "Ремонт по куриер – град: \n" + ta.value;
    });
    setLd("ld-svcfaq", { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: window.SERVICE_FAQ.map((x) => ({ "@type": "Question", name: x.q, acceptedAnswer: { "@type": "Answer", text: x.a } })) });
    const calc = $("#calcForm");
    const drawCalc = () => {
      const r = window.REPAIRS[+calc.rep.value];
      const dev = calc.dev.value, brand = calc.brand.value, model = calc.model.value.trim();
      const exact = plFind(`${brand === "Друга" ? "" : brand} ${model}`, r.title) || (model && plFind(model, r.title));
      $("#calcRes").innerHTML = `<div><small class="muted">${exact ? "" : esc(dev) + " · "}${esc(exact ? exact.name : model || brand)} · ${esc(r.title)}</small>
        <b class="calc__price">${esc(exact ? exact.price : r.price)}</b><small class="muted">${exact ? "Ориентировъчно за този модел." : "Ориентировъчно."} Точната цена – след преглед.</small></div>
        <div class="row-btns"><button type="button" class="btn btn--primary" id="calcGo">Поискай точна оферта ${icon("arrow")}</button>
        <button type="button" class="btn btn--ghost" id="calcBook">${icon("clock")} Запази час</button></div>`;
      $("#calcBook").onclick = () => {
        const b = $("#bookForm");
        b.problem.value = r.title; if (model || brand !== "Друга") b.model.value = model || brand + " ";
        $("#book").scrollIntoView({ behavior: "smooth" });
      };
      $("#calcGo").onclick = () => {
        const f = $("#inqForm");
        if (f) f.querySelector("[name=device]").value = dev;
        fillForm(r.title, model || (brand === "Друга" ? "" : brand + " "));
      };
    };
    calc.addEventListener("change", drawCalc);
    calc.addEventListener("input", drawCalc);
    calc.addEventListener("submit", (e) => e.preventDefault());
    drawCalc();
    if (q.get("repair")) {
      const i = window.REPAIRS.findIndex((r) => r.title === q.get("repair"));
      if (i > -1) { calc.rep.value = i; drawCalc(); }
    }
    if (anchor) requestAnimationFrame(() => $("#" + anchor)?.scrollIntoView());
  }

  /* ================= БЮЛЕТИН И СОЦИАЛНИ МРЕЖИ ================= */
  const SOCIAL = () => [
    S.social.facebook && ["facebook", "Facebook", S.social.facebook],
    S.social.instagram && ["instagram", "Instagram", S.social.instagram],
    S.social.messenger && ["messenger", "Messenger", S.social.messenger],
    S.social.tiktok && ["tiktok", "TikTok", S.social.tiktok],
  ].filter(Boolean);
  const SOC_IC = {
    facebook: '<path d="M14 8h3V4h-3a4 4 0 0 0-4 4v3H7v4h3v9h4v-9h3l1-4h-4V8z"/>',
    instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1"/>',
    messenger: '<path d="M12 2.5c-5.3 0-9.5 3.9-9.5 9 0 2.8 1.3 5.3 3.4 7v3.5l3.2-1.8c.9.3 1.9.4 2.9.4 5.3 0 9.5-3.9 9.5-9s-4.2-9.1-9.5-9.1z"/><path d="m6.5 14.5 4-4.2 2.4 2.4 4.6-2.6-4 4.2-2.5-2.4z"/>',
    tiktok: '<path d="M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5"/><path d="M14 3c.5 2.8 2.4 4.6 5 5"/>',
    whatsapp: '<path d="M4 20l1.3-4A8.5 8.5 0 1 1 8.4 19z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .8a5 5 0 0 1-2.7-2.7l.8-1-1-2z"/>',
    viber: '<path d="M12 2C6.5 2 3 4.6 3 10.5c0 3.2 1.1 5.4 3 6.7V21l3.2-2.6c.9.1 1.8.2 2.8.2 5.5 0 9-2.6 9-8.1S17.5 2 12 2z"/>',
    link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  };
  const socIcon = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${SOC_IC[n]}</svg>`;
  const socialButtons = (cls = "soc") => `<div class="${cls}">${SOCIAL().map(([k, n, u]) => `<a class="${cls}__btn ${cls}__btn--${k}" href="${esc(u)}" target="_blank" rel="noopener" aria-label="${n}">${socIcon(k)}<span>${n}</span></a>`).join("")}</div>`;

  // Допълнителни слайдове на витрината (първият е моделът от heroSlug и се рендира отделно)
  function heroExtraSlides() {
    const list = (S.heroSlides || []).slice(1).filter((x) => x && x.active !== false);
    const html = list.map((x, k) => {
      const n = k + 1;
      if (x.type === "product") {
        const p = BY_SLUG.get(x.slug); if (!p) return "";
        return `<a class="tile tile--hero hero-slide" href="#/p/${p.slug}" data-slide="${n}" aria-hidden="true" tabindex="-1">
          <div class="tile__glow"></div><div class="tile__copy">
            <span class="eyebrow eyebrow--dark">${esc(x.eyebrow || (p.tags.new ? "Ново · " : "") + p.brand)}</span>
            <h2 class="display">${esc(x.title || p.name.replace(p.brand + " ", ""))}${x.em ? ` <em>${esc(x.em)}</em>` : ""}</h2>
            <p>${esc(x.text || "Избери памет и цвят. Вземи го от магазина без такса или с доставка до теб.")}</p>
            <div class="tile__row"><span class="btn btn--ember">${esc(x.button || "Виж модела")} ${icon("arrow")}</span><span class="tile__price"><small>от</small> ${eur(p.min)}</span></div></div>
          <span class="tile__phone tile__phone--plinth"><img src="${esc(full(p.img))}" alt="${esc(p.name)}" loading="lazy"></span></a>`;
      }
      return `<a class="tile tile--hero hero-slide" href="${esc(x.href || "#/")}" data-slide="${n}" aria-hidden="true" tabindex="-1">
        <div class="tile__glow"></div><div class="tile__copy">
          ${x.eyebrow ? `<span class="eyebrow eyebrow--dark">${esc(x.eyebrow)}</span>` : ""}
          <h2 class="display">${esc(x.title || "")}${x.em ? ` <em>${esc(x.em)}</em>` : ""}</h2>
          ${x.text ? `<p>${esc(x.text)}</p>` : ""}
          ${x.button ? `<div class="tile__row"><span class="btn btn--ember">${esc(x.button)} ${icon("arrow")}</span></div>` : ""}</div>
        ${x.image ? (x.plinth ? `<span class="tile__phone tile__phone--plinth"><img src="${esc(x.image)}" alt="" loading="lazy"></span>`
          : `<img src="${esc(x.image)}" alt="" class="tile__phone ${x.wide ? "tile__phone--wide" : ""}" loading="lazy">`) : ""}</a>`;
    }).join("");
    const count = 1 + list.length;
    return html + (count > 1 ? `<div class="hero-dots" role="tablist" aria-label="Слайдове">${Array.from({ length: count }, (_, k) => `<button role="tab" aria-label="Слайд ${k + 1}" aria-selected="${k === 0}" data-go="${k}"></button>`).join("")}</div>` : "");
  }
  let oldHeroTimer = null;
  function initHeroSlider() {
    clearInterval(oldHeroTimer);
    const root = $("#heroSlider"); if (!root) return;
    const slides = $$(".hero-slide", root), dots = $$(".hero-dots button", root);
    if (slides.length < 2) return;
    let cur = 0, paused = false;
    const show = (n) => {
      cur = (n + slides.length) % slides.length;
      slides.forEach((s, k) => { s.classList.toggle("is-on", k === cur); s.setAttribute("aria-hidden", k !== cur); s.tabIndex = k === cur ? 0 : -1; });
      dots.forEach((d, k) => d.setAttribute("aria-selected", k === cur));
    };
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!still) oldHeroTimer = setInterval(() => { if (!paused && !document.hidden && root.isConnected) show(cur + 1); else if (!root.isConnected) clearInterval(oldHeroTimer); }, 6000);
    root.addEventListener("mouseenter", () => (paused = true));
    root.addEventListener("mouseleave", () => (paused = false));
    root.addEventListener("focusin", () => (paused = true));
    root.addEventListener("focusout", () => (paused = false));
    root.addEventListener("click", (e) => { const d = e.target.closest("[data-go]"); if (d) { e.preventDefault(); show(+d.dataset.go); } });
    let x0 = null, moved = false;
    root.addEventListener("pointerdown", (e) => { x0 = e.clientX; moved = false; });
    root.addEventListener("pointerup", (e) => { if (x0 == null) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) > 40) { moved = true; show(cur + (dx < 0 ? 1 : -1)); } });
    root.addEventListener("click", (e) => { if (moved) { e.preventDefault(); moved = false; } }, true);
  }

  /* ================= НОВИ ФУНКЦИИ (v89): моят телефон, намери телефон, размер, резервация, оценка по снимка ================= */
  let MY_TMP = ""; // без съгласие за „Предпочитания“ моделът се помни само до затваряне на страницата
  const myModel = () => store.get("mymodel", "") || MY_TMP;
  const setMyModel = (k) => { MY_TMP = k; store.set("mymodel", k); if (ACC.user && ACC.user.model !== k) accSync({ model: k }); };
  const PL_ALL = () => window.REPAIR_PRICES || [];
  const plName = (r) => (r.m.toLowerCase().startsWith(r.b.toLowerCase()) ? r.m : `${r.b} ${r.m}`);
  const plCell = (v) => (v === "" || v == null ? "по запитване" : `${v} €`);
  function plRowFor(k) {
    const n = MODEL_NAMES[k];
    if (!n) return null;
    const s = slugify(n);
    return PL_ALL().find((r) => slugify(r.b + " " + r.m) === s || slugify(r.m) === s) || null;
  }
  const isPhone = (p) => p.cat === "phones" || p.cat === "tablets";
  const phoneOf = (k) => (k ? PRODUCTS.find((p) => isPhone(p) && p.mk === k) : null);
  const inStock = (p) => p.variants.some((v) => v.stock);
  const num = (s) => { const m = String(s || "").replace(",", ".").match(/\d+(?:\.\d+)?/); return m ? +m[0] : 0; };
  function dims(p) {
    const m = String((p.specs || {})["Размери"] || "").match(/([\d.]+)\s*x\s*([\d.]+)\s*x\s*([\d.]+)/);
    return m ? { h: +m[1], w: +m[2], t: +m[3], g: num((p.specs || {})["Тегло"]) } : null;
  }

  // Предложенията от админ панела (освен първото, което е голямата витрина) – като малки карти, без въртене
  // Редуване на витрината: на 7 с, спира при посочване/докосване/фокус и след ръчен избор; без въртене при „намалено движение“
  let heroTimer = 0;
  function initHeroRot() {
    clearInterval(heroTimer);
    const rot = $("#heroRot"); if (!rot) return;
    const slides = $$("[data-hslide]", rot), dots = $$("[data-hdot]", rot);
    if (slides.length < 2) return;
    let cur = 0, paused = false, stopped = RM.matches;
    const show = (n) => {
      cur = (n + slides.length) % slides.length;
      slides.forEach((s, i) => { const on = i === cur; s.classList.toggle("is-on", on); s.toggleAttribute("inert", !on); s.setAttribute("aria-hidden", String(!on)); });
      dots.forEach((d, i) => d.setAttribute("aria-selected", String(i === cur)));
    };
    heroTimer = setInterval(() => { if (!paused && !stopped && !document.hidden && rot.isConnected) show(cur + 1); else if (!rot.isConnected) clearInterval(heroTimer); }, 7000);
    rot.addEventListener("pointerenter", () => (paused = true));
    rot.addEventListener("pointerleave", () => (paused = false));
    rot.addEventListener("focusin", () => (paused = true));
    rot.addEventListener("focusout", () => (paused = false));
    rot.addEventListener("click", (e) => { const d = e.target.closest("[data-hdot]"); if (d) { stopped = true; show(+d.dataset.hdot); } });
    let x0 = null;
    rot.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; paused = true; }, { passive: true });
    rot.addEventListener("touchend", (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 50) { stopped = true; show(cur + (dx < 0 ? 1 : -1)); } else paused = false; }, { passive: true });
  }

  function promoCards() {
    const list = (S.heroSlides || []).slice(1).filter((x) => x && x.active !== false && x.type !== "product").map((x) => {
      if (x.type === "product") {
        const p = BY_SLUG.get(x.slug); if (!p) return "";
        return `<a class="promo" href="#/p/${p.slug}"><span class="promo__img"><img src="${esc(full(p.img))}" alt="" loading="lazy"></span>
          <span class="promo__txt"><small>${esc(x.eyebrow || (p.tags.new ? "Ново · " : "") + p.brand)}</small><b>${esc(x.title || p.name.replace(p.brand + " ", ""))}</b><em>от ${eur(p.min)}</em></span></a>`;
      }
      return `<a class="promo promo--dark" href="${esc(x.href || "#/")}">${x.image ? `<span class="promo__img"><img src="${esc(x.image)}" alt="" loading="lazy"></span>` : ""}
        <span class="promo__txt">${x.eyebrow ? `<small>${esc(x.eyebrow)}</small>` : ""}<b>${esc(x.title || "")}${x.em ? " " + esc(x.em) : ""}</b>${x.button ? `<em>${esc(x.button)} →</em>` : ""}</span></a>`;
    }).filter(Boolean);
    list.push(`<a class="promo promo--dark" href="#/trade-in"><span class="promo__img promo__img--ic">${icon("swap")}</span>
        <span class="promo__txt"><small>Trade-in</small><b>Дай стария телефон при покупка на нов</b><em>Виж колко струва →</em></span></a>`,
      `<a class="promo promo--dark" href="#/test-telefon"><span class="promo__img promo__img--ic">${icon("check")}</span>
        <span class="promo__txt"><small>Безплатно, в браузъра</small><b>Тест на телефона за 3 минути</b><em>Тествай сега →</em></span></a>`);
    return list.length ? `<section class="container section section--tight"><div class="promos">${list.join("")}</div></section>` : "";
  }

  /* ---------- „Резервирай и ела да го пробваш“ ---------- */
  function openReserve(slug, vid) {
    const p = BY_SLUG.get(slug); if (!p) return;
    const v = p.variants.find((x) => x.id === +vid && x.stock) || p.variants.find((x) => x.stock);
    if (!v) { toast("Няма наличност в магазина – изпрати запитване"); return go(askHref(p, p.def)); }
    const days = bookDays().slice(0, 6);
    openModal(`<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
      <form class="checkout" id="resForm">
        <div><span class="eyebrow">Без предплащане</span><h2>Резервирай и ела да го пробваш</h2>
        <p class="muted">Пазим <b>${esc(p.name)}</b>${varLabel(v) ? ` (${esc(varLabel(v))})` : ""} за теб в магазина на ${esc(S.address)}. Ще ти се обадим, за да потвърдим наличността. Купуваш само ако го харесаш.</p></div>
        <div class="two">
          <label class="field"><span>Име *</span><input class="input" name="name" required autocomplete="name"></label>
          <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required pattern="\\+?[0-9 ]{6,}" title="Само цифри, напр. 0888 123 456" autocomplete="tel"></label>
        </div>
        <label class="field"><span>Кога ще дойдеш?</span><select class="select" name="day">${days.map((d) => `<option>${esc(d.toLocaleDateString("bg-BG", { weekday: "long", day: "numeric", month: "long" }))}</option>`).join("")}<option>Още не знам</option></select></label>
        <label class="check check--consent"><input type="checkbox" required><span>Прочетох <a href="#/legal/privacy" target="_blank">информацията за личните данни</a> и разбирам, че данните ще се използват само за резервацията. *</span></label>
        <button class="btn btn--primary btn--lg btn--block" type="submit">${icon("pin")} Резервирай</button>
        <p class="muted small center">Резервацията не е поръчка и не те задължава с покупка.</p>
      </form>`);
    $("#resForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target, fd = Object.fromEntries(new FormData(f)), btn = f.querySelector("[type=submit]");
      btn.disabled = true; btn.textContent = "Изпращане…";
      const num0 = refNo("Z");
      const text = [`Резервация за пробване № ${num0}`, `Продукт: ${p.name}${varLabel(v) ? " – " + varLabel(v) : ""}`, `Артикул № ${v.id}`, v.price != null ? `Цена: ${eur(v.price, true)}` : false, `Кога ще дойде: ${fd.day}`, "", `Име: ${fd.name}`, `Телефон: ${fd.phone}`].filter((x) => x !== false).join("\n");
      track("Резервация за пробване");
      const sent = await sendToStore(`Резервация ${num0} – ${p.name}`, text, { type: "inquiry", title: `Резервация за пробване: ${p.name}`, device: `${p.name}${varLabel(v) ? " – " + varLabel(v) : ""}`, customer: { name: fd.name, phone: fd.phone, email: "" } });
      const ref = typeof sent === "string" ? sent : num0;
      $("#modalBox").innerHTML = `<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button><div class="success">
        <div class="success__check">${icon("check")}</div><h2>${sent ? "Резервацията е изпратена" : "Резервацията е готова"}</h2><p>Номер: <b>${esc(ref)}</b></p>
        ${sent ? `<p class="muted">Ще ти се обадим на <b>${esc(fd.phone)}</b>, за да потвърдим, че моделът те чака.</p>`
          : `<p class="muted">Остава една стъпка – изпрати я, за да я получим:</p><div class="row-btns"><a class="btn btn--primary" href="${mailto(`Резервация ${num0}`, text)}">${icon("mail")} Изпрати по имейл</a><a class="btn btn--ghost" href="tel:${tel}">${icon("phone")} Обади се</a></div>`}</div>`;
    });
  }

  /* ---------- сравнение на размера ---------- */
  function openSize(p, otherSlug) {
    const pool = PRODUCTS.filter((x) => x.cat === "phones" && dims(x)).sort((a, b) => a.name.localeCompare(b.name));
    if (!dims(p)) return toast("Няма размери за този модел");
    let other = BY_SLUG.get(otherSlug) || phoneOf(myModel());
    if (other === p || (other && !dims(other))) other = null;
    let real = false;
    const big = innerWidth >= 900;
    const render = () => {
      const a = dims(p), b = other && dims(other);
      const s = real ? store.get("pxmm", 96 / 25.4) : Math.min(340 / Math.max(a.h, b?.h || 0), (Math.min(innerWidth - 80, 640) / 2.2) / Math.max(a.w, b?.w || 0));
      const W = Math.max(a.w, b?.w || 0) * s, H = Math.max(a.h, b?.h || 0) * s;
      const box = (d, cls, lbl) => `<div class="sz__ph ${cls}" style="width:${(d.w * s).toFixed(1)}px;height:${(d.h * s).toFixed(1)}px;border-radius:${(d.w * s * 0.13).toFixed(1)}px"><span>${esc(lbl)}</span></div>`;
      const diff = (x, y, more, less, u = "мм") => { const d = Math.round((x - y) * 10) / 10; return d === 0 ? "" : `${Math.abs(d).toLocaleString("bg-BG")} ${u} ${d > 0 ? more : less}`; };
      const lines = b ? [diff(a.h, b.h, "по-висок", "по-нисък"), diff(a.w, b.w, "по-широк", "по-тесен"), diff(a.t, b.t, "по-дебел", "по-тънък"), a.g && b.g ? diff(a.g, b.g, "по-тежък", "по-лек", "g") : ""].filter(Boolean) : [];
      $("#modalBox").innerHTML = `<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
        <div class="sz">
          <div><span class="eyebrow">Сравни размера</span><h2>Колко голям е наистина?</h2></div>
          <label class="field"><span>Сравни ${esc(p.name)} с</span><select class="select" id="szOther"><option value="">Избери телефон…</option>${pool.filter((x) => x !== p).map((x) => `<option value="${x.slug}" ${x === other ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
          <div class="sz__stage" style="width:${W.toFixed(1)}px;height:${H.toFixed(1)}px">${box(a, "sz__ph--a", p.name.replace(p.brand + " ", ""))}${b ? box(b, "sz__ph--b", other.name.replace(other.brand + " ", "")) : ""}</div>
          <p class="sz__nums"><b>${esc(p.name)}</b>: ${a.h} × ${a.w} × ${a.t} мм${a.g ? ` · ${a.g} g` : ""}${b ? `<br><b>${esc(other.name)}</b>: ${b.h} × ${b.w} × ${b.t} мм${b.g ? ` · ${b.g} g` : ""}` : ""}</p>
          ${lines.length ? `<p class="sz__diff">${esc(p.name.replace(p.brand + " ", ""))} е ${lines.join(", ")}.</p>` : ""}
          ${big ? `<div class="sz__real"><label class="check"><input type="checkbox" id="szReal" ${real ? "checked" : ""}><span>Реален размер на екрана – сложи телефона си до него</span></label>
            ${real ? `<div class="sz__cal"><span class="muted small">Калибриране: допри банкова карта до правоъгълника и мести плъзгача, докато съвпаднат.</span>
              <div class="sz__card" style="width:${(85.6 * s).toFixed(1)}px;height:${(53.98 * s).toFixed(1)}px">Банкова карта</div>
              <input type="range" id="szCal" min="2" max="8" step="0.01" value="${s}" aria-label="Мащаб"></div>` : ""}</div>`
            : `<p class="muted small">Контурите са в мащаб един спрямо друг. Реален размер може да видиш на компютър или таблет.</p>`}
        </div>`;
      $("#szOther").onchange = (e) => { other = BY_SLUG.get(e.target.value) || null; render(); };
      $("#szReal")?.addEventListener("change", (e) => { real = e.target.checked; render(); });
      $("#szCal")?.addEventListener("input", (e) => { store.set("pxmm", +e.target.value); render(); $("#szCal")?.focus(); });
    };
    openModal("", "modal__box--wide");
    render();
  }

  /* ---------- Моят телефон ---------- */
  function pageMyPhone() {
    const k = myModel(), name = MODEL_NAMES[k] || "";
    setTitle(name ? "Моят телефон – " + name : "Моят телефон");
    const row = k && plRowFor(k), ph = phoneOf(k);
    const acc = k ? PRODUCTS.filter((x) => x.cat === "accessories" && (x.compat || []).includes(k) && x.min != null) : [];
    const og = acc.filter((x) => x.brand === "OG Premium");
    const accList = [...og, ...diversify(acc.filter((x) => !og.includes(x)).sort((a, b) => accRank(a) - accRank(b)).slice(0, 60))].slice(0, 12);
    const COLS = window.REPAIR_COLS || [];
    view.innerHTML = `<section class="container page my">
      ${crumbs([["Моят телефон"]])}
      <div class="my-head">
        <div><span class="eyebrow">Моят телефон</span><h1>${name ? esc(name) : "Какъв телефон имаш?"}</h1>
        <p class="muted">Избери модела си веднъж – показваме калъфите, протекторите и цените за ремонт, които са само за него.</p></div>
        <div class="my-pick"><label class="lbl" for="myModel">${name ? "Смени модела" : "Твоят модел"}</label>${modelSelect("myModel", k)}
        ${!consent().prefs ? `<p class="small muted">За да го запомним и следващия път, разреши „Предпочитания“ в <button type="button" class="link-btn" data-consent>настройките за бисквитки</button>.</p>` : ""}</div>
      </div>
      ${k ? `<div class="my-tiles">
        <a class="my-tile" href="#/c/accessories?model=${encodeURIComponent(k)}">${icon("shield")}<b>Аксесоари</b><small>${ACC_READY ? plural(acc.length, "продукт", "продукта") + " за твоя модел" : "Калъфи, протектори, зарядни"}</small></a>
        <a class="my-tile" href="#/service#estimate">${icon("wrench")}<b>Ремонт</b><small>${row ? "Цени от ценоразписа по-долу" : "Цена след запитване"}</small></a>
        ${ph && dims(ph) ? `<button type="button" class="my-tile" data-size="${ph.slug}">${icon("swap")}<b>Сравни размера</b><small>С друг телефон, в реален мащаб</small></button>` : ""}
        <a class="my-tile" href="#/nameri">${icon("phone")}<b>Време за нов?</b><small>3 въпроса до най-подходящия</small></a>
      </div>
      ${row ? `<div class="pd-section"><div class="section__head"><div><span class="eyebrow">Сервиз</span><h2>Цени за ремонт на ${esc(plName(row))}</h2><p class="muted">Ориентировъчни диапазони с част и труд. Точната цена – след преглед, преди да започнем.</p></div></div>
        <div class="my-prices">${COLS.map((c, i) => `<a href="/servis/${esc(c.slug)}/" class="my-price"><span>${esc(c.repair)}</span><b>${esc(plCell(row.p[i]))}</b></a>`).join("")}</div></div>` : ""}
      ${ph ? `<div class="pd-section"><div class="section__head"><div><span class="eyebrow">Твоят модел в магазина</span><h2>${esc(ph.name)}</h2></div></div><div class="rail">${card(ph)}</div></div>` : ""}
      <div class="pd-section"><div class="section__head"><div><span class="eyebrow">Аксесоари</span><h2>За ${esc(name)}</h2></div>${acc.length ? `<a class="link" href="#/c/accessories?model=${encodeURIComponent(k)}">Всички ${acc.length} ${icon("arrow")}</a>` : ""}</div>
        ${!ACC_READY ? `<p class="muted page-loading">Зареждане…</p>` : accList.length ? `<div class="rail">${((cardModel = k), "")}${accList.map((x) => card(x)).join("")}${((cardModel = ""), "")}</div>` : `<p class="muted">Още нямаме аксесоари, в чието описание е посочен този модел. <a class="link" href="#/inquiries?topic=${encodeURIComponent("Аксесоари за " + name)}">Попитай ни</a> – често можем да поръчаме.</p>`}</div>` : ""}
    </section>`;
    $("#myModel").addEventListener("change", (e) => { setMyModel(e.target.value); pageMyPhone(); if (e.target.value) toast("Запомнихме твоя модел"); });
  }

  /* ---------- Намери телефон: 3 въпроса ---------- */
  const FINDER_Q = [
    { k: "need", t: "Кое е най-важно за теб?", o: [["camera", "Снимки и видео"], ["battery", "Батерия за цял ден и повече"], ["speed", "Бързина и игри"], ["value", "Просто да работи, на добра цена"]] },
    { k: "budget", t: "Какъв е бюджетът ти?", o: [["300", "До 300 €"], ["700", "От 300 до 700 €"], ["max", "Над 700 €"], ["any", "Без значение"]] },
    { k: "brand", t: "Предпочиташ ли марка?", o: [["any", "Без значение"], ["Apple", "Apple"], ["Samsung", "Samsung"], ["Xiaomi", "Xiaomi"], ["other", "Друга марка"]] },
  ];
  const FAST_RE = /A1[89]|A2\d|Snapdragon 8|Dimensity 9\d{3}|Exynos 2[4-9]\d{2}|Tensor G[4-9]|Kirin 9\d{3}/i;
  function finderPick(a) {
    const base = PRODUCTS.filter((p) => p.cat === "phones" && p.min != null && Object.keys(p.specs || {}).length >= 3);
    const okB = (p) => a.budget === "300" ? p.min <= 300 : a.budget === "700" ? p.min > 300 && p.min <= 700 : a.budget === "max" ? p.min > 700 : true;
    const okBr = (p) => a.brand === "any" ? true : a.brand === "other" ? !["Apple", "Samsung", "Xiaomi"].includes(p.brand) : p.brand === a.brand;
    let pool = base.filter((p) => okB(p) && okBr(p)), relaxed = "";
    if (pool.length < 3) { pool = base.filter(okB); relaxed = "brand"; }
    if (pool.length < 3) { pool = base.filter(okBr); relaxed = "budget"; }
    if (pool.length < 3) { pool = base; relaxed = "all"; }
    const f = (p) => ({ mp: Math.max(0, ...(String(p.specs["Основна камера"] || "").match(/\d+(?=\s*MP)/gi) || [0]).map(Number)), mah: num(p.specs["Батерия"]), fast: FAST_RE.test(p.specs["Процесор"] || "") ? 1 : 0, price: p.min });
    const F = new Map(pool.map((p) => [p, f(p)]));
    const rng = (k) => { const v = pool.map((p) => F.get(p)[k]); const lo = Math.min(...v), hi = Math.max(...v); return (x) => (hi > lo ? (x - lo) / (hi - lo) : 0.5); };
    const nMp = rng("mp"), nMah = rng("mah"), nPr = rng("price");
    const score = (p) => {
      const x = F.get(p);
      const s = a.need === "camera" ? 0.6 * nMp(x.mp) + 0.4 * nPr(x.price)
        : a.need === "battery" ? 0.8 * nMah(x.mah) + 0.2 * nPr(x.price)
        : a.need === "speed" ? 0.55 * x.fast + 0.45 * nPr(x.price)
        : 0.55 * (1 - nPr(x.price)) + 0.3 * nMah(x.mah) + 0.15 * (inStock(p) ? 1 : 0);
      return s + (inStock(p) ? 0.15 : 0) + (p.tags.new ? 0.05 : 0);
    };
    const out = [];
    for (const p of pool.slice().sort((x, y) => score(y) - score(x))) { if (!out.some((q) => q.name.replace(/\s+\d+\s*GB.*$/i, "") === p.name.replace(/\s+\d+\s*GB.*$/i, ""))) out.push(p); if (out.length === 3) break; }
    const why = (p) => {
      const x = F.get(p), sp = p.specs;
      const main = a.need === "camera" && x.mp ? `${x.mp} MP основна камера` : a.need === "battery" && x.mah ? `${x.mah} mAh батерия` : a.need === "speed" && sp["Процесор"] ? String(sp["Процесор"]).replace(/\s*\(.*$/, "") : a.need === "value" ? `от ${eur(p.min)}` : "";
      return [main, sp["Дисплей"] && `${shortSpec(sp["Дисплей"])} екран`, inStock(p) ? "в наличност" : stockTxt(p, {}).toLowerCase()].filter(Boolean).join(" · ");
    };
    return { list: out.map((p) => ({ p, why: why(p) })), relaxed };
  }
  function pageFinder() {
    setTitle("Намери своя телефон");
    const a = {};
    let step = 0;
    const draw = () => {
      if (step < FINDER_Q.length) {
        const q = FINDER_Q[step];
        view.innerHTML = `<section class="container page finder2">
          ${crumbs([["Намери телефон"]])}
          <div class="finder2__box">
            <div class="finder2__top"><span class="muted small">Въпрос ${step + 1} от ${FINDER_Q.length}</span>${step ? `<button type="button" class="link-btn" data-fback>${icon("chevL")} Назад</button>` : ""}</div>
            <div class="finder2__bar" aria-hidden="true">${FINDER_Q.map((_, i) => `<i class="${i <= step ? "on" : ""}"></i>`).join("")}</div>
            <h1>${esc(q.t)}</h1>
            <div class="finder2__opts" role="group" aria-label="${esc(q.t)}">${q.o.map(([v, t]) => `<button type="button" class="finder2__opt ${a[q.k] === v ? "on" : ""}" data-fopt="${esc(v)}">${esc(t)}<span>${icon("check")}</span></button>`).join("")}</div>
          </div></section>`;
        return;
      }
      const { list, relaxed } = finderPick(a);
      track("Намери телефон – резултат");
      view.innerHTML = `<section class="container page finder2">
        ${crumbs([["Намери телефон", "#/nameri"], ["Резултат"]])}
        <div class="section__head"><div><span class="eyebrow">Резултат</span><h1>${list.length} телефона за теб</h1>
          <p class="muted">${relaxed ? "Няма достатъчно модели точно по всички отговори, затова разширихме търсенето " + (relaxed === "brand" ? "към други марки." : relaxed === "budget" ? "извън бюджета." : "до целия каталог.") : "Подбрани по отговорите ти от моделите в магазина."}</p></div></div>
        <div class="finder2__res">${list.map(({ p, why }, i) => `<article class="fres">
          <span class="fres__n">${i + 1}</span>
          <a class="fres__img" href="#/p/${p.slug}">${imgTag(p.img, p.name)}</a>
          <div class="fres__txt"><a class="fres__name" href="#/p/${p.slug}">${esc(p.name)}</a><small>${esc(why)}</small>
            <div class="fres__acts">${dims(p) ? `<button type="button" class="link-btn" data-size="${p.slug}">${icon("swap")} Сравни размера</button>` : ""}<button type="button" class="link-btn" data-reserve="${p.slug}">${icon("pin")} Пробвай в магазина</button></div></div>
          <div class="fres__price">${priceHtml(p)}<a class="btn btn--primary btn--sm" href="#/p/${p.slug}">Виж</a></div>
        </article>`).join("")}</div>
        <div class="row-btns">${list.length > 1 ? `<button type="button" class="btn btn--ghost" data-fcmp>${icon("swap")} Сравни ги един до друг</button>` : ""}<button type="button" class="btn btn--ghost" data-frestart>Започни отначало</button></div>
      </section>`;
      view.querySelector("[data-fcmp]")?.addEventListener("click", () => { state.compare = list.map((x) => x.p.slug).slice(0, 4); saveState("compare"); setCount("#cmpCount", state.compare.length); go("#/compare"); });
    };
    view.onclick = (e) => {
      if (!parseRoute().parts[0]?.startsWith("nameri")) return;
      const o = e.target.closest("[data-fopt]");
      if (o) { a[FINDER_Q[step].k] = o.dataset.fopt; step++; draw(); window.scrollTo(0, 0); return; }
      if (e.target.closest("[data-fback]")) { step--; draw(); return; }
      if (e.target.closest("[data-frestart]")) { step = 0; Object.keys(a).forEach((k) => delete a[k]); draw(); }
    };
    draw();
  }

  /* ---------- „Снимай и виж цена“ в сервиза ---------- */
  function estimateSection() {
    const COLS = window.REPAIR_COLS || [];
    return `<div class="section" id="estimate">
      <div class="est">
        <div class="est__copy">
          <span class="eyebrow">Снимай и виж цена</span>
          <h2>Цена от ценоразписа – веднага</h2>
          <p class="muted">Напиши модела и избери какво не работи. Можеш да качиш и снимка – ${S.aiChat ? "AI асистентът ще посочи какво изглежда повредено, а" : ""} ние я получаваме заедно със запитването. Цената е винаги от нашия ценоразпис, а крайната – след преглед, преди да започнем.</p>
        </div>
        <form class="form-card est__form" id="estForm" autocomplete="off">
          <label class="field"><span>Модел</span><input class="input" id="estModel" list="estModels" placeholder="напр. iPhone 13 или Galaxy A56"></label>
          <datalist id="estModels">${PL_ALL().map((r) => `<option value="${esc(plName(r))}"></option>`).join("")}</datalist>
          <fieldset class="field"><legend>Какво не работи?</legend><div class="est__kinds">${COLS.map((c, i) => `<label class="chipc"><input type="checkbox" value="${i}"><span>${esc(c.name)}</span></label>`).join("")}</div></fieldset>
          <div class="est__photo">
            <label class="btn btn--ghost" for="estFile">${icon("camera")} Снимай или качи снимка</label>
            <input type="file" id="estFile" accept="image/*" capture="environment" class="sr-only">
            <img id="estPrev" alt="Твоята снимка" hidden>
            <p class="muted small" id="estAi">${S.aiChat ? "Снимката се изпраща за анализ към AI (Claude на Anthropic) и не се пази на сайта. Не снимай лични данни на екрана." : "Снимката отива при нас само ако изпратиш запитването."}</p>
          </div>
          <div class="est__res" id="estRes" aria-live="polite"></div>
        </form>
      </div>
    </div>`;
  }
  function initEstimate() {
    const form = $("#estForm"); if (!form) return;
    const COLS = window.REPAIR_COLS || [];
    const inp = $("#estModel"), res = $("#estRes");
    let photo = "", lastHtml = null;
    const my = plRowFor(myModel());
    if (my) inp.value = plName(my);
    const rowOf = (v) => { const n = norm(v).trim(); if (!n) return null; return PL_ALL().find((r) => norm(plName(r)) === n) || PL_ALL().find((r) => norm(plName(r)).includes(n) && n.length >= 4) || null; };
    const kinds = () => $$(".est__kinds input:checked", form).map((x) => +x.value);
    const draw = () => {
      const r = rowOf(inp.value), ks = kinds();
      const html = !ks.length && !r ? "" : `${ks.length ? `<ul class="est__list">${ks.map((i) => `<li><span>${esc(COLS[i].repair)}</span><b>${r ? esc(plCell(r.p[i])) : "избери модел"}</b></li>`).join("")}</ul>` : `<p class="muted small">Избери какво не работи.</p>`}
        ${inp.value.trim() && !r ? `<p class="muted small">Нямаме този модел в ценоразписа – изпрати запитване и ще ти кажем цената.</p>` : ""}
        ${ks.length || photo ? `<button type="button" class="btn btn--primary btn--block" id="estSend">${icon("mail")} Изпрати запитване за ремонт</button>` : ""}`;
      if (html !== lastHtml) res.innerHTML = lastHtml = html; // без излишно прерисуване – иначе бутонът се подменя по време на натискането
    };
    form.addEventListener("input", draw);
    form.addEventListener("change", draw);
    form.addEventListener("submit", (e) => e.preventDefault());
    draw();
    // смаляване на снимката до 1024 px (JPEG) в браузъра
    const shrink = (file) => new Promise((ok, bad) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1024 / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        ok(c.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = bad;
      img.src = URL.createObjectURL(file);
    });
    $("#estFile").addEventListener("change", async (e) => {
      const file = e.target.files[0]; if (!file) return;
      let url;
      try { url = await shrink(file); } catch { return toast("Не успяхме да отворим снимката"); }
      photo = url.split(",")[1];
      const pv = $("#estPrev"); pv.src = url; pv.hidden = false;
      const ai = $("#estAi");
      draw();
      if (!S.aiChat || !/^https?:$/.test(location.protocol)) return;
      ai.innerHTML = `<span class="spin"></span> Разглеждаме снимката…`;
      try {
        const r = await fetch("/api/estimate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: photo, model: inp.value.trim() }), signal: AbortSignal.timeout?.(45000) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || r.status);
        track("Оценка по снимка");
        if (!j.phone) { ai.textContent = "На снимката не виждаме телефон или таблет. Избери повредата ръчно."; return; }
        $$(".est__kinds input", form).forEach((x) => { if (j.damage.includes(+x.value)) x.checked = true; });
        ai.innerHTML = `<b>AI оценка:</b> ${esc(j.note || "")} ${j.damage.length ? "Отбелязахме повредата по-горе – провери я." : "Не виждаме ясна повреда – избери какво не работи."} <span class="muted">Крайната оценка е след преглед.</span>`;
        draw();
      } catch (err) {
        ai.textContent = String(err.message) === "rate_limited" ? "Твърде много снимки за кратко време – избери повредата ръчно." : "Не успяхме да разгледаме снимката – избери повредата ръчно. Снимката ще дойде при нас със запитването.";
      }
    });
    res.addEventListener("click", (e) => {
      if (!e.target.closest("#estSend")) return;
      const r = rowOf(inp.value), ks = kinds();
      const model = r ? plName(r) : inp.value.trim();
      const lines = ks.map((i) => `${COLS[i].repair}: ${r ? plCell(r.p[i]) : "?"}`);
      openModal(`<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
        <form class="checkout" id="estInq"><div><span class="eyebrow">Запитване за ремонт</span><h2>${esc(model || "Ремонт")}</h2>
          <p class="muted">${lines.length ? esc(lines.join(" · ")) : "По снимката"}${photo ? " · снимката е прикачена" : ""}</p></div>
          <div class="two"><label class="field"><span>Име *</span><input class="input" name="name" required autocomplete="name"></label>
          <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required pattern="\\+?[0-9 ]{6,}" title="Само цифри" autocomplete="tel"></label></div>
          <label class="field"><span>Нещо да добавиш? (по избор)</span><textarea class="input" name="msg" rows="2"></textarea></label>
          <label class="check check--consent"><input type="checkbox" required><span>Прочетох <a href="#/legal/privacy" target="_blank">информацията за личните данни</a>. *</span></label>
          <button class="btn btn--primary btn--lg btn--block" type="submit">Изпрати</button></form>`);
      $("#estInq").addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const fd = Object.fromEntries(new FormData(ev.target)), btn = ev.target.querySelector("[type=submit]");
        btn.disabled = true; btn.textContent = "Изпращане…";
        const n0 = refNo("R");
        const text = [`Запитване за ремонт № ${n0}`, `Модел: ${model || "-"}`, ...lines, photo ? "Има снимка" : false, fd.msg ? "" : false, fd.msg || false, "", `Име: ${fd.name}`, `Телефон: ${fd.phone}`].filter((x) => x !== false).join("\n");
        track("Запитване за ремонт");
        const sent = await sendToStore(`Ремонт ${n0}`, text, { type: "repair", title: `Ремонт: ${model || "по снимка"}`, device: model || "Телефон", customer: { name: fd.name, phone: fd.phone, email: "" } });
        const ref = typeof sent === "string" ? sent : n0;
        let photoOk = false;
        if (photo && typeof sent === "string") {
          try { const r2 = await fetch("/api/estimate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photo: true, ref, image: photo }) }); photoOk = r2.ok; } catch {}
        }
        $("#modalBox").innerHTML = `<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button><div class="success">
          <div class="success__check">${icon("check")}</div><h2>${sent ? "Запитването е изпратено" : "Запитването е готово"}</h2><p>Номер: <b>${esc(ref)}</b></p>
          ${sent ? `<p class="muted">Ще ти се обадим на <b>${esc(fd.phone)}</b>.${photo && !photoOk ? " Снимката не успя да се изпрати – покажи я в магазина." : ""}</p>${typeof sent === "string" ? `<a class="btn btn--ghost" href="${trackLink(ref, fd.phone)}">${icon("search")} Проследи статуса</a>` : ""}`
            : `<div class="row-btns"><a class="btn btn--primary" href="${mailto(`Ремонт ${n0}`, text)}">${icon("mail")} Изпрати по имейл</a><a class="btn btn--ghost" href="tel:${tel}">${icon("phone")} Обади се</a></div>`}</div>`;
      });
    });
  }

  // Въртяща се лента с логата (спира при посочване; без анимация при „намалено движение“)
  function logoMarquee(items, cls = "") {
    const one = items.map((x) => `<a class="mq__item" href="${esc(x.href)}" title="${esc(x.name)}">
      <span class="mq__logo"><img src="${esc(x.logo)}" alt="${esc(x.name)}" loading="lazy"></span>
      ${x.sub !== undefined ? `<span class="mq__txt"><b>${esc(x.name)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span>` : ""}</a>`).join("");
    return `<div class="mq ${cls}" style="--mq-dur:${Math.max(20, items.length * 4)}s"><div class="mq__track">${one}<div class="mq__dup" aria-hidden="true">${one.replace(/<a /g, '<a tabindex="-1" ')}</div></div></div>`;
  }

  // „Защо GDMobil“ – само проверими факти за магазина (без измислени числа и отзиви)
  function whyBlock() {
    const it = (ic, t, d, href) => `<a class="why__item" href="${href}"><span class="why__ic">${icon(ic)}</span><b>${t}</b><small>${d}</small></a>`;
    return `<section class="container section" aria-labelledby="whyH">
      <div class="section__head"><div><span class="eyebrow">Защо GDMobil</span><h2 id="whyH">Истински магазин, не само сайт</h2></div></div>
      <div class="why">
        ${it("store", "Магазин в Гоце Делчев", `Ела да видиш и пробваш на ${esc(S.address)}. Вземането от магазина е без такса.`, "#/contact")}
        ${it("wrench", "Сервиз на място", "Ремонтираме само след като потвърдиш цената и срока.", "#/service")}
        ${it("shield", "Гаранция и 14 дни за отказ", "Законова гаранция и право на връщане при покупка онлайн.", "#/legal/returns")}
        ${it("truck", "Еконт и Спиди", "До офис, автомат или адрес в цяла България, с наложен платеж.", "#/legal/delivery")}
      </div>
    </section>`;
  }

  function openWatch(p, v) {
    openModal(`<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
      <form class="review-form" id="watchForm">
        <h2>${icon("bell")} Кажи ми при намаление</h2>
        <p class="muted">${esc(p.name)}${varLabel(v) ? ` <small>(${esc(varLabel(v))})</small>` : ""} – сега <b>${eur(v.price, true)}</b>. Ще ти пишем, когато цената падне.</p>
        <label class="field"><span>Имейл *</span><input class="input" type="email" name="email" required autocomplete="email" placeholder="твоят@имейл.bg"></label>
        <label class="check check--consent"><input type="checkbox" name="ok" required><span>Съгласен/на съм GDMobil да ми изпрати имейл при намаление на този продукт. Имейлът се изтрива след известието. <a href="#/legal/privacy" target="_blank">Поверителност</a></span></label>
        <button class="btn btn--primary btn--block" type="submit">Следи цената</button>
        <p class="muted small rev-msg" aria-live="polite"></p>
      </form>`);
    $("#watchForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = e.target, btn = f.querySelector("[type=submit]");
      btn.disabled = true;
      let ok = false;
      try {
        const r = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "watch", email: f.email.value.trim(), consent: f.ok.checked, slug: p.slug, id: String(v.id), name: p.name, variant: varLabel(v), price: v.price }) });
        ok = r.ok;
      } catch {}
      if (!ok) { btn.disabled = false; f.querySelector(".rev-msg").textContent = "Не успяхме да запишем имейла. Опитай отново след малко."; return; }
      track("Следене на цена");
      store.set("watch", [...new Set([...store.get("watch", []), p.slug])].slice(-50));
      $("#pdWatch") && ($("#pdWatch").innerHTML = `${icon("bell")} Следиш цената`);
      $("#modalBox").innerHTML = `<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
        <div class="success"><div class="success__check">${icon("check")}</div><h2>Готово!</h2>
        <p class="muted">Ще ти пишем на <b>${esc(f.email.value.trim())}</b>, когато ${esc(p.name)} поевтинее.</p>
        <button class="btn btn--primary" data-close>Затвори</button></div>`;
    });
  }

  function newsletterBlock() {
    const done = store.get("newsletter", false);
    return `<section class="container section">
      <div class="news">
        <div class="news__copy">
          <span class="eyebrow eyebrow--dark">Бюлетин GDMobil</span>
          <h2>Научавай първи за новите модели и офертите.</h2>
          <p>Само полезни новини от магазина – без спам. Можеш да се отпишеш по всяко време.</p>
          <div class="news__follow"><small>Последвай ни</small>${socialButtons()}</div>
        </div>
        ${done ? `<div class="news__done">${icon("check")}<b>Вече си абониран.</b><span>Благодарим!</span></div>` : newsForm("news__form")}
      </div>
    </section>`;
  }
  const newsForm = (cls) => `<form class="news-form ${cls}" novalidate>
      <label class="news-form__row"><span class="sr">Имейл</span>
        <input class="input" type="email" name="email" required placeholder="твоят@имейл.bg" autocomplete="email">
        <button class="btn btn--ember" type="submit">Абонирай ме</button></label>
      <label class="check check--consent"><input type="checkbox" name="ok" required><span>Съгласен/на съм да получавам новини и оферти от GDMobil. <a href="#/legal/privacy">Поверителност</a></span></label>
      <p class="news-form__msg" aria-live="polite"></p>
    </form>`;

  async function submitNewsletter(form) {
    const email = form.email.value.trim(), msg = form.querySelector(".news-form__msg");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = "Въведи валиден имейл адрес."; form.email.focus(); return; }
    if (!form.ok.checked) { msg.textContent = "Моля, потвърди съгласието си."; return; }
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true;
    const text = `Моля, абонирайте ме за бюлетина на GDMobil.\nИмейл: ${email}\nСъгласие: да (${new Date().toLocaleString("bg-BG")})`;
    track("Абонамент за бюлетин");
    const sent = await sendToStore("Абонамент за бюлетин", text, { type: "newsletter", email, consent: true });
    store.set("newsletter", true);
    form.outerHTML = sent
      ? `<div class="news__done">${icon("check")}<b>Готово – абониран си!</b><span>Ще получаваш новините на ${esc(email)}.</span></div>`
      : `<div class="news__done">${icon("mail")}<b>Остава една стъпка</b><span>Изпрати потвърждението до магазина:</span>
          <a class="btn btn--ember btn--sm" href="${mailto("Абонамент за бюлетин", text)}">Изпрати потвърждение</a></div>`;
  }

  function shareMenu(p, anchor) {
    const url = location.href, text = `${p.name} – GDMobil`;
    const enc = encodeURIComponent;
    const items = [
      ["facebook", "Facebook", `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}`],
      ["messenger", "Messenger", `fb-messenger://share/?link=${enc(url)}`],
      ["viber", "Viber", `viber://forward?text=${enc(text + " " + url)}`],
      ["whatsapp", "WhatsApp", `https://wa.me/?text=${enc(text + " " + url)}`],
    ];
    $(".share-pop")?.remove();
    anchor.insertAdjacentHTML("afterend", `<div class="share-pop" role="menu">
      ${navigator.share ? `<button role="menuitem" data-native>${icon("share")} Сподели…</button>` : ""}
      ${items.map(([k, n, u]) => `<a role="menuitem" href="${u}" target="_blank" rel="noopener">${socIcon(k)} ${n}</a>`).join("")}
      <button role="menuitem" data-copy>${socIcon("link")} Копирай линка</button></div>`);
    const pop = $(".share-pop");
    pop.addEventListener("click", (e) => {
      if (e.target.closest("[data-native]")) navigator.share({ title: p.name, text, url }).catch(() => {});
      if (e.target.closest("[data-copy]")) navigator.clipboard?.writeText(url).then(() => toast("🔗 Линкът е копиран"), () => toast(url));
      pop.remove();
    });
    setTimeout(() => document.addEventListener("click", function off(e) { if (!e.target.closest(".share-pop")) { pop.remove(); document.removeEventListener("click", off); } }), 0);
  }

  /* ================= ЧАТ АСИСТЕНТ ================= */
  function initChat() {
    document.body.insertAdjacentHTML("beforeend", `
      <button class="chat-fab" id="chatFab" aria-label="Отвори чат с асистента" title="Помощ – чат с асистента" aria-expanded="false">
        <svg class="ic" viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01" stroke-width="2.6"/></svg>
        <span>Помощ</span></button>
      <section class="chat" id="chat" aria-label="Асистент GDMobil" hidden>
        <header class="chat__head">
          <span class="chat__ava">GD</span>
          <span><b>Асистент GDMobil</b><small><i class="dot dot--on"></i>Отговаря веднага · ${esc(S.phone)}</small></span>
          <button class="icon-btn" id="chatClose" aria-label="Затвори чата">${icon("close")}</button>
        </header>
        <div class="chat__log" id="chatLog" aria-live="polite"></div>
        <div class="chat__chips" id="chatChips"></div>
        <form class="chat__form" id="chatForm" autocomplete="off">
          <input class="input" id="chatInput" placeholder="Напиши въпрос…" aria-label="Въпрос към асистента" maxlength="300">
          <button class="icon-btn" type="submit" aria-label="Изпрати"><svg viewBox="0 0 24 24"><path d="M4 12 20 4l-6 16-3-7z"/></svg></button>
        </form>
        <p class="chat__note">Асистентът работи във вашия браузър – въпросите не се изпращат никъде. За поръчки и сложни въпроси ще ви свърже с човек.</p>
      </section>`);
    const chatNew = (on) => {
      $("#chatFab")?.classList.toggle("has-new", on); $("#chatBtn")?.classList.toggle("has-new", on);
      const d = $("#tabChat .tabbar__dot"); if (d) d.hidden = !on;
    };
    const fab = $("#chatFab"), box = $("#chat"), log = $("#chatLog"), chipsEl = $("#chatChips"), inp = $("#chatInput");
    let started = false, misses = 0, lastQ = "";
    // --- разговор с колега (отговорите идват от Telegram бота на магазина) ---
    let liveOn = false, liveMode = false, pollT = 0;
    const LKEY = "gdm_live";
    const lget = () => { try { return JSON.parse(localStorage.getItem(LKEY)) || {}; } catch { return {}; } };
    const lset = (v) => { try { localStorage.setItem(LKEY, JSON.stringify({ ...lget(), ...v })); } catch {} };
    const liveFresh = () => { const L = lget(); return L.cid && Date.now() - (L.at || 0) < 3 * 864e5; };
    const START = ["Работно време", "Доставка и плащане", "Цена на ремонт", "Търся телефон", "Гаранция и връщане", "Говори с човек"];

    const scroll = () => (log.scrollTop = log.scrollHeight);
    const say = (html, who = "bot") => { log.insertAdjacentHTML("beforeend", `<div class="msg msg--${who}">${html}</div>`); scroll(); };
    const chips = (list) => (chipsEl.innerHTML = list.map((c) => `<button type="button" class="chip">${esc(c)}</button>`).join(""));
    const typing = (fn) => {
      log.insertAdjacentHTML("beforeend", `<div class="msg msg--bot msg--typing"><i></i><i></i><i></i></div>`); scroll();
      setTimeout(() => { $(".msg--typing", log)?.remove(); fn(); }, 450 + Math.random() * 350);
    };
    const human = () => `<div class="msg__acts">
        ${liveOn && !liveMode ? `<button type="button" class="btn btn--sm btn--primary" data-live>💬 Пиши на колега тук</button>` : ""}
        <a class="btn btn--sm ${liveOn ? "btn--ghost" : "btn--primary"}" href="tel:${tel}">${icon("phone")} Обади се</a>
        ${chatBtns(lastQ)}
        ${S.social.messenger ? `<a class="btn btn--sm btn--ghost" href="${esc(S.social.messenger)}" target="_blank" rel="noopener">${socIcon("messenger")} Messenger</a>` : ""}
        <a class="btn btn--sm btn--ghost" href="#/inquiries?topic=${encodeURIComponent("Въпрос от чата")}&msg=${encodeURIComponent(lastQ)}" data-chat-close>${icon("mail")} Изпрати въпроса</a>
      </div>`;
    const link = (href, text) => `<a class="msg__link" href="${href}" data-chat-close>${text} →</a>`;

    const A = {
      greet: () => `Здравей! 👋 Аз съм асистентът на GDMobil. Мога да помогна с цени на телефони и аксесоари, ремонти, доставка, плащане и гаранция. Какво те интересува?`,
      hours: () => `🕘 <b>Работно време</b><br>${S.hours.map(([d, h]) => `${esc(d)}: <b>${esc(h)}</b>`).join("<br>")}<br><br>${todayText()}<br>📍 ${esc(S.address)}`,
      address: () => `📍 Магазинът и сервизът са на <b>${esc(S.address)}</b>.<br><a class="msg__link" href="${esc(S.maps)}" target="_blank" rel="noopener">Упътване в Google Maps →</a><br>${todayText()}`,
      delivery: () => `🚚 <b>Доставка</b><br>• Вземане от магазина – <b>без такса</b>, след потвърждение, че конфигурацията е готова.<br>• <b>Еконт или Спиди</b> до офис или адрес в България – таксата и срокът се потвърждават от магазина преди изпращане.<br>${link("#/legal/delivery", "Доставка и плащане")}`,
      payment: () => `💳 <b>Плащане</b><br>• В магазина – при вземане на място.<br>• <b>Наложен платеж</b> – при доставка с куриер.<br>Не се изисква предплащане за непотвърдена заявка. За други въпроси – попитай колегите ни.${human()}`,
      returns: () => `↩️ <b>Връщане и гаранция</b><br>• При покупка онлайн имаш <b>14 дни</b> за отказ без причина.<br>• За новите стоки важи минимум <b>2 години законова гаранция</b>.<br>• Рекламации: ${esc(S.email)} или в магазина.<br>${link("#/legal/returns", "Гаранция и връщане")}`,
      order: () => `📦 След заявка получаваш <b>номер на заявката</b>. Магазинът потвърждава наличността, сумата и срока по телефона или имейла, а при изпращане – номер на товарителница.<br>Статуса на поръчка или ремонт виждаш в <a href="#/track">Проследяване</a> – с номера и последните 4 цифри от телефона. Ако имаш въпрос:${human()}`,
      human: () => `Разбира се – ето как да говориш с колега от GDMobil:<br>${todayText()}${human()}`,
      promo: () => `🔥 Новите модели са с етикет „Ново“, а намаленията – с „-%“. ${link("#/c/phones?tag=new", "Нови телефони")}${PRODUCTS.some((p) => p.tags.sale) ? link("#/c/all?tag=sale", "Намалени продукти") : ""}<br>Абонирай се за бюлетина най-долу на началната страница, за да научаваш първи.`,
      thanks: () => `Моля! 😊 Ако имаш още въпроси – тук съм.`,
    };
    const REPAIR_MAP = [
      [/дисплей|екран|тъч|счупен[оа]? стъкло|пукна|счупих|пукнат/, 0], [/батери|издържа|изтощава|бързо пада|гасне|изключва/, 1],
      [/букса|зарежда|порт|кабел не|не зарежд/, 2], [/заден|гръб|капак|гърба/, 3], [/камер|говорител|микрофон|не се чува|звук|слушалка/, 4],
      [/бутон|лент/, 5], [/софтуер|обнов|прехвърл|данни|забрав|парола|заключ|вирус|бавен/, 6], [/не се включва|платка|мокр|вода|падна в/, 7],
    ];
    const INTENTS = [
      [/^(здрав|здрасти|здр|добър ден|добро утро|добър вечер|hello|hi|hey|хей|ехо)/, "greet"],
      [/благодар|мерси|thanks|супер|чудесно/, "thanks"],

      [/работно време|работите|работи ли|кога (отваря|затваря|сте)|отворено|затворено|до колко|от колко|събота|неделя|празни/, "hours"],
      [/адрес|къде (сте|се намира|е магазин)|локаци|упътван|карта|как да стигна/, "address"],
      [/доставк|еконт|спиди|куриер|изпращ|до офис|до адрес|пратк|кога ще получ/, "delivery"],
      [/плащ|наложен|карт[аи]|изплащ|лизинг|кредит|вноски|банков|кеш|в брой/, "payment"],
      [/връщ|върн|отказ|рекламац|гаранц|замян|замен|дефект|повреден/, "returns"],
      [/поръчк|заявк|статус|потвърж|номер на/, "order"],
      [/човек|оператор|консултант|служител|колега|обад|звънн|говоря с|свърж|контакт|имейл|месинджър|messenger|viber|вайбър|телефон за връзка|вашия телефон|номер за връзка/, "human"],
      [/промо|оферт|намал|отстъпк|бюлетин|абонам|ново|нови модели/, "promo"],
    ];
    const STOP = new Set("колко струва струват цена цената цени имате ли има търся искам трябва ми кажи моля за на по от в с и е ли какво какъв каква до най нов нова нови нъв евтин евтино скъп телефон телефона модел модела купя купувам наличност налично".split(" "));

    function productAnswer(text) {
      const toks = tokens(text).filter((t) => !STOP.has(t) && t.length > 1);
      if (!toks.length) return null;
      let res = PRODUCTS.filter((p) => p.min != null && matches(p, toks));
      if (!res.length && toks.length > 1) res = PRODUCTS.filter((p) => p.min != null && matches(p, toks.slice(0, -1)));
      if (!res.length) return null;
      res.sort((a, b) => (a.cat === "accessories") - (b.cat === "accessories") || (featuredRank.get(a) ?? 99) - (featuredRank.get(b) ?? 99) || b.min - a.min);
      const top = res.slice(0, 3);
      return `Ето какво намерих${res.length > 3 ? ` (${res.length} резултата)` : ""}:
        <div class="msg__prods">${top.map((p) => `<a class="msg__prod" href="#/p/${p.slug}" data-chat-close>${imgTag(p.img, "")}<span><b>${esc(p.name)}</b><small>${p.variants.length > 1 ? "от " : ""}${eur(p.min)} · ${p.tags.new ? "Ново · " : ""}В наличност</small></span></a>`).join("")}</div>
        ${res.length > 3 ? link(`#/c/all?q=${encodeURIComponent(toks.join(" "))}`, "Виж всички резултати") : ""}`;
    }

    function answer(raw) {
      const t = raw.toLowerCase().replace(/ё/g, "е");
      const rep = /ремонт|сервиз|смяна|смени|поправ/.test(t) || (REPAIR_MAP.some(([re]) => re.test(t)) && /счуп|пукн|не работ|не заре|сменя|поправ|ремонт|издържа|изтощава|гасне|изключва/.test(t));
      if (rep || /не се включва|мокр|падна в вода/.test(t)) {
        const hit = REPAIR_MAP.find(([re]) => re.test(t));
        if (hit) {
          const r = window.REPAIRS[hit[1]];
          return { html: `🔧 <b>${esc(r.title)}</b> – ориентировъчно <b>${esc(r.price)}</b>.<br>${esc(r.text)} Точната цена зависи от модела и частта и се уточнява след преглед – ремонтираме едва след като я потвърдиш.<div class="msg__acts"><a class="btn btn--sm btn--primary" href="#/service?repair=${encodeURIComponent(r.title)}&msg=${encodeURIComponent(raw)}#form" data-chat-close>Поискай оферта</a><a class="btn btn--sm btn--ghost" href="tel:${tel}">${icon("phone")} Обади се</a></div>`, chips: ["Колко време отнема?", "Работно време", "Говори с човек"] };
        }
        return { html: `🔧 <b>Цени на ремонти (ориентировъчно)</b><br>${window.REPAIRS.map((r) => `${esc(r.title)}: <b>${esc(r.price)}</b>`).join("<br>")}<br>${link("#/service", "Сервиз и запитване за ремонт")}`, chips: ["Смяна на дисплей", "Смяна на батерия", "Говори с човек"] };
      }
      if (/колко време|срок/.test(t) && /ремонт|отнема/.test(t)) return { html: `⏱ Срокът зависи от диагностиката, наличността на части и сложността на ремонта – уточняваме го заедно с офертата.${human()}` };
      for (const [re, k] of INTENTS) {
        if (re.test(t)) return { html: A[k](), chips: k === "greet" ? START : k === "human" ? ["Работно време", "Адрес на магазина"] : undefined };
      }
      const pa = productAnswer(raw);
      if (pa) return { html: pa, chips: ["Доставка и плащане", "Аксесоари за моя модел", "Говори с човек"] };
      if (/търся|искам|препоръч|какъв телефон|кой телефон|до \d+/.test(t)) {
        return { html: `С удоволствие! Напиши марка или модел (напр. „iPhone 17“, „Galaxy S26“, „Redmi Note 15“) или разгледай: ${link("#/c/phones?tag=new", "Нови телефони")} ${link("#/c/phones?sort=asc", "Телефони по цена")}`, chips: ["iPhone 17 Pro", "Galaxy S26", "Redmi Note 15", "Xiaomi 17"] };
      }
      misses++;
      return {
        html: misses > 1
          ? `Съжалявам, не мога да отговоря точно на това. Нека те свържа с колега – ще получиш отговор от човек:${human()}`
          : `Не съм сигурен, че разбрах. 🤔 Мога да помогна с: цени на телефони и аксесоари, ремонти, доставка, плащане, гаранция и работно време. Или да те свържа с човек.${human()}`,
        chips: START,
      };
    }

    // --- AI асистент (Claude през /api/chat); при липса – готовите отговори по-долу
    let aiOn = !!S.aiChat && /^https?:$/.test(location.protocol);
    const aiHistory = [];
    const mdLite = (t) => esc(t)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/\[([^\]]{1,80})\]\((#\/[\w\/?=&%-]*)\)/g, '<a class="msg__link" href="$2" data-chat-close>$1</a>')
      .replace(/\n/g, "<br>");
    function productMatches(text) {
      const toks = tokens(text).filter((t) => !STOP.has(t) && t.length > 1);
      if (!toks.length) return [];
      let res = PRODUCTS.filter((p) => p.min != null && matches(p, toks));
      if (!res.length && toks.length > 1) res = PRODUCTS.filter((p) => p.min != null && matches(p, toks.slice(0, -1)));
      return res.sort((a, b) => (a.cat === "accessories") - (b.cat === "accessories") || (featuredRank.get(a) ?? 99) - (featuredRank.get(b) ?? 99) || b.min - a.min).slice(0, 6);
    }
    async function aiAnswer(q) {
      if (!aiOn) return null;
      const found = productMatches(q);
      aiHistory.push({ role: "user", text: q });
      try {
        const r = await fetch("/api/chat", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messages: aiHistory.slice(-8),
            products: found.map((p) => ({ name: p.name, priceFrom: p.min, url: `#/p/${p.slug}`, category: CAT_NAMES[p.cat], labels: [p.tags.new && "Ново", p.tags.sale && `-${p.disc}%`, p.tags.hot && "Хит"].filter(Boolean).join(", ") })),
          }),
          signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined,
        });
        if (r.status === 503 || r.status === 404) { aiOn = false; aiHistory.pop(); return null; }
        if (!r.ok) { aiHistory.pop(); return null; }
        const d = await r.json();
        aiHistory.push({ role: "assistant", text: d.text });
        track("Чат – AI отговор");
        const cards = found.length && /цен|струва|имате|търся|искам|модел|калъф|протектор|зарядно|слушалк|телефон|iphone|galaxy|redmi|pixel|xiaomi|samsung/i.test(q)
          ? `<div class="msg__prods">${found.slice(0, 3).map((p) => `<a class="msg__prod" href="#/p/${p.slug}" data-chat-close>${imgTag(p.img, "")}<span><b>${esc(p.name)}</b><small>${p.variants.length > 1 ? "от " : ""}${eur(p.min)}</small></span></a>`).join("")}</div>` : "";
        if (d.human) track("Чат – към човек");
        return { html: mdLite(d.text) + cards + (d.human ? human() : ""), chips: d.human ? ["Работно време", "Адрес на магазина"] : undefined };
      } catch { aiHistory.pop(); return null; }
    }

    const staffSay = (t) => say(`<b class="msg__who">Колега от GDMobil</b>${esc(t).replace(/\n/g, "<br>")}`, "bot msg--staff");
    function liveNote() {
      $(".chat__note").textContent = "Съобщенията отиват при колегите в магазина и се пазят до 30 дни. Не пиши ЕГН, пароли или данни от карти.";
      $(".chat__head small").innerHTML = liveMode ? `<i class="dot dot--on"></i>Пишеш с колега · ${esc(S.phone)}` : `<i class="dot dot--on"></i>${aiOn ? "AI асистент" : "Отговаря веднага"} · ${esc(S.phone)}`;
    }
    async function poll(showAll) {
      clearTimeout(pollT);
      if (!liveFresh()) return;
      const L = lget();
      try {
        const d = await fetch("/api/chat?live=" + L.cid, { cache: "no-store" }).then((r) => r.json());
        const msgs = d.msgs || [];
        if (showAll) msgs.forEach((m) => (m.who === "s" ? staffSay(m.text) : say(esc(m.text), "me")));
        else msgs.forEach((m, i) => { if (m.who === "s" && i >= (L.seen || 0)) { if (started) staffSay(m.text); if (box.hidden) chatNew(true); } });
        if (started || showAll) lset({ seen: msgs.length });
      } catch {}
      pollT = setTimeout(() => poll(), !box.hidden && liveMode ? 8000 : 30000);
    }
    function startLive() {
      if (!lget().cid) lset({ cid: Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join(""), seen: 0 });
      lset({ at: Date.now() });
      liveMode = true; liveNote();
      say("Напиши въпроса си – колега от магазина ще отговори тук (в работно време обикновено до няколко минути). Ако затвориш страницата, отговорът ще те чака в чата. Можеш да оставиш и телефон за обратно обаждане.");
      chips(["Върни се към асистента"]);
      track("Чат – към колега");
      poll();
    }
    async function sendLive(text) {
      const L = lget();
      lset({ at: Date.now() });
      try {
        const r = await fetch("/api/chat?live=1", { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ cid: L.cid, text, history: aiHistory.slice(-6), page: location.hash.slice(0, 120) }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error);
        lset({ seen: Math.max(lget().seen || 0, d.n || 0) });
        if (d.n === 1) say("✓ Изпратено. Колега ще отговори тук.");
        poll();
      } catch {
        liveMode = false; liveNote();
        say(`Съобщението не можа да бъде изпратено. Свържи се с нас директно:${human()}`);
      }
    }
    if (/^https?:$/.test(location.protocol)) {
      fetch("/api/chat?livecheck=1").then((r) => r.json()).then((d) => { liveOn = !!d.on; if (liveOn && liveFresh()) poll(); }).catch(() => {});
    }

    const CHIP_Q = { "Търся телефон": "търся телефон", "Аксесоари за моя модел": "калъф", "Цена на ремонт": "цени на ремонти", "Говори с човек": "искам да говоря с човек", "Гаранция и връщане": "гаранция и връщане", "Доставка и плащане": "__delivery_payment", "Адрес на магазина": "адрес", "Колко време отнема?": "колко време отнема ремонтът" };
    const ask = (shown, internal) => {
      shown = shown.trim();
      if (!shown) return;
      lastQ = shown;
      if (shown === "Върни се към асистента") {
        liveMode = false; liveNote();
        say("Добре – отново отговаря асистентът. Ако колегата отговори, съобщението пак ще се появи тук.");
        chips(START); return;
      }
      say(esc(shown), "me");
      chipsEl.innerHTML = "";
      if (liveMode && !internal) { sendLive(shown); chips(["Върни се към асистента"]); return; }
      if (!internal && aiOn) {
        log.insertAdjacentHTML("beforeend", `<div class="msg msg--bot msg--typing"><i></i><i></i><i></i></div>`); scroll();
        aiAnswer(shown).then((r) => {
          $(".msg--typing", log)?.remove();
          r = r || answer(shown);
          say(r.html);
          chips(r.chips || ["Говори с човек", "Работно време", "Търся телефон"]);
        });
        return;
      }
      typing(() => {
        if (internal === "__delivery_payment") { say(A.delivery()); say(A.payment()); chips(START); return; }
        const r = answer(internal || shown);
        say(r.html);
        chips(r.chips || ["Говори с човек", "Работно време", "Търся телефон"]);
      });
    };
    chipsEl.addEventListener("click", (e) => { const c = e.target.closest(".chip"); if (c) ask(c.textContent, CHIP_Q[c.textContent]); });

    if (aiOn) {
      $(".chat__note").textContent = "Отговаря AI асистент (Claude на Anthropic) – въпросите се изпращат към него само за отговор. Не пиши лични данни. За поръчки и сложни въпроси ще те свърже с човек.";
      $(".chat__head small").innerHTML = `<i class="dot dot--on"></i>AI асистент · ${esc(S.phone)}`;
    }
    const open = () => {
      track("Чат – отворен");
      box.hidden = false; fab.setAttribute("aria-expanded", "true"); document.body.classList.add("chat-open");
      chatNew(false);
      if (!started) {
        started = true;
        if (liveOn && liveFresh()) { // продължаване на разговора с колега
          liveMode = true; liveNote();
          say("Разговор с колега от GDMobil:"); poll(true).then(() => chips(["Върни се към асистента"]));
        } else typing(() => { say(A.greet()); chips(START); });
      } else if (liveMode) poll();
      setTimeout(() => inp.focus({ preventScroll: true }), 100);
    };
    const close = () => { box.hidden = true; fab.setAttribute("aria-expanded", "false"); document.body.classList.remove("chat-open"); };
    window.__openChat = open;
    fab.addEventListener("click", () => (box.hidden ? open() : close()));
    $("#chatClose").addEventListener("click", () => { close(); fab.focus(); });
    $("#chatForm").addEventListener("submit", (e) => { e.preventDefault(); const q = inp.value; inp.value = ""; ask(q); });
    box.addEventListener("click", (e) => {
      if (e.target.closest("[data-live]")) { e.target.closest("[data-live]").remove(); startLive(); return; }
      if (e.target.closest("[data-chat-close]") && innerWidth < 761) close();
    });
    box.addEventListener("keydown", (e) => { if (e.key === "Escape") { close(); fab.focus(); } });
  }

  /* ================= ЗАПИТВАНИЯ ================= */
  function pageInquiries(q) {
    setTitle("Запитвания за продукти");
    view.innerHTML = `<section class="container page">
      ${crumbs([["Запитвания"]])}
      <div class="svc-grid">
        <div>
          <h1>Запитвания за продукти</h1>
          <p class="muted">Попитай за цена, наличност или съвместимост на аксесоар.</p>
          <a class="link" href="#/service">Към сервиза и ремонтите →</a>
          <div class="info-cards">
            <div class="info-card">${icon("phone")}<div><b>Отговор по телефона</b><p class="muted">Остави актуален телефон за връзка. Можеш да добавиш и имейл, ако предпочиташ писмен отговор.</p></div></div>
            <div class="info-card">${icon("shield")}<div><b>Без ангажимент</b><p class="muted">Запитването не е поръчка и не те обвързва с покупка. Не изпращай пароли, PIN кодове или банкови данни.</p></div></div>
          </div>
        </div>
        <div>${inquiryForm("inquiry", q.get("topic") || "", q.get("msg") || "")}</div>
      </div>
    </section>`;
  }

  function inquiryForm(kind, topic = "", msg = "") {
    const svc = kind === "service";
    const guessDevice = /ipad|tab|таблет/i.test(topic) ? "Таблет" : /tapo|камер/i.test(topic) ? "Камера" : topic ? "Телефон" : "";
    return `<form class="form-card" id="inqForm">
      <h2>${svc ? "Запитване за ремонт" : "Изпрати запитване"}</h2>
      <p class="muted small">${svc ? "Можеш да въведеш устройството и да опишеш проблема директно." : "Избери устройство и опиши какво те интересува. Ако идваш от продуктовия каталог, избраният модел е попълнен автоматично."}</p>
      <div class="two">
        <label class="field"><span>Твоето име *</span><input class="input" name="name" required autocomplete="name"></label>
        <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required pattern="\\+?[0-9 ]{6,}" title="Само цифри, напр. 0888 123 456" autocomplete="tel"></label>
      </div>
      <label class="field"><span>Имейл (по избор)</span><input class="input" name="email" type="email" autocomplete="email"></label>
      <div class="two">
        <label class="field"><span>Вид запитване *</span><select class="select" name="type" required>
          ${["Ремонт", "Диагностика", "Въпрос за цена или части", "Друго запитване"].map((t) => `<option ${(!svc && t === "Въпрос за цена или части") ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        <label class="field"><span>Устройство *</span><select class="select" name="device" required>
          <option value="">Избери устройство</option>${["Телефон", "Таблет", "Аксесоар", "Друго"].map((t) => `<option ${t === guessDevice ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      </div>
      <label class="field"><span>${svc ? "Марка и модел" : "Продукт / тема"} *</span><input class="input" name="model" required value="${esc(topic)}"></label>
      <label class="field"><span>${svc ? "Какъв е проблемът?" : "Как можем да помогнем?"} *</span><textarea class="input" name="msg" rows="4" required>${esc(msg)}</textarea></label>
      ${svc ? `<label class="field"><span>Как ще предадеш устройството?</span><select class="select" name="handover">
        <option>Ще го донеса в магазина</option><option>Искам да уговорим изпращане с куриер</option><option>Още не знам</option></select></label>` : ""}
      <label class="check check--consent"><input type="checkbox" required><span>Прочетох <a href="#/legal/privacy" target="_blank">информацията за личните данни</a> и разбирам, че посочените данни ще бъдат използвани за отговор на запитването. *</span></label>
      <button class="btn btn--primary btn--block" type="submit">Изпрати запитване</button>
      <p class="muted small">След успешно изпращане ще получиш номер на запитването.</p>
    </form>`;
  }

  async function submitInquiry(form) {
    const fd = Object.fromEntries(new FormData(form));
    const num = refNo("Z");
    const text = [`Запитване № ${num}`, `Вид: ${fd.type}`, `Устройство: ${fd.device}`, `Модел / тема: ${fd.model}`, fd.handover ? `Предаване: ${fd.handover}` : false, "", fd.msg, "",
      `Име: ${fd.name}`, `Телефон: ${fd.phone}`, fd.email ? `Имейл: ${fd.email}` : false].filter((x) => x !== false).join("\n");
    const btn = form.querySelector("[type=submit]");
    btn.disabled = true; btn.textContent = "Изпращане…";
    track(fd.type === "Ремонт" ? "Запитване за ремонт" : "Запитване");
    const isRepair = ["Ремонт", "Диагностика"].includes(fd.type);
    const sent = await sendToStore(`Запитване ${num} – ${fd.type}`, text, {
      type: isRepair ? "repair" : "inquiry", ref: num.replace(/^Z-/, isRepair ? "R-" : "Z-"), title: `${fd.type}: ${fd.model}`,
      device: `${fd.device} – ${fd.model}`, customer: { name: fd.name, phone: fd.phone, email: fd.email || "" } });
    const ref = typeof sent === "string" ? sent : num;
    form.outerHTML = `<div class="form-card success">
      <div class="success__check">${icon("check")}</div>
      <h2>${sent ? "Запитването е изпратено" : "Запитването е готово"}</h2>
      <p>Номер на запитването: <b>${ref}</b></p>
      ${sent ? `<p class="muted">Ще се свържем с теб на <b>${esc(fd.phone)}</b>.</p>
        ${typeof sent === "string" ? `<a class="btn btn--ghost" href="${trackLink(ref, fd.phone)}">${icon("search")} Проследи статуса</a>` : ""}`
        : `<p class="muted">Остава една стъпка – изпрати го, за да го получим:</p>
           <div class="row-btns"><a class="btn btn--primary" href="${mailto(`Запитване ${num}`, text)}">${icon("mail")} Изпрати по имейл</a>
           <a class="btn btn--ghost" href="tel:${tel}">${icon("phone")} Обади се</a></div>`}
    </div>`;
  }

  /* ================= ЗА НАС, ВЪПРОСИ, РЪКОВОДСТВА ================= */
  const CT = window.CONTENT || { about: { title: "За нас", lead: "", blocks: [] }, faq: [], guides: [] };
  const GUIDES = new Map(CT.guides.map((g) => [g.slug, g]));
  CT.blog = CT.blog || [];
  const POSTS = new Map(CT.blog.map((g) => [g.slug, g]));
  const md = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\[([^\]]+)\]\((#\/[^)\s]+)\)/g, '<a class="link" href="$2">$1</a>');
  const fmtDate = (d) => new Date(d + "T12:00").toLocaleDateString("bg-BG", { day: "numeric", month: "long", year: "numeric" });
  function blockProducts(o) {
    let list = PRODUCTS.filter((p) => p.cat === o.cat && p.min != null && (!o.max || p.min <= o.max) && (!o.min || p.min >= o.min)
      && (!o.brand || p.brand === o.brand) && (!o.sub || p.sub === o.sub) && (!o.model || (p.compat || []).includes(o.model)));
    if (o.sort === "price-asc") list.sort((a, b) => a.min - b.min);
    else if (o.sort === "price-desc") list.sort((a, b) => b.min - a.min);
    else list = diversify(list.sort((a, b) => accRank(a) - accRank(b)).slice(0, 60));
    return `<div class="grid grid--4 g-products">${list.slice(0, o.limit || 8).map((x) => card(x)).join("")}</div>`;
  }
  // редове от ценоразписа на сервиза (живи цени – сменят се от админ панела)
  function blockRepairs(models) {
    const rows = models.map((m) => (window.REPAIR_PRICES || []).find((r) => r.m === m)).filter(Boolean);
    if (!rows.length) return "";
    const cell = (v) => { const t = String(v ?? "").trim(); return /\d/.test(t) ? esc(t.replace(/\s*[-–]\s*/, " – ")) + " €" : "запитване"; };
    return `<div class="g-cmp g-rep"><table class="specs"><thead><tr><th>Модел</th>${window.REPAIR_COLS.map((c) => `<th>${esc(c.name)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr><th><a class="link" href="#/service#prices?pl=${slugify(r.b + " " + r.m)}">${esc(r.b)} ${esc(r.m)}</a></th>${r.p.map((v) => `<td>${cell(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="g-cmp__more muted small">Ориентировъчни цени с ДДС (част и труд). Точната цена казваме след преглед.</p>`;
  }
  function blockCompare(slugs, only) { // only – по избор: регулярен израз за редовете, които да се покажат
    const ps = slugs.map((s) => BY_SLUG.get(s)).filter(Boolean);
    if (ps.length < 2) return "";
    const id = "gcmp" + Math.random().toString(36).slice(2, 7);
    loadSpecs().then((all) => {
      const el = document.getElementById(id); if (!el) return;
      const sec = ps.map((p) => all[p.slug] || []);
      const rows = [];
      sec[0].filter(([t]) => /Дисплей|Производителност|Камери|Батерия/.test(t)).forEach(([title, kv]) => {
        rows.push(`<tr class="g-cmp__sec"><th colspan="${ps.length + 1}">${esc(title)}</th></tr>`);
        kv.forEach(([k]) => {
          const vals = sec.map((ss) => (ss.find(([t]) => t === title)?.[1] || []).find(([kk]) => kk === k)?.[1] ?? "—");
          if (/детайли/i.test(k) || (only && !only.test(k))) return;
          rows.push(`<tr><th>${esc(k)}</th>${vals.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`);
        });
      });
      el.querySelector("tbody").insertAdjacentHTML("beforeend", rows.join(""));
    });
    return `<div class="g-cmp" id="${id}"><table class="specs"><thead><tr><th></th>${ps.map((p) => `<th><a href="#/p/${p.slug}"><img src="${esc(thumb(p.img))}" alt="" loading="lazy"><b>${esc(p.name)}</b></a><span>от ${eur(p.min)}</span></th>`).join("")}</tr></thead><tbody></tbody></table></div>
      <p class="g-cmp__more"><a class="btn btn--ghost btn--sm" href="#/compare" data-cmpset="${ps.map((p) => p.slug).join(",")}">${icon("swap")} Отвори в сравнението</a></p>`;
  }
  function blocksHtml(blocks) {
    return blocks.map(([t, v]) => {
      if (t === "p") return `<p>${md(v)}</p>`;
      if (t === "h2") return `<h2>${esc(v)}</h2>`;
      if (t === "ul") return `<ul class="g-list">${v.map((x) => `<li>${md(x)}</li>`).join("")}</ul>`;
      if (t === "tip") return `<div class="g-tip">${icon("star")}<p>${md(v)}</p></div>`;
      if (t === "products") return blockProducts(v);
      if (t === "compare") return blockCompare(v);
      if (t === "repairs") return blockRepairs(v);
      if (t === "cta") return `<div class="g-cta"><a class="btn btn--primary" href="${esc(v.href)}">${esc(v.text)} ${icon("arrow")}</a>${v.note ? `<small class="muted">${md(v.note)}</small>` : ""}</div>`;
      return "";
    }).join("");
  }
  function pageAbout() {
    setTitle(CT.about.title);
    view.innerHTML = `<section class="container page g-page">
      ${crumbs([[CT.about.title]])}
      <header class="g-head"><span class="eyebrow">GDMobil · Гоце Делчев</span><h1>${esc(CT.about.title)}</h1><p class="lead">${md(CT.about.lead)}</p></header>
      <div class="g-about">
        <article class="g-body">${blocksHtml(CT.about.blocks)}</article>
        <div class="g-facts">
          <div><b>${plural(PRODUCTS.filter((p) => p.cat === "phones").length, "модел", "модела")}</b><span>телефони</span></div>
          <div><b>${ACC_READY ? PRODUCTS.filter((p) => p.cat === "accessories").length + "+" : "…"}</b><span>аксесоара</span></div>
          <div><b>${window.REPAIRS.length}</b><span>вида ремонти</span></div>
          <div><b>0 €</b><span>за вземане от магазина</span></div>
        </div>
      </div>
    </section>${contactBlock()}`;
  }
  // страници за близките градове (/grad/<slug>/) – съдържанието е в content.js
  function pageTown(slug) {
    const t = (CT.towns || []).find((x) => x.slug === slug);
    if (!t) return pageNotFound();
    setTitle(t.title);
    const others = CT.towns.filter((x) => x !== t);
    view.innerHTML = `<section class="container page g-page">
      ${crumbs([[t.title]])}
      <article class="g-article"><header class="g-head"><span class="eyebrow">GDMobil · за ${esc(t.name)}</span><h1>${esc(t.title)}</h1><p class="lead">${md(t.lead)}</p></header>
      <div class="g-body">${blocksHtml(t.blocks)}
        <p class="muted small">Обслужваме и ${others.map((x) => `<a class="link" href="/grad/${x.slug}/">${esc(x.name)}</a>`).join(", ")}.</p></div></article>
    </section>${contactBlock()}`;
  }
  function pageContact() {
    setTitle("Контакти");
    view.innerHTML = `<section class="container page g-page contact-page">
      ${crumbs([["Контакти"]])}
      <header class="g-head"><span class="eyebrow">GDMobil</span><h1>Контакти</h1><p class="lead">Телефон, имейл, адрес и работно време на магазина и сервиза в Гоце Делчев.</p></header>
    </section>${contactBlock()}`;
  }

  function pageFaq() {
    setTitle("Въпроси и отговори");
    const groups = [...new Set(CT.faq.map((f) => f.g))];
    view.innerHTML = `<section class="container page g-page">
      ${crumbs([["Въпроси и отговори"]])}
      <header class="g-head"><span class="eyebrow">Помощ</span><h1>Въпроси и отговори</h1><p class="lead">Най-честите въпроси за поръчките, доставката, гаранцията и сервиза.</p>
        <label class="search g-faq__search">${icon("search")}<input class="input" id="faqQ" type="search" placeholder="Търси във въпросите" aria-label="Търси във въпросите"></label></header>
      <div class="g-faq">${groups.map((g) => `<section class="g-faq__group" data-g="${esc(g)}"><h2>${esc(g)}</h2>
        ${CT.faq.filter((f) => f.g === g).map((f) => `<details class="g-faq__item"><summary>${esc(f.q)}</summary><p>${md(f.a)}</p></details>`).join("")}</section>`).join("")}</div>
      <div class="g-ask"><div><b>Не намери отговор?</b><p class="muted">Попитай асистента в чата, обади се на <a class="link" href="tel:${tel}">${esc(S.phone)}</a> или изпрати запитване.</p></div>
        <div class="row-btns"><button class="btn btn--primary" data-open-chat>Попитай асистента</button><a class="btn btn--ghost" href="#/inquiries">Изпрати запитване</a></div></div>
    </section>`;
    $("#faqQ").addEventListener("input", (e) => {
      const toks = tokens(e.target.value);
      $$(".g-faq__item").forEach((d) => { const hit = !toks.length || toks.every((t) => norm(d.textContent).includes(t)); d.hidden = !hit; if (toks.length && hit) d.open = true; });
      $$(".g-faq__group").forEach((g) => (g.hidden = !g.querySelector(".g-faq__item:not([hidden])")));
    });
  }
  function guideCard(g) {
    return `<a class="g-card" href="#/guides/${g.slug}"><span class="eyebrow">${g.minutes} мин. четене</span><h2>${esc(g.title)}</h2><p class="muted">${esc(g.desc)}</p><span class="link">Прочети ${icon("arrow")}</span></a>`;
  }
  const BLOG_TAGS = [...new Set(CT.blog.map((g) => g.tag).filter(Boolean))];
  // корица: качена снимка/файл (cover) или снимка на продукт от каталога (contain върху светъл фон)
  const coverCls = (h) => (/^(assets\/|media\/)/.test(h) ? "" : " is-prod");
  const coverImg = (g, cls, lazy = true) => g.img ? `<img class="${cls}${coverCls(g.img)}" src="${esc(full(g.img))}" alt="" width="1200" height="630" ${lazy ? 'loading="lazy"' : 'fetchpriority="high"'}>` : "";
  // подпис на снимката: автор, лиценз (с връзка към текста му) и източник
  const licUrl = (l) => { const m = String(l || "").match(/^CC (BY(?:-SA)?) (\d\.\d)$/i); return m ? `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}/` : /^CC0/i.test(l) ? "https://creativecommons.org/publicdomain/zero/1.0/" : ""; };
  const creditHtml = (c) => c && c.by ? `<figcaption class="g-credit">Снимка: <a href="${esc(c.src)}" target="_blank" rel="noopener nofollow">${esc(c.by)}</a>${c.lic ? `, ${licUrl(c.lic) ? `<a href="${licUrl(c.lic)}" target="_blank" rel="noopener nofollow">${esc(c.lic)}</a>` : esc(c.lic)}` : ""}</figcaption>` : "";
  function postCard(g) {
    return `<a class="g-card${g.img ? " g-card--img" : ""}" href="#/blog/${g.slug}">${coverImg(g, "g-card__img")}<span class="eyebrow">${esc(g.tag)} · ${g.minutes} мин. четене</span><h2>${esc(g.title)}</h2><p class="muted">${esc(g.desc)}</p><span class="link">Прочети ${icon("arrow")}</span></a>`;
  }
  function pageBlog(tag) {
    tag = BLOG_TAGS.includes(tag) ? tag : "";
    setTitle(tag ? `Блог – ${tag}` : "Блог");
    const list = CT.blog.filter((g) => !tag || g.tag === tag);
    view.innerHTML = `<section class="container page g-page">
      ${crumbs([["Блог"]])}
      <header class="g-head"><span class="eyebrow">Блог</span><h1>Новини и съвети от GDMobil</h1><p class="lead">Новите модели iPhone и Samsung, сравнения и съвети от нашия сервиз в Гоце Делчев.</p></header>
      <div class="chips g-tags" role="group" aria-label="Тема" ${BLOG_TAGS.length > 1 ? "" : "hidden"}>${["", ...BLOG_TAGS].map((t) => `<a class="chip ${t === tag ? "active" : ""}" href="#/blog${t ? "?tag=" + encodeURIComponent(t) : ""}" ${t === tag ? 'aria-current="page"' : ""}>${esc(t || "Всички")}</a>`).join("")}</div>
      <div class="g-cards">${list.map(postCard).join("")}</div>
      <p class="muted g-more">Още полезни статии – в <a class="link" href="#/guides">Ръководства и съвети</a>.</p>
    </section>`;
  }
  function pagePost(slug) {
    const g = POSTS.get(slug);
    if (!g) return pageNotFound();
    setTitle(g.title);
    const more = [...CT.blog.filter((x) => x !== g && x.tag === g.tag), ...CT.blog.filter((x) => x !== g && x.tag !== g.tag)].slice(0, 3);
    view.innerHTML = `<section class="container page g-page">
      ${crumbs([["Блог", "#/blog"], ...(g.tag ? [[g.tag, "#/blog?tag=" + encodeURIComponent(g.tag)]] : []), [g.title]])}
      <article class="g-article">
        <header class="g-head"><span class="eyebrow">${[g.tag && esc(g.tag), g.date && fmtDate(g.date), g.minutes + " мин. четене"].filter(Boolean).join(" · ")}</span><h1>${esc(g.title)}</h1><p class="lead">${esc(g.desc)}</p></header>
        ${g.img ? `<figure class="g-cover">${coverImg(g, "g-cover__img", false)}${creditHtml(g.credit)}</figure>` : ""}
        <div class="g-body">${blocksHtml(g.blocks)}</div>
      </article>
      ${more.length ? `<section class="section"><div class="section__head"><div><span class="eyebrow">Още</span><h2>Още от блога</h2></div><a class="link" href="#/blog">Всички статии ${icon("arrow")}</a></div><div class="g-cards">${more.map(postCard).join("")}</div></section>` : ""}
    </section>`;
    $$("[data-cmpset]").forEach((a) => a.addEventListener("click", () => {
      state.compare = [...new Set([...a.dataset.cmpset.split(","), ...state.compare])].slice(0, 4);
      saveState("compare"); setCount("#cmpCount", state.compare.length);
    }));
  }
  function pageGuides() {
    setTitle("Ръководства и съвети");
    view.innerHTML = `<section class="container page g-page">
      ${crumbs([["Ръководства"]])}
      <header class="g-head"><span class="eyebrow">Полезно</span><h1>Ръководства и съвети</h1><p class="lead">Как да избереш телефон, аксесоари и как да се грижиш за устройството си – от екипа на GDMobil.</p></header>
      <div class="g-cards">${CT.guides.map(guideCard).join("")}</div>
    </section>`;
  }
  function pageGuide(slug) {
    const g = GUIDES.get(slug);
    if (!g) return pageNotFound();
    setTitle(g.title);
    const more = CT.guides.filter((x) => x !== g).slice(0, 3);
    view.innerHTML = `<section class="container page g-page">
      ${crumbs([["Ръководства", "#/guides"], [g.title]])}
      <article class="g-article">
        <header class="g-head"><span class="eyebrow">${fmtDate(g.date)} · ${g.minutes} мин. четене</span><h1>${esc(g.title)}</h1><p class="lead">${esc(g.desc)}</p></header>
        <div class="g-body">${blocksHtml(g.blocks)}</div>
      </article>
      ${more.length ? `<section class="section"><div class="section__head"><div><span class="eyebrow">Още</span><h2>Други ръководства</h2></div><a class="link" href="#/guides">Всички ${icon("arrow")}</a></div><div class="g-cards">${more.map(guideCard).join("")}</div></section>` : ""}
    </section>`;
    $$("[data-cmpset]").forEach((a) => a.addEventListener("click", () => {
      state.compare = [...new Set([...a.dataset.cmpset.split(","), ...state.compare])].slice(0, 4);
      saveState("compare"); setCount("#cmpCount", state.compare.length);
    }));
  }

  /* ================= ОТКАЗ ОТ ДОГОВОРА (функция за отказ, Директива (ЕС) 2023/2673) ================= */
  function pageWithdraw(q) {
    setTitle("Отказ от договора");
    const mine = store.get("orders", []).filter((o) => /^GD-/.test(o.num)).slice(-5).reverse();
    view.innerHTML = `<section class="container page">
      ${crumbs([["Отказ от договора"]])}
      <div class="svc-grid">
        <div>
          <h1>Отказ от договора</h1>
          <p class="muted">Като потребител можеш да се откажеш от покупка от разстояние без да посочваш причина в срок от 14 дни от получаването на стоката. Попълни формата и натисни „Потвърждавам отказа от договора“ – веднага ще получиш потвърждение с дата и час${"" }.</p>
          ${mine.length ? `<div class="track-mine"><b class="small">Твоите последни поръчки</b>${mine.map((o) => `<a class="chip" href="#/withdraw?ref=${encodeURIComponent(o.num)}">${esc(o.num)}</a>`).join("")}</div>` : ""}
          <div class="info-cards">
            <div class="info-card">${icon("truck")}<div><b>Връщане на стоката</b><p class="muted">Изпрати или донеси стоката до 14 дни след отказа на адрес: ${esc(S.company)}, ${esc(S.address)}. Преките разходи по връщането са за купувача, освен ако е уговорено друго.</p></div></div>
            <div class="info-card">${icon("shield")}<div><b>Възстановяване на сумата</b><p class="muted">До 14 дни от получаването на отказа, по същия начин на плащане, освен ако не се договорим друго. Можем да изчакаме, докато получим стоката или доказателство, че е изпратена.</p></div></div>
          </div>
          <p class="small muted">Можеш да се откажеш и с друго недвусмислено изявление – по имейл на <a class="link" href="mailto:${esc(S.email)}">${esc(S.email)}</a> или писмено. Подробности в <a class="link" href="#/legal/returns">Гаранция и връщане</a>.</p>
        </div>
        <form class="form-card" id="wdForm">
          <h2>Заявление за отказ</h2>
          <label class="field"><span>Номер на поръчката *</span><input class="input" name="ref" required value="${esc(q.get("ref") || "")}" placeholder="GD-261124-1234" autocapitalize="characters"></label>
          <div class="two">
            <label class="field"><span>Име и фамилия *</span><input class="input" name="name" required autocomplete="name"></label>
            <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required pattern="\\+?[0-9 ]{6,}" autocomplete="tel"></label>
          </div>
          <label class="field"><span>Имейл <small class="muted">(за потвърждение на траен носител)</small></span><input class="input" name="email" type="email" autocomplete="email"></label>
          <label class="field"><span>Стоки, от които се отказваш *</span><textarea class="input" name="items" rows="3" required placeholder="напр. Apple iPhone 17 Pro 256 GB, Cosmic Orange – 1 бр."></textarea></label>
          <div class="two">
            <label class="field"><span>Дата на получаване</span><input class="input" name="received" type="date"></label>
            <label class="field"><span>Банкова сметка (IBAN) за връщане <small class="muted">(при наложен платеж)</small></span><input class="input" name="iban" autocomplete="off" placeholder="BG.."></label>
          </div>
          <label class="field"><span>Бележка <small class="muted">(по избор, не е нужно да посочваш причина)</small></span><input class="input" name="note"></label>
          <label class="check check--consent"><input type="checkbox" name="ok" required><span>Прочетох <a href="#/legal/privacy" target="_blank">информацията за личните данни</a>. *</span></label>
          <button class="btn btn--primary btn--block btn--lg" type="submit">Потвърждавам отказа от договора</button>
          <p class="small book__msg" aria-live="polite"></p>
        </form>
      </div>
    </section>`;
    const f = $("#wdForm");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!f.reportValidity()) return;
      const fd = Object.fromEntries(new FormData(f));
      const at = new Date();
      const atTxt = at.toLocaleString("bg-BG", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
      const text = [`ЗАЯВЛЕНИЕ ЗА ОТКАЗ ОТ ДОГОВОР`, `До ${S.company}, ${S.address}, ${S.email}`, "",
        `С настоящото уведомявам, че се отказвам от договора за покупка на следните стоки: ${fd.items}`,
        `Номер на поръчката: ${fd.ref}`, fd.received ? `Получено на: ${fd.received}` : false,
        `Име на потребителя: ${fd.name}`, `Телефон: ${fd.phone}`, fd.email ? `Имейл: ${fd.email}` : false, fd.iban ? `IBAN за възстановяване: ${fd.iban}` : false,
        fd.note ? `Бележка: ${fd.note}` : false, `Дата и час на отказа: ${atTxt}`].filter((x) => x !== false).join("\n");
      const btn = f.querySelector("[type=submit]"); btn.disabled = true; btn.textContent = "Изпращане…";
      const sent = await sendToStore(`Отказ от договора – ${fd.ref}`, text, { type: "withdrawal", title: `Отказ от поръчка ${fd.ref.toUpperCase()}`, customer: { name: fd.name, phone: fd.phone, email: fd.email || "" } });
      track("Отказ от договора");
      const ref = typeof sent === "string" ? sent : "";
      f.outerHTML = `<div class="form-card success">
        <div class="success__check">${icon("check")}</div>
        <h2>${sent ? "Отказът е получен" : "Остава една стъпка"}</h2>
        ${sent ? `<p>Потвърждаваме, че на <b>${esc(atTxt)}</b> получихме отказа ти от договора по поръчка <b>${esc(fd.ref.toUpperCase())}</b>.</p>
          ${ref ? `<p class="muted">Номер на заявлението: <b>${esc(ref)}</b>. ${fd.email ? "Изпратихме потвърждение и на имейла ти." : "Запази този номер или направи снимка на екрана."}</p>` : ""}
          <p class="muted">Ще се свържем с теб за връщането на стоката.</p>
          ${ref ? `<a class="btn btn--ghost" href="${trackLink(ref, fd.phone)}">${icon("search")} Проследи заявлението</a>` : ""}`
        : `<p class="muted">Неуспешно автоматично изпращане. Изпрати заявлението по имейл – текстът е попълнен:</p>
          <a class="btn btn--primary" href="${mailto("Отказ от договора " + fd.ref, text)}">${icon("mail")} Изпрати по имейл</a>`}
      </div>`;
    });
  }

  function pageUnsubscribe(q) {
    setTitle("Отписване");
    view.innerHTML = `<section class="container page"><div class="svc-grid"><div>
      <h1>Отписване от бюлетина</h1><p class="muted">Въведи имейла си, за да спрем бюлетина и известията за намаление. Ще изтрием имейла от списъците.</p></div>
      <form class="form-card" id="unsForm"><label class="field"><span>Имейл *</span><input class="input" type="email" name="email" required value="${esc(q.get("email") || "")}"></label>
      <button class="btn btn--primary btn--block" type="submit">Отпиши ме</button><p class="small book__msg" aria-live="polite"></p></form></div></section>`;
    $("#unsForm").addEventListener("submit", async (e) => {
      e.preventDefault(); const f = e.target;
      let ok = false;
      try { ok = (await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "unsubscribe", email: f.email.value.trim() }) })).ok; } catch {}
      store.set("newsletter", false);
      f.outerHTML = ok ? `<div class="form-card success"><div class="success__check">${icon("check")}</div><h2>Отписан си</h2><p class="muted">Няма да получаваш повече бюлетина и известия за намаление.</p></div>`
        : `<div class="form-card"><p>Не успяхме да те отпишем автоматично. Пиши ни на <a class="link" href="mailto:${esc(S.email)}?subject=Отписване">${esc(S.email)}</a>.</p></div>`;
    });
  }

  /* ---------- съгласие за бисквитки ---------- */
  function saveConsent(c) {
    const v = { v: CONSENT_V, at: Date.now(), prefs: !!c.prefs, stats: !!c.stats, ext: !!c.ext };
    try { localStorage.setItem("gdm2_consent", JSON.stringify(v)); } catch {}
    if (!v.prefs) PREF_KEYS.forEach((k) => { try { localStorage.removeItem("gdm2_" + k); } catch {} });
    if (v.stats) initAnalytics(); else stopAnalytics();
    $("#consentBar")?.remove(); closeModal();
    if (v.ext && $("[data-loadmap]")) $("[data-loadmap]").click();
  }
  function consentBar() {
    if (consent().v === CONSENT_V || $("#consentBar")) return;
    document.body.insertAdjacentHTML("beforeend", `<div class="consent" id="consentBar" role="dialog" aria-live="polite" aria-label="Бисквитки и локално хранилище">
      <p><b>Бисквитки и данни в браузъра.</b> Ползваме само необходимото за количката, любимите и поръчката.<span class="consent__long"> С твое съгласие запомняме и последно разгледаните продукти и модела ти${GA4 ? ", ползваме Google Analytics за статистика на посещенията" : AN.provider ? ", броим анонимно посещенията" : ""} и зареждаме картата на Google.</span><span class="consent__short"> Останалото – само с твое съгласие.</span> <a href="#/legal/cookies">Научи повече</a></p>
      <div class="consent__btns"><button class="btn btn--primary btn--sm" data-call>Приемам</button><button class="btn btn--ghost btn--sm" data-cnone>Само необходимите</button><button class="link-btn" data-cset>Настройки</button></div></div>`);
    const bar = $("#consentBar");
    bar.addEventListener("click", (e) => {
      if (e.target.closest("[data-call]")) saveConsent({ prefs: true, stats: true, ext: true });
      if (e.target.closest("[data-cnone]")) saveConsent({});
      if (e.target.closest("[data-cset]")) openConsent();
    });
  }
  function openConsent() {
    const c = consent();
    const row = (k, t, d, on, fixed) => `<label class="consent__row"><span><b>${t}</b><small class="muted">${d}</small></span>
      <span class="switch"><input type="checkbox" ${fixed ? "checked disabled" : on ? "checked" : ""} data-ck="${k}" aria-label="${t}"><span></span></span></label>`;
    openModal(`<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
      <div class="consent__modal"><h2>Настройки за бисквитки</h2>
        <p class="muted small">Сайтът не използва рекламни бисквитки. Тук избираш кои незадължителни данни да пазим в браузъра ти и коя външна услуга да зареждаме. Можеш да промениш избора по всяко време от „Настройки за бисквитки“ в долната част на сайта.</p>
        ${row("need", "Необходими", "Количка, любими, сравнение, избрана тема, номера на последните ти заявки, този избор и кешът на сайта. Без тях магазинът не работи.", true, true)}
        ${row("prefs", "Предпочитания", "Последно разгледани продукти, последни търсения и запомнен модел телефон.", c.prefs)}
        ${AN.provider || GA4 ? row("stats", "Статистика", GA4 ? "Google Analytics: посещения, разгледани страници и откъде идват посетителите. Използва бисквитки (_ga, до 2 години)." : "Анонимен брой посещения без бисквитки и без профил на посетителя.", c.stats) : ""}
        ${row("ext", "Външно съдържание", "Картата на Google Maps в „Контакти“ – Google получава техническа заявка от браузъра ти.", c.ext)}
        <div class="consent__btns"><button class="btn btn--ghost" data-cnone2>Само необходимите</button><button class="btn btn--ghost" data-csave>Запази избора</button><button class="btn btn--primary" data-call2>Приемам всички</button></div>
        <p class="small"><a class="link" href="#/legal/cookies">Подробно за бисквитките</a> · <a class="link" href="#/legal/privacy">Поверителност</a></p></div>`);
    $("#modalBox").onclick = (e) => {
      const v = (k) => $(`#modalBox [data-ck="${k}"]`)?.checked;
      if (e.target.closest("[data-call2]")) saveConsent({ prefs: true, stats: true, ext: true });
      if (e.target.closest("[data-cnone2]")) saveConsent({});
      if (e.target.closest("[data-csave]")) saveConsent({ prefs: v("prefs"), stats: v("stats"), ext: v("ext") });
    };
  }

  /* ================= ЗАПИСВАНЕ НА ЧАС ================= */
  // Официални празници (магазинът е затворен); Великден по православния календар.
  const HOLIDAYS = new Set(["01-01", "03-03", "05-01", "05-06", "05-24", "09-06", "09-22", "12-24", "12-25", "12-26",
    "2026-04-10", "2026-04-11", "2026-04-12", "2026-04-13", "2027-04-30", "2027-05-01", "2027-05-02", "2027-05-03"]);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  function dayHours(d) {
    if (HOLIDAYS.has(ymd(d)) || HOLIDAYS.has(ymd(d).slice(5))) return null;
    const row = S.hours[d.getDay() === 0 ? 2 : d.getDay() === 6 ? 1 : 0];
    const m = String(row?.[1] || "").match(/(\d{1,2})[:.](\d{2})\s*[–-]\s*(\d{1,2})[:.](\d{2})/);
    return m ? [+m[1] * 60 + +m[2], +m[3] * 60 + +m[4]] : null;
  }
  function bookDays() {
    const out = [], d = new Date();
    d.setHours(0, 0, 0, 0);
    for (let i = 0; out.length < 10 && i < 30; i++, d.setDate(d.getDate() + 1)) {
      const h = dayHours(d);
      if (h && slotsFor(new Date(d), h).length) out.push(new Date(d));
    }
    return out;
  }
  function slotsFor(d, h = dayHours(d)) {
    if (!h) return [];
    const now = new Date(), out = [];
    for (let t = h[0]; t + 30 <= h[1]; t += 30) {
      const at = new Date(d); at.setHours(Math.floor(t / 60), t % 60, 0, 0);
      if (at - now > 60 * 60 * 1000) out.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
    }
    return out;
  }
  const DAY_SHORT = ["нд", "пн", "вт", "ср", "чт", "пт", "сб"];
  function bookingHtml() {
    const days = bookDays();
    return `<div class="book">
      <div class="book__copy">
        <span class="eyebrow">Без чакане</span>
        <h2>Запази час за сервиз</h2>
        <p class="muted">Избери ден и час, в който да донесеш устройството. Ще направим диагностика на място и ще ти кажем точната цена, преди да започнем.</p>
        <ul class="book__points"><li>${icon("check")} Безплатна оценка на място</li><li>${icon("check")} Потвърждение по телефона</li><li>${icon("check")} Можеш да промениш или откажеш часа</li></ul>
      </div>
      <form class="form-card book__form" id="bookForm" novalidate>
        <div class="book__label">1. Ден</div>
        <div class="book__days" role="radiogroup" aria-label="Ден">${days.map((d, i) => `<label class="bday"><input type="radio" name="day" value="${ymd(d)}" ${i ? "" : "checked"}>
          <span><small>${i === 0 && ymd(d) === ymd(new Date()) ? "днес" : DAY_SHORT[d.getDay()]}</small><b>${d.getDate()}</b><small>${["яну", "фев", "мар", "апр", "май", "юни", "юли", "авг", "сеп", "окт", "ное", "дек"][d.getMonth()]}</small></span></label>`).join("")}</div>
        <div class="book__label">2. Час</div>
        <div class="book__slots" id="bookSlots" role="radiogroup" aria-label="Час"></div>
        <div class="book__label">3. Устройство и проблем</div>
        <div class="two">
          <label class="field"><span>Марка и модел *</span><input class="input" name="model" required placeholder="напр. iPhone 15 Pro"></label>
          <label class="field"><span>Проблем *</span><select class="select" name="problem">${window.REPAIRS.map((r) => `<option>${esc(r.title)}</option>`).join("")}<option>Друго / не знам</option></select></label>
        </div>
        <label class="field"><span>Кратко описание</span><input class="input" name="msg" placeholder="напр. спукан екран, тъчът работи"></label>
        <div class="two">
          <label class="field"><span>Име *</span><input class="input" name="name" required autocomplete="name"></label>
          <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required pattern="\\+?[0-9 ]{6,}" autocomplete="tel"></label>
        </div>
        <label class="field"><span>Имейл <small class="muted">(по избор – за потвърждение и напомняне ден преди часа)</small></span><input class="input" name="email" type="email" autocomplete="email"></label>
        <label class="check check--consent"><input type="checkbox" name="ok" required><span>Прочетох <a href="#/legal/privacy" target="_blank">информацията за личните данни</a>. *</span></label>
        <button class="btn btn--primary btn--block" type="submit">${icon("clock")} Запази часа</button>
        <p class="book__msg small" aria-live="polite"></p>
      </form>
    </div>`;
  }
  function initBooking() {
    const f = $("#bookForm");
    if (!f) return;
    const draw = async () => {
      const day = f.day.value, box = $("#bookSlots");
      if (!day) { box.innerHTML = `<p class="muted small">Няма свободни дни в близките седмици – обади се на ${esc(S.phone)}.</p>`; return; }
      const slots = slotsFor(new Date(day + "T00:00"));
      box.innerHTML = slots.map((t) => `<label class="bslot"><input type="radio" name="time" value="${t}"><span>${t}</span></label>`).join("");
      try {
        const r = await fetch(`/api/orders?slots=${day}`);
        if (r.ok && f.day.value === day) {
          const { taken } = await r.json();
          taken.forEach((t) => { const i = box.querySelector(`input[value="${t}"]`); if (i) { i.disabled = true; i.closest("label").title = "Зает час"; } });
        }
      } catch {}
    };
    f.addEventListener("change", (e) => { if (e.target.name === "day") draw(); });
    draw();
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = f.querySelector(".book__msg");
      if (!f.time || !f.querySelector("[name=time]:checked")) { msg.textContent = "Избери час."; return; }
      if (!f.reportValidity()) return;
      const fd = Object.fromEntries(new FormData(f));
      const when = `${fd.day}T${fd.time}`;
      const whenTxt = new Date(when).toLocaleString("bg-BG", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
      const ref = refNo("R");
      const text = [`Записан час за сервиз № ${ref}`, `Час: ${whenTxt}`, `Устройство: ${fd.model}`, `Проблем: ${fd.problem}`, fd.msg ? `Описание: ${fd.msg}` : false, "",
        `Име: ${fd.name}`, `Телефон: ${fd.phone}`].filter((x) => x !== false).join("\n");
      const btn = f.querySelector("[type=submit]");
      btn.disabled = true; btn.textContent = "Записване…";
      let res, data = {};
      try {
        res = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "repair", ref, appointment: when, title: `Час ${fd.day.slice(8)}.${fd.day.slice(5, 7)} ${fd.time} – ${fd.problem}`, device: fd.model, text,
            customer: { name: fd.name, phone: fd.phone, email: fd.email || "" } }) });
        data = await res.json();
      } catch {}
      if (res?.status === 409) { btn.disabled = false; btn.innerHTML = `${icon("clock")} Запази часа`; msg.textContent = "Току-що някой зае този час – избери друг."; draw(); return; }
      if (!res?.ok) {
        btn.disabled = false; btn.innerHTML = `${icon("clock")} Запази часа`;
        msg.innerHTML = `Не успяхме да запишем часа. Обади се на <a href="tel:${tel}">${esc(S.phone)}</a> или <a href="${mailto("Час за сервиз " + ref, text)}">изпрати по имейл</a>.`;
        return;
      }
      track("Записан час за сервиз");
      const r2 = data.ref || ref;
      store.set("orders", [...store.get("orders", []), { num: r2, phone: fd.phone, date: new Date().toISOString(), text }].slice(-20)); accLinkNew();
      f.outerHTML = `<div class="form-card success">
        <div class="success__check">${icon("check")}</div>
        <h2>Часът е запазен</h2>
        <p><b>${esc(whenTxt)}</b></p>
        <p class="muted">Номер: <b>${r2}</b>. Ще ти се обадим на ${esc(fd.phone)} за потвърждение. Адрес: ${esc(S.address)}.</p>
        <div class="row-btns"><a class="btn btn--ghost" href="${trackLink(r2, fd.phone)}">${icon("search")} Проследи</a>
        <a class="btn btn--ghost" href="${esc(S.maps)}" target="_blank" rel="noopener">${icon("pin")} Упътване</a></div>
      </div>`;
    });
  }

  /* ================= ПРАВНИ СТРАНИЦИ ================= */
  const LEGAL_ORDER = [["terms", "Общи условия"], ["delivery", "Доставка и плащане"], ["returns", "Гаранция и връщане"], ["privacy", "Поверителност"], ["cookies", "Бисквитки и локални настройки"], ["accessibility", "Достъпност"]];
  function pageLegal(key, anchor) {
    const base = LEGAL[key];
    if (!base) return pageNotFound();
    const fix = (t) => t.replace(/, ДДС номер BG\d+/g, S.vat ? ", ДДС номер " + S.vat : "");
    const d = { ...base, sections: [...base.sections.map((x) => ({ ...x, p: x.p.map(fix) })), ...extraLegal(key)] };
    setTitle(d.title);
    const sid = (i) => `s${i + 1}`;
    view.innerHTML = `<section class="container page">
      ${crumbs([[d.title]])}
      <div class="legal">
        <div class="legal__nav">
          <nav aria-label="Правна информация">${LEGAL_ORDER.filter(([k]) => LEGAL[k]).map(([k, n]) => `<a href="#/legal/${k}" class="${k === key ? "active" : ""}">${esc(n)}</a>`).join("")}</nav>
          <div class="legal__toc"><h4>На тази страница</h4>${d.sections.map((s, i) => `<a href="#/legal/${key}#${esc(s.id || sid(i))}">${esc(s.h)}</a>`).join("")}</div>
        </div>
        <article class="legal__body">
          <h1>${esc(d.title)}</h1><p class="lead muted">${esc(d.intro)}</p>
          ${d.sections.map((s, i) => `<section id="${esc(s.id || sid(i))}"><h2>${esc(s.h)}</h2>${s.p.map((x) => `<p>${esc(x)}</p>`).join("")}</section>`).join("")}
          <div class="help-box"><b>Нужда от съдействие?</b><a href="mailto:${esc(S.email)}">${esc(S.email)}</a><a href="tel:${tel}">${esc(S.phone)}</a></div>
        </article>
      </div>
    </section>`;
    if (anchor) requestAnimationFrame(() => document.getElementById(anchor)?.scrollIntoView());
  }

  // Производител / отговорно лице в ЕС (Регламент (ЕС) 2023/988 – GPSR); данните са от Админ → Магазин → Производители
  function makerHtml(p) {
    const n = (x) => String(x || "").trim().toLowerCase();
    const m = (Array.isArray(S.makers) ? S.makers : []).find((r) => r && r.b && n(r.b) === n(p.brand));
    const rows = m ? [["Производител", m.name], ["Адрес", m.addr], ["Контакт", m.contact], ["Отговорно лице / вносител в ЕС", m.eu]].filter((r) => r[1]) : [];
    return `<div class="pd-section pd-maker"><h2>Производител и безопасност</h2>
      ${rows.length ? `<dl class="pd-maker__dl">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
      <p class="muted small">${rows.length ? "" : `Марка: ${esc(p.brand || "—")}. `}Указанията за употреба и безопасност са в опаковката на продукта. Ако искате да ги видите преди покупка или имате въпрос за безопасността, пишете на <a class="link" href="mailto:${esc(S.email)}">${esc(S.email)}</a>.</p></div>`;
  }

  function extraLegal(key) {
    const A = window.ANALYTICS || {}, out = [];
    const names = { plausible: "Plausible Analytics", umami: "Umami", goatcounter: "GoatCounter", cloudflare: "Cloudflare Web Analytics" };
    if (GA4 && (key === "cookies" || key === "privacy")) {
      out.push({ h: "Статистика с Google Analytics", p: [
        "Само ако разрешите „Статистика“ в настройките за бисквитки, използваме Google Analytics 4 (Google Ireland Ltd.) за обобщена статистика: посещения, разгледани страници, вид устройство, приблизително местоположение (град/държава) и откъде идват посетителите. Отчитат се и действия като добавяне в количката, изпратена заявка или запитване, без име, телефон или имейл.",
        "Google Analytics записва бисквитките _ga и _ga_<ID> (за разпознаване на повторни посещения, до 2 години). Сигналите на Google за реклами и персонализация са изключени. Данните могат да бъдат обработвани и извън ЕС при стандартните договорни клаузи на Google. Можете да оттеглите съгласието по всяко време от „Настройки за бисквитки“ – тогава бисквитките се изтриват и статистиката спира."] });
    }
    if (A.provider && names[A.provider] && (key === "cookies" || key === "privacy")) {
      out.push({ h: "Анонимна статистика", p: [`Използваме ${names[A.provider]} за обобщена статистика на посещенията (брой разглеждания, страници, вид устройство и държава). Услугата не използва бисквитки и не създава профил на посетителя. Отчитат се и обобщени действия като добавяне в количката, изпратена заявка или запитване, без лични данни.`] });
    }
    if (S.aiChat && key === "privacy") {
      out.push({ h: "AI асистент в чата", p: ["Ако пишете в чата на сайта, въпросите и последните съобщения от разговора се изпращат през сървъра на сайта към Anthropic (модел Claude) само за да бъде генериран отговор. Не въвеждайте в чата лични данни като ЕГН, пароли или данни от карти. При поръчки и конкретни въпроси асистентът Ви насочва към служител. Въпросите, при които асистентът Ви насочи към служител, се пазят до 30 дни, за да може магазинът да допълни отговорите му; не се свързват с име или контакт."] });
    }
    return out;
  }

  function pageNotFound() {
    setTitle("Страницата не е намерена");
    const nr = document.createElement("meta"); nr.name = "robots"; nr.content = "noindex"; nr.dataset.nf = "1"; document.head.appendChild(nr);
    const pop = FEATURED.slice(0, 8);
    view.innerHTML = `<section class="container page nf">
      <div class="nf__box">
        <span class="nf__code" aria-hidden="true">404</span>
        <h1>Тази страница я няма</h1>
        <p class="muted">Може адресът да е стар или продуктът вече да не се продава. Потърси го или избери от тук:</p>
        <form class="search search--inline nf__search" id="nfSearch" role="search">${icon("search")}<input type="search" name="q" placeholder="Търси iPhone, Galaxy, калъф…" aria-label="Търсене"></form>
        <div class="nf__links">
          <a class="chip" href="#/c/phones">Телефони</a><a class="chip" href="#/c/accessories">Аксесоари</a><a class="chip" href="#/service">Сервиз</a><a class="chip" href="#/nameri">Намери телефон</a><a class="chip" href="#/">Начало</a>
        </div>
      </div>
      ${pop.length ? `<div class="section"><div class="section__head"><div><span class="eyebrow">Най-търсени</span><h2>Може би търсиш</h2></div></div><div class="rail">${pop.map(card).join("")}</div></div>` : ""}
    </section>`;
    $("#nfSearch").addEventListener("submit", (e) => { e.preventDefault(); const q = e.target.q.value.trim(); go(q ? `#/c/all?q=${encodeURIComponent(q)}` : "#/c/all"); });
  }

  /* ================= КОЛИЧКА ================= */
  const lineInfo = (l) => BY_ID.get(l.id);
  const varLabel = (v) => [v.model && "за " + v.model, v.storage, v.ram && v.ram + " RAM", v.color, v.conn].filter(Boolean).join(" · ");
  const cartLines = () => state.cart.filter((l) => lineInfo(l) && lineInfo(l).v.price != null && lineInfo(l).v.stock);
  const cartGone = () => state.cart.filter((l) => lineInfo(l) && lineInfo(l).v.price != null && !lineInfo(l).v.stock);
  let OFFICES = null, officesPromise = null;
  const subtotal = () => cartLines().reduce((s, l) => s + lineInfo(l).v.price * l.qty, 0);

  function flyToCart(src) {
    const img = src && (src.closest(".card")?.querySelector(".card__media img") || src.closest(".qv")?.querySelector("#qvImg") || (src.closest("#pdBuy,#stickyBuy") && $("#pdImg")));
    const target = [$("#cartBtn"), $("#tabCart")].find((el) => el && el.offsetParent !== null);
    if (!img || !target || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const a = img.getBoundingClientRect(), b = target.getBoundingClientRect();
    const f = img.cloneNode();
    Object.assign(f.style, { position: "fixed", left: a.left + "px", top: a.top + "px", width: a.width + "px", height: a.height + "px", zIndex: 300, pointerEvents: "none", objectFit: "contain", mixBlendMode: "multiply", borderRadius: "20px" });
    document.body.appendChild(f);
    const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
    f.animate([{ transform: "translate(0,0) scale(1)", opacity: 1 }, { transform: `translate(${dx * 0.6}px, ${dy * 0.35 - 80}px) scale(.55)`, opacity: 1, offset: 0.55 }, { transform: `translate(${dx}px, ${dy}px) scale(.08)`, opacity: 0.4 }],
      { duration: 750, easing: "cubic-bezier(.5,0,.2,1)" }).onfinish = () => { f.parentNode && f.parentNode.removeChild(f); bump(target === $("#cartBtn") ? "#cartBtn" : "#tabCart"); };
  }

  function addToCart(id, src) {
    const info = BY_ID.get(+id);
    if (!info || info.v.price == null) return;
    if (!info.v.stock) { toast(info.p.soon ? "Моделът още не е пристигнал – изпрати запитване" : "Няма наличност – изпрати запитване"); return go(askHref(info.p, info.v)); }
    flyToCart(src);
    const l = state.cart.find((x) => x.id === +id);
    if (l) l.qty++; else state.cart.push({ id: +id, qty: 1 });
    saveState("cart"); renderCart();
    track("Добавяне в количката");
    addedSheet(info);
  }

  // лист „Добавено в количката“: снимка, бутони и подходящ калъф/стъкло за същия модел
  let asT;
  function addedSheet({ p, v }) {
    let el = $("#addedSheet");
    if (!el) {
      el = document.createElement("div"); el.id = "addedSheet"; el.className = "asheet"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Добавено в количката");
      document.body.appendChild(el);
      el.addEventListener("click", (e) => {
        const a = e.target.closest("[data-asadd]");
        if (a) {
          const id = +a.dataset.asadd, l = state.cart.find((x) => x.id === id);
          if (!BY_ID.get(id)?.v.stock) return;
          if (l) l.qty++; else state.cart.push({ id, qty: 1 });
          saveState("cart"); renderCart(); bump([$("#cartBtn"), $("#tabCart")].find((x) => x && x.offsetParent !== null) === $("#cartBtn") ? "#cartBtn" : "#tabCart");
          a.disabled = true; a.textContent = "✓ Добавено"; track("Добавяне в количката");
          return;
        }
        if (e.target.closest("[data-asclose],[data-opencart],a")) closeSheet();
      });
      el.addEventListener("pointerenter", () => clearTimeout(asT));
    }
    const mk = p.mk || v.vmk || ((p.compat || []).length === 1 ? p.compat[0] : "");
    const inCart = new Set(state.cart.map((l) => BY_ID.get(l.id)?.p).filter(Boolean));
    const sugg = [];
    if (mk) {
      const want = ["Калъфи", "Протектори"].filter((x) => x !== p.sub);
      const pool = PRODUCTS.filter((x) => x.cat === "accessories" && x !== p && !inCart.has(x) && x.min != null && x.def.stock && (x.compat || []).includes(mk));
      want.forEach((sub) => { const best = pool.filter((x) => x.sub === sub).sort((a, b) => accRank(a) - accRank(b))[0]; if (best) sugg.push(best); });
    }
    const vv = (x) => x.variants.find((y) => y.price != null && y.vmk === mk) || x.variants.find((y) => y.price != null && !y.vmk) || x.def;
    el.innerHTML = `<div class="asheet__in">
      <div class="asheet__top"><span class="asheet__img">${imgTag(v.img || p.img, p.name)}</span>
        <div class="asheet__t"><b>✓ Добавено в количката</b><span>${esc(p.name)}</span>${varLabel(v) ? `<small>${esc(varLabel(v))}</small>` : ""}</div>
        <button class="icon-btn asheet__x" data-asclose aria-label="Затвори">${icon("close")}</button></div>
      ${sugg.length ? `<div class="asheet__sug"><p>Подходящи за ${esc(MODEL_NAMES[mk] || "него")}</p>${sugg.map((x) => { const y = vv(x); return `<div class="asheet__row">
        <a class="asheet__simg" href="#/p/${x.slug}${y !== x.def ? "?v=" + y.id : ""}">${imgTag(y.img || x.img, x.name)}</a>
        <a class="asheet__sn" href="#/p/${x.slug}${y !== x.def ? "?v=" + y.id : ""}">${esc(x.sub === "Калъфи" ? "Калъф" : x.sub === "Протектори" ? "Протектор" : x.sub)} · ${esc(x.name)}</a>
        <b>${eur(y.price ?? x.min)}</b><button class="btn btn--ghost btn--sm" data-asadd="${y.price != null ? y.id : x.def.id}">+ Добави</button></div>`; }).join("")}</div>` : ""}
      <div class="asheet__btns"><button class="btn btn--ghost" data-asclose>Продължи</button><a class="btn btn--primary" href="#cart" data-opencart>Към количката</a></div>
    </div>`;
    requestAnimationFrame(() => el.classList.add("show"));
    clearTimeout(asT); asT = setTimeout(closeSheet, sugg.length ? 9000 : 5000);
  }
  function closeSheet() { clearTimeout(asT); $("#addedSheet")?.classList.remove("show"); }

  function renderCart() {
    const lines = cartLines();
    const n = lines.reduce((s, l) => s + l.qty, 0);
    setCount("#cartCount", n);
    if (!n && !cartGone().length) {
      $("#cartItems").innerHTML = `<div class="drawer__empty"><div class="big">🛍️</div><p>Количката е празна.</p><a href="#/c/phones" class="btn btn--primary">Към телефоните</a></div>`;
      $("#cartFoot").innerHTML = "";
      return;
    }
    const gone = cartGone();
    $("#cartItems").innerHTML = (gone.length ? `<div class="cart-gone" role="status"><p><b>Вече няма наличност</b> – не влизат в поръчката:</p>${gone.map((l) => { const { p, v } = lineInfo(l); return `<div class="cart-gone__row"><a href="${askHref(p, v)}">${esc(p.name)}${varLabel(v) ? ` <small>${esc(varLabel(v))}</small>` : ""}</a><button class="link-btn" data-rm="${l.id}">Премахни</button></div>`; }).join("")}</div>` : "") + lines.map((l) => {
      const { p, v } = lineInfo(l);
      return `<div class="line">
        <a class="line__img" href="#/p/${p.slug}${v !== p.def ? "?v=" + v.id : ""}">${imgTag(v.img, p.name)}</a>
        <div class="line__mid"><a class="line__name" href="#/p/${p.slug}${v !== p.def ? "?v=" + v.id : ""}">${esc(p.name)}</a><div class="line__var">${esc(varLabel(v))}</div>
          <div class="qty"><button data-dec="${l.id}" aria-label="Намали">−</button><span>${l.qty}</span><button data-inc="${l.id}" aria-label="Увеличи">+</button></div></div>
        <div class="line__right"><b>${eur(v.price * l.qty, true)}</b><button class="link-btn" data-rm="${l.id}">Премахни</button></div>
      </div>`;
    }).join("");
    const mks = new Set(lines.map((l) => lineInfo(l).p.mk).filter(Boolean));
    const inCart = new Set(lines.map((l) => lineInfo(l).p));
    if (mks.size) {
      // по един от вид (калъф, протектор, стойка…): първо наличните, после OG Premium и подреждането от страницата на продукта
      const inSubs = new Set([...inCart].map((x) => x.sub).filter(Boolean));
      const rank = (x) => (x.def.stock ? 0 : 10) + (x.brand === "OG Premium" ? 0 : 1) + accRank(x) / 100;
      const pool = PRODUCTS.filter((x) => x.min != null && x.def.stock && !inCart.has(x) && !inSubs.has(x.sub) && (x.compat || []).some((k) => mks.has(k)));
      const bySub = new Map();
      pool.sort((a, b) => rank(a) - rank(b) || a.min - b.min).forEach((x) => { if (!bySub.has(x.sub)) bySub.set(x.sub, x); });
      // зарядно: универсално (без обвързване с модел), само ако е налично и в количката още няма
      if (!inSubs.has("Зарядни")) {
        // само стенно зарядно с USB-C (без безжични, MagSafe и за кола – не стават за всеки телефон)
        const ch = PRODUCTS.filter((x) => x.sub === "Зарядни" && x.min != null && x.def.stock && !(x.compat || []).length
          && /USB-C|Type-C|\bPD\b/i.test(x.name) && !/безжич|wireless|magsafe|qi\b|кола|авто|\bcar\b|lightning/i.test(x.name))
          .sort((a, b) => accRank(a) - accRank(b) || a.min - b.min)[0];
        if (ch) bySub.set("Зарядни", ch);
      }
      const picks = [...bySub.values()].slice(0, 4);
      if (picks.length) $("#cartItems").insertAdjacentHTML("beforeend", `<div class="xsell"><h4>Добави към поръчката</h4>
        <div class="xsell__list">${picks.map((x) => `<div class="xsell__item"><a href="#/p/${x.slug}" class="xsell__img" tabindex="-1" aria-hidden="true">${imgTag(x.img, "").replace(' loading="lazy"', "")}</a>
          <a href="#/p/${x.slug}" class="xsell__name">${esc(x.sub)}<small>${esc(x.name)}</small></a><b>${eur(x.min)}</b>
          <button class="icon-btn icon-btn--sm" data-add="${x.def.id}" aria-label="Добави ${esc(x.name)}">${icon("plus")}</button></div>`).join("")}</div></div>`);
    }
    $("#cartFoot").innerHTML = !n ? "" : `
      <div class="row"><span class="muted">Стоки (${n})</span><b>${eur(subtotal(), true)} ${bgnHtml(subtotal())}</b></div>
      ${freeShipBar(subtotal())}
      <p class="muted small">Вземане от магазина е без такса. Доставка с Еконт или Спиди – по тарифата на куриера. <button type="button" class="link-btn" id="cartShip">Изчисли доставката</button></p>
      <button class="btn btn--primary btn--block btn--lg" id="checkoutBtn">Към поръчката ${icon("arrow")}</button>`;
  }

  // напредък до безплатната доставка (само ако магазинът е задал праг в админ панела)
  function freeShipBar(goods) {
    if (!(S.freeShipOver > 0) || !(goods > 0)) return "";
    const left = Math.round((S.freeShipOver - goods) * 100) / 100, pct = Math.min(100, Math.round(goods / S.freeShipOver * 100));
    return `<div class="freeship${left <= 0 ? " freeship--ok" : ""}" role="status"><p>${left <= 0 ? `${icon("check")} <b>Имаш безплатна доставка</b> с Еконт или Спиди`
      : `${icon("truck")} Още <b>${eur(left, true)}</b> до безплатна доставка`}</p><span class="freeship__bar"><i style="width:${pct}%"></i></span></div>`;
  }
  // напомняне за незавършена поръчка: само с изрично съгласие на клиента
  const cartId = () => { let id = store.get("cartId", ""); if (!/^[a-z0-9]{12}$/.test(id)) { id = Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-6); id = id.padEnd(12, "0").slice(0, 12); store.set("cartId", id); } return id; };
  async function saveCartReminder(email, on) {
    const lines = cartLines().map((l) => { const { p, v } = lineInfo(l); return { slug: p.slug, id: v.id, name: p.name, variant: varLabel(v), qty: l.qty, price: v.price }; });
    try { await fetch("/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "cart", cid: cartId(), email: on ? email : "", consent: !!on, items: lines }) }); } catch {}
  }

  /* ---------- доставка: цени по тарифите на Еконт и Спиди ---------- */
  const SHIP_W = { phones: 0.5, tablets: 1, accessories: 0.15 }; // кг на брой; +0.2 кг опаковка
  const shipWeight = (lines) => Math.round((0.2 + lines.reduce((a, l) => { const { p } = lineInfo(l); return a + (SHIP_W[p.cat] || 0.3) * l.qty; }, 0)) * 10) / 10;
  const shipMode = () => (S.shipMode === "fixed" ? "fixed" : "tariff");
  const COURIER_NAME = { econt: "Еконт", speedy: "Спиди" };
  const DEST_NAME = { office: "до офис", apt: "до автомат", address: "до адрес" };
  const shipCache = new Map();
  function shipQuote(c, d, { office = "", city = "", w = 0.7, cod = 0 } = {}) {
    const key = [c, d, office, city.trim().toLowerCase(), w.toFixed(1), Math.round(cod)].join("|");
    if (!shipCache.has(key)) {
      const q = new URLSearchParams({ c, d, w: w.toFixed(1), cod: Math.round(cod * 100) / 100 });
      if (office) q.set("o", office); if (city.trim()) q.set("city", city.trim());
      shipCache.set(key, fetch("/api/shipping?" + q).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((x) => { if (!x) setTimeout(() => shipCache.delete(key), 15000); return x; }));
    }
    return shipCache.get(key);
  }
  // крайна сума за клиента според настройките на магазина (безплатна доставка над X €, такса за наложен платеж)
  const shipForCustomer = (q, goods) => {
    if (!q) return null;
    const free = S.freeShipOver > 0 && goods >= S.freeShipOver;
    const ship = free ? 0 : q.ship, cod = S.codFeeShown === false ? 0 : q.codFee;
    return { ship, cod, free, total: Math.round((ship + cod) * 100) / 100, q };
  };

  function openShipCalc(opts = {}) {
    const presets = [["Телефон", 0.7], ["Таблет", 1.2], ["Аксесоар", 0.35], ["2 телефона", 1.2], ["Кутия до 3 кг", 3]];
    let w = opts.w || 0.7, cod = opts.cod ?? 0, withCod = opts.cod !== 0;
    openModal(`<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
      <div class="shipcalc">
        <span class="eyebrow">Калкулатор</span>
        <h2>Колко струва доставката?</h2>
        <p class="muted small">${opts.title ? esc(opts.title) + " · " : ""}Цени по публичните тарифи на Еконт и Спиди за пратка от Гоце Делчев. Вземане от магазина е без такса.</p>
        <div class="field"><span>Пратка</span><div class="shipcalc__w" id="scW">${presets.map(([n, kg]) => `<button type="button" class="chip ${kg === w ? "active" : ""}" data-w="${kg}">${n}<small>${String(kg).replace(".", ",")} кг</small></button>`).join("")}</div></div>
        <div class="two">
          <label class="field"><span>Тегло (кг)</span><input class="input" id="scKg" type="number" min="0.1" max="31.5" step="0.1" value="${w}"></label>
          <label class="field"><span>Сума за наложен платеж (€)</span><input class="input" id="scCod" type="number" min="0" step="1" value="${cod || ""}" placeholder="0 = без наложен платеж"></label>
        </div>
        <div class="shipcalc__res" id="scRes" aria-live="polite"></div>
        <p class="muted small">${S.freeShipOver > 0 ? `Безплатна доставка за поръчки над ${eur(S.freeShipOver, true)}. ` : ""}Таксата за наложен платеж е на куриера и се дължи при плащане с наложен платеж. Крайната сума се потвърждава от магазина преди изпращане.</p>
      </div>`);
    const draw = async () => {
      const rows = [["econt", "office"], ["econt", "office", "8015", "до Еконтомат"], ["econt", "address"], ["speedy", "office"], ["speedy", "apt"], ["speedy", "address"]];
      $("#scRes").innerHTML = `<p class="muted small">Изчисляване…</p>`;
      const res = await Promise.all(rows.map(([c, d, o]) => shipQuote(c, d, { w, cod, office: o || "" })));
      if (!$("#scRes")) return;
      const ok = res.filter(Boolean);
      const best = ok.length ? Math.min(...ok.map((q) => q.total)) : null;
      $("#scRes").innerHTML = `<table class="shipcalc__table"><thead><tr><th>Куриер</th><th>Доставка</th>${cod ? "<th>Наложен платеж</th>" : ""}<th>Общо</th></tr></thead><tbody>
        ${rows.map(([c, d, , lbl], i) => { const q = res[i]; return `<tr class="${q && q.total === best ? "best" : ""}"><th><b>${COURIER_NAME[c]}</b><small>${lbl || DEST_NAME[d]}${q?.note ? " · " + esc(q.note) : ""}</small></th>
          ${q ? `<td>${eur(q.ship, true)}</td>${cod ? `<td>${eur(q.codFee, true)}</td>` : ""}<td><b>${eur(q.total, true)}</b></td>` : `<td colspan="${cod ? 3 : 2}" class="muted small">няма връзка с куриера</td>`}</tr>`; }).join("")}
        </tbody></table><p class="muted small">Еконт: публична тарифа (изчислена от Еконт). Спиди: тарифа „Стандарт 24 часа“, обновена ${esc("27.11.2026")}. Цените са с ДДС.</p>`;
    };
    let t;
    const later = () => { clearTimeout(t); t = setTimeout(draw, 350); };
    $("#scW").addEventListener("click", (e) => { const b = e.target.closest("[data-w]"); if (!b) return; w = +b.dataset.w; $("#scKg").value = w; $$("#scW .chip").forEach((x) => x.classList.toggle("active", x === b)); draw(); });
    $("#scKg").addEventListener("input", (e) => { w = Math.min(31.5, Math.max(0.1, Number(e.target.value) || 0.1)); $$("#scW .chip").forEach((x) => x.classList.toggle("active", +x.dataset.w === w)); later(); });
    $("#scCod").addEventListener("input", (e) => { cod = Math.max(0, Number(e.target.value) || 0); later(); });
    draw();
  }

  /* ---------- поръчка ---------- */
  function openCheckout() {
    if (!cartLines().length) return;
    closeDrawers();
    openModal(`<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
      <form class="checkout" id="checkoutForm">
        <h2>Заявка за поръчка</h2>
        <fieldset><legend>1. Данни за контакт</legend>
          <div class="two"><label class="field"><span>Име и фамилия *</span><input class="input" name="name" required autocomplete="name"></label>
          <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required pattern="\\+?[0-9 ]{6,}" title="Само цифри, напр. 0888 123 456" autocomplete="tel"></label></div>
          <label class="field"><span>Имейл <small class="muted">(по избор – ще получиш потвърждение и статуса)</small></span><input class="input" name="email" type="email" autocomplete="email"></label>
          <label class="check small" id="remindRow" hidden><input type="checkbox" name="remind"><span>Напомни ми по имейл, ако не завърша поръчката (еднократно; данните се изтриват до 7 дни)</span></label>
          <label class="check"><input type="checkbox" name="inv" id="invChk"><span>Искам фактура</span></label>
          <div class="inv-box" id="invBox" hidden>
            <div class="two"><label class="field"><span>Фирма / име *</span><input class="input" name="invCo" autocomplete="organization" maxlength="160"></label>
            <label class="field"><span>ЕИК / БУЛСТАТ *</span><input class="input" name="invEik" inputmode="numeric" pattern="[0-9]{9}|[0-9]{10}|[0-9]{13}" title="9, 10 или 13 цифри" maxlength="13"></label></div>
            <div class="two"><label class="field"><span>ДДС номер <small class="muted">(ако има)</small></span><input class="input" name="invVat" placeholder="BG…" maxlength="20" pattern="[A-Za-z]{2}[0-9A-Za-z]{2,13}" title="напр. BG123456789"></label>
            <label class="field"><span>МОЛ *</span><input class="input" name="invMol" maxlength="120"></label></div>
            <label class="field"><span>Адрес по регистрация *</span><input class="input" name="invAddr" maxlength="240"></label>
          </div>
        </fieldset>
        <fieldset><legend>2. Получаване</legend>
          <div class="radio-cards">
            <label class="radio-card"><input type="radio" name="recv" value="pickup" checked><b>${icon("store")} От магазина</b><small>Без такса · Гоце Делчев</small></label>
            <label class="radio-card"><input type="radio" name="recv" value="Еконт"><b>${icon("truck")} Еконт</b><small>До офис или адрес</small></label>
            <label class="radio-card"><input type="radio" name="recv" value="Спиди"><b>${icon("truck")} Спиди</b><small>До офис или адрес</small></label>
          </div>
          <div id="courierFields" hidden>
            <div class="seg"><label><input type="radio" name="dest" value="office" checked><span>До офис</span></label><label id="aptOpt" hidden><input type="radio" name="dest" value="apt"><span>До автомат</span></label><label><input type="radio" name="dest" value="address"><span>До адрес</span></label></div>
            <div id="officeBox" hidden>
              <label class="field"><span>Офис или Еконтомат *</span><input class="input" id="officeQ" placeholder="Търси по град, квартал или улица" autocomplete="off"></label>
              <div class="office-pick" id="officePick" hidden></div>
              <div class="office-list" id="officeList" aria-label="Офиси на Еконт" aria-live="polite"></div>
            </div>
            <div class="two" id="addrFields"><label class="field"><span>Населено място *</span><input class="input" name="city" autocomplete="address-level2"></label>
            <label class="field"><span id="addrLbl">Офис на куриера *</span><input class="input" name="addr" autocomplete="street-address"></label></div>
            <p class="small" id="speedyHint" hidden><a class="link" href="https://www.speedy.bg/bg/speedy-offices" target="_blank" rel="noopener">Намери офис или автомат на Спиди →</a> и впиши името или адреса му.</p>
          </div>
          <p class="muted small" id="recvNote"></p>
        </fieldset>
        <fieldset><legend>3. Плащане</legend><div class="radio-cards" id="payCards"></div></fieldset>
        <label class="field"><span>Бележка към поръчката</span><textarea class="input" name="note" rows="2"></textarea></label>
        <div class="promo-row"><input class="input" id="promoIn" placeholder="Промо код" autocapitalize="characters" autocomplete="off" aria-label="Промо код">
          <button type="button" class="btn btn--ghost" id="promoBtn">Приложи</button></div>
        <p class="small promo-msg" id="promoMsg" aria-live="polite"></p>
        <div class="summary" id="sum"></div>
        <label class="check check--consent"><input type="checkbox" required><span>Съгласен/на съм с <a href="#/legal/terms" target="_blank">общите условия</a> и <a href="#/legal/privacy" target="_blank">политиката за поверителност</a>. *</span></label>
        <button class="btn btn--primary btn--block btn--lg" type="submit">Изпрати заявка за поръчка</button>
        <p class="muted small center">Заявката не те задължава да платиш. Договорът се сключва, когато магазинът потвърди наличността, крайната сума и срока и ти ги приемеш. Цените са с ДДС${DUAL ? `; в лева по курс ${String(S.bgnRate).replace(".", ",")} лв. за 1 €` : ""}. Имаш право на отказ в 14 дни от получаването – <a href="#/legal/returns" target="_blank">условия</a> и <a href="#/withdraw" target="_blank">функция за отказ</a>.</p>
      </form>`);
    const f = $("#checkoutForm");
    let lastCourier = null, promo = null, office = null, quote = null, quoteKey = "";
    if (ACC.user) { // попълване от профила
      const u = ACC.user, a = u.address || {}, set = (n, v) => { if (v && f[n] && !f[n].value) f[n].value = v; };
      set("name", u.name); set("phone", u.phone); set("email", u.email);
      if (u.invoice?.company) { f.inv.checked = true; $("#invBox").hidden = false; set("invCo", u.invoice.company); set("invEik", u.invoice.eik); set("invVat", u.invoice.vat); set("invMol", u.invoice.mol); set("invAddr", u.invoice.address); }
      const rv = { econt: "Еконт", speedy: "Спиди", pickup: "pickup" }[a.method];
      if (rv) setTimeout(() => { const r = f.querySelector(`[name=recv][value="${rv}"]`); if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); } set("city", a.city); set("addr", a.street); }, 0);
    }
    const promoDisc = (sub) => {
      if (!promo) return 0;
      const elig = cartLines().reduce((s, l) => { const { p, v } = lineInfo(l); return s + (promo.scope === "all" || p.cat === promo.scope ? v.price * l.qty : 0); }, 0);
      if (!elig || sub < promo.min) return 0;
      return Math.round(Math.min(elig, promo.kind === "fixed" ? promo.value : elig * promo.value / 100) * 100) / 100;
    };
    const upd = () => {
      const recv = f.recv.value, courier = recv !== "pickup", dest = f.dest.value;
      const econtOffice = recv === "Еконт" && dest === "office";
      $("#courierFields").hidden = !courier;
      $("#officeBox").hidden = !econtOffice;
      $("#addrFields").hidden = econtOffice;
      $("#aptOpt").hidden = recv !== "Спиди";
      if (recv !== "Спиди" && dest === "apt") { f.dest.value = "office"; return upd(); }
      $("#speedyHint").hidden = !(recv === "Спиди" && dest !== "address");
      f.city.required = f.addr.required = courier && !econtOffice;
      if (econtOffice && !OFFICES) loadOffices();
      $("#addrLbl").textContent = dest === "office" ? "Офис на куриера *" : dest === "apt" ? "Автомат на Спиди *" : "Адрес (улица, №, вх., ап.) *";
      $("#recvNote").innerHTML = courier
        ? `Цената на доставката е по публичната тарифа на ${recv}. Магазинът потвърждава сумата и срока преди изпращане. <button type="button" class="link-btn" id="shipCmp">Сравни куриерите</button>`
        : esc(`Вземане от ${S.address} след потвърждение, че избраната конфигурация е готова.`);
      if (lastCourier !== courier) {
        const pays = courier ? [["Наложен платеж", "Плащане при получаване"]] : [["Плащане в магазина", "При вземане на място"]];
        $("#payCards").innerHTML = pays.map(([v, s], i) => `<label class="radio-card"><input type="radio" name="pay" value="${v}" ${i === 0 ? "checked" : ""}><b>${v}</b><small>${s}</small></label>`).join("");
        lastCourier = courier;
      }
      const sub = subtotal(), disc = promoDisc(sub);
      const c = recv === "Еконт" ? "econt" : "speedy", w = shipWeight(cartLines());
      const tariff = courier && shipMode() === "tariff";
      let fee = !courier ? 0 : S.freeShipOver > 0 && sub - disc >= S.freeShipOver ? 0 : dest === "address" ? S.deliveryAddress : S.deliveryOffice, codFee = 0, shipInfo = "";
      if (tariff) {
        const payCod = (f.pay?.value || "Наложен платеж") === "Наложен платеж";
        const params = { office: econtOffice && office ? office[0] : "", city: dest === "address" ? f.city.value : "", w, cod: payCod ? Math.max(0, sub - disc) : 0 };
        const key = [c, dest, params.office, params.city.trim().toLowerCase(), w, Math.round(params.cod)].join("|");
        if (key !== quoteKey) {
          quoteKey = key; quote = undefined;
          shipQuote(c, dest, params).then((q) => { if (quoteKey === key && $("#checkoutForm")) { quote = q; upd(); } });
        }
        const sc = quote ? shipForCustomer(quote, sub - disc) : null;
        if (sc) { fee = sc.ship; codFee = sc.cod; shipInfo = `${recv} ${econtOffice && office && office[5] === "a" ? "до Еконтомат" : DEST_NAME[dest]} · ~${String(w).replace(".", ",")} кг${sc.free ? " · безплатна доставка" : ""}`; }
        else fee = quote === undefined ? "…" : null;
      }
      if (promo) $("#promoMsg").innerHTML = disc ? `✓ Код <b>${esc(promo.code)}</b>: −${eur(disc, true)}${promo.title ? ` · ${esc(promo.title)}` : ""}`
        : `Код <b>${esc(promo.code)}</b> важи ${promo.min ? `при поръчка над ${eur(promo.min, true)}` : ""}${promo.scope !== "all" ? ` за ${esc((CAT_NAMES[promo.scope] || "").toLowerCase())}` : ""}.`;
      $("#sum").innerHTML = `
        ${cartLines().map((l) => { const { p, v } = lineInfo(l); return `<div class="row small"><span>${esc(p.name)}${varLabel(v) ? ` <span class="muted">(${esc(varLabel(v))})</span>` : ""} × ${l.qty}</span><span>${eur(v.price * l.qty, true)}</span></div>`; }).join("")}
        <hr><div class="row"><span class="muted">Стоки</span><span>${eur(sub, true)}</span></div>
        ${courier ? freeShipBar(sub - disc) : ""}
        ${disc ? `<div class="row promo-line"><span>Отстъпка (${esc(promo.code)})</span><span>−${eur(disc, true)}</span></div>` : ""}
        <div class="row"><span class="muted">Доставка${shipInfo ? `<small class="ship-info">${esc(shipInfo)}</small>` : ""}</span><span>${fee === "…" ? `<span class="muted">изчисляване…</span>` : fee === 0 ? "Без такса" : fee == null ? "Предстои уточняване" : eur(fee, true)}</span></div>
        ${codFee ? `<div class="row"><span class="muted">Такса наложен платеж<small class="ship-info">на куриера</small></span><span>${eur(codFee, true)}</span></div>` : ""}
        <div class="row row--total"><span>Общо${fee == null || fee === "…" ? " <small class=\"muted\">(без доставка)</small>" : ""}</span><span>${eur(sub - disc + (typeof fee === "number" ? fee : 0) + codFee, true)} ${bgnHtml(sub - disc + (typeof fee === "number" ? fee : 0) + codFee)}</span></div>`;
      return { courier, fee: typeof fee === "number" ? fee : null, codFee, sub, disc, econtOffice, shipInfo };
    };
    f.addEventListener("change", (e) => { if (e.target.id !== "officeQ" && e.target.id !== "promoIn") upd(); });
    // фактура
    $("#invChk").addEventListener("change", () => {
      const on = $("#invChk").checked; $("#invBox").hidden = !on;
      ["invCo", "invEik", "invMol", "invAddr"].forEach((n) => (f[n].required = on));
      if (on) f.invCo.focus();
    });
    // напомняне: показва се, след като клиентът въведе имейл; записва се само ако е отметнато
    const emailOk = () => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim());
    let remindSent = "";
    const syncRemind = () => {
      $("#remindRow").hidden = !emailOk();
      const key = f.remind.checked && emailOk() ? f.email.value.trim().toLowerCase() : "";
      if (key !== remindSent) { if (key || remindSent) saveCartReminder(key, !!key); remindSent = key; }
    };
    f.email.addEventListener("input", () => { $("#remindRow").hidden = !emailOk(); });
    f.email.addEventListener("change", syncRemind);
    f.remind.addEventListener("change", syncRemind);
    let cityT; f.city.addEventListener("input", () => { clearTimeout(cityT); cityT = setTimeout(upd, 600); });
    f.addEventListener("click", (e) => { if (e.target.closest("#shipCmp")) { const sub = subtotal(); openShipCalc({ w: shipWeight(cartLines()), cod: sub, title: "Твоята поръчка" }); } });
    upd();

    // промо код
    const applyPromo = async () => {
      const code = $("#promoIn").value.trim().toUpperCase();
      if (!code) { promo = null; $("#promoMsg").textContent = ""; return upd(); }
      $("#promoBtn").disabled = true;
      let r = null;
      try { r = await fetch(`/api/orders?promo=${encodeURIComponent(code)}`); } catch {}
      $("#promoBtn").disabled = false;
      if (r && r.ok) { promo = await r.json(); track("Промо код"); }
      else { promo = null; $("#promoMsg").textContent = r && r.status === 404 ? "Този код не е валиден или е изтекъл." : "Кодът не може да се провери в момента."; }
      upd();
    };
    $("#promoBtn").addEventListener("click", applyPromo);
    $("#promoIn").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyPromo(); } });

    // офиси на Еконт
    const showOffices = () => {
      const list = OFFICES || [], q = norm($("#officeQ").value).trim();
      const toks = q.split(/\s+/).filter(Boolean);
      const hits = !toks.length ? [] : list.filter((o) => { const t = norm(`${o[2]} ${o[1]} ${o[4]} ${o[3]}`); return toks.every((x) => t.includes(x)); })
        .sort((a, b) => (norm(a[2]).startsWith(toks[0]) ? 0 : 1) - (norm(b[2]).startsWith(toks[0]) ? 0 : 1)).slice(0, 40);
      $("#officeList").innerHTML = !OFFICES ? `<p class="muted small">Зареждане на офисите…</p>`
        : !toks.length ? `<p class="muted small">Започни да пишеш – напр. „Гоце Делчев“ или „София Младост“.</p>`
        : hits.length ? hits.map((o) => `<button type="button" class="office" data-office="${esc(o[0])}">
            <b>${esc(o[1])}</b>${o[5] === "a" ? ' <span class="office__aps">Еконтомат</span>' : ""}<small>${esc(o[2])}${o[4] ? ", " + esc(o[4]) : ""}</small></button>`).join("")
        : `<p class="muted small">Няма намерени офиси. Опитай само с името на града.</p>`;
    };
    const pickOffice = (o) => {
      office = o;
      $("#officePick").hidden = !o; $("#officeQ").closest(".field").hidden = !!o; $("#officeList").hidden = !!o;
      if (o) $("#officePick").innerHTML = `${icon("pin")}<span><b>Еконт ${esc(o[1])}</b>${o[5] === "a" ? " (Еконтомат)" : ""}<small>${esc(o[2])}${o[4] ? ", " + esc(o[4]) : ""}</small></span><button type="button" class="link-btn" id="officeChange">Смени</button>`;
    };
    function loadOffices() {
      if (OFFICES) return showOffices();
      showOffices();
      (officesPromise ||= fetch("assets/offices-econt.json").then((r) => r.json()).then((d) => (OFFICES = d.offices)).catch(() => (OFFICES = [])))
        .then(() => { if (!OFFICES.length) { $("#officeBox").hidden = true; $("#addrFields").hidden = false; f.city.required = f.addr.required = true; } else showOffices(); });
    }
    $("#officeQ").addEventListener("input", showOffices);
    $("#officeBox").addEventListener("click", (e) => {
      const b = e.target.closest("[data-office]");
      if (b) { pickOffice(OFFICES.find((o) => o[0] === b.dataset.office)); upd(); }
      if (e.target.closest("#officeChange")) { pickOffice(null); $("#officeQ").focus(); showOffices(); }
    });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const { courier, fee, codFee, sub, disc, econtOffice, shipInfo } = upd();
      if (econtOffice && !office) { $("#officeQ").focus(); $("#officeList").innerHTML = `<p class="small promo-msg">Избери офис на Еконт от списъка.</p>`; return; }
      if (promo) {
        const r = await fetch(`/api/orders?promo=${encodeURIComponent(promo.code)}`).catch(() => null);
        if (r && r.status === 404) { promo = null; upd(); $("#promoMsg").textContent = "Промо кодът вече не е валиден – провери новата сума."; return; }
      }
      const fd = Object.fromEntries(new FormData(f));
      const num = refNo("GD");
      const items = cartLines().map((l) => { const { p, v } = lineInfo(l); return `• ${p.name}${varLabel(v) ? ` (${varLabel(v)})` : ""} – арт. ${v.id} × ${l.qty} = ${eur(v.price * l.qty, true)}`; });
      const recvTxt = econtOffice ? `Еконт, до офис: ${office[1]}${office[5] === "a" ? " (Еконтомат)" : ""} [код ${office[0]}], ${office[2]}${office[4] ? ", " + office[4] : ""}`
        : courier ? `${fd.recv}, ${DEST_NAME[fd.dest] || "до офис"}: ${fd.city}, ${fd.addr}` : `Вземане от магазина (${S.address})`;
      const total = Math.round((sub - disc + (fee || 0) + (codFee || 0)) * 100) / 100;
      const invoice = fd.inv ? { company: fd.invCo.trim(), eik: fd.invEik.trim(), vat: (fd.invVat || "").trim().toUpperCase(), mol: fd.invMol.trim(), address: fd.invAddr.trim() } : null;
      const text = [`Заявка за поръчка № ${num}`, "", ...items, "", `Стоки: ${eur(sub, true)}`, disc ? `Отстъпка (код ${promo.code}): −${eur(disc, true)}` : false,
        `Доставка: ${fee === 0 ? "без такса" : fee == null ? "предстои уточняване" : eur(fee, true)}${shipInfo ? ` (${shipInfo}, по тарифа на куриера)` : ""}`,
        codFee ? `Такса наложен платеж (куриер): ${eur(codFee, true)}` : false, `Общо: ${eur(total, true)}${DUAL ? ` (${bgn(total)})` : ""}`, "",
        `Клиент: ${fd.name}`, `Телефон: ${fd.phone}`, fd.email ? `Имейл: ${fd.email}` : false, `Получаване: ${recvTxt}`, `Плащане: ${fd.pay}`,
        fd.note ? `Бележка: ${fd.note}` : false,
        ...(invoice ? ["", "ФАКТУРА:", `Фирма: ${invoice.company}`, `ЕИК: ${invoice.eik}`, invoice.vat ? `ДДС №: ${invoice.vat}` : "Без ДДС регистрация", `МОЛ: ${invoice.mol}`, `Адрес: ${invoice.address}`] : [])].filter((x) => x !== false).join("\n");
      const btn = f.querySelector("[type=submit]");
      btn.disabled = true; btn.textContent = "Изпращане…";
      track("Изпратена заявка за поръчка");
      const sent = await sendToStore(`Нова поръчка ${num} – ${eur(total, true)}`, text, {
        type: "order", ref: num, title: `${cartLines().length} продукт(а) – ${eur(total, true)}`, ...(disc ? { promo: promo.code, discount: disc } : {}),
        customer: { name: fd.name, phone: fd.phone, email: fd.email || "" },
        items: cartLines().map((l) => { const { p, v } = lineInfo(l); return { id: v.id, name: p.name, variant: varLabel(v), qty: l.qty, price: v.price }; }),
        total, delivery: recvTxt, payment: fd.pay, cid: cartId(), ...(invoice ? { invoice } : {}) });
      if (sent && sent.gone) {
        btn.disabled = false; btn.textContent = "Изпрати заявка за поръчка";
        toast("Някои продукти вече нямат наличност – махни ги от количката");
        alert(`Тези продукти вече нямат наличност и не могат да се поръчат:\n\n${sent.gone.join("\n")}\n\nМахни ги от количката и опитай пак.`);
        return;
      }
      store.set("cartId", "");
      const ref = typeof sent === "string" ? sent : num;
      const orders = store.get("orders", []);
      orders.push({ num: ref, phone: fd.phone, date: new Date().toISOString(), text });
      store.set("orders", orders.slice(-20)); accLinkNew();
      state.cart = []; saveState("cart"); renderCart();
      $("#modalBox").innerHTML = `<button class="icon-btn modal__close" data-close aria-label="Затвори">${icon("close")}</button>
        <div class="success">
          <div class="success__check">${icon("check")}</div>
          <h2>Благодарим, ${esc(fd.name.split(" ")[0])}!</h2>
          <p>Номер на заявката: <b>${ref}</b></p>
          ${sent
            ? `<p class="muted">Заявката е получена. Ще се свържем с теб на <b>${esc(fd.phone)}</b>, за да потвърдим наличността, сумата и срока.</p>
               <div class="row-btns"><button class="btn btn--primary" data-close>Продължи пазаруването</button>
               ${typeof sent === "string" ? `<a class="btn btn--ghost" href="${trackLink(ref, fd.phone)}">${icon("search")} Проследи поръчката</a>` : ""}</div>`
            : `<p class="muted">Остава една стъпка – изпрати заявката, за да я получим:</p>
               <div class="row-btns"><a class="btn btn--primary" href="${mailto(`Поръчка ${num}`, text)}">${icon("mail")} Изпрати заявката</a>
               <a class="btn btn--ghost" href="tel:${tel}">${icon("phone")} Обади се</a></div>
               <p class="muted small">Или се обади на ${esc(S.phone)} и кажи номера на заявката.</p>`}
        </div>`;
    });
  }

  /* ---------- изпращане ---------- */
  function refNo(prefix) {
    const d = new Date();
    return `${prefix}-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${Math.floor(1000 + Math.random() * 9000)}`;
  }
  // Връща номера (string), когато заявката е записана в магазина, true – при Formspree, false – ако не е изпратена.
  async function sendToStore(subject, text, data) {
    try {
      const r = await fetch("/api/orders", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, text }), signal: AbortSignal.timeout?.(8000),
      });
      if (r.ok) { const j = await r.json(); if (j.ok) return j.ref || true; }
      if (r.status === 409) { const j = await r.json().catch(() => ({})); if (j.error === "out_of_stock") return { gone: j.items || [] }; }
    } catch {}
    if (!S.orderEndpoint) return false;
    try {
      const r = await fetch(S.orderEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ _subject: subject, message: text, ...data }),
      });
      return r.ok;
    } catch { return false; }
  }
  const trackLink = (ref, phone) => `#/track?ref=${encodeURIComponent(ref)}&phone=${String(phone || "").replace(/\D/g, "").slice(-4)}`;

  /* ================= ПРОСЛЕДЯВАНЕ ================= */
  function pageTrack(q) {
    setTitle("Проследи поръчка или ремонт");
    const mine = store.get("orders", []).filter((o) => o.phone).slice(-3).reverse();
    view.innerHTML = `<section class="container page">
      ${crumbs([["Проследяване"]])}
      <div class="svc-grid">
        <div>
          <h1>Проследи поръчка или ремонт</h1>
          <p class="muted">Въведи номера, който получи (напр. GD-261124-1234 или R-261124-1234), и последните 4 цифри от телефона, с който е направена заявката.</p>
          ${mine.length ? `<div class="track-mine"><b class="small">Твоите последни заявки</b>${mine.map((o) => `<a class="chip" href="${trackLink(o.num, o.phone)}">${esc(o.num)}</a>`).join("")}</div>` : ""}
          <div class="info-cards">
            <div class="info-card">${icon("phone")}<div><b>Имаш въпрос?</b><p class="muted">Обади се на <a href="tel:${tel}">${esc(S.phone)}</a> или пиши ни и кажи номера на заявката.</p>${chatApps().length ? `<div class="msg-apps">${chatBtns("Здравейте, въпрос за заявка № ")}</div>` : ""}</div></div>
          </div>
        </div>
        <div>
          <form class="form-card" id="trackForm">
            <h2>Статус на заявка</h2>
            <label class="field"><span>Номер *</span><input class="input" name="ref" required value="${esc(q.get("ref") || "")}" placeholder="GD-261124-1234" autocapitalize="characters"></label>
            <label class="field"><span>Последни 4 цифри от телефона *</span><input class="input" name="phone" required inputmode="numeric" pattern="\\d{4}" maxlength="4" value="${esc(q.get("phone") || "")}" placeholder="3338"></label>
            <button class="btn btn--primary btn--block" type="submit">${icon("search")} Провери статуса</button>
          </form>
          <div id="trackRes" aria-live="polite"></div>
        </div>
      </div>
    </section>`;
    const f = $("#trackForm");
    f.addEventListener("submit", (e) => { e.preventDefault(); lookup(); });
    if (q.get("ref") && q.get("phone")) lookup();
    let poll = 0, lastSig = "";
    async function lookup(silent) {
      const ref = f.ref.value.trim().toUpperCase(), phone = f.phone.value.replace(/\D/g, "");
      const out = $("#trackRes");
      if (!out) return;
      if (!ref || phone.length !== 4) { out.innerHTML = `<p class="muted">Въведи номера и 4 цифри от телефона.</p>`; return; }
      if (!silent) out.innerHTML = `<p class="muted">Проверка…</p>`;
      let res, data;
      try { res = await fetch(`/api/orders?ref=${encodeURIComponent(ref)}&phone=${phone}`); data = await res.json(); } catch {}
      if (!res || !res.ok) {
        if (silent) return;
        out.innerHTML = `<div class="form-card"><p><b>${res?.status === 404 ? "Не открихме заявка с тези данни." : res?.status === 429 ? "Твърде много опити. Опитай пак след малко." : "Проследяването не е достъпно в момента."}</b></p>
          <p class="muted small">Провери номера и цифрите или се обади на <a href="tel:${tel}">${esc(S.phone)}</a>.</p></div>`;
        return;
      }
      const sig = data.status + "|" + data.history.length + "|" + data.tracking;
      if (silent && sig === lastSig) return;
      lastSig = sig;
      if (!silent) track("Проследяване");
      if (!silent && ACC.user && !ACC.orders.some((o) => o.ref === data.ref)) accApi({ action: "link", refs: [{ ref: data.ref, phone }] }).then((d) => { ACC.orders = d.orders || ACC.orders; }).catch(() => {});
      const d = (s) => new Date(s).toLocaleString("bg-BG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      const kind = data.type === "order" ? "Поръчка" : data.type === "repair" ? "Ремонт" : "Запитване";
      const done = ["done", "cancelled"].includes(data.status);
      out.innerHTML = `<div class="form-card track-card">
        <div class="track-card__head"><span class="muted small">${kind} ${esc(data.ref)}</span>
          <span class="track-status track-status--${esc(data.status)}">${esc(data.statusLabel)}</span></div>
        ${data.steps ? `<ol class="tl" style="--n:${data.steps.labels.length}" aria-label="Етапи">${data.steps.labels.map((l, i) => `<li class="${i < data.steps.at || (i === data.steps.at && done) ? "done" : i === data.steps.at ? "now" : ""}"${i === data.steps.at ? ' aria-current="step"' : ""}><i aria-hidden="true">${i < data.steps.at || done ? "✓" : i + 1}</i><span>${esc(l)}</span></li>`).join("")}</ol>` : ""}
        ${!done ? `<div class="push-box" id="pushBox"></div>` : ""}
        ${data.items?.length ? `<ul class="track-items">${data.items.map((i) => `<li>${esc(i.name)}${i.variant ? ` <span class="muted">(${esc(i.variant)})</span>` : ""} × ${i.qty}</li>`).join("")}</ul>` : ""}
        ${data.appointment ? `<p class="small"><span class="muted">Час в сервиза:</span> <b>${esc(new Date(data.appointment).toLocaleString("bg-BG", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }))}</b></p>` : ""}
        ${data.device ? `<p class="small"><span class="muted">Устройство:</span> ${esc(data.device)}</p>` : ""}
        ${data.total != null ? `<p class="small"><span class="muted">Сума:</span> <b>${eur(data.total, true)}</b></p>` : ""}
        ${data.delivery ? `<p class="small"><span class="muted">Получаване:</span> ${esc(data.delivery)}</p>` : ""}
        ${data.tracking ? `<p class="small"><span class="muted">Товарителница:</span> <b>${esc(data.tracking)}</b></p>` : ""}
        <h3 class="track-h">История</h3>
        <ol class="track-steps">${data.history.slice().reverse().map((h, i) => `<li class="${i === 0 && !done ? "now" : ""}"><b>${esc(h.label)}</b><span class="muted small">${d(h.at)}</span>${h.note ? `<p class="small">${esc(h.note)}</p>` : ""}</li>`).join("")}</ol>
        ${!done ? `<p class="muted small track-live">Страницата се обновява сама на всяка минута.</p>` : ""}
      </div>`;
      if (silent) toast("Има ново по заявката: " + data.statusLabel);
      if (!done) pushUi($("#pushBox"), ref, phone);
      clearInterval(poll);
      if (!done) poll = setInterval(() => { if (!view.contains(out) || !document.body.contains(out)) return clearInterval(poll); if (!document.hidden) lookup(true); }, 60000);
    }
  }

  // ---------- push известия за статуса на заявка ----------
  const pushRefs = () => store.get("pushrefs", []);
  const b64u = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  async function pushUi(box, ref, phone) {
    if (!box) return;
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent), standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && /^https?:$/.test(location.protocol);
    if (!can) {
      box.innerHTML = ios && !standalone
        ? `<p class="small">${icon("bell")} <b>Известия на iPhone:</b> натисни „Сподели“ → „Добави към началния екран“, отвори GDMobil от иконата и провери заявката оттам.</p>`
        : `<p class="small muted">${icon("bell")} Този браузър не поддържа известия. Ще ти се обадим, когато е готово.</p>`;
      return;
    }
    const on = pushRefs().includes(ref) && Notification.permission === "granted";
    box.innerHTML = on
      ? `<p class="small"><b>${icon("bell")} Известията са включени</b> – ще ти пишем на това устройство при всяка промяна.</p><button type="button" class="link-btn small" id="pushOff">Спри известията</button>`
      : Notification.permission === "denied"
        ? `<p class="small muted">${icon("bell")} Известията за сайта са забранени в браузъра. Разреши ги от настройките на сайта (иконата до адреса), за да получаваш новини по заявката.</p>`
        : `<button type="button" class="btn btn--primary btn--block" id="pushOn">${icon("bell")} Извести ме, когато има промяна</button><p class="small muted">Например „Готов за вземане“. Без имейл и без регистрация.</p>`;
    $("#pushOn", box)?.addEventListener("click", async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = "Включване…";
      try {
        if ((await Notification.requestPermission()) !== "granted") throw new Error("denied");
        const limit = (pr) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 15000))]);
        const reg = await limit((await navigator.serviceWorker.getRegistration()) ? navigator.serviceWorker.ready : navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready));
        const { key } = await (await fetch("/api/orders?vapid=1")).json();
        const sub = await limit((async () => (await reg.pushManager.getSubscription()) || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }))());
        const r = await fetch("/api/orders?push=1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref, phone, sub: sub.toJSON(), test: true }) });
        if (!r.ok) throw new Error("save");
        store.set("pushrefs", [...new Set([...pushRefs(), ref])].slice(-10));
        track("Push известия");
        toast("🔔 Известията са включени");
      } catch (err) {
        toast(err.message === "denied" ? "Известията не са разрешени в браузъра" : "Не успяхме да включим известията. Опитай пак.");
      }
      pushUi(box, ref, phone);
    });
    $("#pushOff", box)?.addEventListener("click", async () => {
      try {
        const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
        if (sub) await fetch("/api/orders?push=1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref, phone, off: true, endpoint: sub.endpoint }) });
      } catch {}
      store.set("pushrefs", pushRefs().filter((x) => x !== ref));
      toast("Известията за " + ref + " са спрени");
      pushUi(box, ref, phone);
    });
  }

  const mailto = (subject, text) => `mailto:${S.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;

  /* ---------- любими и сравнение ---------- */
  function toggleFav(slug) {
    const i = state.favs.indexOf(slug);
    if (i > -1) state.favs.splice(i, 1);
    else { state.favs.unshift(slug); toast("♥ Добавено в любими"); bump("#favBtn"); }
    saveState("favs"); renderFavs(); syncButtons();
    accSync({ favs: state.favs });
  }
  function toggleCompare(slug) {
    const i = state.compare.indexOf(slug);
    if (i > -1) state.compare.splice(i, 1);
    else {
      if (state.compare.length >= 4) return toast("Може да сравняваш до 4 модела", "#/compare", "Към сравнението");
      state.compare.push(slug);
      toast(`⇄ Добавено за сравнение (${state.compare.length})`, "#/compare", "Сравни");
    }
    saveState("compare"); setCount("#cmpCount", state.compare.length); syncButtons();
    if (parseRoute().parts[0] === "compare") pageCompare();
  }
  function syncButtons() {
    $$("[data-fav]").forEach((b) => { const on = isFav(b.dataset.fav); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    $$("[data-cmp]").forEach((b) => b.classList.toggle("on", inCmp(b.dataset.cmp)));
    const r = parseRoute();
    if (r.parts[0] === "p" && BY_SLUG.get(r.parts[1])) syncProductTools(BY_SLUG.get(r.parts[1]));
  }
  function renderFavs() {
    setCount("#favCount", state.favs.length);
    const list = state.favs.map((s) => BY_SLUG.get(s)).filter(Boolean);
    $("#favItems").innerHTML = list.length
      ? list.map((p) => `<div class="line">
          <a class="line__img" href="#/p/${p.slug}">${imgTag(p.img, p.name)}</a>
          <div class="line__mid"><a class="line__name" href="#/p/${p.slug}">${esc(p.name)}</a><div class="line__var">${p.min == null ? "Цена при запитване" : (p.variants.length > 1 ? "от " : "") + eur(p.min)}</div></div>
          <div class="line__right"><a class="btn btn--primary btn--sm" href="#/p/${p.slug}">Виж</a><button class="link-btn" data-fav="${p.slug}">Премахни</button></div>
        </div>`).join("")
      : `<div class="drawer__empty"><div class="big">♡</div><p>Още нямаш любими продукти.</p></div>`;
  }
  function setCount(sel, n) {
    [sel, sel === "#cartCount" ? "#cartCount2" : null].filter(Boolean).forEach((x) => { const c = $(x); if (c) { c.textContent = n; c.dataset.zero = n === 0; } });
  }

  /* ---------- търсене с подсказки ---------- */
  function saveSearch(q) { store.set("searches", [q, ...store.get("searches", []).filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 6)); }
  let openSearch = () => {}, closeSearch = () => {};
  function initSearch() {
    const inp = $("#searchInput"), box = $("#suggest"), hdr = $("#header"), tgl = $("#searchToggle");
    let idx = -1;
    const mob = matchMedia("(max-width: 760px)");
    const sugTop = () => document.documentElement.style.setProperty("--sug-top", Math.round($("#searchForm").getBoundingClientRect().bottom + 6) + "px");
    openSearch = () => {
      hdr.classList.add("is-search"); tgl.setAttribute("aria-expanded", "true");
      if (mob.matches) { document.body.classList.add("search-full"); sugTop(); }
      requestAnimationFrame(() => inp.focus());
    };
    closeSearch = () => {
      if (!hdr.classList.contains("is-search")) return;
      hdr.classList.remove("is-search"); tgl.setAttribute("aria-expanded", "false");
      document.body.classList.remove("search-full");
      box.hidden = true; inp.blur();
    };
    tgl.addEventListener("click", () => (hdr.classList.contains("is-search") ? closeSearch() : openSearch()));
    $("#searchClose").addEventListener("click", () => { inp.value = ""; closeSearch(); tgl.focus(); });
    const POPULAR = ["iPhone 17 Pro", "Galaxy S26 Ultra", "Xiaomi 17", "Redmi Note 15", "калъф", "протектор", "зарядно", "слушалки"];
    const render = () => {
      const toks = tokens(inp.value);
      if (!toks.length) {
        if (document.activeElement !== inp) { box.hidden = true; return; }
        const rec = store.get("searches", []);
        box.innerHTML = `${rec.length ? `<div class="sug__h">${icon("history")} Последни търсения <button type="button" class="link-btn" data-clear-s>Изчисти</button></div>
          <div class="sug__chips">${rec.map((q) => `<a class="chip" href="#/c/all?q=${encodeURIComponent(q)}">${esc(q)}</a>`).join("")}</div>` : ""}
          <div class="sug__h">${icon("trend")} Популярни</div>
          <div class="sug__chips">${POPULAR.map((q) => `<a class="chip" href="#/c/all?q=${encodeURIComponent(q)}">${esc(q)}</a>`).join("")}</div>`;
        box.hidden = false;
        return;
      }
      const nq = norm(inp.value).trim();
      const quick = [];
      if (nq.length >= 3) {
        Object.entries(CAT_NAMES).forEach(([k, n]) => { if (k !== "all" && norm(n).startsWith(nq)) quick.push([`#/c/${k}`, n, "Категория"]); });
        Object.keys(SUB_RANK).forEach((n) => { if (norm(n).startsWith(nq)) quick.push([`#/c/accessories?sub=${encodeURIComponent(n)}`, n, "Аксесоари"]); });
        const svc = /^(рем|серв|счуп|смян|поправ)/.test(nq);
        (window.REPAIR_COLS || []).forEach((c) => { if (c.slug && (svc && quick.length < 2 || norm(c.name).startsWith(nq) || norm(c.repair).includes(nq))) quick.push([`#/service?rp=${c.slug}`, c.repair, "Сервиз"]); });
        const pr = PL_ALL().filter((r) => toks.every((t) => norm(plName(r)).includes(t))).sort((a, b) => plName(a).length - plName(b).length).slice(0, 2);
        pr.forEach((r) => quick.push([`#/service?pl=${slugify(r.b + " " + r.m)}`, `Ремонт на ${plName(r)}`, "Цени за ремонт"]));
      }
      const quickHtml = quick.length ? `<div class="sug__quick">${quick.slice(0, 4).map(([h, t, k]) => `<a class="sug sug--q" href="${h}"><span class="sug__ic">${icon(k === "Категория" || k === "Аксесоари" ? "filter" : "wrench")}</span><span><b>${esc(t)}</b><small>${esc(k)}</small></span></a>`).join("")}</div>` : "";
      const res = PRODUCTS.filter((p) => matches(p, toks)).sort((a, b) => (a.cat === "accessories") - (b.cat === "accessories") || (b.min ?? 0) - (a.min ?? 0));
      idx = -1;
      box.innerHTML = quickHtml + (res.length
        ? res.slice(0, mob.matches ? 10 : 6).map((p) => `<a href="#/p/${p.slug}" class="sug">${imgTag(p.img, "")}<span><b>${esc(p.name)}</b><small>${esc(CAT_NAMES[p.cat])} · ${p.min == null ? "при запитване" : (p.variants.length > 1 ? "от " : "") + eur(p.min)}</small></span></a>`).join("") +
          `<a class="sug sug--all" href="#/c/all?q=${encodeURIComponent(inp.value.trim())}">Всички резултати (${res.length}) →</a>`
        : quick.length ? "" : `<div class="sug sug--none">Няма резултати за „${esc(inp.value)}“</div>`);
      box.hidden = false;
    };
    inp.addEventListener("input", render);
    inp.addEventListener("focus", () => { if (mob.matches && !hdr.classList.contains("is-search")) openSearch(); render(); });
    inp.addEventListener("keydown", (e) => {
      const items = $$(".sug[href]", box);
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
        e.preventDefault();
        idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items.forEach((a, i) => a.classList.toggle("on", i === idx));
      } else if (e.key === "Enter" && idx > -1) { e.preventDefault(); box.hidden = true; go(items[idx].getAttribute("href")); }
      else if (e.key === "Escape") { closeSearch(); tgl.focus(); }
    });
    document.addEventListener("click", (e) => {
      if (e.target.closest("#searchForm, #searchToggle")) return;
      box.hidden = true;
      if (!inp.value.trim()) closeSearch();
    });
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      if (e.target.closest("[data-clear-s]")) { store.set("searches", []); render(); return; }
      if (e.target.closest("a") && inp.value.trim()) saveSearch(inp.value.trim());
      if (e.target.closest("a")) closeSearch();
    });
    $("#searchForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const q = inp.value.trim();
      if (q) saveSearch(q);
      closeSearch();
      // в каталога търси в текущата категория (на телефон там няма второ поле за търсене)
      const rp = parseRoute(), ck = rp.parts[0] === "c" && CAT_NAMES[rp.parts[1]] ? rp.parts[1] : "all";
      go(q ? `#/c/${ck}?q=${encodeURIComponent(q)}` : `#/c/${ck}`);
    });
  }

  /* ---------- модал / чекмеджета ---------- */
  let lastFocus = null;
  function openModal(html, cls = "") {
    lastFocus = document.activeElement;
    const box = $("#modalBox");
    box.className = "modal__box " + cls;
    box.onclick = null; box.onkeydown = null;
    box.innerHTML = html;
    const mh = box.querySelector("h1, h2, h3");
    $("#modal").setAttribute("aria-label", (mh?.textContent || "Прозорец").trim().slice(0, 80));
    $("#modal").classList.add("open"); $("#modal").setAttribute("aria-hidden", "false");
    document.body.classList.add("lock");
    box.scrollTop = 0;
    setTimeout(() => $(".modal__close", box)?.focus(), 30);
  }
  function closeModal() {
    if (!$("#modal").classList.contains("open")) return;
    $("#modal").classList.remove("open"); $("#modal").setAttribute("aria-hidden", "true");
    if (!$(".drawer.open")) document.body.classList.remove("lock");
    lastFocus?.focus?.({ preventScroll: true });
  }
  function openDrawer(id) {
    closeDrawers(true);
    const d = $("#" + id);
    d.classList.add("open"); d.setAttribute("aria-hidden", "false");
    $("#overlay").hidden = false; document.body.classList.add("lock");
    setTimeout(() => $("[data-close]", d)?.focus(), 50);
  }
  function closeDrawers(keep) {
    $$(".drawer").forEach((d) => { d.classList.remove("open"); d.setAttribute("aria-hidden", "true"); });
    if (!keep) { $("#overlay").hidden = true; if (!$("#modal.open")) document.body.classList.remove("lock"); }
  }

  let toastT;
  function toast(msg, href, label) {
    const t = $("#toast");
    t.innerHTML = esc(msg) + (href ? ` <a href="${href}" ${href === "#cart" ? "data-opencart" : ""}>${esc(label)}</a>` : "");
    t.classList.add("show");
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2800);
  }
  function bump(sel) { const b = $(sel); b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); }

  /* ---------- структурирани данни ---------- */
  function setLd(id, obj) {
    let s = document.getElementById(id);
    if (!obj) return s?.remove();
    if (!s) { s = document.createElement("script"); s.type = "application/ld+json"; s.id = id; document.head.appendChild(s); }
    s.textContent = JSON.stringify(obj);
  }
  function setProductLd(p) {
    const priced = p.variants.filter((v) => v.price != null);
    setLd("ld-product", {
      "@context": "https://schema.org", "@type": "Product", name: p.name, brand: { "@type": "Brand", name: p.brand },
      image: new URL(full(p.img), location.href).href, sku: String(p.def.id), category: CAT_NAMES[p.cat],
      ...(priced.length ? { offers: { "@type": "AggregateOffer", priceCurrency: "EUR", lowPrice: p.min, highPrice: Math.max(...priced.map((v) => v.price)), offerCount: priced.length, availability: p.variants.some((v) => v.stock) ? "https://schema.org/InStock" : "https://schema.org/BackOrder" } } : {}),
    });
  }


  /* ================= TRADE-IN: СТАРИЯТ ТЕЛЕФОН ПРИ ПОКУПКА НА НОВ ================= */
  // Ориентировъчната сума е САМО от таблицата на магазина (Админ → Сервиз → Изкупни цени); без ред в таблицата – „след преглед“.
  const TI_COND = [["excellent", "Отлично", "без драскотини, всичко работи"], ["good", "Добро", "леки следи от употреба, всичко работи"], ["fair", "Със забележки", "драскотини или удари, износена батерия"], ["broken", "Счупен / не работи", "счупен екран или капак, нещо не работи"]];
  const tiRows = () => (Array.isArray(S.tradeIn) ? S.tradeIn : []).filter((r) => r && r.m);
  const tiName = (r) => `${r.b ? r.b + " " : ""}${r.m}`;
  const tiNorm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9а-я]/g, "");
  const tiRow = (model) => { const t = tiNorm(model); return t ? tiRows().find((r) => tiNorm(tiName(r)) === t || tiNorm(r.m) === t) : null; };
  function pageTradeIn(q) {
    setTitle("Trade-in – дай стария телефон при покупка на нов");
    const models = [...new Set([...tiRows().map(tiName), ...C.models.filter((m) => !/watch|airpods|buds|band|pad|tab/i.test(m.name)).map((m) => MODEL_NAMES[m.key])])];
    view.innerHTML = `<section class="container page">
      ${crumbs([["Trade-in"]])}
      <div class="svc-grid">
        <div>
          <h1>Trade-in: стария телефон при покупка на нов</h1>
          <p class="muted">Опиши стария си телефон и добави снимки. Ще получиш ориентировъчна оферта, която приспадаме от цената на новия телефон от GDMobil. Крайната сума е след преглед на телефона в магазина.</p>
          <ol class="ti-steps">
            <li><b>Опиши и снимай</b><span class="muted">Модел, състояние и до 3 снимки – отпред, отзад и отстрани.</span></li>
            <li><b>Получаваш оферта</b><span class="muted">По имейл и в „Проследяване“ с номера на заявката.</span></li>
            <li><b>Носиш телефона</b><span class="muted">В магазина на ${esc(S.address)} го преглеждаме и сумата се приспада от новия.</span></li>
          </ol>
          <p class="small muted"><a class="link" href="#/test-telefon">Тествай телефона</a> преди да попълниш – ще знаеш точно какво работи.</p>
          <p class="small muted">Преди да го донесеш: направи резервно копие, излез от iCloud / Google акаунта и извади SIM и SD картата.</p>
        </div>
        <form class="form-card" id="tiForm" novalidate>
          <h2>Твоят стар телефон</h2>
          <label class="field"><span>Модел *</span><input class="input" name="model" list="tiModels" required placeholder="напр. Apple iPhone 13" value="${esc(q.get("model") || "")}" autocomplete="off"><datalist id="tiModels">${models.map((m) => `<option value="${esc(m)}"></option>`).join("")}</datalist></label>
          <div class="two">
            <label class="field"><span>Памет</span><select class="select" name="storage"><option value="">—</option>${["64 GB", "128 GB", "256 GB", "512 GB", "1 TB"].map((x) => `<option>${x}</option>`).join("")}</select></label>
            <label class="field"><span>Батерия (%) <small class="muted">по желание</small></span><input class="input" name="battery" type="number" min="1" max="100" inputmode="numeric" placeholder="напр. 86"></label>
          </div>
          <fieldset class="ti-cond"><legend>Състояние *</legend>${TI_COND.map(([v, t, d], i) => `<label class="ti-opt"><input type="radio" name="condition" value="${v}" ${i === 1 ? "checked" : ""}><span><b>${t}</b><small class="muted">${d}</small></span></label>`).join("")}</fieldset>
          <label class="check"><input type="checkbox" name="works" ${q.get("works") === "0" ? "" : "checked"}><span>Всичко работи (екран, камери, зареждане, Face ID / пръстов отпечатък)</span></label>
          <label class="check"><input type="checkbox" name="box"><span>Имам кутията</span></label>
          <label class="field"><span>Снимки <small class="muted">(до 3)</small></span><input class="input" type="file" name="photos" accept="image/*" multiple id="tiFiles"></label>
          <div class="ti-thumbs" id="tiThumbs"></div>
          <label class="field"><span>Бележка <small class="muted">по желание</small></span><input class="input" name="note" placeholder="напр. сменян дисплей, леко надраскан капак" value="${esc(q.get("note") || "")}"></label>
          <div class="ti-est" id="tiEst" aria-live="polite"></div>
          <div class="two">
            <label class="field"><span>Име *</span><input class="input" name="name" required autocomplete="name"></label>
            <label class="field"><span>Телефон *</span><input class="input" name="phone" type="tel" required pattern="\\+?[0-9 ]{6,}" autocomplete="tel"></label>
          </div>
          <label class="field"><span>Имейл <small class="muted">(за офертата)</small></span><input class="input" name="email" type="email" autocomplete="email"></label>
          <label class="check check--consent"><input type="checkbox" name="ok" required><span>Прочетох <a href="#/legal/privacy" target="_blank">информацията за личните данни</a> – снимките се пазят до 60 дни. *</span></label>
          <button class="btn btn--primary btn--block btn--lg" type="submit">${icon("mail")} Изпрати за оферта</button>
          <p class="small book__msg" aria-live="polite"></p>
        </form>
      </div>
    </section>`;
    const f = $("#tiForm"), est = $("#tiEst");
    const photos = [];
    const draw = () => {
      const r = tiRow(f.model.value), c = f.condition.value, i = ["excellent", "good", "fair"].indexOf(c);
      const v = r && i > -1 ? Number(r.p?.[i]) || 0 : 0;
      est.innerHTML = !f.model.value.trim() ? "" : v ? `<p><span class="muted small">Ориентировъчно за ${esc(tiName(r))}</span><br><b class="ti-est__v">до ${eur(v)}</b><br><small class="muted">Окончателно след преглед в магазина.</small></p>`
        : `<p class="muted small">${c === "broken" ? "За счупен телефон офертата е след преглед." : r ? "За това състояние офертата е след преглед." : "Ще получиш оферта след като видим описанието и снимките."}</p>`;
    };
    f.addEventListener("input", draw); f.addEventListener("change", draw); draw();
    const shrink = (file) => new Promise((ok, bad) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1024 / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src); ok(c.toDataURL("image/jpeg", 0.8));
      };
      img.onerror = bad; img.src = URL.createObjectURL(file);
    });
    const thumbs = () => { $("#tiThumbs").innerHTML = photos.map((u, i) => `<span class="ti-thumb"><img src="${u}" alt="Снимка ${i + 1}"><button type="button" data-tirm="${i}" aria-label="Махни снимката">×</button></span>`).join(""); };
    $("#tiFiles").addEventListener("change", async (e) => {
      for (const file of [...e.target.files]) { if (photos.length >= 3) { toast("Най-много 3 снимки"); break; } try { photos.push(await shrink(file)); } catch { toast("Снимката не можа да се отвори"); } }
      e.target.value = ""; thumbs();
    });
    $("#tiThumbs").addEventListener("click", (e) => { const b = e.target.closest("[data-tirm]"); if (b) { photos.splice(+b.dataset.tirm, 1); thumbs(); } });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!f.reportValidity()) return;
      const fd = Object.fromEntries(new FormData(f));
      const cond = TI_COND.find((x) => x[0] === fd.condition)?.[1] || "";
      const text = [`Trade-in: ${fd.model}${fd.storage ? " " + fd.storage : ""}`, `Състояние: ${cond}`, fd.battery ? `Батерия: ${fd.battery}%` : "", `Всичко работи: ${fd.works ? "да" : "не"}`, `Кутия: ${fd.box ? "да" : "не"}`, fd.note ? `Бележка: ${fd.note}` : "", `Снимки: ${photos.length}`, est.textContent.trim() ? `На сайта: ${est.textContent.trim().replace(/\s+/g, " ")}` : ""].filter(Boolean).join("\n");
      const btn = f.querySelector("[type=submit]"); btn.disabled = true; btn.textContent = "Изпращане…";
      let ref = "";
      try {
        const r = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout?.(40000),
          body: JSON.stringify({ type: "inquiry", kind: "tradein", title: `Trade-in: ${fd.model}`.slice(0, 200), text, device: fd.model, customer: { name: fd.name, phone: fd.phone, email: fd.email || "" },
            tradein: { model: fd.model, storage: fd.storage, condition: fd.condition, battery: fd.battery, works: !!fd.works, box: !!fd.box, note: fd.note }, photos: photos.map((u) => u.split(",")[1]) }) });
        const j = r.ok ? await r.json() : null; ref = j?.ok ? j.ref : "";
      } catch {}
      track("Trade-in заявка");
      if (!ref) { btn.disabled = false; btn.innerHTML = `${icon("mail")} Изпрати за оферта`; f.querySelector(".book__msg").innerHTML = `Не успяхме да изпратим заявката. Опитай пак или се обади на <a href="tel:${esc(S.phoneIntl)}">${esc(S.phone)}</a>.`; return; }
      store.set("orders", [...store.get("orders", []), { num: ref, phone: fd.phone, date: new Date().toISOString(), text }].slice(-20)); accLinkNew();
      f.outerHTML = `<div class="form-card success"><div class="success__check">${icon("check")}</div><h2>Заявката е изпратена</h2>
        <p>Номер: <b>${esc(ref)}</b>. Ще получиш оферта${fd.email ? " по имейл" : ""} – обикновено в работното време до няколко часа.</p>
        <a class="btn btn--ghost" href="${trackLink(ref, fd.phone)}">${icon("search")} Проследи заявката</a> <a class="btn btn--primary" href="#/c/phones">Разгледай новите телефони</a></div>`;
    });
  }

  /* ---------- Тест на телефона в браузъра (нищо не се изпраща – всичко остава в телефона) ---------- */
  const PT = [
    ["screen", "Екран", "Цветове на цял екран – търсиш петна, линии и мъртви пиксели."],
    ["touch", "Докосване", "Прокарай пръст по всички квадратчета на екрана."],
    ["speaker", "Високоговорител", "Пуска тон отляво и отдясно."],
    ["mic", "Микрофон", "Кажи нещо – лентата трябва да се движи."],
    ["camera", "Камери", "Задна и предна камера (и светкавицата, ако браузърът позволява)."],
    ["vibrate", "Вибрация", "Кратка вибрация."],
    ["motion", "Сензор за наклон", "Наклони телефона – точката трябва да се движи."],
    ["charge", "Зареждане", "Включи зарядното – проверява дали телефонът започва да се зарежда."],
  ];
  function pagePhoneTest() {
    setTitle("Тест на телефона – провери екрана, звука, камерите и зареждането");
    const res = {}; // ключ → "ok" | "bad" | "skip"
    let stopAll = () => {};
    const isTouch = matchMedia("(pointer: coarse)").matches;
    view.innerHTML = `<section class="container page pt">
      ${crumbs([["Тест на телефона"]])}
      <h1>Тест на телефона</h1>
      <p class="muted">Провери за няколко минути дали екранът, звукът, камерите и зареждането работят. Полезно е преди ремонт, преди да продадеш стария телефон или след като е паднал. Тестът работи само в браузъра – <b>нищо не се записва и не се изпраща</b>.</p>
      ${isTouch ? "" : `<p class="pt-note">${icon("phone")}<span>Отвори тази страница <b>на телефона</b>, който искаш да провериш: <b class="pt-url">${esc(location.host)}/test-telefon/</b></span></p>`}
      <div class="pt-grid">${PT.map(([k, t, d], i) => `<article class="pt-card" data-pt="${k}">
        <div class="pt-card__h"><span class="pt-num">${i + 1}</span><div><h2>${t}</h2><p class="small muted">${d}</p></div><span class="pt-st" data-st>Не е проверено</span></div>
        <div class="pt-body" data-body></div>
        <div class="pt-act"><button type="button" class="btn btn--primary btn--sm" data-run="${k}">Започни</button></div>
      </article>`).join("")}</div>
      <div class="pt-sum" id="ptSum" aria-live="polite"></div>
    </section>
    <div class="pt-fs" id="ptFs" hidden></div>`;
    const card = (k) => $(`[data-pt="${k}"]`);
    const set = (k, v, note) => {
      res[k] = v; const c = card(k);
      c.dataset.res = v;
      c.querySelector("[data-st]").textContent = v === "ok" ? "✓ Работи" : v === "bad" ? "✗ Проблем" : "Пропуснато";
      c.querySelector("[data-body]").innerHTML = note != null ? `<p class="small muted">${note}</p>` : "";
      c.querySelector(".pt-act").innerHTML = `<button type="button" class="btn btn--ghost btn--sm" data-run="${k}">Пак</button>`;
      summary();
    };
    const ask = (k, q, extra = "") => {
      const c = card(k);
      c.querySelector("[data-body]").innerHTML = `${extra}<p class="pt-q">${q}</p>`;
      c.querySelector(".pt-act").innerHTML = `<button type="button" class="btn btn--primary btn--sm" data-ans="ok" data-k="${k}">Да, работи</button><button type="button" class="btn btn--ghost btn--sm" data-ans="bad" data-k="${k}">Не / има проблем</button>`;
    };
    const fs = $("#ptFs");
    const fsOpen = (html) => { fs.innerHTML = html; fs.hidden = false; document.body.classList.add("pt-lock"); try { fs.requestFullscreen?.().catch(() => {}); } catch {} };
    const fsClose = () => { fs.hidden = true; fs.innerHTML = ""; document.body.classList.remove("pt-lock"); try { if (document.fullscreenElement) document.exitFullscreen(); } catch {} };
    const label = (k) => PT.find((x) => x[0] === k)[1];

    function summary() {
      const bad = PT.filter(([k]) => res[k] === "bad").map(([k]) => label(k)), ok = PT.filter(([k]) => res[k] === "ok").length, done = Object.keys(res).length;
      if (!done) { $("#ptSum").innerHTML = ""; return; }
      const txt = `Тест на телефона (${new Date().toLocaleDateString("bg-BG")}): ${PT.map(([k]) => `${label(k)} – ${res[k] === "ok" ? "работи" : res[k] === "bad" ? "ПРОБЛЕМ" : res[k] === "skip" ? "пропуснато" : "непроверено"}`).join("; ")}`;
      $("#ptSum").innerHTML = `<div class="form-card"><h2>Резултат: ${ok} от ${PT.length} работят${bad.length ? `, ${bad.length} с проблем` : ""}</h2>
        ${bad.length ? `<p>Проблем: <b>${esc(bad.join(", "))}</b>. Можем да го погледнем в сервиза – диагностиката е на място в магазина.</p>` : done === PT.length ? `<p>Всичко, което проверихме, работи. 👍</p>` : `<p class="muted">Провери и останалите, за да е пълен резултатът.</p>`}
        <div class="pt-btns">
          ${bad.length ? `<a class="btn btn--primary" href="#/service#form?msg=${encodeURIComponent(txt)}">${icon("phone")} Запиши за ремонт</a>` : ""}
          <a class="btn ${bad.length ? "btn--ghost" : "btn--primary"}" href="#/trade-in?note=${encodeURIComponent(bad.length ? "Тест на сайта – проблем: " + bad.join(", ") : "Тест на сайта – всичко работи")}${bad.length ? "&works=0" : ""}">${icon("swap")} Trade-in оферта</a>
          <button type="button" class="btn btn--ghost" id="ptCopy">Копирай резултата</button>
        </div></div>`;
      $("#ptCopy").onclick = async () => { try { if (navigator.share && isTouch) await navigator.share({ text: txt }); else { await navigator.clipboard.writeText(txt); toast("Резултатът е копиран"); } } catch {} };
    }

    const RUN = {
      screen() {
        const cols = ["#000", "#fff", "#f00", "#0f0", "#00f", "#808080"]; let i = 0;
        fsOpen(`<div class="pt-color" style="background:${cols[0]}"><span class="pt-hint">Докосни за следващия цвят (${cols.length})</span></div>`);
        fs.onclick = () => {
          i++;
          if (i < cols.length) { fs.firstElementChild.style.background = cols[i]; fs.querySelector(".pt-hint").hidden = true; return; }
          fs.onclick = null; fsClose();
          ask("screen", "Екранът беше ли чист на всички цветове – без петна, линии или точки, които не светят?");
        };
      },
      touch() {
        const C = 6, R = 10, left = new Set([...Array(C * R).keys()]);
        fsOpen(`<div class="pt-touch" style="grid-template-columns:repeat(${C},1fr)">${[...Array(C * R).keys()].map((n) => `<span data-c="${n}"></span>`).join("")}</div><button type="button" class="pt-fs__x" id="ptTx">Не мога да ги запълня</button>`);
        const hit = (x, y) => { const el = document.elementFromPoint(x, y); if (el?.dataset?.c != null && left.has(+el.dataset.c)) { left.delete(+el.dataset.c); el.classList.add("on"); if (!left.size) end("ok"); } };
        const mv = (e) => { e.preventDefault(); for (const t of e.touches || [e]) hit(t.clientX, t.clientY); };
        const grid = fs.querySelector(".pt-touch");
        grid.addEventListener("touchstart", mv, { passive: false }); grid.addEventListener("touchmove", mv, { passive: false });
        grid.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType !== "mouse") hit(e.clientX, e.clientY); });
        grid.addEventListener("pointerdown", (e) => hit(e.clientX, e.clientY));
        const end = (v) => { fsClose(); set("touch", v, v === "ok" ? "Всички квадратчета реагираха." : `Не реагираха ${left.size} от ${C * R} квадратчета.`); };
        $("#ptTx").onclick = () => end("bad");
      },
      speaker() {
        const A = window.AudioContext || window.webkitAudioContext;
        if (!A) return set("speaker", "skip", "Браузърът не може да пусне звук.");
        const ctx = new A();
        const beep = (pan, at) => { const o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
          o.frequency.value = 660; g.gain.setValueAtTime(0.0001, ctx.currentTime + at); g.gain.exponentialRampToValueAtTime(0.4, ctx.currentTime + at + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.9);
          if (p) { p.pan.value = pan; o.connect(g).connect(p).connect(ctx.destination); } else o.connect(g).connect(ctx.destination);
          o.start(ctx.currentTime + at); o.stop(ctx.currentTime + at + 1); };
        beep(-1, 0.05); beep(1, 1.2); beep(0, 2.4);
        setTimeout(() => ctx.close().catch(() => {}), 4000);
        ask("speaker", "Чу ли три сигнала? (Увеличи звука и изключи безшумния режим.)");
      },
      async mic() {
        const c = card("mic");
        let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } }); }
        catch { return set("mic", "skip", "Нямаме разрешение за микрофона. Разреши го от настройките на браузъра и натисни „Пак“."); }
        const A = window.AudioContext || window.webkitAudioContext, ctx = new A(), an = ctx.createAnalyser(); an.fftSize = 512;
        ctx.createMediaStreamSource(st).connect(an);
        const buf = new Uint8Array(an.fftSize); let peak = 0, raf = 0;
        c.querySelector("[data-body]").innerHTML = `<p class="pt-q">Кажи нещо на висок глас…</p><div class="pt-meter"><span id="ptLvl"></span></div>`;
        c.querySelector(".pt-act").innerHTML = "";
        const stop = () => { cancelAnimationFrame(raf); st.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {}); };
        stopAll = stop;
        const t0 = performance.now();
        const loop = () => {
          an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128));
          peak = Math.max(peak, m); const lv = $("#ptLvl"); if (lv) lv.style.width = Math.min(100, m * 1.6) + "%";
          if (peak > 40) { stop(); return set("mic", "ok", "Микрофонът улавя звук."); }
          if (performance.now() - t0 > 8000) { stop(); ask("mic", "Лентата почти не се движеше. Говори ли достатъчно силно? Ако да – микрофонът вероятно има проблем."); return; }
          raf = requestAnimationFrame(loop);
        };
        loop();
      },
      async camera() {
        const c = card("camera");
        const open = async (face) => {
          stopAll();
          let st; try { st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: face } }); }
          catch { return set("camera", "skip", "Нямаме разрешение за камерата. Разреши я от настройките на браузъра и натисни „Пак“."); }
          const tr = st.getVideoTracks()[0], caps = tr.getCapabilities?.() || {};
          stopAll = () => st.getTracks().forEach((t) => t.stop());
          c.querySelector("[data-body]").innerHTML = `<video class="pt-video ${face === "user" ? "pt-video--self" : ""}" autoplay playsinline muted></video>
            <div class="pt-btns"><button type="button" class="btn btn--ghost btn--sm" data-face="environment">Задна</button><button type="button" class="btn btn--ghost btn--sm" data-face="user">Предна</button>${caps.torch ? `<button type="button" class="btn btn--ghost btn--sm" id="ptTorch">Светкавица</button>` : ""}</div>
            <p class="pt-q">Образът ясен ли е и на двете камери – без петна, размазване или черен екран?</p>`;
          c.querySelector("video").srcObject = st;
          c.querySelectorAll("[data-face]").forEach((b) => (b.onclick = () => open(b.dataset.face)));
          let on = false; const tb = $("#ptTorch"); if (tb) tb.onclick = () => { on = !on; tr.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); };
          c.querySelector(".pt-act").innerHTML = `<button type="button" class="btn btn--primary btn--sm" data-ans="ok" data-k="camera">Да, работи</button><button type="button" class="btn btn--ghost btn--sm" data-ans="bad" data-k="camera">Не / има проблем</button>`;
        };
        if (!navigator.mediaDevices?.getUserMedia) return set("camera", "skip", "Браузърът не дава достъп до камерата.");
        open("environment");
      },
      vibrate() {
        if (!navigator.vibrate) return set("vibrate", "skip", "Браузърът на този телефон не позволява вибрация от сайт (така е на iPhone). Провери я с обаждане.");
        navigator.vibrate([400, 200, 400]);
        ask("vibrate", "Усети ли две вибрации?");
      },
      async motion() {
        const c = card("motion");
        if (!("DeviceOrientationEvent" in window)) return set("motion", "skip", "Браузърът не дава достъп до сензора.");
        try { if (typeof DeviceOrientationEvent.requestPermission === "function" && (await DeviceOrientationEvent.requestPermission()) !== "granted") return set("motion", "skip", "Нямаме разрешение за сензора."); } catch { return set("motion", "skip", "Нямаме разрешение за сензора."); }
        c.querySelector("[data-body]").innerHTML = `<div class="pt-level"><span id="ptDot"></span></div><p class="pt-q">Наклони телефона наляво, надясно, напред и назад.</p>`;
        c.querySelector(".pt-act").innerHTML = `<button type="button" class="btn btn--ghost btn--sm" data-ans="bad" data-k="motion">Точката не мърда</button>`;
        let minB = 999, maxB = -999, minG = 999, maxG = -999, got = false;
        const on = (e) => {
          if (e.beta == null) return; got = true;
          minB = Math.min(minB, e.beta); maxB = Math.max(maxB, e.beta); minG = Math.min(minG, e.gamma); maxG = Math.max(maxG, e.gamma);
          const d = $("#ptDot"); if (d) d.style.transform = `translate(${Math.max(-45, Math.min(45, e.gamma))}px, ${Math.max(-45, Math.min(45, e.beta - 30))}px)`;
          if (maxB - minB > 40 && maxG - minG > 40) { stop(); set("motion", "ok", "Сензорът за наклон работи (той завърта и екрана)."); }
        };
        const stop = () => removeEventListener("deviceorientation", on);
        stopAll = stop; addEventListener("deviceorientation", on);
        setTimeout(() => { if (!got && res.motion == null) { stop(); set("motion", "skip", "Сензорът не изпрати данни – на компютър това е нормално."); } }, 4000);
      },
      async charge() {
        const c = card("charge");
        if (!navigator.getBattery) return set("charge", "skip", "Браузърът на този телефон не показва батерията (така е на iPhone). Провери зареждането с кабела директно.");
        const b = await navigator.getBattery();
        const pct = Math.round(b.level * 100);
        if (b.charging) {
          c.querySelector("[data-body]").innerHTML = `<p class="pt-q">Батерия ${pct}% · зарядното е включено. Извади го и го включи пак.</p>`;
        } else c.querySelector("[data-body]").innerHTML = `<p class="pt-q">Батерия ${pct}%. Включи зарядното сега…</p>`;
        c.querySelector(".pt-act").innerHTML = `<button type="button" class="btn btn--ghost btn--sm" data-ans="bad" data-k="charge">Не започва да се зарежда</button>`;
        let seenOff = !b.charging;
        const on = () => {
          if (!b.charging) { seenOff = true; c.querySelector("[data-body]").innerHTML = `<p class="pt-q">Батерия ${Math.round(b.level * 100)}%. Сега го включи отново…</p>`; return; }
          if (seenOff) { stop(); set("charge", "ok", `Зареждането тръгна (батерия ${Math.round(b.level * 100)}%). Ако кабелът трябва да се държи под ъгъл – буксата може да е износена.`); }
        };
        const stop = () => b.removeEventListener("chargingchange", on);
        stopAll = stop; b.addEventListener("chargingchange", on);
      },
    };
    $(".pt").addEventListener("click", (e) => {
      const r = e.target.closest("[data-run]"); if (r) { stopAll(); stopAll = () => {}; RUN[r.dataset.run](); return; }
      const a = e.target.closest("[data-ans]"); if (a) { stopAll(); stopAll = () => {}; set(a.dataset.k, a.dataset.ans); }
    });
    addEventListener("hashchange", () => { stopAll(); fsClose(); }, { once: true });
  }

  /* ---------- рутер ---------- */
  function parseRoute() {
    let h = location.hash.slice(1);
    if (!h || !h.startsWith("/")) {
      const ma = location.pathname.match(/^\/aksesoari\/([\w-]+)\/?$/), ms = location.pathname.match(/^\/servis\/([\w-]+)\/?(?:([\w-]+)\/?)?$/);
      const isRep = (s) => (window.REPAIR_COLS || []).some((c) => c.slug === s);
      if (ma) { const k = MODEL_BY_SLUG.get(ma[1]); h = k ? `/c/accessories?model=${k}` : "/c/accessories"; }
      else if (ms && ms[2]) h = `/service#prices?pl=${ms[1]}&rp=${ms[2]}`; // /servis/iphone/smyana-na-displey/
      else if (ms) h = isRep(ms[1]) ? `/service#prices?rp=${ms[1]}` : `/service#prices?pl=${ms[1]}`;
      const mb = location.pathname.match(/^\/c\/(phones|tablets|accessories)\/([\w-]+)\/?$/);
      if (mb) { const b = PRODUCTS.find((p) => p.cat === mb[1] && p.brand && slugify(p.brand) === mb[2])?.brand; h = `/c/${mb[1]}` + (b ? `?brand=${encodeURIComponent(b)}` : ""); }
      const m = h ? null : location.pathname.match(/^\/(p|c|legal|guides|blog|grad)\/([\w-]+)\/?$/) || location.pathname.match(/^\/(service|inquiries|compare|contact|track|about|faq|guides|blog|withdraw|unsubscribe|trade-in|test-telefon)\/?$/);
      if (m) h = "/" + m[1] + (m[2] ? "/" + m[2] : "") + location.search; // /p/slug/?v=123 от фийда
    }
    const [pathA, qs] = (h.startsWith("/") ? h : "/").split("?");
    const [path, anchor] = pathA.split("#");
    return { parts: path.split("/").filter(Boolean), q: new URLSearchParams(qs || ""), anchor };
  }
  const routeKey = () => { const r = parseRoute(); return r.parts.join("/") + "?" + r.q; };
  // истински адреси във футъра (за Google) се отварят в приложението без презареждане
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.('a[href^="/"]');
    if (!a || a.target || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button) return;
    const m = a.getAttribute("href").match(/^\/((?:legal\/[a-z]+)|(?:blog\/[\w-]+)|(?:grad\/[a-z-]+)|about|faq|guides|blog|withdraw|service|inquiries|track)\/?$/);
    if (!m) return;
    e.preventDefault();
    go("#/" + m[1]);
  });
  function go(h) { if (location.hash === h) router(); else location.hash = h; }
  let lastPath = null;
  let navCount = 0;
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  let inVT = false;
  function router(e) {
    document.body.classList.remove("sb-on");
    // плавен преход между страниците (View Transitions), където браузърът го поддържа
    if (e !== "soft" && !inVT && navCount && document.startViewTransition && !RM.matches && location.hash.startsWith("#/") && routeKey() !== lastPath) {
      inVT = true;
      try {
        const vt = document.startViewTransition(() => { try { router(e); } finally { inVT = false; } });
        const quiet = () => {}; vt.ready?.catch(quiet); vt.finished?.catch(quiet); vt.updateCallbackDone?.catch(quiet);
      } catch { inVT = false; router(e); }
      return;
    }
    const soft = e === "soft";
    const raw = location.hash.slice(1);
    if (raw === "cart" || raw === "/cart") { const first = lastPath === null; history.replaceState(null, "", "#" + (lastPath ? "/" + lastPath.replace(/\?$/, "") : "/")); if (first) router(); return openDrawer("cartDrawer"); }
    if (raw && !raw.startsWith("/")) return; // обикновена котва (#view)
    const { parts, q, anchor } = parseRoute();
    const key = routeKey();
    // само котва в същата страница → плавен скрол
    if (!soft && anchor && key === lastPath) return document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth" });
    if (!soft) { closeModal(); closeDrawers(); closeSearch(); }
    $("#suggest").hidden = true;
    if (parts[0] !== "p") setLd("ld-product", null);
    if (parts[0] !== "service") setLd("ld-svcfaq", null);
    if (parts[0] !== "c") { cat = null; $("#searchInput").value = ""; }
    switch (parts[0]) {
      case undefined: pageHome(); break;
      case "contact": pageContact(); break;
      case "c": pageCatalog(parts[1] || "all", q); break;
      case "p": pageProduct(parts[1], q); break;
      case "service": pageService(anchor, q); break;
      case "inquiries": pageInquiries(q); break;
      case "legal": pageLegal(parts[1], anchor); break;
      case "compare": pageCompare(); break;
      case "track": pageTrack(q); break;
      case "about": pageAbout(); break;
      case "grad": pageTown(parts[1]); break;
      case "withdraw": pageWithdraw(q); break;
      case "trade-in": pageTradeIn(q); break;
      case "test-telefon": pagePhoneTest(); break;
      case "unsubscribe": pageUnsubscribe(q); break;
      case "faq": pageFaq(); break;
      case "moyat-telefon": pageMyPhone(); break;
      case "nameri": pageFinder(); break;
      case "vhod": pageLogin(q); break;
      case "profil": pageProfile(); break;
      case "guides": parts[1] ? pageGuide(parts[1]) : pageGuides(); break;
      case "blog": parts[1] ? pagePost(parts[1]) : pageBlog(q.get("tag")); break;
      default: pageNotFound();
    }
    if (!soft && !anchor) window.scrollTo(0, 0);
    lastPath = routeKey();
    if (soft) return setCanonical(parts, q); // напр. след зареждане на аксесоарите
    reveal();
    if (consent().ext && $("[data-loadmap]") && !$("#map iframe")) $("[data-loadmap]").click(); // картата – само със съгласие
    if (navCount++ && !inVT) { view.classList.remove("view-in"); void view.offsetWidth; view.classList.add("view-in"); }
    document.body.classList.toggle("has-contact", !parts[0] || ["contact", "about"].includes(parts[0]));
    setCanonical(parts, q);
    track("pageview", "/" + parts.join("/"));
    const active = parts[0] === "p" ? BY_SLUG.get(parts[1])?.cat : parts[0] === "c" ? parts[1] : parts[0] || "";
    $$("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === active));
    const tab = !parts[0] ? "home" : parts[0] === "c" || parts[0] === "p" ? "c" : parts[0];
    $$("[data-tab]").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  }

  /* ---------- canonical адрес за Google ---------- */
  function setCanonical(parts, q = new URLSearchParams()) {
    const base = (S.siteUrl || location.origin).replace(/\/$/, "");
    let href = base + "/";
    const acc = parts[0] === "c" && parts[1] === "accessories" && q.get("model") ? accPage(q.get("model"))
      : parts[0] === "c" && q.get("brand") && [...q.keys()].every((k) => k === "brand") ? brandPage(parts[1], q.get("brand")) : "";
    const rp = parts[0] === "service" && q.get("pl") && (window.REPAIR_PRICES || []).some((r) => slugify(r.b + " " + r.m) === q.get("pl") || brandSlug(r.b) === q.get("pl")) ? q.get("pl") : "";
    const rpc = parts[0] === "service" && (window.REPAIR_COLS || []).find((c) => c.slug && c.slug === q.get("rp"));
    if (acc) href = base + acc;
    else if (rpc) href = `${base}/servis/${rp && (window.REPAIR_PRICES || []).some((r) => brandSlug(r.b) === rp) ? rp + "/" : ""}${rpc.slug}/`;
    else if (rp) href = `${base}/servis/${rp}/`;
    else if (parts[0] === "p" && BY_SLUG.get(parts[1])) href = `${base}/p/${parts[1]}/`;
    else if (parts[0] === "c" && CAT_NAMES[parts[1]]) href = `${base}/c/${parts[1]}/`;
    else if (parts[0] === "service") href = `${base}/service/`;
    else if (["about", "faq"].includes(parts[0])) href = `${base}/${parts[0]}/`;
    else if (parts[0] === "grad" && (CT.towns || []).some((x) => x.slug === parts[1])) href = `${base}/grad/${parts[1]}/`;
    else if (parts[0] === "blog") href = parts[1] && POSTS.has(parts[1]) ? `${base}/blog/${parts[1]}/` : `${base}/blog/`;
    else if (parts[0] === "guides") href = parts[1] && GUIDES.has(parts[1]) ? `${base}/guides/${parts[1]}/` : `${base}/guides/`;
    else if (parts[0] === "legal" && LEGAL[parts[1]]) href = `${base}/legal/${parts[1]}/`;
    let l = document.querySelector('link[rel="canonical"]');
    if (!l) { l = document.createElement("link"); l.rel = "canonical"; document.head.appendChild(l); }
    l.href = href;
  }

  /* ---------- анонимна статистика (без бисквитки) ---------- */
  const AN = window.ANALYTICS || {};
  // Google Analytics 4 – допълнително към основната услуга (напр. Umami); "" в настройките = изключен
  const GA4 = ((id) => (/^G-[A-Z0-9]{4,14}$/.test(id) ? id : ""))(AN.provider === "ga4" ? AN.mid || "" : AN.ga4 ?? "G-C3V9T01LLS");
  let analyticsOn = false;
  // оттеглено съгласие → GA спира да изпраща и бисквитките _ga се изтриват
  function stopAnalytics() {
    if (!GA4) return;
    window["ga-disable-" + GA4] = true;
    const host = location.hostname.split(".").slice(-2).join(".");
    document.cookie.split(";").map((c) => c.split("=")[0].trim()).filter((n) => /^_ga/.test(n))
      .forEach((n) => ["", "; domain=." + host, "; domain=" + location.hostname].forEach((d) => (document.cookie = `${n}=; Max-Age=0; path=/${d}`)));
  }
  function initAnalytics() {
    if (analyticsOn && GA4 && consent().stats) { window["ga-disable-" + GA4] = false; return; } // повторно съгласие
    if (analyticsOn || !(AN.provider || GA4) || !/^https?:$/.test(location.protocol) || !consent().stats) return;
    analyticsOn = true;
    if (GA4) {
      // Google Analytics 4: зарежда се едва след съгласие; страниците се отчитат ръчно (приложението е с # адреси)
      window["ga-disable-" + GA4] = false;
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag("js", new Date());
      window.gtag("config", GA4, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
      const g = document.createElement("script");
      g.async = true;
      g.src = "https://www.googletagmanager.com/gtag/js?id=" + GA4;
      document.head.appendChild(g);
    }
    const s = document.createElement("script");
    s.defer = true;
    if (AN.provider === "plausible" && AN.domain) {
      s.src = AN.src || "https://plausible.io/js/script.manual.js";
      s.dataset.domain = AN.domain;
      window.plausible = window.plausible || function () { (window.plausible.q = window.plausible.q || []).push(arguments); };
    } else if (AN.provider === "umami" && AN.websiteId) {
      s.src = AN.src || "https://cloud.umami.is/script.js";
      s.dataset.websiteId = AN.websiteId;
      s.dataset.autoTrack = "false";
    } else if (AN.provider === "goatcounter" && AN.code) {
      s.src = "https://gc.zgo.at/count.js";
      s.dataset.goatcounter = `https://${AN.code}.goatcounter.com/count`;
      s.dataset.goatcounterSettings = JSON.stringify({ no_onload: true });
    } else if (AN.provider === "cloudflare" && AN.token) {
      s.src = "https://static.cloudflareinsights.com/beacon.min.js";
      s.dataset.cfBeacon = JSON.stringify({ token: AN.token, spa: true });
    } else return;
    document.head.appendChild(s);
  }
  const trackQueue = [];
  function track(name, path) {
    const url = location.origin + (path || "/");
    if (GA4 && window.gtag && !window["ga-disable-" + GA4]) {
      try { name === "pageview" ? window.gtag("event", "page_view", { page_location: url, page_title: document.title }) : window.gtag("event", name); } catch {}
    }
    if (!AN.provider) return;
    try {
      if (AN.provider === "plausible" && window.plausible) {
        name === "pageview" ? window.plausible("pageview", { u: url }) : window.plausible(name);
      } else if (AN.provider === "umami") {
        if (!window.umami) { trackQueue.push([name, path]); if (trackQueue.length === 1) setTimeout(flushTrack, 1500); return; }
        name === "pageview" ? window.umami.track((p) => ({ ...p, url: path })) : window.umami.track(name);
      } else if (AN.provider === "goatcounter") {
        if (!window.goatcounter?.count) { trackQueue.push([name, path]); if (trackQueue.length === 1) setTimeout(flushTrack, 1500); return; }
        name === "pageview" ? window.goatcounter.count({ path }) : window.goatcounter.count({ path: name, title: name, event: true });
      }
    } catch {}
  }
  function flushTrack() { const q = trackQueue.splice(0); q.forEach(([n, p]) => track(n, p)); }

  /* ---------- плавна поява при скрол ---------- */
  const revealObs = "IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches
    ? new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); revealObs.unobserve(e.target); } }), { rootMargin: "0px 0px -6% 0px" })
    : null;
  function reveal() {
    if (!revealObs) return;
    $$("#view .section, #view .band, #view .pd-section, #view .why__item, #view .repair").forEach((el) => {
      if (el.getBoundingClientRect().top > innerHeight) { el.classList.add("rv"); revealObs.observe(el); }
    });
  }

  let todayText = () => "";

  /* ---------- статични части ---------- */
  function renderStatic() {
    $$("[data-addr]").forEach((e) => (e.textContent = S.address));
    $$("[data-maps]").forEach((e) => (e.href = S.maps));
    if (/^https:\/\//.test(window.REVIEWS?.writeUrl || "")) $$("[data-greview]").forEach((e) => (e.href = window.REVIEWS.writeUrl));
    $$("[data-tel]").forEach((e) => { e.href = "tel:" + tel; e.textContent = S.phone; });
    $$("[data-mail]").forEach((e) => { e.href = "mailto:" + S.email; e.textContent = S.email; });
    $$("[data-hours]").forEach((e) => (e.innerHTML = hoursHtml()));
    todayText = () => {
      const d = new Date(), wd = d.getDay();
      const h = S.hours[wd === 0 ? 2 : wd === 6 ? 1 : 0][1];
      const m = h.match(/(\d+):(\d+)\D+(\d+):(\d+)/);
      if (!m) return `<i class="dot"></i>Днес: ${esc(h.toLowerCase())}`;
      const now = d.getHours() * 60 + d.getMinutes(), from = +m[1] * 60 + +m[2], to = +m[3] * 60 + +m[4];
      const open = now >= from && now < to;
      return `<i class="dot ${open ? "dot--on" : ""}"></i>${open ? "Отворено сега" : "Затворено сега"} · днес ${esc(h)}`;
    };
    const tds = $$("[data-today], [data-today2]");
    const tick = () => tds.forEach((e) => (e.innerHTML = todayText()));
    if (tds.length) { tick(); setInterval(tick, 60000); }
    $("[data-tagline]").textContent = S.tagline;
    $("[data-copy]").textContent = `© ${new Date().getFullYear()} GDMobil · ${S.company} · ЕИК ${S.eik}${S.vat ? ` · ДДС № ${S.vat}` : ""} · ${S.seat || S.address}`;
    $("#socials").innerHTML = SOCIAL().map(([k, n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener" aria-label="${n}" title="${n}">${socIcon(k)}</a>`).join("");
    $("#footNews").innerHTML = store.get("newsletter", false) ? `<p class="footer__news-ok">${icon("check")} Абониран си за бюлетина.</p>` : newsForm("news-form--foot");
    $("#fab").innerHTML = "";
    $("#menuBody").innerHTML = `
      ${window.CATEGORIES.map((c) => `<a href="#/c/${c.key}"><img src="${esc(c.img)}" alt="">${esc(c.name)}</a>`).join("")}
      <hr><a href="#/profil">${icon("user")} Моят профил</a><a href="#/track">${icon("box")} Проследи поръчка</a>
      <a href="#/service">${icon("wrench")} Сервиз и ремонти</a><a href="#/inquiries">${icon("mail")} Запитвания</a>
      <a href="#/blog">${icon("star")} Блог</a><a href="#/guides">${icon("star")} Ръководства и съвети</a><a href="#/faq">${icon("check")} Въпроси и отговори</a><a href="#/about">${icon("store")} За нас</a>
      <a href="#/compare">${icon("swap")} Сравнение</a><a href="#/contact">${icon("pin")} Контакти</a>
      <button data-open-chat>${icon("mail")} Чат с асистента</button>
      <button id="themeToggle2">${icon("moon")} Тъмна / светла тема</button>
      <hr><a href="#/legal/delivery">Доставка и плащане</a><a href="#/legal/returns">Гаранция и връщане</a><a href="#/legal/terms">Общи условия</a>
      <hr><a href="tel:${tel}"><b>${esc(S.phone)}</b></a>${chatApps().map(([k, n, u]) => `<a href="${esc(u)}"${k === "whatsapp" ? ' target="_blank" rel="noopener"' : ""}>${socIcon(k)} ${n}</a>`).join("")}<span class="muted small">${esc(S.address)}</span>`;
    setLd("ld-store", {
      "@context": "https://schema.org", "@type": "MobilePhoneStore", name: "GDMobil", telephone: S.phoneIntl, email: S.email,
      address: { "@type": "PostalAddress", streetAddress: "ул. „Солун“ 21", addressLocality: "Гоце Делчев", postalCode: S.postcode, addressCountry: "BG" },
      openingHours: ["Mo-Fr 09:30-18:00", "Sa 10:00-14:00"], sameAs: Object.values(S.social),
    });
  }

  function initTheme() {
    const t = store.get("theme", null);
    if (t) document.documentElement.dataset.theme = t;
    const toggle = () => {
      const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      const next = cur === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      store.set("theme", next);
    };
    $("#themeToggle").addEventListener("click", toggle);
    document.addEventListener("click", (e) => { if (e.target.closest("#themeToggle2")) toggle(); });
    document.addEventListener("click", async (e) => {
      if (e.target.closest("[data-open-favs]")) openDrawer("favDrawer");
      const eye = e.target.closest("[data-pweye]");
      if (eye) { const i = eye.previousElementSibling; i.type = i.type === "password" ? "text" : "password"; eye.setAttribute("aria-label", i.type === "password" ? "Покажи паролата" : "Скрий паролата"); }
      if (e.target.closest("[data-acclogout]")) { try { await accApi({ action: "logout" }); } catch {} accApply({ user: null, orders: [] }); toast("Излезе от профила"); go("#/"); }
    });
  }

  /* ---------- събития ---------- */
  function bind() {
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-opencart]")) { e.preventDefault(); return openDrawer("cartDrawer"); }
      if (e.target.closest("[data-open-chat]")) { closeDrawers(); return window.__openChat && window.__openChat(); }
      if (e.target.closest("[data-loadmap]")) {
        $("#map").innerHTML = `<iframe title="Карта – GDMobil, ${esc(S.address)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${encodeURIComponent("GDMobil, " + S.address)}&z=16&output=embed"></iframe>`;
        return;
      }
      if (e.target.closest("[data-consent]")) return openConsent(true);
      const rs = e.target.closest("[data-reserve]");
      if (rs) { e.preventDefault(); return openReserve(rs.dataset.reserve, rs.dataset.vid); }
      const sz = e.target.closest("[data-size]");
      if (sz) { e.preventDefault(); const sp = BY_SLUG.get(sz.dataset.size); return sp && openSize(sp); }
      if (e.target.closest("#cartShip")) { closeDrawers(); return openShipCalc({ w: shipWeight(cartLines()), cod: subtotal(), title: "Твоята количка" }); }
      const t = e.target.closest("[data-add],[data-qv],[data-fav],[data-cmp],[data-inc],[data-dec],[data-rm],[data-close],[data-reset],[data-unf],[data-expand],#checkoutBtn");
      if (!t) {
        if (e.target.closest(".drawer a[href^='#/']")) closeDrawers();
        return;
      }
      const d = t.dataset;
      if (t.id === "checkoutBtn") return openCheckout();
      if (d.close !== undefined) { closeModal(); closeDrawers(); return; }
      if (d.add) return addToCart(d.add, t);
      if (d.qv) return openQuick(d.qv);
      if (d.fav) return toggleFav(d.fav);
      if (d.cmp) return toggleCompare(d.cmp);
      if (d.expand !== undefined) { t.closest(".fgroup").classList.remove("fgroup--clip"); t.remove(); return; }
      if (d.reset !== undefined && cat) {
        Object.assign(cat, { tags: new Set(), brands: new Set(), mem: new Set(), sub: "", model: "", max: 0, q: "", shown: PAGE });
        if ($("#catSearch")) $("#catSearch").value = "";
        return refreshCatalog();
      }
      if (d.unf && cat) {
        if (d.unf === "tag") cat.tags.delete(d.v);
        else if (d.unf === "brand") cat.brands.delete(d.v);
        else if (d.unf === "mem") cat.mem.delete(d.v);
        else cat[d.unf] = d.unf === "max" ? 0 : "";
        return refreshCatalog();
      }
      const l = state.cart.find((x) => x.id === +(d.inc || d.dec || d.rm));
      if (!l) return;
      if (d.inc) l.qty++;
      if (d.dec && --l.qty <= 0) state.cart = state.cart.filter((x) => x !== l);
      if (d.rm) state.cart = state.cart.filter((x) => x !== l);
      saveState("cart"); renderCart();
    });
    document.addEventListener("change", onFilterChange);
    document.addEventListener("input", (e) => { if (e.target.dataset.f === "max") onFilterChange(e); });
    document.addEventListener("submit", (e) => {
      if (e.target.id === "inqForm") { e.preventDefault(); submitInquiry(e.target); }
      if (e.target.classList.contains("news-form")) { e.preventDefault(); submitNewsletter(e.target); }
    });

    $("#cartBtn").addEventListener("click", () => openDrawer("cartDrawer"));
    $("#tabCart").addEventListener("click", () => openDrawer("cartDrawer"));
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); openSearch(); }
    });
    $("#favBtn").addEventListener("click", () => openDrawer("favDrawer"));
    $("#burger").addEventListener("click", () => openDrawer("menuDrawer"));
    $("#overlay").addEventListener("click", () => closeDrawers());
    $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeModal(); closeDrawers(); } });
    let lastY = scrollY;
    const mqM = matchMedia("(max-width: 760px)");
    addEventListener("scroll", () => {
      const hd = $("#header"), y = scrollY;
      hd.classList.toggle("scrolled", y > 30);
      // телефон: хедърът се скрива при скрол надолу и се показва при скрол нагоре
      if (Math.abs(y - lastY) > 6) {
        const busy = hd.classList.contains("is-search") || hd.contains(document.activeElement) || document.body.classList.contains("search-full");
        hd.classList.toggle("hdr-hide", mqM.matches && !busy && y > lastY && y > 160);
        lastY = y;
      }
      const sb = $("#stickyBuy"), on = !!sb && scrollY > 700;
      sb?.classList.toggle("show", on);
      document.body.classList.toggle("sb-on", on && !!sb.innerHTML && !!view.querySelector(".pd")); // долното меню се скрива, докато се вижда лентата „Купи“
    }, { passive: true });
    addEventListener("hashchange", () => { closeSheet(); router(); });
    addEventListener("storage", (e) => {
      if (!e.key?.startsWith("gdm2_")) return;
      const k = e.key.slice(5);
      if (k in state) { state[k] = store.get(k, []); renderCart(); renderFavs(); setCount("#cmpCount", state.compare.length); }
    });
  }


  /* ---------- профил на клиента ---------- */
  const ACC = { user: null, orders: [], mail: false, ready: false, providers: null };
  const GOOGLE_G = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  const OAUTH_ERR = { off: "Този начин на вход още не е включен.", cancel: "Входът беше прекъснат.", state: "Сесията за вход изтече. Опитай пак.", token: "Не успяхме да потвърдим входа. Опитай пак.", email: "Профилът няма потвърден имейл. Влез с имейл и парола." };
  const accApi = async (body) => {
    const r = await fetch("/api/account", body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" } : { credentials: "same-origin" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || "Грешка. Опитай пак."), { status: r.status, code: d.error });
    return d;
  };
  const localRefs = () => store.get("orders", []).filter((o) => o.num && o.phone).map((o) => ({ ref: o.num, phone: o.phone }));
  function accApply(d) {
    ACC.user = d.user || null;
    if (d.orders) ACC.orders = d.orders;
    if ("mail" in d) ACC.mail = !!d.mail;
    if (d.providers) ACC.providers = d.providers;
    ACC.ready = true;
    store.set("acc", ACC.user ? 1 : 0);
    if (ACC.user) {
      const merged = [...new Set([...(ACC.user.favs || []), ...state.favs])];
      if (merged.length !== state.favs.length) { state.favs = merged; saveState("favs"); renderFavs(); syncButtons(); }
      if (ACC.user.model && !myModel()) setMyModel(ACC.user.model);
    }
    renderAccBtn();
  }
  function renderAccBtn() {
    const b = $("#accBtn"); if (!b) return;
    const u = ACC.user;
    b.classList.toggle("is-in", !!u);
    b.setAttribute("aria-label", u ? "Моят профил" : "Вход и регистрация");
    b.title = u ? "Моят профил" : "Вход и регистрация";
    const ini = u ? (u.name || u.email).trim().charAt(0).toUpperCase() : "";
    b.innerHTML = u ? `<span class="acc-ini">${esc(ini)}</span>` : icon("user");
  }
  let accSyncT = 0;
  function accSync(patch) {
    if (!ACC.user) return;
    Object.assign(ACC.user, patch);
    clearTimeout(accSyncT);
    accSyncT = setTimeout(() => accApi({ action: "update", ...patch }).catch(() => {}), 700);
  }
  function accLinkNew() {
    if (!ACC.user) return;
    accApi({ action: "link", refs: localRefs().slice(-3) }).then((d) => { ACC.orders = d.orders || ACC.orders; }).catch(() => {});
  }
  async function accLoad(force) {
    if (!force && !store.get("acc", 0)) { ACC.ready = true; return renderAccBtn(); }
    try { accApply(await accApi()); } catch { ACC.ready = true; renderAccBtn(); }
  }

  function pageLogin(q) {
    if (ACC.user && !q.get("reset")) return go("#/profil");
    const reset = q.get("reset") || "";
    const tab = reset ? "reset" : q.get("tab") === "reg" ? "reg" : "in";
    setTitle(tab === "reg" ? "Регистрация" : "Вход");
    view.innerHTML = `<section class="container page acc">
      ${crumbs([["Профил"]])}
      <div class="acc-wrap">
        <div class="acc-hero">
          <span class="eyebrow">Профил в GDMobil</span>
          <h1>Всичко за твоя телефон – на едно място</h1>
          <ul class="acc-perks">
            <li>${icon("box")}<span><b>Поръчки и ремонти</b><small>Статусът на всяка заявка, без да търсиш номера</small></span></li>
            <li>${icon("heart")}<span><b>Любими навсякъде</b><small>На телефона и на компютъра</small></span></li>
            <li>${icon("mobile")}<span><b>Моят телефон</b><small>Калъфи, протектори и цени за ремонт само за твоя модел</small></span></li>
            <li>${icon("bolt")}<span><b>По-бърза поръчка</b><small>Данните за доставка и фактура се попълват сами</small></span></li>
          </ul>
        </div>
        <div class="form-card acc-card">
          ${reset ? "" : `<div class="seg acc-tabs" role="radiogroup" aria-label="Вход или регистрация"><label><input type="radio" name="acctab" value="in" ${tab === "in" ? "checked" : ""}><span>Вход</span></label><label><input type="radio" name="acctab" value="reg" ${tab === "reg" ? "checked" : ""}><span>Регистрация</span></label></div>`}
          ${reset ? "" : `<div class="acc-social" id="accSocial" hidden></div>`}
          <form id="accForm" novalidate></form>
          <p class="small acc-msg" id="accMsg" role="alert" aria-live="polite"></p>
        </div>
      </div>
    </section>`;
    const f = $("#accForm"), msg = $("#accMsg");
    const pw = (name, label, auto) => `<label class="field"><span>${label}</span><span class="pw"><input class="input" name="${name}" type="password" required minlength="8" autocomplete="${auto}"><button type="button" class="pw__eye" data-pweye aria-label="Покажи паролата">${icon("eye")}</button></span></label>`;
    const mail = `<label class="field"><span>Имейл</span><input class="input" name="email" type="email" required autocomplete="email" inputmode="email"></label>`;
    const forms = {
      in: `<h2>Влез в профила</h2>${mail}${pw("password", "Парола", "current-password")}
        <button class="btn btn--primary btn--block btn--lg" type="submit">Вход</button>
        <button type="button" class="link-btn acc-forgot" data-accforgot>Забравена парола?</button>`,
      reg: `<h2>Създай профил</h2>
        <div class="two"><label class="field"><span>Име</span><input class="input" name="name" autocomplete="name" maxlength="80"></label>
        <label class="field"><span>Телефон</span><input class="input" name="phone" type="tel" autocomplete="tel" maxlength="30"></label></div>
        ${mail}${pw("password", "Парола <small class=\"muted\">(поне 8 знака)</small>", "new-password")}
        <label class="check"><input type="checkbox" name="marketing"><span>Искам да получавам оферти и новини по имейл (по избор)</span></label>
        <label class="check check--consent"><input type="checkbox" name="consent" required><span>Съгласен/на съм с <a href="#/legal/terms" target="_blank">общите условия</a> и съм прочел/а <a href="#/legal/privacy#profil" target="_blank">политиката за поверителност</a>. *</span></label>
        <button class="btn btn--primary btn--block btn--lg" type="submit">Създай профил</button>`,
      forgot: `<h2>Нова парола</h2><p class="muted small">Въведи имейла от профила – ще ти изпратим връзка за нова парола (важи 1 час).</p>${mail}
        <button class="btn btn--primary btn--block btn--lg" type="submit">Изпрати връзка</button>
        <button type="button" class="link-btn acc-forgot" data-acctab="in">← Обратно към вход</button>`,
      reset: `<h2>Избери нова парола</h2>${pw("password", "Нова парола <small class=\"muted\">(поне 8 знака)</small>", "new-password")}
        <button class="btn btn--primary btn--block btn--lg" type="submit">Запази и влез</button>`,
    };
    let mode = tab;
    const social = (pv) => {
      const box = $("#accSocial"); if (!box || !pv || !pv.google) return;
      box.innerHTML = `${pv.google ? `<a class="soc-btn soc-btn--google" href="/api/account/google" data-oauth>${GOOGLE_G}<span>Продължи с Google</span></a>` : ""}
        <p class="small muted acc-social__note">Продължавайки с Google, приемаш <a href="#/legal/terms" target="_blank">общите условия</a> и <a href="#/legal/privacy#profil" target="_blank">политиката за поверителност</a>.</p>
        <div class="acc-or"><span>или с имейл</span></div>`;
      box.hidden = false;
    };
    if (ACC.providers) social(ACC.providers); else accApi().then((d) => { ACC.providers = d.providers; social(d.providers); }).catch(() => {});
    const show = (m) => { mode = m; f.innerHTML = forms[m]; msg.textContent = ""; msg.className = "small acc-msg"; f.querySelector("input")?.focus({ preventScroll: true }); };
    show(tab);
    if (q.get("err")) { msg.className = "small acc-msg err"; msg.textContent = OAUTH_ERR[q.get("err")] || "Входът не успя. Опитай пак."; }
    view.addEventListener("change", (e) => { if (e.target.name === "acctab") show(e.target.value); });
    view.addEventListener("click", (e) => {
      if (e.target.closest("[data-accforgot]")) show("forgot");
      const t = e.target.closest("[data-acctab]"); if (t) { show(t.dataset.acctab); const r = view.querySelector(`[name=acctab][value=${t.dataset.acctab}]`); if (r) r.checked = true; }
    });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!f.reportValidity()) return;
      const fd = Object.fromEntries(new FormData(f)), btn = f.querySelector("[type=submit]"), txt = btn.textContent;
      btn.disabled = true; btn.textContent = "Момент…"; msg.textContent = "";
      try {
        if (mode === "forgot") {
          await accApi({ action: "forgot", email: fd.email });
          msg.className = "small acc-msg ok"; msg.textContent = "Ако има профил с този имейл, изпратихме връзка за нова парола. Провери и папка „Спам“.";
        } else {
          const body = mode === "reset" ? { action: "reset", token: reset, password: fd.password }
            : mode === "reg" ? { action: "register", email: fd.email, password: fd.password, name: fd.name, phone: fd.phone, marketing: !!fd.marketing, consent: !!fd.consent, favs: state.favs, model: myModel() || "", refs: localRefs() }
            : { action: "login", email: fd.email, password: fd.password, favs: state.favs, model: myModel() || "", refs: localRefs() };
          accApply(await accApi(body));
          track(mode === "reg" ? "Регистрация" : "Вход в профила");
          toast(mode === "reg" ? "Профилът е създаден" : "Добре дошъл обратно");
          go("#/profil");
        }
      } catch (err) {
        msg.className = "small acc-msg err";
        msg.textContent = err.code === "nomail" ? `Смяната на паролата по имейл още не е включена. Обади се на ${S.phone} и ще помогнем.` : err.message;
      } finally { btn.disabled = false; btn.textContent = txt; }
    });
  }

  function pageProfile() {
    const via = new URLSearchParams(location.hash.split("?")[1] || "").get("via");
    if (!ACC.ready || (via && !ACC.user)) { view.innerHTML = `<section class="container page"><p class="muted">Зареждане…</p></section>`; ACC.ready = false; return accLoad(true).then(() => { if (!location.hash.startsWith("#/profil")) return; if (via) { history.replaceState(null, "", "#/profil"); if (ACC.user) { toast("Влезе с Google"); track("Вход с Google"); } } pageProfile(); }); }
    if (!ACC.user) return go("#/vhod");
    const u = ACC.user, a = u.address || {};
    const first = (u.name || "").split(" ")[0];
    setTitle("Моят профил");
    const k = myModel(), mName = MODEL_NAMES[k] || "";
    const favs = state.favs.map((x) => BY_SLUG.get(x)).filter(Boolean);
    const TYPE = { order: ["Поръчка", "box"], repair: ["Ремонт", "wrench"], inquiry: ["Запитване", "mail"], withdrawal: ["Отказ", "swap"] };
    const done = (o) => ["done", "cancelled", "closed", "refunded"].includes(o.status);
    const active = ACC.orders.filter((o) => !done(o));
    view.innerHTML = `<section class="container page acc">
      ${crumbs([["Моят профил"]])}
      <div class="acc-top">
        <div class="acc-avatar">${esc((u.name || u.email).charAt(0).toUpperCase())}</div>
        <div><span class="eyebrow">Моят профил</span><h1>${first ? `Здравей, ${esc(first)}` : "Здравей!"}</h1><p class="muted">${esc(u.email)}${u.google ? ` <span class="acc-linked">${GOOGLE_G} Google</span>` : ""}</p></div>
        <button type="button" class="btn btn--ghost acc-out" data-acclogout>${icon("close")} Изход</button>
      </div>
      <div class="acc-stats">
        <a href="#acc-orders" class="acc-stat"><b>${active.length}</b><span>${active.length === 1 ? "активна заявка" : "активни заявки"}</span></a>
        <button type="button" class="acc-stat" data-open-favs><b>${favs.length}</b><span>любими</span></button>
        <a href="#/moyat-telefon" class="acc-stat"><b>${mName ? icon("mobile") : "—"}</b><span>${mName ? esc(mName) : "избери модела си"}</span></a>
      </div>

      <div class="pd-section" id="acc-orders"><div class="section__head"><div><span class="eyebrow">История</span><h2>Поръчки и ремонти</h2></div><a class="link" href="#/track">Проследи по номер ${icon("arrow")}</a></div>
        ${ACC.orders.length ? `<div class="acc-orders">${ACC.orders.map((o) => `<a class="acc-order${done(o) ? " is-done" : ""}" href="#/track?ref=${encodeURIComponent(o.ref)}&phone=${o.phone4}">
            <span class="acc-order__ic">${icon((TYPE[o.type] || TYPE.inquiry)[1])}</span>
            <span class="acc-order__main"><small>${(TYPE[o.type] || TYPE.inquiry)[0]} · ${esc(o.ref)} · ${new Date(o.createdAt).toLocaleDateString("bg-BG")}</small>
              <b>${esc(o.items.length ? o.items.map((i) => i.name + (i.qty > 1 ? " ×" + i.qty : "")).join(", ") : o.device || o.title || "Заявка")}</b></span>
            <span class="acc-order__st"><span class="badge-st st-${esc(o.status)}">${esc(o.statusLabel)}</span>${o.total != null ? `<b>${eur(o.total)}</b>` : ""}</span></a>`).join("")}</div>`
        : `<div class="acc-empty">${icon("box")}<p><b>Още нямаш заявки в профила.</b><br><span class="muted">Новите поръчки и ремонти се добавят тук сами. Имаш стара заявка? Отвори я от <a href="#/track">Проследяване</a> – ще се появи тук.</span></p></div>`}
      </div>

      <div class="acc-grid">
        <form class="form-card" id="accData">
          <h2>${icon("pin")} Данни за поръчка</h2>
          <p class="muted small">Попълват се сами при следващата поръчка.</p>
          <div class="two"><label class="field"><span>Име и фамилия</span><input class="input" name="name" value="${esc(u.name)}" autocomplete="name" maxlength="80"></label>
          <label class="field"><span>Телефон</span><input class="input" name="phone" type="tel" value="${esc(u.phone)}" autocomplete="tel" maxlength="30"></label></div>
          <label class="field"><span>Предпочитана доставка</span><select class="input" name="method">${[["", "—"], ["pickup", "От магазина"], ["econt", "Еконт"], ["speedy", "Спиди"]].map(([v, l]) => `<option value="${v}" ${a.method === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
          <div class="two"><label class="field"><span>Населено място</span><input class="input" name="city" value="${esc(a.city)}" autocomplete="address-level2" maxlength="60"></label>
          <label class="field"><span>Офис или адрес</span><input class="input" name="street" value="${esc(a.street)}" autocomplete="street-address" maxlength="160"></label></div>
          <label class="check"><input type="checkbox" name="inv" ${u.invoice ? "checked" : ""}><span>Пазя данни за фактура</span></label>
          <div class="inv-box" ${u.invoice ? "" : "hidden"} data-invbox>
            <div class="two"><label class="field"><span>Фирма / име</span><input class="input" name="invCo" value="${esc(u.invoice?.company || "")}" maxlength="160"></label>
            <label class="field"><span>ЕИК / БУЛСТАТ</span><input class="input" name="invEik" value="${esc(u.invoice?.eik || "")}" inputmode="numeric" maxlength="13"></label></div>
            <div class="two"><label class="field"><span>ДДС номер</span><input class="input" name="invVat" value="${esc(u.invoice?.vat || "")}" maxlength="20"></label>
            <label class="field"><span>МОЛ</span><input class="input" name="invMol" value="${esc(u.invoice?.mol || "")}" maxlength="120"></label></div>
            <label class="field"><span>Адрес по регистрация</span><input class="input" name="invAddr" value="${esc(u.invoice?.address || "")}" maxlength="240"></label>
          </div>
          <label class="check"><input type="checkbox" name="marketing" ${u.marketing ? "checked" : ""}><span>Оферти и новини по имейл</span></label>
          <button class="btn btn--primary" type="submit">Запази</button>
          <p class="small acc-msg" aria-live="polite"></p>
        </form>
        <div class="acc-side">
          ${favs.length ? `<div class="form-card"><h2>${icon("heart")} Любими</h2><div class="acc-favs">${favs.slice(0, 6).map((p) => `<a href="#/p/${p.slug}" class="acc-fav"><img src="${esc(full(p.img))}" alt="" loading="lazy"><span>${esc(p.name)}</span><b>${p.min != null ? eur(p.min) : ""}</b></a>`).join("")}</div>${favs.length > 6 ? `<button type="button" class="link-btn" data-open-favs>Всички ${favs.length} →</button>` : ""}</div>` : ""}
          <form class="form-card" id="accPw">
            <h2>${icon("shield")} Парола</h2>
            ${u.hasPw ? `<label class="field"><span>Текуща парола</span><input class="input" name="current" type="password" required autocomplete="current-password"></label>` : `<p class="small muted">Влизаш с Google. Можеш да зададеш и парола, за да влизаш и с имейл.</p>`}
            <label class="field"><span>Нова парола <small class="muted">(поне 8 знака)</small></span><input class="input" name="password" type="password" required minlength="8" autocomplete="new-password"></label>
            <button class="btn btn--ghost" type="submit">${u.hasPw ? "Смени паролата" : "Задай парола"}</button>
            <p class="small acc-msg" aria-live="polite"></p>
          </form>
          <details class="form-card acc-del"><summary>Изтрий профила</summary>
            <form id="accDel"><p class="small muted">Профилът, любимите и запазените данни се изтриват веднага. Поръчките остават в магазина, колкото изисква законът (счетоводство и гаранция).</p>
            ${u.hasPw ? `<label class="field"><span>Парола за потвърждение</span><input class="input" name="password" type="password" required autocomplete="current-password"></label>` : `<label class="field"><span>Напиши ИЗТРИЙ за потвърждение</span><input class="input" name="confirm" required autocomplete="off"></label>`}
            <button class="btn btn--ghost acc-del__btn" type="submit">Изтрий профила завинаги</button><p class="small acc-msg" aria-live="polite"></p></form>
          </details>
        </div>
      </div>
    </section>`;
    const say = (form, t, ok) => { const m = form.querySelector(".acc-msg"); m.className = "small acc-msg " + (ok ? "ok" : "err"); m.textContent = t; };
    const dataF = $("#accData");
    dataF.inv.addEventListener("change", () => { dataF.querySelector("[data-invbox]").hidden = !dataF.inv.checked; });
    dataF.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(dataF));
      const patch = { name: fd.name, phone: fd.phone, marketing: !!fd.marketing, address: { method: fd.method, city: fd.city, street: fd.street },
        invoice: fd.inv ? { company: fd.invCo, eik: fd.invEik, vat: fd.invVat, mol: fd.invMol, address: fd.invAddr } : null };
      try { const d = await accApi({ action: "update", ...patch }); ACC.user = d.user; renderAccBtn(); say(dataF, "Запазено ✓", true); } catch (err) { say(dataF, err.message); }
    });
    const pwF = $("#accPw");
    pwF.addEventListener("submit", async (e) => {
      e.preventDefault(); if (!pwF.reportValidity()) return;
      try { const d = await accApi({ action: "password", current: pwF.current?.value || "", password: pwF.password.value }); pwF.reset(); if (d.user && !u.hasPw) { ACC.user = d.user; return pageProfile(); } say(pwF, "Паролата е сменена ✓", true); } catch (err) { say(pwF, err.message); }
    });
    const delF = $("#accDel");
    delF.addEventListener("submit", async (e) => {
      e.preventDefault(); if (!delF.reportValidity()) return;
      if (!confirm("Сигурен ли си? Профилът ще бъде изтрит завинаги.")) return;
      try { await accApi({ action: "delete", password: delF.password?.value || "", confirm: delF.confirm?.value || "" }); accApply({ user: null, orders: [] }); toast("Профилът е изтрит"); go("#/"); } catch (err) { say(delF, err.message); }
    });
  }

  /* ---------- старт ---------- */
  // след връщане от Google Netlify добавя ?code=&state= към адреса – махаме го, за да не остава в историята/Referer
  if (/[?&](code|state|scope|error|authuser|prompt)=/.test(location.search)) { try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) {} }
  initTheme();
  renderStatic();
  initSearch();
  renderCart();
  renderFavs();
  setCount("#cmpCount", state.compare.length);
  bind();
  initChat();
  initAnalytics();
  consentBar();
  accLoad();
  router();
  function onAcc(groups) {
    if (ACC_READY) return;
    ACC_READY = true;
    (groups || []).forEach(addGroup);
    renderCart(); renderFavs();
    const part = parseRoute().parts[0];
    if (!part || ["c", "p", "contact", "about", "blog", "guides", "moyat-telefon"].includes(part)) { const y = scrollY; router("soft"); scrollTo(0, y); }
  }
  if (window.CATALOG_ACC_READY) onAcc(window.CATALOG_ACC_READY);
  else addEventListener("gdm:acc", (e) => onAcc(e.detail));
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
