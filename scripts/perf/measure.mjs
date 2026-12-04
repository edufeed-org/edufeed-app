// Route performance probe: relay WebSocket timeline + main-thread blocking per route.
// usage: node measure.mjs <baseUrl> <anon|login> <outfile> <path...>   (env WINDOW_MS, CPU=4, PROFILE=1)
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(process.env.PLAYWRIGHT_MODULES || process.cwd() + '/');
const { chromium } = require('playwright-core');

const [base, mode, outfile, ...paths] = process.argv.slice(2);
const WINDOW = Number(process.env.WINDOW_MS || 15000);
const CPU = Number(process.env.CPU || 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_BIN || 'google-chrome',
  env: { ...process.env, LD_LIBRARY_PATH: '' }
});

const initObservers = () => {
  window.__perf = { long: [], loaf: [], inp: [], lcp: 0, fcp: 0 };
  const obs = (type, fn) => {
    try {
      new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true });
    } catch {
      // observer type not supported
    }
  };
  obs('longtask', (e) =>
    window.__perf.long.push({ t: Math.round(e.startTime), d: Math.round(e.duration) })
  );
  obs('long-animation-frame', (e) =>
    window.__perf.loaf.push({
      t: Math.round(e.startTime),
      d: Math.round(e.duration),
      block: Math.round(e.blockingDuration),
      scripts: (e.scripts || [])
        .filter((s) => s.duration > 20)
        .map((s) => ({
          d: Math.round(s.duration),
          inv: s.invoker,
          type: s.invokerType,
          fn: s.sourceFunctionName,
          url: (s.sourceURL || '').split('/').pop(),
          layout: Math.round(s.forcedStyleAndLayoutDuration)
        }))
    })
  );
  obs('largest-contentful-paint', (e) => (window.__perf.lcp = Math.round(e.startTime)));
  obs('paint', (e) => {
    if (e.name === 'first-contentful-paint') window.__perf.fcp = Math.round(e.startTime);
  });
  try {
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) =>
        window.__perf.inp.push({
          t: Math.round(e.startTime),
          name: e.name,
          d: Math.round(e.duration),
          delay: Math.round(e.processingStart - e.startTime)
        })
      )
    ).observe({ type: 'event', durationThreshold: 40, buffered: true });
  } catch {
    // observer type not supported
  }
};

async function newContext() {
  const context = await browser.newContext({ viewport: { width: 1366, height: 850 } });
  await context.addInitScript(initObservers);
  if (mode === 'login') {
    const key = readFileSync(process.env.PERF_KEY_FILE, 'utf8').trim();
    const pubkey = readFileSync(process.env.PERF_PUBKEY_FILE, 'utf8').trim();
    await context.addInitScript(
      ({ key, pubkey }) => {
        if (!localStorage.getItem('accounts')) {
          localStorage.setItem(
            'accounts',
            JSON.stringify([{ id: 'antiope', type: 'nsec', pubkey, signer: { key }, metadata: {} }])
          );
          localStorage.setItem('active', 'antiope');
        }
      },
      { key, pubkey }
    );
  }
  return context;
}

export async function probe(context, path, label) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  const sockets = new Map(); // requestId -> record
  let t0 = null;
  const rel = (ts) => Math.round((ts - t0) * 1000);
  cdp.on('Network.webSocketCreated', (e) =>
    sockets.set(e.requestId, {
      url: e.url,
      subs: new Map(),
      notices: [],
      closed: [],
      auth: 0,
      ok: 0,
      bytesIn: 0,
      events: 0
    })
  );
  cdp.on('Network.webSocketWillSendHandshakeRequest', (e) => {
    if (t0 === null) t0 = e.timestamp;
    const s = sockets.get(e.requestId);
    if (s) s.tCreate = rel(e.timestamp);
  });
  cdp.on('Network.webSocketHandshakeResponseReceived', (e) => {
    const s = sockets.get(e.requestId);
    if (s) s.tOpen = rel(e.timestamp);
  });
  cdp.on('Network.webSocketClosed', (e) => {
    const s = sockets.get(e.requestId);
    if (s) s.tClosed = rel(e.timestamp);
  });
  cdp.on('Network.webSocketFrameError', (e) => {
    const s = sockets.get(e.requestId);
    if (s) s.error = e.errorMessage;
  });
  cdp.on('Network.webSocketFrameSent', (e) => {
    const s = sockets.get(e.requestId);
    if (!s) return;
    let m;
    try {
      m = JSON.parse(e.response.payloadData);
    } catch {
      return;
    }
    if (m[0] === 'REQ')
      s.subs.set(m[1] + '#' + s.subs.size, {
        id: m[1],
        filters: m.slice(2),
        tReq: rel(e.timestamp),
        n: 0
      });
    else if (m[0] === 'CLOSE') {
      const sub = [...s.subs.values()].reverse().find((x) => x.id === m[1]);
      if (sub) sub.tClose = rel(e.timestamp);
    } else if (m[0] === 'AUTH') s.auth++;
    else if (m[0] === 'EVENT') s.published = (s.published || 0) + 1;
  });
  cdp.on('Network.webSocketFrameReceived', (e) => {
    const s = sockets.get(e.requestId);
    if (!s) return;
    const d = e.response.payloadData;
    s.bytesIn += d.length;
    let m;
    try {
      m = JSON.parse(d);
    } catch {
      return;
    }
    const sub = () => [...s.subs.values()].reverse().find((x) => x.id === m[1]);
    if (m[0] === 'EVENT') {
      s.events++;
      const x = sub();
      if (x) {
        x.n++;
        x.tFirst ??= rel(e.timestamp);
        x.tLast = rel(e.timestamp);
        x.bytes = (x.bytes || 0) + d.length;
      }
    } else if (m[0] === 'EOSE') {
      const x = sub();
      if (x) x.tEose = rel(e.timestamp);
    } else if (m[0] === 'CLOSED') {
      const x = sub();
      if (x) {
        x.closedMsg = m[2];
        x.tEose ??= rel(e.timestamp);
      }
      s.closed.push(m[2]);
    } else if (m[0] === 'NOTICE') s.notices.push(m[1]);
    else if (m[0] === 'AUTH') s.authChallengeAt = rel(e.timestamp);
    else if (m[0] === 'OK') s.ok++;
  });
  if (process.env.PROFILE) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
  }
  const started = Date.now();
  await page
    .goto(base + path, { waitUntil: 'domcontentloaded', timeout: 60000 })
    .catch((e) => console.error('goto', path, e.message));
  await sleep(WINDOW);
  const perf = await page.evaluate(() => window.__perf).catch(() => null);
  const dom = await page
    .evaluate(() => ({
      nodes: document.querySelectorAll('*').length,
      url: location.pathname,
      title: document.title,
      links: [
        ...new Set(
          [...document.querySelectorAll('a[href]')]
            .map((a) => a.getAttribute('href'))
            .filter((h) => /^\/(c\/[0-9a-fn]|groups\/)/.test(h))
        )
      ].slice(0, 60)
    }))
    .catch(() => null);
  if (process.env.PROFILE) {
    const { profile } = await cdp.send('Profiler.stop');
    writeFileSync(`${outfile}.${label.replace(/\W+/g, '_')}.cpuprofile`, JSON.stringify(profile));
  }
  const res = {
    label,
    path,
    wall: Date.now() - started,
    dom,
    perf,
    sockets: [...sockets.values()].map((s) => ({ ...s, subs: [...s.subs.values()] }))
  };
  await page.close();
  return res;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = [];
  // cold: fresh context per route. warm: second visit in the same context.
  for (const p of paths) {
    const ctx = await newContext();
    out.push(await probe(ctx, p, `cold ${p}`));
    out.push(await probe(ctx, p, `warm ${p}`));
    await ctx.close();
    writeFileSync(outfile, JSON.stringify(out));
    console.error('done', p);
  }
  await browser.close();
}
