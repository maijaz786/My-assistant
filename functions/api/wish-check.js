// Wish list price tracker. POST {id?} → checks one item (id) or every item due (not checked in ~20 h).
// Called by the app (Check now / on open) and once a day by the GitHub Actions schedule.
import { shoppingSearch, pickExact, amazonSearch, walmartSearch, rankExact, kindOf, primaryOf } from "../../lib/shopping.js";
export async function onRequestPost({ request, env }) {
  if (!env.DATA) return Response.json({ error: "KV binding DATA missing." }, { status: 500 });
  if (!env.SERPAPI_KEY) return Response.json({ error: "SERPAPI_KEY missing." }, { status: 500 });
  let id = null; try { id = (await request.json()).id || null; } catch {}
  const data = await env.DATA.get("data:main", "json");
  if (!data || !Array.isArray(data.wish)) return Response.json({ wish: [], checked: 0 });
  const now = Date.now();
  const due = data.wish.filter((w) => !w.got && (id ? w.id === id : !w.lastCheck || now - w.lastCheck > 20 * 3600e3)).slice(0, id ? 1 : 10);
  let checked = 0; const alerts = [];
  for (const w of due) {
    try {
      const kind = w.kind || (w.kind = kindOf(w.query));
      let { offers } = await shoppingSearch(env, w.query, false);
      let hits = pickExact(offers, w.query);
      // not enough of the main stores? look deeper (full Google Shopping, then Amazon directly)
      if (hits.filter((o) => primaryOf(o.store, kind)).length < 2) {
        try { const f = await shoppingSearch(env, w.query, true); hits = pickExact([...offers, ...f.offers], w.query); } catch {}
      }
      const direct = [];
      if (kind === "general" && !hits.some((o) => /amazon/i.test(o.store))) direct.push(amazonSearch(env, w.query));
      if (!hits.some((o) => /walmart/i.test(o.store))) direct.push(walmartSearch(env, w.query));
      for (const r of await Promise.allSettled(direct)) if (r.status === "fulfilled") hits = [...hits, ...pickExact(r.value, w.query)];
      // usual new retail price (asked from Gemini, refreshed weekly): anything far below it is a fake or used item
      if (!w.ref || now - (w.refAt || 0) > 7 * 864e5) { const p = await usualPrice(env, w.query); if (p) { w.ref = p; w.refAt = now; } }
      if (w.ref) hits = hits.filter((o) => o.price >= w.ref * 0.6);
      hits = rankExact(hits, kind);
      w.lastCheck = now; w.lastError = ""; checked++;
      if (hits.length) {
        const b = hits[0], prev = w.best && typeof w.best.price === "number" ? w.best.price : null;
        if (prev != null && b.price < prev - 0.009) w.drop = { from: prev, to: b.price, store: b.store, at: now, seen: false };
        w.best = { store: b.store, price: b.price, url: b.url, title: b.title, at: now };
        w.others = hits.slice(1, 4).map((o) => ({ store: o.store, price: o.price, url: o.url, title: o.title }));
        if (w.low == null || b.price < w.low.price) w.low = { price: b.price, store: b.store, at: now };
        w.history = [...(w.history || []), { at: now, price: b.price, store: b.store }].slice(-90);
        // price alert: the best price reached the user's target
        const t = Number(w.target);
        if (t > 0 && b.price <= t + 0.009) {
          const isNew = !w.hit || w.hit.price - b.price > 0.009 || w.hit.cleared;
          w.hit = { price: b.price, store: b.store, url: b.url, title: b.title, at: now, seen: isNew ? false : w.hit.seen };
          if (isNew) alerts.push(w);
        } else if (w.hit) w.hit.cleared = true;
      } else w.best = w.best ? { ...w.best, stale: true } : null;
    } catch (e) { w.lastError = String(e).slice(0, 120); w.lastCheck = now; }
  }
  if (checked || due.length) { data.updatedAt = now; await env.DATA.put("data:main", JSON.stringify(data)); }
  // phone push via the free ntfy app (optional: set NTFY_TOPIC in Cloudflare)
  if (env.NTFY_TOPIC) for (const w of alerts) {
    try {
      await fetch(`https://ntfy.sh/${encodeURIComponent(env.NTFY_TOPIC)}`, { method: "POST",
        headers: { Title: `Price alert: ${w.name}`.slice(0, 120), Tags: "moneybag", Priority: "high", Click: w.hit.url || "https://my-assistant-ap4.pages.dev/", Actions: `view, Buy at ${w.hit.store}, ${w.hit.url || "https://my-assistant-ap4.pages.dev/"}` },
        body: `$${w.hit.price.toFixed(2)} at ${w.hit.store} (your target $${Number(w.target).toFixed(2)}). Tap to buy.` });
    } catch {}
  }
  return Response.json({ wish: data.wish, checked, alerts: alerts.map((w) => w.id) });
}

async function usualPrice(env, q) {
  if (!env.GEMINI_API_KEY) return 0;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent?key=${env.GEMINI_API_KEY}`, {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ contents: [{ parts: [{ text: `What does a brand-new "${q}" normally cost at major US retailers right now, in US dollars? Return ONLY JSON: {"price": number}` }] }], generationConfig: { responseMimeType: "application/json" } }),
    });
    const j = await r.json();
    const t = j?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    return Number(JSON.parse(t.replace(/```json|```/g, "")).price) || 0;
  } catch { return 0; }
}
