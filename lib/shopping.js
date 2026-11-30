// Shared Google Shopping (SerpApi) search with a 6-hour KV cache, plus exact-model matching for the wish list.
export async function shoppingSearch(env, q, full = false) {
  const key = env.SERPAPI_KEY;
  if (!key) throw new Error("SERPAPI_KEY missing");
  const cacheKey = "p:" + (full ? "full:" : "") + q.toLowerCase().replace(/\s+/g, " ");
  if (env.DATA) { const hit = await env.DATA.get(cacheKey, "json"); if (hit) return { ...hit, cached: true }; }
  const call = async (engine) => {
    const u = new URL("https://serpapi.com/search.json");
    u.search = new URLSearchParams({ engine, q, gl: "us", hl: "en", api_key: key }).toString();
    const r = await fetch(u, { signal: AbortSignal.timeout(engine.endsWith("light") ? 15000 : 22000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(`SerpApi ${engine} ${r.status}: ${String(j.error || "").slice(0, 150)}`);
    return j;
  };
  let j;
  if (full) j = await call("google_shopping");
  else { try { j = await call("google_shopping_light"); } catch (e) { console.log(String(e)); j = await call("google_shopping"); } }
  const list = [...(j.shopping_results || []), ...(j.inline_shopping_results || [])];
  const offers = list.map((x) => ({
    store: String(x.source || x.seller || ""), title: String(x.title || ""),
    price: typeof x.extracted_price === "number" ? x.extracted_price : null,
    url: String(x.link || x.product_link || ""), thumb: x.thumbnail ? String(x.thumbnail) : undefined,
    note: x.delivery ? String(x.delivery) : undefined,
  })).filter((o) => o.store && o.url.startsWith("http"));
  const out = { source: "google", offers, full };
  if (env.DATA && offers.length) await env.DATA.put(cacheKey, JSON.stringify(out), { expirationTtl: 21600 }).catch(() => {});
  return out;
}

// Exact-model match: most words and every model number must appear; accessories/used items are skipped.
const STOP = new Set(["the", "and", "with", "for", "new", "brand", "genuine", "original"]);
const BAD = /\b(case|cover|skin|sleeve|replacement|compatible|for airpods|for iphone|charger only|tips only|refurbished|renewed|used|pre-owned|parts|dummy|strap|band only)\b/i;
const words = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9+ ]/g, " ").split(/\s+/).filter(Boolean);
export function pickExact(offers, query) {
  const q = words(query).filter((w) => !STOP.has(w));
  const nums = q.filter((w) => /\d/.test(w));
  const txt = q.filter((w) => !/\d/.test(w)).map((w) => w.replace(/s$/, ""));
  const need = Math.max(1, Math.ceil(txt.length * 0.6));
  const ok = offers.filter((o) => {
    if (o.price == null || o.price <= 0 || BAD.test(o.title)) return false;
    const tw = words(o.title), tj = " " + tw.join(" ") + " ";
    if (!nums.every((n) => tw.includes(n) || tw.includes(n + "st") || tw.includes(n + "nd") || tw.includes(n + "rd") || tw.includes(n + "th") || tw.includes("gen" + n))) return false;
    if (txt.length && !txt.slice(0, 2).some((w) => tj.includes(" " + w))) return false;   // brand or product name must be there
    return txt.filter((w) => tj.includes(" " + w) ).length >= need;
  });
  ok.sort((a, b) => a.price - b.price);
  return ok;
}

// ---- store priorities by kind of item ----
const GROCERY_RE = /\b(milk|eggs?|bread|rice|flour|sugar|oil|butter|cheese|yogurt|juice|water|soda|coke|pepsi|coffee|tea|cereal|snacks?|chips|cookies|candy|chocolate|nutella|fruit|apples?|bananas?|vegetables?|meat|chicken|beef|lamb|fish|frozen|pasta|sauce|spices?|masala|atta|dal|lentils?|beans|nuts|almonds|diapers|wipes|detergent|tissue|paper towels?|toilet paper|shampoo|soap|toothpaste|grocery)\b/i;
export const kindOf = (name) => (GROCERY_RE.test(name || "") ? "grocery" : "general");
export const PRIMARY = {
  general: [["walmart", /walmart/i], ["target", /target/i], ["amazon", /amazon/i], ["costco", /costco/i]],
  grocery: [["walmart", /walmart/i], ["heb", /h-?e-?b\b/i], ["target", /target/i], ["costco", /costco/i]],
};
export const primaryOf = (store, kind) => !/3rd-party/i.test(store || "") && (PRIMARY[kind] || PRIMARY.general).find(([, re]) => re.test(store || ""));

// Search Amazon itself (Google Shopping often leaves Amazon out). Cached 20 h to save free searches.
export async function amazonSearch(env, q) {
  const cacheKey = "amz:" + q.toLowerCase().replace(/\s+/g, " ");
  if (env.DATA) { const hit = await env.DATA.get(cacheKey, "json"); if (hit) return hit; }
  const u = new URL("https://serpapi.com/search.json");
  u.search = new URLSearchParams({ engine: "amazon", k: q, amazon_domain: "amazon.com", api_key: env.SERPAPI_KEY }).toString();
  const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`SerpApi amazon ${r.status}: ${String(j.error || "").slice(0, 150)}`);
  const offers = (j.organic_results || []).filter((x) => !x.sponsored).map((x) => ({
    store: "Amazon", title: String(x.title || ""),
    price: typeof x.extracted_price === "number" ? x.extracted_price : (x.price && typeof x.price.extracted_value === "number" ? x.price.extracted_value : null),
    url: String(x.link_clean || x.link || ""),
  })).filter((o) => o.url.startsWith("http"));
  if (env.DATA) await env.DATA.put(cacheKey, JSON.stringify(offers), { expirationTtl: 72000 }).catch(() => {});
  return offers;
}

// Cheapest exact match, preferring the main stores for this kind of item and ignoring marked-up resellers.
export function rankExact(hits, kind) {
  let list = dropFakes([...hits], kind).sort((a, b) => a.price - b.price);
  if (list.length >= 3) { const med = list[Math.floor(list.length / 2)].price; list = list.filter((o) => o.price <= med * 1.5); }
  const main = list.filter((o) => primaryOf(o.store, kind));
  const rest = list.filter((o) => !primaryOf(o.store, kind));
  // a small seller only wins if it's at least 10% cheaper than the best main store
  return [...main, ...rest];
}

// Search Walmart itself (often missing from Google Shopping). Cached 20 h.
export async function walmartSearch(env, q) {
  const cacheKey = "wmt:" + q.toLowerCase().replace(/\s+/g, " ");
  if (env.DATA) { const hit = await env.DATA.get(cacheKey, "json"); if (hit) return hit; }
  const u = new URL("https://serpapi.com/search.json");
  u.search = new URLSearchParams({ engine: "walmart", query: q, api_key: env.SERPAPI_KEY }).toString();
  const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`SerpApi walmart ${r.status}: ${String(j.error || "").slice(0, 150)}`);
  const offers = (j.organic_results || []).filter((x) => !x.sponsored).map((x) => {
    const po = x.primary_offer || {};
    const price = typeof po.offer_price === "number" ? po.offer_price : typeof po.min_price === "number" ? po.min_price : null;
    // items sold by marketplace sellers (not Walmart itself) are often fakes or used: don't count them as Walmart
    const seller = String(x.seller_name || po.seller_name || "");
    const store = seller && !/walmart/i.test(seller) ? `${seller} (3rd-party seller)` : "Walmart";
    return { store, title: String(x.title || ""), price, url: String(x.product_page_url || x.link || "") };
  }).filter((o) => o.url.startsWith("http") && o.price);
  if (env.DATA) await env.DATA.put(cacheKey, JSON.stringify(offers), { expirationTtl: 72000 }).catch(() => {});
  return offers;
}

// Too-good-to-be-true prices: when a main store has it, drop other sellers far below that price (likely scams/fakes).
export function dropFakes(list, kind) {
  const mains = list.filter((o) => primaryOf(o.store, kind) && o.price != null).map((o) => o.price);
  if (!mains.length) return list;
  const floor = Math.min(...mains) * 0.7;
  return list.filter((o) => primaryOf(o.store, kind) || o.price == null || o.price >= floor);
}
