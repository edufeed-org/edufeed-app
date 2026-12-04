/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { summarizeRelays } from '$lib/perf/perf-recorder.js';

describe('summarizeRelays', () => {
  it('counts repeats, unanswered requests, refusals and notices per relay', () => {
    const a = 'wss://a/';
    const out = summarizeRelays(
      [
        { relay: a, id: '1', filters: '[{"kinds":[0]}]', t: 0, events: 2, eose: 40 },
        { relay: a, id: '2', filters: '[{"kinds":[0]}]', t: 1, events: 0, eose: 30 },
        { relay: a, id: '3', filters: '[{"kinds":[1]}]', t: 2, events: 0 },
        {
          relay: a,
          id: '4',
          filters: '[{"kinds":[9]}]',
          t: 3,
          events: 0,
          closed: 'restricted: no'
        },
        { relay: 'wss://b/', id: '1', filters: '[{"kinds":[0]}]', t: 0, events: 1, eose: 5 }
      ],
      { [a]: ['ERROR: too many concurrent REQs'] }
    );
    expect(out[a]).toMatchObject({ reqs: 4, duplicates: 1, unanswered: 1, events: 2, notices: 1 });
    expect(out[a].closed).toEqual(['restricted: no']);
    expect(out[a].topRepeat).toBe('2× [{"kinds":[0]}]');
    expect(out['wss://b/']).toMatchObject({ reqs: 1, duplicates: 0, unanswered: 0, topRepeat: '' });
  });
});
