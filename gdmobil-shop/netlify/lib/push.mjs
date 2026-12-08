// GDMobil – push известия в браузъра за промяна на статуса на поръчка/ремонт.
// VAPID ключовете се създават автоматично при първата нужда и се пазят в Netlify Blobs
// (не е нужна настройка в Netlify). Абонаментите се пазят към самата заявка (o.push).
import webpush from "web-push";

let cached = null;
export async function vapidKeys(store) {
  if (cached) return cached;
  let k = await store.get("push/vapid", { type: "json" }).catch(() => null);
  if (!k || !k.publicKey || !k.privateKey) {
    k = webpush.generateVAPIDKeys();
    await store.setJSON("push/vapid", k);
    const again = await store.get("push/vapid", { type: "json" }).catch(() => null); // при едновременно създаване печели записаният
    if (again?.publicKey) k = again;
  }
  return (cached = k);
}

/** Проверява абонамент от браузъра; връща почистен обект или null. */
export function cleanSub(s) {
  if (!s || typeof s !== "object" || typeof s.endpoint !== "string" || s.endpoint.length > 800) return null;
  let u; try { u = new URL(s.endpoint); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const k = s.keys || {};
  if (typeof k.p256dh !== "string" || typeof k.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100) return null;
  return { endpoint: s.endpoint, keys: { p256dh: k.p256dh, auth: k.auth }, at: new Date().toISOString() };
}

/** Изпраща известие до всички абонати на заявката. Изтрива изтеклите абонаменти. Връща броя изпратени. */
export async function pushOrder(store, o, { title, body, url }) {
  const subs = Array.isArray(o.push) ? o.push : [];
  if (!subs.length) return 0;
  const k = await vapidKeys(store);
  const opts = { vapidDetails: { subject: "mailto:office@gdmobil.bg", publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 3 * 86400, timeout: 6000 };
  const payload = JSON.stringify({ title, body, url, tag: "gdm-" + o.ref });
  let sent = 0;
  const gone = new Set();
  await Promise.all(subs.map((s) => webpush.sendNotification(s, payload, opts).then(() => sent++).catch((e) => {
    if (e && (e.statusCode === 404 || e.statusCode === 410)) gone.add(s.endpoint);
  })));
  if (gone.size) o.push = subs.filter((s) => !gone.has(s.endpoint));
  return sent;
}
