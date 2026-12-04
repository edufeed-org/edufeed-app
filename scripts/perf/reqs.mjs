// group REQs of one run by filter shape; show unanswered ones
import { readFileSync } from 'node:fs';
const runs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const r = runs.find((x) => x.label === process.argv[3]);
const host = (u) => u.replace(/^wss?:\/\//, '').replace(/\/$/, '');
const shape = (fs) =>
  fs
    .map((f) =>
      Object.entries(f)
        .map(([k, v]) =>
          k === 'kinds' ? `kinds[${v}]` : Array.isArray(v) ? `${k}×${v.length}` : `${k}`
        )
        .join(',')
    )
    .join(' || ');
const g = new Map();
for (const s of r.sockets)
  for (const x of s.subs) {
    const k = shape(x.filters);
    const e = g.get(k) || { n: 0, relays: new Set(), ev: 0, kb: 0, unanswered: 0, t: [] };
    e.n++;
    e.relays.add(host(s.url));
    e.ev += x.n;
    e.kb += (x.bytes || 0) / 1024;
    if (x.tEose == null) e.unanswered++;
    e.t.push(x.tReq);
    g.set(k, e);
  }
console.log(
  r.label,
  'REQs',
  [...g.values()].reduce((a, e) => a + e.n, 0)
);
for (const [k, e] of [...g].sort((a, b) => b[1].n - a[1].n).slice(0, Number(process.argv[4] || 30)))
  console.log(
    `${String(e.n).padStart(4)}× relays ${String(e.relays.size).padStart(2)} ev ${String(e.ev).padStart(5)} ${String(Math.round(e.kb)).padStart(5)}kB unanswered ${e.unanswered} t ${Math.min(...e.t)}-${Math.max(...e.t)}  ${k.slice(0, 150)}`
  );
for (const s of r.sockets) {
  const u = s.subs.filter((x) => x.tEose == null);
  if (u.length)
    console.log(
      'UNANSWERED',
      host(s.url),
      u.length,
      'of',
      s.subs.length,
      '| notices',
      s.notices.length,
      '| e.g.',
      JSON.stringify(u[0].filters).slice(0, 160)
    );
}
