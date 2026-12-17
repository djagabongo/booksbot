// Корици на блога (1200×630) във визията на сайта: тъмен фон с оранжево сияние, логото на GDMobil,
// етикет, кратко заглавие и реалните снимки на моделите от каталога (без фон) или илюстрациите на ремонтите от сайта.
// node tools/blog_covers2.js <папка с изрязани PNG (име = хеш на снимката)>
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const R = path.resolve(__dirname, "..");
const CUT = process.argv[2];
const OUT = path.join(R, "assets/img/blog");
const f = (p) => "file://" + p;
const ART = { // същите илюстрации като в сервиза (repairArt)
  screen: '<rect x="39" y="15" width="42" height="90" rx="6" class="s"/><path class="c" d="M52 15 58 40 49 52 62 66 55 84 63 105M58 40l14 8 9-6M62 66l19 4M49 52 39 58"/>',
  plug: '<rect x="39" y="15" width="42" height="90" rx="6" class="s"/><rect x="52" y="104" width="16" height="5" rx="2" class="o"/><path class="l" d="M60 112v4c0 4-3 6-8 6"/><rect x="55" y="116" width="10" height="6" rx="2" class="o"/><path class="k" d="M46 98l-6-4M74 98l6-4M60 96v-6"/>',
  battery: '<rect x="39" y="15" width="42" height="90" rx="6" class="s"/><rect x="48" y="44" width="24" height="40" rx="4" class="l"/><rect x="55" y="40" width="10" height="4" rx="1" class="o"/><rect x="51" y="72" width="18" height="9" rx="2" class="w"/><path class="b" d="M61 50 54 62h6l-2 8 8-12h-6z"/>',
  software: '<rect x="39" y="15" width="42" height="90" rx="6" class="s"/><circle cx="60" cy="60" r="13" class="l"/><path class="l" d="M60 41v-5M60 84v-5M41 60h-5M84 60h-5M47 47l-4-4M77 77l-4-4M73 47l4-4M43 77l4-4"/><circle cx="60" cy="60" r="5" class="o"/>',
};
const POSTS = [
  ["iphone-18-pro-kakvo-novo", "iPhone", "iPhone 18 Pro:<br>какво ново", ["0d8f250c4a2d135009e6", "f2c7e153597fdf66ded5", "b90307af3edbfe26a6aa"]],
  ["iphone-duo-ili-galaxy-z-fold-8", "iPhone", "iPhone Duo или<br>Galaxy Z Fold 8", ["89e7654c285a0e4bbf52", "45fe0b9ba2ad3c097670"]],
  ["iphone-17-air-ili-17e", "iPhone", "iPhone 17, Air<br>или 17e", ["d8b24950966702fe91f8", "9e7e76a8915e4caa08dc", "52e52f1c06af87e72572"]],
  ["galaxy-s26-s26-plus-ili-ultra", "Samsung", "Galaxy S26, S26+<br>или Ultra", ["a1b9e519342e193e8269", "cc5fab56cb1570c2c5ce", "74217b794cc78280cfca"]],
  ["galaxy-s26-fe-ili-s26", "Samsung", "Galaxy S26 FE<br>или S26", ["48b156ce9fc5d46327c2", "a1b9e519342e193e8269"]],
  ["galaxy-a17-a27-a37-a57", "Samsung", "Galaxy A17, A27,<br>A37 или A57", ["7699ffc5e4b7431d2844", "004c1d0e819fe3fb252a", "939dd9b8a38a5b4a5e97", "b1eecf4d0e607fab0eb1"]],
  ["galaxy-z-fold-8-ultra-i-z-flip-8", "Samsung", "Z Fold 8 Ultra<br>и Z Flip 8", ["45fe0b9ba2ad3c097670", "ed976a2a3c12403f252d", "e55f9b427bbefa3e384a"]],
  ["schupen-displey-remont-ili-nov-telefon", "Сервиз", "Счупен дисплей:<br>ремонт или нов?", null, ["screen"]],
  ["telefonat-ne-se-zarezhda", "Сервиз", "Телефонът<br>не се зарежда?", null, ["plug", "battery"]],
  ["kak-proticha-remontat-v-gdmobil", "Сервиз", "Как протича<br>ремонтът", null, ["screen", "battery", "software"]],
];
const font = (n) => f(path.join(R, "assets/fonts", n));
const css = `
@font-face{font-family:U;src:url(${font("unbounded-cyrillic-wght-normal.woff2")});unicode-range:U+0400-04FF}
@font-face{font-family:U;src:url(${font("unbounded-latin-wght-normal.woff2")})}
@font-face{font-family:O;src:url(${font("onest-cyrillic-wght-normal.woff2")});unicode-range:U+0400-04FF}
@font-face{font-family:O;src:url(${font("onest-latin-wght-normal.woff2")})}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;background:#0d0d0f;font-family:O;color:#fff;position:relative}
.glow{position:absolute;inset:0;background:radial-gradient(520px 420px at 82% 58%,rgba(255,90,31,.55),transparent 70%),radial-gradient(380px 300px at 100% 0%,rgba(255,176,74,.28),transparent 70%),radial-gradient(420px 320px at 0% 100%,rgba(255,77,26,.16),transparent 70%)}
.grid{position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.07) 1.2px,transparent 1.3px);background-size:26px 26px;mask-image:linear-gradient(90deg,#000 0,transparent 75%)}
.ring{position:absolute;width:560px;height:560px;right:-10px;top:60px;border-radius:50%;border:1.5px solid rgba(255,155,61,.25)}
.ring.r2{width:420px;height:420px;right:60px;top:130px;border-color:rgba(255,155,61,.15)}
.copy{position:absolute;left:64px;top:56px;bottom:56px;width:520px;display:flex;flex-direction:column}
.logo{height:46px;width:auto;align-self:flex-start}
.tag{margin-top:auto;align-self:flex-start;padding:9px 18px;border-radius:999px;background:linear-gradient(135deg,#ff4d1a,#ff7a2e 55%,#ffb04a);font-weight:700;font-size:20px;letter-spacing:.12em;text-transform:uppercase}
h1{font-family:U;font-weight:600;font-size:52px;line-height:1.08;letter-spacing:-.01em;margin:22px 0 0}
.foot{margin-top:26px;display:flex;gap:14px;align-items:center;color:#bdb8b2;font-size:21px}
.foot i{width:6px;height:6px;border-radius:50%;background:#ff7a2e}
.stage{position:absolute;right:40px;top:70px;width:540px;height:500px;display:flex;align-items:flex-end;justify-content:center}
.stage img{height:440px;width:auto;max-width:330px;object-fit:contain;margin:0 -18px;filter:drop-shadow(0 30px 40px rgba(0,0,0,.6))}
.stage.n1 img{height:480px}.stage.n2 img{height:450px;max-width:300px;margin:0 -10px}
.stage.n3 img{height:410px;max-width:220px}.stage.n4 img{height:350px;max-width:170px;margin:0 -16px}
.stage img:nth-child(even){transform:translateY(-22px)}
.plinth{position:absolute;right:70px;bottom:44px;width:480px;height:60px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,122,46,.55),transparent)}
.art{position:absolute;right:40px;top:60px;width:540px;height:510px;display:flex;align-items:center;justify-content:center;gap:10px}
.art svg{height:440px;width:auto;filter:drop-shadow(0 30px 40px rgba(0,0,0,.6))}
.art.n2 svg{height:400px}.art.n3 svg{height:330px;margin:0 -30px}
.art.n3 svg:nth-child(2){height:400px;z-index:2}
.bd{fill:#232327;stroke:rgba(255,255,255,.12);stroke-width:1}.s{fill:#3b3b44}.c{fill:none;stroke:#fff;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.l{fill:none;stroke:#ff7a2e;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}.o{fill:#ff7a2e}.w{fill:#ff4d1a}.b{fill:#ffb04a}.k{fill:none;stroke:#ff7a2e;stroke-width:3;stroke-linecap:round}`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
  for (const [slug, tag, title, imgs, art] of POSTS) {
    const right = imgs
      ? `<div class="plinth"></div><div class="stage n${imgs.length}">${imgs.map((h) => `<img src="${f(path.join(CUT, h + ".png"))}">`).join("")}</div>`
      : `<div class="plinth"></div><div class="art n${art.length}">${art.map((a) => `<svg viewBox="28 4 64 124"><rect x="34" y="8" width="52" height="104" rx="11" class="bd"/>${ART[a]}</svg>`).join("")}</div>`;
    const tmp = path.join(CUT, "_cover.html");
    fs.writeFileSync(tmp, `<html><head><style>${css}</style></head><body><div class="glow"></div><div class="grid"></div><div class="ring"></div><div class="ring r2"></div>${right}
      <div class="copy"><img class="logo" src="${f(path.join(R, "assets/img/logo-h-light.webp"))}"><span class="tag">${tag}</span><h1>${title}</h1><div class="foot"><span>Блог</span><i></i><span>gdmobil.bg</span><i></i><span>Гоце Делчев</span></div></div></body></html>`);
    await p.goto(f(tmp));
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(150);
    const png = path.join(CUT, slug + "-cover.png");
    await p.screenshot({ path: png });
    console.log(slug);
  }
  await b.close();
})();
