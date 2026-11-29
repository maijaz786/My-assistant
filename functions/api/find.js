// My Assistant AI — Google Gemini (free tier). Env: GEMINI_API_KEY, optional GEMINI_MODEL.
export async function onRequestPost({ request, env: E }) {
  const env = (k) => E[k] || "";

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body must be JSON." }, { status: 400 });
  }
  const { prompt } = body;
  const images = body.images ?? [];
  if (typeof prompt !== "string" || !prompt || prompt.length > 20000)
    return Response.json({ error: "Missing prompt." }, { status: 400 });
  if (!Array.isArray(images) || images.length > 2 ||
      images.some((d) => typeof d !== "string" || d.length > 3_000_000))
    return Response.json({ error: "Send one or two JPEG images." }, { status: 400 });

  const key = env("GEMINI_API_KEY");
  if (!key) {
    console.log("GEMINI_API_KEY is not set");
    return Response.json({ error: "AI key missing: add GEMINI_API_KEY in Cloudflare (Settings → Variables), then retry the deployment." }, { status: 503 });
  }

  const parts = [
    ...images.map((data) => ({ inline_data: { mime_type: "image/jpeg", data } })),
    { text: prompt },
  ];
  // Try models in order; skip ones this key can't use.
  // Text jobs start on the lighter (less busy) model; photo jobs on the stronger one. Busy/slow models are skipped quickly.
  const order = (body.tier === "quick" || !images.length)
    ? ["gemini-flash-lite-latest", "gemini-3.8-flash", "gemini-flash-latest"]
    : ["gemini-3.8-flash", "gemini-flash-lite-latest", "gemini-flash-latest"];
  const models = [env("GEMINI_MODEL"), ...order].filter((m, i, a) => m && a.indexOf(m) === i);
  const started = Date.now();

  let lastErr = "";
  // Each model is tried with fast "low" thinking first; if Google rejects that setting, again without it.
  const attempts = models.flatMap((m) => [{ model: m, think: true }, { model: m, think: false }]);
  const dead = new Set();
  for (const { model, think } of attempts) {
    if (dead.has(model)) continue;
    if (Date.now() - started > 22_000) break; // stay inside the 30 s limit
    let r;
    try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2, maxOutputTokens: 2048, ...(think ? { thinkingConfig: { thinkingLevel: "low" } } : {}) },
      }),
      signal: AbortSignal.timeout(Math.min(12_000, Math.max(4_000, 25_000 - (Date.now() - started)))),
    });
    } catch (e) {
      lastErr = `${model}: ${String(e).includes("TimeoutError") || String(e).includes("abort") ? "took too long" : String(e).slice(0, 120)}`;
      console.log("Gemini call failed:", lastErr);
      dead.add(model);
      continue;
    }
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) {
      console.log(`Gemini ${model}: rate limited`);
      return Response.json({ error: "Free AI limit reached for now. Try again in a minute." }, { status: 429 });
    }
    if (!r.ok) {
      lastErr = `${model} ${r.status}: ${String(j?.error?.message || "").slice(0, 200)}`;
      console.log("Gemini failed:", lastErr);
      if (r.status === 404) { dead.add(model); continue; } // model not available → next model
      if (r.status === 400) continue;                        // setting not supported → retry without it / next model
      if (r.status === 503 || r.status === 500) {            // busy → short pause, then next model
        dead.add(model); continue;
      }
      return Response.json({ error: `AI error: ${lastErr}` }, { status: 502 });
    }
    const text = (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    const s = text.indexOf("{"), e = text.lastIndexOf("}");
    if (s < 0 || e < s) return Response.json({ error: "No JSON in answer.", raw: text.slice(0, 300) }, { status: 502 });
    try {
      return Response.json({ result: JSON.parse(text.slice(s, e + 1)), model });
    } catch {
      return Response.json({ error: "Could not read the AI answer.", raw: text.slice(0, 300) }, { status: 502 });
    }
  }
  return Response.json({ error: lastErr.includes(" 503") ? "Google's free AI is busy right now. Try again in a minute." : `AI error: ${lastErr || "no model available"}` }, { status: 502 });
}
