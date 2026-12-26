#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { read } from "../site/ignore.js";

const HELP = `shipsanyway [folder]    which files does Git hide that Docker, npm, VS Code or Helm still ship?

Looks at the programs that the folder is set up for (Dockerfile, package.json, Chart.yaml).
No file is opened except the ignore files and package.json, and nothing is changed.

  --all        list every file instead of whole folders
  --json       print the result as JSON
  --help       show this

Exit code: 0 nothing, 1 something that Git hides ships, 2 could not run`;

const SECRET = /(^|\/)(\.env(\.(?!example|sample|template|dist)[^/]*)?|[^/]*\.(pem|key|p12|pfx|jks|keystore|kdbx|tfstate|tfvars|sql|sqlite3?|dump)|id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|\.pgpass|\.htpasswd|(credentials|secrets?|service[-_]?account)[^/]*\.(json|ya?ml|toml|txt|ini))$|(^|\/)(\.?secrets?|\.aws|\.ssh)\//i;
// A file's name is written by whoever made the project: it must not be able to move the cursor.
const clean = (t) => t.replace(/[\p{Cc}\p{Cf}]/gu, "?");

class Stop extends Error {}
const git = (top, ...args) => execFileSync("git", ["-C", top, ...args], { encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });

/** What Git hides here, by Git's own word: every .gitignore, .git/info/exclude and the user's own list count. */
function hidden(top) {
  try {
    return git(top, "ls-files", "-z", "--others", "--ignored", "--exclude-standard").split("\0").filter(Boolean);
  } catch (e) {
    if (e.code === "ENOENT") throw new Stop("git is not installed");
    throw new Stop(/not a git repository/.test(e.stderr) ? "this folder is not in a Git repository" : String(e.stderr ?? e.message).trim().split("\n")[0]);
  }
}

const text = (top, name) => { try { return readFileSync(join(top, name), "utf8"); } catch { return null; } };
const firstOf = (top, names) => names.find((n) => existsSync(join(top, n)));

/** The programs that this folder is set up for, with the ignore file each one reads. */
function programs(top) {
  const out = [], here = readdirSync(top);
  if (here.some((n) => /^(.*\.)?(Dockerfile|Containerfile)(\..*)?$/i.test(n) && !n.endsWith(".dockerignore")) || here.includes(".dockerignore")) {
    out.push({ id: "docker", name: "Docker", files: ["Dockerfile.dockerignore", ".dockerignore"], into: "the build, and the image with COPY . ." });
  }
  let pkg = null;
  try { pkg = JSON.parse(text(top, "package.json")?.replace(/^\uFEFF/, "") ?? "null"); } catch { /* npm will say so itself */ }
  if (pkg?.engines?.vscode) {
    out.push({ id: "vscode", name: "VS Code", files: [".vscodeignore"], into: "the extension", list: Array.isArray(pkg.files) });
  } else if (pkg?.name && pkg.version && !pkg.private) {
    out.push({ id: "npm", name: "npm", files: [".npmignore", ".gitignore"], into: "the package", list: Array.isArray(pkg.files) });
  }
  if (here.includes("Chart.yaml")) out.push({ id: "helm", name: "Helm", files: [".helmignore"], into: "the chart" });
  return out;
}

/** Whole folders instead of a thousand lines: the highest one in which Git hides everything and all of it ships. */
function folders(ships, whole) {
  const groups = new Map();
  for (const f of ships) {
    const parts = f.split("/");
    let at = f;
    for (let i = 1; i < parts.length; i++) {
      const d = `${parts.slice(0, i).join("/")}/`;
      if (whole.has(d)) { at = d; break; }
    }
    groups.set(at, (groups.get(at) ?? 0) + 1);
  }
  return [...groups].map(([path, count]) => ({ path, count }));
}

function check(top) {
  const files = hidden(top), found = programs(top);
  const whole = new Set(files.length ? git(top, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory").split("\0").filter((d) => d.endsWith("/")) : []);
  return found.map((p) => {
    const own = firstOf(top, p.files), base = { program: p.name, reads: own ?? null, into: p.into };
    if (p.list) return { ...base, note: `package.json has a "files" list, which decides here. See ${p.id === "npm" ? "npm pack --dry-run" : "vsce ls"}.` };
    const r = read(p.id, files, own ? text(top, own) : "");
    if (r.error) return { ...base, error: r.error };
    const ships = files.filter((f) => !r.out.has(f)), secrets = ships.filter((f) => SECRET.test(f) && !/(^|\/)(node_modules|\.?venv|site-packages)\//.test(f));
    const named = new Set(secrets);
    return { ...base, ships, secrets, folders: folders(ships.filter((f) => !named.has(f)), whole) };
  });
}

function say(results, all) {
  const out = [];
  for (const r of results) {
    const reads = r.reads ?? "no ignore file";
    if (r.note || r.error) { out.push(`${r.program} (${reads})`, `  ${clean(r.note ?? r.error)}`, ""); continue; }
    if (!r.ships.length) { out.push(`${r.program} (${reads})`, "  ships nothing that Git hides", ""); continue; }
    out.push(`${r.program} (${reads}) ships ${r.ships.length} file${r.ships.length > 1 ? "s" : ""} that Git hides, into ${r.into}`);
    for (const f of r.secrets) out.push(`  SECRET?  ${clean(f)}`);
    const seen = new Set(r.secrets), rest = all ? r.ships.filter((f) => !seen.has(f)).map((path) => ({ path, count: 1 })) : r.folders;
    const show = all ? rest : rest.slice(0, 20);
    for (const g of show) out.push(`           ${clean(g.path)}${g.path.endsWith("/") ? `  (${g.count} file${g.count > 1 ? "s" : ""})` : ""}`);
    if (show.length < rest.length) out.push(`           and ${rest.length - show.length} more (--all shows them)`);
    out.push("");
  }
  return out.join("\n");
}

try {
  const { values: o, positionals } = parseArgs({ allowPositionals: true, options: { all: { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  if (o.help) console.log(HELP);
  else {
    if (positionals.length > 1) throw new Stop("give one folder at a time");
    const top = resolve(positionals[0] ?? ".");
    if (!statSync(top, { throwIfNoEntry: false })?.isDirectory()) throw new Stop(`${top} is not a folder`);
    const results = check(top);
    if (o.json) console.log(JSON.stringify(results, null, 2));
    else if (!results.length) console.log(`${clean(basename(top))} has no Dockerfile, no package.json to publish and no Chart.yaml, so nothing ships from it.`);
    else console.log(say(results, o.all));
    if (results.some((r) => r.ships?.length)) process.exitCode = 1;
  }
} catch (e) {
  console.error(`shipsanyway: ${clean(e.message)}`);
  process.exitCode = 2;
}
