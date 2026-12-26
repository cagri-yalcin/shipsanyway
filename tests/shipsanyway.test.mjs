import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { PROGRAMS, read } from "../site/ignore.js";

const F = [".env", "a/.env", "a/b/.env", "keep.txt", "a/keep.txt", "a/o.txt", "o.txt"];
const all = F.join(" ");

// [list, git, docker, npm, vscode, helm]: what stays out. Each line was first seen in the real programs.
const SEEN = [
  [".env", ".env a/.env a/b/.env", ".env", ".env a/.env a/b/.env", ".env", ".env a/.env a/b/.env"],
  ["/.env", ".env", ".env", ".env", "", ".env"],
  ["**/.env", ".env a/.env a/b/.env", ".env a/.env a/b/.env", ".env a/.env a/b/.env", ".env a/.env a/b/.env", "error"],
  ["a/", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/keep.txt a/o.txt"],
  ["a/\n!a/keep.txt", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/o.txt", "", "a/.env a/b/.env a/o.txt", all],
  ["!a/keep.txt\na", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/keep.txt a/o.txt", "a/.env a/b/.env a/o.txt", all],
  ["!keep.txt", "", "", "", "", ".env a/.env a/b/.env a/keep.txt a/o.txt o.txt"],
  ["[a", "", "error", "", "", "error"],
];
for (const [list, ...want] of SEEN) {
  test(JSON.stringify(list), () => PROGRAMS.forEach((p, i) => {
    const r = read(p.id, F, list);
    assert.equal(r.error ? "error" : F.filter((f) => r.out.has(f)).sort().join(" "), want[i] === "error" ? "error" : want[i].split(" ").filter(Boolean).sort().join(" "), p.name);
  }));
}

test("comments, blank lines, Windows line ends and a byte order mark", () => {
  for (const p of PROGRAMS) assert.deepEqual([...read(p.id, F, "\uFEFF# hi\r\n\r\no.txt\r\n").out].includes("o.txt"), true, p.name);
});

test("what npm and VS Code never or always pack", () => {
  const out = (id, f, list = "") => read(id, [f], list).out.has(f);
  assert.ok(out("npm", ".npmrc") && out("npm", "node_modules/a/i.js") && !out("npm", "package.json", "*") && !out("npm", "LICENSE", "*"));
  assert.ok(out("vscode", ".git/config") && out("vscode", "node_modules/a/i.js") && !out("vscode", "package.json", "**"));
});

test("no list makes a program throw anything unexpected", () => {
  let x = 7;
  const r = (n) => (x = (x * 48271) % 2147483647) % n;
  for (let i = 0; i < 20000; i++) {
    const list = Array.from({ length: 1 + r(9) }, () => "*!/[]\\a.?-^{},()+ \n#"[r(21)] ?? "e").join("");
    for (const p of PROGRAMS) read(p.id, F, list);
  }
});

// ------------------------------------------------------------ command line

const tmp = mkdtempSync(join(tmpdir(), "ships-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const BIN = fileURLToPath(new URL("../bin/shipsanyway.mjs", import.meta.url));
const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: "utf8" });
let n = 0;
function project(files, repo = true) {
  const top = join(tmp, `p${n++}`);
  mkdirSync(top);
  if (repo) execFileSync("git", ["init", "-q", top]);
  for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(top, f)), { recursive: true }); writeFileSync(join(top, f), t); }
  return top;
}

test("finds the secret that a copied list lets through", () => {
  const top = project({ ".gitignore": ".env\n", ".dockerignore": ".env\n", Dockerfile: "", ".env": "x", "api/.env": "x" });
  const r = run(top);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /SECRET\? {2}api\/\.env/);
  assert.ok(!/SECRET\? {2}\.env/.test(r.stdout));
  writeFileSync(join(top, ".dockerignore"), "**/.env\n");
  assert.equal(run(top).status, 0);
});

test("an .npmignore switches the .gitignore off", () => {
  const files = { ".gitignore": ".env\n", "package.json": '{"name":"a","version":"1.0.0"}', ".env": "x" };
  assert.equal(run(project(files)).status, 0);
  assert.equal(run(project({ ...files, ".npmignore": "dist\n" })).status, 1);
  assert.match(run(project({ ...files, "package.json": '{"name":"a","version":"1.0.0","files":["dist"]}' })).stdout, /"files" list/);
  assert.match(run(project({ ...files, "package.json": '{"name":"a","version":"1.0.0","private":true}' })).stdout, /nothing ships/);
});

test("lists in lower folders count for Git, and a full folder is one line", () => {
  const top = project({ "web/.gitignore": "out/\n", "web/a.js": "", "web/out/1.js": "", "web/out/2.js": "", "Chart.yaml": "", Dockerfile: "" });
  execFileSync("git", ["-C", top, "add", "."]);
  const r = run(top);
  assert.match(r.stdout, /web\/out\/ {2}\(2 files\)/);
  assert.equal(JSON.parse(run(top, "--json").stdout).length, 2);
  assert.match(run(top, "--all").stdout, /web\/out\/2\.js/);
});

test("Helm refuses two stars, and says so", () => {
  assert.match(run(project({ ".gitignore": "x\n", "Chart.yaml": "", ".helmignore": "**/x\n", x: "" })).stdout, /does not know/);
});

test("a mistake is one clear line and exit code 2", () => {
  for (const a of [["nowhere"], ["--what"], [tmp, tmp], [project({}, false)]]) {
    const r = run(...a);
    assert.equal(r.status, 2, a.join(" "));
    assert.match(r.stderr, /^shipsanyway: .+\n$/);
  }
});
