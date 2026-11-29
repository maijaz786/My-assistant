// Lists sync: one JSON document in Cloudflare KV (binding DATA).
export async function onRequestGet({ env }) {
  if (!env.DATA) return Response.json({ error: "KV binding DATA missing." }, { status: 500 });
  const data = await env.DATA.get("data:main", "json");
  return Response.json({ data: data ?? null });
}
export async function onRequestPut({ request, env }) {
  if (!env.DATA) return Response.json({ error: "KV binding DATA missing." }, { status: 500 });
  const text = await request.text();
  if (text.length > 4_000_000) return Response.json({ error: "Too large." }, { status: 413 });
  let data; try { data = JSON.parse(text); } catch { return Response.json({ error: "Bad data." }, { status: 400 }); }
  if (!data || typeof data !== "object") return Response.json({ error: "Bad data." }, { status: 400 });
  await env.DATA.put("data:main", JSON.stringify({ ...data, updatedAt: Date.now() }));
  return Response.json({ ok: true });
}
