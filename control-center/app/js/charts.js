/** 零依赖 SVG 图表。 */
import { esc, cny, num } from './format.js';

let chartId = 0;

export function sparkline(values, { positive = true } = {}) {
  const points = (values ?? []).map(Number).filter((value) => Number.isFinite(value));
  if (points.length < 2) return '<span class="sparkline"></span>';
  const w = 72;
  const h = 26;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const coords = points.map((value, i) => {
    const x = (i / (points.length - 1)) * (w - 2) + 1;
    const y = h - 3 - ((value - min) / span) * (h - 6);
    return [x, y];
  });
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const color = positive ? '#f25d65' : '#39b887';
  const fill = positive ? 'rgba(242,93,101,.12)' : 'rgba(57,184,135,.12)';
  const area = `${line} L${(w - 1).toFixed(1)},${h} L1,${h} Z`;
  return `<span class="sparkline"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${area}" fill="${fill}"/><path d="${line}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg></span>`;
}

export function lineChart(data, { xKey = 'date', yKey = 'equity', height = 220, label = '净值', color = 'gold' } = {}) {
  const rows = (data ?? []).filter((item) => Number.isFinite(Number(item[yKey])));
  if (!rows.length) {
    return '<div class="chart-empty">暂无净值数据。设置账户资金并记录成交后，这里会生成曲线。</div>';
  }
  const values = rows.map((item) => Number(item[yKey]));
  const minRaw = Math.min(...values);
  const maxRaw = Math.max(...values);
  const pad = (maxRaw - minRaw) * 0.08 || Math.max(1, Math.abs(maxRaw) * 0.02);
  const min = minRaw - pad;
  const max = maxRaw + pad;
  const span = max - min || 1;
  const w = 900;
  const h = height;
  const top = 13;
  const bottom = h - 14;
  const xAt = (i) => (rows.length === 1 ? w / 2 : (i / (rows.length - 1)) * w);
  const yAt = (value) => top + ((max - value) / span) * (bottom - top);
  const coords = rows.map((item, i) => [xAt(i), yAt(Number(item[yKey]))]);
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${coords.at(-1)[0].toFixed(1)},${bottom} L${coords[0][0].toFixed(1)},${bottom} Z`;
  const grad = `lineGrad${++chartId}`;
  const grid = [0.1, 0.36, 0.62, 0.88].map((ratio) => {
    const y = (top + (bottom - top) * ratio).toFixed(1);
    return `<line class="chart-grid" x1="0" x2="${w}" y1="${y}" y2="${y}"/>`;
  }).join('');
  const hover = coords.map(([x, y], i) => {
    const item = rows[i];
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="transparent"><title>${esc(item[xKey])} · ${esc(label)} ${esc(cny(item[yKey]))}</title></circle>`;
  }).join('');
  const last = coords.at(-1);
  return `
    <div class="chart-frame">
      <svg class="chart-svg" style="height:${height}px" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}曲线">
        <defs><linearGradient id="${grad}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" class="chart-area-start" ${color === 'blue' ? 'stop-color="rgba(122,168,204,.2)"' : ''}/><stop offset="100%" class="chart-area-stop" ${color === 'blue' ? 'stop-color="rgba(122,168,204,0)"' : ''}/></linearGradient></defs>
        ${grid}
        <path d="${area}" fill="url(#${grad})"/>
        <path d="${line}" class="chart-line ${color === 'blue' ? 'blue' : ''}"/>
        ${hover}
        <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5" class="chart-tooltip-dot"/>
      </svg>
      <div class="chart-x-labels"><span>${esc(rows[0][xKey])}</span>${rows.length > 2 ? `<span>${esc(rows[Math.floor((rows.length - 1) / 2)][xKey])}</span>` : ''}<span>${esc(rows.at(-1)[xKey])}</span></div>
      <div class="chart-axis-note"><span>区间高点 ${esc(cny(maxRaw))}</span><span>区间低点 ${esc(cny(minRaw))}</span><span>最新 ${esc(cny(values.at(-1)))}</span></div>
    </div>`;
}

export function horizontalBars(items, { formatValue = (v) => cny(v), tone = 'gold' } = {}) {
  if (!items?.length) return '<div class="empty-state"><p>暂无归因数据</p></div>';
  const max = Math.max(...items.map((item) => Math.abs(Number(item.value) || 0)), 1);
  return `<div class="allocation-list">${items.map((item) => {
    const value = Number(item.value) || 0;
    const width = Math.max(2, (Math.abs(value) / max) * 100);
    return `<div class="allocation-item">
      <div class="allocation-name"><strong>${esc(item.label)}</strong><span>${esc(item.sub ?? '')}</span></div>
      <div class="allocation-val ${value >= 0 ? 'up' : 'down'}">${esc(formatValue(value))}</div>
      <div class="allocation-bar ${tone}"><i style="width:${width.toFixed(1)}%;${value < 0 ? 'opacity:.55' : ''}"></i></div>
    </div>`;
  }).join('')}</div>`;
}

export function allocationBars(positions, account) {
  const total = Number(account.equity) || 0;
  if (!(total > 0)) return emptyChart('设置账户资金后显示仓位结构');
  const items = positions.map((p) => ({ label: p.name || p.code, code: p.code, value: p.marketValue, weight: p.weightPct }));
  const cashWeight = Math.max(0, Math.min(100, (Number(account.cash) / total) * 100));
  const html = items.map((item) => `
    <div class="allocation-item">
      <div class="allocation-name"><strong>${esc(item.label)}</strong><span>${esc(item.code)}</span></div>
      <div class="allocation-val">${esc(cny(item.value, { compact: true }))} · ${esc(num(item.weight, 1))}%</div>
      <div class="allocation-bar"><i style="width:${Math.max(1, Math.min(100, item.weight)).toFixed(1)}%"></i></div>
    </div>`).join('');
  return `${html}<div class="allocation-item">
      <div class="allocation-name"><strong>现金</strong><span>可用</span></div>
      <div class="allocation-val">${esc(cny(account.cash, { compact: true }))} · ${esc(num(cashWeight, 1))}%</div>
      <div class="allocation-bar cash"><i style="width:${cashWeight.toFixed(1)}%"></i></div>
    </div>`;
}

function emptyChart(text) {
  return `<div class="chart-empty">${esc(text)}</div>`;
}
