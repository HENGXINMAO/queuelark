(function (host) {
  "use strict";
  const node = typeof module === "object";
  const binary = node ? require("./kernel.js") : host.QueueLarkKernel;
  const wasm = new WebAssembly.Instance(
    new WebAssembly.Module(
      Uint8Array.from(atob(binary), (c) => c.charCodeAt(0)),
    ),
  ).exports;
  const data = new Uint32Array(
    wasm.memory.buffer,
    Number(wasm.DATA.value),
    120,
  );
  function check(ok, msg) {
    if (!ok) throw new Error(msg);
  }
  function object(v, name, keys) {
    check(
      v && typeof v === "object" && !Array.isArray(v),
      name + " must be an object",
    );
    if (keys)
      for (const k of Object.keys(v))
        check(keys.includes(k), "Unknown field in " + name + ": " + k);
  }
  function id(v) {
    check(
      typeof v === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,30}$/.test(v),
      "Invalid tool or task name",
    );
    return v;
  }
  function int(v, name, lo = 0) {
    check(
      Number.isSafeInteger(v) && v >= lo && v <= 1000000,
      name + " must be an integer from " + lo + " to 1000000",
    );
    return v;
  }
  function refs(list = [], keys, name) {
    check(
      Array.isArray(list) &&
        list.length <= 16 &&
        new Set(list).size === list.length,
      name + " must be an array of unique references",
    );
    for (const k of list)
      check(keys.includes(id(k)), name + ": unknown reference " + k);
    return [...list];
  }
  function normalize(doc) {
    object(doc, "input", ["tools", "tasks"]);
    object(doc.tools, "tools");
    const tools = Object.keys(doc.tools).map(id);
    check(tools.length <= 16, "Up to 16 tools");
    const gaps = tools.map((k) => int(doc.tools[k], k + " cooldown"));
    const tasks = doc.tasks;
    check(
      Array.isArray(tasks) && tasks.length && tasks.length <= 16,
      "Expected 1 to 16 tasks",
    );
    const names = tasks.map((t, i) => {
      object(t, "task " + i, ["id", "duration", "ready", "after", "uses"]);
      return id(t.id);
    });
    check(new Set(names).size === names.length, "Duplicate task id");
    const rows = tasks.map(({ id, duration, ready = 0, uses, after }) => ({
      id,
      duration: int(duration, id + " duration", 1),
      ready: int(ready, id + " ready"),
      uses: refs(uses, tools, id + " uses"),
      after: refs(after, names, id + " after"),
    }));
    return { rows, tools, gaps, names };
  }
  function mask(refs, keys) {
    return refs.reduce((m, key) => m | (1 << keys.indexOf(key)), 0);
  }
  // Check feasibility outside the kernel and identify all tight constraints.
  function readPlan({ rows, tools, gaps }, end, offset) {
    const out = rows.map((r, i) => ({
      ...r,
      start: data[offset + i],
      end: data[offset + i] + r.duration,
      blockedBy: [],
    }));
    const byId = new Map(out.map((t) => [t.id, t]));
    for (const t of out) {
      check(t.start >= t.ready, "Invalid release time");
      if (t.start === t.ready && t.ready > 0)
        t.blockedBy.push({ kind: "ready" });
      for (const dep of t.after) {
        const prev = byId.get(dep);
        check(t.start >= prev.end, "Dependency violation");
        if (t.start === prev.end) t.blockedBy.push({ kind: "task", id: dep });
      }
    }
    tools.forEach((tool, i) => {
      const users = out
        .filter((t) => t.uses.includes(tool))
        .sort((a, b) => a.start - b.start);
      for (let j = 1; j < users.length; j++) {
        const from = users[j - 1],
          to = users[j],
          free = from.end + gaps[i];
        check(to.start >= free, "Tool collision");
        if (to.start === free)
          to.blockedBy.push({
            kind: "tool",
            tool,
            id: from.id,
            cooldown: gaps[i],
          });
      }
    });
    check(Math.max(...out.map((t) => t.end)) === end, "Invalid finish");
    return { end, rows: out };
  }
  function solve(doc, { budget = 50000 } = {}) {
    const p = normalize(doc);
    int(budget, "budget");
    data.fill(0);
    data.set([p.rows.length, budget, ...p.gaps]);
    p.rows.forEach((t, i) =>
      data.set(
        [t.duration, t.ready, mask(t.uses, p.tools), mask(t.after, p.names)],
        18 + i * 4,
      ),
    );
    const code = wasm.solve();
    check(code !== 2, "Dependency cycle");
    check(code === 0, "Kernel rejected input");
    const baseline = readPlan(p, data[82], 88),
      plan = readPlan(p, data[83], 104);
    const [lowerBound, visited, optimal, initialBound] = data.slice(84, 88);
    check(
      initialBound <= lowerBound &&
        lowerBound <= plan.end &&
        plan.end <= baseline.end &&
        (!optimal || lowerBound === plan.end),
      "Inconsistent schedule bounds",
    );
    return {
      status: optimal ? "optimal" : "feasible",
      budget,
      visited,
      initialBound,
      lowerBound,
      saved: baseline.end - plan.end,
      baseline,
      plan,
    };
  }
  function deadline(result, target) {
    check(
      Number.isSafeInteger(target) && target >= 0,
      "Deadline must be a nonnegative safe integer",
    );
    return result.plan.end <= target
      ? "met"
      : result.lowerBound > target
        ? "impossible"
        : "unknown";
  }
  const api = { solve, deadline };
  if (node) module.exports = api;
  else host.QueueLark = api;
})(globalThis);
