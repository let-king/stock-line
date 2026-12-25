/**
 * 榜单渲染：按通道分三个 tab 的自刷新 HTML + 一份全量 CSV。
 *
 * 页面不依赖外链资源，双击打开即可；--watch 时靠 meta refresh 自动刷新。
 */

const MODE_LABEL = { pre: '盘前（用上一交易日收盘）', live: '盘中', post: '收盘后' };
const SOURCE_LABEL = {
  sina: '新浪快照 + 东财前复权日 K',
  'sina+tencent': '新浪快照（腾讯补齐缺页）+ 东财前复权日 K',
  tencent: '腾讯快照 + 东财前复权日 K',
  'sina+ashare': '新浪快照 + AShareHub 日线',
  'sina+tencent+ashare': '新浪快照（腾讯补齐缺页）+ AShareHub 日线',
  'tencent+ashare': '腾讯快照 + AShareHub 日线',
};

/** 三个阶段，顺序就是排序优先级。 */
const CHANNELS = [
  { key: 'A', label: '首轮启动', hint: '上周 0–10%，本周按每日 3% 加速' },
  { key: 'A2', label: '加速确认', hint: '上周 10–20%，本周继续加速' },
  { key: 'B', label: '二波接力', hint: '上周 >20%，错过第一波之后的二波' },
];

const COLUMNS = ['代码', '名称', '板块', '通道', '上周%', '本周%', '阴线', '跌停', '今日%', '现价', '成交额(亿)', '换手', '流通市值(亿)', '标记'];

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
  return `${((Number(value) || 0) / 1e8).toFixed(2)}`;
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

function tableHead() {
  return `<thead><tr>${COLUMNS.map((column) => `<th>${column}</th>`).join('')}</tr></thead>`;
}

function panelHtml({ key, rows, prevCodes, active }) {
  const body = rows.length
    ? rows.map((row) => rowHtml(row, prevCodes)).join('\n')
    : '<tr><td colspan="14" class="empty">本轮没有这一类的票</td></tr>';

  return `<section class="panel tab-panel${active ? ' active' : ''}" data-panel="${key}">
<table>${tableHead()}<tbody>
${body}
</tbody></table>
</section>`;
}

export function renderHtml({ rows, meta, prevCodes }) {
  const byChannel = new Map(CHANNELS.map((channel) => [channel.key, []]));
  for (const row of rows) byChannel.get(row.channel)?.push(row);

  const missingKlines = Number(meta.klineFailed) || 0;
  const missingPages = Number(meta.snapshotFailedPages) || 0;
  const warning = missingKlines || missingPages
    ? `<div class="warn">数据不完整：日 K 缺失 ${missingKlines} 只、快照漏 ${missingPages} 页，本轮榜单可能漏票，别当成收盘定稿。</div>`
    : '';
  const riskItems = Array.isArray(meta.riskRejected) ? meta.riskRejected : [];
  const riskCount = Number(meta.riskRejectedCount) || riskItems.length;
  const riskDetail = riskItems.length
    ? `：${riskItems.slice(0, 4).map((item) => {
      const name = escapeHtml(item.name || item.code || '');
      const detail = escapeHtml(item.text || '');
      return `<strong>${name}</strong>${detail ? ` ${detail}` : ''}`;
    }).join('；')}${riskCount > 4 ? ' 等' : ''}`
    : '';
  const riskNote = riskCount > 0
    ? `<div class="risk-note">量价风险剔除 ${riskCount} 只${riskDetail}</div>`
    : '';

  const tabs = CHANNELS.map((channel, index) => {
    const count = byChannel.get(channel.key).length;
    return `<button class="tab${index === 0 ? ' active' : ''}" data-tab="${channel.key}" type="button">
      <span class="label">${channel.label}<i>${count}</i></span>
      <em>${channel.hint}</em>
    </button>`;
  }).join('');

  const panels = CHANNELS.map((channel, index) => panelHtml({
    key: channel.key,
    rows: byChannel.get(channel.key),
    prevCodes,
    active: index === 0,
  })).join('\n');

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
  header{display:flex;flex-wrap:wrap;gap:14px;align-items:baseline;justify-content:space-between;margin-bottom:14px}
  h1{font-size:20px;margin:0;letter-spacing:.5px}
  h1 span{color:var(--gold)}
  .chips{display:flex;gap:8px;flex-wrap:wrap}
  .chip{border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:4px 10px;color:var(--muted);font-size:12px}
  .chip b{color:var(--text);font-weight:600}
  .chip.idx{border-color:rgba(224,178,91,.35)}
  .chip.idx b{color:inherit}
  .warn{margin-bottom:12px;border:1px solid rgba(245,71,91,.45);background:rgba(245,71,91,.08);
        color:#fca5b3;border-radius:10px;padding:9px 12px;font-size:13px}
  .risk-note{margin-bottom:12px;border:1px solid rgba(224,178,91,.35);background:rgba(224,178,91,.08);
        color:#e8c680;border-radius:10px;padding:9px 12px;font-size:13px}
  .risk-note strong{color:#f6d89a;font-weight:600}
  .tabs{display:flex;gap:10px;margin:6px 0 14px;flex-wrap:wrap}
  .tab{display:flex;flex-direction:column;align-items:flex-start;gap:2px;cursor:pointer;
       background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:9px 16px;color:var(--muted);
       font:inherit;text-align:left;transition:border-color .15s,color .15s}
  .tab:hover{border-color:rgba(224,178,91,.45)}
  .tab .label{color:var(--text);font-size:14px;font-weight:600}
  .tab .label i{font-style:normal;margin-left:8px;font-size:12px;color:var(--gold)}
  .tab em{font-style:normal;font-size:11px;color:var(--muted)}
  .tab.active{border-color:var(--gold);background:rgba(224,178,91,.1)}
  .tab.active .label{color:var(--gold)}
  .panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:4px;overflow:auto}
  .tab-panel{display:none}
  .tab-panel.active{display:block}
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
  .empty{text-align:center;color:var(--muted);padding:28px}
  details{margin:14px 0 0;color:var(--muted);font-size:12px}
  summary{cursor:pointer;color:var(--text)}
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
    ${riskCount ? `<span class="chip">量价剔除 <b>${riskCount}</b></span>` : ''}
    <span class="chip">生成 <b>${escapeHtml(meta.generatedAt)}</b></span>
  </div>
</header>
${warning}
${riskNote}
<nav class="tabs">${tabs}</nav>
${panels}

<details>
  <summary>规则口径</summary>
  <p>
    A 首轮：上周涨幅 ∈ (0%, 10%] 且本周涨幅 ≥ 3%×N；A2 加速：上周 ∈ (10%, 20%] 且本周 ≥ 3%×N；
    B 二波：上周 &gt; 20% 且本周 ≥ 3%×N。风险：本周阴线 ≤ 2 且跌停 = 0。量价派发：本周任一日出现（量比 ≥ 5 或 换手 ≥ 25%）且弱收盘（收盘 &lt; 开盘 / 上影 ≥ 5% / 收盘位于振幅下 45%），或炸板回落（触及涨停后回落 ≥ 5%）且量比 ≥ 3，直接剔除。量比 = 当日累计成交量 ÷ 前 5 日均量。本周涨幅 = 现价 ÷ 上周最后一个交易日收盘 − 1（前复权）。
  </p>
</details>

<footer>
  数据源：${escapeHtml(SOURCE_LABEL[meta.source] ?? '新浪行情快照')}${meta.boardFailed ? '（板块接口本轮失败，板块列留空）' : ''}。<br>
  这是按动量规则筛出的<strong>候选池</strong>，不是买入指令；规则在缩量退潮期会集体失效。
</footer>

<script>
  document.querySelectorAll('.tab').forEach(function (button) {
    button.addEventListener('click', function () {
      document.querySelectorAll('.tab').forEach(function (item) {
        item.classList.toggle('active', item === button);
      });
      document.querySelectorAll('.tab-panel').forEach(function (panel) {
        panel.classList.toggle('active', panel.dataset.panel === button.dataset.tab);
      });
    });
  });
</script>
</body>
</html>`;
}

export { COLUMNS as CSV_HEADERS };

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

  return `\ufeff${COLUMNS.join(',')}\n${lines.join('\n')}\n`;
}
