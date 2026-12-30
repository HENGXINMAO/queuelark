"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const example = {
    tools: { browser: 1, gpu: 1, workspace: 0 },
    tasks: [
      { id: "visual-scan", duration: 5, uses: ["browser"] },
      { id: "read-spec", duration: 2, uses: ["workspace"] },
      { id: "capture", duration: 2, uses: ["browser"], after: ["read-spec"] },
      { id: "embed", duration: 4, uses: ["gpu"], after: ["capture"] },
      { id: "draft", duration: 3, uses: ["gpu", "workspace"], ready: 1 },
      {
        id: "compare",
        duration: 3,
        uses: ["workspace"],
        after: ["embed", "draft"],
      },
      {
        id: "confirm",
        duration: 2,
        uses: ["browser", "workspace"],
        after: ["compare", "visual-scan"],
      },
    ],
  };
  const { solve } = QueueLark;
  let doc, answer, selected, view;
  const el = (tag, cl, text) => {
    const item = document.createElement(tag);
    if (cl) item.className = cl;
    if (text !== undefined) item.textContent = text;
    return item;
  };
  function inspect() {
    const row = answer[view].rows.find((t) => t.id === selected);
    const panel = $("inspect");
    panel.replaceChildren(
      el("small", "", "SELECTED TASK"),
      el("h2", "", row.id),
      el(
        "p",
        "",
        row.duration +
          " ticks · " +
          (row.uses.join(" + ") || "no shared tools"),
      ),
      el("h3", "", "Why start at tick " + row.start + "?"),
    );
    if (!row.blockedBy.length)
      panel.append(
        el(
          "p",
          "",
          row.start
            ? "The queue order left idle time before this task."
            : "Ready immediately. All required tools are free.",
        ),
      );
    for (const reason of row.blockedBy) {
      let label;
      if (reason.kind === "ready")
        label = "This is the earliest allowed start.";
      else if (reason.kind === "task")
        label = reason.id + " finishes at tick " + row.start + ".";
      else
        label =
          reason.id +
          " releases " +
          reason.tool +
          " at tick " +
          (row.start - reason.cooldown) +
          (reason.cooldown
            ? ", then " +
              reason.tool +
              " cools for " +
              reason.cooldown +
              " tick" +
              (reason.cooldown === 1 ? "" : "s")
            : "") +
          ".";
      panel.append(el("p", "", label));
    }
    for (const button of document.querySelectorAll("button.row"))
      button.setAttribute("aria-pressed", button.dataset.task === selected);
  }
  function simulate() {
    const key = $("tool").value;
    const output = $("effect");
    if (!key) {
      output.textContent = "No tools to duplicate.";
      return;
    }
    const next = solve(
      {
        ...doc,
        tasks: doc.tasks.map((t) => ({
          ...t,
          uses: (t.uses || []).filter((k) => k !== key),
        })),
      },
      { budget: answer.budget },
    );
    const gain = answer.plan.end - next.plan.end;
    output.replaceChildren(el("strong", "", next.plan.end + " ticks"));
    if (next.status === "optimal" && answer.status === "optimal") {
      output.append(
        el("span", "delta", gain ? gain + " fewer" : "No change"),
        el("p", "", "Both optima proven."),
      );
    } else
      output.append(
        el(
          "p",
          "",
          "Best found for this alternative. Exact difference unknown.",
        ),
      );
  }
  function draw() {
    const result = answer[view],
      base = view === "baseline",
      scale = answer.baseline.end;
    $("base").setAttribute("aria-pressed", base);
    $("plan").setAttribute("aria-pressed", !base);
    const chart = $("chart");
    chart.style.setProperty("--unit", 100 / Math.min(scale, 64) + "%");
    const line = el("div", "row axis"),
      ticks = el("span", "track");
    const divisions =
      window.innerWidth < 600 ? 3 : window.innerWidth < 1050 ? 5 : 8;
    const step = Math.ceil(scale / divisions);
    for (let t = 0; t < scale; t += step) {
      if (t && scale - t < step * 0.72) break;
      const u = el("u", "", t);
      u.style.left = (t / scale) * 100 + "%";
      ticks.append(u);
    }
    const last = el("u", "", scale);
    last.style.left = "100%";
    ticks.append(last);
    line.append(
      el("span", "", "TASK / TOOLS"),
      ticks,
      el("span", "time", "TICKS"),
    );
    chart.replaceChildren(line);
    for (const row of result.rows) {
      const button = el("button", "row");
      button.dataset.task = row.id;
      const label = el("span", "label"),
        track = el("span", "track");
      label.append(
        el("b", "", row.id),
        el("em", "", row.uses.join(" + ") || "—"),
      );
      const bar = el(
        "span",
        "bar",
        row.duration / scale > 0.09 ? row.duration : "",
      );
      bar.style.left = (row.start / scale) * 100 + "%";
      bar.style.width = (row.duration / scale) * 100 + "%";
      track.append(bar);
      if (!base && result.end < scale) {
        const tail = el("span", "tail");
        tail.style.left = (result.end / scale) * 100 + "%";
        tail.style.right = "0";
        track.append(tail);
      }
      button.append(
        label,
        track,
        el("span", "time", row.start + "–" + row.end),
      );
      button.title =
        row.id +
        " · " +
        row.start +
        " to " +
        row.end +
        " · " +
        row.uses.join(", ");
      button.setAttribute("aria-label", button.title);
      button.onclick = () => {
        selected = row.id;
        inspect();
      };
      chart.append(button);
    }
    const proven = answer.status === "optimal";
    const state = base
      ? "Greedy baseline"
      : proven
        ? "Optimal · proven"
        : "Feasible · budget hit";
    const footer = $("foot");
    footer.replaceChildren(
      el("strong", base || !proven ? "limited" : "", state),
      el(
        "div",
        "",
        "Finish " + result.end + " · Lower bound " + answer.lowerBound,
      ),
    );
    if (!base && answer.saved) footer.append(el("span", "", "Time saved"));
    inspect();
  }
  function apply(data, budget) {
    const fresh = solve(data, { budget });
    answer = fresh;
    doc = data;
    view = "plan";
    const demo = JSON.stringify(doc) === JSON.stringify(example);
    selected = demo ? "embed" : doc.tasks[0].id;
    const keys = Object.keys(doc.tools);
    $("tool").replaceChildren(...keys.map((k) => new Option(k, k)));
    $("tool").disabled = !keys.length;
    if (demo) $("tool").value = "gpu";
    $("title").textContent = demo ? "Visual review" : "Custom workflow";
    $("source").textContent = demo ? "EXAMPLE 01" : "CUSTOM";
    $("facts").textContent =
      doc.tasks.length +
      " tasks  /  " +
      keys.length +
      " shared tools  /  " +
      doc.tasks.reduce((s, t) => s + (t.after || []).length, 0) +
      " dependencies";
    $("from").textContent = answer.baseline.end;
    $("finish").textContent = answer.plan.end;
    $("saved").textContent = answer.saved;
    $("stats").textContent =
      "SEARCH  " + answer.visited + " / " + answer.budget + " nodes";
    draw();
    simulate();
  }
  $("tool").onchange = simulate;
  $("base").onclick = () => {
    view = "baseline";
    draw();
  };
  $("plan").onclick = () => {
    view = "plan";
    draw();
  };
  $("save").onclick = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ workflow: doc, result: answer }, null, 2)], {
        type: "application/json",
      }),
    );
    const link = el("a");
    link.download = "queuelark.json";
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };
  function fill(data, budget) {
    $("input").value = JSON.stringify(data, null, 2);
    $("budget").value = budget;
    $("error").textContent = "";
  }
  $("edit").onclick = () => {
    fill(doc, answer.budget);
    $("modal").showModal();
  };
  $("reset").onclick = () => fill(example, 50000);
  $("cancel").onclick = () => $("modal").close();
  $("form").onsubmit = (e) => {
    e.preventDefault();
    try {
      apply(JSON.parse($("input").value), $("budget").valueAsNumber);
      $("modal").close();
    } catch (err) {
      $("error").textContent = err.message;
    }
  };
  let width = window.innerWidth;
  window.addEventListener("resize", () => {
    if (window.innerWidth !== width) {
      width = window.innerWidth;
      draw();
    }
  });
  apply(example, 50000);
})();
