// Five programs, five ways to read the same list of ignore patterns.
// Each function takes the paths of all files and answers with the set of files that stay out.
// bench/real.py holds every one of them against the real program.
import { Minimatch } from "./minimatch.js";

export class BadPattern extends Error {}

const lines = (text) => text.replace(/^\uFEFF/, "").split("\n").map((l) => l.replace(/\r$/, ""));
const escape = (c) => c.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

/** Every folder above a path: "a/b/c.txt" gives "a", "a/b". */
function above(path) {
  const p = path.split("/");
  return p.slice(0, -1).map((_, i) => p.slice(0, i + 1).join("/"));
}

/** Walk down to each file; stop at the first folder that is out as a whole. */
function walk(files, folderOut, fileOut) {
  const seen = new Map(), out = new Set();
  const folder = (d) => {
    if (!seen.has(d)) seen.set(d, folderOut(d));
    return seen.get(d);
  };
  for (const f of files) if (above(f).some(folder) || fileOut(f)) out.add(f);
  return out;
}

// ------------------------------------------------------------------- git

const POSIX = { alnum: "A-Za-z0-9", alpha: "A-Za-z", blank: " \\t", digit: "0-9", lower: "a-z", upper: "A-Z", space: "\\s", xdigit: "0-9A-Fa-f", punct: "!-\\/:-@\\[-`{-~" };

/** Read a [set] that starts at i. Gives [regex source, index after it], or null if it never ends. */
function gitSet(p, i) {
  let j = i + 1, src = "", not = false;
  if (p[j] === "!" || p[j] === "^") { not = true; j++; }
  for (let first = true; first || p[j] !== "]"; first = false) {
    if (j >= p.length) return null;
    const named = /^\[:([a-z]+):\]/.exec(p.slice(j));
    if (named) {
      if (!POSIX[named[1]]) return null;
      src += POSIX[named[1]];
      j += named[0].length;
      continue;
    }
    let c = p[j++];
    if (c === "\\") c = p[j++];
    if (c === undefined) return null;
    if (p[j] === "-" && p[j + 1] !== undefined && p[j + 1] !== "]") {
      let d = p[j + 1];
      j += 2;
      if (d === "\\") d = p[j++];
      if (d === undefined) return null;
      if (c <= d) src += `${escape(c)}-${escape(d)}`;
    } else src += escape(c);
  }
  // A set never matches the slash, whatever it says.
  return [not ? `[^${src}/]` : src ? `(?!/)[${src}]` : "(?!)", j + 1];
}

function gitRegex(p) {
  let src = "";
  for (let i = 0; i < p.length;) {
    const c = p[i];
    if (c === "*") {
      let n = i;
      while (p[n] === "*") n++;
      const alone = (i === 0 || p[i - 1] === "/") && (n === p.length || p[n] === "/");
      if (n - i > 1 && alone) {
        if (n === p.length) { src += ".*"; i = n; } else { src += "(?:.*/)?"; i = n + 1; }
      } else { src += "[^/]*"; i = n; }
    } else if (c === "?") { src += "[^/]"; i++; } else if (c === "[") {
      const set = gitSet(p, i);
      if (!set) return null;
      src += set[0];
      i = set[1];
    } else if (c === "\\") {
      if (i + 1 >= p.length) return null;
      src += escape(p[i + 1]);
      i += 2;
    } else { src += escape(c); i++; }
  }
  return new RegExp(`^${src}$`, "s");
}

function git(files, text) {
  const rules = [];
  for (let l of lines(text)) {
    if (!l || l[0] === "#") continue;
    // Spaces at the end do not count, unless a backslash keeps them.
    for (let end = l.length; end > 0 && l[end - 1] === " "; end--) {
      let back = 0;
      while (l[end - 2 - back] === "\\") back++;
      if (back % 2) break;
      l = l.slice(0, end - 1);
    }
    const keep = l[0] === "!";
    if (keep) l = l.slice(1);
    const folder = l.endsWith("/");
    if (folder) l = l.slice(0, -1);
    const placed = l.includes("/");
    if (l[0] === "/") l = l.slice(1);
    if (!l) continue;
    rules.push({ keep, folder, placed, regex: gitRegex(l) });
  }
  const test = (path, isFolder) => {
    const name = path.slice(path.lastIndexOf("/") + 1);
    for (let i = rules.length - 1; i >= 0; i--) {
      const r = rules[i];
      if (r.folder && !isFolder) continue;
      if (r.regex?.test(r.placed ? path : name)) return !r.keep;
    }
    return false;
  };
  return walk(files, (d) => test(d, true), (f) => test(f, false));
}

// ------------------------------------------------------------------- Go

const BROKEN = Symbol("broken pattern");

/** One character of a [set]: [character, rest], or BROKEN. */
function goOne(c) {
  if (!c || c[0] === "-" || c[0] === "]") return BROKEN;
  if (c[0] === "\\" && !(c = c.slice(1))) return BROKEN;
  const one = String.fromCodePoint(c.codePointAt(0)), rest = c.slice(one.length);
  return rest ? [one, rest] : BROKEN; // a set has to be closed
}

/** Match a piece without stars at the start of name. Gives what is left of name, null for no, or BROKEN. */
function goPiece(piece, name) {
  let failed = false;
  while (piece) {
    if (!failed && !name) failed = true;
    if (piece[0] === "[") {
      let c = "";
      if (!failed) { c = String.fromCodePoint(name.codePointAt(0)); name = name.slice(c.length); }
      piece = piece.slice(1);
      const not = piece[0] === "^";
      if (not) piece = piece.slice(1);
      let hit = false;
      for (let count = 0; ; count++) {
        if (piece[0] === "]" && count > 0) { piece = piece.slice(1); break; }
        let got = goOne(piece);
        if (got === BROKEN) return BROKEN;
        const lo = got[0];
        let hi = lo;
        piece = got[1];
        if (piece[0] === "-") {
          got = goOne(piece.slice(1));
          if (got === BROKEN) return BROKEN;
          [hi, piece] = got;
        }
        if (lo <= c && c <= hi) hit = true;
      }
      if (hit === not) failed = true;
      continue;
    }
    if (piece[0] === "?") {
      if (!failed) {
        if (name[0] === "/") failed = true;
        name = name.slice(String.fromCodePoint(name.codePointAt(0)).length);
      }
      piece = piece.slice(1);
      continue;
    }
    if (piece[0] === "\\" && !(piece = piece.slice(1))) return BROKEN;
    if (!failed) {
      if (piece[0] !== name[0]) failed = true;
      name = name.slice(1);
    }
    piece = piece.slice(1);
  }
  return failed ? null : name;
}

/** Go's filepath.Match, used by Helm, and by Docker to refuse a broken pattern. It only sees a mistake that it gets to. */
function goMatch(p, name) {
  next: while (p) {
    const star = p[0] === "*";
    p = p.replace(/^\*+/, "");
    let i = 0;
    for (let set = false; i < p.length; i++) {
      if (p[i] === "\\") { if (i + 1 < p.length) i++; } else if (p[i] === "[") set = true;
      else if (p[i] === "]") set = false;
      else if (p[i] === "*" && !set) break;
    }
    const piece = p.slice(0, i);
    p = p.slice(i);
    if (star && !piece) return !name.includes("/");
    const left = goPiece(piece, name);
    if (left === BROKEN) return BROKEN;
    if (left !== null && (!left || p)) { name = left; continue; }
    if (star) {
      for (let k = 0; k < name.length && name[k] !== "/"; k++) {
        const t = goPiece(piece, name.slice(k + 1));
        if (t === BROKEN) return BROKEN;
        if (t === null || (!p && t)) continue;
        name = t;
        continue next;
      }
    }
    return false;
  }
  return !name;
}

/** Go's filepath.Clean. */
function clean(p) {
  const root = p[0] === "/", out = [];
  for (const s of p.split("/")) {
    if (!s || s === ".") continue;
    if (s === ".." && out.length && out.at(-1) !== "..") out.pop();
    else if (s !== ".." || !root) out.push(s);
  }
  return (root ? "/" : "") + out.join("/") || ".";
}

const goTrim = (s) => s.replace(/^[\s\x85]+|[\s\x85]+$/g, "");

// ------------------------------------------------------------------- Docker

const broken = (p) => new BadPattern(`Docker stops with an error: "${p}" is not a valid pattern`);

function dockerRule(p) {
  let src = "", kind = "exact";
  for (let i = 0, turn = 0; i < p.length; turn++) {
    const c = p[i++];
    if (c === "*" && p[i] === "*") {
      i++;
      if (p[i] === "/") i++;
      if (i >= p.length) {
        if (kind === "exact") kind = "prefix";
        else { src += ".*"; kind = "regex"; }
      } else { src += "(.*/)?"; kind = "regex"; }
      if (turn === 0) kind = "suffix";
    } else if (c === "*") { src += "[^/]*"; kind = "regex"; } else if (c === "?") { src += "[^/]"; kind = "regex"; } else if (".+()|{}$".includes(c)) src += `\\${c}`;
    else if (c === "\\") {
      // The next character goes into Go's regular expression as it is: "\\d" is any digit there, "\\i" is an error.
      if (i < p.length) {
        const e = p[i++];
        if (/[A-Za-z0-9]/.test(e) && !/[afnrtvdswDSWbB]/.test(e)) throw broken(p);
        src += e === "a" ? "\\x07" : /[A-Za-z]/.test(e) ? `\\${e}` : escape(e);
        kind = "regex";
      } else src += "\\\\";
    } else if (c === "[" || c === "]") { src += c; kind = "regex"; } else src += c;
  }
  if (kind === "exact") return (f) => f === p;
  if (kind === "prefix") return (f) => f.startsWith(p.slice(0, -2));
  if (kind === "suffix") {
    const s = p.slice(2);
    return (f) => f.endsWith(s) || (s[0] === "/" && f === s.slice(1));
  }
  let r;
  src = src.replace(/\[:(\w+):\]/g, (all, name) => POSIX[name] ?? all);
  try { r = new RegExp(`^${src}$`); } catch { throw broken(p); }
  return (f) => r.test(f);
}

function docker(files, text) {
  const rules = [];
  for (let l of lines(text)) {
    if (l[0] === "#") continue;
    l = goTrim(l);
    if (!l) continue;
    const keep = l[0] === "!";
    if (keep) l = goTrim(l.slice(1));
    if (l) {
      l = clean(l);
      if (l.length > 1 && l[0] === "/") l = l.slice(1);
    }
    if (!l) throw new BadPattern('Docker stops with an error: "!" alone is not a valid pattern');
    if (goMatch(l, ".") === BROKEN) throw broken(l);
    // Docker reads a line only when it needs it, so a broken one can go unnoticed.
    let ready = null;
    rules.push({ keep, match: (path) => (ready ??= dockerRule(l))(path) });
  }
  // A rule that matched a folder goes on matching what is in it, but a later rule can still undo it.
  const known = new Map();
  const test = (path) => {
    if (known.has(path)) return known.get(path);
    const cut = path.lastIndexOf("/"), parent = cut < 0 ? null : test(path.slice(0, cut)).hit;
    let out = false;
    const hit = rules.map((r, i) => {
      let h = parent?.[i] ?? false;
      if (!h) {
        if (r.keep !== out) return false;
        h = r.match(path);
      }
      if (h) out = !r.keep;
      return h;
    });
    known.set(path, { out, hit });
    return known.get(path);
  };
  return new Set(files.filter((f) => test(f).out));
}

// ------------------------------------------------------------------- Helm

function helm(files, text) {
  const rules = [];
  for (const raw of [...lines(text), "templates/.?*"]) {
    let l = goTrim(raw);
    if (!l || l[0] === "#") continue;
    if (l.includes("**")) throw new BadPattern(`Helm stops with an error: it does not know "**" (in "${l}")`);
    if (goMatch(l, "abc") === BROKEN) throw new BadPattern(`Helm stops with an error: "${l}" is not a valid pattern`);
    const keep = l[0] === "!";
    if (keep) l = l.slice(1);
    const folder = l.endsWith("/");
    if (folder) l = l.slice(0, -1);
    const root = l[0] === "/";
    if (root) l = l.slice(1);
    rules.push({ keep, folder, name: !root && !l.includes("/"), line: l });
  }
  const test = (path, isFolder) => {
    const base = path.slice(path.lastIndexOf("/") + 1);
    for (const r of rules) {
      const hit = (!r.folder || isFolder) && goMatch(r.line, r.name ? base : path) === true;
      // "!keep" leaves out everything that is NOT keep.
      if (r.keep ? !hit : hit) return true;
    }
    return false;
  };
  if (test("Chart.yaml", false)) throw new BadPattern("Helm stops with an error: this list hides Chart.yaml too");
  return walk(files, (d) => test(d, true), (f) => test(f, false));
}

// ------------------------------------------------------------------- npm

const NPM_ALWAYS = [".npmignore", ".gitignore", "**/.git", "**/.svn", "**/.hg", "**/CVS", "**/.git/**", "**/.svn/**", "**/.hg/**", "**/CVS/**",
  "/.lock-wscript", "/.wafpickle-*", "/build/config.gypi", "npm-debug.log", "**/.npmrc", ".*.swp", ".DS_Store", "**/.DS_Store/**", "._*", "**/._*/**", "*.orig", "/archived-packages/**"];
const NPM_LAST = ["/.git", "!/package.json", "!/readme{,.*[^~$]}", "!/copying{,.*[^~$]}", "!/license{,.*[^~$]}", "!/licence{,.*[^~$]}",
  "/.git", "/node_modules", ".npmrc", "/package-lock.json", "/yarn.lock", "/pnpm-lock.yaml"];
const npmRules = (list) => list.filter((l) => !/^#|^$/.test(l.trim())).map((l) => new Minimatch(l.trim(), { matchBase: true, dot: true, flipNegate: true, nocase: true }));

function npm(files, text) {
  const always = npmRules(NPM_ALWAYS), below = npmRules(["/.git"]);
  const top = { above: null, name: "", rules: [...always, ...npmRules(text.split(/\r?\n/)), ...npmRules(NPM_LAST)] };
  // The same questions npm asks, folder by folder.
  const asks = (at, entry, partial, base) => {
    let kept = true;
    if (at.above) {
      kept = asks(at.above, `${at.name}/${entry}`, partial, base || entry);
      if (!kept && !at.exact) return false;
    }
    for (const r of at.rules) {
      if (r.negate === kept) continue;
      const short = base && r.globParts.some((p) => p.length <= (p.at(-1) ? 1 : 2));
      const hit = r.match(`/${entry}`) || r.match(entry) || (partial && (
        r.match(`/${entry}/`) || r.match(`${entry}/`) || (r.negate && (r.match(`/${entry}`, true) || r.match(entry, true)))
        || (short && (r.match(`/${base}/`) || r.match(`${base}/`) || (r.negate && (r.match(`/${base}`, true) || r.match(base, true)))))));
      if (hit) kept = r.negate;
    }
    return kept;
  };
  const folders = new Map([["", top]]);
  const enter = (d) => {
    if (!folders.has(d)) {
      const cut = d.lastIndexOf("/"), at = enter(cut < 0 ? "" : d.slice(0, cut)), name = d.slice(cut + 1);
      folders.set(d, at && asks(at, name, true)
        ? { above: at, name, exact: asks(at, name, false) || asks(at, `${name}/`, false), rules: [...always, ...below] } : null);
    }
    return folders.get(d);
  };
  return new Set(files.filter((f) => {
    const cut = f.lastIndexOf("/"), at = enter(cut < 0 ? "" : f.slice(0, cut));
    return !at || !asks(at, f.slice(cut + 1), false);
  }));
}

// ------------------------------------------------------------------- VS Code

const VSCE_ALWAYS = [".vscodeignore", "package-lock.json", "npm-debug.log", "yarn.lock", "yarn-error.log", "npm-shrinkwrap.json", ".editorconfig", ".npmrc", ".yarnrc",
  ".gitattributes", "*.todo", "tslint.yaml", ".eslintrc*", ".babelrc*", ".prettierrc*", ".cz-config.js", ".commitlintrc*", "webpack.config.js", "ISSUE_TEMPLATE.md",
  "CONTRIBUTING.md", "PULL_REQUEST_TEMPLATE.md", "CODE_OF_CONDUCT.md", ".github", ".travis.yml", "appveyor.yml", "**/.git", "**/.git/**", "**/*.vsix", "**/.DS_Store",
  "**/*.vsixmanifest", "**/.vscode-test/**", "**/.vscode-test-web/**"];

function vscode(files, text) {
  const own = text.split(/[\n\r]/).map((s) => s.trim()).filter((s) => s && s[0] !== "#");
  const deep = own.filter((l) => !/(^|\/)[^/]*\*[^/]*$/.test(l)).map((l) => (l.endsWith("/") ? `${l}**` : `${l}/**`));
  const all = [...VSCE_ALWAYS, ...own, ...deep, "!package.json", "!README.md"];
  const make = (l) => new Minimatch(l, { dot: true });
  // The order does not matter here: one "!" that matches wins over every other line.
  const out = all.filter((l) => l[0] !== "!").map(make), keep = all.filter((l) => l[0] === "!").map((l) => make(l.slice(1)));
  return new Set(files.filter((f) => f.startsWith("node_modules/") || (out.some((r) => r.match(f)) && !keep.some((r) => r.match(f)))));
}

export const PROGRAMS = [
  { id: "git", name: "Git", file: ".gitignore", goes: "the repository", out: git },
  { id: "docker", name: "Docker", file: ".dockerignore", goes: "the image", out: docker },
  { id: "npm", name: "npm", file: ".npmignore", goes: "the package", out: npm },
  { id: "vscode", name: "VS Code", file: ".vscodeignore", goes: "the extension", out: vscode },
  { id: "helm", name: "Helm", file: ".helmignore", goes: "the chart", out: helm },
];

/** What one program does with this list: { out: Set } or { error: text }. */
export function read(id, files, text) {
  try {
    return { out: PROGRAMS.find((p) => p.id === id).out(files, text) };
  } catch (e) {
    if (e instanceof BadPattern) return { error: e.message };
    throw e;
  }
}
