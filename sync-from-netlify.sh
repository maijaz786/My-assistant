#!/bin/sh
# Copies the shared app page from the Netlify project and fixes the home-screen start URL.
cp ../quickfind-site/public/index.html public/index.html
python3 - <<'PY'
import urllib.parse,re
p='public/index.html'; s=open(p).read()
def fix(m):
    man=urllib.parse.unquote(m.group(1)).replace('"https://myassistant-aj.netlify.app/"','"/"')
    return 'rel="manifest" href="data:application/manifest+json,'+urllib.parse.quote(man)+'"'
s=re.sub(r'rel="manifest" href="data:application/manifest\+json,([^"]+)"',fix,s)
open(p,'w').write(s)
PY
