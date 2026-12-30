"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, name), "utf8");
let html = read("index.html");
html = html.replace(
  /<link rel="stylesheet" href="theme.css"\s*\/?>/,
  () => "<style>" + read("theme.css") + "</style>",
);
for (const file of ["kernel.js", "planner.js", "board.js"]) {
  const tag = '<script defer src="' + file + '"></script>';
  if (!html.includes(tag)) throw Error("Missing " + file);
  html = html.replace(tag, "");
  html = html.replace(
    "</body>",
    () => "<script>" + read(file) + "</script>\n</body>",
  );
}
if (html.includes('src="') || html.includes('href="'))
  throw Error("Unpacked dependency");
html = html.replace(
  "</html>",
  () => "<!--\n" + read("LICENSE") + "\n" + read("NOTICES") + "\n-->\n</html>",
);
fs.mkdirSync(path.join(__dirname, "dist"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "dist", "queuelark.html"), html);
