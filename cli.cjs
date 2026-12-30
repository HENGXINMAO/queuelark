"use strict";
const { readFileSync } = require("node:fs");
const { solve, deadline } = require("./planner.js");
const usage = "node cli.cjs <file.json|-> [--budget N] [--deadline N]";
function run([file, ...args]) {
  if (file === "--help") return console.log(usage);
  if (!file || file.startsWith("--")) throw Error(usage);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i],
      value = args[i + 1];
    if (
      !["--budget", "--deadline"].includes(flag) ||
      Object.hasOwn(options, flag.slice(2)) ||
      !/^\d+$/.test(value)
    )
      throw Error(usage);
    options[flag.slice(2)] = Number(value);
  }
  const result = solve(
    JSON.parse(
      readFileSync(file === "-" ? 0 : file, "utf8").replace(/^\uFEFF/, ""),
    ),
    options,
  );
  if ("deadline" in options) {
    const verdict = deadline(result, options.deadline);
    result.deadline = { target: options.deadline, verdict };
    process.exitCode = { met: 0, impossible: 1, unknown: 3 }[verdict];
  }
  console.log(JSON.stringify(result, null, 2));
}
try {
  run(process.argv.slice(2));
} catch (e) {
  console.error(JSON.stringify({ error: e.message }));
  process.exitCode = 2;
}
