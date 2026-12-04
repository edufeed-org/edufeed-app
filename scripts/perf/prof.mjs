// Top self-time and top inclusive-by-file of a .cpuprofile
import { readFileSync } from 'node:fs';
const p = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const N = Number(process.argv[3] || 25);
const byId = new Map(p.nodes.map((n) => [n.id, n]));
const self = new Map();
const dt = p.timeDeltas;
let total = 0;
p.samples.forEach((id, i) => {
  const d = dt[i] || 0;
  total += d;
  self.set(id, (self.get(id) || 0) + d);
});
const fnKey = (n) =>
  `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop().split('?')[0]}:${n.callFrame.lineNumber}`;
const agg = new Map();
for (const [id, t] of self) {
  const k = fnKey(byId.get(id));
  agg.set(k, (agg.get(k) || 0) + t);
}
const idle = [...agg].filter(([k]) => /^\((idle|program)\)/.test(k)).reduce((a, [, t]) => a + t, 0);
console.log(`total ${(total / 1000).toFixed(0)}ms  busy ${((total - idle) / 1000).toFixed(0)}ms`);
for (const [k, t] of [...agg]
  .filter(([k]) => !/^\((idle|program)\)/.test(k))
  .sort((a, b) => b[1] - a[1])
  .slice(0, N))
  console.log(`${(t / 1000).toFixed(0).padStart(6)}ms  ${k}`);
// inclusive time per function (dedupe recursion per stack)
const parent = new Map();
for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
const incl = new Map();
for (const [id, t] of self) {
  const seen = new Set();
  for (let cur = id; cur != null; cur = parent.get(cur)) {
    const k = fnKey(byId.get(cur));
    if (!seen.has(k)) {
      seen.add(k);
      incl.set(k, (incl.get(k) || 0) + t);
    }
  }
}
console.log('--- inclusive');
for (const [k, t] of [...incl]
  .filter(([k]) => !/^\((root|idle|program)\)/.test(k))
  .sort((a, b) => b[1] - a[1])
  .slice(0, Number(process.argv[4] || 45)))
  console.log(`${(t / 1000).toFixed(0).padStart(6)}ms  ${k}`);
