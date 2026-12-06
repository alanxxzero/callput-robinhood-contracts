// Stock Income Vault console (CallPut-style) for Robinhood Chain mainnet.
// Every read and write goes through the connected wallet's EIP-1193 provider; premiums use an embedded CallPut IV snapshot.
import {
  createPublicClient, createWalletClient, custom, http, defineChain, parseAbi, formatUnits, parseUnits,
  decodeEventLog, getAddress, isAddress, pad, toHex, zeroAddress, encodeDeployData, encodePacked, parseEther,
  BaseError, ContractFunctionRevertedError, UserRejectedRequestError, encodeFunctionData,
} from 'viem';
import { createPriceChart, dailyCandles } from './chart.js';
import { openGuide, closeGuide, guideWantsLive, LOGOS } from './guide.js';
import ethGlyph from '../assets/logos/eth-glyph.png';
import nvVertRaw from '../assets/logos/nvidia-vert-dark.svg';
import nvHorzRaw from '../assets/logos/nvidia-horz-dark.svg';
import cpWordmark from '../assets/logos/callput-wordmark.png';

// Official marks only (assets/logos/SOURCES.md). NVIDIA's rules: the eye mark never appears without the wordmark,
// the vertical logo is at least 38 px tall and the horizontal one at least 15 px, with clear space around it.
const svgUrl = (u) => u.replace(/"/g, '%22').replace(/#/g, '%23');
const MARKS = { ETH: { hero: ethGlyph, small: ethGlyph, alt: 'Ethereum' }, NVDA: { hero: svgUrl(nvVertRaw), small: svgUrl(nvHorzRaw), alt: 'NVIDIA' } };
const assetMark = (key, size) => (MARKS[key] ? `<img class="mk mk-${size} mk-${key.toLowerCase()}" src="${MARKS[key][size]}" alt="${MARKS[key].alt}">` : key);

const ART = JSON.parse(document.getElementById('vault-artifact').textContent);
const VAULT_ABI = ART.abi;

const CHAIN_ID = 4663;
const CHAIN_HEX = '0x1237';
const RPC = 'https://rpc.mainnet.chain.robinhood.com';
const EXPLORER = 'https://robinhoodchain.blockscout.com';
const chain = defineChain({
  id: CHAIN_ID, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [RPC] } }, blockExplorers: { default: { name: 'Blockscout', url: EXPLORER } },
  contracts: { multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' } },
});
const ADD_CHAIN = { chainId: CHAIN_HEX, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: [RPC], blockExplorerUrls: [EXPLORER] };

const K = {
  morpho: '0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010',
  pm: '0x426a6b482893557E58cF38de635fEbB30Fd6a3C3',
  sm: '0xd328D581f3Fb1Ca86D28D573bA1f17409e5112EF',
  ctrl: '0x0D240c1EbEeE7F74B40d6611326f5df98AB00e1B',
  om: '0x3271d35afAc70C0D4989F984Abb2d918bf672C7e',
  settleFeed: '0xB51EC03d51e8880FDc2A24f918072694516FB626',
  usdg: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  weth: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
  router: '0xCaf681a66D020601342297493863E78C959E5cb2',
  ethOracle: '0x5E3645eD6ace5b212Ad7CF51c75154897e2f80AD',
  earn: '0xBeEff033F34C046626B8D0A041844C5d1A5409dd', // steakUSDG (Morpho Vault V2): where new vaults park idle USDG
};
// Every Morpho Blue market on this chain that takes the asset as collateral and lends USDG (Morpho API, Dec 2026).
// Read on chain at runtime; empty or broken ones are skipped there.
const MARKETS = {
  ETH: ['0x127353ba63e08f74d8e9ce8a1c2b41b5f89c7167135b1c09fbed34a71b4cb06b', '0x7c820d6a09502d63be80bb8025ec479d29d7c06e70f8df65a92aaeed23a366e2',
    '0xc8b1407706f7ef44050faf5de114c17cde41c4c164587c5a63576b6e44aeb0d8', '0xb6de0ed9198b5a23f3f22ea1f3b9dc5abee8f676c241e04dc77783ec38ca4ce6',
    '0x715035e1334d48deb5503923b49c45d590fe86bc4fcc7d50329f1b2a03c06ac8', '0x6722f53f25a8d6e73493893c4f7f80ddc535cf97c4a93116fd55296e714216ae',
    '0x3f141524de42f529ac5bf87f70858ef1f4ba6391a7a9ba4fc4ba8fcf15ba2bfa', '0x1cfad1ebbc2be30c0d464c70c0057760a4c06308ead68bbee575471f1e35553d'],
  NVDA: ['0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c', '0x8b16891f032a93b771347c9cb470a780e6699dd701553d3402aa3cdba6189c3e',
    '0x66306c087add8907752320b309934abcc354d21626de8115c79df49d9c214edc', '0x95312f02c1dae8407b2c80468a5657a9bd19c45ac277f1a61aa52c11444c5314',
    '0xbe3a53552a5600381ca1d858cc425a2601becbd77c43c753698890a22adbbb0d', '0xaa5c15428a5532e10f6ef598ff1bfcaffe41f3c3b37247399adb35a1cb5702e2',
    '0x639f19732ce4cd54b9f3509f3acee6e8d5d20ff5e75b7c94c20808f48196d826', '0x3ce44383b860237d3a78a88caf9edcbec36b040d7be2998ef8222eec8719bd48',
    '0xf54d700dd3fe889872bfc868788de849e8a5b1adfd73bb3d983c8e264e970604', '0xdba3765947667f0cf485473a3962cf5cf290f05e53946b4b735b70d73da207b8',
    '0xdb33e1291a096be5b9c52aeefec7c8b46cd349d3b8294fcac80bb02b7e2bf5fe', '0xd780a699a2022b90fd14e89b61523e6b6b6fdd3833158fcb701b878a5902255f',
    '0xd7332755b50c2b6224837fbeb97676fccd93a92cc7aa3e319674afae0e802cf9', '0xc95ee21e79aa9e8dea6cb8ede0bf4deac87bbf6bebaae5356abbd21bbae1b64b',
    '0xba2956531697f0c0b0b9db7b2d3148581ae69610c136287ba84bf519621a22dd', '0xb74600c27a3424eac0a9288f539d5165a125a5102d08b5313c303e29c0eaf8bf',
    '0x3ac6e757d6d8ac808dc7f00a389b07b18645d3cbd198a353e6b877194ddda6dc', '0x21539fb91cac5c218508f89d6bd946eabaeed3b4ff185e802bbb73c2f77c25de',
    '0x1484485e9ebcd3c5b70c18ab30369ace2a2807e36962fd46f6c19be79a84a2c4'],
};
const ADAPTIVE_IRM = '0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1'; // Morpho AdaptiveCurveIrm, used by every market above

const ASSETS = {
  ETH: {
    key: 'ETH', name: 'ETH', sym: 'WETH', token: K.weth, marketId: '0x127353ba63e08f74d8e9ce8a1c2b41b5f89c7167135b1c09fbed34a71b4cb06b',
    oracle: K.ethOracle, pool: '0x52e65B17fB6E5BA00Ed806f37Afcd2DaA50271Ca', poolName: 'WETH/USDG 0.01%', poolFee: 100,
    options: '0x84D4ef4062E00F78B0Ea5aaC06D7D08Ab1258B02', index: 2, ident: K.weth, grid: 50, probe: 10, hour: 8, tokDp: 6, markets: MARKETS.ETH,
  },
  NVDA: {
    key: 'NVDA', name: 'NVDA', sym: 'NVDA', token: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', marketId: '0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c',
    oracle: '0x37CF511fA79B8446f1C23D6a81Df117F28240bE0', pool: '0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3', poolName: 'NVDA/USDG 0.05%', poolFee: 500,
    options: '0xcA2bc103CD18EC0b7646969dcB383D64037cb5bB', index: 7, ident: '0x894AB41c5353eB9795FFC44B412628eE1b2197FB', grid: 5, probe: 1, hour: 17, tokDp: 5, stock: true, markets: MARKETS.NVDA,
  },
};

const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const WETH_ABI = parseAbi(['function deposit() payable']);
const ORACLE = parseAbi(['function price() view returns (uint256)']);
const OM_ABI = parseAbi(['function isOptionAvailable(bytes32) view returns (bool)', 'function isTradingAllowedNow(uint16,bool) view returns (bool)']);
const PM_ABI = parseAbi([
  'function executionFee() view returns (uint256)',
  'function openPositionRequests(bytes32) view returns (address,uint16,uint40,uint256,uint256,uint256,uint256,bool,uint40,uint8,uint256,uint256,uint40,uint256)',
  'function closePositionRequests(bytes32) view returns (address,uint16,uint40,uint256,uint256,uint256,uint256,bool,uint40,uint8,uint256,uint256,uint40)',
]);
const SETTLE_ABI = parseAbi(['function getSettlePrice(address,uint256) view returns (uint256)']);
const FEED_ABI = parseAbi(['function BASE_FEED_1() view returns (address)', 'function decimals() view returns (uint8)', 'function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)', 'function getRoundData(uint80) view returns (uint80,int256,uint256,uint256,uint80)']);
const ROUTER_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
  'function exactInput((bytes path,address recipient,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256)',
  'function exactOutput((bytes path,address recipient,uint256 amountOut,uint256 amountInMaximum)) payable returns (uint256)',
  'function refundETH() payable',
  'function multicall(bytes[] data) payable returns (bytes[] results)',
]);

const STAGES = ['Idle', 'Order sent', 'Open', 'Closing'];
const REQ = ['Waiting for keeper', 'Canceled (collateral returned)', 'Filled'];
const MIN_LEAD = 45 * 60; // CallPut refuses opens within 30 min of expiry; keep a margin
const MASK46 = (1n << 46n) - 1n;
const E36 = 10n ** 36n;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const num = (x, dp, max = 6) => (x == null ? '–' : Number(formatUnits(x, dp)).toLocaleString('en-US', { maximumFractionDigits: max }));
const signed = (x, dp, max = 6) => (x == null ? '–' : `${x < 0n ? '−' : '+'}${num(x < 0n ? -x : x, dp, max)}`);
const usd = (n, max = 2) => (n == null || !Number.isFinite(n) ? '–' : n.toLocaleString('en-US', { maximumFractionDigits: max }));
const money = (n) => (n == null || !Number.isFinite(n) ? '–' : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pct = (r) => (r == null ? '–' : `${(r * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`);
const nowS = () => Math.floor(Date.now() / 1000 + (S.skew || 0)); // chain time
const optId = (i, e, k) => pad(toHex((BigInt(i) << 240n) | (BigInt(e) << 200n) | (BigInt(k) << 152n)), { size: 32 });
const txLink = (h) => `${EXPLORER}/tx/${h}`;
const addrLink = (a) => `${EXPLORER}/address/${a}`;
const fmtDay = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const fmtDate = (t) => new Date(t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' });
const left = (sec) => {
  if (sec <= 0) return 'Expired';
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s}s`;
};

const ls = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

const S = {
  asset: ls.get('siv:asset', 'ETH') === 'NVDA' ? 'NVDA' : 'ETH',
  wallet: null, provider: null, account: null, pub: null, wal: null, chainOk: false,
  vault: null, vaults: [], D: null, chains: {}, pick: {}, busy: null, err: null, log: [], ack: ls.get('siv:ack', false),
  src: ls.get('siv:src', 'eth') === 'usdg' ? 'usdg' : 'eth', preset: ['safe', 'base', 'aggr'].includes(ls.get('siv:preset', 'base')) ? ls.get('siv:preset', 'base') : 'base',
  nTouched: false, run: null, note: null, mode: 'new', review: false, ptab: 'open', exitTargets: [], pexp: new Set(),
  ro: createPublicClient({ chain, transport: http(RPC, { retryCount: 1, timeout: 10_000 }) }), roOk: false, hist: {}, mk: {}, sumx: ls.get('siv:sumx', false) === true,
};

// ------------------------------------------------------------------ wallets (EIP-6963 + window.ethereum)
const wallets = new Map();
const hooked = new WeakSet();
window.addEventListener('eip6963:announceProvider', (e) => {
  const d = e.detail;
  if (d?.info?.uuid && d.provider) { wallets.set(d.info.uuid, d); setTimeout(render, 0); }
});
setTimeout(() => {
  if (!wallets.size && window.ethereum) wallets.set('injected', { info: { uuid: 'injected', name: 'Browser wallet', icon: '' }, provider: window.ethereum });
  S.scanned = true;
  render();
}, 600);

// Only one wallet is offered. EIP-6963 uuids change per page load, so the last choice is remembered by rdns/name.
const WALLET_PREF = ['io.rabby', 'io.metamask', 'com.coinbase.wallet'];
function pickWallet() {
  const list = [...wallets.values()];
  if (!list.length) return null;
  const last = ls.get('siv:wallet', null), id = (w) => w.info.rdns || w.info.name;
  return list.find((w) => last && id(w) === last)
    ?? WALLET_PREF.map((r) => list.find((w) => w.info.rdns === r)).find(Boolean)
    ?? list[0];
}

// Wallets that can run several calls as one atomic batch (EIP-5792 wallet_sendCalls; on Robinhood Chain this is
// an EIP-7702 smart account, e.g. MetaMask's) let one approval cover buy, deposit, limits and the option sale.
const BATCH_KEYS = ['buy', 'deposit', 'policy', 'open'];
const canBatch = () => !!S.batch && S.mode !== 'roll';
async function detectBatch() {
  S.batch = null;
  try {
    const hex = `0x${CHAIN_ID.toString(16)}`;
    const caps = await S.provider.request({ method: 'wallet_getCapabilities', params: [S.account, [hex]] });
    const c = caps?.[hex] ?? caps?.[String(CHAIN_ID)];
    const st = c?.atomic?.status ?? (c?.atomicBatch?.supported ? 'supported' : null);
    if (st === 'supported' || st === 'ready') S.batch = st;
  } catch { /* no EIP-5792 support: one approval per step */ }
  render();
}

async function connect(uuid) {
  const w = wallets.get(uuid) ?? pickWallet();
  if (!w || S.busy) return;
  S.err = null; S.busy = 'Connecting wallet'; render();
  try {
    const accs = await w.provider.request({ method: 'eth_requestAccounts' });
    if (!accs?.length) throw new Error('The wallet didn\'t share an account.');
    S.wallet = w.info.name; S.provider = w.provider; S.account = getAddress(accs[0]);
    ls.set('siv:wallet', w.info.rdns || w.info.name);
    S.pub = createPublicClient({ chain, transport: custom(w.provider), pollingInterval: 1500 });
    S.wal = createWalletClient({ chain, account: S.account, transport: custom(w.provider) });
    detectBatch();
    if (w.provider.on && !hooked.has(w.provider)) {
      hooked.add(w.provider);
      w.provider.on('accountsChanged', onAccounts);
      w.provider.on('chainChanged', () => { S.chains = {}; refresh().then(() => discover(true)); });
    }
    S.log = ls.get(`siv:log:${S.account}`, []);
    pickVault();
    await ensureChain();
  } catch (e) { S.err = explain(e); }
  S.busy = null;
  await refresh();
  discover(true);
  loadHist(true);
}

function onAccounts(accs) {
  if (!accs?.length) { disconnect(); return; }
  S.account = getAddress(accs[0]);
  S.wal = createWalletClient({ chain, account: S.account, transport: custom(S.provider) });
  S.log = ls.get(`siv:log:${S.account}`, []);
  pickVault();
  refresh();
}

function disconnect() {
  Object.assign(S, { wallet: null, provider: null, account: null, pub: null, wal: null, chainOk: false, vault: null, vaults: [], D: null, err: null, log: [], mode: 'new', review: false, run: null });
  render();
}

async function ensureChain() {
  const id = parseInt(await S.provider.request({ method: 'eth_chainId' }), 16);
  if (id === CHAIN_ID) { S.chainOk = true; return; }
  try {
    await S.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_HEX }] });
  } catch (e) {
    const code = e?.code ?? e?.data?.originalError?.code;
    if (code === 4001) throw e;
    await S.provider.request({ method: 'wallet_addEthereumChain', params: [ADD_CHAIN] });
  }
  S.chainOk = parseInt(await S.provider.request({ method: 'eth_chainId' }), 16) === CHAIN_ID;
  if (!S.chainOk) throw new Error('Switch your wallet to Robinhood Chain (4663).');
}

// ------------------------------------------------------------------ extra ABIs
const MC3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MC3_ABI = parseAbi(['function getEthBalance(address) view returns (uint256)']);
const MORPHO_ABI = parseAbi([
  'function market(bytes32) view returns (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee)',
  'function idToMarketParams(bytes32) view returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv)',
]);
const IRM_ABI = parseAbi(['function borrowRateView((address loanToken, address collateralToken, address oracle, address irm, uint256 lltv) marketParams, (uint128 totalSupplyAssets, uint128 totalSupplyShares, uint128 totalBorrowAssets, uint128 totalBorrowShares, uint128 lastUpdate, uint128 fee) market) view returns (uint256)']);

// ------------------------------------------------------------------ vaults (one vault = one position)
// Every order that cannot reuse an idle vault of the same asset gets its own vault, so positions stay separate.
const listKey = () => `siv:vaults:${S.account}`;
function loadVaultList() {
  if (!S.account) return [];
  const l = (ls.get(listKey(), []) || []).filter((x) => x && isAddress(x.a)).map((x) => ({ ...x, a: getAddress(x.a) }));
  for (const k of Object.keys(ASSETS)) { // earlier versions kept one vault per asset
    const old = ls.get(`siv:vault:${S.account}:${k}`, null);
    if (old && isAddress(old) && !l.some((x) => x.a === getAddress(old))) l.push({ a: getAddress(old), k, t: 0 });
  }
  return l;
}
function saveVaultList() { ls.set(listKey(), S.vaults); }
function addVault(addr, k, meta = {}) {
  const a = getAddress(addr);
  let e = S.vaults.find((x) => x.a === a);
  if (!e) { e = { a, k, t: Date.now() }; S.vaults.push(e); }
  Object.assign(e, meta);
  saveVaultList();
  return e;
}
function pickVault() { S.vaults = loadVaultList(); S.vault = null; S.nTouched = false; S.mode = 'new'; }
function setVault(addr) { addVault(addr, S.asset); S.vault = getAddress(addr); }
function saveLog() { S.log = S.log.slice(0, 60); ls.set(`siv:log:${S.account}`, S.log); }
// Point the order panel and the single-vault actions at one vault (switching the asset tab to match).
function focus(addr) {
  const e = S.vaults.find((x) => x.a === addr);
  if (!e) return;
  if (S.asset !== e.k) { S.asset = e.k; ls.set('siv:asset', S.asset); }
  S.vault = addr;
  if (S.D?.vaults) S.D.vault = S.D.vaults[addr] ?? null;
}
function chooseTarget(D) {
  const idle = S.vaults.filter((e) => e.k === S.asset).map((e) => D.vaults[e.a]).filter((V) => vaultUsable(V) && V.stage === 0);
  idle.sort((x, y) => (y.col > x.col ? 1 : y.col < x.col ? -1 : 0));
  return idle[0]?.address ?? null;
}

// ------------------------------------------------------------------ reads
// Before a wallet connects, read through the public RPC when the page is allowed to reach it (local file / localhost).
const reader = () => (S.pub && S.chainOk ? S.pub : S.roOk ? S.ro : null);
const mc = (contracts, R = reader()) => R.multicall({ contracts, allowFailure: true, batchSize: 0 });
const call = (address, abi, functionName, args) => ({ address, abi, functionName, args });
const VF = ['stage', 'debtAndCollateral', 'currentLtv', 'cycle', 'policy', 'cyclesCompleted', 'exiting', 'owner', 'lltv', 'marketId'];

let inflight = null;
let again = false;
function refresh() {
  if (!S.pub && !S.roOk) { render(); return Promise.resolve(); }
  if (inflight) { again = true; return inflight; }
  inflight = (async () => {
    try { await load(); S.readErr = null; } catch (e) { S.readErr = isLag(e) ? null : explain(e); }
    render();
    scanMarkets();
    loadEarnApy();
    const ch = S.chains[S.asset];
    if (S.D?.asset === S.asset) { // self-heal: listings / history for the current asset never loaded (e.g. asset switched mid-read)
      if (!ch) discover();
      if (!S.hist[S.asset]) loadHist();
    }
    if (ch && !ch.loading && ch.list?.length && ch.list[0].expiry - nowS() < MIN_LEAD && !running()) discover(true); // an expiry rolled off
  })().finally(() => { inflight = null; if (again) { again = false; refresh(); } });
  return inflight;
}

// The public RPC load-balances across nodes that can trail by a block or two (eth_blockNumber was seen going
// backwards). After our own write, only trust state read at or after that write's block.
const isLag = (e) => /header not found|unknown block|block not found|unsupported block|missing trie node|not available|behind/i.test(`${e?.shortMessage ?? ''} ${e?.details ?? ''} ${e?.message ?? e}`);
async function freshRefresh() {
  for (let i = 0; i < 15; i++) {
    await refresh();
    if (!S.minBlock || (S.D?.block ?? -1n) >= S.minBlock) return true;
    await sleep(700);
  }
  return false;
}

async function load() {
  const a = ASSETS[S.asset], acc = S.account;
  if (S.pub) S.chainOk = parseInt(await S.provider.request({ method: 'eth_chainId' }), 16) === CHAIN_ID;
  const R = reader();
  if (!R) return;
  const wallet = R === S.pub, list = wallet ? S.vaults.slice() : [];
  const calls = [
    call(ASSETS.ETH.oracle, ORACLE, 'price'), call(ASSETS.NVDA.oracle, ORACLE, 'price'),
    call(K.om, OM_ABI, 'isTradingAllowedNow', [a.index, true]), call(K.pm, PM_ABI, 'executionFee'),
    call(K.morpho, MORPHO_ABI, 'market', [a.marketId]), call(K.morpho, MORPHO_ABI, 'idToMarketParams', [a.marketId]),
  ];
  const other = Object.values(ASSETS).find((x) => x.key !== a.key);
  if (wallet) calls.push(call(K.usdg, ERC20, 'balanceOf', [acc]), call(a.token, ERC20, 'balanceOf', [acc]));
  const oi = calls.length;
  calls.push(call(K.morpho, MORPHO_ABI, 'market', [other.marketId]), call(K.morpho, MORPHO_ABI, 'idToMarketParams', [other.marketId]));
  const o = calls.length, per = VF.length + 6;
  for (const e of list) {
    VF.forEach((f) => calls.push(call(e.a, VAULT_ABI, f)));
    calls.push(call(K.usdg, ERC20, 'balanceOf', [e.a]), call(K.usdg, ERC20, 'allowance', [acc, e.a]), call((ASSETS[e.k] ?? a).token, ERC20, 'allowance', [acc, e.a]), call(MC3, MC3_ABI, 'getEthBalance', [e.a]),
      call(e.a, VAULT_ABI, 'usdgOnHand'), call(e.a, VAULT_ABI, 'parkedUsdg'));
  }
  // Read at (or after) our own last write: the public RPC load-balances across nodes that can trail a block or two.
  let blk = await R.getBlock();
  for (let i = 0; wallet && S.minBlock && blk.number < S.minBlock && i < 10; i++) { await sleep(600); blk = await R.getBlock(); }
  const bn = wallet && S.minBlock && S.minBlock > blk.number ? S.minBlock : blk.number;
  const [r, eth] = await Promise.all([
    R.multicall({ contracts: calls, allowFailure: true, batchSize: 0, blockNumber: bn }),
    wallet ? R.getBalance({ address: acc, blockNumber: bn }) : null,
  ]);
  if (r.slice(0, 4).every((x) => x.status !== 'success')) throw new Error('The RPC node hasn\'t reached this block yet. Reading again.');
  S.skew = Number(blk.timestamp) - Date.now() / 1000;
  const g = (i) => (r[i]?.status === 'success' ? r[i].result : null);
  const prices = { ETH: g(0), NVDA: g(1) };
  const D = {
    prices, spots: { ETH: prices.ETH ? Number(prices.ETH) / 1e24 : null, NVDA: prices.NVDA ? Number(prices.NVDA) / 1e24 : null },
    price: prices[a.key], ethPrice: prices.ETH, trading: g(2), fee: g(3), usdg: wallet ? g(6) : null, token: wallet ? g(7) : null,
    eth, asset: a.key, wallet, block: bn, vaults: {}, borrowApr: S.D?.asset === a.key ? S.D.borrowApr : null, rates: { ...(S.D?.rates ?? {}) },
  };
  D.spot = D.spots[a.key];
  const extra = [];
  const rateCall = (key, mk, mp) => mk && mp && extra.push({ kind: 'rate', key, c: call(mp[3], IRM_ABI, 'borrowRateView', [
    { loanToken: mp[0], collateralToken: mp[1], oracle: mp[2], irm: mp[3], lltv: mp[4] },
    { totalSupplyAssets: mk[0], totalSupplyShares: mk[1], totalBorrowAssets: mk[2], totalBorrowShares: mk[3], lastUpdate: mk[4], fee: mk[5] },
  ]) });
  rateCall(a.key, g(4), g(5));
  rateCall(other.key, g(oi), g(oi + 1));
  list.forEach((e, n) => {
    const b = o + n * per, x = {};
    VF.forEach((f, i) => { x[f] = g(b + i); });
    if (x.stage == null || x.owner == null || x.cycle == null || x.policy == null || x.debtAndCollateral == null) { D.vaults[e.a] = { broken: true, address: e.a, asset: e.k, meta: e }; return; }
    const mid = String(x.marketId).toLowerCase();
    if (!ASSETS[e.k]?.markets.includes(mid)) { const f = Object.values(ASSETS).find((A) => A.markets.includes(mid)); if (f) { e.k = f.key; saveVaultList(); } }
    const cy = x.cycle, po = x.policy;
    const V = {
      address: e.a, asset: e.k, meta: e, stage: Number(x.stage), debt: x.debtAndCollateral[0], col: x.debtAndCollateral[1],
      ltv: x.currentLtv != null ? Number(x.currentLtv) / 1e18 : null, cycles: Number(x.cyclesCompleted), exiting: x.exiting,
      owner: getAddress(x.owner), lltv: Number(x.lltv) / 1e18, ownerOk: getAddress(x.owner) === acc, marketOk: !!ASSETS[e.k]?.markets.includes(mid), marketId: mid,
      usdg: g(b + VF.length + 4) ?? g(b + VF.length), cash: g(b + VF.length), parked: g(b + VF.length + 5) ?? 0n, parks: g(b + VF.length + 4) != null,
      allowUsdg: g(b + VF.length + 1) ?? 0n, allowTok: g(b + VF.length + 2) ?? 0n, eth: g(b + VF.length + 3) ?? 0n,
      cycle: { tokenId: cy[0], expiry: Number(cy[1]), collateral: cy[2], requestKey: cy[3], premium: cy[4], size: cy[5], debtAtOpen: cy[6], k1: Number((cy[0] >> 147n) & MASK46), k2: Number((cy[0] >> 99n) & MASK46) },
      policy: { keeper: po[0], validUntil: Number(po[1]), maxCycles: Number(po[2]), maxSlippageBps: Number(po[3]), minLeg1OtmBps: Number(po[4]), autoReinvest: po[5], maxLtv: po[6], maxDebt: po[7], minBuffer: po[8], reinvestCap: po[9], minTrade: po[10], maxCollateralPerCycle: po[11] },
    };
    V.policyOk = V.policy.maxCycles > V.cycles && V.policy.validUntil > nowS();
    D.vaults[e.a] = V;
    if ((V.stage === 1 || V.stage === 2) && BigInt(V.cycle.requestKey) !== 0n) extra.push({ kind: 'open', v: V, c: call(K.pm, PM_ABI, 'openPositionRequests', [V.cycle.requestKey]) });
    if (V.stage === 3) extra.push({ kind: 'close', v: V, c: call(K.pm, PM_ABI, 'closePositionRequests', [V.cycle.requestKey]) });
    if (V.stage === 2 && nowS() >= V.cycle.expiry) extra.push({ kind: 'settle', v: V, c: call(K.settleFeed, SETTLE_ABI, 'getSettlePrice', [ASSETS[V.asset].ident, BigInt(V.cycle.expiry)]) });
  });
  if (extra.length) {
    const rr = await R.multicall({ contracts: extra.map((x) => x.c), allowFailure: true, batchSize: 0, blockNumber: bn });
    extra.forEach((x, i) => {
      const q = rr[i]?.status === 'success' ? rr[i].result : null;
      if (q == null) return;
      if (x.kind === 'rate') { D.rates[x.key] = (Number(q) * 31_536_000) / 1e18; if (x.key === a.key) D.borrowApr = D.rates[x.key]; }
      else if (x.kind === 'open') {
        const req = { status: Number(q[9]), sizeOut: q[10], price: q[11], openedAt: Number(q[8]), amountOut: q[13] };
        if (x.v.stage === 1) x.v.req = req; else x.v.openReq = req;
      } else if (x.kind === 'close') x.v.req = { status: Number(q[9]), amountOut: q[10] };
      else if (x.kind === 'settle') x.v.settlePx = q > 0n ? Number(q) / 1e30 : 0;
    });
  }
  S.D = D;
  if (wallet && !running() && S.mode === 'new') S.vault = chooseTarget(D);
  D.vault = S.vault ? D.vaults[S.vault] ?? null : null;
}

// ------------------------------------------------------------------ Morpho market choice
// Morpho Blue pays no interest on collateral in any market, so the best market for a new vault is the one where
// borrowing USDG against the token costs least. A market qualifies when it lends USDG against this token, its oracle
// agrees with the reference oracle within 2%, its LLTV leaves room above the vault's 40% LTV cap, and it has at
// least twice the USDG the order borrows. Qualifying markets are ranked by the borrow rate expected over the next
// 30 days after our borrow (AdaptiveCurveIrm: 90% target utilization, curve steepness 4, rate at target drifting
// at 50x the utilization error per year), so a market that is cheap only because it is about to reprice loses.
const IRM_PARAMS = { target: 0.9, steep: 4, speed: 50, min: 0.001, max: 2 };
const irmErr = (u) => (u > IRM_PARAMS.target ? (u - IRM_PARAMS.target) / (1 - IRM_PARAMS.target) : (u - IRM_PARAMS.target) / IRM_PARAMS.target);
const irmCurve = (u) => { const e = irmErr(u); return 1 + (e < 0 ? 1 - 1 / IRM_PARAMS.steep : IRM_PARAMS.steep - 1) * e; };
function aprForecast(x, borrowU, days) {
  const sup = Number(x.supply);
  if (x.apr == null || !(sup > 0)) return null;
  if (x.irm !== getAddress(ADAPTIVE_IRM)) return x.apr;
  const u0 = Number(x.borrow) / sup, u1 = Math.min((Number(x.borrow) + Number(borrowU)) / sup, 1);
  const rT = x.apr / irmCurve(u0), k = IRM_PARAMS.speed * irmErr(u1), T = Math.max(days ?? 0, 30) / 365, n = 30;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.min(Math.max(rT * Math.exp(k * ((i + 0.5) / n) * T), IRM_PARAMS.min), IRM_PARAMS.max);
  return irmCurve(u1) * (sum / n);
}
function aprAfter(x, borrowU) {
  const sup = Number(x.supply);
  if (x.apr == null || !(sup > 0) || x.irm !== getAddress(ADAPTIVE_IRM)) return x.apr ?? null;
  return (x.apr / irmCurve(Number(x.borrow) / sup)) * irmCurve(Math.min((Number(x.borrow) + Number(borrowU)) / sup, 1));
}

async function loadEarnApy() {
  if (S.earnAt && Date.now() - S.earnAt < 600_000) return;
  S.earnAt = Date.now();
  try {
    const query = `{ vaultV2s(first: 1, where: { chainId_in: [${CHAIN_ID}], address_in: ["${K.earn}"] }) { items { apy } } }`;
    const r = await fetch('https://api.morpho.org/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) });
    const apy = (await r.json())?.data?.vaultV2s?.items?.[0]?.apy;
    S.earnApy = Number.isFinite(apy) ? apy : null;
  } catch { S.earnAt = Date.now() - 540_000; } // try again in a minute
  render();
}
// Yearly rate idle USDG earns for an order on `key`: 0 when it reuses an older vault that can't park.
function earnApyFor(key) {
  const V = S.D?.asset === key ? S.D.vault : null;
  return vaultUsable(V) && !V.parks ? 0 : S.earnApy ?? 0;
}

async function scanMarkets(force) {
  const R = reader();
  if (!R || S.mkLoading || (!force && S.mkAt && Date.now() - S.mkAt < 60_000)) return;
  S.mkLoading = true;
  try {
    const keys = Object.keys(ASSETS), ids = keys.flatMap((k) => ASSETS[k].markets.map((id) => [k, id]));
    const r1 = await mc([...ids.flatMap(([, id]) => [call(K.morpho, MORPHO_ABI, 'market', [id]), call(K.morpho, MORPHO_ABI, 'idToMarketParams', [id])]),
      ...keys.map((k) => call(ASSETS[k].oracle, ORACLE, 'price'))], R);
    const ok = (x) => (x?.status === 'success' ? x.result : null);
    const ref = Object.fromEntries(keys.map((k, i) => [k, ok(r1[ids.length * 2 + i])]));
    const live = [];
    ids.forEach(([k, id], i) => {
      const mk = ok(r1[2 * i]), mp = ok(r1[2 * i + 1]);
      if (!mk || !mp || mk[0] === 0n || getAddress(mp[0]) !== getAddress(K.usdg) || getAddress(mp[1]) !== getAddress(ASSETS[k].token)) return;
      live.push({ key: k, id, mk, mp, supply: mk[0], borrow: mk[2], liq: mk[0] - mk[2], lltv: Number(mp[4]) / 1e18, oracle: getAddress(mp[2]), irm: getAddress(mp[3]) });
    });
    const oracles = [...new Set(live.map((x) => x.oracle))];
    const r2 = await mc([
      ...live.map((x) => call(x.mp[3], IRM_ABI, 'borrowRateView', [
        { loanToken: x.mp[0], collateralToken: x.mp[1], oracle: x.mp[2], irm: x.mp[3], lltv: x.mp[4] },
        { totalSupplyAssets: x.mk[0], totalSupplyShares: x.mk[1], totalBorrowAssets: x.mk[2], totalBorrowShares: x.mk[3], lastUpdate: x.mk[4], fee: x.mk[5] }])),
      ...oracles.map((o) => call(o, ORACLE, 'price'))], R);
    const px = Object.fromEntries(oracles.map((o, i) => [o, ok(r2[live.length + i])]));
    for (const [i, x] of live.entries()) {
      const q = ok(r2[i]), p0 = px[x.oracle], pr = ref[x.key];
      x.apr = q != null ? (Number(q) * 31_536_000) / 1e18 : null;
      x.dev = p0 && pr ? Number(p0) / Number(pr) - 1 : null;
      delete x.mk; delete x.mp;
    }
    for (const k of keys) S.mk[k] = live.filter((x) => x.key === k);
    S.mkAt = Date.now(); S.mkErr = null;
  } catch (e) {
    S.mkErr = explain(e); S.mkAt = Date.now() - 45_000; // retry in ~15 s
  } finally { S.mkLoading = false; }
  render();
}

// Candidates for a new vault that borrows `borrowU` (USDG, 6 dp), cheapest first.
function marketChoice(key, borrowU = 0n, days = 30) {
  const list = S.mk[key];
  if (!list) return null;
  const elig = list
    .filter((x) => x.dev != null && Math.abs(x.dev) <= 0.02 && x.lltv >= 0.6 && x.apr != null && x.liq >= borrowU * 2n + 1_000_000n)
    .map((x) => ({ ...x, apr30: aprForecast(x, borrowU, days), apr1: aprAfter(x, borrowU) }))
    .filter((x) => x.apr30 != null)
    .sort((p, q) => (Math.abs(p.apr30 - q.apr30) > 0.0005 ? p.apr30 - q.apr30 : (q.liq > p.liq ? 1 : q.liq < p.liq ? -1 : 0)));
  return { best: elig[0] ?? null, elig, total: list.length };
}
const mktOf = (key, id) => S.mk[key]?.find((x) => x.id === id) ?? null;
// Borrow rate (APR) of the market a vault lives in.
const vaultRate = (V) => mktOf(V.asset, V.marketId)?.apr ?? (V.marketId === ASSETS[V.asset]?.marketId ? S.D?.rates?.[V.asset] : null) ?? null;
// Rate an order on `key` should assume: the reused vault's market, else the market a new vault would pick.
function orderRate(key, debtUsd, days) {
  const D = S.D, V = D?.asset === key ? D.vault : null;
  if (vaultUsable(V)) return vaultRate(V) ?? D.borrowApr ?? 0.04;
  const c = marketChoice(key, BigInt(Math.max(0, Math.round((debtUsd ?? 0) * 1e6))), days);
  return c?.best?.apr1 ?? (D?.asset === key ? D.borrowApr : D?.rates?.[key]) ?? 0.04;
}
const mktName = (key, x) => `${ASSETS[key].sym}/USDG · LLTV ${(x.lltv * 100).toFixed(1).replace(/\.0$/, '')}%`;

// Price history from the price feed behind the Morpho oracle (about one round per 40 minutes).
// The newest 240 rounds come first; older pages back to ~90 days are filled in by a separate, resumable job
// that yields to the listing scan and pauses while another asset is on screen. Later refreshes fetch only new rounds.
const histRounds = async (R, feed, dec, ids) => (await mc(ids.map((id) => call(feed, FEED_ABI, 'getRoundData', [id])), R))
  .filter((x) => x.status === 'success' && x.result[3] > 0n).map((x) => [Number(x.result[3]), Number(x.result[1]) / 10 ** Number(dec)])
  .sort((x, y) => x[0] - y[0]);
const histPage = (top, first, n = 240n) => { const ids = []; for (let i = 0n; i < n && top - i >= first; i++) ids.push(top - i); return ids; };

async function loadHist(force) {
  const a = ASSETS[S.asset], R = reader(), h = S.hist[a.key];
  if (!R || h?.loading) return;
  if (!force && h && Date.now() - h.at < 120_000) { if (h.more) backfillHist(a.key); return; }
  S.hist[a.key] = { ...(h || {}), loading: true };
  if (!h?.pts?.length) { // first read: the listing scan goes first (trading needs it; the chart can wait a moment)
    for (let i = 0; i < 100 && S.asset === a.key && (!S.chains[a.key] || S.chains[a.key].loading); i++) await sleep(300);
    if (S.asset !== a.key) { S.hist[a.key] = { ...S.hist[a.key], loading: false }; if (!S.hist[a.key].pts) delete S.hist[a.key]; return; }
  }
  try {
    const feed = h?.feed ?? (await R.readContract({ address: a.oracle, abi: FEED_ABI, functionName: 'BASE_FEED_1' }));
    const [dec, last] = await Promise.all([h?.dec ?? R.readContract({ address: feed, abi: FEED_ABI, functionName: 'decimals' }), R.readContract({ address: feed, abi: FEED_ABI, functionName: 'latestRoundData' })]);
    const lastId = last[0], first = ((lastId >> 64n) << 64n) + 1n;
    if (h?.lastId && h.lastId >> 64n === lastId >> 64n && lastId >= h.lastId && lastId - h.lastId < 1000n && h.pts?.length) {
      const ids = [];
      for (let id = h.lastId + 1n; id <= lastId; id++) ids.push(id);
      const add = ids.length ? await histRounds(R, feed, dec, ids) : [];
      S.hist[a.key] = { ...S.hist[a.key], at: Date.now(), feed, dec, lastId, pts: S.hist[a.key].pts.concat(add), loading: false, error: null };
    } else {
      const pts = await histRounds(R, feed, dec, histPage(lastId, first));
      S.hist[a.key] = { at: Date.now(), feed, dec, lastId, first, pts, next: lastId - 240n, pages: 1, more: true, loading: false };
    }
  } catch (e) {
    S.hist[a.key] = { ...(S.hist[a.key] || {}), at: Date.now() - 105_000, loading: false, error: explain(e), pts: S.hist[a.key]?.pts ?? [] }; // retry in ~15 s
  }
  render();
  if (S.hist[a.key]?.more) backfillHist(a.key);
}

const histFilling = new Set();
async function backfillHist(key) {
  if (histFilling.has(key)) return;
  histFilling.add(key);
  try {
    // The listing scan is what trading needs; let it finish before older pages compete for the RPC.
    for (let i = 0; i < 200 && S.asset === key && (!S.chains[key] || S.chains[key].loading); i++) await sleep(300);
    const target = nowS() - 92 * 86400;
    while (S.asset === key) {
      const h = S.hist[key], R = reader();
      if (!R || !h?.pts?.length || h.pts[0][0] <= target || h.next < h.first || h.pages >= 18) { S.hist[key] = { ...h, more: false }; break; }
      const older = await histRounds(R, h.feed, h.dec, histPage(h.next, h.first));
      const cur = S.hist[key];
      S.hist[key] = { ...cur, pts: older.concat(cur.pts), next: h.next - 240n, pages: h.pages + 1, more: older.length > 0 };
      render();
      if (!older.length) break;
    }
  } catch { /* a failed page is retried on the next refresh */ }
  finally { histFilling.delete(key); }
}

async function discover(force) {
  const a = ASSETS[S.asset];
  if (!reader() || !S.D?.spot || S.D.asset !== a.key) return;
  const cached = S.chains[a.key];
  if (!force && cached && Date.now() - cached.at < 120_000) return;
  S.chains[a.key] = { ...(cached || {}), loading: true };
  render();
  try {
    const spot = S.D.spot, now = nowS();
    const ts = [];
    for (let d = 0; d <= 45; d++) { const t = (Math.floor(now / 86400) + d) * 86400 + a.hour * 3600; if (t > now + MIN_LEAD) ts.push(t); }
    const atm = Math.floor(spot / a.grid) * a.grid, probes = [atm - a.grid, atm, atm + a.grid];
    const r = await mc(ts.flatMap((t) => probes.map((k) => call(K.om, OM_ABI, 'isOptionAvailable', [optId(a.index, t, k)]))));
    const exps = ts.filter((_, i) => probes.some((__, j) => r[i * 3 + j]?.result === true)).slice(0, 6);
    const ks = [];
    for (let k = Math.ceil(spot / a.probe) * a.probe; k <= spot * 1.45; k += a.probe) ks.push(k);
    const r2 = exps.length ? await mc(exps.flatMap((e) => ks.map((k) => call(K.om, OM_ABI, 'isOptionAvailable', [optId(a.index, e, k)])))) : [];
    const list = exps.map((e, i) => ({ expiry: e, strikes: ks.filter((_, j) => r2[i * ks.length + j]?.result === true) })).filter((x) => x.strikes.length >= 2);
    S.chains[a.key] = { at: Date.now(), spot, list };
    autoPick(undefined, a.key);
  } catch (e) {
    S.chains[a.key] = { at: 0, list: [], error: explain(e) };
  }
  render();
}

// ------------------------------------------------------------------ option pricing: Black-Scholes on CallPut's IV snapshot
const SNAP = (() => { try { return JSON.parse(document.getElementById('iv-snapshot').textContent); } catch { return { t: 0, assets: {} }; } })();
const RATE = 0.04;
function erf(x) {
  const s = Math.sign(x), z = Math.abs(x), t = 1 / (1 + 0.3275911 * z);
  return s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z));
}
const ncdf = (x) => 0.5 * (1 + erf(x / Math.SQRT2));
function bsCall(S0, K, T, s) {
  if (T <= 0 || s <= 0) return Math.max(S0 - K, 0);
  const v = s * Math.sqrt(T), d1 = (Math.log(S0 / K) + (RATE + (s * s) / 2) * T) / v;
  return S0 * ncdf(d1) - K * Math.exp(-RATE * T) * ncdf(d1 - v);
}
// Fallback when the snapshot has no data for an asset: realized vol of the oracle feed rounds, padded (CallPut marks run rich).
function realizedVol(key) {
  const pts = S.hist[key]?.pts ?? [];
  if (pts.length < 10) return 0.8;
  let ss = 0;
  for (let i = 1; i < pts.length; i++) { const r = Math.log(pts[i][1] / pts[i - 1][1]); ss += r * r; }
  const yrs = (pts[pts.length - 1][0] - pts[0][0]) / 31_536_000;
  return yrs > 0 ? Math.max(0.4, Math.sqrt(ss / yrs) * 1.3) : 0.8;
}
function ivAt(key, expiry, K) {
  const A = SNAP?.assets?.[key], exps = A ? Object.keys(A.exps).map(Number) : [];
  if (!exps.length) return realizedVol(key);
  const e = exps.includes(expiry) ? expiry : exps.reduce((b, x) => (Math.abs(x - expiry) < Math.abs(b - expiry) ? x : b), exps[0]);
  const rows = A.exps[e];
  if (K <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) {
    if (K <= rows[i][0]) { const [k0, v0] = rows[i - 1], [k1, v1] = rows[i]; return v0 + ((v1 - v0) * (K - k0)) / (k1 - k0); }
  }
  return rows[rows.length - 1][1];
}
// Value per unit of the call spread (what the seller collects before fees) and the chance of finishing above the sold strike.
function spreadQuote(key, S0, k1, k2, expiry) {
  const T = Math.max(expiry - nowS(), 0) / 31_536_000, s1 = ivAt(key, expiry, k1), s2 = ivAt(key, expiry, k2);
  const value = Math.max(0, bsCall(S0, k1, T, s1) - bsCall(S0, k2, T, s2));
  const pItm = T > 0 ? ncdf((Math.log(S0 / k1) + (RATE - (s1 * s1) / 2) * T) / (s1 * Math.sqrt(T))) : S0 > k1 ? 1 : 0;
  return { value: Math.min(value, k2 - k1), pItm, iv: s1, T };
}
const snapTime = () => (SNAP?.t ? new Date(SNAP.t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : 'none');

// ------------------------------------------------------------------ strategies: three listed strike pairs
const PRESETS = [
  { key: 'safe', name: 'Conservative', dist: 0.08, sub: 'Far strike, more upside' },
  { key: 'base', name: 'Balanced', dist: 0.04, sub: 'The middle ground' },
  { key: 'aggr', name: 'High yield', dist: 0.015, sub: 'Near strike, more premium' },
];
// Leg 1 = first listed strike at least `dist` above spot (never under the 1% policy floor); Leg 2 = first listed
// strike ~2.5% of spot above Leg 1. If the chain does not reach that far, use the highest listed pair (marked capped).
function strategyPairs(strikes, spot) {
  if (!strikes?.length || !spot) return [];
  const cand = strikes.slice(0, -1).filter((k) => k >= spot * 1.01);
  return PRESETS.map((pr) => {
    if (!cand.length) return { ...pr, k1: null, k2: null };
    let k1 = cand.find((k) => k >= spot * (1 + pr.dist)), capped = false;
    if (k1 == null) { k1 = cand[cand.length - 1]; capped = true; }
    const k2 = strikes.find((k) => k >= k1 + spot * 0.025) ?? strikes[strikes.indexOf(k1) + 1];
    return { ...pr, k1, k2, capped, distReal: k1 / spot - 1 };
  });
}
function autoPick(expiry, key = S.asset) {
  const ch = S.chains[key];
  if (!ch?.list?.length) { S.pick[key] = null; return; }
  const p = S.pick[key];
  const want = expiry ?? p?.expiry;
  const spot = S.D?.spots?.[key] ?? ch.spot, now = nowS();
  // Default: the nearest expiry at least 2 days out whose chain separates the three strategies; else the nearest 2h+ one.
  const distinct = (x) => new Set(strategyPairs(x.strikes, spot).filter((q) => q.k1).map((q) => q.k1)).size >= 2;
  const ex = ch.list.find((x) => x.expiry === want)
    ?? ch.list.find((x) => x.expiry - now >= 2 * 86400 && distinct(x)) ?? ch.list.find((x) => x.expiry - now >= 7200) ?? ch.list[0];
  const pairs = strategyPairs(ex.strikes, spot);
  const sel = pairs.find((x) => x.key === S.preset && x.k1) ?? pairs.find((x) => x.k1);
  S.pick[key] = sel ? { expiry: ex.expiry, k1: sel.k1, k2: sel.k2, preset: sel.key } : null;
}
function minStrike() { return (S.D?.spot ?? 0) * 1.01; } // vault policy floor: Leg 1 at least 1% above the share price

// Estimated premium / APR / max loss for `colTok` tokens of collateral sold against a pair.
function pairMetrics(key, pair, expiry, colTok, spot) {
  const q = spreadQuote(key, spot, pair.k1, pair.k2, expiry), W = pair.k2 - pair.k1, feeU = spot * 0.0003;
  const units = (colTok * W) / (W + feeU), premium = units * q.value, fee = units * feeU;
  const days = Math.max((expiry - nowS()) / 86400, 1 / 24), debt = colTok * W * 1.1;
  const rate = orderRate(key, debt, days), interest = rate * debt * days / 365;
  const apy = earnApyFor(key), idle = colTok * W * 0.1 + premium, earnInt = apy * idle * days / 365;
  const colValue = colTok * spot;
  return {
    q, W, units, premium, fee, interest, rate, apy, idle, earnInt, days, pItm: q.pItm, maxLoss: units * W - premium + fee,
    aprNet: colValue > 0 ? ((premium - fee - interest + earnInt) / colValue) * 365 / days : null,
    aprGross: colValue > 0 ? (premium / colValue) * 365 / days : null,
  };
}

// Per-token economics of a pick: premium, fee and interest for one token of collateral (used by the chart and the guide).
function strategyParams(key, p, spot) {
  if (!p?.k1 || !p?.k2 || !spot) return null;
  const q = spreadQuote(key, spot, p.k1, p.k2, p.expiry), W = p.k2 - p.k1, feeU = spot * 0.0003, u = W / (W + feeU);
  const days = Math.max((p.expiry - nowS()) / 86400, 1 / 24), rate = S.D?.rates?.[key] ?? 0.04;
  return { S0: spot, K1: p.k1, K2: p.k2, W, u, prem: u * q.value, fee: u * feeU, int: (rate * W * 1.1 * days) / 365, q, days };
}
const stratReturn = (sp, P) => (P - sp.S0 + sp.prem - sp.fee - sp.int - sp.u * Math.min(Math.max(P - sp.K1, 0), sp.W)) / sp.S0;

// Realized volatility over (up to) the last 30 days from daily closes of the price feed (the last round of each UTC
// day), annualized over calendar days like the option pricing; null until 10+ days of history are in.
function realizedRecent(key) {
  const pts = S.hist[key]?.pts ?? [], from = nowS() - 31 * 86400, close = new Map();
  for (const [t, p] of pts) if (t >= from) close.set(Math.floor(t / 86400), p);
  const days = [...close.keys()].sort((x, y) => x - y);
  if (days.length < 11) return null;
  let ss = 0;
  for (let i = 1; i < days.length; i++) { const r = Math.log(close.get(days[i]) / close.get(days[i - 1])); ss += r * r; }
  const span = days[days.length - 1] - days[0];
  return { v: Math.sqrt((ss / span) * 365), days: span };
}
// The guide's numbers: the order screen's own estimates (the same pairMetrics as the strategy table and the yield
// boost panel) for the asset, expiration and strategy on screen, scaled to one token of collateral.
function guideData() {
  const a = ASSETS[S.asset], ch = S.chains[a.key], p = S.pick[a.key], spot = S.D?.spots?.[a.key] ?? ch?.spot;
  const ex = ch?.list?.find((x) => x.expiry === p?.expiry);
  // Wait for the borrow rate (market scan) and the steakUSDG yield too, or a failed try at each, so the guide
  // doesn't freeze a 0% deposit rate the screen fills in a moment later.
  const yieldIn = S.earnApy != null || (S.earnAt && Date.now() - S.earnAt > 500_000), ratesIn = !!S.mk[a.key] || !!S.mkErr;
  if (!p?.k1 || !spot || !ex || !yieldIn || !ratesIn) return null;
  const n = rowTokens() || 1, rv = realizedRecent(a.key);
  const strats = dedupePairs(strategyPairs(ex.strikes, spot)).map((pr) => {
    const m = pairMetrics(a.key, pr, ex.expiry, n, spot);
    return { name: pr.name, k1: pr.k1, k2: pr.k2, sel: pr.k1 === p.k1 && pr.k2 === p.k2, prem: m.premium / n, fee: m.fee / n, int: m.interest / n, dep: m.earnInt / n,
      maxLoss: m.maxLoss / n, apr: m.aprNet, pItm: m.pItm, iv: m.q.iv, rate: m.rate, apy: m.apy, days: m.days };
  });
  if (!strats.length) return null;
  return { live: true, at: nowS(), asset: a.key, sym: a.name, stock: !!a.stock, spot, expiry: ex.expiry, expTxt: fmtExpZ(ex.expiry), snap: snapTime(), rv: rv?.v ?? null, rvDays: rv?.days ?? null, strats };
}
function dedupePairs(pairs) {
  const seen = new Set();
  return pairs.filter((x) => x.k1 && !seen.has(`${x.k1}/${x.k2}`) && seen.add(`${x.k1}/${x.k2}`));
}
// NYSE regular session: 9:30-16:00 New York time on weekdays, closed on exchange holidays, 13:00 close on a few days.
const NYSE_HOLIDAYS = new Set(['2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']);
const NYSE_EARLY = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);
const nyFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' });
function nyParts(ms) {
  const o = {};
  for (const x of nyFmt.formatToParts(ms)) o[x.type] = x.value;
  return { date: `${o.year}-${o.month}-${o.day}`, y: +o.year, m: +o.month, d: +o.day, min: (+o.hour % 24) * 60 + +o.minute, wd: o.weekday };
}
function nyTime(y, m, d, mins) { // UTC ms of a New York wall-clock time
  const guess = Date.UTC(y, m - 1, d, Math.floor(mins / 60), mins % 60), p = nyParts(guess);
  return guess + (guess - Date.UTC(p.y, p.m - 1, p.d, Math.floor(p.min / 60), p.min % 60));
}
function usMarket(ms = Date.now()) {
  const session = (p) => (p.wd === 'Sat' || p.wd === 'Sun' || NYSE_HOLIDAYS.has(p.date) ? null : [570, NYSE_EARLY.has(p.date) ? 780 : 960]);
  const p = nyParts(ms), s0 = session(p);
  if (s0 && p.min >= s0[0] && p.min < s0[1]) return { open: true, close: nyTime(p.y, p.m, p.d, s0[1]) };
  for (let i = 0; i < 12; i++) {
    const q = nyParts(Date.UTC(p.y, p.m - 1, p.d + i, 12)), sq = session(q);
    if (!sq) continue;
    const t = nyTime(q.y, q.m, q.d, sq[0]);
    if (t > ms) return { open: false, next: t };
  }
  return { open: false, next: null };
}

const vaultUsable = (V) => !!(V && !V.broken && V.ownerOk && V.marketOk && !V.exiting);
const vaultMine = (V) => !!(V && !V.broken && V.ownerOk && V.marketOk);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtTok = (x) => { const s = formatUnits(x, 18); return s.includes('.') ? s.replace(/(\.\d{0,8}).*$/, '$1').replace(/\.?0+$/, '') : s; };
const fmtN = (n, dp) => (n == null || !Number.isFinite(n) ? '–' : n.toLocaleString('en-US', { maximumFractionDigits: dp ?? (Math.abs(n) < 1 ? 6 : 4) }));
const aprTxt = (r) => (r == null || !Number.isFinite(r) ? '–' : `${(r * 100).toFixed(1)}%`);
function fmtExp(t) {
  const d = new Date(t * 1000), wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  return `${wd} ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
// Times show in the viewer's zone; name it (e.g. "GMT+9", "UTC", "EST") wherever a single time stands alone.
const tzOf = (t) => { try { return new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date(t * 1000)).find((x) => x.type === 'timeZoneName')?.value ?? ''; } catch { return ''; } };
const fmtExpZ = (t) => `${fmtExp(t)} ${tzOf(t)}`.trim();

function suggestN() {
  const a = ASSETS[S.asset], D = S.D, V = D?.vault;
  if (vaultUsable(V) && V.col > 0n) return V.col;
  if (D?.token > 0n && D.price && (D.token * D.price) / E36 >= 1_000_000n) return D.token; // ignore dust under 1 USDG
  return parseUnits(a.key === 'ETH' ? '0.001' : '0.01', 18);
}

// Everything an order needs, derived from one number: the stock-token amount to hold as collateral.
function plan() {
  const a = ASSETS[S.asset], D = S.D && S.D.asset === a.key ? S.D : null, V = D?.vault, p = S.pick[a.key];
  const P = { why: [], ok: false };
  if (!S.account) { P.why.push('Connect your wallet.'); return P; }
  if (!D || !D.wallet || !D.price || !D.ethPrice) { P.why.push('Reading chain data.'); return P; }
  try { P.N = dec('in-n', 18); } catch { P.why.push(`Enter how much ${a.sym} to use as collateral.`); return P; }
  const usable = vaultUsable(V), roll = S.mode === 'roll';
  P.newVault = !usable;
  P.col = usable ? V.col : 0n;
  const short = P.N > P.col ? P.N - P.col : 0n;
  P.use = roll ? 0n : short < D.token ? short : D.token; // wallet holdings first
  P.buy = !roll && short - P.use > P.N / 200n ? short - P.use : 0n; // skip top-ups under 0.5%
  P.batch = canBatch();
  // A batched USDG buy deposits whatever the swap returns, so size the option on the guaranteed minimum.
  P.colAfter = P.col + P.use + (P.batch && S.src === 'usdg' ? (P.buy * 97n) / 100n : P.buy);
  if (P.buy > 0n) {
    const usdgNeed = (P.buy * D.price) / E36;
    if (S.src === 'eth') P.buyEth = a.key === 'ETH' ? P.buy : ((usdgNeed * E36) / D.ethPrice) * 101n / 100n;
    if (S.src === 'eth') P.buyEthMax = a.key === 'ETH' ? P.buyEth : (P.buyEth * 102n) / 100n; // exact-output budget; unused ETH is refunded
    else P.buyUsdg = (usdgNeed * 101n) / 100n + 1n;
    P.minOut = (P.buy * 97n) / 100n;
  }
  P.deposit = S.src === 'eth' ? P.use + P.buy : P.use; // USDG purchases go straight into Morpho via buyAndDeposit
  const vEth = usable ? V.eth : 0n;
  P.execFee = D.fee != null && D.fee > vEth ? D.fee - vEth : 0n;
  P.ethNeed = (P.buyEthMax ?? P.buyEth ?? 0n) + P.execFee * (roll && V?.stage === 2 ? 2n : 1n) + parseEther(P.newVault ? '0.0003' : '0.0001');
  if (p?.k1 && p?.k2) {
    const W = p.k2 - p.k1;
    P.W = W;
    // Sell exactly the collateral's share count (the vault rejects more): amountIn = shares × width.
    P.collU = (P.colAfter * BigInt(W) * 1_000_000n) / 10n ** 18n;
    P.buffer = P.collU / 10n > 10_000n ? P.collU / 10n : 10_000n; // borrow ~10% extra (min 0.01 USDG)
    const vUsdg = usable ? (V.usdg ?? 0n) : 0n, debt = usable ? V.debt : 0n;
    const borrowFor = (buf) => (P.collU + buf > vUsdg ? P.collU + buf - vUsdg : 0n);
    P.borrow = borrowFor(P.buffer);
    P.newDebt = debt + P.borrow;
    P.colValue = (P.colAfter * D.price) / E36;
    P.ltv = P.colValue > 0n ? Number(P.newDebt) / Number(P.colValue) : null;
    P.policyFits = usable && policyFits(V, P, p);
    if (P.policyFits && V.policy.minBuffer !== P.buffer) {
      P.buffer = V.policy.minBuffer; P.borrow = borrowFor(P.buffer); P.newDebt = debt + P.borrow;
      P.ltv = P.colValue > 0n ? Number(P.newDebt) / Number(P.colValue) : null;
    }
    const feeU = D.spot * 0.0003; // CallPut open fee ≈ 0.03% of spot per unit, taken from amountIn
    P.units = Number(P.collU) / 1e6 / (W + feeU);
    P.minSize = Math.floor(P.units * 0.9 * 1e8) / 1e8;
    P.feeEst = P.units * feeU;
    const q = spreadQuote(a.key, D.spot, p.k1, p.k2, p.expiry), colV = Number(P.colValue) / 1e6;
    P.days = Math.max((p.expiry - nowS()) / 86400, 1 / 24);
    P.premium = P.units * q.value;
    if (P.newVault) {
      const c = marketChoice(a.key, P.borrow, P.days);
      P.mkt = c?.best ?? null; P.mktCount = c?.elig.length ?? 0;
      if (!S.mk[a.key] && !S.mkErr) P.why.push('Comparing Morpho markets.');
    }
    P.rate = usable ? (vaultRate(V) ?? D.borrowApr ?? 0.04) : (P.mkt?.apr1 ?? D.borrowApr ?? 0.04);
    P.marketId = usable ? V.marketId : (P.mkt?.id ?? a.marketId);
    P.interest = P.rate * (Number(P.newDebt) / 1e6) * P.days / 365;
    P.earnApy = usable && !V.parks ? 0 : S.earnApy ?? 0;
    P.idle = Number(P.buffer) / 1e6 + P.premium; // borrow buffer + premium, parked until the option settles
    P.earnInt = P.earnApy * P.idle * P.days / 365;
    P.aprGross = colV > 0 ? (P.premium / colV) * 365 / P.days : null;
    P.aprNet = colV > 0 ? ((P.premium - P.feeEst - P.interest + P.earnInt) / colV) * 365 / P.days : null;
    P.maxLoss = P.units * W - P.premium + P.feeEst;
    P.pItm = q.pItm;
  } else P.why.push('Loading CallPut expirations and strikes.');
  if (usable && V.stage !== 0 && !roll) P.why.push(`This vault already has an option in progress (${STAGES[V.stage]}).`);
  if (roll && V?.stage === 2 && nowS() >= V.cycle.expiry) P.why.push('This position has expired. Settle it first.');
  if (D.trading === false) P.why.push('CallPut isn\'t taking orders right now.');
  if (p?.expiry && p.expiry - nowS() < 1800) P.why.push('Orders close 30 minutes before expiration. Pick another date.');
  if (p?.k1 && p.k1 < minStrike()) P.why.push('The Sell Call strike has to be at least 1% above the current price.');
  if (D.eth < P.ethNeed) P.why.push(`Not enough ETH. You need about ${num(P.ethNeed, 18, 6)} ETH for the purchase, gas, and the CallPut execution fee.`);
  if (P.buyUsdg && D.usdg < P.buyUsdg) P.why.push(`Not enough USDG (${num(P.buyUsdg, 6)} needed). Pay with ETH instead.`);
  if (P.collU != null && P.collU < 1_000n) P.why.push('That amount is too small. Raise it so the option collateral is at least 0.001 USDG.');
  if (P.ltv != null && P.ltv > 0.4) P.why.push(`The estimated LTV of ${pct(P.ltv)} is over 40%.`);
  P.ok = P.why.length === 0;
  return P;
}

const MKT_TIP = 'Morpho doesn\'t pay interest on collateral in any market, so the deposit itself earns 0% wherever it goes. What does change between markets is the cost of borrowing USDG. A new vault opens in the market with the lowest expected borrow rate over the next 30 days, counting only markets that lend USDG against this token, use a price oracle that agrees with ours, allow at least 60% LTV, and have twice the USDG this order borrows.';
function mktCell(a, D, P) {
  const tip = `<i class="tip" tabindex="0" data-tip="${esc(MKT_TIP)}">?</i>`;
  const V = D?.vault;
  if (!P || P.borrow == null) return '–'; // nothing to size yet (no wallet, amount or strategy)
  if (P && !P.newVault && vaultUsable(V)) {
    const x = mktOf(a.key, V.marketId), r = vaultRate(V);
    return `${x ? esc(mktName(a.key, x)) : `${esc(a.sym)}/USDG`}${tip}<small>this vault's market${r != null ? ` · borrow ${(r * 100).toFixed(2)}% APR` : ''}</small>`;
  }
  if (!S.mk[a.key]) return S.mkErr ? `Default market${tip}<small>couldn't compare markets</small>` : `Comparing markets…${tip}`;
  if (!P?.mkt) return `Default market${tip}<small>no other market qualifies for this size</small>`;
  const others = (P.mktCount ?? 1) - 1;
  return `${esc(mktName(a.key, P.mkt))}${tip}<small>borrow ${(P.mkt.apr * 100).toFixed(2)}% APR now · ${others > 0 ? `cheapest of ${others + 1} markets that qualify` : 'the only market that qualifies'}</small>`;
}

// Phones and narrow windows: the ticket sits below the strategies and chart, so a bar pinned to the bottom of the
// screen carries the estimate and the main button. It hides while the ticket's own button is on screen.
function renderMbar(a, P, on, label, mode, finished) {
  const p = S.pick[a.key], pr = PRESETS.find((x) => x.key === p?.preset);
  const apr = P?.aprNet != null && mode !== 'exit' ? aprTxt(P.aprNet) : null;
  set('mb-apr', !on ? 'Connect a wallet' : apr ?? (mode === 'exit' ? 'Close positions' : '–'));
  set('mb-sub', !on ? 'to see your estimate' : mode === 'exit' ? '' : `${apr ? 'est. max APR · ' : ''}${pr?.name ?? ''}${p?.k1 ? ` ${p.k1}/${p.k2}` : ''}`);
  set('mb-go', !on ? 'Connect wallet' : label);
  $('mb-go').className = `pill ${mode === 'exit' && !finished ? 'danger' : on ? 'green' : ''}`;
  $('mbar').classList.toggle('busy', running());
}

function policyFits(V, P, p) {
  const pol = V.policy;
  return V.policyOk && pol.validUntil > nowS() + 3600 && pol.maxCollateralPerCycle >= P.collU && pol.maxDebt >= P.newDebt
    && Number(pol.maxLtv) / 1e18 >= (P.ltv ?? 0) && p.k1 >= S.D.spot * (1 + pol.minLeg1OtmBps / 10_000) && pol.minBuffer <= P.buffer * 2n;
}

function desiredPolicy(P, V) {
  const one = 1_000_000n, x3 = (v) => (v * 3n > one ? v * 3n : one);
  return {
    keeper: zeroAddress, validUntil: BigInt(nowS() + 30 * 86400), maxCycles: V.cycles + 12, maxSlippageBps: 200,
    minLeg1OtmBps: 100, autoReinvest: true, maxLtv: parseUnits('0.4', 18), maxDebt: x3(P.newDebt), minBuffer: P.buffer,
    reinvestCap: x3(P.collU), minTrade: 100n, maxCollateralPerCycle: x3(P.collU),
  };
}

function stepList(P) {
  const a = ASSETS[S.asset], V = S.D?.vault, p = S.pick[a.key], L = [];
  if (S.mode === 'roll' && V?.stage === 2) {
    L.push({ key: 'close', label: `Close the current ${V.cycle.k1}/${V.cycle.k2} call spread early (market price)` });
    L.push({ key: 'syncclose', label: 'Confirm the CallPut close (syncClose)' });
  }
  if (S.mode !== 'roll') L.push({ key: 'deploy', label: P.newVault ? `Deploy a new ${a.name} vault (one vault per position)` : `Use idle vault ${short(V.address)}`, skip: !P.newVault });
  if (P.buy > 0n) {
    L.push({ key: 'buy', label: S.src === 'eth'
      ? (a.key === 'ETH' ? `Wrap ${num(P.buyEth, 18, 8)} ETH into WETH` : `Uniswap: about ${num(P.buyEth, 18, 6)} ETH → ${num(P.buy, 18, 8)} ${a.sym}`)
      : `Uniswap: ${num(P.buyUsdg, 6)} USDG → ${num(P.buy, 18, 8)} ${a.sym}, deposited straight into Morpho (includes approval)` });
  } else if (S.mode !== 'roll') L.push({ key: 'buy', label: `No ${a.sym} purchase (using what you hold)`, skip: true });
  if (P.deposit > 0n) L.push({ key: 'deposit', label: `Deposit ${num(P.deposit, 18, 8)} ${a.sym} into Morpho (includes approval)` });
  else if (S.mode !== 'roll') L.push({ key: 'deposit', label: P.col > 0n ? `No extra deposit (vault already holds ${num(P.col, 18, 8)} ${a.sym})` : 'No extra deposit', skip: true });
  L.push({ key: 'policy', label: 'Save vault limits (caps and USDG buffer)', skip: !!P.policyFits });
  const pr = PRESETS.find((x) => x.key === S.preset);
  L.push({ key: 'open', label: `Borrow about ${num(P.borrow, 6)} USDG from Morpho (with buffer) → sell ${P.units != null ? fmtN(P.units, 8) : '–'} ${pr?.name ?? ''} ${p?.k1 ?? '?'}/${p?.k2 ?? '?'} call spreads` });
  L.push({ key: 'sync', label: 'Confirm the CallPut fill (syncOpen)' });
  if (P.batch) for (const x of L) if (BATCH_KEYS.includes(x.key) && !x.skip) x.grp = true;
  return L;
}

function exitSteps(addrs) {
  const L = [];
  for (const addr of addrs) {
    const V = S.D?.vaults?.[addr];
    if (!V || V.broken) continue;
    const A = ASSETS[V.asset], tag = `${A.name} ${short(addr)}`;
    if (V.stage === 1) L.push({ key: `${addr}:sync`, label: `${tag} · confirm fill (syncOpen)` });
    if (V.stage === 2 || V.stage === 1) {
      if (V.stage === 2 && nowS() >= V.cycle.expiry) L.push({ key: `${addr}:settle`, label: `${tag} · Settle at expiration (settleCycle)` });
      else { L.push({ key: `${addr}:close`, label: `${tag} · ${V.cycle.k1}/${V.cycle.k2} call spread: close early (market price)` }); L.push({ key: `${addr}:syncclose`, label: `${tag} · confirm close (syncClose)` }); }
    }
    if (V.stage === 3) L.push({ key: `${addr}:syncclose`, label: `${tag} · confirm close (syncClose)` });
    L.push({ key: `${addr}:exit`, label: `${tag} · repay ${num(V.debt, 6, 4)} USDG debt → withdraw ${num(V.col, 18, 6)} ${A.sym} collateral (finalizeExit)` });
  }
  return L;
}

function nextStep(P) {
  const V = S.D?.vault, done = S.run.done;
  if (S.vault && (!V || V.broken)) { S.run.halt = 'Couldn\'t read the vault. Wait a moment, then tap Try again.'; return null; }
  if (!vaultUsable(V)) return done.has('deploy') ? null : 'deploy';
  if (done.has('open') && !done.has('sync')) return 'sync'; // even if a lagging node still shows Idle
  if (V.stage === 1) return done.has('sync') ? null : 'sync';
  if (S.run.mode === 'roll' && !done.has('open')) {
    if (V.stage === 2) {
      if (nowS() >= V.cycle.expiry) { S.run.halt = 'This position has expired. Settle it first.'; return null; }
      return done.has('close') ? 'syncclose' : 'close';
    }
    if (V.stage === 3) { if (done.has('syncclose')) { S.run.halt = 'CallPut canceled the close request (the market may have closed or the price moved). Your position is unchanged.'; return null; } return 'syncclose'; }
  }
  if (V.stage !== 0 || done.has('open')) return null;
  if (P.buy > 0n && !done.has('buy')) return 'buy';
  if (P.deposit > 0n && !done.has('deposit')) return 'deposit';
  if (P.policyFits === false && !done.has('policy')) return 'policy';
  return 'open';
}

function nextExitStep(V, done) {
  if (!V || V.broken) { S.run.halt = 'Couldn\'t read the vault. Try again in a moment.'; return null; }
  if (V.exiting) return null;
  if (V.stage === 1) { if (done.has('sync')) { S.run.halt = 'The vault didn\'t change after confirming the fill.'; return null; } return 'sync'; }
  if (V.stage === 2) {
    if (nowS() >= V.cycle.expiry) {
      if (done.has('settle')) { S.run.halt = 'The vault didn\'t change after settling.'; return null; }
      if (!V.settlePx) { S.run.halt = 'Waiting for CallPut to post the settlement price (usually a few minutes after expiration). Try again shortly.'; return null; }
      return 'settle';
    }
    return done.has('close') ? 'syncclose' : 'close';
  }
  if (V.stage === 3) { if (done.has('syncclose')) { S.run.halt = 'CallPut canceled the close request (the market may have closed). Your position is unchanged.'; return null; } return 'syncclose'; }
  if (V.col === 0n && V.debt === 0n && (V.usdg ?? 0n) === 0n && V.eth === 0n) return null;
  return done.has('exit') ? null : 'exit';
}

const STEP = {
  async deploy(P) {
    const a = ASSETS[S.asset];
    const r = await send(`Deploy ${a.name} vault`, {
      abi: VAULT_ABI, bytecode: ART.bytecode,
      args: [S.account, { morpho: K.morpho, marketId: P?.marketId ?? a.marketId, pool: a.pool, positionManager: K.pm, settleManager: K.sm, controller: K.ctrl, optionsToken: a.options, underlyingIndex: a.index, earn: K.earn }],
    }, { deploy: true, note: (rc) => `Vault ${rc.contractAddress}` });
    if (!r?.rc.contractAddress) return false;
    setVault(getAddress(r.rc.contractAddress));
    return true;
  },
  async buy(P) {
    const a = ASSETS[S.asset], V = S.D.vault;
    if (S.src === 'eth' && a.key === 'ETH') {
      return !!(await send(`Wrap ${num(P.buyEth, 18, 8)} ETH into WETH`, { address: K.weth, abi: WETH_ABI, functionName: 'deposit', value: P.buyEth }, { note: () => `WETH +${num(P.buyEth, 18, 8)}` }));
    }
    if (S.src === 'eth') {
      const path = encodePacked(['address', 'uint24', 'address', 'uint24', 'address'], [K.weth, 100, K.usdg, a.poolFee, a.token]);
      return !!(await send(`Uniswap ETH ${num(P.buyEth, 18, 6)} → ${a.sym}`, {
        address: K.router, abi: ROUTER_ABI, functionName: 'exactInput', value: P.buyEth,
        args: [{ path, recipient: S.account, amountIn: P.buyEth, amountOutMinimum: P.minOut }],
      }, { note: () => `WETH → USDG → ${a.sym} · at least ${num(P.minOut, 18, 8)} ${a.sym}` }));
    }
    if (V.allowUsdg < P.buyUsdg && !(await send('Approve USDG', { address: K.usdg, abi: ERC20, functionName: 'approve', args: [S.vault, P.buyUsdg] }))) return false;
    return !!(await send(`Uniswap ${num(P.buyUsdg, 6)} USDG → ${a.sym} · deposit into Morpho`, { address: S.vault, abi: VAULT_ABI, functionName: 'buyAndDeposit', args: [P.buyUsdg, P.minOut] }));
  },
  async deposit(P) {
    const a = ASSETS[S.asset], V = S.D.vault, amt = P.deposit;
    if (V.allowTok < amt && !(await send(`Approve ${a.sym}`, { address: a.token, abi: ERC20, functionName: 'approve', args: [S.vault, amt] }))) return false;
    return !!(await send(`Deposit ${num(amt, 18, 8)} ${a.sym} into Morpho`, { address: S.vault, abi: VAULT_ABI, functionName: 'depositStock', args: [amt] }));
  },
  async policy(P) {
    return !!(await send('Save vault limits', { address: S.vault, abi: VAULT_ABI, functionName: 'setPolicy', args: [desiredPolicy(P, S.D.vault)] }));
  },
  async open(P) {
    if (!P.ok) { S.err = P.why[0]; return false; }
    const a = ASSETS[S.asset], p = S.pick[a.key], pr = PRESETS.find((x) => x.key === S.preset);
    const r = await send(`Sell ${pr?.name ?? ''} ${a.name} ${p.k1}/${p.k2} call spread · ${num(P.collU, 6)} USDG option collateral`, {
      address: S.vault, abi: VAULT_ABI, functionName: 'openCycle', value: P.execFee,
      args: [{ shortCallId: optId(a.index, p.expiry, p.k1), longCallId: optId(a.index, p.expiry, p.k2), collateralUsdg: P.collU, minSize: parseUnits(P.minSize.toFixed(8), 18) }],
    });
    if (!r) return false;
    S.run.reqKey = r.evs.find((e) => e.eventName === 'OpenRequested')?.args.requestKey;
    addVault(S.vault, a.key, { preset: S.preset, est: { premium: P.premium, apr: P.aprNet } });
    return true;
  },
  async sync() {
    const key = S.run?.reqKey ?? S.D?.vault?.cycle?.requestKey;
    if (!key || BigInt(key) === 0n) { S.run.halt = 'Couldn\'t find the CallPut request key. Tap Check fill on the position.'; return false; }
    // Watch CallPut's own request record (not the vault stage): status 2 = executed, 1 = cancelled.
    const t0 = Date.now();
    let status = 0;
    S.busy = 'Waiting for the CallPut keeper to fill (usually a few seconds)'; render();
    while (Date.now() - t0 < 240_000) {
      try { status = Number((await S.pub.readContract({ address: K.pm, abi: PM_ABI, functionName: 'openPositionRequests', args: [key] }))[9]); } catch { /* retry */ }
      if (status !== 0) break;
      await sleep(2000);
    }
    S.busy = null;
    if (status === 0) { S.note = 'The CallPut keeper hasn\'t filled it yet. Tap Check fill on the position in a moment.'; return false; }
    await freshRefresh();
    const st = S.D?.vault?.stage;
    if (st === 0 || st === 2) return true; // already reconciled
    return !!(await send(status === 2 ? 'Confirm fill (syncOpen)' : 'Confirm cancel (syncOpen)', { address: S.vault, abi: VAULT_ABI, functionName: 'syncOpen' }, { retryRevert: 8 }));
  },
  async close() {
    const V = S.D.vault, value = S.D.fee > V.eth ? S.D.fee - V.eth : 0n;
    return !!(await send(`Close early · ${ASSETS[V.asset].name} ${V.cycle.k1}/${V.cycle.k2}`, { address: S.vault, abi: VAULT_ABI, functionName: 'closeEarly', args: [0n], value }));
  },
  async syncclose() {
    await freshRefresh();
    const key = S.D?.vault?.cycle?.requestKey;
    if (!key || BigInt(key) === 0n) { S.run.halt = 'Couldn\'t find the close request key.'; return false; }
    const t0 = Date.now();
    let status = 0;
    S.busy = 'Waiting for the CallPut keeper to close (usually a few seconds)'; render();
    while (Date.now() - t0 < 240_000) {
      try { status = Number((await S.pub.readContract({ address: K.pm, abi: PM_ABI, functionName: 'closePositionRequests', args: [key] }))[9]); } catch { /* retry */ }
      if (status !== 0) break;
      await sleep(2000);
    }
    S.busy = null;
    if (status === 0) { S.note = 'The CallPut keeper hasn\'t closed it yet. Tap Confirm close on the position in a moment.'; return false; }
    const r = await send(status === 2 ? 'Confirm close (syncClose)' : 'Confirm canceled close (syncClose)', { address: S.vault, abi: VAULT_ABI, functionName: 'syncClose' }, { retryRevert: 8 });
    if (!r) return false;
    if (status === 1) { S.run.halt = 'CallPut canceled the close request (the market may have closed or the price moved). Your position is unchanged.'; return false; }
    return true;
  },
  async settle() {
    return !!(await send('Settle at expiration (settleCycle)', { address: S.vault, abi: VAULT_ABI, functionName: 'settleCycle' }, { retryRevert: 4 }));
  },
  async exit() {
    let V = S.D.vault;
    const topUp = exitTopUp(V);
    if (S.batch && topUp > 0n) {
      // One approval for the USDG top-up swap (if needed), the USDG approval and repay-and-withdraw.
      const calls = [];
      if ((S.D.usdg ?? 0n) < topUp) {
        const needU = topUp - (S.D.usdg ?? 0n), ethIn = ((needU * 110n) / 100n * E36) / S.D.ethPrice + 1n;
        if (S.D.eth < ethIn + parseEther('0.00005')) { S.err = `You need ${num(needU, 6)} more USDG to repay the debt, and your wallet doesn't have enough ETH to buy it.`; return false; }
        calls.push({ address: K.router, abi: ROUTER_ABI, functionName: 'exactInputSingle', value: ethIn,
          args: [{ tokenIn: K.weth, tokenOut: K.usdg, fee: 100, recipient: S.account, amountIn: ethIn, amountOutMinimum: needU, sqrtPriceLimitX96: 0n }] });
      }
      if (V.allowUsdg < topUp) calls.push({ address: K.usdg, abi: ERC20, functionName: 'approve', args: [S.vault, topUp] });
      calls.push({ address: S.vault, abi: VAULT_ABI, functionName: 'finalizeExit', args: [topUp] });
      if (calls.length > 1) {
        const r = await sendBatch('One approval: repay and withdraw', calls);
        if (!r?.unsupported) return !!r;
        S.batch = null; // wallet refused batching; continue one call at a time
      }
    }
    if (topUp > 0n) {
      if ((S.D.usdg ?? 0n) < topUp) {
        // ETH-only users: buy the small USDG gap (interest + CallPut fees) on Uniswap first.
        const needU = topUp - (S.D.usdg ?? 0n), ethIn = ((needU * 110n) / 100n * E36) / S.D.ethPrice + 1n;
        if (S.D.eth < ethIn + parseEther('0.00005')) { S.err = `You need ${num(needU, 6)} more USDG to repay the debt, and your wallet doesn't have enough ETH to buy it.`; return false; }
        const ok = await send(`Uniswap ${num(ethIn, 18, 8)} ETH → USDG (debt shortfall)`, {
          address: K.router, abi: ROUTER_ABI, functionName: 'exactInputSingle', value: ethIn,
          args: [{ tokenIn: K.weth, tokenOut: K.usdg, fee: 100, recipient: S.account, amountIn: ethIn, amountOutMinimum: needU, sqrtPriceLimitX96: 0n }],
        });
        if (!ok) return false;
        V = S.D.vault;
      }
      if (V.allowUsdg < topUp && !(await send('Approve USDG (debt shortfall)', { address: K.usdg, abi: ERC20, functionName: 'approve', args: [S.vault, topUp] }))) return false;
    }
    return !!(await send(`Close out: repay debt, withdraw collateral (finalizeExit)`, { address: S.vault, abi: VAULT_ABI, functionName: 'finalizeExit', args: [topUp] }));
  },
};

// Every remaining buy/deposit/limits/open call, in order, for one wallet_sendCalls. Amounts are fixed up front:
// the ETH→stock swap is exact-output (unused ETH refunded), so the deposit and option size are known.
function batchCalls(P) {
  const a = ASSETS[S.asset], V = S.D.vault, p = S.pick[a.key], done = S.run.done, calls = [], keys = [];
  if (P.buy > 0n && !done.has('buy')) {
    keys.push('buy');
    if (S.src === 'eth' && a.key === 'ETH') calls.push({ address: K.weth, abi: WETH_ABI, functionName: 'deposit', value: P.buyEth });
    else if (S.src === 'eth') {
      const path = encodePacked(['address', 'uint24', 'address', 'uint24', 'address'], [a.token, a.poolFee, K.usdg, 100, K.weth]);
      const swap = encodeFunctionData({ abi: ROUTER_ABI, functionName: 'exactOutput', args: [{ path, recipient: S.account, amountOut: P.buy, amountInMaximum: P.buyEthMax }] });
      calls.push({ address: K.router, abi: ROUTER_ABI, functionName: 'multicall', args: [[swap, encodeFunctionData({ abi: ROUTER_ABI, functionName: 'refundETH' })]], value: P.buyEthMax });
    } else {
      if (V.allowUsdg < P.buyUsdg) calls.push({ address: K.usdg, abi: ERC20, functionName: 'approve', args: [S.vault, P.buyUsdg] });
      calls.push({ address: S.vault, abi: VAULT_ABI, functionName: 'buyAndDeposit', args: [P.buyUsdg, P.minOut] });
    }
  }
  if (P.deposit > 0n && !done.has('deposit')) {
    keys.push('deposit');
    if (V.allowTok < P.deposit) calls.push({ address: a.token, abi: ERC20, functionName: 'approve', args: [S.vault, P.deposit] });
    calls.push({ address: S.vault, abi: VAULT_ABI, functionName: 'depositStock', args: [P.deposit] });
  }
  if (P.policyFits === false && !done.has('policy')) { keys.push('policy'); calls.push({ address: S.vault, abi: VAULT_ABI, functionName: 'setPolicy', args: [desiredPolicy(P, V)] }); }
  keys.push('open');
  calls.push({ address: S.vault, abi: VAULT_ABI, functionName: 'openCycle', value: P.execFee,
    args: [{ shortCallId: optId(a.index, p.expiry, p.k1), longCallId: optId(a.index, p.expiry, p.k2), collateralUsdg: P.collU, minSize: parseUnits(P.minSize.toFixed(8), 18) }] });
  return { keys, calls };
}

const isRejected = (e) => e?.code === 4001 || !!e?.walk?.((x) => x instanceof UserRejectedRequestError || x?.code === 4001);
const batchUnsupported = (e) => {
  const code = e?.code ?? e?.cause?.code ?? e?.walk?.((x) => x?.code)?.code;
  return [4200, -32601, 5700, 5710, 5720, 5750].includes(code) || /wallet_sendCalls|not supported|unsupported|does not exist|not found/i.test(e?.shortMessage ?? e?.message ?? '');
};

async function sendBatch(label, calls) {
  if (S.busy) return null;
  S.err = null; S.busy = `${label} · approve in your wallet`; render();
  let out = null;
  try {
    await ensureChain();
    const data = calls.map((c) => ({ to: c.address, data: encodeFunctionData({ abi: c.abi, functionName: c.functionName, args: c.args ?? [] }), value: c.value ?? 0n }));
    let id;
    try { ({ id } = await S.wal.sendCalls({ account: S.account, calls: data, forceAtomic: true })); } catch (e) {
      if (!isRejected(e) && batchUnsupported(e)) { S.busy = null; return { unsupported: true }; }
      throw e;
    }
    const entry = { t: Date.now(), label, hash: '', status: 'pending', asset: S.asset };
    S.log.unshift(entry); saveLog();
    S.busy = `${label} · waiting for the block`; render();
    const st = await S.wal.waitForCallsStatus({ id, timeout: 300_000, pollingInterval: 1500, throwOnFailure: false });
    const rcs = st.receipts ?? [];
    for (const rc of rcs) if (rc.blockNumber && (!S.minBlock || rc.blockNumber > S.minBlock)) S.minBlock = rc.blockNumber;
    S.lastWrite = Date.now();
    entry.hash = rcs[rcs.length - 1]?.transactionHash ?? '';
    entry.status = st.status === 'success' ? 'ok' : 'fail';
    const evs = rcs.flatMap((rc) => decodeVault(rc));
    entry.note = summarize(evs);
    saveLog();
    if (st.status !== 'success') throw new Error('The batch reverted, so none of its steps went through.');
    out = { evs };
  } catch (e) {
    S.err = `${label}: ${explain(e)}`;
  }
  S.busy = null;
  await freshRefresh();
  return out;
}

async function runSteps(stepsFor) {
  try { await stepsFor(); } catch (e) { S.err = explain(e); S.run.failed = S.run.cur ?? 'open'; }
  // Stay "running" until the final read lands, so no other action can start (or clear the run) meanwhile.
  const run = S.run;
  run.cur = null; S.busy = null;
  await freshRefresh();
  run.active = false;
}

async function runStart(mode = 'open') {
  if (running() || S.busy) return;
  S.err = null; S.note = null;
  const P0 = plan();
  if (!P0.ok) { S.err = P0.why[0]; render(); return; }
  S.run = { active: true, mode, done: new Set(), doneAll: new Set(), cur: null, failed: null, steps: stepList(P0) };
  render();
  await runSteps(async () => {
    for (let i = 0; i < 14; i++) {
      if (!(await freshRefresh())) S.run.halt = 'The chain hasn\'t caught up yet. Wait a moment, then tap Try again.';
      const P = plan();
      const key = S.run.halt ? null : nextStep(P);
      if (S.run.halt) { S.err = S.run.halt; S.run.failed = S.run.cur ?? 'open'; return; }
      if (!key) return;
      if (P.batch && BATCH_KEYS.includes(key)) {
        if (!P.ok) { S.err = P.why[0]; S.run.failed = key; return; }
        const b = batchCalls(P);
        S.run.cur = 'batch'; S.run.batchKeys = b.keys; render();
        const r = await sendBatch('One approval: buy, deposit, sell', b.calls);
        S.run.batchKeys = null;
        if (r?.unsupported) { S.batch = null; S.note = 'Your wallet can\'t batch calls on this network, so each step needs its own approval.'; continue; }
        if (!r) { S.run.failed = b.keys[b.keys.length - 1]; return; }
        for (const k of b.keys) { S.run.done.add(k); S.run.doneAll.add(k); }
        S.run.reqKey = r.evs.find((e) => e.eventName === 'OpenRequested')?.args.requestKey;
        addVault(S.vault, ASSETS[S.asset].key, { preset: S.preset, est: { premium: P.premium, apr: P.aprNet } });
        continue;
      }
      S.run.cur = key; render();
      if (!(await STEP[key](P))) { S.run.failed = key; if (S.run.halt) S.err = S.run.halt; return; }
      S.run.done.add(key); S.run.doneAll.add(key);
    }
  });
  const run = S.run, V = S.D?.vault;
  if (!run.failed && V && !V.broken) {
    if (V.stage === 2) S.note = `Position opened. It expires ${fmtDate(V.cycle.expiry)}. Manage it under Positions below.`;
    else if (V.stage === 0 && run.done.has('sync')) S.note = 'CallPut canceled the order, so the USDG collateral went back to the vault. Tap Try again to place it again.';
  }
  render();
}

async function runExit(addrs) {
  if (running() || S.busy) return;
  S.err = null; S.note = null;
  S.run = { active: true, mode: 'exit', done: new Set(), doneAll: new Set(), cur: null, failed: null, steps: exitSteps(addrs) };
  render();
  await runSteps(async () => {
    for (const addr of addrs) {
      focus(addr);
      S.run.done = new Set();
      for (let i = 0; i < 10; i++) {
        if (!(await freshRefresh())) S.run.halt = 'The chain hasn\'t caught up yet. Try again in a moment.';
        const key = S.run.halt ? null : nextExitStep(S.D?.vaults?.[addr], S.run.done);
        if (S.run.halt) { S.err = S.run.halt; S.run.failed = S.run.cur ?? `${addr}:exit`; return; }
        if (!key) break;
        S.run.cur = `${addr}:${key}`; render();
        if (!(await STEP[key]())) { S.run.failed = S.run.cur; if (S.run.halt) S.err = S.run.halt; return; }
        S.run.done.add(key); S.run.doneAll.add(`${addr}:${key}`);
      }
    }
  });
  if (!S.run.failed) S.note = 'Done. Your collateral and leftover USDG and ETH are back in your wallet.';
  render();
}

// Debt is rounded up and interest accrues every block: allow a small margin above the shortfall.
function exitTopUp(V) {
  if (V.debt === 0n) return 0n;
  const need = V.debt + 1_000n > (V.usdg ?? 0n) ? V.debt + 1_000n - (V.usdg ?? 0n) : 0n;
  return need > 0n ? need + V.debt / 1000n : 0n;
}

// ------------------------------------------------------------------ positions
function positionsList() {
  const D = S.D;
  if (!D?.wallet) return [];
  return S.vaults.map((e) => D.vaults[e.a]).filter((V) => vaultMine(V) && !V.exiting && (V.stage !== 0 || V.col > 0n || V.debt > 0n));
}
const colYield = (V, m) => (V.parks && S.earnApy && m.colValue ? ((Number(V.parked) / 1e6) * S.earnApy) / m.colValue : 0);
function posMetrics(V) {
  const spot = S.D?.spots?.[V.asset], c = V.cycle;
  const tokens = Number(V.col) / 1e18, colValue = spot ? tokens * spot : null, debt = Number(V.debt) / 1e6;
  const m = { tokens, colValue, debt, rate: vaultRate(V), hf: debt > 0 && colValue != null ? (colValue * V.lltv) / debt : Infinity };
  const opened = V.openReq?.openedAt || V.req?.openedAt || null;
  if (V.stage >= 1 && c.k1) {
    const size = V.stage === 1 ? Number(V.req?.sizeOut ?? 0n) / 1e18 : Number(c.size) / 1e18;
    const prem = V.stage === 1 ? Number(V.req?.amountOut ?? 0n) / 1e6 : Number(c.premium) / 1e6;
    const past = nowS() >= c.expiry;
    const unit = past && V.settlePx ? Math.min(Math.max(V.settlePx - c.k1, 0), c.k2 - c.k1) : spot ? spreadQuote(V.asset, spot, c.k1, c.k2, c.expiry).value : null;
    const interest = V.debt > c.debtAtOpen ? Number(V.debt - c.debtAtOpen) / 1e6 : 0;
    const days = opened ? Math.max((c.expiry - opened) / 86400, 1 / 24) : null;
    Object.assign(m, { size, prem, unit, liab: unit != null ? size * unit : null, interest, optPnl: unit != null ? prem - size * unit : null, apr: days && colValue ? (prem / colValue) * 365 / days : null });
  }
  return m;
}

const running = () => !!(S.run?.active);
const lockEdit = () => running() || S.review || !!S.busy;
const toTicket = () => { try { $('ticket').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* ignore */ } };
const ACT = {
  connect: (el) => connect(el.dataset.id),
  sumx: () => { S.sumx = !S.sumx; ls.set('siv:sumx', S.sumx); render(); },
  mbgo: () => {
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (!(S.account && S.chainOk)) {
      $('ticket').scrollIntoView({ behavior, block: 'start' });
      const b = document.querySelector('#tconn [data-act=connect], .wl [data-act=connect]'); if (b && !b.disabled) b.click();
      return;
    }
    if (!S.review && !$('do-start').disabled) ACT.start();
    // Land on the ticket's own button (review steps sit just above it), so the bar can step aside.
    requestAnimationFrame(() => document.querySelector('#ticket .cta').scrollIntoView({ behavior, block: 'center' }));
  },
  disconnect: () => disconnect(),
  chain: guard(async () => { await ensureChain(); await refresh(); discover(true); loadHist(true); }),
  rescan: () => discover(true),
  guide: () => { nudgeOff(); openGuide(guideData(), S.asset); },
  nudgeoff: () => nudgeOff(),
  faqall: () => { const ds = [...document.querySelectorAll('#faq details')], open = ds.some((d) => !d.open); ds.forEach((d) => { d.open = open; }); faqSync(); },
  guideclose: () => closeGuide(),
  pexp: (el) => { const a = el.dataset.a; if (S.pexp.has(a)) S.pexp.delete(a); else S.pexp.add(a); render(); },
  asset: (el) => {
    if (S.asset === el.dataset.k || running()) return;
    S.asset = el.dataset.k; ls.set('siv:asset', S.asset);
    Object.assign(S, { D: null, err: null, note: null, run: null, review: false, mode: 'new', vault: null, nTouched: false });
    refresh().then(() => { discover(); loadHist(); });
  },
  preset: (el) => { if (lockEdit()) return; S.preset = el.dataset.v; ls.set('siv:preset', S.preset); autoPick(); S.run = null; render(); },
  exp: (el) => { if (lockEdit()) return; autoPick(Number(el.dataset.e)); S.run = null; render(); },
  src: (el) => { if (lockEdit()) return; S.src = el.dataset.v; ls.set('siv:src', S.src); S.run = null; render(); },
  nmax: () => {
    if (lockEdit() || !S.D?.wallet || S.mode !== 'new') return;
    const V = S.D.vault, col = vaultUsable(V) ? V.col : 0n;
    $('in-n').value = fmtTok(col + S.D.token); S.nTouched = true; S.run = null; render();
  },
  start: () => {
    if (!S.review) { S.review = true; S.run = null; S.err = null; S.note = null; render(); return; }
    if (S.run && !S.run.active && !S.run.failed) { Object.assign(S, { review: false, run: null, mode: 'new', nTouched: false }); S.vault = S.D?.wallet ? chooseTarget(S.D) : null; if (S.D) S.D.vault = S.vault ? S.D.vaults[S.vault] ?? null : null; render(); refresh(); return; }
    if (S.mode === 'exit') runExit(S.exitTargets ?? []); else runStart(S.mode === 'roll' ? 'roll' : 'open');
  },
  edit: () => { if (running()) return; S.review = false; S.run = null; render(); },
  cancelmode: () => { if (running()) return; Object.assign(S, { mode: 'new', review: false, run: null, nTouched: false, vault: null, err: null }); refresh(); },
  ptab: (el) => { S.ptab = el.dataset.v; render(); },
  rsync: (el) => { focus(el.dataset.a); ACT.syncopen(); },
  rsettle: (el) => { focus(el.dataset.a); ACT.settle(); },
  rsyncclose: (el) => { focus(el.dataset.a); ACT.syncclose(); },
  rroll: (el) => {
    if (running()) return;
    focus(el.dataset.a);
    Object.assign(S, { mode: 'roll', review: false, run: null, err: null, note: null, nTouched: false });
    autoPick(); render(); toTicket(); refresh();
  },
  rexit: (el) => {
    if (running()) return;
    focus(el.dataset.a);
    Object.assign(S, { mode: 'exit', exitTargets: [el.dataset.a], review: true, run: null, err: null, note: null });
    render(); toTicket();
  },
  exitall: () => {
    if (running()) return;
    const L = positionsList().map((V) => V.address);
    if (!L.length) return;
    Object.assign(S, { mode: 'exit', exitTargets: L, review: true, run: null, err: null, note: null });
    render(); toTicket();
  },
  load: guard(async () => {
    const s = $('in-load').value.trim();
    if (!isAddress(s)) throw new Error('That isn\'t a valid address.');
    if (!S.account) throw new Error('Connect your wallet first.');
    addVault(s, S.asset); $('in-load').value = '';
    await refresh();
    const V = S.D?.vaults?.[getAddress(s)];
    if (V?.broken) S.note = 'Couldn\'t read a vault at this address. Check that it\'s a vault address.';
    else if (V && !V.ownerOk) S.note = `This vault belongs to ${short(V.owner)}. Connect that wallet to manage it.`;
    render();
  }),
  syncopen: guard(() => send('Confirm fill (syncOpen)', { address: S.vault, abi: VAULT_ABI, functionName: 'syncOpen' }, { retryRevert: 8 })),
  syncclose: guard(() => send('Confirm close (syncClose)', { address: S.vault, abi: VAULT_ABI, functionName: 'syncClose' }, { retryRevert: 8 })),
  settle: guard(async () => {
    const r = await send('Settle at expiration (settleCycle)', { address: S.vault, abi: VAULT_ABI, functionName: 'settleCycle' }, { retryRevert: 4 });
    if (r) { S.note = 'Settled. The net profit bought more of the same asset and went into your collateral. Tap Sell calls to start the next round.'; render(); }
  }),
};

// ------------------------------------------------------------------ render
const set = (id, t) => { const el = $(id); if (el && el.textContent !== t) el.textContent = t; };
const html = (id, h) => { const el = $(id); if (el && el.__h !== h) { el.innerHTML = h; el.__h = h; } };
const show = (id, on) => { const el = $(id); if (el) el.hidden = !on; };
const dis = (id, off) => { const el = $(id); if (el) el.disabled = !!off; };
const press = (sel, val) => document.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(val))));

function render() {
  try { renderAll(); } catch (e) { console.error(e); }
  nameTips();
  if (guideWantsLive()) { const g = guideData(); if (g) openGuide(g, S.asset, true); } // the guide opened on its snapshot; swap in live numbers once
}
// Every "?" note is a button for assistive tech, named after the label it explains.
function nameTips() {
  for (const el of document.querySelectorAll('.tip:not([role])')) {
    const host = el.closest('dt, th, label, .beq, .bx, .lbl2, .sh span, span, div') ?? el.parentElement;
    const name = (host?.textContent ?? '').replace(/\?/g, '').replace(/\s+/g, ' ').trim().slice(0, 48);
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', name ? `About ${name}` : 'More info');
  }
}

function renderAll() {
  const a = ASSETS[S.asset], D = S.D && S.D.asset === a.key ? S.D : null, on = !!(S.account && S.chainOk);
  const ready = on && !S.busy && !running();
  renderConn();
  for (const k of Object.keys(ASSETS)) $(`as-${k}`).setAttribute('aria-pressed', String(S.asset === k));
  document.querySelectorAll('[data-sym]').forEach((el) => { el.textContent = a.sym; });
  if ($('a-icon').dataset.k !== a.key || !$('a-icon').querySelector('img')) { $('a-icon').dataset.k = a.key; html('a-icon', assetMark(a.key, 'hero')); }
  if ($('tok-i').dataset.k !== a.key || !$('tok-i').querySelector('img')) { $('tok-i').dataset.k = a.key; html('tok-i', assetMark(a.key, 'small')); }
  set('h-name', `${a.name} Yield Booster`);
  set('m-trade', D?.trading == null ? '–' : D.trading ? 'Open' : 'Paused');
  $('m-trade').dataset.ok = D?.trading == null ? '' : String(D.trading);
  const V0 = D?.vault, best0 = marketChoice(a.key)?.best;
  const r0 = vaultUsable(V0) ? vaultRate(V0) : best0?.apr ?? D?.borrowApr;
  set('m-rate', r0 != null ? `${(r0 * 100).toFixed(2)}% APR` : '–');
  set('m-fee', D?.fee != null ? `${num(D.fee, 18, 6)} ETH` : '–');
  show('banner', D?.trading === false);
  set('banner-b', 'CallPut orders paused');
  const mk = a.stock ? usMarket() : null;
  const mkShut = !!mk && !mk.open;
  show('mktband', mkShut); show('mkchip', mkShut);
  if (mkShut) {
    const opens = mk.next ? fmtExpZ(Math.floor(mk.next / 1000)) : '';
    set('mktband-t', opens ? `Opens ${opens}` : '');
    set('mkchip-t', opens ? `· opens ${opens.replace(/ UTC$/, '')}` : '');
    const note = `The US stock market is closed right now, so CallPut quotes for stock tokens can be wider and the APR lower.${opens ? ` Regular trading opens ${opens}.` : ''}`;
    $('mkchip').dataset.tip = note; $('mkchip').setAttribute('aria-label', `US market closed. ${opens ? `Opens ${opens}.` : ''}`);
  }
  set('banner-t', 'Option orders and early closes for this asset won\'t fill right now. You can still check positions and settle at expiration.');
  $('ack').checked = !!S.ack;
  show('busy', !!S.busy); set('busy-t', S.busy || '');
  show('err', !!(S.err || S.readErr)); set('err-t', S.err || S.readErr || '');
  show('note', !!S.note && !S.err); set('note-t', S.note || '');
  renderHeader(a, D);
  syncInput(a, D);
  renderStrategies(a, D);
  renderBoost(a, D);
  renderChart(a, D);
  renderTicket(a, D, on, ready);
  renderPositions(ready);
  renderHistory();
  tick();
}

function renderHeader(a, D) {
  const pts = S.hist[a.key]?.pts ?? [], now = nowS();
  const day = pts.filter((q) => q[0] >= now - 86400), sel = day.length >= 3 ? day : pts.slice(-36);
  const last = sel.length ? sel[sel.length - 1][1] : D?.spot;
  set('px', last != null ? `$${money(last)}` : '–');
  if (sel.length >= 2) {
    const d = last - sel[0][1], ys = sel.map((q) => q[1]), lo = Math.min(...ys), hi = Math.max(...ys), t0 = sel[0][0], t1 = sel[sel.length - 1][0];
    set('chg', `${d >= 0 ? '+' : '−'}${((Math.abs(d) / sel[0][1]) * 100).toFixed(2)}% 24h`);
    $('chg').dataset.d = d >= 0 ? 'up' : 'down';
    const path = sel.map((q, i) => `${i ? 'L' : 'M'}${(((q[0] - t0) / (t1 - t0 || 1)) * 118 + 1).toFixed(1)},${(36 - ((q[1] - lo) / (hi - lo || 1)) * 34).toFixed(1)}`).join('');
    html('spark', `<path d="${path}" fill="none" stroke="${d >= 0 ? '#00c805' : '#ff5000'}" stroke-width="1.6" stroke-linejoin="round"/>`);
  } else { set('chg', ''); html('spark', ''); }
}

function syncInput(a, D) {
  const inN = $('in-n'), V = D?.vault, focused = document.activeElement === inN;
  if (S.mode === 'roll' && V) { const v = fmtTok(V.col); if (inN.value !== v) inN.value = v; }
  else if (focused) return; // never rewrite the amount while the user is in the box
  else if (D?.wallet && !S.nTouched && !running()) { const sug = fmtTok(suggestN()); if (inN.value !== sug) inN.value = sug; }
  else if (!D?.wallet && !S.nTouched && !inN.value) inN.value = a.key === 'ETH' ? '0.001' : '0.01';
}

function rowTokens() {
  const P = plan();
  if (P.colAfter && P.colAfter > 0n) return Number(P.colAfter) / 1e18;
  const n = Number($('in-n').value);
  return n > 0 ? n : 1;
}

function renderStrategies(a, D) {
  if (S.chains[a.key]?.list?.length && !S.pick[a.key]) autoPick(undefined, a.key);
  const ch = S.chains[a.key], p = S.pick[a.key], lock = lockEdit();
  let msg = '';
  if (!reader()) msg = '<span class="hint">Connect a wallet to load CallPut expirations from the chain.</span>';
  else if (!ch || ch.loading) msg = '<span class="hint">Loading listings…</span>';
  else if (ch.error) msg = '<button class="txt" data-act="rescan">Reload listings</button>';
  else if (!ch.list.length) msg = '<span class="hint">No expirations are open for orders right now.</span>';
  html('exp-msg', msg);
  set('exp-tz', ch?.list?.length ? `Times in ${tzOf(ch.list[0].expiry)}` : '');
  html('exp-list', ch?.list?.length ? ch.list.map((x) => `<button class="chip" data-act="exp" data-e="${x.expiry}" aria-pressed="${!!p && x.expiry === p.expiry}" ${lock ? 'disabled' : ''}>${esc(fmtExp(x.expiry))}</button>`).join('') : '');
  const spot = D?.spot ?? S.D?.spots?.[a.key] ?? ch?.spot;
  if (!p || !spot || !ch?.list?.length) {
    html('strat-rows', `<div class="empty"><b>Getting strategies ready</b>${reader() ? 'Loading CallPut strikes.' : 'Connect a wallet to build three strategies from the listed strikes.'}</div>`);
    set('snap-note', '');
    return;
  }
  const ex = ch.list.find((x) => x.expiry === p.expiry) ?? ch.list[0];
  const pairs = dedupePairs(strategyPairs(ex.strikes, spot));
  const colTok = rowTokens(), stockValue = colTok * spot;
  html('strat-rows', pairs.map((pr) => {
    const m = pairMetrics(a.key, pr, ex.expiry, colTok, spot);
    return `<button class="sr" data-act="preset" data-v="${pr.key}" aria-pressed="${pr.k1 === p.k1 && pr.k2 === p.k2}" ${lock ? 'disabled' : ''}>
      <span class="nm"><b>${pr.name}</b><small>${esc(pr.sub)}</small></span>
      <span class="k"><b class="tn"><span class="sc">Sell ${pr.k1.toLocaleString('en-US')}</span> / <span class="bc">Buy ${pr.k2.toLocaleString('en-US')}</span></b><small>+${(pr.distReal * 100).toFixed(1)}% from now · ${pr.k2 - pr.k1} wide${pr.capped ? ' · highest listed' : ''}</small></span>
      <span class="v" data-l="Est. premium">${fmtN(m.premium)} USDG</span>
      <span class="v apr" data-l="Est. max APR">${aprTxt(m.aprNet)}</span>
      <span class="v loss" data-l="Max loss">${fmtN(m.maxLoss)} USDG<small>${((m.maxLoss / stockValue) * 100).toFixed(1)}% of stock value</small></span>
      <span class="v" data-l="Chance above Sell">${Math.round(m.pItm * 100)}%</span>
    </button>`;
  }).join(''));
  const hidden = PRESETS.length - pairs.length;
  html('snap-note', `Shown for ${fmtN(colTok, 6)} ${esc(a.name)} of collateral. Estimates use CallPut's volatility snapshot from ${esc(snapTime())}. The actual premium is set when your order fills.${hidden ? ` Strategies with the same strikes are shown once.` : ''} <button class="txt" data-act="guide">New to this? Read the guide</button>`);
}

// The headline numbers: what holding the stock earns on its own, what the selected strategy adds, and where
// that extra APR comes from. Every part is annualized against the collateral's value for the selected expiration.
const BOOST_TIPS = {
  hold: 'A stock token in your wallet doesn\'t pay interest. Price moves are yours either way, with or without this strategy.',
  opt: 'Premium from selling the call spread, as a yearly rate on your collateral value. You keep all of it if the price ends below the Sell Call.',
  fee: 'CallPut\'s trading fee, about 0.03% of the stock price per call spread.',
  dep: 'Morpho Blue pays nothing on stock collateral in any market. What earns here is the vault\'s idle USDG: the borrow buffer and the premium until the option settles. The vault parks it in steakUSDG, a Morpho USDG vault, and takes it back out whenever a step needs it. Shown as a yearly rate on your collateral value.',
  borrow: 'Interest on the USDG the vault borrows from Morpho to back the option. Shown as a yearly rate on your collateral value.',
  tot: 'Option premium − CallPut fee + deposit interest − USDG borrow cost. The same Est. max APR as in the strategy table and your order.',
};
function renderBoost(a, D) {
  const ch = S.chains[a.key], p = S.pick[a.key], spot = D?.spot ?? S.D?.spots?.[a.key] ?? ch?.spot;
  const ex = ch?.list?.find((x) => x.expiry === p?.expiry);
  const tip = (k, now = '') => `<i class="tip" tabindex="0" data-tip="${esc(BOOST_TIPS[k] + now)}">?</i>`;
  if (!p?.k1 || !spot || !ex) {
    html('boost', `<div class="empty2"><b>Your yield boost</b> ${reader() ? 'Working out the numbers for this strategy…' : 'Connect a wallet to see how much this strategy adds to holding the stock.'}</div>`);
    return;
  }
  const colTok = rowTokens(), mt = pairMetrics(a.key, p, p.expiry, colTok, spot), colValue = colTok * spot;
  const ann = (v) => (colValue > 0 ? (v / colValue) * 365 / mt.days : 0);
  const opt = ann(mt.premium), fee = ann(mt.fee), dep = ann(mt.earnInt), borrow = ann(mt.interest), extra = opt - fee + dep - borrow;
  const rate = mt.rate, debtShare = (mt.W * 1.1) / spot;
  const f = (r, sign) => { const v = Math.abs(r * 100); const txt = `${v.toFixed(v >= 100 ? 0 : 2)}%`; return v < 0.005 ? '<b class="zero">0.00%</b>' : `<b class="${sign > 0 ? 'pos' : 'neg'}">${sign > 0 ? '+' : '−'}${txt}</b>`; };
  // One compact strip so the price chart below fits on the first screen; the USDG amounts behind each rate are in its "?" note.
  html('boost', `<div class="bst">
      <div class="bst-apr"><span>Your yield boost · est. max APR${tip('tot', ` Shown for ${fmtN(colTok, 6)} ${a.sym}, if the price ends below the Sell Call and you keep the full premium.`)}</span><b>${extra < 0 ? '−' : '+'}${Math.abs(extra * 100).toFixed(1)}%</b><em>Holding ${esc(a.sym)} alone: 0.00% a year${tip('hold')}</em></div>
      <dl class="bst-eq">
        <div><dt>Option premium${tip('opt', ` Now ${fmtN(mt.premium)} USDG.`)}</dt><dd>${f(opt, 1)}</dd></div>
        <div><dt>CallPut fee${tip('fee', ` Now ${fmtN(mt.fee)} USDG.`)}</dt><dd>${f(fee, -1)}</dd></div>
        <div><dt>Deposit interest${tip('dep', mt.apy > 0 ? ` Now ${(mt.apy * 100).toFixed(2)}% APY in steakUSDG.` : ' This vault doesn\'t park idle USDG, so this order earns 0% here.')}</dt><dd>${f(dep, 1)}</dd></div>
        <div><dt>USDG borrow cost${tip('borrow', ` Now ${(rate * 100).toFixed(2)}% APR on a loan worth ${(debtShare * 100).toFixed(1)}% of the collateral.`)}</dt><dd>${f(borrow, -1)}</dd></div>
      </dl>
    </div>`);
}

let tvApi = null, tvSig = '', tvHover = false;
function renderChart(a, D) {
  if (!tvApi && $('tv')) {
    try { tvApi = createPriceChart({ el: $('tv'), overlay: $('tv-ov'), fmtPrice: (v) => money(v), onHover: chartHover }); } catch (e) { console.error(e); }
  }
  set('tv-sym', `${a.name} / USD`);
  const h = S.hist[a.key], p = S.pick[a.key], candles = dailyCandles(h?.pts ?? []);
  const ks = (v) => (v ? `<b>${v.toLocaleString('en-US')}</b>` : '');
  html('tv-leg', `<span><i style="border-color:#2962ff"></i>Sell Call${ks(p?.k1)}</span><span><i style="border-color:#ff9800"></i>Buy Call${ks(p?.k2)}</span>`
    + (p?.k1 ? `<span class="z" data-tip="From today to expiration. If the price ends between the two strikes, you give up the gain above the Sell Call. Above the Buy Call, what you give up stops at the spread width."><i class="zb"></i>Upside given up</span><span class="z" data-tip="If the price ends below the Sell Call, you keep the whole premium."><i class="zg"></i>Premium kept</span>` : ''));
  const empty = candles.length < 2 || !tvApi;
  show('tv-empty', empty);
  set('tv-empty', !reader() ? 'Connect a wallet to load the price chart.' : h?.error && !candles.length ? 'Couldn\'t load price history.' : 'Loading price history…');
  if (empty) { if (tvSig && tvApi) { tvApi.clear(); tvSig = ''; } return; }
  const last = candles[candles.length - 1];
  const sig = [a.key, candles.length, last.time, last.close, p?.k1, p?.k2, p?.expiry].join('|');
  if (sig !== tvSig) { tvSig = sig; tvApi.setData(candles, { k1: p?.k1, k2: p?.k2, expiry: p?.expiry, symbol: a.name }); }
  if (!tvHover) ohlc(last);
}

function ohlc(b) {
  if (!b) { html('tv-ohlc', ''); return; }
  const c = b.close >= b.open ? 'u' : 'd', f = (v) => money(v);
  html('tv-ohlc', `<span>O<em class="${c}"> ${f(b.open)}</em></span><span>H<em class="${c}"> ${f(b.high)}</em></span><span>L<em class="${c}"> ${f(b.low)}</em></span><span>C<em class="${c}"> ${f(b.close)}</em></span>`);
}

function chartHover(price, bar, fx) {
  const a = ASSETS[S.asset], card = $('tv-card');
  if (price == null) { tvHover = false; card.hidden = true; const c = dailyCandles(S.hist[a.key]?.pts ?? []); ohlc(c[c.length - 1]); return; }
  tvHover = true;
  if (bar) ohlc(bar);
  const p = S.pick[a.key], spot = S.D?.spots?.[a.key] ?? S.chains[a.key]?.spot, sp = strategyParams(a.key, p, spot);
  if (!sp || !(price > 0)) { card.hidden = true; return; }
  const rs = price / sp.S0 - 1, rt = stratReturn(sp, price), d = rt - rs, mx = Math.max(Math.abs(rs), Math.abs(rt), 0.005);
  const bar_ = (r) => `<div class="bar"><i style="${r >= 0 ? 'left:50%' : `left:${(50 - (Math.abs(r) / mx) * 50).toFixed(1)}%`};width:${((Math.abs(r) / mx) * 50).toFixed(1)}%;background:${r >= 0 ? '#00c805' : '#ff5000'}"></i></div>`;
  const zone = price < sp.K1 ? 'Below the Sell Call: you keep the whole premium.' : price < sp.K2 ? 'Between the strikes: you start giving up the gain above the Sell Call.' : 'Above the Buy Call: what you give up stops at the spread width.';
  const col = (r) => (r >= 0 ? '#00c805' : '#ff5000');
  card.innerHTML = `<h5>If it ends at $${money(price)}<small>${rs >= 0 ? '+' : '−'}${Math.abs(rs * 100).toFixed(2)}% from now</small></h5>
    <div class="r"><span>Stock only</span><b style="color:${col(rs)}">${rs >= 0 ? '+' : '−'}${Math.abs(rs * 100).toFixed(2)}%</b></div>${bar_(rs)}
    <div class="r"><span>This strategy (stock + option)</span><b style="color:${col(rt)}">${rt >= 0 ? '+' : '−'}${Math.abs(rt * 100).toFixed(2)}%</b></div>${bar_(rt)}
    <div class="r d"><span>Difference</span><b style="color:${col(d)}">${d >= 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(2)}%p</b></div>
    <div style="margin-top:6px;color:#9a968f;font-size:12px">${zone} Held to expiration, after premium, fees, and interest.</div>`;
  card.style.left = fx != null && fx < 0.5 ? "auto" : "12px"; card.style.right = fx != null && fx < 0.5 ? "84px" : "auto";
  card.hidden = false;
}

// Step text with the parts that matter standing out: amounts, the strategy, protocol names with their logos.
const PROTO_LOGO = { Uniswap: 'uniswap', Morpho: 'morpho', CallPut: 'callput' };
function richLabel(t) {
  let h = esc(t);
  h = h.replace(/\(([^()]*)\)/g, '<small>($1)</small>');
  h = h.replace(/((?:about |at least )?\d[\d.,]*\s?(?:ETH|WETH|USDG|NVDA))\b/g, '<b class="hl">$1</b>');
  h = h.replace(/\bsell (\d[\d.,]*) /g, 'sell <b class="hl">$1</b> ');
  h = h.replace(/\b(Conservative|Balanced|High yield) (\d[\d,]*\/\d[\d,]*)/g, '<b class="hl2">$1 $2</b>');
  h = h.replace(/\b(Uniswap|Morpho|CallPut)\b/g, (m) => `<span class="pn"><img src="${LOGOS[PROTO_LOGO[m]]}" alt="">${m}</span>`);
  return h;
}

function renderTicket(a, D, on, ready) {
  const V = D?.vault, mode = S.mode, p = S.pick[a.key], pr = PRESETS.find((x) => x.key === S.preset);
  set('b-eth', D?.eth != null ? num(D.eth, 18, 6) : '–'); set('b-usdg', D?.usdg != null ? num(D.usdg, 6, 4) : '–'); set('b-tok', D?.token != null ? num(D.token, 18, 6) : '–');
  const targets = (S.exitTargets ?? []).map((x) => S.D?.vaults?.[x]).filter(Boolean);
  // header + mode note
  if (mode === 'exit') {
    set('t-title', targets.length > 1 ? 'Close all' : 'Close position'); set('t-sub', `${targets.length} position${targets.length === 1 ? '' : 's'}`);
    html('t-mode', 'Any open option is closed early at market price, or settled if it already expired. Then the Morpho debt is repaid and your collateral, plus leftover USDG and ETH, goes back to your wallet. A closed vault isn\'t used again.');
  } else {
    set('t-title', mode === 'roll' ? 'Roll' : 'New position');
    html('t-sub', p ? `${esc(pr?.name ?? '')} · ${p.k1}/${p.k2}<br>${esc(fmtExpZ(p.expiry))}` : ''); // strategy, then expiry on its own line
    if (mode === 'roll' && V) {
      html('t-mode', V.stage === 2
        ? `This closes the ${V.cycle.k1}/${V.cycle.k2} call spread on <b>${esc(short(V.address))}</b> early at market price, then sells the strategy you picked above. <b>Closing early costs extra trading fees, so we recommend waiting for this option to expire and opening the new one then.</b>`
        : `Sells the strategy you picked above against the ${num(V.col, 18, 6)} ${a.sym} collateral in <b>${esc(short(V.address))}</b>.`);
    } else if (mode === 'new' && vaultUsable(V) && V.stage === 0) html('t-mode', `Uses your idle vault <b>${esc(short(V.address))}</b>${V.col > 0n ? ` (${num(V.col, 18, 6)} ${a.sym} collateral)` : ''}.`);
    else html('t-mode', '');
  }
  show('t-mode', !!$('t-mode').__h);
  show('t-edit', mode !== 'exit' && !S.review);
  $('in-n').disabled = lockEdit() || mode === 'roll';
  press('[data-act=src]', S.src);
  document.querySelectorAll('[data-act=src]').forEach((b) => { b.disabled = lockEdit(); });
  const P = mode === 'exit' ? null : plan();
  show('src-wrap', mode === 'new' && (!D?.wallet || (P?.buy ?? 0n) > 0n));
  show('do-nmax', mode === 'new' && !!D?.wallet);
  if (P?.N != null && D?.wallet && mode === 'new') {
    const parts = [];
    if (P.col > 0n) parts.push(`vault ${num(P.col, 18, 6)}`);
    if (P.use > 0n) parts.push(`wallet ${num(P.use, 18, 6)}`);
    if (P.buy > 0n) parts.push(`buy ${num(P.buy, 18, 6)}`);
    set('n-hint', parts.join(' + ') || `wallet ${num(D.token, 18, 6)}`);
  } else set('n-hint', mode === 'roll' ? 'All vault collateral' : on ? '' : 'Connect a wallet to see your balance');
  // summary
  let rows;
  if (mode === 'exit') {
    const debt = targets.reduce((s, x) => s + x.debt, 0n);
    const cols = Object.keys(ASSETS).map((k) => [k, targets.filter((x) => x.asset === k).reduce((s, x) => s + x.col, 0n)]).filter(([, v]) => v > 0n);
    rows = [
      ['Positions to close', `${targets.length}`],
      ['Options closed early', `${targets.filter((x) => x.stage === 2 && nowS() < x.cycle.expiry).length}`],
      ['Morpho debt to repay', `${num(debt, 6, 4)} USDG`],
      ['Collateral you get back', cols.map(([k, v]) => `${num(v, 18, 6)} ${ASSETS[k].sym}`).join(' · ') || '–'],
    ];
  } else {
    // Without a wallet (no order plan yet) the three headline rows show the strategy-table estimate for the amount typed.
    const E = P?.aprNet == null ? estOrder(a, D) : null;
    const eTxt = ' · estimate until a wallet is connected';
    rows = [
      ['big', 'Est. max APR', E ? `${aprTxt(E.aprNet)}<small>${aprTxt(E.aprGross)} from premium alone${eTxt}</small>` : P?.aprNet != null ? `${aprTxt(P.aprNet)}<small>${aprTxt(P.aprGross)} from premium alone, before interest and fees</small>` : '–'],
      ['', 'Max loss', E ? `${fmtN(E.maxLoss)} USDG<small>if it ends above ${p?.k2 ?? ''} · ${((E.maxLoss / E.colValue) * 100).toFixed(1)}% of stock value</small>` : P?.maxLoss != null ? `${fmtN(P.maxLoss)} USDG<small>if it ends above ${p?.k2 ?? ''} · ${P.colValue ? ((P.maxLoss / (Number(P.colValue) / 1e6)) * 100).toFixed(1) : '–'}% of stock value</small>` : '–'],
      ['', 'Chance above Sell', E ? `${Math.round(E.pItm * 100)}%<small>you give up the gain above ${p?.k1 ?? ''}</small>` : P?.pItm != null ? `${Math.round(P.pItm * 100)}%<small>you give up the gain above ${p?.k1 ?? ''}</small>` : '–'],
      ['more', 'Est. premium', P?.premium != null ? `${fmtN(P.premium)} USDG` : '–'],
      ['more', 'Call spreads sold', P?.units != null ? `${fmtN(P.units, 6)}` : '–'],
      ['more', 'Morpho borrow', P?.borrow != null ? `${num(P.borrow, 6)} USDG<small>includes ${num(P.buffer, 6)} buffer</small>` : '–'],
      ['more', 'Morpho market', mktCell(a, D, P)],
      ['more', 'Idle USDG', P?.idle == null ? '–' : P.earnApy > 0 ? `parked in steakUSDG<small>about ${fmtN(P.idle, 4)} USDG at ${(P.earnApy * 100).toFixed(2)}% APY until it's needed</small>` : P.newVault || V?.parks ? `parked in steakUSDG<small>APY loading</small>` : 'not parked<small>this older vault keeps it as cash</small>'],
      ['more', 'LTV after order', pct(P?.ltv)],
    ];
    if (mode === 'new') rows.push(['more', 'Purchase cost', P?.buy > 0n ? (S.src === 'eth' ? `${num(P.buyEth, 18, 6)} ETH` : `${num(P.buyUsdg, 6)} USDG`) : P?.N != null ? 'None (using what you hold)' : '–']);
    rows.push(['more', 'CallPut fee', P?.feeEst != null ? `about ${fmtN(P.feeEst)} USDG` : '–']);
  }
  html('o-sum', rows.map((r) => (r.length === 3 ? `<div class="${r[0]}"${r[0] === 'more' ? ' data-more' : ''}><dt>${esc(r[1])}</dt><dd>${r[2]}</dd></div>` : `<div><dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd></div>`)).join(''));
  // Details stay open while reviewing (everything is on screen before you sign); otherwise the viewer's choice.
  const moreOpen = S.review || S.sumx, hasMore = rows.some((r) => r[0] === 'more');
  $('o-sum').classList.toggle('open', !!moreOpen);
  show('sum-x', hasMore && !S.review);
  set('sum-x', moreOpen ? 'Hide order details' : 'Show order details');
  $('sum-x').setAttribute('aria-expanded', String(!!moreOpen));
  renderFlow(a, D, P, mode);
  // review / steps
  show('t-review', S.review);
  const steps = S.run ? S.run.steps : S.review ? (mode === 'exit' ? exitSteps(S.exitTargets ?? []) : P?.N != null && P?.units != null ? stepList(P) : []) : [];
  const st = (s) => {
    if (S.run) {
      if (S.run.doneAll.has(s.key)) return ['done', 'Done'];
      if (S.run.cur === s.key || (S.run.cur === 'batch' && S.run.batchKeys?.includes(s.key))) return ['cur', 'In progress'];
      if (S.run.failed === s.key) return ['fail', 'Stopped'];
    }
    return s.skip ? ['skip', 'Skipped'] : ['todo', S.run && !S.run.active ? 'Not run' : 'Pending'];
  };
  const grp = steps.map((s, i) => (s.grp ? i : -1)).filter((i) => i >= 0);
  html('plan', steps.map((s, i) => {
    const [c, t] = st(s);
    const g = s.grp ? ` g${i === grp[0] ? ' g-first' : ''}${i === grp[grp.length - 1] ? ' g-last' : ''}` : '';
    const head = s.grp && i === grp[0] ? `<li class="ghead"><span>One wallet approval</span><small>steps ${grp[0] + 1}–${grp[grp.length - 1] + 1}</small></li>` : '';
    return `${head}<li class="${g.trim()}" data-s="${c}"${s.key === 'open' ? ' data-key="1"' : ''}><span>${richLabel(s.label)}</span><em>${t}</em></li>`;
  }).join(''));
  const finished = S.run && !S.run.active && !S.run.failed;
  const label = !S.review ? 'Review order'
    : running() ? 'Working…' : finished ? 'Done' : S.run?.failed ? 'Try again'
    : mode === 'exit' ? 'Close positions' : mode === 'roll' ? 'Start roll' : P?.newVault ? 'Create vault and order' : 'Place order';
  set('do-start', label);
  $('do-start').className = `pill wide ${mode === 'exit' && !finished ? 'danger' : 'green'}`;
  const okNow = mode === 'exit' ? targets.length > 0 : !!P?.ok;
  dis('do-start', !S.review ? !(on && !S.busy && okNow) : finished ? false : !(ready && S.ack && okNow));
  show('do-edit', S.review && !running() && !finished && mode !== 'exit');
  show('do-cancel', mode !== 'new' && !running() && !finished);
  const sigs = P?.batch && mode !== 'exit'
    ? steps.filter((s) => !s.skip && !s.grp).length + (steps.some((s) => s.grp) ? 1 : 0)
    : steps.filter((s) => !s.skip).length + (P?.buyUsdg ? 1 : 0) + ((P?.deposit ?? 0n) > 0n ? 1 : 0);
  const why = !on ? '' : running() ? 'Approve each step in your wallet.' : finished ? '' : !okNow ? (P?.why?.[0] ?? '') : S.review ? (S.ack ? `About ${sigs} wallet approvals needed.` : 'Check the box above to continue.') : '';
  set('start-why', why);
  renderMbar(a, P, on, label, mode, finished);
  $('start-why').className = okNow || running() || !on ? 'hint' : 'hint bad';
}

// Where your assets go: the order as four steps with this order's numbers. With a wallet the numbers come from the
// order plan (same as the summary above); without one they're estimated for the amount typed, like Your yield boost.
// Hidden while reviewing, where the full step list with every approval takes over.
const usdTxt = (v) => (v == null || !Number.isFinite(v) ? '–'
  : `$${Math.abs(v) >= 1 || v === 0 ? Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.abs(v).toLocaleString('en-US', { maximumSignificantDigits: 3 })}`);
const sgnUsd = (v) => (v == null || !Number.isFinite(v) ? '–' : `${v < 0 ? '−' : '+'}${usdTxt(v)}`);
// Order estimate without a wallet: the same math as the strategy table, sized by the amount typed.
function estOrder(a, D) {
  const p = S.pick[a.key], spot = D?.spot ?? S.D?.spots?.[a.key] ?? S.chains[a.key]?.spot;
  if (!p?.k1 || !spot) return null;
  const tok = rowTokens();
  if (!(tok > 0)) return null;
  const m = pairMetrics(a.key, p, p.expiry, tok, spot);
  return m.aprNet == null ? null : { aprNet: m.aprNet, aprGross: m.aprGross, maxLoss: m.maxLoss, pItm: m.pItm, colValue: tok * spot };
}

function renderFlow(a, D, P, mode) {
  const on = mode !== 'exit' && !S.review;
  show('flow', on);
  if (!on) return;
  const p = S.pick[a.key], spot = D?.spot ?? S.D?.spots?.[a.key] ?? S.chains[a.key]?.spot;
  let tok = null, borrow = null, prem = null, net = null, ltv = null, rate = null;
  const sized = P?.premium != null;
  if (sized) {
    tok = Number(P.N) / 1e18; borrow = Number(P.borrow) / 1e6; prem = P.premium;
    net = P.premium - P.feeEst - P.interest + P.earnInt; ltv = P.ltv; rate = P.rate;
  } else if (p?.k1 && spot) {
    tok = rowTokens();
    const m = pairMetrics(a.key, p, p.expiry, tok, spot);
    borrow = tok * m.W * 1.1; prem = m.premium; net = m.premium - m.fee - m.interest + m.earnInt;
    ltv = tok * spot > 0 ? borrow / (tok * spot) : null; rate = m.rate;
  }
  const buy = sized && P.buy > 0n, have = sized && P.col > 0n && P.use === 0n && P.buy === 0n, first = !sized || P.newVault;
  const wrap = buy && a.key === 'ETH' && S.src === 'eth'; // ETH paid for WETH is wrapped, not swapped
  const amt = tok != null ? `${fmtN(tok, 6)} ${a.sym}` : '–';
  const keep = ` You keep its price moves.${first ? ' Your first order also deploys the vault.' : ''}`;
  const pay = buy ? (S.src === 'eth' ? `${num(P.buyEth, 18, 6)} ETH` : `${num(P.buyUsdg, 6)} USDG`) : '';
  const k = p?.k1 ? `${p.k1.toLocaleString('en-US')} / ${p.k2.toLocaleString('en-US')}` : '';
  const steps = [
    {
      t: have ? 'Collateral' : wrap ? 'Wrap & deposit' : buy ? 'Buy & deposit' : `Deposit ${a.stock ? 'stock' : a.name}`, v: amt,
      s: have ? 'in your vault' : wrap ? 'ETH → WETH' : buy ? 'via Uniswap' : 'into Morpho',
      tip: have ? `Already in your vault, held in Morpho Blue as collateral.${keep}`
        : wrap ? `Wraps ${pay} into WETH${P.use > 0n ? ` and adds ${num(P.use, 18, 6)} WETH from your wallet` : ''}. Your own vault holds it in Morpho Blue as collateral.${keep}`
        : buy ? `Buys about ${num(P.buy, 18, 6)} ${a.sym} on Uniswap v3 with ${pay}${P.use > 0n ? ` and adds ${num(P.use, 18, 6)} from your wallet` : ''}. Your own vault holds it in Morpho Blue as collateral.${keep}`
        : sized ? `Moves ${amt} from your wallet into your own vault, which holds it in Morpho Blue as collateral.${keep}`
        : `Moves ${a.sym} from your wallet into your own vault, which holds it in Morpho Blue as collateral. If your wallet holds less, the rest is ${a.key === 'ETH' ? 'wrapped from ETH or bought on Uniswap' : 'bought on Uniswap'} first.${keep}`,
    },
    {
      t: 'Borrow USDG', v: usdTxt(borrow), s: ltv != null ? `${(ltv * 100).toFixed(1)}% LTV` : '',
      tip: sized && P.borrow === 0n ? 'Your vault already holds enough USDG, so nothing new is borrowed.'
        : `${a.name} backs a USDG loan from Morpho Blue. CallPut needs the spread's width times the size as collateral, and the vault borrows that plus a 10% buffer${ltv != null ? `: about ${(ltv * 100).toFixed(1)}% of the collateral value` : ''}${rate != null ? ` at ${(rate * 100).toFixed(2)}% APR` : ''}. The vault never goes above 40% LTV.`,
    },
    {
      t: 'Sell call spread', v: sgnUsd(prem), up: prem != null, s: k,
      tip: p?.k1 ? `Sells the ${k} call spread on CallPut, expiring ${fmtExpZ(p.expiry)}. CallPut's keeper fills the order and pays the premium into your vault. This is an estimate from CallPut's volatility snapshot. The fill sets the real amount.`
        : 'Sells the call spread you picked on CallPut. The premium goes into your vault.',
    },
    {
      t: 'Settle & repay', v: sgnUsd(net), up: net != null && net >= 0, dn: net != null && net < 0, s: 'max at expiry',
      tip: `At expiry CallPut settles the spread. If ${a.name} ends below ${p?.k1 ?? 'the Sell Call'}, you keep the premium minus the CallPut fee and Morpho interest, plus interest on parked USDG${net != null ? `: about ${usdTxt(net)}` : ''}. Above it, part of that goes to the option buyer. When you close, the vault repays the loan and sends your ${a.sym} and USDG back to your wallet.`,
    },
  ];
  html('flow-steps', steps.map((x, i) => `<li tabindex="0" data-tip="${esc(x.tip)}"><span class="t"><span class="n" aria-hidden="true">${i + 1}</span>${esc(x.t)}</span><span class="v${x.up ? ' up' : x.dn ? ' dn' : ''}">${esc(x.v)}</span><span class="s">${esc(x.s)}</span></li>`).join(''));
}

function renderPositions(ready) {
  const tab = S.ptab ?? 'open';
  press('[data-act=ptab]', tab); show('p-open', tab === 'open'); show('p-hist', tab === 'hist');
  const L = positionsList();
  set('pt-open', `Positions${L.length ? ` (${L.length})` : ''}`);
  dis('do-exitall', !(ready && L.length));
  show('do-exitall', L.length > 0);
  dis('do-load', !S.account || !!S.busy || running());
  html('p-sum', '');
  if (!S.account) { html('p-rows', '<div class="empty"><b>Connect your wallet</b>Your positions and history show up here.</div>'); return; }
  if (!S.D?.wallet) { html('p-rows', '<div class="empty">Loading positions…</div>'); return; }
  if (!L.length) { html('p-rows', '<div class="empty"><b>No positions yet</b>Pick a strategy above and place an order on the right. Each order gets its own position.</div>'); return; }
  const th = (label, tip) => `<span>${label}${tip ? `<i class="tip" tabindex="0" data-tip="${esc(tip)}">?</i>` : ''}</span>`;
  html('p-rows', `<div class="prhead">${th('Position')}${th('Option', TIPS.opt)}${th('Collateral value', TIPS.value)}${th('Est. option P&L', TIPS.pnl)}${th('APR if held', TIPS.apr)}${th('Health Factor', TIPS.hf)}<span></span><span></span></div>`
    + L.map((V) => rowHtml(V, ready)).join(''));
  const ms = L.map(posMetrics), prem = ms.reduce((t, m) => t + (m.prem ?? 0), 0), pnl = ms.reduce((t, m) => t + (m.optPnl ?? 0), 0);
  html('p-sum', `Premium collected <b>${fmtN(prem, 4)}</b> · Est. option P&L <b class="${pnl >= 0 ? 'pos' : 'neg'}">${pnl >= 0 ? '+' : '−'}${fmtN(Math.abs(pnl), 4)}</b> USDG`);
}

const TIPS = {
  opt: 'The call spread this vault sold. You get the premium in exchange for giving up the gain between the Sell Call and Buy Call. Tap a row for details.',
  tokens: 'Stock tokens the vault holds as collateral on Morpho. It can sell options on up to this many.',
  value: 'Collateral shares × the current oracle price, in USDG.',
  dep: 'Morpho pays nothing on the stock collateral itself. Newer vaults park their idle USDG in steakUSDG, a Morpho USDG vault; this is that interest as a yearly rate on your collateral value. It never goes negative, and stock price moves aren\'t counted here.',
  size: 'How many call spreads (Sell Call + Buy Call) the vault sold. One covers one stock token.',
  prem: 'USDG you received for selling the option. If the price ends below the Sell Call, you keep all of it.',
  pnl: 'Profit or loss from the option alone: premium received minus what it would cost to buy it back now (CallPut volatility snapshot, Black-Scholes). Stock moves and interest aren\'t included.',
  apr: 'Annualized return if you hold to expiration and keep the whole premium (premium ÷ stock value × 365 ÷ days in the option).',
  debt: 'USDG borrowed from Morpho, including interest so far. It backs the option, plus a small buffer.',
  int: 'Morpho\'s yearly USDG borrow rate, and the interest added during this round.',
  hf: 'Collateral value × liquidation LTV ÷ debt. Below 1, Morpho can liquidate the vault. Higher is safer.',
};
const CHEV = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function rowHtml(V, ready) {
  const A = ASSETS[V.asset], c = V.cycle, m = posMetrics(V), now = nowS(), open = S.pexp.has(V.address);
  const pr = PRESETS.find((x) => x.key === V.meta?.preset);
  const btn = (act, label, cls = 'line', ok = true) => `<button class="pill sm ${cls}" data-act="${act}" data-a="${V.address}" ${ok && ready ? '' : 'disabled'}>${label}</button>`;
  let st, sc, opt, acts;
  if (V.stage === 0) {
    st = 'No option'; sc = 0;
    opt = '<b>No option</b><small>Collateral only</small>';
    acts = btn('rroll', 'Sell calls', '') + btn('rexit', 'Close', 'danger');
  } else {
    const past = now >= c.expiry;
    opt = `<b class="tn"><span class="sc">Sell ${c.k1.toLocaleString('en-US')}</span> / <span class="bc">Buy ${c.k2.toLocaleString('en-US')}</span></b><small>${esc(fmtExpZ(c.expiry))} · ${past ? 'Expired' : `<span data-exp="${c.expiry}"></span> left`}</small>`;
    if (V.stage === 1) {
      const s = V.req?.status ?? 0;
      st = s === 0 ? 'Waiting for fill' : s === 2 ? 'Filled · confirm' : 'Canceled · confirm'; sc = 1;
      acts = btn('rsync', s === 1 ? 'Confirm cancel' : 'Check fill', '', s !== 0);
    } else if (V.stage === 2) {
      if (past) { st = V.settlePx ? 'Ready to settle' : 'Waiting for price'; sc = 5; acts = btn('rsettle', 'Settle', '', !!V.settlePx) + btn('rexit', 'Close', 'danger', !!V.settlePx); }
      else { st = 'Open'; sc = 2; acts = btn('rroll', 'Roll') + btn('rexit', 'Close', 'danger'); }
    } else {
      const s = V.req?.status ?? 0;
      st = s === 0 ? 'Closing' : s === 2 ? 'Closed · confirm' : 'Close canceled · confirm'; sc = 3;
      acts = btn('rsyncclose', 'Confirm close', '', s !== 0);
    }
  }
  const sign = (v, d = 4) => (v == null ? '–' : `<span class="${v >= 0 ? 'pos' : 'neg'}">${v >= 0 ? '+' : '−'}${fmtN(Math.abs(v), d)}</span>`);
  const hasOpt = V.stage !== 0 && m.size != null;
  const hfTxt = !Number.isFinite(m.hf) ? '∞' : m.hf.toFixed(m.hf >= 100 ? 0 : 2), hfL = !Number.isFinite(m.hf) || m.hf >= 2 ? 'ok' : m.hf >= 1.2 ? 'mid' : 'low';
  const aprV = m.apr ?? (V.stage !== 0 ? V.meta?.est?.apr : null), aprSub = m.apr != null ? (now >= c.expiry ? 'realized' : 'if held') : aprV != null ? 'estimated at order' : '';
  let det = '';
  if (open) {
    const f = (label, tip, val, sub = '') => `<div><dt>${label}<i class="tip" tabindex="0" data-tip="${esc(tip)}">?</i></dt><dd>${val}${sub ? `<small>${sub}</small>` : ''}</dd></div>`;
    det = `<div class="pdet"><div class="pgrid">
      <section class="pg"><h4><i class="c" style="background:${A.key === 'ETH' ? '#627eea' : '#76b900'}"></i>Stock collateral</h4><dl>
        ${f('Collateral shares', TIPS.tokens, `${fmtN(m.tokens, 6)} ${A.sym}`)}
        ${f('Current value', TIPS.value, m.colValue != null ? `$${money(m.colValue)}` : '–')}
        ${f('Collateral yield', TIPS.dep, `${(colYield(V, m) * 100).toFixed(2)}%`, V.parks ? `${num(V.parked, 6, 4)} USDG idle in steakUSDG${S.earnApy != null ? ` · ${(S.earnApy * 100).toFixed(2)}% APY` : ''}` : 'older vault: idle USDG stays as cash')}
      </dl></section>
      <section class="pg"><h4><i class="c" style="background:#278ef5"></i>Option · CallPut</h4><dl>
        ${f('Call spreads', TIPS.size, hasOpt ? `${fmtN(m.size, 6)}` : '–')}
        ${f('Premium', TIPS.prem, hasOpt ? `${fmtN(m.prem, 4)} USDG` : '–')}
        ${f('Est. option P&L', TIPS.pnl, hasOpt ? `${sign(m.optPnl)} USDG` : '–', hasOpt && m.liab != null ? `buyback about ${fmtN(m.liab, 4)}` : '')}
        ${f('APR if held', TIPS.apr, aprV != null ? `<span class="pos">${aprTxt(aprV)}</span>` : '–', aprSub)}
      </dl></section>
      <section class="pg"><h4><i class="c" style="background:#4c7dff"></i>Borrowing · Morpho</h4><dl>
        ${f('Debt', TIPS.debt, `${fmtN(m.debt, 4)} USDG`)}
        ${f('USDG interest', TIPS.int, m.rate != null ? `${(m.rate * 100).toFixed(2)}% APR` : '–', V.stage !== 0 && m.interest != null ? `${fmtN(m.interest, 6)} USDG this round` : '')}
        ${f('Health Factor', TIPS.hf, `<span class="hf" data-l="${hfL}"><i></i>${hfTxt}</span>`, `liquidation LTV ${pct(V.lltv)} · now ${pct(V.ltv)}`)}
      </dl></section>
    </div></div>`;
  }
  return `<div class="prow${open ? ' open' : ''}">
    <div class="prsum" data-act="pexp" data-a="${V.address}">
      <div class="who"><span class="amk" data-k="${A.key}">${assetMark(A.key, 'small')}</span><div><b>${A.name}${pr ? `<span class="tag">${pr.name}</span>` : ''}</b><small><a href="${addrLink(V.address)}" target="_blank" rel="noopener">${short(V.address)}</a> · <span class="st" data-s="${sc}">${st}</span></small></div></div>
      <div class="opt">${opt}</div>
      <div class="m" data-l="Collateral value">${m.colValue != null ? `$${money(m.colValue)}` : '–'}<small>${fmtN(m.tokens, 6)} ${A.sym}</small></div>
      <div class="m" data-l="Est. option P&L">${hasOpt ? sign(m.optPnl) : '–'}<small>${hasOpt ? 'USDG' : ''}</small></div>
      <div class="m" data-l="APR if held">${aprV != null ? `<span class="pos">${aprTxt(aprV)}</span>` : '–'}<small>${aprSub}</small></div>
      <div class="m" data-l="Health Factor"><span class="hf" data-l="${hfL}"><i></i>${hfTxt}</span></div>
      <div class="acts">${acts}</div>
      <button class="pexp" data-act="pexp" data-a="${V.address}" aria-expanded="${open}" aria-label="${open ? 'Hide details' : 'Show details'}">${CHEV}</button>
    </div>${det}
  </div>`;
}

function renderHistory() {
  const items = S.log;
  html('h-rows', items.length
    ? items.slice(0, 40).map((e) => `<div class="hrow" data-s="${esc(e.status)}"><time>${esc(new Date(e.t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }))}</time><b>${esc(e.label)}<span class="tag">${esc(e.asset ?? '')}</span></b>${e.note ? `<p>${esc(e.note)}</p>` : ''}<a href="${txLink(esc(e.hash))}" target="_blank" rel="noopener">${esc(short(e.hash))} · ${e.status === 'ok' ? 'Success' : e.status === 'fail' ? 'Failed' : 'Pending'}</a></div>`).join('')
    : '<div class="empty">No transactions yet.</div>');
}

// ------------------------------------------------------------------ writes
async function send(label, req, opts = {}) {
  if (S.busy) return null;
  S.err = null; S.busy = `${label} · simulating`; render();
  let out = null;
  try {
    await ensureChain();
    let hash;
    if (opts.deploy) {
      const data = encodeDeployData(req);
      const gas = await retryLag((bn) => S.pub.estimateGas({ account: S.account, data, blockNumber: bn }));
      S.busy = `${label} · approve in your wallet`; render();
      hash = await S.wal.deployContract({ ...req, account: S.account, chain, gas: (gas * 12n) / 10n });
    } else {
      const gas = await retryLag(async (bn) => {
        await S.pub.simulateContract({ account: S.account, ...req, blockNumber: bn });
        return S.pub.estimateContractGas({ account: S.account, ...req, blockNumber: bn });
      }, opts.retryRevert ?? 2, (i) => { S.busy = `${label} · waiting for the chain (${i + 1})`; render(); });
      S.busy = `${label} · approve in your wallet`; render();
      hash = await S.wal.writeContract({ ...req, account: S.account, chain, gas: (gas * 13n) / 10n + 50_000n });
    }
    const entry = { t: Date.now(), label, hash, status: 'pending', asset: S.asset };
    S.log.unshift(entry); saveLog();
    S.busy = `${label} · waiting for the block`; render();
    const rc = await S.pub.waitForTransactionReceipt({ hash, timeout: 300_000 });
    if (!S.minBlock || rc.blockNumber > S.minBlock) S.minBlock = rc.blockNumber;
    S.lastWrite = Date.now();
    entry.status = rc.status === 'success' ? 'ok' : 'fail';
    const evs = decodeVault(rc);
    entry.note = opts.note ? opts.note(rc) : summarize(evs);
    saveLog();
    if (rc.status !== 'success') throw new Error('The transaction reverted. Check it in the explorer.');
    out = { rc, evs };
  } catch (e) {
    S.err = `${label}: ${explain(e)}`;
  }
  S.busy = null;
  await freshRefresh();
  return out;
}

// Simulate at a block that includes our last write. A node that does not have that block yet errors (retry);
// a revert soon after our own write, or one waiting on CallPut's keeper, is retried a few times too.
async function retryLag(fn, retryRevert = 2, onRetry) {
  let last;
  for (let i = 0; i <= Math.max(retryRevert, 3); i++) {
    let head = 0n;
    try { head = await S.pub.getBlockNumber({ cacheTime: 0 }); } catch { /* use minBlock */ }
    const bn = S.minBlock && S.minBlock > head ? S.minBlock : head || undefined;
    try { return await fn(bn); } catch (e) {
      last = e;
      if (e instanceof BaseError && e.walk((x) => x instanceof UserRejectedRequestError || x?.code === 4001)) throw e;
      const reverted = e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError);
      const recent = S.lastWrite && Date.now() - S.lastWrite < 180_000;
      if (reverted ? !(recent && i < retryRevert) : !(isLag(e) || i < 3)) throw e;
      onRetry?.(i);
      await sleep(1500);
    }
  }
  throw last;
}

function decodeVault(rc) {
  const out = [];
  for (const l of rc.logs) {
    try { out.push(decodeEventLog({ abi: VAULT_ABI, data: l.data, topics: l.topics })); } catch { /* not a vault event */ }
  }
  return out;
}

function summarize(evs) {
  const a = ASSETS[S.asset], out = [];
  for (const e of evs) {
    const x = e.args;
    if (e.eventName === 'CollateralAdded') out.push(`Collateral +${num(x.tokens, 18, 8)} ${a.sym}${x.usdgSpent ? ` (spent ${num(x.usdgSpent, 6)} USDG)` : ''}`);
    else if (e.eventName === 'Funded' && Number(x.action) === 1) out.push(`Borrowed ${num(x.amount, 6)} USDG from Morpho · debt ${num(x.newDebt, 6)}`);
    else if (e.eventName === 'Funded' && Number(x.action) === 2) out.push(`Repaid ${num(x.amount, 6)} USDG to Morpho · debt ${num(x.newDebt, 6)}`);
    else if (e.eventName === 'OpenRequested') out.push(`CallPut order sent · ${num(x.collateralPosted, 6)} USDG collateral`);
    else if (e.eventName === 'OpenSynced') out.push(x.filled ? `Filled · size ${num(x.size, 18, 8)} · premium ${num(x.premiumReceived, 6)} USDG` : 'Order canceled · collateral returned');
    else if (e.eventName === 'CloseSynced') out.push(x.closed ? `Closed early · proceeds ${num(x.proceeds, 6)} USDG · P&L ${signed(x.pnl, 6)} USDG` : 'Close canceled · position kept');
    else if (e.eventName === 'CycleSettled') out.push(`Round ${x.cycleNo} settled · returned ${num(x.collateralReturned, 6)} · interest ${num(x.interest, 6)} · net ${signed(x.realizedProfit, 6)} USDG${x.reinvestedUsdg > 0n ? ` · reinvested ${num(x.reinvestedUsdg, 6)} USDG → +${num(x.tokensAdded, 18, 8)} ${a.sym} collateral` : ' · nothing reinvested'}`);
    else if (e.eventName === 'Parked') out.push(`${num(x.usdgIn, 6)} USDG parked in steakUSDG`);
    else if (e.eventName === 'Unparked') out.push(`${num(x.usdgOut, 6)} USDG taken out of steakUSDG`);
    else if (e.eventName === 'Exited') out.push(`Closed out · repaid ${num(x.debtRepaid, 6)} USDG · returned ${num(x.collateralReturned, 18, 8)} ${a.sym} and ${num(x.usdgReturned, 6)} USDG`);
    else if (e.eventName === 'PolicySet') out.push('Vault limits saved');
  }
  return out.join(' · ');
}

const ERR = {
  WrongStage: ([ex, ac]) => `Can't do this while the vault is ${STAGES[Number(ac)]}. It needs to be ${STAGES[Number(ex)]}.`,
  Leg1TooClose: ([k, min]) => `The Sell Call strike ${num(k, 6, 2)} is below the vault minimum of ${num(min, 6, 2)}.`,
  OverCoverage: ([s, c]) => `Can't sell more calls (${num(s, 18, 8)}) than the collateral covers (${num(c, 18, 8)}). Lower the USDG collateral.`,
  OverCycleCap: ([, cap]) => `This is over the ${num(cap, 6)} USDG cap per round.`,
  FundingBlocked: ([f]) => `Hit a borrowing limit (vault LTV, max debt, or Morpho liquidity; code ${f}). Add collateral or make the order smaller.`,
  PolicyExpired: () => 'The vault limits are missing, expired, or used up. Save them again before ordering.',
  NotExpired: () => 'It hasn\'t expired yet.',
  OpenPending: () => 'The CallPut keeper hasn\'t processed it yet. Try again shortly.',
  OraclePaused: () => 'The stock token price feed is paused (the market may be closed).',
  Shortfall: ([n]) => `You're ${num(n, 6)} USDG short of repaying the debt.`,
  Slippage: ([o, m]) => `Price moved too much: you'd get ${num(o, 18, 8)}, below the minimum ${num(m, 18, 8)}.`,
  NotOwner: () => 'This wallet doesn\'t own the vault.',
  NotAuthorized: () => 'Not allowed, or the vault is already closed.',
  InvalidConfig: () => 'Invalid settings (max LTV has to be below liquidation LTV, slippage at most 5%).',
  InvalidSpread: () => 'Not a valid call spread (the Buy Call strike has to be above the Sell Call).',
  Reentrancy: () => 'Blocked a reentrant call.',
};

function explain(e) {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError || x?.code === 4001)) return 'You rejected it in your wallet.';
    const rv = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (rv?.data?.errorName) return ERR[rv.data.errorName]?.(rv.data.args ?? []) ?? rv.data.errorName;
    if (rv?.reason) return `Reverted: ${rv.reason}`;
    return e.shortMessage || e.message;
  }
  if (e?.code === 4001) return 'You rejected it in your wallet.';
  return e?.shortMessage || e?.message || String(e);
}

function dec(id, decimals) {
  const s = $(id).value.trim().replace(/,/g, '');
  if (!/^\d*\.?\d+$/.test(s)) throw new Error('Enter a number.');
  const v = parseUnits(s, decimals);
  if (v <= 0n) throw new Error('Enter a number above 0.');
  return v;
}

function decZ(id, decimals) {
  const s = ($(id).value || '0').trim().replace(/,/g, '');
  if (!/^\d*\.?\d+$/.test(s)) throw new Error('Enter a number.');
  return parseUnits(s, decimals);
}

function guard(fn) {
  return async (el) => {
    try { await fn(el); } catch (e) { S.err = explain(e); render(); }
  };
}

function renderConn() {
  let nav, t = '';
  if (S.account) {
    nav = `<div class="acct"><span class="dot ${S.chainOk ? 'ok' : 'bad'}"></span><div><b>${esc(short(S.account))}</b><small>${esc(S.wallet || '')} · ${S.chainOk ? 'Robinhood Chain' : 'Other network'}</small></div>${S.chainOk ? '' : '<button class="pill sm" data-act="chain">Switch network</button>'}<button class="pill line sm" data-act="disconnect">Disconnect</button></div>`;
  } else if (wallets.size) {
    const w = pickWallet();
    const icon = String(w.info.icon || '').startsWith('data:image/') ? `<img alt="" src="${esc(w.info.icon)}" style="width:18px;height:18px;border-radius:4px;margin-right:8px">` : '';
    const btn = (cls) => `<button class="pill ${cls}" data-act="connect" data-id="${esc(w.info.uuid)}" title="${esc(w.info.name)}" ${S.busy ? 'disabled' : ''}>${icon}Connect wallet</button>`;
    nav = `<div class="wl">${btn('sm')}</div>`;
    t = `<p class="nowallet">Connect a wallet to get started.</p>${btn('wide')}`;
  } else if (S.scanned) {
    nav = '';
    t = location.protocol === 'file:'
      ? '<p class="nowallet"><b>No wallet found.</b> Wallet extensions don\'t load on local files. Serve this folder with <code>python3 -m http.server</code> and open it from there.</p>'
      : '<p class="nowallet"><b>No wallet found.</b> Install MetaMask or Rabby.</p>';
  } else { nav = ''; t = '<p class="nowallet">Looking for wallets…</p>'; }
  html('conn', nav);
  html('tconn', t);
  show('tconn', !S.account);
}

function tick() {
  document.querySelectorAll('[data-exp]').forEach((el) => { el.textContent = left(Number(el.dataset.exp) - nowS()); });
}

// ------------------------------------------------------------------ wiring
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const link = e.target.closest('a[href]');
  if (link && link !== b && b.contains(link)) return; // a link inside a clickable row opens normally
  e.preventDefault();
  ACT[b.dataset.act]?.(b);
});
document.addEventListener('submit', (e) => e.preventDefault());
// FAQ: the Expand all button reflects whether every answer is open.
function faqSync() {
  const b = document.querySelector('[data-act="faqall"]'), ds = [...document.querySelectorAll('#faq details')];
  if (!b || !ds.length) return;
  const all = ds.every((d) => d.open);
  b.textContent = all ? 'Collapse all' : 'Expand all'; b.setAttribute('aria-expanded', String(all));
}
document.getElementById('faq')?.addEventListener('toggle', faqSync, true);
$('in-n').addEventListener('input', () => { S.nTouched = true; S.run = null; render(); });
$('ack').addEventListener('change', (e) => { S.ack = e.target.checked; ls.set('siv:ack', S.ack); render(); });

// Column notes: one floating bubble for every [data-tip], kept inside the viewport (hover, focus or tap).
const tipbox = $('tipbox');
function showTip(el) {
  tipbox.textContent = el.dataset.tip;
  if (el.classList.contains('tip') || el.hasAttribute('tabindex')) el.setAttribute('aria-describedby', 'tipbox');
  tipbox.classList.add('on');
  const r = el.getBoundingClientRect(), b = tipbox.getBoundingClientRect();
  const x = Math.max(12, Math.min(r.left + r.width / 2 - b.width / 2, window.innerWidth - b.width - 12));
  let y = r.bottom + 8;
  if (y + b.height > window.innerHeight - 8) y = r.top - b.height - 8;
  tipbox.style.left = `${x}px`; tipbox.style.top = `${Math.max(8, y)}px`;
}
const hideTip = () => tipbox.classList.remove('on');
document.addEventListener('pointerover', (e) => { const t = e.target.closest?.('[data-tip]'); if (t) showTip(t); });
document.addEventListener('pointerout', (e) => { const t = e.target.closest?.('[data-tip]'); if (t && !t.contains(e.relatedTarget)) hideTip(); });
document.addEventListener('focusin', (e) => { const t = e.target.closest?.('[data-tip]'); if (t) showTip(t); });
document.addEventListener('focusout', (e) => { if (e.target.closest?.('[data-tip]')) hideTip(); });
window.addEventListener('scroll', hideTip, { passive: true });
setInterval(tick, 1000);
$('brand-logo').src = cpWordmark;
document.querySelectorAll('.sw[data-mk]').forEach((el) => { el.outerHTML = assetMark(el.dataset.mk, 'small'); });
// The phone order bar steps aside while the ticket's own button is on screen.
if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => $('mbar').classList.toggle('off', e.isIntersecting), { threshold: 0.2 }).observe(document.querySelector('#ticket .cta'));
else $('mbar').classList.remove('off');

async function poll() {
  try {
    if ((S.pub || S.roOk) && !S.busy && !running() && document.visibilityState !== 'hidden') { await refresh(); loadHist(); }
  } catch { /* shown on next render */ }
  const waiting = Object.values(S.D?.vaults ?? {}).some((V) => !V.broken && (V.stage === 1 || V.stage === 3 || (V.stage === 2 && nowS() >= V.cycle.expiry && !V.settlePx)));
  setTimeout(poll, waiting ? 5000 : 20000);
}
setTimeout(poll, 20000);
render();
window.dispatchEvent(new Event('eip6963:requestProvider'));
S.ro.getChainId().then((id) => {
  S.roOk = id === CHAIN_ID;
  if (S.roOk && !S.pub) refresh().then(() => { discover(); loadHist(); });
}).catch(() => { S.roOk = false; render(); });

// First visit: a note under the Guide button invites a read until the guide is opened or the note is dismissed.
function placeNudge() {
  const n = $('gnudge'), b = document.querySelector('.guidebtn');
  if (!n || n.hidden || !b) return;
  const r = b.getBoundingClientRect(), w = n.offsetWidth, vw = document.documentElement.clientWidth, cx = r.left + r.width / 2;
  const left = Math.round(Math.min(Math.max(16, cx - w + 48), vw - 16 - w));
  n.style.left = `${left}px`;
  n.style.top = `${Math.round(r.bottom + 12)}px`;
  n.style.setProperty('--ax', `${Math.round(Math.min(w - 24, Math.max(12, cx - left - 6)))}px`);
}
function nudgeOff() {
  ls.set('siv:guideSeen', true);
  $('gnudge').hidden = true;
  document.querySelector('.guidebtn').classList.remove('nudge');
}
if (!ls.get('siv:guideSeen') && location.hash !== '#guide') {
  $('gnudge').hidden = false;
  document.querySelector('.guidebtn').classList.add('nudge');
  placeNudge();
  new ResizeObserver(placeNudge).observe(document.querySelector('header.top')); // header content shifts as the wallet button renders
  addEventListener('resize', placeNudge);
  addEventListener('scroll', placeNudge, { passive: true });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('gnudge').hidden) nudgeOff(); });
}

// Deep link: #guide opens the guide on load.
if (location.hash === "#guide") setTimeout(() => { nudgeOff(); openGuide(guideData(), S.asset); }, 0);
