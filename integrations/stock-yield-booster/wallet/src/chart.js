// TradingView-style daily chart (TradingView Lightweight Charts, Apache-2.0, attribution logo kept on) with the
// selected option's expiry and Sell Call / Buy Call band drawn over it, plus a hover read-out that compares
// "just hold the stock" with "hold the stock and run this strategy" if the price ends at the crosshair level.
import { createChart, CrosshairMode, LineStyle } from 'lightweight-charts';

// Robinhood's warm dark ground and its market colours (up #00C805, down #FF5000); Sell Call blue and Buy Call orange stay as data colours.
const TV = { bg: '#16120a', grid: 'rgba(53,50,45,0.55)', text: '#c9c5be', border: '#35322d', up: '#00c805', down: '#ff5000', sell: '#2962ff', buy: '#ff9800' };
const DAY = 86400;
const dayOf = (t) => Math.floor(t / DAY) * DAY;

// Oracle feed rounds [[unixSec, price], ...] → daily OHLC candles (UTC days).
export function dailyCandles(pts) {
  const out = [];
  for (const [t, p] of pts) {
    const d = dayOf(t), c = out[out.length - 1];
    if (c && c.time === d) { c.high = Math.max(c.high, p); c.low = Math.min(c.low, p); c.close = p; }
    else out.push({ time: d, open: c ? c.close : p, high: Math.max(p, c ? c.close : p), low: Math.min(p, c ? c.close : p), close: p });
  }
  return out;
}

export function createPriceChart({ el, overlay, legend, card, fmtPrice, onHover }) {
  const chart = createChart(el, {
    autoSize: true,
    layout: { background: { color: TV.bg }, textColor: TV.text, fontSize: 12, fontFamily: '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif', attributionLogo: true },
    grid: { vertLines: { color: TV.grid }, horzLines: { color: TV.grid } },
    crosshair: { mode: CrosshairMode.Normal, vertLine: { color: '#8a867f', labelBackgroundColor: '#45413a' }, horzLine: { color: '#8a867f', labelBackgroundColor: '#45413a' } },
    rightPriceScale: { borderColor: TV.border, scaleMargins: { top: 0.12, bottom: 0.08 } },
    timeScale: { borderColor: TV.border, rightOffset: 3, barSpacing: 9, fixLeftEdge: false },
    handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
    localization: { priceFormatter: (p) => fmtPrice(p) },
  });
  const series = chart.addCandlestickSeries({ upColor: TV.up, downColor: TV.down, borderVisible: false, wickUpColor: TV.up, wickDownColor: TV.down });
  let lines = [], state = { candles: [], k1: null, k2: null, expiry: null };

  series.applyOptions({
    autoscaleInfoProvider: (orig) => {
      const r = orig();
      if (!r || !state.k2) return r;
      return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, state.k1 * 0.985), maxValue: Math.max(r.priceRange.maxValue, state.k2 * 1.012) } };
    },
  });

  function drawOverlay() {
    const W = el.clientWidth, H = el.clientHeight, { candles, k1, k2, expiry } = state;
    if (!candles.length || !k1 || !k2 || !expiry) { overlay.innerHTML = ''; return; }
    const ts = chart.timeScale();
    const xNow = ts.timeToCoordinate(candles[candles.length - 1].time), xExp = ts.timeToCoordinate(dayOf(expiry));
    const y1 = series.priceToCoordinate(k1), y2 = series.priceToCoordinate(k2);
    if (xNow == null || y1 == null || y2 == null) { overlay.innerHTML = ''; return; }
    const xe = xExp ?? W - 60, top = Math.min(y1, y2), h = Math.abs(y1 - y2);
    const d = new Date(expiry * 1000);
    const lab = `Exp ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    overlay.innerHTML = `
      <defs><linearGradient id="bandg" x1="0" x2="1"><stop offset="0" stop-color="${TV.buy}" stop-opacity=".05"/><stop offset="1" stop-color="${TV.buy}" stop-opacity=".22"/></linearGradient>
      <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="${TV.buy}" stroke-opacity=".25" stroke-width="2"/></pattern></defs>
      <rect x="${xNow}" y="${top}" width="${Math.max(0, xe - xNow)}" height="${h}" fill="url(#bandg)"/>
      <rect x="${xNow}" y="${top}" width="${Math.max(0, xe - xNow)}" height="${h}" fill="url(#hatch)"/>
      <rect x="${xNow}" y="${Math.min(y1, H)}" width="${Math.max(0, xe - xNow)}" height="${Math.max(0, H - 28 - y1)}" fill="${TV.up}" fill-opacity=".06"/>
      <line x1="${xe}" x2="${xe}" y1="0" y2="${H - 28}" stroke="#c9c5be" stroke-dasharray="3 4" stroke-opacity=".7"/>
      <rect x="${Math.min(xe - 44, W - 150)}" y="6" width="88" height="20" rx="3" fill="#35322d"/>
      <text x="${Math.min(xe, W - 106)}" y="20" text-anchor="middle" fill="#e6e3dc" font-size="12">${lab}</text>
      ${zoneLabels(xNow, xe, y1, y2, H)}`;
  }

  // Zone names go inside the band only when it has room for them; otherwise the header legend names the zones,
  // so nothing is drawn over candles, price lines or axis labels.
  function zoneLabels(xNow, xe, y1, y2, H) {
    const w = xe - xNow, lab = (y, text, color) => `<text x="${xNow + 8}" y="${y}" fill="${color}" font-size="12" fill-opacity=".9">${text}</text>`;
    let out = '';
    if (w > 110 && Math.abs(y1 - y2) > 22) out += lab((y1 + y2) / 2 + 4, 'Upside given up', TV.buy);
    if (w > 110 && H - 28 - y1 > 40) out += lab(Math.min(y1 + 20, H - 36), 'Premium kept', TV.up);
    return out;
  }

  chart.timeScale().subscribeVisibleLogicalRangeChange(() => requestAnimationFrame(drawOverlay));
  new ResizeObserver(() => requestAnimationFrame(drawOverlay)).observe(el);

  chart.subscribeCrosshairMove((param) => {
    if (!param.point || param.point.x < 0 || param.point.y < 0) { onHover(null); return; }
    const price = series.coordinateToPrice(param.point.y);
    const bar = param.seriesData.get(series);
    onHover(price, bar && bar.open != null ? bar : null, param.point.x / el.clientWidth);
  });

  return {
    setData(candles, { k1, k2, expiry, symbol }) {
      state = { candles, k1, k2, expiry };
      const future = [];
      if (candles.length && expiry) for (let t = candles[candles.length - 1].time + DAY; t <= dayOf(expiry) + 2 * DAY; t += DAY) future.push({ time: t });
      series.setData([...candles, ...future]);
      for (const l of lines) series.removePriceLine(l);
      lines = [];
      if (k1 && k2) {
        // Price-axis labels only (no in-pane titles): the header legend says which colour is which.
        lines.push(series.createPriceLine({ price: k1, color: TV.sell, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' }));
        lines.push(series.createPriceLine({ price: k2, color: TV.buy, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' }));
      }
      chart.applyOptions({ watermark: { visible: true, text: `${symbol} · 1D`, color: 'rgba(246,245,241,0.05)', fontSize: 44 } });
      const n = candles.length + future.length;
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 48), to: n + 1 });
      requestAnimationFrame(drawOverlay);
    },
    clear() { series.setData([]); overlay.innerHTML = ''; },
  };
}
