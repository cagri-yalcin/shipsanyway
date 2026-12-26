// JSON in, JSON out: what this tool says about each case. Used by bench/real.py.
import { PROGRAMS, read } from "../site/ignore.js";
let t = ""; for await (const c of process.stdin) t += c;
const { files, cases } = JSON.parse(t);
console.log(JSON.stringify(cases.map((text) => Object.fromEntries(PROGRAMS.map(({ id }) => {
  const r = read(id, files, text);
  return [id, r.error ? "error" : files.filter((f) => !r.out.has(f)).sort()];
})))));
