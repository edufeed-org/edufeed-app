/** @vitest-environment jsdom */
/**
 * HostChannelSidebar — the column that makes one channel of a host into all of
 * them.
 *
 * Only the two hooks that open relay subscriptions are faked (the directory
 * and NIP-11). The merge under test — real useHostChannels, real
 * buildChannelRows, real splitChannelSections — runs, because a hand-written
 * row list could describe a state the builder never produces, and the thing
 * that broke before was the WIRING, not the rules.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';

const RELAY = 'wss://groups.example';

const holders = vi.hoisted(() => ({
  /** @type {any} */ directory: {
    metadata: [],
    ids: [],
    bySource: { listed: [], remembered: [], memberships: [] },
    authRequired: false,
    authRefused: null,
    loading: false
  },
  /** @type {any} */ relayInfo: { name: 'Beispiel-Relay', supported_nips: [29] },
  /** @type {any[]} */ myGroups: [],
  /** @type {any[]} */ askedRelays: [],
  /** @type {any[]} */ contentSections: []
}));

vi.mock('$lib/groups/relay-directory.svelte.js', () => ({
  useRelayDirectory: (/** @type {() => any} */ getRelay) => {
    holders.askedRelays.push(getRelay);
    return () => holders.directory;
  }
}));
vi.mock('$lib/groups/relay-information.svelte.js', () => ({
  useRelayInformation: () => () => holders.relayInfo
}));
vi.mock('$lib/groups/unlinked-groups.svelte.js', () => ({
  useMyGroups: () => () => holders.myGroups
}));
vi.mock('$lib/groups/host-content.svelte.js', () => ({
  useHostSections: () => () => holders.contentSections
}));

import HostChannelSidebar from '$lib/components/groups/HostChannelSidebar.svelte';

/** kind:39000 as the measured Buzz relay emits it. */
const meta = (/** @type {string} */ id, /** @type {string[][]} */ extra = []) => ({
  kind: 39000,
  tags: [['d', id], ...extra]
});

const rowNames = () =>
  screen
    .queryAllByTestId('host-channel-row')
    .map((el) => el.textContent?.trim().replace(/\s+/g, ' '));

beforeEach(() => {
  holders.directory = {
    metadata: [],
    ids: [],
    bySource: { listed: [], remembered: [], memberships: [] },
    authRequired: false,
    authRefused: null,
    loading: false
  };
  holders.relayInfo = { name: 'Beispiel-Relay', supported_nips: [29] };
  holders.myGroups = [];
  holders.askedRelays = [];
  holders.contentSections = [];
});

describe('HostChannelSidebar', () => {
  it('links the content sections the relay has, and marks the open one', () => {
    holders.contentSections = ['threads', 'calendar'];
    render(HostChannelSidebar, { props: { relay: RELAY, activeSection: 'calendar' } });
    const links = screen.getAllByTestId('host-content-link');
    expect(links.map((el) => el.getAttribute('href'))).toEqual([
      `/relays/${encodeURIComponent(RELAY)}?section=threads`,
      `/relays/${encodeURIComponent(RELAY)}?section=calendar`
    ]);
    expect(links.map((el) => el.className.includes('text-primary'))).toEqual([false, true]);
  });

  it('has no content section on a host that stores none', () => {
    render(HostChannelSidebar, { props: { relay: RELAY } });
    expect(screen.queryByTestId('host-sidebar-section-content')).toBeNull();
  });

  it('lists every channel the host has, not just the one you opened', () => {
    holders.directory.metadata = [
      meta('allgemein', [
        ['name', 'allgemein'],
        ['t', 'stream']
      ]),
      meta('redesign', [
        ['name', 'redesign'],
        ['t', 'stream']
      ]),
      meta('nips', [
        ['name', 'NIPs'],
        ['t', 'stream']
      ])
    ];
    render(HostChannelSidebar, { props: { relay: RELAY, activeChannelId: 'redesign' } });

    const rows = screen.getAllByTestId('host-channel-row');
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.getAttribute('href'))).toEqual([
      "/groups/groups.example'allgemein",
      "/groups/groups.example'nips",
      "/groups/groups.example'redesign"
    ]);
  });

  // The whole point of the column: the row you are reading is the marked one.
  // A deleted group survives on the relay as a "[deleted]" tombstone 39000
  // and the open listing still returns it. It is not a channel anyone can
  // open, so the column must not draw it.
  it('does not list a deleted channel (relay tombstone)', () => {
    holders.directory.metadata = [
      meta('allgemein', [['name', 'allgemein']]),
      meta('weg', [['name', '[deleted]'], ['private'], ['restricted'], ['hidden'], ['closed']])
    ];
    render(HostChannelSidebar, { props: { relay: RELAY } });
    const names = rowNames();
    expect(names).toHaveLength(1);
    expect(names[0]).toContain('allgemein');
    expect(names[0]).not.toContain('[deleted]');
  });

  it('marks the channel that is open, and only that one', () => {
    holders.directory.metadata = [
      meta('allgemein', [['name', 'allgemein']]),
      meta('redesign', [['name', 'redesign']])
    ];
    render(HostChannelSidebar, { props: { relay: RELAY, activeChannelId: 'redesign' } });

    const marked = screen
      .getAllByTestId('host-channel-row')
      .filter((r) => r.getAttribute('aria-current') === 'page');
    expect(marked).toHaveLength(1);
    expect(marked[0].textContent).toContain('redesign');
  });

  it('marks nothing on a directory route, where no channel is open', () => {
    holders.directory.metadata = [meta('allgemein', [['name', 'allgemein']])];
    render(HostChannelSidebar, { props: { relay: RELAY } });
    expect(
      screen.getAllByTestId('host-channel-row').filter((r) => r.getAttribute('aria-current'))
    ).toHaveLength(0);
  });

  it('gives direct messages their own section', () => {
    holders.directory.metadata = [
      meta('allgemein', [
        ['name', 'allgemein'],
        ['t', 'stream']
      ]),
      meta('dm-1', [['name', 'DM'], ['t', 'dm'], ['private'], ['hidden']])
    ];
    render(HostChannelSidebar, { props: { relay: RELAY } });

    expect(screen.getByTestId('host-sidebar-section-channels')).toBeTruthy();
    expect(screen.getByTestId('host-sidebar-section-dms')).toBeTruthy();
    // Sections, not one flat list: the DM is the LAST row, under its own
    // heading, even though 'DM' sorts before 'allgemein' nowhere near it.
    expect(rowNames()?.at(-1)).toContain('DM');
  });

  // '#' stands for both "world-readable" and "everyone here", so the globe is
  // the only thing in the row that tells the two apart.
  it('marks a world-readable channel, and only that one', () => {
    holders.directory.metadata = [
      meta('offen', [['name', 'offen']]),
      meta('intern', [['name', 'intern'], ['private']])
    ];
    render(HostChannelSidebar, { props: { relay: RELAY } });

    const rows = screen.getAllByTestId('host-channel-row');
    expect(rows).toHaveLength(2);
    const withGlobe = rows.filter((r) => r.querySelector('[data-testid="world-readable-badge"]'));
    expect(withGlobe).toHaveLength(1);
    expect(withGlobe[0].textContent).toContain('offen');
  });

  // Most hosts do not use the `t` convention at all. An empty "Direct
  // messages" heading would be a section we invented.
  it('has no direct-message section on a host that names none', () => {
    holders.directory.metadata = [meta('allgemein', [['name', 'allgemein']])];
    render(HostChannelSidebar, { props: { relay: RELAY } });
    expect(screen.getByTestId('host-sidebar-section-channels')).toBeTruthy();
    expect(screen.queryByTestId('host-sidebar-section-dms')).toBeNull();
  });

  // A refusal is the relay's own sentence. An empty column with no reason is
  // the failure this whole surface keeps walking into.
  it('says why the list is empty when the relay refuses us', () => {
    holders.directory.authRefused = 'restricted: not a relay member';
    render(HostChannelSidebar, { props: { relay: RELAY } });
    expect(screen.getByTestId('host-sidebar-auth-refused').textContent).toContain(
      'restricted: not a relay member'
    );
    expect(screen.queryByTestId('host-sidebar-empty')).toBeNull();
  });

  it('distinguishes a host that has not answered yet from an empty one', () => {
    holders.directory.loading = true;
    const { unmount } = render(HostChannelSidebar, { props: { relay: RELAY } });
    expect(screen.getByTestId('host-sidebar-loading')).toBeTruthy();
    unmount();

    holders.directory.loading = false;
    render(HostChannelSidebar, { props: { relay: RELAY } });
    expect(screen.getByTestId('host-sidebar-empty')).toBeTruthy();
  });

  // The header is the way back to the full directory, and it carries the
  // host's own name from its NIP-11 document — not the bare address.
  it("heads the column with the host's own name, linking back to its directory", () => {
    render(HostChannelSidebar, { props: { relay: RELAY } });
    const header = screen.getByTestId('host-sidebar-header');
    expect(header.textContent).toContain('Beispiel-Relay');
    expect(header.getAttribute('href')).toBe(`/relays/${encodeURIComponent(RELAY)}`);
  });

  it('asks the directory for the relay it was given', () => {
    render(HostChannelSidebar, { props: { relay: RELAY } });
    expect(holders.askedRelays.map((get) => get())).toContain(RELAY);
  });

  // The directory page already holds this host's channels for its card grid.
  // Fetching them a second time would mean two identical subscriptions on one
  // page — and on a gated relay, two NIP-42 handshakes.
  it('opens nothing of its own when the caller hands it the channels', () => {
    const given = {
      rows: [
        {
          key: 'group:x',
          source: 'group',
          name: 'von der Seite',
          symbol: '#',
          worldReadable: false,
          accessible: true,
          pending: false,
          category: 'channel',
          level: 'members',
          pointer: { id: 'x', relay: RELAY }
        }
      ],
      information: { name: 'Beispiel-Relay' },
      authRequired: false,
      authRefused: null,
      loading: false
    };
    render(HostChannelSidebar, { props: { relay: RELAY, host: given } });

    expect(rowNames()).toEqual(['# von der Seite']);
    // The hook is still constructed (it cannot be called conditionally), but
    // it must be asked for NO relay, which is what makes it idle.
    expect(holders.askedRelays.map((get) => get())).not.toContain(RELAY);
  });
});
