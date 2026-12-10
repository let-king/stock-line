# 主线动量选股 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用一条命令（可 `--watch` 每 5 分钟）从沪深主板全市场筛出"上周已启动、本周按每日 3% 加速"的候选股，输出自刷新 HTML 榜单 + CSV。

**Architecture:** 纯 Node 24、零依赖的 CLI。快照（新浪分页）→ 日 K（东财前复权，按票缓存）→ 纯函数规则计算 → 板块补列（仅入榜股）→ HTML/CSV 输出。所有网络访问走带退避的 `getJson`，所有规则计算是无副作用的纯函数，便于用固定数据测边界。

**Tech Stack:** Node 24 内置 `fetch` / `node:test` / `assert`，无 npm 依赖。

**Spec:** `docs/specs/2026-12-10-mainline-momentum-screen-design.md`

## Global Constraints

- Node 24；零第三方依赖（不得新增 `package.json` 依赖）。
- 所有 HTTP 必须经 `getJson`（含重试与超时），不得直接 `fetch`。
- 所有金额统一为「元」，市值统一为「元」（新浪返回的 `nmc`/`mktcap` 字段单位是万元，解析时 ×10000）。
- 所有百分比契约：函数内部用**百分数**（如 `8.5` 表示 8.5%），只在渲染时加 `%`。
- 日期一律 `YYYY-MM-DD` 字符串；时区固定 `Asia/Shanghai`。
- 缓存目录 `<dataDir>/klines/<code>.json`；输出目录 `<outDir>/<asOf>/`，含 `index.html`、`screen.csv`、`last.json`。
- 测试命令：`NODE=~/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node; $NODE --test tests/*.test.mjs`

## Review Focus

- **基准周内停牌的股票**：不能因为向前找到了更早的收盘价，就把停牌期间的跌幅算成「上周 +30%」顶到榜首——应剔除。
- **除权日**：涨跌幅必须用东财返回的 `pct_chg` 字段判跌停，不能用前复权 OHLC 反推。
- **周一盘前**：不能退化成阈值 `3%×0`，必须回落到上一交易日收盘（asOf=上周五，N=5）。
- **快照价格缺失/为 0**（停牌、未开盘）：不能当成 0 涨幅参与计算，应剔除并在报告计数。
- **板块接口失败**：榜单必须照常产出，板块列留空并标注，不能整轮失败。

---

### Task 1: HTTP 工具与配置

**Files:**
- Create: `scripts/lib/http.mjs`
- Create: `scripts/lib/config.mjs`
- Test: `tests/http.test.mjs`, `tests/config.test.mjs`

**Interfaces:**
- Produces:
  - `getJson(url: string, opts?: {headers?, retries?: number, timeoutMs?: number, fetchImpl?: typeof fetch}): Promise<any>`
  - `mapLimit<T,R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]>`
  - `DEFAULTS`（见下）与 `loadConfig(overrides?: object): Config`（深合并）
  - `DEFAULTS` 形状：`{universe:{prefixes:[...], excludeNamePattern:'ST|退', minListedBars:60}, channels:{A:{week1Min:0,week1Max:10,factor:3}, A2:{week1Min:10,week1Max:20,factor:3}, B:{week1Min:20,week2Min:5}}, risk:{maxDownDays:2,maxLimitDown:0,limitPct:9.8}, top:30, intervalSec:300, concurrency:20}`

- [ ] **Step 1: 写失败测试** `tests/http.test.mjs`：`mapLimit([1,2,3,4,5], 2, fn)` 结果顺序一致且并发峰值 ≤2；`getJson` 用注入的 `fetchImpl` 前两次返回 503、第三次返回 `{ok:1}`，断言最终 `{ok:1}` 且调用 3 次；`getJson` 超时（`AbortError`）重试后抛错。
- [ ] **Step 2: 运行** `$NODE --test tests/http.test.mjs`，预期 FAIL（模块不存在）。
- [ ] **Step 3: 实现** `getJson`：`AbortSignal.timeout(timeoutMs)`、指数退避 `300ms * 2^attempt`、仅对网络错误/5xx/429 重试、JSON 解析失败不重试；`mapLimit` 用共享游标的 worker 池保序。
- [ ] **Step 4: 实现 config**：`loadConfig` 递归合并，`excludeNamePattern` 编译成 `RegExp`。
- [ ] **Step 5: 运行** `$NODE --test tests/*.test.mjs`，预期全 PASS。
- [ ] **Step 6: 提交** `git add -A && git commit -m "feat: http helpers and config"`

---

### Task 2: 交易日历与窗口解析

**Files:**
- Create: `scripts/lib/calendar.mjs`
- Test: `tests/calendar.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces:
  - `ymd(d: Date): string`
  - `weekStart(dateStr: string): string`（该日期所在自然周的周一）
  - `resolveWindow(args: {now?: Date, tradingDates: string[], openTime?: string, closeTime?: string}): {asOf: string, mode: 'pre'|'live'|'post', n: number, week: string[], prevWeek: string[], prevPrevWeek: string[], weekToDate: string[]}`

**口径**（必须与 spec 4.1a 一致）：
- 交易日盘中（09:30–15:00）：`asOf = 今天`，`n` 含今天，`mode='live'`。
- 交易日 15:00 后：`asOf = 今天`，`n` 含今天，`mode='post'`。
- 交易日 09:30 前：`asOf = 上一个交易日`，`mode='pre'`（周一盘前自然落到上周五，`n=5`）。
- 非交易日：`asOf = 不晚于今天的最后一个交易日`，`mode='post'`。

- [ ] **Step 1: 写失败测试**，用 2026-11-30(一)…2026-12-09(三) 的连续交易日数组：周一 08:00 → `asOf='2026-12-04'`、`n=5`、`mode='pre'`；周一 09:31 → `asOf='2026-12-07'`、`n=1`、`live`；周三 10:00 → `n=3`、`live`；周六 10:00 → `asOf='2026-12-04'`、`post`；周三 16:00 → `post`；`week.length===5`、`prevWeek[0]==='2026-11-30'`。
- [ ] **Step 2: 运行** `$NODE --test tests/calendar.test.mjs`，预期 FAIL。
- [ ] **Step 3: 实现**；`week`/`prevWeek`/`prevPrevWeek` 从 `tradingDates` 过滤，`weekToDate = week.filter(d => d <= asOf)`。
- [ ] **Step 4: 运行**，预期 PASS。
- [ ] **Step 5: 提交**

---

### Task 3: 规则引擎（核心）

**Files:**
- Create: `scripts/lib/rules.mjs`
- Test: `tests/rules.test.mjs`

**Interfaces:**
- Consumes: `config.channels`、`config.risk`
- Produces:
  - `evaluateStock(input: Quote, ctx: Ctx): Row | null`
  - `rankRows(rows: Row[], config): Row[]`
  - `Quote = {code, name, price, preClose, open, high, low, pctChg, amount, turnover, marketCap}`
  - `Ctx = {weekToDate: string[], n: number, getBar(date: string): Bar|null, prevWeekLast: string, prevPrevWeekLast: string, config: Config}`（`Bar` 见 Task 5：`{date, open, close, high, low, volume, amount, pct, turnover}`）
  - `Row = {code, name, channel:'A'|'A2'|'B', week1Pct, week2Pct, downDays, limitDowns, todayPct, flags:string[], price, amount, turnover, marketCap}`

**判定**（全部用百分数）：
- `week1Pct` = `getBar(prevWeekLast).close / getBar(prevPrevWeekLast).close - 1`，×100。
- `week2Pct` 用**现价**（盘中即最新价）：`price / getBar(prevWeekLast).close - 1`，×100。
- 通道 A：`week1Pct > 0 && week1Pct <= 10 && week2Pct >= 3*n`。
- 通道 A2：`week1Pct > 10 && week1Pct <= 20 && week2Pct >= 3*n`。
- 通道 B：`week1Pct > 20 && week2Pct > 5`。
- `downDays`：`weekToDate` 中每个 `d`，`d===asOf` 时用 `price` 对比前一交易日收盘，否则 `getBar(d).close < getBar(前一交易日).close`；今日阳线数计入。
- `limitDowns`：`getBar(d).pct <= -(limitPct)` 的天数；今日用 `todayPct <= -limitPct`。
- 淘汰：`downDays > 2 || limitDowns > 0`、`price<=0`、`getBar(prevWeekLast)===null`、`getBar(prevPrevWeekLast)===null`。
- `flags`：`'limitUp'`（`price >= round(preClose*1.1,2)-0.005`）、`'oneWord'`（且 `open >= 同价-0.005`）。
- `rankRows`：先剔 `channel===null`，按通道序 A<A2<B → `week2Pct` 降序 → `amount` 降序。

- [ ] **Step 1: 写失败测试**，构造一周 5 天 + 前两周的 `getBar` 桩，断言：
  - 上周 5%、本周 8%、n=3 → `channel='A'`；
  - 上周 10.0 → A；上周 10.01 → A2；上周 20.0 → A2；上周 20.01、本周 6 → B；
  - 上周 25、本周 4.9 → `null`；上周 0 → `null`；上周 -3 → `null`；
  - 本周 3 根阴线 → `null`；1 次跌停 → `null`；
  - `price=0` → `null`；`prevWeekLast` 无 bar → `null`；
  - 排序：B 通道周涨幅更大的票排不到 A 通道前面。
- [ ] **Step 2: 运行** `$NODE --test tests/rules.test.mjs`，预期 FAIL。
- [ ] **Step 3: 实现** `evaluateStock`（纯函数，不碰网络/时钟）。
- [ ] **Step 4: 运行**，预期 PASS。
- [ ] **Step 5: 提交**

---

### Task 4: 全市场快照

**Files:**
- Create: `scripts/lib/snapshot.mjs`
- Test: `tests/snapshot.test.mjs` + 夹具 `tests/fixtures/sina-page.json`

**Interfaces:**
- Consumes: `getJson`、`mapLimit`
- Produces:
  - `parsePage(text: string): Quote[] | []`（空串/`'null'` → `[]`）
  - `fetchSnapshot(opts: {fetchImpl?, concurrency?, pages?: number, maxPages?: number}): Promise<Map<string, Quote>>`
  - `inUniverse(quote, config): boolean`
- 分页：`https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=N&num=100&sort=symbol&asc=1&node=hs_a`，翻到返回空数组为止（约 56 页）。
- 字段映射：`code←code`、`name←name`、`price←+trade`、`preClose←+settlement`、`open←+open`、`high←+high`、`low←+low`、`pctChg←+changepercent`、`amount←+amount`（元）、`turnover←+turnoverratio`、`marketCap←+nmc*10000`（元）。
- `inUniverse`：代码以 600/601/603/605/000/001/002/003 开头、名称不匹配 `config.universe.excludeNamePattern`、`price>0 && amount>0`。

- [ ] **Step 1: 写失败测试**：夹具含 `bj920000`、`sh600519`、`sz300750`、`sz000002`（名称含 `ST`）、一条 `trade:"0.000"`；断言 `fetchSnapshot` 返回 Map 大小、`nmc*10000` 单位、`bj`/`300`/`ST`/价格为 0 的被 `inUniverse` 拒绝、`parsePage('null')` 返回 `[]`。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现**；分页用 `mapLimit` 并发 4，遇空页即停。
- [ ] **Step 4: 运行**，预期 PASS。
- [ ] **Step 5: 提交**

---

### Task 5: 日 K 缓存与板块归属

**Files:**
- Create: `scripts/lib/klines.mjs`, `scripts/lib/boards.mjs`
- Test: `tests/klines.test.mjs`, `tests/boards.test.mjs`

**Interfaces:**
- Consumes: `getJson`
- Produces:
  - `secid(code: string): string`（`6` 开头 → `1.<code>`，否则 `0.<code>`）
  - `fetchBars(code: string, opts?: {fetchImpl?}): Promise<{dktotal: number, bars: Bar[]}>`，`Bar = {date, open, close, high, low, volume, amount, pct, turnover}`
  - `loadBars(code, {asOf, needThrough, cacheDir, fetchImpl?}): Promise<{dktotal, bars}>`（缓存新鲜则直接返回；`lastBarDate >= needThrough` 视为新鲜）
  - `getBarWithFallback(bars, date, maxLookbackDays=5): Bar | null`（向前逐日找，找不到或超出窗口 → `null`）
  - `fetchBoards(code, {fetchImpl?}): Promise<string[]>`
  - `pickMainBoards(names: string[], max=3): string[]`（过滤 `深股通|沪股通|MSCI|富时|标准普尔|融资融券|转融券|预盈|破净|百元|次新|地域` 类，保留行业在前）
- 东财日 K URL：`https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=<secid>&klt=101&fqt=1&lmt=40&end=20500101&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61`
- 行格式：`date,open,close,high,low,volume,amount,amp,pct,chg,turnover`。
- 板块 URL：`https://push2.eastmoney.com/api/qt/slist/get?spt=3&secid=<secid>&fields=f12,f14,f3&pn=1&pz=60&po=1&np=1`。

- [ ] **Step 1: 写失败测试**：给定 K 线原始行，断言 `bars[0]` 字段（`pct` 是原值不是复权反推）；`getBarWithFallback` 在 `date` 缺失时回退 1 天、超过 5 天返回 `null`；`pickMainBoards` 剔除「深股通」「广东板块」，保留「汽车」；缓存命中时不调用 `fetchImpl`。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现**；缓存写 `{lastBarDate, dktotal, bars}` 到 `<cacheDir>/<code>.json`。
- [ ] **Step 4: 运行**，预期 PASS。
- [ ] **Step 5: 提交**

---

### Task 6: 报告渲染

**Files:**
- Create: `scripts/lib/report.mjs`
- Test: `tests/report.test.mjs`

**Interfaces:**
- Consumes: `Row`、`meta`
- Produces:
  - `renderHtml({rows, meta, prevCodes}): string`
  - `renderCsv(rows): string`
  - `meta = {asOf, mode, n, generatedAt, weekLabel, hitCount, droppedCount, boardFailed}`
- HTML 必须含：`<meta http-equiv="refresh" content="<interval>">`、表头列「代码/名称/板块/通道/上周%/本周%/阴线/跌停/今日%/成交额/换手/流通市值/标记」、`meta.asOf` 与 `generatedAt`、上一轮新增/移出标记（`prevCodes` 差集）。
- CSV 表头与 HTML 同列，UTF-8 BOM 前缀 `\ufeff`（Excel 中文不乱码）。

- [ ] **Step 1: 写失败测试**：断言 HTML 含 `http-equiv="refresh"` 且秒数取自 `meta.intervalSec`；含 `600519` 与 `贵州茅台`；含 `新进` 标记；`renderCsv` 首字符是 `\ufeff` 且行数 = rows+1。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现**（暗色专业风格，内联 CSS，无外链）。
- [ ] **Step 4: 运行**，预期 PASS。
- [ ] **Step 5: 提交**

---

### Task 7: CLI 编排 + 技能文档 + 实盘验收

**Files:**
- Create: `scripts/screen.mjs`
- Create: `.dsh/skills/mainline-momentum-screen/SKILL.md`
- Test: `tests/cli.test.mjs`

**Interfaces:**
- Consumes: 前述全部模块
- Produces: `screen.mjs` CLI，参数 `--top <n>`、`--watch [sec]`、`--interval <sec>`、`--out <dir>`、`--data <dir>`、`--exclude-limit-up`、`--help`
- 流程：取上证指数日 K（`1.000001`，`lmt=400`）→ `tradingDates` → `resolveWindow` → 快照 → `inUniverse` 过滤 → 并发 20 拉日 K（`needThrough` = `asOf` 的前一交易日；`mode==='post'` 时 = `asOf`）→ `evaluateStock` → `rankRows` → 前 `top` 只补板块 → 渲染写盘。
- 输出：`<out>/<asOf>/index.html`、`screen.csv`、`last.json`（供下一轮 diff）。stderr 打印进度与耗时。

- [ ] **Step 1: 写失败测试**：`--help` 退出码 0 且含 `--watch`；`--top 5` 时 `rankRows` 结果被截断（用注入的假数据，不联网）。
- [ ] **Step 2: 运行**，预期 FAIL。
- [ ] **Step 3: 实现 CLI**；错误路径：快照失败→报错退出码 1 且保留旧 `index.html`；板块失败→照常出榜标 `boardFailed`。
- [ ] **Step 4: 写 SKILL.md**（触发词、一条命令用法、口径表、失败处理、免责声明：候选池不是买入指令）。
- [ ] **Step 5: 运行** `$NODE --test tests/*.test.mjs`，预期全 PASS。
- [ ] **Step 6: 实盘验收**：盘中跑一次 `node scripts/screen.mjs --top 30`，检查输出 10–40 只、抽 3 只手工核对上周/本周涨幅、确认板块列与封板标记；再跑 `--watch 300` 确认第二轮不重拉日 K。
- [ ] **Step 7: 提交**

---

## 验收清单（对应 spec 第八节）

- [ ] 今天盘前数据（2026-12-09 收盘态）跑通，10–40 只，抽查 3 只数字正确。
- [ ] `--watch 300` 每轮只重拉快照，日 K 命中缓存。
- [ ] 断网/限频：进程不崩、报错清楚、旧榜单保留。
- [ ] 每只票可见：通道、上周%、本周%、N、阴线、跌停、今日%、成交额、换手、流通市值、板块、封板标记。
