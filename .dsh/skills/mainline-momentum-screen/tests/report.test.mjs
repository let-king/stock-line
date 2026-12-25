import test from 'node:test';
import assert from 'node:assert/strict';

import { renderCsv, renderHtml } from '../scripts/lib/report.mjs';

const rows = [{
  code: '600519',
  name: '贵州茅台',
  board: '白酒/食品饮料',
  channel: 'A',
  week1Pct: 5.2,
  week2Pct: 9.1,
  todayPct: 1.4,
  downDays: 0,
  limitDowns: 0,
  price: 1523,
  amount: 4.7e9,
  turnover: 0.25,
  marketCap: 1.9e12,
  flags: [],
}];

const meta = {
  asOf: '2026-12-09',
  mode: 'post',
  n: 3,
  generatedAt: '2026-12-10 09:30:00',
  weekLabel: '12/07–12/09',
  hitCount: 1,
  droppedCount: 4100,
  boardFailed: false,
  intervalSec: 300,
};

test('HTML 带自刷新、股票行和新进标记', () => {
  const html = renderHtml({ rows, meta, prevCodes: [] });

  assert.match(html, /http-equiv="refresh" content="300"/);
  assert.match(html, /600519/);
  assert.match(html, /贵州茅台/);
  assert.match(html, /新进/);
  assert.match(html, /2026-12-09/);
});

test('HTML 转义名称里的尖括号', () => {
  const html = renderHtml({ rows: [{ ...rows[0], name: '<script>x</script>' }], meta, prevCodes: [] });

  assert.ok(!html.includes('<script>x</script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('CSV 带 BOM、行数 = 数据行 + 表头', () => {
  const csv = renderCsv(rows);

  assert.equal(csv[0], '\ufeff');
  assert.equal(csv.trim().split('\n').length, 2);
  assert.match(csv, /600519/);
});

test('指数环境条渲染在页头，跌的标绿', () => {
  const html = renderHtml({
    rows,
    meta: { ...meta, indices: [{ code: 'sh000001', label: '上证', pctChg: -0.19 }], source: 'sina+tencent' },
    prevCodes: [],
  });

  assert.match(html, /上证/);
  assert.match(html, /-0.19%/);
  assert.match(html, /腾讯补齐缺页/);
});

const rowB = { ...rows[0], code: '600002', name: '二波股', channel: 'B', week1Pct: 30, week2Pct: 12 };
const rowA2 = { ...rows[0], code: '600003', name: '加速股', channel: 'A2', week1Pct: 15, week2Pct: 11 };

test('HTML 按通道分成三个 tab，各自一张表', () => {
  const html = renderHtml({ rows: [rows[0], rowA2, rowB], meta, prevCodes: [] });

  assert.equal((html.match(/data-tab="/g) ?? []).length, 3);
  assert.equal((html.match(/class="panel tab-panel/g) ?? []).length, 3);
  assert.match(html, /首轮启动/);
  assert.match(html, /加速确认/);
  assert.match(html, /二波接力/);
  assert.match(html, /data-panel="B"/);
  assert.ok(html.indexOf('600002') > html.indexOf('data-panel="B"'), '二波股应落在 B 面板里');
  assert.match(html, /首轮启动<i>1<\/i>/);
});

test('数据源标注能区分 AShareHub 链路', () => {
  const html = renderHtml({ rows, meta: { ...meta, source: 'sina+ashare' }, prevCodes: [] });
  assert.match(html, /AShareHub 日线/);
  assert.ok(!html.includes('东方财富前复权日 K'));
});

test('量价风险剔除会在页头和页内提示，并转义名称', () => {
  const html = renderHtml({
    rows,
    meta: {
      ...meta,
      riskRejectedCount: 1,
      riskRejected: [{
        code: '600719',
        name: '<大连热电>',
        text: '巨量滞涨（量比16.5，换手30.7%，上影6.1%）',
      }],
    },
    prevCodes: [],
  });

  assert.match(html, /量价剔除 <b>1<\/b>/);
  assert.match(html, /量价风险剔除 1 只/);
  assert.match(html, /巨量滞涨/);
  assert.match(html, /&lt;大连热电&gt;/);
  assert.ok(!html.includes('<大连热电>'));
});

test('规则口径包含量价派发过滤说明', () => {
  const html = renderHtml({ rows, meta, prevCodes: [] });

  assert.match(html, /量比 = 当日累计成交量 ÷ 前 5 日均量/);
  assert.match(html, /炸板回落/);
});
