// Генерира визиите за Facebook/Instagram: node marketing/src/make.cjs
// Цените са проверени на живия сайт на 08.12.2026. Преди публикуване провери пак.
const { chromium } = require('playwright');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const OUT = path.resolve(__dirname, '..');
const A = p => 'file://' + path.join(ROOT, 'assets', p);

const css = `
@font-face{font-family:Onest;src:url(${A('fonts/onest-cyrillic-wght-normal.woff2')}) format('woff2');font-weight:100 900;unicode-range:U+0400-04FF}
@font-face{font-family:Onest;src:url(${A('fonts/onest-latin-wght-normal.woff2')}) format('woff2');font-weight:100 900}
@font-face{font-family:Unb;src:url(${A('fonts/unbounded-cyrillic-wght-normal.woff2')}) format('woff2');font-weight:200 900;unicode-range:U+0400-04FF}
@font-face{font-family:Unb;src:url(${A('fonts/unbounded-latin-wght-normal.woff2')}) format('woff2');font-weight:200 900}
*{box-sizing:border-box;margin:0;padding:0}
body{width:W;height:H;font-family:Onest,sans-serif;color:#0f0f12;overflow:hidden}
.c{position:relative;width:100%;height:100%;display:flex;flex-direction:column;padding:72px;background:#fff}
.dark{background:radial-gradient(120% 80% at 50% 30%,#2a2a33 0,#0f0f12 70%);color:#fff}
.org{background:linear-gradient(150deg,#ff5a1f,#ffa04a);color:#fff}
.top{display:flex;justify-content:space-between;align-items:center}
.logo{height:64px}
.dark .logo,.org .logo{background:#fff;border-radius:18px;padding:12px 18px;height:88px}
.tag{font:700 26px Onest;letter-spacing:.08em;text-transform:uppercase;padding:12px 22px;border-radius:999px;background:#ff5a1f;color:#fff}
.org .tag{background:#0f0f12}
h1{font:800 92px/1.02 Unb,Onest;letter-spacing:-.02em}
h2{font:700 54px/1.1 Unb,Onest}
.sub{font-size:38px;opacity:.8;margin-top:18px}
.grow{flex:1;display:flex;align-items:center;justify-content:center;min-height:0}
.grow{padding:28px 0}.grow img{width:100%;height:100%;object-fit:contain;min-height:0}
.dark .grow img{background:#fff;border-radius:40px;padding:30px;box-shadow:0 30px 80px rgba(0,0,0,.5)}
.specs{display:flex;gap:16px;flex-wrap:wrap;margin:24px 0}
.specs span{font:600 30px Onest;padding:14px 24px;border-radius:18px;background:rgba(127,127,127,.14)}
.bot{display:flex;justify-content:space-between;align-items:flex-end}
.price small{display:block;font-size:30px;opacity:.7}
.price b{font:800 96px Unb,Onest;color:#ff5a1f}
.dark .price b{color:#ffa04a}
.org .price b{color:#fff}
.url{font:700 36px Onest;padding:22px 34px;border-radius:999px;background:#0f0f12;color:#fff}
.dark .url{background:linear-gradient(150deg,#ff5a1f,#ffa04a)}
.org .url{background:#fff;color:#0f0f12}
.addr{font-size:26px;opacity:.7;margin-top:14px;text-align:right}
`;

const logo = `<img class="logo" src="${A('img/logo-h.webp')}">`;
const foot = (price, label = 'от') => `<div class="bot"><div class="price">${price ? `<small>${label}</small><b>${price}</b>` : ''}</div><div><div class="url">gdmobil.bg</div><div class="addr">ул. „Солун“ 21, Гоце Делчев</div></div></div>`;

const P = 'img/products/';
const visuals = {
  's26-ultra': (st) => `<div class="c dark">
    <div class="top">${logo}<span class="tag">Ново</span></div>
    <div style="margin-top:48px"><h1>Galaxy S26 Ultra</h1>
    <div class="specs"><span>6.9″ Dynamic AMOLED 2X</span><span>200 MP</span><span>5000 mAh</span></div></div>
    <div class="grow"><img src="${A(P + '74217b794cc78280cfca.webp')}"></div>
    ${foot('1099 €')}</div>`,
  'iphone-18-pro': () => `<div class="c">
    <div class="top">${logo}<span class="tag">Ново</span></div>
    <div style="margin-top:48px"><h1>iPhone 18 Pro</h1>
    <div class="specs"><span>6.3″</span><span>A20 Pro</span><span>48 MP</span><span>4056 mAh</span></div></div>
    <div class="grow"><img src="${A(P + '0d8f250c4a2d135009e6.webp')}"></div>
    ${foot('1479 €')}</div>`,
  'sravnenie': () => `<div class="c dark">
    <div class="top">${logo}<span class="tag">Кой е за теб?</span></div>
    <h2 style="margin-top:40px;text-align:center">Galaxy S26 Ultra <span style="color:#ffa04a">или</span> iPhone 18 Pro</h2>
    <div class="grow" style="gap:40px">
      <img style="width:48%" src="${A(P + '74217b794cc78280cfca.webp')}">
      <img style="width:48%" src="${A(P + '0d8f250c4a2d135009e6.webp')}"></div>
    <table style="width:100%;font-size:32px;border-collapse:collapse;margin:24px 0 36px">
      ${[['6.9″', 'Екран', '6.3″'], ['200 MP', 'Камера', '48 MP'], ['5000 mAh', 'Батерия', '4056 mAh'], ['от 1099 €', 'Цена', 'от 1479 €']]
        .map(([a, k, b]) => `<tr style="border-top:1px solid rgba(255,255,255,.15)"><td style="padding:16px 0;font-weight:700">${a}</td><td style="text-align:center;opacity:.6">${k}</td><td style="text-align:right;font-weight:700">${b}</td></tr>`).join('')}
    </table>
    ${foot('')}</div>`,
  'podaraci': () => `<div class="c org">
    <div class="top">${logo}<span class="tag">Подаръци 🎄</span></div>
    <h1 style="margin-top:48px">Идеи за подарък под елхата</h1>
    <div class="grow" style="gap:28px;align-items:stretch;padding:40px 0">
      ${[['cs96639.webp', 'Apple AirPods 4', '139 €'], ['cs126465.webp', 'Hoco Q42 10000 mAh 30W', '29.99 €'], ['cs99307.webp', 'Spigen Qi2.2 MagSafe 2-in-1', '149 €']]
        .map(([i, n, p]) => `<div style="flex:1;background:#fff;color:#0f0f12;border-radius:32px;padding:28px;display:flex;flex-direction:column">
          <div style="flex:1;display:flex;align-items:center;justify-content:center;min-height:0"><img style="max-height:340px;filter:none" src="${A(P + i)}"></div>
          <div style="font:600 28px/1.2 Onest;margin-top:16px">${n}</div><div style="font:800 44px Unb,Onest;color:#ff5a1f;margin-top:10px">${p}</div></div>`).join('')}
    </div>
    ${foot('')}</div>`,
  'serviz': () => `<div class="c">
    <div class="top">${logo}<span class="tag">Сервиз</span></div>
    <h1 style="margin-top:48px">Ремонт с ясна цена</h1>
    <div class="sub">Снимай телефона на сайта и виж ориентировъчна цена още преди да дойдеш.</div>
    <div class="grow"><img src="${A('img/service-hero.svg')}"></div>
    <div class="specs"><span>📷 Снимай и виж цена</span><span>🔔 Известие при готовност</span><span>📍 Проследи ремонта онлайн</span></div>
    ${foot('15 €', 'ориентировъчно от')}</div>`,
};

(async () => {
  const b = await chromium.launch();
  for (const [name, fn] of Object.entries(visuals)) {
    for (const [fmt, W, H] of [['post', 1080, 1350], ['story', 1080, 1920]]) {
      const pg = await b.newPage({ viewport: { width: W, height: H } });
      const html = `<!doctype html><meta charset="utf-8"><style>${css.replace('W', W + 'px').replace('H', H + 'px')}${fmt === 'story' ? '.c{padding:120px 72px 160px}' : ''}</style>${fn()}`;
      const tmp = path.join(require('os').tmpdir(), 'gdm-' + name + fmt + '.html'); require('fs').writeFileSync(tmp, html); await pg.goto('file://' + tmp, { waitUntil: 'load' });
      await pg.evaluate(() => document.fonts.ready);
      await pg.screenshot({ path: path.join(OUT, `${name}-${fmt}.png`) });
      await pg.close();
    }
  }
  await b.close();
})();
