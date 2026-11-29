// Price compare via Google Shopping (SerpApi). Off unless SERPAPI_KEY is set.
export async function onRequestGet({ env }) { return Response.json({ on: !!env.SERPAPI_KEY }); }
export async function onRequestPost({ request, env }) {
  const key = env.SERPAPI_KEY;
  if (!key) return Response.json({ source: "off", offers: [], error: "Price compare is turned off." });
  let q = "";
  try { q = String((await request.json()).query || "").trim().slice(0, 200); } catch {}
  if (!q) return Response.json({ error: "Missing query." }, { status: 400 });
  const call = async (engine) => {
    const u = new URL("https://serpapi.com/search.json");
    u.search = new URLSearchParams({ engine, q, gl: "us", hl: "en", api_key: key }).toString();
    const r = await fetch(u, { signal: AbortSignal.timeout(engine.endsWith("light") ? 15000 : 22000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(`SerpApi ${engine} ${r.status}: ${String(j.error || "").slice(0, 150)}`);
    return j;
  };
  try {
    let j;
    try { j = await call("google_shopping_light"); } catch (e) { console.log(String(e)); j = await call("google_shopping"); }
    const list = [...(j.shopping_results || []), ...(j.inline_shopping_results || [])];
    const offers = list.map((x) => ({
      store: String(x.source || x.seller || ""), title: String(x.title || ""),
      price: typeof x.extracted_price === "number" ? x.extracted_price : null,
      url: String(x.link || x.product_link || ""), thumb: x.thumbnail ? String(x.thumbnail) : undefined,
      note: x.delivery ? String(x.delivery) : undefined,
    })).filter((o) => o.store && o.url.startsWith("http"));
    return Response.json({ source: "google", offers });
  } catch (err) {
    console.log("Price lookup failed:", String(err).slice(0, 300));
    return Response.json({ source: "none", offers: [], error: String(err).slice(0, 200) });
  }
}
