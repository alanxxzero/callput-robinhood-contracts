// Bundles src/main.js (viem) into one inline script and writes:
//   dist/index.html      page content for a hosted Artifact (wrapped in a skeleton at publish time)
//   dist/standalone.html full HTML document to serve locally (python3 -m http.server)
// It also embeds a snapshot of CallPut's call-option implied vols (market-data.json) so the page can estimate
// premiums and APR without any network access other than the wallet's RPC. Run with NODE_USE_ENV_PROXY=1
// behind a proxy; if the fetch fails, the last saved iv-snapshot.json is used.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

const MARKET_DATA = 'https://app-data-robinhood.s3.ap-southeast-1.amazonaws.com/market-data.json';
async function ivSnapshot() {
  try {
    const res = await fetch(MARKET_DATA, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const out = { t: Math.round(j.timestamp / 1000), assets: {} };
    for (const k of ['ETH', 'NVDA']) {
      const m = j.data.market[k], spot = j.data.spotIndices[k];
      if (!m || !spot) continue;
      const exps = {};
      for (const e of m.expiries) {
        const rows = (m.options[String(e)]?.call ?? [])
          .filter((c) => c.markIv > 0 && c.strikePrice >= spot * 0.7 && c.strikePrice <= spot * 1.6)
          .map((c) => [c.strikePrice, Math.round(c.markIv * 10_000) / 10_000])
          .sort((a, b) => a[0] - b[0]);
        if (rows.length) exps[e] = rows;
      }
      out.assets[k] = { spot, exps };
    }
    writeFileSync('iv-snapshot.json', JSON.stringify(out));
    return out;
  } catch (e) {
    console.warn('IV snapshot fetch failed, using saved copy:', e.message);
    return existsSync('iv-snapshot.json') ? JSON.parse(readFileSync('iv-snapshot.json', 'utf8')) : { t: 0, assets: {} };
  }
}

const snap = await ivSnapshot();
const r = await build({ entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: !process.env.DEBUG, write: false, target: 'es2020', legalComments: 'none',
  loader: { '.jpg': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' } });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const art = JSON.parse(readFileSync('vault-artifact.json', 'utf8'));
const json = JSON.stringify({ abi: art.abi, bytecode: art.bytecode }).replace(/</g, '\\u003c');
const page = readFileSync('src/page.html', 'utf8')
  .split('__ARTIFACT__').join(json)
  .split('__IVSNAP__').join(JSON.stringify(snap).replace(/</g, '\\u003c'))
  .split('__APP__').join(js);
mkdirSync('dist', { recursive: true }); // dist/ is not in git, so a fresh clone has none
writeFileSync('dist/index.html', page);
const [head, body] = [page.slice(0, page.indexOf('<header')), page.slice(page.indexOf('<header'))];
writeFileSync('dist/standalone.html', `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n${head}</head>\n<body>\n${body}</body>\n</html>\n`);
console.log('js', (js.length / 1024).toFixed(0), 'KB · page', (page.length / 1024).toFixed(0), 'KB · IV snapshot', snap.t ? new Date(snap.t * 1000).toISOString() : 'none');
