# 全局「选股」聊天命令 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让用户在任何 DSH 会话里说"选股"，都会固定从 `/Users/fa/stock` 执行动量筛选脚本，并按统一口径汇报三组榜单。

**Architecture:** 只新增一个用户级技能文件 `~/.agents/skills/stock-selection/SKILL.md`。技能只写"在哪跑、怎么映射参数、跑完怎么读"，规则细则仍引用仓库内项目级 SKILL.md，避免复制漂移。

**Tech Stack:** Markdown 技能文件；执行侧为仓库现有 Node 24 CLI，零依赖。

**Spec:** `docs/specs/2026-12-10-stock-selection-command-design.md`

## Global Constraints

- 不改动 `scripts/` 下任何代码，不新增依赖。
- 全局技能中不得复制完整规则表（通道阈值、风险条件），只引用项目级 SKILL.md。
- 固定工作目录 `/Users/fa/stock`；所有相对路径（`out/`、`data/`）都依赖它。
- 汇报必须包含本轮 N、数据源、以及"候选池不是买入建议"。
- 行情源全挂时声明放弃本轮并保留上一版，不得编造数字。

## Review Focus

- 用户说"剔除涨停"却没加 `--exclude-limit-up`：应真的把涨停/一字从榜单剔除。
- 用户说"盯盘"却跑了一次性命令：应使用 `--watch 300`。
- 脚本报错（新浪+腾讯都挂）时仍汇报旧榜单：应明确说明失败与上一版时间。
- 在非 `/Users/fa/stock` 目录直接跑脚本：输出会落到错误位置，必须先 `cd`。
- 汇报把"涨停/一字"票写成推荐：必须标红说明当下买不进。

---

### Task 1: 创建全局触发技能并验证

**Files:**
- Create: `~/.agents/skills/stock-selection/SKILL.md`
- Test: 实跑命令 + 目录检查（无自动化测试，技能为文档型）

**Interfaces:**
- Consumes: 仓库现有 CLI `.dsh/skills/mainline-momentum-screen/scripts/screen.mjs`（参数 `--top`、`--watch`、`--exclude-limit-up`）
- Produces: 技能名 `stock-selection`；后续会话按描述触发

- [ ] **Step 1: 从仓库目录实跑一次，确认基线可用**

Run: `cd /Users/fa/stock && node .dsh/skills/mainline-momentum-screen/scripts/screen.mjs`
Expected: stderr 出现 `候选 N → 命中 M`，`out/<今日>/screen.csv` 更新。

- [ ] **Step 2: 写全局技能文件**

写入 `~/.agents/skills/stock-selection/SKILL.md`，frontmatter 含 `name: stock-selection`，description 覆盖"选股/筛股/今天买什么/跑动量榜/盯盘"；正文含固定目录、默认命令、口语参数映射、CSV 列口径、三组汇报格式、失败处理、边界（不复制规则表）。

- [ ] **Step 3: 确认技能可被发现**

Run: `ls ~/.agents/skills/stock-selection/SKILL.md` 且 `head -6` 的 `name` 为 `stock-selection`
Expected: 文件存在、frontmatter 合法。

- [ ] **Step 4: 验证参数映射（不改代码，只验命令形态）**

Run: `cd /Users/fa/stock && node .dsh/skills/mainline-momentum-screen/scripts/screen.mjs --help`
Expected: 帮助里出现 `--top`、`--watch`、`--exclude-limit-up`，与技能中的映射一致。

- [ ] **Step 5: 提交**

```bash
git add docs/specs/2026-12-10-stock-selection-command-design.md docs/superpowers/plans/2026-12-10-stock-selection-command.md
git commit -m "docs: design and plan for global stock-selection trigger"
```

（全局技能在 `~/.agents/` 下，不在本仓库，不纳入提交。）
