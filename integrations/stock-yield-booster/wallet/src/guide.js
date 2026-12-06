// Full-screen guide. Its numbers are the order screen's own estimates (main.js guideData): the asset, expiration and
// strategy on screen, priced with the same CallPut volatility snapshot, Morpho borrow rate and steakUSDG yield, for one
// token of collateral. Until the screen has loaded live prices it shows a dated snapshot (FALLBACK) and swaps in the
// live numbers once they arrive. Animations are Remotion compositions (guide-anim.jsx); protocol names get their logos.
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
// guideData() output captured on mainnet when this build was made, per asset; shown only until live numbers load.
const FALLBACK = {"NVDA":{"live":false,"at":1796463665,"asset":"NVDA","sym":"NVDA","stock":true,"spot":134.358,"expiry":1797008400,"expTxt":"Fri 12/11 17:00 UTC","snap":"Dec 5, 09:40","rv":1.22169,"rvDays":30,"strats":[{"name":"Conservative","k1":150,"k2":155,"sel":false,"prem":0.43819,"fee":0.0399852,"int":2.8899e-05,"dep":0.000595615,"maxLoss":4.56181,"apr":0.171823,"pItm":0.123705,"iv":0.752,"rate":0.000304187,"apy":0.0367533,"days":6.3048},{"name":"Balanced","k1":140,"k2":145,"sel":true,"prem":1.42024,"fee":0.0399852,"int":2.8899e-05,"dep":0.00121908,"maxLoss":3.57976,"apr":0.595238,"pItm":0.326766,"iv":0.773,"rate":0.000304187,"apy":0.0367533,"days":6.3048}]},"ETH":{"live":false,"at":1796463673,"asset":"ETH","sym":"ETH","stock":false,"spot":1387.6,"expiry":1796976000,"expTxt":"Fri 12/11 08:00 UTC","snap":"Dec 5, 09:40","rv":0.772625,"rvDays":31,"strats":[{"name":"Conservative","k1":1500,"k2":1550,"sel":false,"prem":9.63724,"fee":0.412844,"int":0.0107035,"dep":0.00873969,"maxLoss":40.3628,"apr":0.409109,"pItm":0.240872,"iv":0.9417,"rate":0.0119791,"apy":0.0367533,"days":5.92971},{"name":"Balanced","k1":1450,"k2":1500,"sel":true,"prem":15.0818,"fee":0.412844,"int":0.0107035,"dep":0.0119906,"maxLoss":34.9182,"apr":0.650775,"pItm":0.338306,"iv":0.9543,"rate":0.0119791,"apy":0.0367533,"days":5.92971}]}};

// The card rounds each item first, so the round adds up exactly as shown; rates and APRs use the unrounded values.
let EX = null, STRATS = [], SRC = null;
function setExample(d) {
  const dp = d.strats.some((s) => s.prem >= 10) ? 2 : 3, rr = (v) => Number(v.toFixed(dp));
  const ri = (v) => (v > 0 && v < 0.5 * 10 ** -dp ? Number(v.toPrecision(2)) : rr(v)); // a tiny cost keeps two digits instead of showing 0
  STRATS = d.strats.map((s) => {
    const prem = ri(s.prem), dep = ri(s.dep), fee = ri(s.fee), int = ri(s.int);
    return { ...s, c: { prem, dep, fee, int, net: rr(prem + dep - fee - int) }, loss: s.maxLoss / d.spot };
  });
  const x = STRATS.find((s) => s.sel) ?? STRATS.find((s) => s.name === 'Balanced') ?? STRATS[0];
  EX = {
    ...d, dp, S0: d.spot, K1: x.k1, K2: x.k2, W: x.k2 - x.k1, name: x.name, days: x.days, ...x.c,
    ret: (x.prem + x.dep - x.fee - x.int) / d.spot, apr: x.apr, pItm: x.pItm, iv: x.iv, rate: x.rate, apy: x.apy,
    borrow: (x.k2 - x.k1) * 1.1, maxLoss: x.maxLoss, U: d.stock ? 'share' : d.sym,
  };
}

const $ = (id) => document.getElementById(id);
const pct = (r, d = 1) => `${r >= 0 ? '+' : '−'}${Math.abs(r * 100).toFixed(d)}%`;
const usd = (v, d = 2) => `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const px = (v) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`; // prices and strikes: $140, $3,100, $134.36
const tok = (v) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
const pct2 = (r) => `${(r * 100).toFixed(2)}%`;
const dur = (days) => (days >= 1.5 ? `${Math.round(days)} days` : `${Math.max(1, Math.round(days * 24))} hours`);
const term = (days) => (days >= 1.5 ? `${Math.round(days)}-day` : `${Math.max(1, Math.round(days * 24))}-hour`);
const EXB = '<span class="ex">Estimate</span>';
const cell = (v) => (v > 0 && v < 0.5 * 10 ** -EX.dp ? `$${v < 1e-6 ? '0.000001' : String(v)}` : usd(v, EX.dp)); // card amounts
const wfw = (v) => Math.max(1, (v / (EX.prem + EX.dep)) * 100).toFixed(1); // bar width in the per-share breakdown; all income = full
const rs = (P) => P / EX.S0 - 1;
const rt = (P) => (P - EX.S0 + EX.S0 * EX.ret - Math.min(Math.max(P - EX.K1, 0), EX.W)) / EX.S0;
const weekly = () => EX.days <= 10; // short options roll weekly in the year view, longer ones monthly
const vw = (v) => ((v / (Math.max(EX.iv, EX.rv ?? 0) * 1.15)) * 100).toFixed(1); // volatility bar width
const unitTxt = () => (EX.stock ? `${EX.sym} share` : `1 ${EX.sym}`);

const SECTIONS = [['g0', 'Start'], ['g1', 'Why it\'s used'], ['g2', 'How it works'], ['g3', 'At expiration'], ['g4', 'The money'], ['g5', 'Protocols'], ['g6', 'Strategies'], ['g7', 'Market risks']];

function html() {
  return `
  <section class="gd-ch gd-hero" id="g0">
    <h2>Earn option premium<br>on ${EX.stock ? 'stock' : EX.sym} you hold</h2>
    <div class="hero-grid">
      <div class="hero-txt">
        <p>You keep your ${EX.stock ? 'stock' : EX.sym}. You sell someone the right to the gain above a set price, and they pay you for it up front in USDG. On Wall Street this is called a covered call.</p>
        <p>This console runs that trade on Robinhood Chain. Buying the ${EX.stock ? 'stock token' : 'token'}, posting collateral, and selling the option take a few wallet approvals.</p>
        <div class="exbox">
          <div class="exbox-h">The example in this guide: ${EX.name} ${EXB}</div>
          <div>1 ${EX.sym} at <b>${px(EX.S0)}</b>, a <b>${term(EX.days)}</b> option expiring ${EX.expTxt}, Sell Call <b>${px(EX.K1)}</b> · Buy Call <b>${px(EX.K2)}</b></div>
          <div class="exbox-n"><span>Option income <b class="up">${pct(EX.apr)} a year</b></span><span>Chance it ends above the Sell Call <b>${Math.round(EX.pItm * 100)}%</b></span></div>
        </div>
        <p class="small">${EX.live
    ? `These are the order screen's numbers right now for the strategy picked there, worked out for one ${EX.U}. They use CallPut's volatility snapshot from ${EX.snap}, the Morpho borrow rate and the steakUSDG yield. They're estimates: the actual premium is set when your order fills.`
    : `These numbers are a snapshot from ${new Date(EX.at * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZoneName: 'short' })}. They switch to the order screen's live numbers as soon as it has loaded them.`}</p>
        <div class="gd-btns"><button class="btn-p" data-go="g1">See how it works</button><button class="btn-s" data-act="guideclose">Back to the order screen</button></div>
      </div>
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
          <div><span>Volatility priced in</span><i style="--w:${vw(EX.iv)}%"></i><b>${Math.round(EX.iv * 100)}%</b></div>
          ${EX.rv != null ? `<div><span>Actual, last ${EX.rvDays} days</span><i class="g" style="--w:${vw(EX.rv)}%"></i><b>${Math.round(EX.rv * 100)}%</b></div>` : ''}
          <small>${EX.sym}, annualized: CallPut at the Sell Call${EX.rv != null ? ', daily closes of the price feed' : ''} ${EXB}</small>
        </div>
        ${EX.rv == null ? '' : EX.iv > EX.rv
    ? `<p class="small">Right now CallPut prices in more movement than ${EX.sym} has delivered.</p>`
    : `<p class="small">Right now it's the other way around: ${EX.sym} has moved more than CallPut prices in, so the premium is thin for the risk.</p>`}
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
        <li><button data-step="0"><b>Buy</b><span>${EX.stock ? 'Swap ETH or USDG for the stock token on Uniswap' : `Wrap ETH into WETH, or swap USDG for it on Uniswap`}. If you already hold it, this step is skipped.</span></button></li>
        <li><button data-step="1"><b>Post collateral</b><span>Deposit the ${EX.stock ? 'stock token' : 'WETH'} on Morpho and borrow a little USDG to back the option. Here that's ${tok(EX.borrow)} USDG per ${EX.U}, ${((EX.borrow / EX.S0) * 100).toFixed(1)}% of its value.</span></button></li>
        <li><button data-step="2"><b>Sell the option</b><span>Sell a call spread, a Sell Call and a Buy Call together, on CallPut. The premium lands in your vault right away: ${usd(EX.prem)} per ${EX.U} here.</span></button></li>
        <li><button data-step="3"><b>Settle</b><span>At expiration the option settles at the final price and the vault repays the USDG it borrowed.</span></button></li>
        <li><button data-step="4"><b>Start again</b><span>Leftover profit buys more of the same stock and goes into collateral, so the next round starts a little bigger.</span></button></li>
      </ol>
    </div>
  </section>

  <section class="gd-ch" id="g3">
    <h2>See what you'd earn at expiration</h2>
    <p>Drag the slider to set the price at expiration. The chart compares holding ${EX.sym} on its own with holding it and running this strategy: ${EX.sym} at ${px(EX.S0)} today, a ${term(EX.days)} option, Sell Call ${px(EX.K1)}, Buy Call ${px(EX.K2)}.</p>
    <div class="badge-apr">If the price ends below the ${px(EX.K1)} Sell Call, the option adds <b>+${(EX.ret * 100).toFixed(2)}% in ${dur(EX.days)}</b> <span class="sep">·</span> <b>${pct(EX.apr)} a year</b> ${EXB}</div>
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
      <div data-z="c"><b>Above the Buy Call</b>What you give up stops at the spread width (${usd(EX.W)} here). Any gain past that is yours again.</div>
    </div>
    <h3 class="sub">Keep it going for a year</h3>
    <p>This assumes every round ends below the Sell Call and pays the same premium. Even if the price never moves, the option income adds up to about ${pct(EX.apr)} in a year. Some rounds will end above the Sell Call, so expect less in practice.</p>
    <div class="anim" id="gd-year"></div>
  </section>

  <section class="gd-ch" id="g4">
    <h2>Where the income comes from, and what you give up</h2>
    <div class="cols2">
      <div class="note"><h3 class="up">What you get</h3><ul class="plain">
        <li><b>Premium from option buyers</b>Traders who want to bet on a rally buy calls on CallPut. What they pay goes into your vault.</li>
        <li><b>Morpho deposit interest</b>Your vault parks its idle USDG, the borrow buffer and the premium, in steakUSDG, a Morpho USDG vault. It earns interest there until a step needs it.</li>
        <li><b>The volatility risk premium</b>When options price in more movement than the stock delivers, sellers keep the difference on average.</li>
        <li><b>Reinvesting</b>After settlement, leftover profit buys more of the same stock for the next round.</li>
      </ul></div>
      <div class="note"><h3 class="dn">What you give up</h3><ul class="plain">
        <li><b>Gains above the Sell Call</b>If the price ends above the Sell Call, you hand over the gain above it, up to the Buy Call.</li>
        <li><b>Morpho borrowing interest</b>You pay interest on the USDG borrowed to back the option. The loan is small, so the interest is too. Morpho pays nothing on collateral in any market, so each new vault goes into the market where borrowing USDG costs least.</li>
        <li><b>CallPut fees and gas</b>Each order pays about a 0.03% trading fee plus a small execution fee in ETH.</li>
      </ul></div>
    </div>
    <div class="wf">
      <div class="wf-h">One round, per ${unitTxt()} ${EXB}</div>
      <div class="wf-rows">
        <div><span>CallPut options premium</span><i class="up" style="--w:${wfw(EX.prem)}%"></i><b class="up">+${cell(EX.prem)}</b></div>
        <div><span>Morpho deposit interest</span><i class="up" style="--w:${wfw(EX.dep)}%"></i><b class="up">+${cell(EX.dep)}</b></div>
        <div><span>CallPut fee</span><i class="dn" style="--w:${wfw(EX.fee)}%"></i><b class="dn">−${cell(EX.fee)}</b></div>
        <div><span>Morpho borrowing interest</span><i class="dn" style="--w:${wfw(EX.int)}%"></i><b class="dn">−${cell(EX.int)}</b></div>
        <div class="tot"><span>You keep</span><i class="${EX.net < 0 ? 'dn' : 'up'}" style="--w:${wfw(Math.abs(EX.net))}%"></i><b class="${EX.net < 0 ? 'dn' : 'up'}">${EX.net < 0 ? '−' : '+'}${usd(Math.abs(EX.net), EX.dp)}</b></div>
      </div>
      <p class="small">You keep ${usd(EX.net, EX.dp)} for the ${dur(EX.days)} to expiration, ${pct(EX.apr)} a year on ${px(EX.S0)}. In return, if the price climbs a lot, you could give up as much as ${usd(EX.W)}, the gap between the two strikes.</p>
      <p class="small wf-note">Premium: CallPut's price for the ${px(EX.K1)} / ${px(EX.K2)} spread. ${tok(EX.borrow)} USDG borrowed at ${pct2(EX.rate)} a year. ${EX.apy > 0 ? `Idle USDG (the ${tok(EX.W * 0.1)} USDG buffer plus the premium) earning ${pct2(EX.apy)} a year in steakUSDG.` : 'Idle USDG earns nothing here.'} All for ${dur(EX.days)}, the same as the order screen.</p>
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
    <h2>The strategies side by side</h2>
    <p>Selling farther from today's price pays less and gives up less. Selling closer pays more, but the price is more likely to end above the Sell Call. ${EX.name}, the strategy picked on the order screen, is the example used throughout this guide.${STRATS.length < 3 ? ' Strategies with the same strikes are shown once, as on the order screen.' : ''}</p>
    <div class="cmp" id="gd-cmp"></div>
  </section>

  <section class="gd-ch" id="g7">
    <h2>Market risks</h2>
    <p>Options are risky and aren't suitable for all investors. This strategy carries the market risk of owning the stock, plus the risk of selling an option.</p>
    <ul class="risks">
      <li><b>You miss big rallies</b>If the price ends above the Sell Call, you give up the gain above it, up to the Buy Call. The more the stock jumps, the further you fall behind just holding it.</li>
      <li><b>You still take the drops</b>If the stock falls, you lose what the stock loses. The premium only softens that a little.</li>
      <li><b>There's a max loss</b>If the price ends above the Buy Call, the option costs you the full spread width, and you add that much USDG to repay the debt. Here that's ${usd(EX.maxLoss)} per ${EX.U}.</li>
      <li><b>Getting out early costs more in choppy markets</b>When volatility jumps, options get more expensive, so buying yours back before expiration costs more.</li>
      <li><b>Prices can gap after hours and on weekends</b>While the stock market is closed the price sits still, then it can move a lot at the open. Option prices can turn against you in the meantime, so APR may be lower.</li>
      <li><b>A crash could get your collateral liquidated</b>You borrow only a small share of your collateral's value, so it's unlikely. If the stock falls far enough, though, Morpho can liquidate the collateral.</li>
      <li><b>Thin markets fill at worse prices</b>When Uniswap liquidity is thin, a swap can fill at a worse price than you expected.</li>
    </ul>
    <div class="gd-end"><button class="btn-p" data-act="guideclose">Pick a strategy</button></div>
    <p class="foot">The numbers in this guide are the order screen's estimates, for illustration only. The photo is AI-generated.</p>
  </section>`;
}

// ---------------------------------------------------------------- payoff chart (interactive)
// Price range: from a little below today to a little past the Buy Call, scaled to the example's own prices.
const PX = () => { const span = Math.max(EX.K2 - EX.S0, EX.S0 * 0.05); return { x0: EX.S0 - span * 0.8, x1: EX.K2 + span * 0.6 }; };
function payoff() {
  const svg = $('gd-payoff'), W = Math.round(Math.max(320, Math.min(880, svg.parentElement.clientWidth - 32))), H = W < 600 ? 360 : 460, ml = W < 600 ? 44 : 56, mr = W < 600 ? 62 : 92, mt = 18, mb = 56, { x0, x1 } = PX();
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const ys = [rs(x0), rt(x0), rs(x1), rt(x1)], lo = Math.min(...ys), hi = Math.max(...ys);
  const step = [0.005, 0.01, 0.02, 0.025, 0.04, 0.05, 0.1, 0.2, 0.5].find((s) => (hi - lo) / s <= 7) ?? 1, tdp = step < 0.01 ? 1 : 0;
  const y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step, dx = (x1 - x0) / 240;
  const X = (p) => ml + ((p - x0) / (x1 - x0)) * (W - ml - mr), Y = (r) => mt + ((y1 - r) / (y1 - y0)) * (H - mt - mb);
  const pts = (f) => { const a = []; for (let p = x0; p <= x1 + 1e-9; p += dx) a.push(`${X(p).toFixed(1)},${Y(f(p)).toFixed(1)}`); return a.join(' '); };
  const ticks = []; for (let r = y0; r <= y1 + 1e-9; r += step) ticks.push(r);
  const close = X(EX.K2) - X(EX.K1) < 90, Pc = EX.K1 + EX.S0 * EX.ret; // above Pc the spread gives back more than the premium
  const seg = (f, a, b) => { const out = []; for (let p = a; p <= b + 1e-9; p += dx) out.push([X(p), Y(f(p))]); return out; };
  const band = (top, bot, a, b) => [...seg(top, a, b), ...seg(bot, a, b).reverse()].map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const xc = (x0 + EX.S0) / 2, ya = Y(rs(xc)), yb = Y(rt(xc));
  $('gd-payoff').innerHTML = `
    <rect x="${ml}" y="${mt}" width="${X(EX.K1) - ml}" height="${H - mt - mb}" fill="#5fb37f" fill-opacity=".06"/>
    <rect x="${X(EX.K1)}" y="${mt}" width="${X(EX.K2) - X(EX.K1)}" height="${H - mt - mb}" fill="#e0a43b" fill-opacity=".1"/>
    <rect x="${X(EX.K2)}" y="${mt}" width="${W - mr - X(EX.K2)}" height="${H - mt - mb}" fill="#e46a5e" fill-opacity=".06"/>
    ${ticks.map((r) => `<line x1="${ml}" x2="${W - mr}" y1="${Y(r)}" y2="${Y(r)}" stroke="#fff" stroke-opacity="${Math.abs(r) < 1e-9 ? 0.25 : 0.05}"/><text x="${ml - 10}" y="${Y(r) + 4}" text-anchor="end" fill="#8e8a84" font-size="12">${Math.abs(r) < 1e-9 ? '0%' : pct(r, tdp)}</text>`).join('')}
    <line x1="${X(EX.S0)}" x2="${X(EX.S0)}" y1="${mt}" y2="${H - mb}" stroke="#cfccc7" stroke-opacity=".35" stroke-dasharray="3 4"/><text x="${X(EX.S0)}" y="${H - mb + 18}" text-anchor="middle" fill="#bdb9b3" font-size="12">Today ${px(EX.S0)}</text>
    <line x1="${X(EX.K1)}" x2="${X(EX.K1)}" y1="${mt}" y2="${H - mb}" stroke="#4a8df0" stroke-dasharray="5 4"/><text x="${X(EX.K1)}" y="${H - mb + 36}" text-anchor="${close ? 'end' : 'middle'}" dx="${close ? -4 : 0}" fill="#7fb2ff" font-size="12" font-weight="700">Sell ${px(EX.K1)}</text>
    <line x1="${X(EX.K2)}" x2="${X(EX.K2)}" y1="${mt}" y2="${H - mb}" stroke="#e0a43b" stroke-dasharray="5 4"/><text x="${X(EX.K2)}" y="${H - mb + 36}" text-anchor="${close ? 'start' : 'middle'}" dx="${close ? 4 : 0}" fill="#e8b65a" font-size="12" font-weight="700">Buy ${px(EX.K2)}</text>
    <polygon points="${band(rt, rs, x0, Pc)}" fill="#5fb37f" fill-opacity=".28"/>
    <polygon points="${band(rs, rt, Pc, x1)}" fill="#e46a5e" fill-opacity=".14"/>
    <polyline points="${pts(rs)}" fill="none" stroke="#8e8a84" stroke-width="2" stroke-dasharray="6 5"/>
    <polyline points="${pts(rt)}" fill="none" stroke="#ccff00" stroke-width="3.6" stroke-linejoin="round"/>
    <line x1="${X(xc)}" x2="${X(xc)}" y1="${ya - 2}" y2="${yb + 2}" stroke="#6cc08c" stroke-width="2"/>
    <path d="M${X(xc) - 5},${yb + 8} L${X(xc)},${yb + 1} L${X(xc) + 5},${yb + 8}" fill="none" stroke="#6cc08c" stroke-width="2"/>
    ${W < 600
    ? `<text x="${ml + 8}" y="${mt + 18}" fill="#6cc08c" font-size="12.5" font-weight="700">Option income +${(EX.ret * 100).toFixed(2)}% (${dur(EX.days)})</text>`
    : `<text x="${ml + 14}" y="${mt + 28}" fill="#6cc08c" font-size="15" font-weight="700">Option income +${(EX.ret * 100).toFixed(2)}%</text><text x="${ml + 14}" y="${mt + 48}" fill="#6cc08c" fill-opacity=".85" font-size="13">in ${dur(EX.days)} · ${pct(EX.apr)} a year</text>`}
    <text x="${W - mr + 8}" y="${Y(rs(x1)) + 4}" fill="#a9a59f" font-size="12.5">Stock only</text>
    <text x="${W - mr + 8}" y="${Y(rt(x1)) + 4}" fill="#ccff00" font-size="12.5" font-weight="700">This strategy</text>
    <g id="gd-mk"><line id="gd-mkl" y1="${mt}" y2="${H - mb}" stroke="#ecebe8" stroke-opacity=".5"/><circle id="gd-mk1" r="5" fill="#8e8a84"/><circle id="gd-mk2" r="6" fill="#ccff00" stroke="#130f09" stroke-width="2"/></g>`;
  payoff.X = X; payoff.Y = Y;
  $('gd-px').value = String(((EX.S0 - x0) / (x1 - x0)) * 1000);
  marker();
}
function marker() {
  const { x0, x1 } = PX(), P = x0 + ((x1 - x0) * Number($('gd-px').value)) / 1000, a = rs(P), b = rt(P), d = b - a, X = payoff.X, Y = payoff.Y;
  $('gd-mkl').setAttribute('x1', X(P)); $('gd-mkl').setAttribute('x2', X(P));
  $('gd-mk1').setAttribute('cx', X(P)); $('gd-mk1').setAttribute('cy', Y(a));
  $('gd-mk2').setAttribute('cx', X(P)); $('gd-mk2').setAttribute('cy', Y(b));
  $('gd-pxv').textContent = `${usd(P)} (${pct(a)})`;
  const set = (id, r) => { const el = $(id); el.textContent = pct(r, 2); el.className = r >= 0 ? 'up' : 'dn'; };
  set('gd-r1', a); set('gd-r2', b); set('gd-r3', d);
  $('gd-r3s').textContent = d > 0 ? `${pct(d * (365 / EX.days))} a year` : 'You give up part of the gain above the Sell Call';
  document.querySelectorAll('.zones [data-z]').forEach((z) => z.classList.toggle('on', z.dataset.z === (P < EX.K1 ? 'a' : P < EX.K2 ? 'b' : 'c')));
}

// ---------------------------------------------------------------- strategy bubbles (static)
function bubbles() {
  const bar = (label, v, max, color, txt) => `<div class="cmp-m"><span>${label}</span><i style="--w:${Math.max(0, Math.min(100, (v / max) * 100)).toFixed(1)}%;background:${color}"></i><b>${txt}</b></div>`;
  const top = (f) => Math.max(...STRATS.map(f), 1e-9) * 1.15;
  $('gd-cmp').innerHTML = STRATS.map((s) => `<div class="cmp-row${s.name === EX.name ? ' on' : ''}">
    <div class="cmp-n"><b>${s.name}</b><small>Sell ${px(s.k1)} · Buy ${px(s.k2)}</small></div>
    ${bar('Option income APR', s.apr, top((x) => x.apr), '#5fb37f', pct(s.apr))}
    ${bar('Chance above Sell Call', s.pItm, top((x) => x.pItm), '#e0a43b', `${Math.round(s.pItm * 100)}%`)}
    ${bar('Max loss', s.loss, top((x) => x.loss), '#e46a5e', `${(s.loss * 100).toFixed(1)}%`)}
  </div>`).join('') + `<p class="small">${EX.sym} at ${px(EX.S0)}, the ${term(EX.days)} option expiring ${EX.expTxt} ${EXB} · Max loss is a share of ${EX.stock ? "the stock's" : `${EX.sym}'s`} value, if the price ends above the Buy Call.</p>`;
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
// The guide opened on the snapshot and is still showing it: main.js calls openGuide(live, asset, true) once it can.
export const guideWantsLive = () => SRC === 'snapshot' && !!$('guide') && !$('guide').hidden;
// `live` is guideData() from main.js (null until the order screen has prices); `refresh` repaints an open guide in place.
export function openGuide(live, asset, refresh = false) {
  const snap = FALLBACK[asset] ?? FALLBACK.NVDA ?? Object.values(FALLBACK)[0];
  if (!live && !snap) return;
  setExample(live ?? snap);
  SRC = live ? 'live' : 'snapshot';
  const g = $('guide'), sc = $('gd-scroll');
  // On a refresh, keep the reader at the same spot in the section they're reading (text above it may change length).
  const at = refresh ? [...document.querySelectorAll('.gd-ch')].filter((c) => c.offsetTop <= sc.scrollTop + 1).pop() : null;
  const anchor = at ? { id: at.id, off: sc.scrollTop - at.offsetTop } : null;
  if (refresh) { io?.disconnect(); yio?.disconnect(); unmountAll(); }
  g.dataset.src = SRC;
  $('gd-exnote').innerHTML = live ? '<span class="l">Live numbers from the order screen</span><span class="s">Live numbers</span>'
    : '<span class="l">Snapshot numbers until live prices load</span><span class="s">Snapshot</span>';
  $('gd-rail').innerHTML = SECTIONS.map(([id, t], i) => `<button data-go="${id}"><span>${i}</span>${t}</button>`).join('');
  $('gd-scroll').innerHTML = html();
  logoNames($('gd-scroll'));
  g.hidden = false; // shown first: the charts and players size themselves from the visible layout
  payoff(); bubbles();
  document.body.style.overflow = 'hidden';
  sc.scrollTop = anchor ? $(anchor.id).offsetTop + anchor.off : 0;
  const steps = [...document.querySelectorAll('#gd-steps [data-step]')];
  flow = mountFlow($('gd-flow'), LOGOS, (i) => steps.forEach((b) => b.setAttribute('aria-current', String(Number(b.dataset.step) === i))), {
    sym: EX.sym, stock: EX.stock, borrow: tok(EX.borrow), k1: px(EX.K1), k2: px(EX.K2), term: term(EX.days), prem: usd(EX.prem),
  });
  const wk = weekly();
  year = mountYear($('gd-year'), EX.ret * (wk ? 7 : 365 / 12) / EX.days, wk ? 52 : 12);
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
  if (refresh) return;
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
  unmountAll(); flow = null; year = null; SRC = null;
  g.hidden = true;
  $('gd-scroll').innerHTML = '';
  document.body.style.overflow = '';
}
