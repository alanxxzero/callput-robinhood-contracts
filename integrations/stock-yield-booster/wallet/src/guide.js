// Full-screen guide. Everything in it runs on one fixed example (a $100 stock token, one-month expiry, Sell Call $105 /
// Buy Call $115), so every number is labelled as an example. Animations are Remotion compositions (guide-anim.jsx);
// protocol names get their logos automatically.
import desk from '../assets/guide-desk.jpg';
import street from '../assets/guide-street.jpg';
import lgRobinhood from '../assets/logos/robinhood.svg';
import lgUniswap from '../assets/logos/uniswap.svg';
import lgMorpho from '../assets/logos/morpho.svg';
import lgCallput from '../assets/logos/callput.png';
import lgArbitrum from '../assets/logos/arbitrum.svg';
import { mountFlow, mountYear, unmountAll, STEP } from './guide-anim.jsx';

// esbuild leaves raw quotes in SVG data URLs; encode them so the URLs are safe inside HTML attributes.
const safe = (u) => u.replace(/"/g, '%22').replace(/#/g, '%23');
export const LOGOS = { robinhood: safe(lgRobinhood), uniswap: safe(lgUniswap), morpho: safe(lgMorpho), callput: lgCallput, arbitrum: safe(lgArbitrum) };

// ---------------------------------------------------------------- the example
const EX = (() => {
  // One-month call spread priced at 62% IV (Black-Scholes ≈ $2.80); 11 USDG borrowed at 4% for a month ≈ $0.037.
  const S0 = 100, K1 = 105, K2 = 115, days = 365 / 12, prem = 2.8, fee = 0.03, int = 0.037;
  const net = prem - fee - int, W = K2 - K1;
  return { S0, K1, K2, W, days, prem, fee, int, net, apr: (net / S0) * (365 / days), pItm: 0.36, iv: 0.62, rv: 0.54, borrow: W * 1.1, rate: 0.04, maxLoss: W - net };
})();
const STRATS = [
  { name: 'Conservative', k1: 110, k2: 120, net: 1.88, p: 0.27 },
  { name: 'Balanced', k1: 105, k2: 115, net: EX.net, p: EX.pItm },
  { name: 'High yield', k1: 102, k2: 112, net: 3.15, p: 0.42 },
].map((s) => ({ ...s, apr: (s.net / EX.S0) * (365 / EX.days), loss: (s.k2 - s.k1 - s.net) / EX.S0 }));

const $ = (id) => document.getElementById(id);
const pct = (r, d = 1) => `${r >= 0 ? '+' : '−'}${Math.abs(r * 100).toFixed(d)}%`;
const usd = (v, d = 2) => `$${v.toFixed(d)}`;
const EXB = '<span class="ex">Example</span>';
const rs = (P) => P / EX.S0 - 1;
const rt = (P) => (P - EX.S0 + EX.net - Math.min(Math.max(P - EX.K1, 0), EX.W)) / EX.S0;

const SECTIONS = [['g0', 'Start'], ['g1', 'Why it\'s used'], ['g2', 'How it works'], ['g3', 'At expiration'], ['g4', 'The money'], ['g5', 'Protocols'], ['g6', 'Three strategies'], ['g7', 'Market risks']];

function html() {
  return `
  <section class="gd-ch gd-hero" id="g0">
    <h2>Earn option premium<br>on stock you hold</h2>
    <div class="hero-grid">
      <div>
        <p>You keep your stock. You sell someone the right to the gain above a set price, and they pay you for it up front in USDG. On Wall Street this is called a covered call.</p>
        <p>This console runs that trade on Robinhood Chain. Buying the stock token, posting collateral, and selling the option take a few wallet approvals.</p>
        <div class="exbox">
          <div class="exbox-h">The example in this guide ${EXB}</div>
          <div>One stock token at <b>$100</b>, expiring in <b>one month</b>, Sell Call <b>$105</b> · Buy Call <b>$115</b></div>
          <div class="exbox-n"><span>Option income <b class="up">${pct(EX.apr)} a year</b></span><span>Chance it ends above the Sell Call <b>${Math.round(EX.pItm * 100)}%</b></span></div>
        </div>
        <p class="small">Every number in this guide is an example. The order screen prices your real trade with live market data.</p>
        <div class="gd-btns"><button class="btn-p" data-go="g1">See how it works</button><button class="btn-s" data-act="guideclose">Back to the order screen</button></div>
      </div>
      <figure><img class="photo" src="${desk}" alt="" loading="eager"></figure>
    </div>
  </section>

  <section class="gd-ch" id="g1">
    <h2>Why Wall Street likes this structure</h2>
    <figure class="wide"><img class="photo" src="${street}" alt="" loading="lazy"></figure>
    <p>A structured product pairs an asset, like a stock, with options to change how it pays off. Covered call ETFs, buffer ETFs, and equity-linked notes all work this way. They have stuck around for a few reasons.</p>
    <div class="cols3">
      <div class="note">
        <h3>Options tend to be priced high</h3>
        <p>Option prices usually assume the stock will move more than it ends up moving. Sellers collect that gap over time. It's called the volatility risk premium.</p>
        <div class="vbars">
          <div><span>Volatility priced in</span><i style="--w:${(EX.iv / 0.7) * 100}%"></i><b>${Math.round(EX.iv * 100)}%</b></div>
          <div><span>Actual, last 30 days</span><i class="g" style="--w:${(EX.rv / 0.7) * 100}%"></i><b>${Math.round(EX.rv * 100)}%</b></div>
          <small>Annualized ${EXB}</small>
        </div>
      </div>
      <div class="note">
        <h3>Income without a dividend</h3>
        <p>Growth stocks rarely pay dividends. Selling an option every week or month fills that gap with premium, which is a big reason retirement savers and pension funds buy covered call ETFs.</p>
      </div>
      <div class="note">
        <h3>You pick the trade-off</h3>
        <p>You decide where you start giving up gains (the Sell Call) and where that stops (the Buy Call). You give up part of a big rally and earn more when the stock drifts sideways or climbs slowly.</p>
      </div>
    </div>
  </section>

  <section class="gd-ch" id="g2">
    <h2>What happens when you place an order</h2>
    <p>You tap one button and five steps run in order. They all happen inside a vault your wallet deploys for this order, so your funds never mix with anyone else's.</p>
    <div class="flow">
      <div class="anim" id="gd-flow"></div>
      <ol class="steps" id="gd-steps">
        <li><button data-step="0"><b>Buy</b><span>Swap ETH or USDG for the stock token on Uniswap. If you already hold it, this step is skipped.</span></button></li>
        <li><button data-step="1"><b>Post collateral</b><span>Deposit the stock token on Morpho and borrow a little USDG to back the option. In the example that's ${EX.borrow.toFixed(0)} USDG per share, ${((EX.borrow / EX.S0) * 100).toFixed(0)}% of its value.</span></button></li>
        <li><button data-step="2"><b>Sell the option</b><span>Sell a call spread, a Sell Call and a Buy Call together, on CallPut. The premium lands in your vault right away: ${usd(EX.prem)} per share in the example.</span></button></li>
        <li><button data-step="3"><b>Settle</b><span>At expiration the option settles at the final price and the vault repays the USDG it borrowed.</span></button></li>
        <li><button data-step="4"><b>Start again</b><span>Leftover profit buys more of the same stock and goes into collateral, so the next round starts a little bigger.</span></button></li>
      </ol>
    </div>
  </section>

  <section class="gd-ch" id="g3">
    <h2>See what you'd earn at expiration</h2>
    <p>Drag the slider to set the price at expiration. The chart compares holding the stock on its own with holding it and running this strategy. Example: stock at $100, one-month expiration, Sell Call $105, Buy Call $115.</p>
    <div class="badge-apr">If the price ends below the $105 Sell Call, the option adds <b>+${(EX.net / EX.S0 * 100).toFixed(2)}% this month</b> <span class="sep">·</span> <b>${pct(EX.apr)} a year</b> ${EXB}</div>
    <div class="payoff">
      <svg id="gd-payoff" viewBox="0 0 880 460" role="img" aria-label="Return at expiration by price, example"></svg>
      <div class="pslider"><span>Price at expiration</span><input type="range" id="gd-px" min="0" max="1000" step="any" value="500" aria-label="Price at expiration"><b id="gd-pxv">–</b></div>
      <div class="pread">
        <div><small>Stock only</small><b id="gd-r1">–</b></div>
        <div><small>This strategy (stock + option)</small><b id="gd-r2">–</b></div>
        <div><small>Option income, this round</small><b id="gd-r3">–</b><em id="gd-r3s"></em></div>
      </div>
    </div>
    <div class="zones">
      <div data-z="a"><b>Below the Sell Call</b>You keep the whole premium. If the stock falls, you lose what the stock loses, minus the premium.</div>
      <div data-z="b"><b>Between the strikes</b>You give up the gain above the Sell Call. You still make money as the stock rises, just less than holding it alone.</div>
      <div data-z="c"><b>Above the Buy Call</b>What you give up stops at the spread width ($10 in the example). Any gain past that is yours again.</div>
    </div>
    <h3 class="sub">Repeat it every month for a year</h3>
    <p>This assumes the stock ends below the Sell Call every month. Even if its price never moves, the option income adds up to about ${pct(EX.apr)} in a year. Some months will end above the Sell Call, so expect less in practice.</p>
    <div class="anim" id="gd-year"></div>
  </section>

  <section class="gd-ch" id="g4">
    <h2>Where the income comes from, and what you give up</h2>
    <div class="cols2">
      <div class="note"><h3 class="up">What you get</h3><ul class="plain">
        <li><b>Premium from option buyers</b>Traders who want to bet on a rally buy calls on CallPut. What they pay goes into your vault.</li>
        <li><b>The volatility risk premium</b>When options price in more movement than the stock delivers, sellers keep the difference on average.</li>
        <li><b>Reinvesting</b>After settlement, leftover profit buys more of the same stock for the next round.</li>
      </ul></div>
      <div class="note"><h3 class="dn">What you give up</h3><ul class="plain">
        <li><b>Gains above the Sell Call</b>If the price ends above the Sell Call, you hand over the gain above it, up to the Buy Call.</li>
        <li><b>Morpho interest</b>You pay interest on the USDG borrowed to back the option. The loan is small, so the interest is too. Morpho pays nothing on collateral in any market, so each new vault goes into the market where borrowing USDG costs least.</li>
        <li><b>CallPut fees and gas</b>Each order pays about a 0.03% trading fee plus a small execution fee in ETH.</li>
      </ul></div>
    </div>
    <div class="wf">
      <div class="wf-h">One round, per share ${EXB}</div>
      <div class="wf-rows">
        <div><span>Premium</span><i class="up" style="--w:${(EX.prem / 3) * 100}%"></i><b class="up">+${usd(EX.prem, 3)}</b></div>
        <div><span>CallPut fee</span><i class="dn" style="--w:${(EX.fee / 3) * 100}%"></i><b class="dn">−${usd(EX.fee, 3)}</b></div>
        <div><span>Morpho interest</span><i class="dn" style="--w:${Math.max(1, (EX.int / 3) * 100)}%"></i><b class="dn">−${usd(EX.int, 3)}</b></div>
        <div class="tot"><span>You keep</span><i class="up" style="--w:${(EX.net / 3) * 100}%"></i><b class="up">+${usd(EX.net, 3)}</b></div>
      </div>
      <p class="small">You get ${usd(EX.net, 3)} now. In return, if the price climbs a lot, you could give up as much as ${usd(EX.W)}, the gap between the two strikes.</p>
    </div>
  </section>

  <section class="gd-ch" id="g5">
    <h2>The protocols it uses</h2>
    <p>Your vault is a contract your own wallet deploys. Nothing is pooled with other users. The vault calls the protocols below in its own name, and funds only go back to the owner's wallet.</p>
    <div class="protos">
      <div class="proto"><img src="${LOGOS.robinhood}" alt="" data-k="robinhood"><h3>Robinhood Chain</h3><div class="role">Network</div><p>A layer 2 network built on Arbitrum Orbit. Stock tokens are issued here, and every trade in this app happens here.</p></div>
      <div class="proto"><img src="${LOGOS.uniswap}" alt=""><h3>Uniswap v3</h3><div class="role">Buying and reinvesting</div><p>Swaps ETH or USDG into the stock token, and buys more of it with profit after settlement.</p></div>
      <div class="proto"><img src="${LOGOS.morpho}" alt=""><h3>Morpho Blue</h3><div class="role">Collateral and borrowing</div><p>Holds the stock token as collateral and lends USDG against it, all in your vault's name.</p></div>
      <div class="proto"><img src="${LOGOS.callput}" alt=""><h3>CallPut</h3><div class="role">Selling the option</div><p>Takes the call spread as one order and settles it at expiration.</p></div>
    </div>
  </section>

  <section class="gd-ch" id="g6">
    <h2>Three strategies side by side</h2>
    <p>Selling farther from today's price pays less and gives up less. Selling closer pays more, but the price is more likely to end above the Sell Call. Balanced is the example used throughout this guide.</p>
    <div class="cmp" id="gd-cmp"></div>
  </section>

  <section class="gd-ch" id="g7">
    <h2>Market risks</h2>
    <p>Options are risky and aren't suitable for all investors. This strategy carries the market risk of owning the stock, plus the risk of selling an option.</p>
    <ul class="risks">
      <li><b>You miss big rallies</b>If the price ends above the Sell Call, you give up the gain above it, up to the Buy Call. The more the stock jumps, the further you fall behind just holding it.</li>
      <li><b>You still take the drops</b>If the stock falls, you lose what the stock loses. The premium only softens that a little.</li>
      <li><b>There's a max loss</b>If the price ends above the Buy Call, the option costs you the full spread width, and you add that much USDG to repay the debt. In the example that's ${usd(EX.maxLoss)} per share.</li>
      <li><b>Getting out early costs more in choppy markets</b>When volatility jumps, options get more expensive, so buying yours back before expiration costs more.</li>
      <li><b>Prices can gap after hours and on weekends</b>While the stock market is closed the price sits still, then it can move a lot at the open. Option prices can turn against you in the meantime, so APR may be lower.</li>
      <li><b>A crash could get your collateral liquidated</b>You borrow only a small share of your collateral's value, so it's unlikely. If the stock falls far enough, though, Morpho can liquidate the collateral.</li>
      <li><b>Thin markets fill at worse prices</b>When Uniswap liquidity is thin, a swap can fill at a worse price than you expected.</li>
    </ul>
    <div class="gd-end"><button class="btn-p" data-act="guideclose">Pick a strategy</button></div>
    <p class="foot">All numbers in this guide are examples, for illustration only. Photos are AI-generated.</p>
  </section>`;
}

// ---------------------------------------------------------------- payoff chart (interactive)
const PX = { x0: 92, x1: 122 };
function payoff() {
  const svg = $('gd-payoff'), W = Math.round(Math.max(320, Math.min(880, svg.parentElement.clientWidth - 32))), H = W < 600 ? 360 : 460, ml = W < 600 ? 44 : 56, mr = W < 600 ? 62 : 92, mt = 18, mb = 56, { x0, x1 } = PX;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const ys = [rs(x0), rt(x0), rs(x1), rt(x1)], y0 = Math.floor(Math.min(...ys) * 25) / 25, y1 = Math.ceil(Math.max(...ys) * 25) / 25;
  const X = (p) => ml + ((p - x0) / (x1 - x0)) * (W - ml - mr), Y = (r) => mt + ((y1 - r) / (y1 - y0)) * (H - mt - mb);
  const pts = (f) => { const a = []; for (let p = x0; p <= x1 + 1e-9; p += 0.25) a.push(`${X(p).toFixed(1)},${Y(f(p)).toFixed(1)}`); return a.join(' '); };
  const ticks = []; for (let r = y0; r <= y1 + 1e-9; r += 0.04) ticks.push(r);
  const close = X(EX.K2) - X(EX.K1) < 90, Pc = EX.K1 + EX.net; // above Pc the spread gives back more than the premium
  const seg = (f, a, b) => { const out = []; for (let p = a; p <= b + 1e-9; p += 0.25) out.push([X(p), Y(f(p))]); return out; };
  const band = (top, bot, a, b) => [...seg(top, a, b), ...seg(bot, a, b).reverse()].map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const xc = (x0 + EX.S0) / 2, ya = Y(rs(xc)), yb = Y(rt(xc));
  $('gd-payoff').innerHTML = `
    <rect x="${ml}" y="${mt}" width="${X(EX.K1) - ml}" height="${H - mt - mb}" fill="#5fb37f" fill-opacity=".06"/>
    <rect x="${X(EX.K1)}" y="${mt}" width="${X(EX.K2) - X(EX.K1)}" height="${H - mt - mb}" fill="#e0a43b" fill-opacity=".1"/>
    <rect x="${X(EX.K2)}" y="${mt}" width="${W - mr - X(EX.K2)}" height="${H - mt - mb}" fill="#e46a5e" fill-opacity=".06"/>
    ${ticks.map((r) => `<line x1="${ml}" x2="${W - mr}" y1="${Y(r)}" y2="${Y(r)}" stroke="#fff" stroke-opacity="${Math.abs(r) < 1e-9 ? 0.25 : 0.05}"/><text x="${ml - 10}" y="${Y(r) + 4}" text-anchor="end" fill="#8e8a84" font-size="12">${pct(r, 0)}</text>`).join('')}
    <line x1="${X(EX.S0)}" x2="${X(EX.S0)}" y1="${mt}" y2="${H - mb}" stroke="#cfccc7" stroke-opacity=".35" stroke-dasharray="3 4"/><text x="${X(EX.S0)}" y="${H - mb + 18}" text-anchor="middle" fill="#bdb9b3" font-size="12">Today $100</text>
    <line x1="${X(EX.K1)}" x2="${X(EX.K1)}" y1="${mt}" y2="${H - mb}" stroke="#4a8df0" stroke-dasharray="5 4"/><text x="${X(EX.K1)}" y="${H - mb + 36}" text-anchor="${close ? 'end' : 'middle'}" dx="${close ? -4 : 0}" fill="#7fb2ff" font-size="12" font-weight="700">Sell $105</text>
    <line x1="${X(EX.K2)}" x2="${X(EX.K2)}" y1="${mt}" y2="${H - mb}" stroke="#e0a43b" stroke-dasharray="5 4"/><text x="${X(EX.K2)}" y="${H - mb + 36}" text-anchor="${close ? 'start' : 'middle'}" dx="${close ? 4 : 0}" fill="#e8b65a" font-size="12" font-weight="700">Buy $115</text>
    <polygon points="${band(rt, rs, x0, Pc)}" fill="#5fb37f" fill-opacity=".28"/>
    <polygon points="${band(rs, rt, Pc, x1)}" fill="#e46a5e" fill-opacity=".14"/>
    <polyline points="${pts(rs)}" fill="none" stroke="#8e8a84" stroke-width="2" stroke-dasharray="6 5"/>
    <polyline points="${pts(rt)}" fill="none" stroke="#ccff00" stroke-width="3.6" stroke-linejoin="round"/>
    <line x1="${X(xc)}" x2="${X(xc)}" y1="${ya - 2}" y2="${yb + 2}" stroke="#6cc08c" stroke-width="2"/>
    <path d="M${X(xc) - 5},${yb + 8} L${X(xc)},${yb + 1} L${X(xc) + 5},${yb + 8}" fill="none" stroke="#6cc08c" stroke-width="2"/>
    ${W < 600
    ? `<text x="${ml + 8}" y="${mt + 18}" fill="#6cc08c" font-size="12.5" font-weight="700">Option income +${(EX.net / EX.S0 * 100).toFixed(2)}% (1 month)</text>`
    : `<text x="${X(xc) + 12}" y="${ya + 26}" fill="#6cc08c" font-size="15" font-weight="700">Option income +${(EX.net / EX.S0 * 100).toFixed(2)}%</text><text x="${X(xc) + 12}" y="${ya + 46}" fill="#6cc08c" fill-opacity=".85" font-size="13">in 1 month · ${pct(EX.apr)} a year</text>`}
    <text x="${W - mr + 8}" y="${Y(rs(x1)) + 4}" fill="#a9a59f" font-size="12.5">Stock only</text>
    <text x="${W - mr + 8}" y="${Y(rt(x1)) + 4}" fill="#ccff00" font-size="12.5" font-weight="700">This strategy</text>
    <g id="gd-mk"><line id="gd-mkl" y1="${mt}" y2="${H - mb}" stroke="#ecebe8" stroke-opacity=".5"/><circle id="gd-mk1" r="5" fill="#8e8a84"/><circle id="gd-mk2" r="6" fill="#ccff00" stroke="#130f09" stroke-width="2"/></g>`;
  payoff.X = X; payoff.Y = Y;
  $('gd-px').value = String(((EX.S0 - x0) / (x1 - x0)) * 1000);
  marker();
}
function marker() {
  const { x0, x1 } = PX, P = x0 + ((x1 - x0) * Number($('gd-px').value)) / 1000, a = rs(P), b = rt(P), d = b - a, X = payoff.X, Y = payoff.Y;
  $('gd-mkl').setAttribute('x1', X(P)); $('gd-mkl').setAttribute('x2', X(P));
  $('gd-mk1').setAttribute('cx', X(P)); $('gd-mk1').setAttribute('cy', Y(a));
  $('gd-mk2').setAttribute('cx', X(P)); $('gd-mk2').setAttribute('cy', Y(b));
  $('gd-pxv').textContent = `$${P.toFixed(2)} (${pct(a)})`;
  const set = (id, r) => { const el = $(id); el.textContent = pct(r, 2); el.className = r >= 0 ? 'up' : 'dn'; };
  set('gd-r1', a); set('gd-r2', b); set('gd-r3', d);
  $('gd-r3s').textContent = d > 0 ? `${pct(d * (365 / EX.days))} a year` : 'You give up part of the gain above the Sell Call';
  document.querySelectorAll('.zones [data-z]').forEach((z) => z.classList.toggle('on', z.dataset.z === (P < EX.K1 ? 'a' : P < EX.K2 ? 'b' : 'c')));
}

// ---------------------------------------------------------------- strategy bubbles (static)
function bubbles() {
  const bar = (label, v, max, color, txt) => `<div class="cmp-m"><span>${label}</span><i style="--w:${Math.min(100, (v / max) * 100).toFixed(1)}%;background:${color}"></i><b>${txt}</b></div>`;
  $('gd-cmp').innerHTML = STRATS.map((s) => `<div class="cmp-row${s.name === 'Balanced' ? ' on' : ''}">
    <div class="cmp-n"><b>${s.name}</b><small>Sell $${s.k1} · Buy $${s.k2}</small></div>
    ${bar('Option income APR', s.apr, 0.45, '#5fb37f', pct(s.apr))}
    ${bar('Chance above Sell Call', s.p, 0.5, '#e0a43b', `${Math.round(s.p * 100)}%`)}
    ${bar('Max loss', s.loss, 0.1, '#e46a5e', `${(s.loss * 100).toFixed(1)}%`)}
  </div>`).join('') + `<p class="small">One-month expiration, stock at $100 ${EXB} · Max loss is a share of the stock's value, if the price ends above the Buy Call.</p>`;
}

// ---------------------------------------------------------------- protocol names → logo + name
const NAMES = /(Robinhood Chain|Uniswap(?: v3)?|Morpho(?: Blue)?|CallPut|Arbitrum(?: Orbit)?)/g;
const keyOf = (n) => (n.startsWith('Robinhood') ? 'robinhood' : n.startsWith('Uniswap') ? 'uniswap' : n.startsWith('Morpho') ? 'morpho' : n.startsWith('CallPut') ? 'callput' : 'arbitrum');
function logoNames(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest('svg, script, style, .proto h3, .anim') ? NodeFilter.FILTER_REJECT : NAMES.test(t.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
  const hits = [];
  while (walk.nextNode()) hits.push(walk.currentNode);
  for (const t of hits) {
    NAMES.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of t.data.matchAll(NAMES)) {
      frag.append(t.data.slice(last, m.index));
      const s = document.createElement('span'), k = keyOf(m[0]);
      s.className = 'pn';
      s.innerHTML = `<img src="${LOGOS[k]}" alt="" data-k="${k}">${m[0]}`;
      frag.append(s);
      last = m.index + m[0].length;
    }
    frag.append(t.data.slice(last));
    t.replaceWith(frag);
  }
}

// ---------------------------------------------------------------- open / close
let io = null, flow = null, year = null, yio = null, wired = false;
export function openGuide() {
  const g = $('guide');
  $('gd-rail').innerHTML = SECTIONS.map(([id, t], i) => `<button data-go="${id}"><span>${i}</span>${t}</button>`).join('');
  $('gd-scroll').innerHTML = html();
  logoNames($('gd-scroll'));
  g.hidden = false; // shown first: the charts and players size themselves from the visible layout
  payoff(); bubbles();
  document.body.style.overflow = 'hidden';
  $('gd-scroll').scrollTop = 0;
  const steps = [...document.querySelectorAll('#gd-steps [data-step]')];
  flow = mountFlow($('gd-flow'), LOGOS, (i) => steps.forEach((b) => b.setAttribute('aria-current', String(Number(b.dataset.step) === i))));
  year = mountYear($('gd-year'), EX.net / EX.S0, 12);
  yio?.disconnect();
  yio = new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) year?.seek(0); }, { root: $('gd-scroll'), threshold: 0.6 });
  yio.observe($('gd-year'));
  observe();
  if (!wired) {
    wired = true;
    g.addEventListener('click', (e) => {
      const go = e.target.closest('[data-go]');
      if (go) { e.preventDefault(); $(go.dataset.go)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      const st = e.target.closest('[data-step]');
      if (st) flow?.seek(Number(st.dataset.step) * STEP + 2);
    });
    g.addEventListener('input', (e) => { if (e.target.id === 'gd-px') marker(); });
    $('gd-scroll').addEventListener('scroll', () => {
      const s = $('gd-scroll');
      $('gd-bar').style.width = `${(s.scrollTop / Math.max(1, s.scrollHeight - s.clientHeight)) * 100}%`;
    }, { passive: true });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('guide').hidden) closeGuide(); });
  }
  $('gd-bar').style.width = '0%';
  g.querySelector('.gd-x')?.focus();
}

function observe() {
  io?.disconnect();
  const rail = [...document.querySelectorAll('#gd-rail [data-go]')];
  io = new IntersectionObserver((ents) => {
    for (const en of ents) if (en.isIntersecting) rail.forEach((b) => b.setAttribute('aria-current', String(b.dataset.go === en.target.id)));
  }, { root: $('gd-scroll'), rootMargin: '-38% 0px -58% 0px' });
  document.querySelectorAll('.gd-ch').forEach((s) => io.observe(s));
}

export function closeGuide() {
  const g = $('guide');
  if (!g || g.hidden) return;
  io?.disconnect(); yio?.disconnect();
  unmountAll(); flow = null; year = null;
  g.hidden = true;
  $('gd-scroll').innerHTML = '';
  document.body.style.overflow = '';
}
