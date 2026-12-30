# QueueLark · 排程云雀

**Which agent gets the browser first?** Schedule overlapping tool calls with a small Rust solver that runs in a browser tab or a Node process. Compare two timelines, inspect each wait and see how much a private GPU would buy you.

[Download source](https://github.com/HENGXINMAO/queuelark/archive/refs/heads/main.zip) · [Example input](sample.json) · [Agent instructions](SKILL.md) · [中文说明](#中文说明)

![QueueLark showing a visual review pipeline, the GPU cooldown that delays embed, and the effect of giving each task a private GPU](preview.png)

## Try it offline

Unzip the source, then open **index.html**. Everything runs in the tab. No account, server, model or package install is required. To make a portable single file with the licenses included, run `node pack.cjs` and open `dist/queuelark.html`.

1. Select **Greedy** and click **capture**. The browser is busy with visual-scan until tick 5 and needs one tick to cool down.
2. Select **Planned**. Keeping the browser free for capture at tick 2 unlocks downstream work. The final check finishes at **15 instead of 17**.
3. Choose **gpu** under **What if**. Giving every task a private GPU drops the optimum to **13**. This is a separate solve with GPU conflicts removed. A second shared GPU would be a different model.
4. **Edit workflow** accepts the input format below. **Export JSON** saves the current workflow and both schedules. To edit a saved result again, paste its `workflow` object.

These numbers describe the synthetic example. They measure simulated ticks, with no claim about wall-clock speed.

## Agent and CI use

Requires Node.js 22+ with WebAssembly enabled. The CLI emits JSON. It can read a file or one workflow on standard input via `-`.

```sh
node cli.cjs sample.json --deadline 15
node cli.cjs sample.json --budget 0 --deadline 14
```

| Exit | Meaning | Example |
| --- | --- | --- |
| 0 | A valid plan meets the deadline, or no deadline was requested | 15 with the default budget |
| 1 | A proven lower bound exceeds the deadline | 14 with the default budget |
| 2 | Invalid arguments, input or runtime error | A dependency cycle |
| 3 | No plan found within the deadline and no proof of impossibility | 14 with zero search nodes |

A successful run without a deadline can still have `status: "feasible"`. Check the status before claiming optimality. A CLI response includes the exact starts, ends and tight constraints under `plan.rows`, the greedy schedule under `baseline`, a lower bound and the number of search nodes visited. Rows preserve input order. Sort by `start` when dispatch order matters.

```js
const { solve, deadline } = require("./planner.js");
const r = solve(require("./sample.json"), { budget: 50000 });
console.log(r.status, r.lowerBound, r.plan.end, deadline(r, 15));
// optimal 15 15 met
```

## Input

```json
{
  "tools": { "browser": 1, "repo": 0 },
  "tasks": [
    { "id": "capture", "duration": 3, "uses": ["browser"] },
    { "id": "review", "duration": 2, "ready": 1, "uses": ["repo", "browser"], "after": ["capture"] }
  ]
}
```

- Use one consistent unit of time. Task durations are positive integers, and release times (`ready`) and tool cooldowns are nonnegative integers. Each is capped at 1,000,000 ticks.
- Define 1–16 tasks and 0–16 tools. Names start with an ASCII letter and can contain letters, digits, underscores and hyphens, up to 31 characters. References are case-sensitive and unique within each list. Task IDs are unique. Use unique JSON keys.
- All `after` tasks must finish before this task can start. Forward references work. Cycles are rejected. Omitted lists are empty and `ready` defaults to zero.
- A task acquires every tool in `uses` at once and holds them throughout its run. A tool with gap 1 becomes available one tick after the task ends. The objective is the last task finish, so trailing cooldowns add no cost. In the two-task example, review runs from tick 4 to tick 6.
- There is no implicit worker limit. Model a single agent as another exclusive tool if its tasks must run sequentially.

## How the search works

The [Rust kernel](kernel.rs) runs without an allocator or host imports. [JavaScript](planner.js) validates input, packs it into integer masks, checks both schedules independently and lists the constraints that become satisfied exactly at each start. These explanations describe the particular order found. Other optimal orders may exist.

1. An earliest-start greedy pass appends tasks to resource queues, breaking ties by input order. This gives a feasible upper bound.
2. The initial lower bound combines the longest precedence path with each tool's minimum load and earliest possible first use.
3. At a search node, propagate minimum start times through the graph. Discard cycles and branches that cannot improve the current plan. For a pair of clashing tasks, branch on which goes first. Each branch enforces the longest cooldown among their shared tools.
4. The result is **optimal** when the search is exhausted or the best plan reaches the lower bound. When the node budget runs out earlier, **feasible** means the true optimum is between `lowerBound` and `plan.end`. The default is 50,000 nodes, selectable from zero to 1,000,000.

The search is exponential and synchronous. Large budgets can block the tab. QueueLark plans deterministic, uninterrupted tasks. It does not run tools, observe real latencies, assign costs, support capacity pools or reschedule failures.

## Rebuild and verify

```sh
node --test planner.test.cjs
rustup target add wasm32-unknown-unknown
node build.cjs
node --test planner.test.cjs
```

The checked-in [kernel.js](kernel.js) embeds a Wasm build made with Rust 1.101.0. Rebuilding needs Rust with edition 2024 support. Different compiler versions can emit different bytes.

For an optional independent check, use Python 3.12 in an isolated environment.

```sh
python -m pip install ortools==9.15.6755
python oracle.py
```

[oracle.py](oracle.py) builds a separate CP-SAT model with one no-overlap constraint per tool. The demo and 200 seeded small graphs matched its optima at the largest budget. Three budgets per case exercise both schedules and bounds, including incomplete searches. This check covers the samples, without guaranteeing that every large input will finish within budget.

## 中文说明

Queue 是队列，Lark 是云雀。**排程云雀**帮助多个 Agent 安排浏览器、GPU 和工作区的使用次序。点击任务可以看到它在等哪个前置步骤、哪件工具，或哪段冷却时间。切换资源可以估算每个任务独享该资源时，最短工期会怎样变化。

解压后打开 `index.html`，或运行 `node cli.cjs sample.json --deadline 15`。示例中，把截图安排在耗时较长的页面扫描之前，整体工期从 17 个时间单位缩短到 15 个。若每项任务独享 GPU，最短工期是 13 个单位。最多支持 16 个任务和 16 种互斥资源，仅做离线规划。搜索预算耗尽时，结果会区分“可行”与“已证明最优”。

## Origin and license

An independent implementation of the job-shop scheduling workflow described in [Google's job shop guide](https://developers.google.com/optimization/scheduling/job_shop). The reference project is [OR-Tools at 423ec78](https://github.com/google/or-tools/tree/423ec78dfe22d9d2fd6f2c2a50a8fc3830506938), licensed under Apache-2.0. QueueLark implements a focused scheduling problem with concurrent tool reservations, cooldowns, release times, search budgets and a visual counterfactual. It is unaffiliated with Google. No OR-Tools code or assets are bundled. The optional comparison uses its separately installed Python package.

Original work under [MIT](LICENSE). See [NOTICES](NOTICES) for Rust library attribution.
