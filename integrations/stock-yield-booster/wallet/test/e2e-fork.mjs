// End-to-end check of dist/standalone.html against an anvil fork of Robinhood Chain mainnet.
// A scripted EIP-6963 test wallet (anvil account 0) is injected into the page, and CallPut's keeper is simulated
// from Node (fork-only): it watches the request queue and fills every open/close request at a fixed mark.
// Flow: NVDA order (ETH→NVDA multi-hop) → ETH order (aggressive) → second ETH order (own vault) → re-trade the first
// ETH position (close + reopen) → expiry + settle → close one position → close all.
//   FORK_BLOCK=<n> [LAG=1] SHOTS=<dir> node test/e2e-fork.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { createTestClient, http, publicActions, walletActions, parseAbi, parseUnits, parseEther, defineChain } from 'viem';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const PAGE = `file://${resolve(here, '../dist/standalone.html')}`;
const SHOTS = process.env.SHOTS ?? join(here, 'shots');
mkdirSync(SHOTS, { recursive: true });
const ANVIL = process.env.ANVIL ?? [resolve(here, '../node_modules/@foundry-rs/anvil-linux-amd64/bin/anvil'), resolve(here, '../../demo/node_modules/@foundry-rs/anvil-linux-amd64/bin/anvil')].find((f) => existsSync(f)) ?? 'anvil';
const PORT = Number(process.env.PORT || 8547), URL = `http://127.0.0.1:${PORT}`;
const chain = defineChain({ id: 4663, name: 'fork', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [URL] } } });
const t = createTestClient({ chain, mode: 'anvil', transport: http(URL) }).extend(publicActions).extend(walletActions);

const C = {
  pm: '0x426a6b482893557E58cF38de635fEbB30Fd6a3C3', fast: '0xA936FCaD3C5CDda9106F72499729877E9dF5918a', settle: '0xB51EC03d51e8880FDc2A24f918072694516FB626',
  spot: '0x2318040e26791777d675cFeF87FE25BDcE36439A', authority: '0x85e00a193d5E340339484336dd9EA09f942A0b7B',
  usdg: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', weth: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
};
const IDENT = { 2: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73', 7: '0x894AB41c5353eB9795FFC44B412628eE1b2197FB' };
const abi = {
  auth: parseAbi(['function owner() view returns (address)', 'function setKeeper(address,bool)']),
  fast: parseAbi(['function setPricesAndRiskPremiums(uint256[],uint256[],uint256[],uint256[],uint256)']),
  spot: parseAbi(['function spotPrices(address) view returns (uint256)', 'function feedSpotPrices(address[],uint256[],uint256)']),
  settle: parseAbi(['function feedSettlePrices(address[],uint256[],uint256)']),
  pm: parseAbi([
    'function getRequestQueueLengths() view returns (uint256,uint256,uint256)', 'function executePositions(uint256,address)',
    'function getPositionRequestInfo(uint256) view returns (bytes32,bool)',
    'function openPositionRequests(bytes32) view returns (address,uint16,uint40,uint256,uint256,uint256,uint256,bool,uint40,uint8,uint256,uint256,uint40,uint256)',
    'function closePositionRequests(bytes32) view returns (address,uint16,uint40,uint256,uint256,uint256,uint256,bool,uint40,uint8,uint256,uint256,uint40)',
  ]),
  vault: parseAbi(['function cycle() view returns (uint256,uint40,uint256,bytes32,uint256,uint256,uint256)', 'function stage() view returns (uint8)']),
};
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = ['--fork-url', 'https://rpc.mainnet.chain.robinhood.com', '--chain-id', '4663', '--port', String(PORT), '--retries', '10', '--fork-retry-backoff', '1500', '--compute-units-per-second', '60', '--silent'];
if (process.env.FORK_BLOCK) args.push('--fork-block-number', process.env.FORK_BLOCK);
// The public RPC sits behind Cloudflare, which now and then refuses a burst with a 403 page; anvil then exits while
// building genesis. Start it again a few times before giving up.
let anvil;
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { anvil?.kill('SIGKILL'); process.exit(1); });
for (let attempt = 1; ; attempt++) {
  anvil = spawn(ANVIL, args, { env: process.env, stdio: ['ignore', 'inherit', 'inherit'] });
  let exited = false;
  anvil.once('exit', () => { exited = true; });
  let up = false;
  for (let i = 0; i < 80 && !exited; i++) { try { await t.getChainId(); up = true; break; } catch { await sleep(500); } }
  if (up) break;
  anvil.kill('SIGKILL');
  if (attempt >= 4) throw new Error('anvil did not start (public RPC refused the fork)');
  console.log(`anvil start failed (attempt ${attempt}); retrying in ${attempt * 20}s`);
  await sleep(attempt * 20_000);
}

async function as(address, fn) {
  await t.impersonateAccount({ address });
  await t.setBalance({ address, value: parseEther('10') });
  try { return await fn(); } finally { await t.stopImpersonatingAccount({ address }); }
}
async function tx(account, address, a, functionName, args_) {
  const hash = await t.writeContract({ account, address, abi: a, functionName, args: args_, chain, gas: 3_000_000n });
  const rc = await t.waitForTransactionReceipt({ hash, timeout: 600_000 }); // a cold fork can take minutes to mine
  if (rc.status !== 'success') throw new Error(`${functionName} reverted`);
}

let browser, keeperOn = true, keeperPaused = false, filled = 0;
try {
  const [owner, keeper] = await t.getAddresses();
  const authOwner = await t.readContract({ address: C.authority, abi: abi.auth, functionName: 'owner' });
  await as(authOwner, () => tx(authOwner, C.authority, abi.auth, 'setKeeper', [keeper, true]));
  log('fork ready; owner', owner);
  // A slow upstream RPC can make the simulated keeper miss CallPut's 180 s fill window, which cancels the order.
  // On the fork only, widen it to 20 minutes: maxTimeDelay is the low 40 bits of PositionManager storage slot 157.
  {
    const mtd = parseAbi(['function maxTimeDelay() view returns (uint40)']), slot = `0x${(157).toString(16).padStart(64, '0')}`;
    const hex = (v) => `0x${v.toString(16).padStart(64, '0')}`, old = BigInt(await t.getStorageAt({ address: C.pm, slot }));
    await t.setStorageAt({ address: C.pm, index: slot, value: hex((old & ~((1n << 40n) - 1n)) | 1200n) });
    if (Number(await t.readContract({ address: C.pm, abi: mtd, functionName: 'maxTimeDelay' })) === 1200) log('fork: CallPut fill window widened to 1200 s');
    else { await t.setStorageAt({ address: C.pm, index: slot, value: hex(old) }); log('fork: maxTimeDelay slot not found, keeping 180 s'); }
  }

  // Simulated CallPut keeper: fill each pending open/close request at a mark of 12% of the spread width.
  (async () => {
    while (keeperOn) {
      if (keeperPaused) { await sleep(300); continue; }
      try {
        const [start, len] = await t.readContract({ address: C.pm, abi: abi.pm, functionName: 'getRequestQueueLengths' });
        if (len > start) {
          const [key, isOpen] = await t.readContract({ address: C.pm, abi: abi.pm, functionName: 'getPositionRequestInfo', args: [start] });
          const r = await t.readContract({ address: C.pm, abi: abi.pm, functionName: isOpen ? 'openPositionRequests' : 'closePositionRequests', args: [key] });
          const idx = Number(r[1]), tokenId = r[3];
          const k1 = Number((tokenId >> 147n) & ((1n << 46n) - 1n)), k2 = Number((tokenId >> 99n) & ((1n << 46n) - 1n));
          const mark = parseUnits(((k2 - k1) * 0.12).toFixed(6), 30);
          const toks = [C.usdg, IDENT[idx]];
          const prices = await Promise.all(toks.map((x) => t.readContract({ address: C.spot, abi: abi.spot, functionName: 'spotPrices', args: [x] })));
          // A slow fork can take minutes per transaction: keep the fed prices valid long enough to execute,
          // and stamp the fast price with the block time just before it is used.
          const now = (await t.getBlock()).timestamp;
          await tx(keeper, C.spot, abi.spot, 'feedSpotPrices', [toks, prices, now + 1800n]);
          await tx(keeper, C.fast, abi.fast, 'setPricesAndRiskPremiums', [[mark], [mark / 100n], [tokenId], [start], (await t.getBlock()).timestamp]);
          await as(C.fast, () => tx(C.fast, C.pm, abi.pm, 'executePositions', [start + 1n, keeper]));
          filled++;
        }
      } catch (e) { log('keeper error', e.shortMessage ?? e.message); }
      await sleep(700);
    }
  })();

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const LAG = process.env.LAG === '1';
  const raw = async (method, params) => (await fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
  // BATCH=1: the test wallet offers atomic wallet_sendCalls (EIP-5792), run as sequential txs inside an anvil snapshot.
  const BATCH = process.env.BATCH === '1', batches = new Map();
  await ctx.exposeFunction('__rpc', async (method, params) => {
    if (BATCH && method === 'wallet_getCapabilities') return { jsonrpc: '2.0', id: 1, result: { '0x1237': { atomic: { status: 'supported' } } } };
    if (BATCH && method === 'wallet_sendCalls') {
      const req = params[0], snap = (await raw('evm_snapshot', [])).result, rcs = [];
      let ok = true;
      for (const c of req.calls) {
        // Like a real wallet, estimate each call and add headroom (the app uses +30% + 50k for its own sends);
        // a bare estimate can run out of gas when Morpho accrues interest in the mined block but not in the estimate.
        const base = { from: req.from ?? owner, to: c.to, data: c.data, value: c.value ?? '0x0' };
        const est = await raw('eth_estimateGas', [base]);
        if (est.error) { ok = false; log(`  batch call ${rcs.length + 1}/${req.calls.length} to ${c.to} sel ${String(c.data).slice(0, 10)} would revert: ${est.error.message}`); break; }
        const tx = await raw('eth_sendTransaction', [{ ...base, gas: `0x${((BigInt(est.result) * 13n) / 10n + 50_000n).toString(16)}` }]);
        if (tx.error) { ok = false; log(`  batch call ${rcs.length + 1}/${req.calls.length} to ${c.to} sel ${String(c.data).slice(0, 10)} failed: ${tx.error.message} ${JSON.stringify(tx.error.data ?? '').slice(0, 200)}`); break; }
        let rc = null;
        for (let i = 0; i < 900 && !rc; i++) { rc = (await raw('eth_getTransactionReceipt', [tx.result])).result; if (!rc) await sleep(200); }
        if (!rc || rc.status !== '0x1') {
          ok = false;
          const txo = (await raw('eth_getTransactionByHash', [tx.result])).result;
          const trr = await raw('debug_traceTransaction', [tx.result, { tracer: 'callTracer' }]), tr = trr.result;
          log(`  receipt ${JSON.stringify({ ...rc, logs: rc?.logs?.length, logsBloom: undefined }).slice(0, 400)}`);
          if (!tr) log(`  trace error ${JSON.stringify(trr.error ?? trr).slice(0, 300)}`);
          const sim = await raw('eth_call', [{ from: req.from ?? owner, to: c.to, data: c.data, value: c.value ?? '0x0' }, 'latest']);
          log(`  replay eth_call: ${sim.error ? `${sim.error.message} ${JSON.stringify(sim.error.data ?? '').slice(0, 120)}` : 'ok'}`);
          const deep = (f, d = 0) => [`${'  '.repeat(d)}${f.type} ${f.to} ${String(f.input).slice(0, 10)} gas ${parseInt(f.gas ?? '0x0', 16)} used ${parseInt(f.gasUsed ?? '0x0', 16)}${f.error ? ` ERR ${f.error}` : ''}${f.revertReason ? ` (${f.revertReason})` : ''}${f.error && f.output ? ` out ${String(f.output).slice(0, 74)}` : ''}`, ...(f.calls ?? []).flatMap((c) => deep(c, d + 1))];
          log(`  batch call ${rcs.length + 1} reverted in block: to ${c.to} sel ${String(c.data).slice(0, 10)} gasLimit ${parseInt(txo?.gas ?? '0x0', 16)} gasUsed ${parseInt(rc?.gasUsed ?? '0x0', 16)}`);
          for (const l of tr ? deep(tr).slice(0, 40) : ['(no trace)']) log(`    ${l}`);
          break;
        }
        rcs.push(rc);
      }
      if (!ok) await raw('evm_revert', [snap]);
      const id = `0x${Math.random().toString(16).slice(2).padEnd(16, '0')}`;
      batches.set(id, { ok, rcs: ok ? rcs : [] });
      log(`wallet_sendCalls: ${req.calls.length} calls in one approval → ${ok ? 'ok' : 'reverted'}`);
      return { jsonrpc: '2.0', id: 1, result: { id } };
    }
    if (BATCH && method === 'wallet_getCallsStatus') {
      const b = batches.get(params[0]);
      return { jsonrpc: '2.0', id: 1, result: { version: '2.0.0', id: params[0], chainId: '0x1237', atomic: true, status: b?.ok ? 200 : 500,
        receipts: (b?.rcs ?? []).map((r) => ({ logs: r.logs, status: r.status, blockHash: r.blockHash, blockNumber: r.blockNumber, gasUsed: r.gasUsed, transactionHash: r.transactionHash })) } };
    }
    if (LAG && Math.random() < 0.5) { // emulate a load-balanced RPC node two blocks behind
      const head = parseInt((await raw('eth_blockNumber', [])).result, 16);
      if (head - 2 > Number(process.env.FORK_BLOCK ?? 0)) {
        const old = `0x${(head - 2).toString(16)}`;
        if (method === 'eth_blockNumber') return { jsonrpc: '2.0', id: 1, result: old };
        if (method === 'eth_getBlockByNumber' && params[0] === 'latest') params = [old, params[1]];
        if (['eth_call', 'eth_estimateGas', 'eth_getBalance'].includes(method) && (params[1] === 'latest' || params[1] === undefined)) params = [params[0], old, ...params.slice(2)];
      }
    }
    return raw(method, params);
  });
  await ctx.addInitScript(({ owner }) => {
    const provider = {
      async request({ method, params = [] }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [owner];
        if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
        const r = await window.__rpc(method, params);
        if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; e.data = r.error.data; throw e; }
        return r.result;
      },
      on() {}, removeListener() {},
    };
    const info = { uuid: 'test-wallet', name: 'Test Wallet', icon: '', rdns: 'test.wallet' };
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) })));
  }, { owner });

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.stack || e)));
  // Network noise from the public RPC (some nodes send a duplicated CORS header; the app retries) is counted, not failed on.
  const rpcNoise = /rpc\.mainnet\.chain\.robinhood\.com.*CORS policy|^Failed to load resource: net::ERR_FAILED$/;
  let noise = 0;
  page.on('console', (m) => { if (m.type() !== 'error') return; if (rpcNoise.test(m.text())) noise++; else errors.push(m.text()); });
  await page.goto(PAGE);
  // First visit: the guide note points at the Guide button; dismiss it so it doesn't cover the order panel.
  await page.waitForSelector('#gnudge:not([hidden])', { timeout: 10_000 });
  await page.locator('[data-act=nudgeoff]').click();
  await page.waitForFunction(() => document.getElementById('gnudge').hidden && !document.querySelector('.guidebtn.nudge'));
  log('guide note: shown on first visit, dismissed');
  const text = (sel) => page.locator(sel).first().textContent();
  const errText = () => page.evaluate(() => (document.getElementById('err').hidden ? '' : document.getElementById('err-t').textContent));
  const planText = async () => (await page.locator('#plan li').allTextContents()).map((s) => s.replace(/\s+/g, ' ')).join(' | ');
  const rows = () => page.locator('#p-rows .prow').count();
  const rowTexts = async () => (await page.locator('#p-rows .prow').allTextContents()).map((s) => s.replace(/\s+/g, ' ').slice(0, 170));

  // Click through review → (ack) → run, wait for the run to end, then reset the panel.
  async function runTicket(label) {
    await page.waitForFunction(() => !document.getElementById('do-start').disabled, null, { timeout: 120_000 });
    const lbl = (await text('#do-start')).trim();
    if (lbl === 'Review order') await page.locator('#do-start').click();
    if (await page.locator('#flow').isVisible()) throw new Error(`${label}: the asset flow is still shown during review`);
    if (!(await page.locator('#ack').isChecked())) await page.locator('#ack').check();
    await page.waitForFunction(() => !document.getElementById('do-start').disabled, null, { timeout: 120_000 });
    log(`${label} · steps:`, await planText(), '| approvals:', (await text('#start-why')).trim());
    await page.locator('#do-start').click();
    await page.waitForFunction(() => ['Done', 'Try again'].includes(document.getElementById('do-start').textContent) && document.getElementById('busy').hidden, null, { timeout: 420_000 });
    const result = (await text('#do-start')).trim(), e = await errText();
    const note = await page.evaluate(() => (document.getElementById('note').hidden ? '' : document.getElementById('note-t').textContent));
    log(`${label} → ${result}`, await planText(), e ? `ERR ${e}` : '', note ? `NOTE ${note}` : '');
    if (/canceled the order/i.test(note)) throw new Error(`${label}: the simulated keeper's fill came too late and CallPut canceled the order (fork too slow)`);
    if (result !== 'Done') throw new Error(`${label}: ${e}`);
    await page.locator('#do-start').click(); // Done → back to a new order
    await page.waitForTimeout(800);
  }
  const waitRows = async (n) => page.waitForFunction((n) => document.querySelectorAll('#p-rows .prow').length === n, n, { timeout: 90_000 });

  // Before there is an order to size, the Morpho market row must not claim a market.
  const mk0 = await page.evaluate(() => [...document.querySelectorAll('#o-sum div')].find((d) => /Morpho market/.test(d.textContent))?.querySelector('dd')?.textContent.trim());
  log('Morpho market row before connecting:', mk0 ?? '(no row)');
  if (mk0 && mk0 !== '–') throw new Error(`Morpho market row claims a market before any order: ${mk0}`);
  await page.locator('[data-act=connect]').first().click();
  await page.waitForFunction(() => document.getElementById('b-eth').textContent !== '–', null, { timeout: 60_000 });

  // 1. NVDA, buy with ETH, balanced
  await page.locator('#as-NVDA').click();
  await page.waitForSelector('.sr', { timeout: 300_000 }); // a cold fork fetches every listing slot from upstream
  await page.fill('#in-n', '0.3');
  await page.locator('[data-act=src][data-v=eth]').click();
  await page.locator('.sr[data-v=base]').click();
  await page.screenshot({ path: join(SHOTS, '30-nvda-strategies.png') });
  log('NVDA strategies:', (await page.locator('.sr').allTextContents()).map((s) => s.replace(/\s+/g, ' ').slice(0, 90)).join(' || '));
  log('NVDA ticket:', (await page.locator('#o-sum').textContent()).replace(/\s+/g, ' '));
  const boost = (await page.locator('#boost').innerText()).replace(/\s+/g, ' ');
  log('yield boost:', boost.slice(0, 260));
  if (!/Your yield boost · est\. max APR\s*[+−]?\d/.test(boost.replace(/\?/g, ''))) throw new Error('yield boost card did not show the strategy APR');
  // The risk numbers sit in the order summary (and the strategy table), not in the boost strip.
  const osum = ((await page.locator('#o-sum').innerText()) ?? '').replace(/\s+/g, ' ');
  if (!/Max loss \d[\d.,]* USDG/.test(osum) || !/Chance above Sell \d+%/.test(osum)) throw new Error(`order summary did not show max loss and chance above Sell: ${osum.slice(0, 160)}`);
  // Where your assets go: four steps with this order's numbers in the order panel (hidden once the review list opens).
  const flow = (await page.locator('#flow').innerText()).replace(/\s+/g, ' ');
  log('asset flow:', flow.slice(0, 220));
  if ((await page.locator('#flow-steps li').count()) !== 4 || !/Borrow USDG \$\d/.test(flow) || !/Sell call spread \+\$\d/.test(flow) || !/Settle & repay [+−]\$\d/.test(flow)) throw new Error('asset flow did not show four steps with numbers');
  await runTicket('NVDA order');
  await waitRows(1);
  // Right after Done the ticket is a new position again, not the vault that now holds an open option.
  const tmode = ((await page.locator('#t-mode').textContent()) ?? '').trim();
  log('ticket after Done:', tmode || '(new position)');
  if (/idle vault/.test(tmode)) throw new Error(`ticket still points at the vault just used: ${tmode}`);

  // 2. ETH aggressive, then a second ETH order that must get its own vault
  await page.locator('#as-ETH').click();
  await page.waitForSelector('.sr', { timeout: 300_000 }); // a cold fork fetches every listing slot from upstream
  await page.fill('#in-n', '0.3');
  // High yield needs a listed strike just over the 1% floor; when the market moves past it, use Balanced instead.
  const first = (await page.locator('.sr[data-v=aggr]:not([disabled])').count()) ? { v: 'aggr', name: 'High yield' } : { v: 'base', name: 'Balanced' };
  await page.locator(`.sr[data-v=${first.v}]`).click();
  await runTicket(`ETH order #1 (${first.name})`);
  await waitRows(2);
  await page.fill('#in-n', '0.2');
  await page.locator('.sr[data-v=safe]').click();
  await runTicket('ETH order #2 (Conservative, new vault)');
  await waitRows(3);
  log('positions:', await rowTexts());
  // Rows are one-line summaries; details open on demand.
  if (await page.locator('#p-rows .pdet').count()) throw new Error('row details should start collapsed');
  await page.locator('#p-rows .prow .pexp').first().click();
  await page.waitForSelector('#p-rows .pdet', { timeout: 10_000 });
  log('expanded row:', (await page.locator('#p-rows .pdet').first().textContent()).replace(/\s+/g, ' ').slice(0, 220));
  await page.screenshot({ path: join(SHOTS, '31b-row-expanded.png'), fullPage: true });
  await page.locator('#p-rows .prow .pexp').first().click();
  await page.waitForFunction(() => !document.querySelector('#p-rows .pdet'), null, { timeout: 10_000 });
  await page.screenshot({ path: join(SHOTS, '31-three-positions.png'), fullPage: true });

  // 3. Re-trade the first ETH position (close early + reopen balanced)
  const ethRow = page.locator('#p-rows .prow', { hasText: first.name }).filter({ hasText: 'WETH' });
  const va = (await ethRow.locator('a').first().getAttribute('href')).split('/').pop();
  const rowOf = () => page.locator('#p-rows .prow', { has: page.locator(`a[href$="${va}"]`) });
  await ethRow.locator('[data-act=rroll]').click();
  await page.locator('.sr[data-v=base]').click();
  log('roll ticket:', (await text('#t-mode')).trim());
  await runTicket('roll ETH #1 → Balanced');
  log('positions after roll:', await rowTexts());

  // 4. Expiry of that position: time travel, post an OTM settle price, settle from its row
  log('rolled row:', (await rowOf().textContent()).replace(/\s+/g, ' ').slice(0, 170));
  const cyc = await t.readContract({ address: va, abi: abi.vault, functionName: 'cycle' });
  const expiry = Number(cyc[1]), k1 = Number((cyc[0] >> 147n) & ((1n << 46n) - 1n));
  keeperPaused = true; await sleep(1500);
  await t.setNextBlockTimestamp({ timestamp: BigInt(expiry + 120) });
  await t.mine({ blocks: 1 });
  const prices = await Promise.all([C.usdg, C.weth].map((x) => t.readContract({ address: C.spot, abi: abi.spot, functionName: 'spotPrices', args: [x] })));
  await tx(keeper, C.spot, abi.spot, 'feedSpotPrices', [[C.usdg, C.weth], prices, BigInt(expiry + 240)]);
  await tx(keeper, C.settle, abi.settle, 'feedSettlePrices', [[C.weth], [parseUnits(String(Math.round(k1 * 0.97)), 30)], BigInt(expiry)]);
  // Other positions may expire before this one (e.g. a Friday NVDA option vs next week's ETH option): post an
  // out-of-the-money settle price for each so "close all" can settle them too.
  const fed = new Set([`2:${expiry}`]);
  for (const row of await page.locator('#p-rows .prow').all()) {
    const href = await row.locator('a').first().getAttribute('href').catch(() => null);
    if (!href) continue;
    const c2 = await t.readContract({ address: href.split('/').pop(), abi: abi.vault, functionName: 'cycle' }).catch(() => null);
    if (!c2 || !Number(c2[1]) || Number(c2[1]) > expiry + 120) continue;
    const idx = /NVDA/.test(await row.textContent()) ? 7 : 2, key2 = `${idx}:${Number(c2[1])}`;
    if (fed.has(key2)) continue;
    fed.add(key2);
    const kk = Number((c2[0] >> 147n) & ((1n << 46n) - 1n));
    await tx(keeper, C.settle, abi.settle, 'feedSettlePrices', [[IDENT[idx]], [parseUnits(String(Math.round(kk * 0.97)), 30)], BigInt(c2[1])]);
    log(`settle price posted for ${idx === 7 ? 'NVDA' : 'ETH'} expiry ${new Date(Number(c2[1]) * 1000).toISOString()}`);
  }
  keeperPaused = false;
  const settleBtn = rowOf().locator('[data-act=rsettle]');
  await settleBtn.waitFor({ timeout: 90_000 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-act=rsettle]')].some((b) => !b.disabled), null, { timeout: 90_000 });
  await settleBtn.click();
  await page.waitForFunction(() => document.getElementById('busy').hidden && /Settle/.test(document.querySelector('#h-rows .hrow')?.textContent ?? '') , null, { timeout: 90_000 }).catch(() => {});
  await page.locator('[data-act=ptab][data-v=hist]').click();
  log('history top:', (await page.locator('#h-rows .hrow').first().textContent()).replace(/\s+/g, ' ').slice(0, 220));
  await page.locator('[data-act=ptab][data-v=open]').click();
  log('positions after settle:', await rowTexts());

  // 5. Close the second ETH position alone, then everything else
  await page.locator('#p-rows .prow', { hasText: 'Conservative' }).locator('[data-act=rexit]').click();
  await runTicket('close ETH #2');
  log('positions after one close:', await rowTexts());
  await page.screenshot({ path: join(SHOTS, '32-before-close-all.png'), fullPage: true });
  await page.locator('#do-exitall').click();
  await runTicket('close all');
  await waitRows(0);
  log('positions after close all:', await rowTexts(), '| keeper fills', filled);
  await page.screenshot({ path: join(SHOTS, '33-after-close-all.png'), fullPage: true });

  // Guide opens over the console (Remotion players mount) and closes with Esc.
  await page.locator('[data-act=guide]').first().click();
  await page.waitForFunction(() => document.querySelectorAll('#gd-flow div').length > 5 && document.querySelectorAll('#gd-scroll .pn img').length > 5, null, { timeout: 20_000 });
  // Its numbers are the order screen's: live data, and the same APR as the yield boost panel.
  await page.waitForFunction(() => document.getElementById('guide').dataset.src === 'live', null, { timeout: 30_000 });
  const gApr = await page.evaluate(() => ({ guide: document.querySelector('#g0 .exbox-n b.up')?.textContent ?? '', screen: document.querySelector('#boost .bst-apr b')?.textContent ?? '' }));
  const n = (t) => Number(t.replace(/[^0-9.\-]/g, ''));
  if (!(Math.abs(n(gApr.guide) - n(gApr.screen)) <= 0.2)) throw new Error(`guide APR ${gApr.guide} does not match the order screen's ${gApr.screen}`);
  log('guide numbers: live,', gApr.guide, '| order screen', gApr.screen);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('guide').hidden, null, { timeout: 5_000 });
  log('guide: opened with players and logos, closed');
  const phone = await ctx.newPage();
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.goto(PAGE);
  await phone.locator('[data-act=connect]').first().click();
  await phone.waitForSelector('.sr', { timeout: 300_000 });
  await phone.waitForTimeout(1500);
  log('phone horizontal overflow px:', await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth));
  // Phone order bar: shown while the ticket is off screen, takes you to it, then steps aside.
  const bar = await phone.evaluate(() => ({ off: document.getElementById('mbar').classList.contains('off'), apr: document.getElementById('mb-apr').textContent, sub: document.getElementById('mb-sub').textContent, btn: document.getElementById('mb-go').textContent }));
  log('phone order bar:', JSON.stringify(bar));
  if (bar.off) throw new Error('phone order bar is hidden at the top of the page');
  await phone.locator('#mb-go').click();
  await phone.waitForFunction(() => document.getElementById('mbar').classList.contains('off'), null, { timeout: 10_000 });
  log('phone order bar: tapped → scrolled to the ticket and stepped aside');
  await phone.screenshot({ path: join(SHOTS, '34-phone.png'), fullPage: true });
  log('page errors:', errors.length ? errors : 'none', '| public-RPC network retries:', noise);
  log(errors.length ? 'FAIL (page errors)' : 'PASS');
} catch (e) {
  const pg = browser?.contexts()[0]?.pages()[0];
  if (pg) {
    await pg.screenshot({ path: join(SHOTS, 'fail.png'), fullPage: true }).catch(() => {});
    console.log('FAIL', e.message?.slice(0, 300), '| err:', await pg.locator('#err-t').textContent().catch(() => '?'), '| why:', await pg.locator('#start-why').textContent().catch(() => '?'));
  } else console.log('FAIL before the page opened:', (e.shortMessage ?? e.message)?.slice(0, 400), e.details ? `| ${String(e.details).slice(0, 200)}` : '');
  process.exitCode = 1;
} finally {
  keeperOn = false;
  await browser?.close();
  anvil.kill('SIGKILL');
}
