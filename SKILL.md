---
name: queuelark
description: Plan up to 16 agent tasks sharing exclusive tools, explain waits and check deadlines using QueueLark's offline scheduler.
---

# Schedule a tool-sharing workflow

Run from the directory containing this file with Node.js 22 or later.

1. Establish the time unit, durations, release times, dependencies and cooldowns. Explicitly label estimates. Use one exclusive tool per single-slot resource. If an agent can only do one thing at a time, include it as a tool.
2. Construct JSON as in [sample.json](sample.json). Keep to 1–16 tasks and up to 16 tools. Include only IDs, timing and constraints. Leave prompts, credentials and tool payloads out.
3. Pass the JSON on stdin to `node cli.cjs -` or use a local input file. Add `--deadline N` for a finish target or `--budget N` to cap search nodes. Arguments are whole numbers. Use [README.md](README.md) for schema details.
4. Parse stdout as JSON for exits 0, 1 and 3. Exit 2 is an error on stderr. Correct input errors before proceeding. Exit 1 means the deadline is proven impossible under this model. Exit 3 means unresolved. A larger search budget may help.
5. Report the interval from `lowerBound` to `plan.end`, the baseline, the time unit and the assumptions. Call a plan optimal only if `status` is `optimal`. Sort rows by start and explain significant waits using `blockedBy`. Tasks with the same start may run in parallel.
6. For an unlimited private-tool scenario, remove just that tool from every task's `uses` and solve again. State whether both optima were proven. A private resource for every task differs from adding one spare.

The planner produces a proposal. Running agents or reserving resources is outside its scope.
