// Protects /api/* with the app passcode (env APP_PASSCODE). Static files stay public.
export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/") && env.APP_PASSCODE) {
    if ((request.headers.get("x-qf-pass") || "") !== env.APP_PASSCODE)
      return Response.json({ error: "Passcode needed.", code: "passcode" }, { status: 401 });
  }
  return next();
}
