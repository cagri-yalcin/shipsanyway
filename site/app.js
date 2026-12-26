import { PROGRAMS, read } from "./ignore.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text = "", kind = "") => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (kind) e.className = kind;
  return e;
};

const LISTS = {
  copied: ".env\n*.pem\nsecrets/\nnode_modules/\n",
  stars: "**/.env\n**/*.pem\n**/secrets/\n**/node_modules/\n",
  keep: "*\n!src\n!package.json\n",
};
$("list").value = LISTS.copied;
$("files").value = [".env", "api/.env", "server.pem", "certs/server.pem", "secrets/db.txt", "api/secrets/db.txt", "node_modules/a/index.js", "web/node_modules/a/index.js", "src/index.js", "package.json"].join("\n");

for (const p of PROGRAMS) {
  const th = make("th", p.name);
  th.scope = "col";
  th.title = p.file;
  $("head").append(th);
}

const join = (names) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

function update() {
  const files = [...new Set($("files").value.split("\n").map((f) => f.trim().replace(/[\\/]+/g, "/").replace(/^(\.?\/)+/, "")).filter((f) => f && !f.endsWith("/")))].slice(0, 500);
  const results = PROGRAMS.map((p) => ({ name: p.name, ...read(p.id, files, $("list").value) }));
  const git = results[0].out;

  $("errors").replaceChildren(...results.filter((r) => r.error).map((r) => make("li", `${r.error}.`)));
  document.querySelector("#table tbody").replaceChildren(...files.map((f) => {
    const tr = make("tr"), th = make("th", f);
    th.scope = "row";
    tr.append(th, ...results.map((r) => (r.error ? make("td", "error", "none") : r.out.has(f) ? make("td") : make("td", "ships", "ships"))));
    return tr;
  }));

  const leaks = files.filter((f) => git.has(f)).map((f) => [f, results.filter((r) => r.out && !r.out.has(f)).map((r) => r.name)]).filter(([, by]) => by.length);
  $("answer").textContent = !files.length ? "Write a file or two on the right."
    : leaks.length === 1 ? `Git hides ${leaks[0][0]}. ${join(leaks[0][1])} ${leaks[0][1].length > 1 ? "ship" : "ships"} it.`
      : leaks.length ? `Git hides ${leaks.length} files that ${join(results.filter((r) => leaks.some(([, by]) => by.includes(r.name))).map((r) => r.name))} still ship${results.filter((r) => leaks.some(([, by]) => by.includes(r.name))).length > 1 ? "" : "s"}.`
        : git.size ? "Everything that Git hides stays out of the others too." : "Git hides nothing with this list.";
}

for (const b of document.querySelectorAll("[data-list]")) b.addEventListener("click", () => { $("list").value = LISTS[b.dataset.list]; update(); });
$("list").addEventListener("input", update);
$("files").addEventListener("input", update);
update();
