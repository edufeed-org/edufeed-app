/**
 * Opt-in performance recorder for one browser session.
 *
 * Turn on:  localStorage.setItem('perf', '1') and reload.
 * Read:     __perf.report() in the console (also copied as JSON by __perf.copy()).
 * Turn off: localStorage.removeItem('perf').
 *
 * It records what the two complaints need: which script blocked the main thread
 * (long animation frames), which clicks/keys were slow, and what every relay was
 * asked and answered. Nothing leaves the browser.
 */

/**
 * @typedef {{relay: string, id: string, filters: string, t: number, events: number, eose?: number, closed?: string}} ReqRecord
 */

/**
 * Per relay: requests, identical repeats, unanswered ones and the relay's refusals.
 * @param {ReqRecord[]} reqs
 * @param {Record<string, string[]>} notices relay → NOTICE texts
 */
export function summarizeRelays(reqs, notices = {}) {
  /** @type {Record<string, {reqs: number, duplicates: number, unanswered: number, events: number, closed: string[], notices: number, topRepeat: string}>} */
  const out = {};
  /** @type {Record<string, Map<string, number>>} */
  const seen = {};
  for (const r of reqs) {
    const o = (out[r.relay] ??= {
      reqs: 0,
      duplicates: 0,
      unanswered: 0,
      events: 0,
      closed: [],
      notices: 0,
      topRepeat: ''
    });
    const counts = (seen[r.relay] ??= new Map());
    o.reqs++;
    o.events += r.events;
    if (counts.has(r.filters)) o.duplicates++;
    counts.set(r.filters, (counts.get(r.filters) ?? 0) + 1);
    if (r.eose === undefined && r.closed === undefined) o.unanswered++;
    if (r.closed && !o.closed.includes(r.closed)) o.closed.push(r.closed);
  }
  for (const [relay, counts] of Object.entries(seen)) {
    const [filters, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (n > 1) out[relay].topRepeat = `${n}× ${filters.slice(0, 200)}`;
  }
  for (const [relay, list] of Object.entries(notices)) {
    if (out[relay]) out[relay].notices = list.length;
  }
  return out;
}

/** Wraps WebSocket and starts the observers. Call once, before the app opens a relay. */
export function installPerfRecorder() {
  /** @type {ReqRecord[]} */
  const reqs = [];
  /** @type {Record<string, string[]>} */
  const notices = {};
  /** @type {Array<{t: number, ms: number, scripts: string[]}>} */
  const frames = [];
  /** @type {Array<{t: number, type: string, ms: number, waited: number, target: string}>} */
  const interactions = [];

  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    /** @param {string | URL} url @param {string | string[]} [protocols] */
    constructor(url, protocols) {
      super(url, protocols);
      const relay = String(url);
      /** @type {Map<string, ReqRecord>} */
      const open = new Map();
      this.addEventListener('message', (e) => {
        if (typeof e.data !== 'string') return;
        const type = e.data.slice(2, 8);
        // Cheap prefix checks first: an EVENT frame is never parsed here.
        if (type.startsWith('EVENT')) {
          const id = e.data.slice(10, e.data.indexOf('"', 10));
          const r = open.get(id);
          if (r) r.events++;
        } else if (
          type.startsWith('EOSE') ||
          type.startsWith('CLOSED') ||
          type.startsWith('NOTIC')
        ) {
          const m = JSON.parse(e.data);
          if (m[0] === 'NOTICE') (notices[relay] ??= []).push(String(m[1]));
          const r = open.get(m[1]);
          if (r && m[0] === 'EOSE') r.eose = Math.round(performance.now() - r.t);
          if (r && m[0] === 'CLOSED') r.closed = String(m[2]);
        }
      });
      const send = this.send.bind(this);
      this.send = (/** @type {any} */ data) => {
        if (typeof data === 'string' && data.startsWith('["REQ"')) {
          const m = JSON.parse(data);
          const r = {
            relay,
            id: m[1],
            filters: JSON.stringify(m.slice(2)),
            t: Math.round(performance.now()),
            events: 0
          };
          reqs.push(r);
          open.set(m[1], r);
        }
        send(data);
      };
    }
  };

  /** @param {string} type @param {(e: any) => void} fn @param {object} [extra] */
  const observe = (type, fn, extra = {}) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(fn)).observe({
        type,
        buffered: true,
        ...extra
      });
    } catch {
      // not supported in this browser: that part of the report stays empty
    }
  };
  observe('long-animation-frame', (e) => {
    if (e.duration < 100) return;
    frames.push({
      t: Math.round(e.startTime),
      ms: Math.round(e.duration),
      scripts: (e.scripts ?? [])
        .filter((/** @type {any} */ s) => s.duration > 20)
        .map(
          (/** @type {any} */ s) =>
            `${Math.round(s.duration)}ms ${s.invokerType} ${s.sourceFunctionName || s.invoker} ${String(s.sourceURL).split('/').pop()}`
        )
    });
  });
  observe(
    'event',
    (e) => {
      if (!/^(click|pointerup|keydown|input)$/.test(e.name)) return;
      const el = /** @type {Element | null} */ (e.target);
      interactions.push({
        t: Math.round(e.startTime),
        type: e.name,
        ms: Math.round(e.duration),
        waited: Math.round(e.processingStart - e.startTime),
        target: el
          ? `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}`
          : ''
      });
    },
    { durationThreshold: 100 }
  );

  const data = () => ({
    url: location.pathname,
    at: Math.round(performance.now()),
    relays: summarizeRelays(reqs, notices),
    slowFrames: frames,
    slowInteractions: interactions
  });
  /** @type {any} */ (window).__perf = {
    data,
    report() {
      const d = data();
      console.table(d.relays);
      console.table(d.slowInteractions);
      console.table(
        d.slowFrames.map((f) => ({ t: f.t, ms: f.ms, scripts: f.scripts.join(' | ') }))
      );
      return d;
    },
    copy: () => navigator.clipboard.writeText(JSON.stringify(data(), null, 1)),
    reset() {
      reqs.length = frames.length = interactions.length = 0;
    }
  };
}
