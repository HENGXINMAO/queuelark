"""Development-only cross-check against a separate OR-Tools CP-SAT model."""
import json
import random
import subprocess
from pathlib import Path

import ortools
from ortools.sat.python import cp_model

HERE = Path(__file__).resolve().parent


def cases():
    yield json.loads((HERE / "sample.json").read_text(encoding="utf8"))
    rng = random.Random(32799)
    for _ in range(200):
        tools = {f"r{i}": rng.randrange(4) for i in range(rng.randrange(5))}
        tasks = []
        for i in range(rng.randint(1, 8)):
            tasks.append(dict(id=f"a{i}", duration=rng.randint(1, 7),
                              uses=[k for k in tools if rng.random() < .44],
                              ready=rng.randrange(7),
                              after=[t["id"] for t in tasks if rng.random() < .23]))
        rng.shuffle(tasks)
        yield {"tools": tools, "tasks": tasks}


def optimum(doc):
    m = cp_model.CpModel()
    tasks = doc["tasks"]
    tools = doc["tools"]
    # A serial schedule after all releases is always available for a DAG.
    horizon = max(t.get("ready", 0) for t in tasks) + sum(
        t["duration"] + max(tools.values(), default=0) for t in tasks)
    start = {t["id"]: m.new_int_var(t.get("ready", 0), horizon, t["id"]) for t in tasks}
    end = {t["id"]: start[t["id"]] + t["duration"] for t in tasks}
    for t in tasks:
        for dep in t.get("after", []):
            m.add(start[t["id"]] >= end[dep])
    for k, gap in tools.items():
        intervals = [m.new_fixed_size_interval_var(
            start[t["id"]], t["duration"] + gap, k + "/" + t["id"])
            for t in tasks if k in t["uses"]]
        if intervals:
            m.add_no_overlap(intervals)
    finish = m.new_int_var(0, horizon, "finish")
    m.add_max_equality(finish, list(end.values()))
    m.minimize(finish)
    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    if solver.solve(m) != cp_model.OPTIMAL:
        raise RuntimeError("No CP-SAT proof")
    return solver.value(finish)


def verify(doc, plan):
    rows = {t["id"]: t for t in plan["rows"]}
    assert len(rows) == len(doc["tasks"])
    assert max(t["end"] for t in rows.values()) == plan["end"]
    for t in doc["tasks"]:
        slot = rows[t["id"]]
        assert slot["start"] >= t.get("ready", 0)
        assert slot["end"] == slot["start"] + t["duration"]
        for dep in t.get("after", []):
            assert slot["start"] >= rows[dep]["end"]
    for k, gap in doc["tools"].items():
        windows = sorted((rows[t["id"]]["start"], rows[t["id"]]["end"] + gap)
                         for t in doc["tasks"] if k in t["uses"])
        for a, b in zip(windows, windows[1:]):
            assert a[1] <= b[0]


def main():
    samples = list(cases())
    js = """
    const {solve}=require('./planner.js');
    const cases=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
    console.log(JSON.stringify(cases.map(c=>[0,3,1000000].map(budget=>solve(c,{budget})))));
    """
    results = json.loads(subprocess.run(
        ["node", "-e", js], cwd=HERE, input=json.dumps(samples),
        text=True, capture_output=True, check=True).stdout)
    for i, (doc, reports) in enumerate(zip(samples, results, strict=True)):
        best = optimum(doc)
        for r in reports:
            verify(doc, r["plan"])
            verify(doc, r["baseline"])
            assert r["initialBound"] <= r["lowerBound"] <= best <= r["plan"]["end"], i
            if r["status"] == "optimal":
                assert r["plan"]["end"] == best, i
        assert reports[-1]["status"] == "optimal", i
    print(f"OR-Tools {ortools.__version__}: {len(samples)} optima matched at full budget, "
          f"{3*len(samples)} pairs of plans and bounds checked.")


if __name__ == "__main__":
    main()
