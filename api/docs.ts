// GET /docs — the team's live docs (docs/*.md rendered), with live service status. Not graded.
import fs from 'fs';
import path from 'path';
// marked is ESM-only; load it with a real dynamic import (tsc would turn import() into require()).
const esm = new Function('m', 'return import(m)') as (m: string) => Promise<any>;

const ORDER = ['ARCHITECTURE', 'TEST_CASES', 'PLAN', 'CRITERIA', 'DECISIONS', 'REVIEW', 'LLM_BENCHMARK'];
const TITLES: Record<string, string> = {
  TEST_CASES: 'Test cases & results', PLAN: 'Plan & team', CRITERIA: 'Scoring checklist',
  ARCHITECTURE: 'Architecture', DECISIONS: 'Decisions', REVIEW: 'Judge review', LLM_BENCHMARK: 'Groq vs Gemini',
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

async function load() {
  const { marked } = await esm('marked');
  const dir = path.join(process.cwd(), 'docs');
  let files: string[] = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')); } catch { /* none */ }
  const names = files.map((f) => f.slice(0, -3));
  names.sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  return names.map((n) => ({
    id: n.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    title: TITLES[n] ?? n.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()),
    file: `${n}.md`,
    html: marked.parse(fs.readFileSync(path.join(dir, `${n}.md`), 'utf8'), { async: false }) as string,
  }));
}

function page(docs: Awaited<ReturnType<typeof load>>): string {
  const nav = docs.map((d) => `<a href="#${d.id}" data-id="${d.id}">${esc(d.title)}</a>`).join('');
  const secs = docs.map((d) => `<article id="${d.id}" class="doc" hidden><p class="file">docs/${esc(d.file)}</p>${d.html}</article>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Night Watch — team docs</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@300;600&family=Inter:wght@400;600&family=JetBrains+Mono&display=swap" rel="stylesheet">
<style>
/* VOICE: a calm night-shift desk. IDEA: the watch log on the fraud desk. PICTURE: live status lamps.
   COLOUR: plum-black, white, rose, dusk. TYPE: Inter Tight light titles + Inter. LAYOUT: sidebar log index, wide reading column. */
:root{--bg:#1a0f1f;--panel:#241529;--line:#3a2742;--ink:#f4eef6;--mute:#b6a6c2;--rose:#ff8fa3;--dusk:#8f7aa8;--ok:#7be0b0;color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Inter,system-ui,sans-serif;overflow-x:clip}
header{padding:clamp(24px,4vw,48px) max(5vw,16px) 20px;border-bottom:1px solid var(--line);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px;align-items:end}
h1{font:300 clamp(32px,5vw,52px)/1.05 'Inter Tight',sans-serif;margin:0;text-wrap:balance}
.sub{color:var(--mute);margin:8px 0 0}
.lamps{display:flex;gap:10px;flex-wrap:wrap}
.lamp{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 14px;min-width:120px}
.lamp b{display:block;font:600 20px 'Inter Tight',sans-serif}.lamp span{color:var(--mute);font-size:13px}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--dusk);margin-right:6px}
.dot.on{background:var(--ok);box-shadow:0 0 10px var(--ok)}.dot.off{background:var(--rose)}
.wrap{display:grid;grid-template-columns:220px minmax(0,1fr);max-width:1240px;margin:0 auto}
nav{position:sticky;top:0;align-self:start;padding:24px 16px;display:flex;flex-direction:column;gap:4px}
nav a{color:var(--mute);text-decoration:none;padding:10px 12px;border-radius:8px;min-height:44px;display:flex;align-items:center}
nav a:hover{color:var(--ink)}nav a.cur{background:var(--panel);color:var(--ink);box-shadow:inset 3px 0 0 var(--rose)}
nav a:focus-visible{outline:2px solid var(--rose)}
main{padding:24px max(4vw,16px) 80px}
.file{color:var(--dusk);font:13px 'JetBrains Mono',monospace;margin:0 0 4px}
.doc h1{font-size:clamp(28px,4vw,40px);margin:0 0 16px}
.doc h2{font:600 24px/1.2 'Inter Tight',sans-serif;margin:40px 0 12px;color:var(--ink)}
.doc h3{font:600 18px/1.3 Inter,sans-serif;margin:28px 0 8px;color:var(--rose)}
.doc p,.doc li{max-width:75ch}
.doc a{color:var(--rose)}
.doc table{border-collapse:collapse;display:block;overflow-x:auto;margin:12px 0;font-size:14px}
.doc th,.doc td{border-bottom:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
.doc th{color:var(--mute);font-weight:600;background:var(--panel);position:sticky;top:0}
.doc code{font:13px 'JetBrains Mono',monospace;background:var(--panel);padding:1px 5px;border-radius:4px;overflow-wrap:anywhere}
.doc pre{background:var(--panel);padding:14px;border-radius:8px;overflow-x:auto}.doc pre code{padding:0;background:none}
.doc blockquote{border-left:3px solid var(--dusk);margin:12px 0;padding:2px 16px;color:var(--mute)}
@media(max-width:760px){header{grid-template-columns:1fr}.wrap{grid-template-columns:1fr}
nav{position:static;flex-direction:row;overflow-x:auto;padding:12px 16px;border-bottom:1px solid var(--line)}nav a{flex:none}}
</style></head><body>
<header><div><h1>Night Watch — team docs</h1>
<p class="sub">Live from the deployed service. Every test night, decision and review the team wrote, updated on each deploy.</p></div>
<div class="lamps">
<div class="lamp"><span><i class="dot" id="hd"></i>/health</span><b id="h">…</b></div>
<div class="lamp"><span>Store</span><b id="st">…</b></div>
<div class="lamp"><span>Redis round trip</span><b id="rt">…</b></div>
</div></header>
<div class="wrap"><nav>${nav}</nav><main>${secs}</main></div>
<script>{
const docs=[...document.querySelectorAll('.doc')],links=[...document.querySelectorAll('nav a')];
const show=()=>{const id=(location.hash||'').slice(1);const d=docs.find(x=>x.id===id)||docs[0];if(!d)return;
docs.forEach(x=>x.hidden=x!==d);links.forEach(a=>a.classList.toggle('cur',a.dataset.id===d.id));};
addEventListener('hashchange',()=>{show();scrollTo(0,0)});show();
const t0=performance.now();
fetch('/health').then(r=>r.json().then(j=>{const ms=Math.round(performance.now()-t0);
document.getElementById('h').textContent=(j.status==='ok'?'ok':'down')+' · '+ms+' ms';
document.getElementById('hd').className='dot '+(j.status==='ok'?'on':'off')})).catch(()=>{document.getElementById('h').textContent='down';document.getElementById('hd').className='dot off'});
fetch('/diag').then(r=>r.json()).then(j=>{document.getElementById('st').textContent=j.store+' · '+(j.region||'');
const a=j.redis_rtt_ms.slice(1);document.getElementById('rt').textContent=Math.round(a.reduce((x,y)=>x+y,0)/a.length)+' ms'}).catch(()=>{});
}</script>
<script type="module">
const blocks = document.querySelectorAll('pre > code.language-mermaid');
if (blocks.length) {
  const { default: mermaid } = await import('https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs');
  mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict' });
  blocks.forEach((c) => { const d = document.createElement('div'); d.className = 'mermaid'; d.textContent = c.textContent; c.parentElement.replaceWith(d); });
  await mermaid.run({ querySelector: '.mermaid' });
}
</script></body></html>`;
}

export default {
  async fetch(): Promise<Response> {
    return new Response(page(await load()), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  },
};
