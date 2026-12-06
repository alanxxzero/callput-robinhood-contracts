// Recovery check on a fork of current mainnet: import an existing vault into the positions table and finish it from
// its row (e.g. a vault stuck in "OpenRequested" after CallPut already executed the request).
//   VAULT=0x… OWNER=0x… FORK_BLOCK=<n> node test/recover-fork.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createTestClient, http, publicActions, defineChain, parseAbi, parseEther } from 'viem';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const PAGE = `file://${resolve(here, '../dist/standalone.html')}`;
const ANVIL = process.env.ANVIL ?? [resolve(here, '../node_modules/@foundry-rs/anvil-linux-amd64/bin/anvil'), resolve(here, '../../demo/node_modules/@foundry-rs/anvil-linux-amd64/bin/anvil')].find((f) => existsSync(f)) ?? 'anvil';
const PORT = 8548, URL = `http://127.0.0.1:${PORT}`;
const VAULT = process.env.VAULT, OWNER = process.env.OWNER;
const SHOTS = process.env.SHOTS ?? join(here, 'shots');
const chain = defineChain({ id: 4663, name: 'fork', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [URL] } } });
const t = createTestClient({ chain, mode: 'anvil', transport: http(URL) }).extend(publicActions);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const args = ['--fork-url', 'https://rpc.mainnet.chain.robinhood.com', '--chain-id', '4663', '--port', String(PORT), '--retries', '10', '--fork-retry-backoff', '1500', '--compute-units-per-second', '60', '--silent'];
if (process.env.FORK_BLOCK) args.push('--fork-block-number', process.env.FORK_BLOCK);
const anvil = spawn(ANVIL, args, { env: process.env, stdio: ['ignore', 'inherit', 'inherit'] });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { anvil.kill('SIGKILL'); process.exit(1); });
for (let i = 0; i < 80; i++) { try { await t.getChainId(); break; } catch { await sleep(500); } }
let browser;
try {
  await t.impersonateAccount({ address: OWNER });
  await t.setBalance({ address: OWNER, value: parseEther('1') });
  const stage = async () => Number(await t.readContract({ address: VAULT, abi: parseAbi(['function stage() view returns (uint8)']), functionName: 'stage' }));
  log('vault stage on fork before:', await stage());

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.exposeFunction('__rpc', async (method, params) => (await fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json());
  await ctx.addInitScript(({ owner }) => {
    const provider = {
      async request({ method, params = [] }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [owner];
        if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
        const r = await window.__rpc(method, params);
        if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
        return r.result;
      },
      on() {}, removeListener() {},
    };
    const info = { uuid: 'test-wallet', name: 'Test Wallet', icon: '', rdns: 'test.wallet' };
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) })));
  }, { owner: OWNER });
  await ctx.addInitScript(() => { try { localStorage.setItem('siv:guideSeen', 'true'); } catch {} }); // skip the first-visit guide note
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(PAGE);
  await page.locator('[data-act=connect]').first().click();
  await page.waitForFunction(() => document.getElementById('b-eth').textContent !== '–', null, { timeout: 60_000 });
  await page.locator('#as-NVDA').click();
  await page.locator('details.imp summary').click(); // the vault import sits in a small disclosure
  await page.fill('#in-load', VAULT);
  await page.locator('#do-load').click();
  const row = page.locator('#p-rows .prow').first();
  await row.waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  log('row before:', (await row.textContent()).replace(/\s+/g, ' '));
  await page.screenshot({ path: join(SHOTS, '40-recover-before.png'), fullPage: true });
  const btn = row.locator('[data-act=rsync]');
  if (await btn.count()) {
    await page.waitForFunction(() => !document.querySelector('[data-act=rsync]')?.disabled, null, { timeout: 60_000 });
    await btn.click();
    await page.waitForFunction(() => /\bOpen\b/.test(document.querySelector('#p-rows .prow')?.textContent ?? ''), null, { timeout: 90_000 });
  }
  await page.waitForTimeout(1000);
  log('vault stage on fork after:', await stage(), '| row after:', (await page.locator('#p-rows .prow').first().textContent()).replace(/\s+/g, ' '));
  await page.screenshot({ path: join(SHOTS, '41-recover-after.png'), fullPage: true });
  log('page errors:', errors.length ? errors : 'none');
  log(errors.length ? 'FAIL' : 'PASS');
} finally {
  await browser?.close();
  anvil.kill('SIGKILL');
}
