// Guide animations, built with Remotion and played in the page with @remotion/player.
// Two compositions: the five steps an order runs through (Flow) and a year of weekly premiums (Year).
// The numbers come from the guide's example (the order screen's estimates), passed in as props.
import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Player } from '@remotion/player';
import { AbsoluteFill, Easing, Img, interpolate, useCurrentFrame } from 'remotion';

const C = { bg: '#130f09', card: '#1c180d', line: '#35322d', ink: '#ecebe8', mute: '#9a978f', blue: '#ccff00', amber: '#e0a43b', green: '#5fb37f' }; // blue = the active path, Robin Neon
const FONT = '"Noto Sans KR","Host Grotesk",-apple-system,sans-serif';
export const STEP = 96; // frames per step in Flow (30 fps)

const ease = Easing.bezier(0.45, 0, 0.2, 1);
const prog = (f, a, b) => interpolate(f, [a, b], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
const fade = (f, a, b) => interpolate(f, [a, b], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
const bez = (p0, c, p1, t) => [(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]];

// ---------------------------------------------------------------- Flow
// Two layouts of the same scene: wide (960x540) for desktop, tall (600x800) for phones.
const LAYOUT = {
  wide: {
    W: 960, H: 540,
    N: { w: [135, 290], u: [390, 135], v: [470, 330], m: [810, 150], c: [810, 420] },
    E: { wu: [230, 170], uv: [470, 220], vm: [640, 190], mv: [700, 280], vc: [640, 450], cv: [690, 380], vu: [400, 260] },
  },
  tall: {
    W: 600, H: 800,
    N: { w: [160, 150], u: [440, 150], v: [300, 380], m: [160, 600], c: [440, 600] },
    E: { wu: [300, 80], uv: [440, 280], vm: [170, 480], mv: [290, 520], vc: [430, 480], cv: [310, 520], vu: [320, 250] },
  },
};
const NODE = {
  w: { t: 'My wallet', s: 'ETH · USDG', icon: 'wallet' },
  u: { t: 'Uniswap', s: 'Buys the stock', logo: 'uniswap' },
  v: { t: 'My vault', s: 'One per order', icon: 'vault', big: true },
  m: { t: 'Morpho', s: 'Holds collateral', logo: 'morpho' },
  c: { t: 'CallPut', s: 'Takes the order', logo: 'callput' },
};
const EDGE_ENDS = { wu: ['w', 'u'], uv: ['u', 'v'], vm: ['v', 'm'], mv: ['m', 'v'], vc: ['v', 'c'], cv: ['c', 'v'], vu: ['v', 'u'] };
// x: the guide's example, already formatted ({ sym, stock, borrow, k1, k2, term, prem }).
const steps = (x) => {
  const one = `1 ${x.sym}`;
  return [
    { t: 'Buy', d: x.stock ? `Swap ETH for ${one} on Uniswap` : `Swap for ${one} on Uniswap, or wrap ETH`, legs: [['wu', 'ETH', C.ink], ['uv', one, C.green]] },
    { t: 'Post collateral', d: `Deposit it on Morpho and borrow ${x.borrow} USDG`, legs: [['vm', one, C.green], ['mv', `${x.borrow} USDG`, C.blue]] },
    { t: 'Sell the option', d: `Sell a ${x.term} ${x.k1} / ${x.k2} call spread on CallPut for ${x.prem}`, legs: [['vc', 'USDG collateral', C.blue], ['cv', `+${x.prem}`, C.amber]] },
    { t: 'Settle', d: 'Settle at the final price and repay the USDG', legs: [['cv', 'Settle', C.ink], ['vm', 'Repay', C.blue]] },
    { t: 'Start again', d: `Profit buys more ${x.sym} for the next round`, legs: [['vu', 'Profit', C.amber], ['uv', `+${x.sym}`, C.green]] },
  ];
};
const NSTEPS = 5;

const ICON = {
  wallet: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={C.ink} strokeWidth="1.8" strokeLinejoin="round"><path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a1 1 0 0 1-1-1V7Z" /><path d="M4 7l11-3v3" /><circle cx="16" cy="13.5" r="1.3" fill={C.ink} stroke="none" /></svg>,
  vault: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={C.ink} strokeWidth="1.8"><rect x="3.5" y="4" width="17" height="15" rx="2" /><circle cx="12" cy="11.5" r="3.4" /><path d="M12 8.1v1.3M12 13.6v1.3M8.6 11.5h1.3M14.1 11.5h1.3M6 19v1.5M18 19v1.5" strokeLinecap="round" /></svg>,
};

function Node({ id, x, y, on, logos }) {
  const n = NODE[id], w = n.big ? 250 : 214, h = n.big ? 100 : 86;
  return (
    <div style={{ position: 'absolute', left: x - w / 2, top: y - h / 2, width: w, height: h, borderRadius: 10, background: on ? '#20230f' : C.card, border: `1.5px solid ${on ? C.blue : C.line}`, display: 'flex', alignItems: 'center', gap: 12, padding: '0 14px', boxSizing: 'border-box' }}>
      {n.logo ? <Img src={logos[n.logo]} style={{ width: 38, height: 38, borderRadius: 8, flex: 'none' }} />
        : <div style={{ width: 38, height: 38, borderRadius: 8, flex: 'none', background: '#2a2620', display: 'grid', placeItems: 'center' }}>{ICON[n.icon]}</div>}
      <div style={{ minWidth: 0 }}>
        <div style={{ color: C.ink, fontSize: n.big ? 25 : 23, fontWeight: 700 }}>{n.t}</div>
        <div style={{ color: C.mute, fontSize: 16.5, marginTop: 3, whiteSpace: 'nowrap' }}>{n.s}</div>
      </div>
    </div>
  );
}

export function Flow({ logos, tall, x }) {
  const L = LAYOUT[tall ? 'tall' : 'wide'], P = (id) => L.N[id], STEPS = steps(x);
  const f = useCurrentFrame(), si = Math.min(STEPS.length - 1, Math.floor(f / STEP)), lf = f - si * STEP, st = STEPS[si];
  const active = new Set(st.legs.flatMap(([e]) => EDGE_ENDS[e]));
  const capIn = fade(lf, 0, 10), capOut = 1 - fade(lf, STEP - 8, STEP);
  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: FONT }}>
      <div style={{ position: 'absolute', left: 28, top: 22, display: 'flex', alignItems: 'center', gap: 10, color: C.mute, fontSize: 18 }}>
        <Img src={logos.robinhood} style={{ width: 24, height: 24, background: '#111', borderRadius: 4, padding: 2 }} />Everything runs on Robinhood Chain
      </div>
      {!tall && <div style={{ position: 'absolute', right: 28, top: 22, color: C.amber, fontSize: 15, border: `1px solid ${C.amber}66`, borderRadius: 4, padding: '2px 8px' }}>Estimate</div>}
      <svg width={L.W} height={L.H} style={{ position: 'absolute', inset: 0 }}>
        {Object.entries(EDGE_ENDS).map(([k, [a, b]]) => {
          const on = st.legs.some(([e]) => e === k), A = P(a), B = P(b), c = L.E[k];
          return <path key={k} d={`M${A[0]},${A[1]} Q${c[0]},${c[1]} ${B[0]},${B[1]}`} fill="none" stroke={on ? C.blue : '#302c26'} strokeWidth={on ? 2.4 : 1.2} strokeDasharray={on ? '0' : '4 6'} />;
        })}
      </svg>
      {Object.keys(NODE).map((id) => <Node key={id} id={id} x={P(id)[0]} y={P(id)[1]} on={active.has(id)} logos={logos} />)}
      {st.legs.map(([e, label, color], i) => {
        const [a, b] = EDGE_ENDS[e], t = prog(lf, 12 + i * 34, 40 + i * 34), op = fade(lf, 10 + i * 34, 14 + i * 34) * (1 - fade(lf, 44 + i * 34, 52 + i * 34));
        const [x, y] = bez(P(a), L.E[e], P(b), t);
        return <div key={i} style={{ position: 'absolute', left: x, top: y, transform: 'translate(-50%,-50%)', opacity: op, background: color, color: '#0c0d0f', fontWeight: 700, fontSize: 19, padding: '6px 14px', borderRadius: 999, whiteSpace: 'nowrap' }}>{label}</div>;
      })}
      <div style={{ position: 'absolute', left: 28, right: 28, bottom: tall ? 30 : 22, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 14, rowGap: 6, opacity: capIn * capOut }}>
        <span style={{ color: C.blue, fontSize: 19, fontWeight: 700 }}>{si + 1} / 5</span>
        <span style={{ color: C.ink, fontSize: 27, fontWeight: 700 }}>{st.t}</span>
        <span style={{ color: C.mute, fontSize: tall ? 22 : 20, flexBasis: tall ? '100%' : 'auto', lineHeight: 1.45 }}>{st.d}</span>
      </div>
    </AbsoluteFill>
  );
}

// ---------------------------------------------------------------- Year
export function Year({ weekly, weeks, W = 960, H = 420, unit = 'w' }) {
  const k = W < 700 ? 1.45 : 1, fs = (n) => n * k;
  const f = useCurrentFrame(), L = 70 * k, R = 130 * k, T = 56 * k, B = 54 * k;
  const shown = interpolate(f, [24, 250], [0, weeks], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.quad) });
  const top = Math.ceil((weekly * weeks * 100) / 5) * 5 + 5, X = (w) => L + (w / weeks) * (W - L - R), Y = (p) => H - B - (p / top) * (H - T - B);
  const total = weekly * shown * 100, bw = Math.max(1, (W - L - R) / weeks - (weeks > 20 ? (k > 1 ? 1 : 2) : 10 * k));
  return (
    <AbsoluteFill style={{ background: C.bg, fontFamily: FONT }}>
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        {Array.from({ length: top / 5 + 1 }, (_, i) => i * 5).filter((p) => k === 1 || p % 10 === 0).map((p) => (
          <g key={p}><line x1={L} x2={W - R} y1={Y(p)} y2={Y(p)} stroke="#fff" strokeOpacity={p === 0 ? 0.22 : 0.05} /><text x={L - 12} y={Y(p) + 5} textAnchor="end" fill={C.mute} fontSize={fs(14)}>{p}%</text></g>
        ))}
        {Array.from({ length: Math.floor(shown) }, (_, i) => (
          <rect key={i} x={X(i) + 0.5} y={Y(weekly * (i + 1) * 100)} width={bw} height={Y(0) - Y(weekly * (i + 1) * 100)} fill={C.amber} fillOpacity={0.35 + 0.5 * ((i + 1) / weeks)} />
        ))}
        <line x1={L} x2={X(shown)} y1={Y(0)} y2={Y(0)} stroke={C.mute} strokeWidth="2.5" strokeDasharray="7 6" />
        {(weeks > 20 ? (k === 1 ? [0, 13, 26, 39, 52] : [0, 26, 52]) : (k === 1 ? [0, 3, 6, 9, 12] : [0, 6, 12])).map((w) => <text key={w} x={X(w)} y={H - B + fs(24)} textAnchor="middle" fill={C.mute} fontSize={fs(14)}>{w === 0 ? 'Start' : unit === 'w' ? `${w}w` : `${w} mo`}</text>)}
        <text x={X(shown) + 10} y={Y(total) + 5} fill={C.amber} fontSize={fs(17)} fontWeight="700">{`+${total.toFixed(1)}%`}</text>
        <text x={X(shown) + 10} y={Y(0) - 8} fill={C.mute} fontSize={fs(14)}>Stock only 0%</text>
      </svg>
      <div style={{ position: 'absolute', left: L, top: 12, color: C.ink, fontSize: fs(17), fontWeight: 600 }}>Option income, running total <span style={{ color: C.amber }}>+{(weekly * 100).toFixed(unit === 'w' ? 3 : 2)}% {unit === 'w' ? 'a week' : 'a month'}</span></div>
      {k === 1 && <div style={{ position: 'absolute', right: 28, top: 12, color: C.amber, fontSize: 15, border: `1px solid ${C.amber}66`, borderRadius: 4, padding: '2px 8px' }}>Estimate</div>}
    </AbsoluteFill>
  );
}

// ---------------------------------------------------------------- mounting
const roots = new Set();
function Wrap({ comp, props, dur, w, h, onFrame, apiRef }) {
  const ref = useRef(null);
  useEffect(() => {
    const p = ref.current;
    if (!p) return undefined;
    apiRef.current = p;
    const cb = (e) => onFrame?.(e.detail.frame);
    p.addEventListener('frameupdate', cb);
    return () => p.removeEventListener('frameupdate', cb);
  }, []);
  return <Player ref={ref} component={comp} inputProps={props} durationInFrames={dur} compositionWidth={w} compositionHeight={h} fps={30} loop autoPlay controls={false} clickToPlay={false} initiallyMuted acknowledgeRemotionLicense style={{ width: '100%', aspectRatio: `${w} / ${h}`, borderRadius: 8, overflow: 'hidden' }} />;
}
function mount(el, opts) {
  const root = createRoot(el), apiRef = { current: null };
  roots.add(root);
  root.render(<Wrap {...opts} apiRef={apiRef} />);
  return { seek: (fr) => { apiRef.current?.seekTo(fr); apiRef.current?.play(); }, toggle: () => { const p = apiRef.current; if (!p) return false; if (p.isPlaying()) { p.pause(); return false; } p.play(); return true; }, unmount: () => { root.unmount(); roots.delete(root); } };
}
// Phones get the tall layouts so text stays readable once the player scales the composition down.
const narrow = () => window.innerWidth < 700;
export const mountFlow = (el, logos, onStep, x) => {
  const tall = narrow(el), L = LAYOUT[tall ? 'tall' : 'wide'];
  return mount(el, { comp: Flow, props: { logos, tall, x }, dur: STEP * NSTEPS, w: L.W, h: L.H, onFrame: (fr) => onStep?.(Math.min(NSTEPS - 1, Math.floor(fr / STEP))) });
};
export const mountYear = (el, per, periods = 52) => { // ~5 s hold on the final frame before it loops
  const [w, h] = narrow(el) ? [600, 460] : [960, 420];
  return mount(el, { comp: Year, props: { weekly: per, weeks: periods, W: w, H: h, unit: periods > 20 ? 'w' : 'mo' }, dur: 420, w, h });
};
export function unmountAll() { for (const r of roots) r.unmount(); roots.clear(); }
