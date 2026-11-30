# Ports netlify/functions/find.mts (TypeScript, Netlify) → functions/api/find.js (Cloudflare Pages)
src=open('/home/claude/quickfind-site/netlify/functions/find.mts').read()
body=src[src.index('export default async (req: Request) => {')+len('export default async (req: Request) => {'):src.index('\n};\n\nexport const config')]
for a,b in [('let body: { prompt?: unknown; images?: unknown; tier?: unknown };','let body;'),('await req.json()','await request.json()'),('(images as string[])','images'),('let r: Response;','let r;'),('new Set<string>()','new Set()'),('(p: { text?: string })','(p)'),('const text: string =','const text ='),('console.error','console.log'),('add GEMINI_API_KEY in Netlify, then redeploy','add GEMINI_API_KEY in Cloudflare (Settings → Variables), then retry the deployment')]:
    body=body.replace(a,b)
open('/home/claude/myassistant-cf/functions/api/find.js','w').write('// My Assistant AI — Google Gemini (free tier). Env: GEMINI_API_KEY, optional GEMINI_MODEL.\nexport async function onRequestPost({ request, env: E }) {\n  const env = (k) => E[k] || "";\n'+body+'\n}\n')
