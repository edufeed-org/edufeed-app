import { readFileSync } from 'node:fs';
const runs = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const verbose = process.argv[3] === '-v';
const host = (u) => u.replace(/^wss?:\/\//, '').replace(/\/$/, '');
for (const r of runs) {
  const p = r.perf || {};
  const tbt = (p.long || []).reduce((a, l) => a + Math.max(0, l.d - 50), 0);
  const worst = Math.max(0, ...(p.long || []).map((l) => l.d));
  const subs = r.sockets.flatMap((s) => s.subs.map((x) => ({ ...x, relay: host(s.url) })));
  const noEose = subs.filter((x) => x.tEose == null);
  const key = (x) => x.relay + JSON.stringify(x.filters);
  const dup = subs.length - new Set(subs.map(key)).size;
  const lastReq = Math.max(0, ...subs.map((x) => x.tReq));
  console.log(`\n=== ${r.label}  → ${r.dom?.url}  nodes=${r.dom?.nodes}`);
  console.log(
    `  FCP ${p.fcp}ms LCP ${p.lcp}ms | longtasks ${p.long?.length} TBT ${tbt}ms worst ${worst}ms | sockets ${r.sockets.length} REQs ${subs.length} dupREQ ${dup} noEOSE ${noEose.length} lastREQ@${lastReq}ms events ${r.sockets.reduce((a, s) => a + s.events, 0)} kB ${Math.round(r.sockets.reduce((a, s) => a + s.bytesIn, 0) / 1024)}`
  );
  for (const s of r.sockets) {
    if (
      process.argv[3] === '-c' &&
      s.tOpen != null &&
      !s.notices.length &&
      !s.closed.length &&
      !s.subs.some((x) => x.tEose == null)
    )
      continue;
    const e = s.subs
      .filter((x) => x.tEose != null)
      .map((x) => x.tEose - x.tReq)
      .sort((a, b) => a - b);
    const med = e.length ? e[Math.floor(e.length / 2)] : '-';
    console.log(
      `   ${host(s.url).padEnd(34)} open ${s.tOpen == null ? 'NEVER' : s.tOpen - s.tCreate + 'ms'}@${s.tCreate} req ${String(s.subs.length).padStart(3)} ev ${String(s.events).padStart(5)} ${String(Math.round(s.bytesIn / 1024)).padStart(5)}kB eose med ${med} max ${e.at(-1) ?? '-'} noEOSE ${s.subs.filter((x) => x.tEose == null).length} NOTICE×${s.notices.length}${s.auth ? ' AUTH×' + s.auth : ''}${s.authChallengeAt != null ? ' chal@' + s.authChallengeAt : ''}${s.tClosed != null ? ' closed@' + s.tClosed : ''}${s.error ? ' ERR ' + s.error : ''}${s.notices.length ? ' ' + [...new Set(s.notices)].join(';').slice(0, 60) : ''}${s.closed.length ? ' CLOSED×' + s.closed.length + ' ' + JSON.stringify([...new Set(s.closed)].slice(0, 3)) : ''}`
    );
  }
  if (verbose) {
    for (const l of (p.loaf || []).filter((l) => l.d > 100))
      console.log(
        `   LoAF @${l.t} ${l.d}ms block ${l.block} ` +
          l.scripts
            .map(
              (s) =>
                `${s.d}ms ${s.type}:${s.fn || s.inv}@${s.url}${s.layout > 5 ? ' layout ' + s.layout : ''}`
            )
            .join(' | ')
      );
    for (const x of subs.sort((a, b) => a.tReq - b.tReq))
      console.log(
        `   @${String(x.tReq).padStart(6)} ${x.relay.slice(0, 26).padEnd(26)} n=${String(x.n).padStart(4)} first ${x.tFirst != null ? x.tFirst - x.tReq : '-'} eose ${x.tEose != null ? x.tEose - x.tReq : 'NONE'} ${Math.round((x.bytes || 0) / 1024)}kB ${x.closedMsg || ''} ${JSON.stringify(x.filters).slice(0, 230)}`
      );
  }
}
