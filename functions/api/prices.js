// Price compare via Google Shopping (SerpApi). Off unless SERPAPI_KEY is set.
import { shoppingSearch, amazonSearch, walmartSearch } from "../../lib/shopping.js";
export async function onRequestGet({ env }) { return Response.json({ on: !!env.SERPAPI_KEY }); }
export async function onRequestPost({ request, env }) {
  if (!env.SERPAPI_KEY) return Response.json({ source: "off", offers: [], error: "Price compare is turned off." });
  let q = "", full = false, amazon = false, store = "";
  try { const b = await request.json(); q = String(b.query || "").trim().slice(0, 200); full = !!b.full; amazon = !!b.amazon; store = String(b.store || ""); } catch {}
  if (!q) return Response.json({ error: "Missing query." }, { status: 400 });
  try {
    if (store === "walmart") return Response.json({ source: "walmart", offers: await walmartSearch(env, q) });
    if (amazon || store === "amazon") return Response.json({ source: "amazon", offers: await amazonSearch(env, q) });
    return Response.json(await shoppingSearch(env, q, full));
  }
  catch (err) {
    console.log("Price lookup failed:", String(err).slice(0, 300));
    return Response.json({ source: "none", offers: [], error: String(err).slice(0, 200) });
  }
}
