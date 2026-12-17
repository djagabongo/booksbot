// GDMobil – проверки на всеки час (Telegram):
// • незавършени поръчки на клиенти, оставили имейл (след поне 1 час) – еднократно известие до магазина;
// • сайтът, каталогът и хранилището на поръчките отговарят ли (известие при 2 поредни грешки и при възстановяване);
// • грешки при изпращане на имейли през Brevo (не по-често от веднъж на 6 часа).
import { getStore } from "@netlify/blobs";
import { notify, tgOn } from "../lib/telegram.mjs";
import { eur, sofiaDay } from "../lib/shopbot.mjs";
import { siteCheck } from "../lib/sitecheck.mjs";
import { agentConfig } from "../lib/agentstart.mjs";
import { withAlert } from "../lib/alert.mjs";

const SITE = () => (process.env.URL || "https://gdmobil.bg").replace(/\/$/, "");

async function check(url, test) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { "cache-control": "no-cache" } });
    if (!r.ok) return `${url.replace(SITE(), "") || "/"} → ${r.status}`;
    return test ? await test(r) : "";
  } catch (e) { return `${url.replace(SITE(), "") || "/"} → ${String(e?.name === "TimeoutError" ? "няма отговор за 12 сек." : e).slice(0, 80)}`; }
}

export async function hourly() {
  if (!tgOn()) return { skipped: "telegram" };
  const store = getStore({ name: "gdmobil-orders", consistency: "strong" });
  const site = SITE(), report = { carts: 0 };

  // ---------- 1) здраве на сайта ----------
  const problems = (await Promise.all([
    check(site + "/"),
    check(site + "/feeds/base.json", async (r) => ((await r.json())?.rows?.length > 100 ? "" : "каталогът е празен")),
    check(site + "/api/settings"),
    (async () => { try { await store.setJSON("health/ping", { at: new Date().toISOString() }); return (await store.get("health/ping", { type: "json" }))?.at ? "" : "хранилище: не чете"; } catch (e) { return "хранилище на поръчките: " + String(e).slice(0, 80); } })(),
  ])).filter(Boolean);
  const st = (await store.get("health/state", { type: "json" }).catch(() => null)) || { fails: 0, down: false };
  if (problems.length) {
    st.fails = (st.fails || 0) + 1;
    if (st.fails >= 2 && !st.down) {
      st.down = true; st.since = new Date().toISOString();
      await notify(`🚨 GDMobil: сайтът или поръчките имат проблем (2 поредни проверки):\n${problems.map((p) => "• " + p).join("\n")}\n\nПровери ${site} и Netlify → Deploys. Ще пиша, когато се оправи.`);
    }
  } else {
    if (st.down) await notify(`✅ GDMobil: сайтът и поръчките отново работят.`);
    st.fails = 0; st.down = false;
  }
  await store.setJSON("health/state", st).catch(() => {});
  report.problems = problems;

  // ---------- 2) имейли ----------
  try {
    const f = await store.get("health/mailfail", { type: "json" });
    const sent = await store.get("health/mailalert", { type: "json" });
    if (f && Date.now() - Date.parse(f.at) < 2 * 3600e3 && (!sent || f.at > sent.failAt) && (!sent || Date.now() - Date.parse(sent.at) > 6 * 3600e3)) {
      const hint = /ip address/i.test(f.error) ? "\nBrevo блокира непознат IP адрес: Brevo → Security → Authorised IPs → изключи блокирането."
        : /key|unauthori[sz]ed|401/i.test(f.error + f.status) ? "\nПровери BREVO_API_KEY в Netlify (трябва да е API ключ, започващ с xkeysib-)."
        : /sender|from/i.test(f.error) ? "\nПровери подателя (MAIL_FROM) в Brevo → Senders." : "";
      await notify(`📧 GDMobil: имейл до клиент не тръгна (Brevo${f.status ? " " + f.status : ""}): ${f.error}${hint}\nАдмин → Магазин → „Изпрати тестов имейл“ за проверка.`);
      await store.setJSON("health/mailalert", { at: new Date().toISOString(), failAt: f.at });
      report.mailAlert = true;
    }
  } catch {}

  // ---------- 3) незавършени поръчки ----------
  try {
    const { blobs } = await store.list({ prefix: "cart/" });
    for (const b of blobs) {
      const c = await store.get(b.key, { type: "json" });
      if (!c || c.tg || !c.at || Date.now() - Date.parse(c.at) < (Number(process.env.CART_NOTIFY_MIN) || 60) * 60e3 || Date.now() - Date.parse(c.at) > 3 * 864e5) continue;
      const total = (c.items || []).reduce((a, i) => a + (Number(i.price) || 0) * (i.qty || 1), 0);
      await notify(`🛒 Незавършена поръчка (преди ${Math.round((Date.now() - Date.parse(c.at)) / 3600e3)} ч)\n${c.email}\n${(c.items || []).map((i) => `• ${i.name}${i.variant ? " · " + i.variant : ""} – ${i.qty} × ${eur(i.price)}`).join("\n")}\nОбщо: ${eur(total)}\n\nКлиентът е поискал напомняне по имейл – ще го получи при дневната проверка. Можеш да му пишеш и сам.`);
      c.tg = new Date().toISOString();
      await store.setJSON(b.key, c);
      report.carts++;
    }
  } catch (e) { report.cartError = String(e).slice(0, 120); }

  // ---------- 4) нощна проверка на сайта (03:xx българско време; съобщение само при проблем) ----------
  try {
    const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Sofia", hour: "2-digit", hour12: false }).format(new Date()));
    const day = sofiaDay(new Date());
    if (h === 3 && (await agentConfig()).check && (await store.get("check/last")) !== day) {
      await store.set("check/last", day);
      const r = await siteCheck(site, store);
      report.check = r.issues.length;
      if (r.issues.length) await notify(r.text + "\n\n(Нощна проверка · /check за нова · изключване от /agents)");
    }
  } catch (e) { report.checkError = String(e).slice(0, 120); }
  return report;
}

const handler = async () => { console.log("hourly", JSON.stringify(await hourly())); };

export const config = { schedule: "17 * * * *" };

export default withAlert("hourly", handler);
