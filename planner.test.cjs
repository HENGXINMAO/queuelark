"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { solve, deadline } = require("./planner.js");
const doc = require("./sample.json");
const pair = {
  tools: { a: 2, b: 5 },
  tasks: [
    { id: "x", duration: 3, uses: ["a", "b"] },
    { id: "y", duration: 4, uses: ["a", "b"], after: ["x"] },
  ],
};
function cli(args, input = doc) {
  const run = spawnSync(process.execPath, ["cli.cjs", "-", ...args], {
    encoding: "utf8",
    cwd: __dirname,
    input: typeof input === "string" ? input : JSON.stringify(input),
  });
  return [run.status, JSON.parse(run.stdout || run.stderr)];
}
test("example moves capture ahead of visual-scan", () => {
  const r = solve(doc);
  assert.deepEqual(
    [
      r.status,
      r.baseline.end,
      r.plan.end,
      r.saved,
      r.lowerBound,
      r.initialBound,
    ],
    ["optimal", 17, 15, 2, 15, 13],
  );
  const embed = r.plan.rows.find((t) => t.id === "embed");
  assert.equal(embed.start, 6);
  assert.deepEqual(embed.blockedBy, [
    { kind: "tool", tool: "gpu", id: "draft", cooldown: 1 },
  ]);
});
test("private GPU changes optimum", () => {
  const alt = structuredClone(doc);
  for (const t of alt.tasks) t.uses = t.uses.filter((k) => k !== "gpu");
  assert.equal(solve(alt).plan.end, 13);
});
test("two simultaneous locks use longest cooldown and no trailing wait", () => {
  const r = solve(pair);
  assert.equal(r.plan.end, 12);
  assert.equal(r.plan.rows[1].start, 8);
  assert.equal(r.visited, 0);
});
test("zero budget keeps a feasible plan and an honest interval", () => {
  const result = solve(doc, { budget: 0 });
  assert.deepEqual(
    [result.status, result.visited, result.lowerBound, result.plan.end],
    ["feasible", 0, 13, 17],
  );
  assert.deepEqual(
    [12, 13, 16, 17].map((t) => deadline(result, t)),
    ["impossible", "unknown", "unknown", "met"],
  );
  assert.equal(deadline(solve(doc), 14), "impossible");
  assert.equal(solve(pair, { budget: 0 }).status, "optimal");
});
test("a budget counts search nodes, including pruned nodes", () => {
  for (let budget = 1; budget <= 12; budget++) {
    const r = solve(doc, { budget });
    assert.ok(r.visited <= budget);
    assert.ok(r.lowerBound <= 15 && r.plan.end >= 15);
    if (r.status === "optimal") assert.equal(r.plan.end, 15);
  }
});
test("releases, parallel work and out-of-order references", () => {
  const result = solve({
    tools: {},
    tasks: [
      { id: "later", duration: 1, after: ["p", "q"] },
      { id: "p", duration: 4 },
      { id: "q", duration: 2, ready: 4 },
    ],
  });
  assert.deepEqual(
    result.plan.rows.map((t) => t.start),
    [6, 0, 4],
  );
  assert.deepEqual(result.plan.rows[2].blockedBy, [{ kind: "ready" }]);
});
test("reject cycles, duplicate ids and missing references", () => {
  for (const after of [["y"], ["x", "x"], ["missing"]]) {
    const x = structuredClone(pair);
    x.tasks[1].after = after;
    assert.throws(() => solve(x));
  }
  const y = structuredClone(pair);
  y.tasks[0].after = ["y"];
  assert.throws(() => solve(y), /cycle/);
  const z = structuredClone(pair);
  z.tasks[1].id = "x";
  assert.throws(() => solve(z), /Duplicate/);
});
test("reject invalid numbers and budgets", () => {
  for (const value of [null, -1, NaN, Infinity, 1.5, "2", 1000001, false]) {
    assert.throws(() => solve(doc, { budget: value }));
    assert.throws(() => solve({ ...pair, tools: { a: value, b: 0 } }));
    for (const key of ["ready", "duration"]) {
      const x = structuredClone(pair);
      x.tasks[0][key] = value;
      assert.throws(() => solve(x));
    }
  }
  assert.throws(() => solve({ tools: {}, tasks: [{ id: "t", duration: 0 }] }));
  assert.throws(() => deadline(solve(doc), -1));
});
test("reject malformed fields and ambiguous references", () => {
  for (const bad of [
    null,
    {},
    [],
    { ...doc, extra: true },
    { tools: {}, tasks: [] },
    { ...doc, tools: [] },
    { ...pair, tools: { a: 1 } },
    { tools: {}, tasks: Array(17).fill({ id: "t", duration: 1 }) },
  ])
    assert.throws(() => solve(bad));
  for (const patch of [
    { id: "<b>" },
    { use: ["a"] },
    { uses: ["a", "a"] },
    { uses: 1 },
    { after: null },
    { id: "__proto__" },
  ]) {
    const x = structuredClone(pair);
    Object.assign(x.tasks[0], patch);
    assert.throws(() => solve(x));
  }
});
test("full 16-bit masks, max times and large schedule", () => {
  const keys = Array.from({ length: 16 }, (_, i) => "t" + i);
  const tools = Object.fromEntries(keys.map((k) => [k, 1000000]));
  const tasks = keys.map((id, i) => ({
    id,
    duration: 1000000,
    ready: 1000000,
    uses: keys,
    after: keys.slice(i + 1),
  }));
  assert.equal(solve({ tools, tasks }).plan.end, 32000000);
  assert.throws(() => solve({ tools: { ...tools, t: 0 }, tasks }));
});
test("results survive repeated calls and validation failures", () => {
  const before = JSON.stringify(doc),
    first = solve(doc);
  solve(pair);
  assert.throws(() => solve({}));
  assert.deepEqual(solve(doc), first);
  assert.equal(JSON.stringify(doc), before);
});
test("CLI exit codes distinguish impossible and unresolved", () => {
  for (const [args, code, verdict] of [
    [["--deadline", "15"], 0, "met"],
    [["--deadline", "14"], 1, "impossible"],
    [["--budget", "0", "--deadline", "14"], 3, "unknown"],
  ]) {
    const [exit, r] = cli(args);
    assert.equal(exit, code);
    assert.equal(r.deadline.verdict, verdict);
  }
});
test("CLI rejects invalid input and flags", () => {
  for (const args of [
    ["--deadline"],
    ["--test", "1"],
    ["--budget", "1", "--budget", "1"],
    ["--deadline", "-1"],
  ])
    assert.equal(cli(args)[0], 2);
  assert.equal(cli([], "{")[0], 2);
});
test("kernel needs no host imports", () => {
  const bytes = Buffer.from(require("./kernel.js"), "base64");
  const mod = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  const wasm = new WebAssembly.Instance(mod).exports;
  const words = new Uint32Array(wasm.memory.buffer, wasm.DATA.value, 120);
  assert.equal(wasm.solve(), 1);
  words[0] = 1;
  words[18] = 1;
  words[21] = 1;
  assert.equal(wasm.solve(), 2);
});
