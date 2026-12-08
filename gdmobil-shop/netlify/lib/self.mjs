// Четене на статичен файл от същия сайт от сървърна функция.
// Заявка към собствения домейн (gdmobil.bg) понякога не минава от средата на функциите,
// затова опитваме по ред: постоянния адрес на текущото публикуване в Netlify, DEPLOY_URL,
// адреса на заявката и основния URL.
export async function selfFetch(path, req, context, ms = 4000) {
  const bases = [
    context?.deploy?.id && context?.site?.name ? `https://${context.deploy.id}--${context.site.name}.netlify.app` : "",
    process.env.DEPLOY_URL || "",
    req ? new URL(req.url).origin : "",
    process.env.URL || "",
  ].filter((b, i, a) => b && a.indexOf(b) === i);
  let last = null;
  for (const b of bases) {
    try {
      const r = await fetch(b + path, { signal: AbortSignal.timeout(ms) });
      if (r.ok) return r;
      last = new Error(`${r.status} от ${b}`);
    } catch (e) { last = e; }
  }
  throw last || new Error("няма адрес");
}
