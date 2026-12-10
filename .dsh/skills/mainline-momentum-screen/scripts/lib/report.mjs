/**
 * 榜单渲染：自刷新 HTML + CSV。
 *
 * 页面不依赖外链资源，双击打开即可；--watch 时靠 meta refresh 自动刷新。
 */

const MODE_LABEL = { pre: '盘前（用上一交易日收盘）', live: '盘中', post: '收盘后' };
const SOURCE_LABEL = {
  sina: '新浪行情快照',
  'sina+tencent': '新浪行情快照（腾讯补齐缺页）',
  tencent: '腾讯行情快照（新浪不可用）',
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function pct(value) {
  const number = Number(value) || 0;
  return `${number >= 0 ? '+' : ''}${number.toFixed(2)}%`;
}

function yi(value) {
  return `${(Number(value) || 0) / 1e8 < 1
    ? `${((Number(value) || 0) / 1e8).toFixed(2)}`
    : `${((Number(value) || 0) / 1e8).toFixed(1)}`}`;
}

function cellClass(value) {
  return Number(value) > 0 ? 'up' : Number(value) < 0 ? 'down' : '';
}

const FLAG_LABEL = { limitUp: '涨停', oneWord: '一字' };

function flagsText(flags = []) {
  return flags.map((flag) => FLAG_LABEL[flag] ?? flag).join('·');
}

function rowHtml(row, prevCodes) {
  const isNew = Array.isArray(prevCodes) && !prevCodes.includes(row.code);
  const flags = flagsText(row.flags);

  return `<tr class="${isNew ? 'fresh' : ''}">
    <td class="code">${escapeHtml(row.code)}${isNew ? '<span class="new">新进</span>' : ''}</td>
    <td class="name">${escapeHtml(row.name)}</td>
    <td class="board">${escapeHtml(row.board || '—')}</td>
    <td><span class="ch ch-${row.channel}">${escapeHtml(row.channel)}</span></td>
    <td class="${cellClass(row.week1Pct)}">${pct(row.week1Pct)}</td>
    <td class="${cellClass(row.week2Pct)} strong">${pct(row.week2Pct)}</td>
    <td>${row.downDays}</td>
    <td>${row.limitDowns}</td>
    <td class="${cellClass(row.todayPct)}">${pct(row.todayPct)}</td>
    <td>${(Number(row.price) || 0).toFixed(2)}</td>
    <td>${yi(row.amount)}</td>
    <td>${(Number(row.turnover) || 0).toFixed(2)}%</td>
    <td>${yi(row.marketCap)}</td>
    <td class="flags">${escapeHtml(flags)}</td>
  </tr>`;
}

export function renderHtml({ rows, meta, prevCodes }) {
  const body = rows.map((row) => rowHtml(row, prevCodes)).join('\n');
  const missingKlines = Number(meta.klineFailed) || 0;
  const missingPages = Number(meta.snapshotFailedPages) || 0;
  const warning = missingKlines || missingPages
    ? `<div class="warn">数据不完整：日 K 缺失 ${missingKlines} 只、快照漏 ${missingPages} 页，本轮榜单可能漏票，别当成收盘定稿。</div>`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="${meta.intervalSec ?? 300}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>主线动量榜 ${escapeHtml(meta.asOf)}</title>
<style>
  :root{--bg:#0b0f14;--panel:#121821;--line:#1f2937;--text:#e5e7eb;--muted:#8b98a9;--up:#f5475b;--down:#22c55e;--gold:#e0b25b;}
  *{box-sizing:border-box}
  body{margin:0;background:radial-gradient(1200px 600px at 20% -10%,#16222f 0%,var(--bg) 55%);color:var(--text);
       font:14px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",system-ui,sans-serif;padding:28px 32px 48px}
  header{display:flex;flex-wrap:wrap;gap:14px;align-items:baseline;justify-content:space-between;margin-bottom:18px}
  h1{font-size:20px;margin:0;letter-spacing:.5px}
  h1 span{color:var(--gold)}
  .chips{display:flex;gap:8px;flex-wrap:wrap}
  .chip{border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:4px 10px;color:var(--muted);font-size:12px}
  .chip b{color:var(--text);font-weight:600}
  .chip.idx{border-color:rgba(224,178,91,.35)}
  .chip.idx b{color:inherit}
  .panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:4px;overflow:auto}
  table{border-collapse:collapse;width:100%;min-width:1080px}
  th,td{padding:9px 10px;text-align:right;white-space:nowrap;border-bottom:1px solid rgba(31,41,55,.7)}
  th{position:sticky;top:0;background:#0f1520;color:var(--muted);font-weight:500;font-size:12px;z-index:1}
  td:nth-child(-n+4),th:nth-child(-n+4){text-align:left}
  tbody tr:hover{background:rgba(224,178,91,.05)}
  tr.fresh td{background:rgba(224,178,91,.07)}
  .up{color:var(--up)} .down{color:var(--down)} .strong{font-weight:600}
  .code{font-variant-numeric:tabular-nums}
  .new{margin-left:6px;font-size:10px;color:#0b0f14;background:var(--gold);border-radius:4px;padding:1px 4px}
  .ch{font-size:11px;border-radius:5px;padding:2px 6px;border:1px solid var(--line)}
  .ch-A{color:#f5475b;border-color:rgba(245,71,91,.5)}
  .ch-A2{color:#e0b25b;border-color:rgba(224,178,91,.5)}
  .ch-B{color:#7dd3fc;border-color:rgba(125,211,252,.5)}
  .board{color:var(--muted);max-width:220px;overflow:hidden;text-overflow:ellipsis}
  .flags{color:var(--gold)}
  .warn{margin-bottom:12px;border:1px solid rgba(245,71,91,.45);background:rgba(245,71,91,.08);
        color:#fca5b3;border-radius:10px;padding:9px 12px;font-size:13px}
  details{margin:14px 0 0;color:var(--muted);font-size:12px}
  summary{cursor:pointer;color:var(--text)}
  code{color:var(--gold)}
  footer{margin-top:18px;color:var(--muted);font-size:12px;line-height:1.8}
</style>
</head>
<body>
<header>
  <h1>主线动量榜 <span>${escapeHtml(meta.asOf)}</span></h1>
  <div class="chips">
    ${(meta.indices ?? []).map((item) => `<span class="chip idx ${cellClass(item.pctChg)}">${escapeHtml(item.label)} <b>${pct(item.pctChg)}</b></span>`).join('')}
    <span class="chip">口径 <b>${escapeHtml(MODE_LABEL[meta.mode] ?? meta.mode)}</b></span>
    <span class="chip">本周交易日 <b>${meta.n}</b></span>
    <span class="chip">基准周 <b>${escapeHtml(meta.weekLabel)}</b></span>
    <span class="chip">通过 <b>${meta.passed ?? meta.hitCount}</b> · 显示 <b>${meta.hitCount}</b></span>
    <span class="chip">剔除 <b>${meta.droppedCount}</b></span>
    <span class="chip">生成 <b>${escapeHtml(meta.generatedAt)}</b></span>
  </div>
</header>
${warning}
<div class="panel">
<table>
  <thead>
    <tr>
      <th>代码</th><th>名称</th><th>板块</th><th>通道</th>
      <th>上周%</th><th>本周%</th><th>阴线</th><th>跌停</th><th>今日%</th>
      <th>现价</th><th>成交额(亿)</th><th>换手</th><th>流通市值(亿)</th><th>标记</th>
    </tr>
  </thead>
  <tbody>
${body || '<tr><td colspan="14" style="text-align:center;color:#8b98a9;padding:28px">本轮没有命中的票</td></tr>'}
  </tbody>
</table>
</div>

<details>
  <summary>规则口径</summary>
  <p>
    A：上周涨幅 ∈ (0%, 10%] 且本周涨幅 ≥ 3%×N；A2：上周 ∈ (10%, 20%] 且本周 ≥ 3%×N；
    B：上周 &gt; 20% 且本周 &gt; 5%。风险：本周阴线 ≤ 2 且跌停 = 0。本周涨幅 = 现价 ÷ 上周最后一个交易日收盘 − 1（前复权）。
  </p>
</details>

<footer>
  数据源：${escapeHtml(SOURCE_LABEL[meta.source] ?? '新浪行情快照')} + 东方财富前复权日 K${meta.boardFailed ? '（板块接口本轮失败，板块列留空）' : ''}。<br>
  这是按动量规则筛出的<strong>候选池</strong>，不是买入指令；规则在缩量退潮期会集体失效。
</footer>
</body>
</html>`;
}

const CSV_HEADERS = ['代码', '名称', '板块', '通道', '上周%', '本周%', '本周阴线', '跌停', '今日%', '现价', '成交额(亿)', '换手%', '流通市值(亿)', '标记'];

export function renderCsv(rows) {
  const lines = rows.map((row) => [
    row.code,
    row.name,
    row.board ?? '',
    row.channel,
    (Number(row.week1Pct) || 0).toFixed(2),
    (Number(row.week2Pct) || 0).toFixed(2),
    row.downDays,
    row.limitDowns,
    (Number(row.todayPct) || 0).toFixed(2),
    (Number(row.price) || 0).toFixed(2),
    yi(row.amount),
    (Number(row.turnover) || 0).toFixed(2),
    yi(row.marketCap),
    flagsText(row.flags),
  ].map((value) => {
    const text = String(value ?? '');
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(','));

  return `\ufeff${CSV_HEADERS.join(',')}\n${lines.join('\n')}\n`;
}
