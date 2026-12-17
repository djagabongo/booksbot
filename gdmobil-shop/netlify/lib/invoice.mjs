// GDMobil – фактури и проформи в PDF (кирилица с Liberation Sans, OFL).
// Фактурите са с поредни 10-цифрени номера (без пропуски) и се пазят непроменени в Blobs (inv/<номер>).
// Издаването е включено само когато собственикът е задал началния номер и е отметнал „Фактурите са включени“
// в админ панела (Магазин и доставка → Фактури) – номерацията трябва да е съгласувана със счетоводството.
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { getStore } from "@netlify/blobs";
import { regular, bold } from "./fonts/liberation.mjs";

const VAT = 20;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const money = (n) => round2(n).toLocaleString("bg-BG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Sofia" }).format(d);
const bgDate = (iso) => iso.split("-").reverse().join(".");
const ordersStore = () => getStore({ name: "gdmobil-orders", consistency: "strong" });

/** Данните на продавача: от админ панела (store.inv*), иначе известните от сайта. */
export async function sellerInfo() {
  let s = {};
  try { s = ((await getStore({ name: "gdmobil-settings" }).get("overrides", { type: "json" })) || {}).store || {}; } catch {}
  const v = (k, d = "") => (typeof s[k] === "string" && s[k].trim() ? s[k].trim() : d);
  return {
    company: v("invCompany", "ИН-ТЕЛ ЕООД"), eik: v("invEik", "101560088"), vat: v("invVat", "BG101560088"),
    address: v("invAddress", "2900 Гоце Делчев, ул. „Солун“ 21"), city: v("invCity", "Гоце Делчев"), mol: v("invMol"),
    bank: v("invBank"), iban: v("invIban"), bic: v("invBic"), issuer: v("invIssuer"),
    start: /^\d{1,10}$/.test(v("invStart")) ? Number(v("invStart")) : 0, on: s.invOn === true,
    phone: v("phone", "0893 933 338"), email: v("email", "office@gdmobil.bg"),
  };
}
export const invoicesReady = (S) => S.on && S.start > 0;

/** Редовете и сумите от поръчката (цените в сайта са с ДДС). Доставката се плаща на куриера и не влиза. */
function linesOf(o) {
  const lines = (o.items || []).map((i) => ({ name: `${i.name}${i.variant ? " – " + i.variant : ""}`.slice(0, 160), qty: i.qty || 1, gross: round2((Number(i.price) || 0) * (i.qty || 1)), code: String(i.id || "") }));
  if (o.promo?.discount) lines.push({ name: `Отстъпка (промо код ${o.promo.code})`, qty: 1, gross: -round2(o.promo.discount), code: "" });
  const total = round2(lines.reduce((a, l) => a + l.gross, 0));
  const net = round2(total / (1 + VAT / 100));
  for (const l of lines) { l.net = round2(l.gross / (1 + VAT / 100)); l.unitNet = round2(l.net / l.qty); }
  return { lines, total, net, vat: round2(total - net) };
}
const buyerOf = (o) => o.invoice
  ? { name: o.invoice.company, eik: o.invoice.eik, vat: o.invoice.vat || "", mol: o.invoice.mol || "", address: o.invoice.address || "", person: false }
  : { name: o.customer?.name || "", eik: "", vat: "", mol: "", address: "", person: true };

/** Издава фактура за поръчката (поредният номер). Връща записа. */
export async function issueInvoice(ref) {
  const store = ordersStore();
  const o = await store.get("o/" + ref, { type: "json" });
  if (!o || o.type !== "order") return { error: "Няма такава поръчка." };
  if (!(o.items || []).length) return { error: "Поръчката няма артикули." };
  const S = await sellerInfo();
  if (!invoicesReady(S)) return { error: "Фактурите не са включени: админ панел → Магазин и доставка → Фактури." };
  const last = Number(await store.get("invseq")) || 0;
  const n = Math.max(last + 1, S.start);
  const no = String(n).padStart(10, "0");
  if (await store.get("inv/" + no)) return { error: "Номер " + no + " вече е използван – провери началния номер." };
  await store.set("invseq", String(n));
  const sum = linesOf(o);
  const date = day();
  const inv = { no, kind: "invoice", ref, date, taxDate: date, seller: S, buyer: buyerOf(o), ...sum, payment: o.payment || "", email: o.customer?.email || "", createdAt: new Date().toISOString() };
  delete inv.seller.on; delete inv.seller.start;
  await store.setJSON("inv/" + no, inv);
  const index = (await store.get("invindex", { type: "json" })) || [];
  index.unshift({ no, ref, date, buyer: inv.buyer.name, eik: inv.buyer.eik, net: inv.net, vat: inv.vat, total: inv.total });
  await store.setJSON("invindex", index.slice(0, 20000));
  o.invoices = [...(o.invoices || []), no];
  await store.setJSON("o/" + ref, o);
  return { invoice: inv };
}
export const getInvoice = (no) => ordersStore().get("inv/" + no, { type: "json" });
export const invoiceIndex = async () => (await ordersStore().get("invindex", { type: "json" })) || [];

/** Проформа – не е данъчен документ, не заема номер. */
export async function proformaOf(ref) {
  const o = await ordersStore().get("o/" + ref, { type: "json" });
  if (!o || o.type !== "order") return null;
  const S = await sellerInfo();
  return { no: ref, kind: "proforma", ref, date: day(), seller: S, buyer: buyerOf(o), ...linesOf(o), payment: o.payment || "", email: o.customer?.email || "" };
}

// ---------- PDF ----------
export async function invoicePdf(inv) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const F = await pdf.embedFont(Buffer.from(regular, "base64"), { subset: true });
  const FB = await pdf.embedFont(Buffer.from(bold, "base64"), { subset: true });
  const title = inv.kind === "invoice" ? "ФАКТУРА" : "ПРОФОРМА ФАКТУРА";
  pdf.setTitle(`${title} ${inv.no}`); pdf.setAuthor(inv.seller.company); pdf.setCreator("GDMobil");
  const W = 595.28, H = 841.89, M = 42;
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const ink = rgb(0.1, 0.1, 0.12), mute = rgb(0.42, 0.42, 0.45), line = rgb(0.82, 0.82, 0.85), accent = rgb(0.93, 0.35, 0.13);
  const text = (t, x, yy, { size = 9.5, font = F, color = ink, right = false } = {}) => {
    t = String(t ?? "");
    const w = font.widthOfTextAtSize(t, size);
    page.drawText(t, { x: right ? x - w : x, y: yy, size, font, color });
  };
  const wrap = (t, width, size = 9.5, font = F) => {
    const words = String(t || "").split(/\s+/), out = [];
    let cur = "";
    for (const w of words) { const n = cur ? cur + " " + w : w; if (font.widthOfTextAtSize(n, size) > width && cur) { out.push(cur); cur = w; } else cur = n; }
    if (cur) out.push(cur);
    return out.length ? out : [""];
  };
  // заглавие
  text(title, M, y - 4, { size: 20, font: FB });
  text(inv.kind === "invoice" ? `№ ${inv.no}` : `към поръчка ${inv.ref}`, M, y - 24, { size: 12, font: FB, color: accent });
  text(inv.kind === "invoice" ? "ОРИГИНАЛ" : "Не е данъчен документ", W - M, y - 4, { size: 9, color: mute, right: true });
  text(`Дата на издаване: ${bgDate(inv.date)}`, W - M, y - 18, { right: true });
  if (inv.kind === "invoice") text(`Дата на данъчното събитие: ${bgDate(inv.taxDate)}`, W - M, y - 30, { right: true });
  text(`Място на сделката: ${inv.seller.city}`, W - M, y - (inv.kind === "invoice" ? 42 : 30), { right: true });
  y -= 62;
  // страни
  const colW = (W - 2 * M - 16) / 2;
  const party = (x, head, rows) => {
    let yy = y;
    page.drawRectangle({ x, y: y - 108, width: colW, height: 112, borderColor: line, borderWidth: 0.8 });
    text(head, x + 8, yy - 12, { size: 8.5, font: FB, color: mute }); yy -= 26;
    for (const [k, v, b] of rows) {
      if (!v) continue;
      for (const [i, l] of wrap(k ? `${k}: ${v}` : v, colW - 16, b ? 10.5 : 9.5, b ? FB : F).entries()) { if (yy < y - 104) break; text(l, x + 8, yy, { size: b ? 10.5 : 9.5, font: b ? FB : F }); yy -= b ? 14 : 12; if (i > 2) break; }
    }
  };
  const S = inv.seller, B = inv.buyer;
  party(M, "ДОСТАВЧИК", [["", S.company, true], ["ЕИК", S.eik], ["ДДС №", S.vat], ["Адрес", S.address], ["МОЛ", S.mol], ["Тел.", S.phone]]);
  party(M + colW + 16, "ПОЛУЧАТЕЛ", B.person ? [["", B.name, true], ["", "Физическо лице"]] : [["", B.name, true], ["ЕИК", B.eik], ["ДДС №", B.vat], ["Адрес", B.address], ["МОЛ", B.mol]]);
  y -= 128;
  // таблица
  const cols = [{ h: "№", w: 22 }, { h: "Наименование на стоката", w: 0 }, { h: "Мярка", w: 36 }, { h: "К-во", w: 34, r: 1 }, { h: "Ед. цена без ДДС", w: 78, r: 1 }, { h: "Стойност без ДДС", w: 82, r: 1 }];
  cols[1].w = W - 2 * M - cols.reduce((a, c) => a + c.w, 0);
  const head = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 20, color: rgb(0.95, 0.95, 0.96) });
    let x = M;
    for (const c of cols) { text(c.h, c.r ? x + c.w - 4 : x + 4, y, { size: 8.5, font: FB, right: !!c.r }); x += c.w; }
    y -= 20;
  };
  head();
  inv.lines.forEach((l, i) => {
    const names = wrap(l.name + (l.code ? ` (арт. ${l.code})` : ""), cols[1].w - 8);
    const h = names.length * 12 + 6;
    if (y - h < 150) { page = pdf.addPage([W, H]); y = H - M; head(); }
    let x = M;
    const vals = [String(i + 1), null, "бр.", String(l.qty), money(l.unitNet), money(l.net)];
    cols.forEach((c, k) => {
      if (k === 1) names.forEach((n, j) => text(n, x + 4, y - j * 12));
      else text(vals[k], c.r ? x + c.w - 4 : x + 4, y, { right: !!c.r });
      x += c.w;
    });
    y -= h;
    page.drawLine({ start: { x: M, y: y + 8 }, end: { x: W - M, y: y + 8 }, thickness: 0.5, color: line });
  });
  // суми
  y -= 6;
  const tot = (k, v, b) => { text(k, W - M - 110, y, { right: true, font: b ? FB : F, size: b ? 11 : 9.5 }); text(v, W - M - 4, y, { right: true, font: b ? FB : F, size: b ? 11 : 9.5 }); y -= b ? 18 : 14; };
  tot(`Данъчна основа ${VAT}%:`, money(inv.net) + " €");
  tot(`ДДС ${VAT}%:`, money(inv.vat) + " €");
  tot("Сума за плащане:", money(inv.total) + " €", true);
  y -= 6;
  text(`Начин на плащане: ${inv.payment || "—"}`, M, y); y -= 13;
  if (S.iban) { text(`Банкова сметка: ${S.iban}${S.bic ? " · BIC " + S.bic : ""}${S.bank ? " · " + S.bank : ""}`, M, y); y -= 13; }
  text(`Основание: поръчка ${inv.ref} от онлайн магазина gdmobil.bg`, M, y, { color: mute }); y -= 13;
  if (inv.kind === "proforma") { text("Проформата не е данъчен документ. Фактурата се издава след плащане или доставка.", M, y, { color: mute }); y -= 13; }
  // подписи
  y = Math.min(y - 30, 120);
  text(`Получил: ........................................`, M, y);
  text(`Съставил: ${S.issuer || "........................................"}`, W - M, y, { right: true });
  text("Подписът и печатът не са задължителни реквизити на фактурата (чл. 114, ал. 6 от ЗДДС).", M, 46, { size: 7.5, color: mute });
  return pdf.save();
}

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
export const pdfName = (inv) => (inv.kind === "invoice" ? `faktura-${inv.no}.pdf` : `proforma-${inv.ref}.pdf`);
export async function invoicePdfBase64(inv) { return b64(await invoicePdf(inv)); }
