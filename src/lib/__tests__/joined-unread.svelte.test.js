// @ts-nocheck
/** @vitest-environment jsdom */
// App-wide unread state for the channels and community chats the user is in:
// one stream per relay, wherever the user is in the app.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';

const ME = 'f'.repeat(64);
const OTHER = 'a'.repeat(64);
const COMMUNITY = 'c'.repeat(64);
const RELAY = 'wss://groups.example/';

const holders = vi.hoisted(() => ({
  live: /** @type {any[]} */ ([]),
  groups: /** @type {any[]} */ ([]),
  communities: /** @type {string[]} */ ([]),
  groupsRelays: /** @type {string[]} */ ([]),
  rosters: /** @type {any[]} */ ([]),
  rosterAsked: /** @type {any[]} */ ([]),
  manager: /** @type {{active: any}} */ ({ active: null })
}));

vi.mock('$lib/stores/nostr-infrastructure.svelte', async () => {
  const { EventStore } = await import('applesauce-core');
  const eventStore = new EventStore();
  eventStore.verifyEvent = () => true;
  const { of } = await import('rxjs');
  const pool = {
    relay: (url) => ({ url }),
    request: (relays, filter) => {
      holders.rosterAsked.push({ relays, filter });
      return filter.kinds.includes(39002) ? of(...holders.rosters) : of();
    }
  };
  return { eventStore, pool };
});
vi.mock('$lib/services/live-subscription.js', () => ({
  openLive: (relays, filters, onValue, opts) => {
    const call = { relays, filters, onValue, opts, stopped: false };
    holders.live.push(call);
    return () => (call.stopped = true);
  }
}));
vi.mock('$lib/groups/unlinked-groups.svelte.js', () => ({
  useMyGroups: () => () => holders.groups
}));
vi.mock('$lib/stores/joined-communities-list.svelte.js', () => ({
  useJoinedCommunitiesList: () => () => holders.communities
}));
vi.mock('$lib/services/app-relay-service.svelte.js', () => ({
  getAppRelaysForCategory: () => ['wss://communikey.example/']
}));
vi.mock('$lib/stores/accounts.svelte', () => ({ manager: holders.manager }));
vi.mock('$lib/groups/relay-auth.js', () => ({
  authenticateOnce: () => Promise.resolve({ ok: true })
}));
vi.mock('$lib/helpers/relay-helper.js', () => ({
  getGroupsRelays: () => holders.groupsRelays
}));
vi.mock('$lib/stores/config.svelte.js', () => ({
  runtimeConfig: { fallbackRelays: ['wss://fallback.example/'] }
}));

import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import {
  startJoinedUnread,
  stopJoinedUnread,
  channelUnread,
  chatUnread,
  unreadGroupIds,
  unreadConversations,
  markChannelRead,
  markChatRead,
  isChannelMuted,
  setChannelMuted,
  isChatMuted,
  setChatMuted,
  latestIncomingAt
} from '$lib/groups/joined-unread.svelte.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
const NOW = Math.floor(Date.now() / 1000);
let n = 0;
const message = (h, pubkey, at = NOW) => ({
  id: String(++n).padStart(64, '0'),
  kind: 9,
  pubkey,
  created_at: at,
  tags: [['h', h]],
  content: 'hi',
  sig: 'x'
});
const pointer = { id: 'allgemein', relay: RELAY };

beforeEach(() => {
  for (const event of eventStore.getTimeline({ kinds: [9, 10222] })) eventStore.remove(event);
  localStorage.clear();
  holders.live = [];
  holders.groups = [pointer, { id: 'redesign', relay: RELAY }];
  holders.communities = [COMMUNITY];
  holders.groupsRelays = [];
  holders.rosters = [];
  holders.rosterAsked = [];
  holders.manager.active = null;
});
afterEach(() => stopJoinedUnread());

async function start() {
  startJoinedUnread(ME);
  flushSync();
  await settle();
}
const groupsLeg = () => holders.live.find((c) => c.relays[0] === RELAY && !c.stopped);
const chatLeg = () => holders.live.find((c) => c.relays.includes('wss://communikey.example/'));

describe('joined unread', () => {
  it('opens one stream per groups relay for the listed channels and one for the community chats', async () => {
    await start();
    expect(holders.live).toHaveLength(2);
    expect([...groupsLeg().filters[0]['#h']].sort()).toEqual(['allgemein', 'redesign']);
    expect(groupsLeg().filters[0].kinds).toEqual([9]);
    expect(chatLeg().relays).toEqual(['wss://communikey.example/', 'wss://fallback.example/']);
    expect(chatLeg().filters[0]).toMatchObject({ kinds: [9], '#h': [COMMUNITY] });
  });

  it("someone else's message makes its channel unread, and only that one", async () => {
    await start();
    expect(channelUnread(pointer)).toBe(false);
    groupsLeg().onValue(message('allgemein', OTHER));
    flushSync();
    expect(channelUnread(pointer)).toBe(true);
    expect(channelUnread({ id: 'redesign', relay: RELAY })).toBe(false);
    expect([...unreadGroupIds()]).toEqual(['allgemein']);
  });

  it('my own message never makes a channel unread', async () => {
    await start();
    groupsLeg().onValue(message('allgemein', ME));
    flushSync();
    expect(channelUnread(pointer)).toBe(false);
  });

  it('reading a channel clears it until the next message from someone else', async () => {
    await start();
    groupsLeg().onValue(message('allgemein', OTHER, NOW));
    flushSync();
    markChannelRead(pointer);
    flushSync();
    expect(channelUnread(pointer)).toBe(false);
    groupsLeg().onValue(message('allgemein', OTHER, NOW + 5));
    flushSync();
    expect(channelUnread(pointer)).toBe(true);
  });

  it('a muted channel stays dark and is left out of the rollup', async () => {
    await start();
    setChannelMuted(pointer, true);
    groupsLeg().onValue(message('allgemein', OTHER));
    flushSync();
    expect(isChannelMuted(pointer)).toBe(true);
    expect(channelUnread(pointer)).toBe(false);
    expect([...unreadGroupIds()]).toEqual([]);
    setChannelMuted(pointer, false);
    flushSync();
    expect(channelUnread(pointer)).toBe(true);
  });

  it('a community chat message makes that chat unread until it is read', async () => {
    await start();
    chatLeg().onValue(message(COMMUNITY, OTHER));
    flushSync();
    expect(chatUnread(COMMUNITY)).toBe(true);
    markChatRead(COMMUNITY);
    flushSync();
    expect(chatUnread(COMMUNITY)).toBe(false);
  });

  it('reports the newest incoming message even once it is read, but not from a muted channel', async () => {
    await start();
    expect(latestIncomingAt()).toBe(0);
    groupsLeg().onValue(message('allgemein', ME, NOW + 5));
    groupsLeg().onValue(message('allgemein', OTHER, NOW + 3));
    flushSync();
    expect(latestIncomingAt()).toBe(NOW + 3);
    markChannelRead(pointer);
    flushSync();
    expect(latestIncomingAt()).toBe(NOW + 3);
    setChannelMuted(pointer, true);
    flushSync();
    expect(latestIncomingAt()).toBe(0);
    setChannelMuted(pointer, false);
  });

  it('a muted community chat stays dark and off the unread list', async () => {
    await start();
    setChatMuted(COMMUNITY, true);
    chatLeg().onValue(message(COMMUNITY, OTHER));
    flushSync();
    expect(isChatMuted(COMMUNITY)).toBe(true);
    expect(chatUnread(COMMUNITY)).toBe(false);
    expect(unreadConversations()).toEqual([]);
    setChatMuted(COMMUNITY, false);
    flushSync();
    expect(chatUnread(COMMUNITY)).toBe(true);
  });

  it('stop closes the streams and forgets the state', async () => {
    await start();
    groupsLeg().onValue(message('allgemein', OTHER));
    flushSync();
    const legs = [...holders.live];
    stopJoinedUnread();
    expect(legs.every((c) => c.stopped)).toBe(true);
    expect(channelUnread(pointer)).toBe(false);
  });

  it('keeps what the store already holds: a message loaded elsewhere counts too', async () => {
    eventStore.add(message('redesign', OTHER));
    await start();
    expect(channelUnread({ id: 'redesign', relay: RELAY })).toBe(true);
  });

  it('watches channels the relay lists me as a member of, even off my groups list', async () => {
    // A community's own channel comes with the community: nobody adds it to
    // the kind 10009 list, the relay's member list is the only record.
    holders.groupsRelays = [RELAY];
    holders.rosters = [
      {
        kind: 39002,
        tags: [
          ['d', 'general'],
          ['p', ME]
        ]
      },
      {
        kind: 39002,
        tags: [
          ['d', 'allgemein'],
          ['p', ME]
        ]
      }
    ];
    await start();
    expect(holders.rosterAsked).toContainEqual({
      relays: [RELAY],
      filter: { kinds: [39002], '#p': [ME] }
    });
    expect([...groupsLeg().filters[0]['#h']].sort()).toEqual(['allgemein', 'general', 'redesign']);
    // Addressed through the community's own endpoint, as the channel rows do.
    const general = { id: 'general', relay: 'wss://groups.example/c/general' };
    groupsLeg().onValue(message('general', OTHER));
    flushSync();
    expect(channelUnread(general)).toBe(true);
    // Every watched channel's metadata goes to the store, each asked once:
    // the `parent` tag lets a community's rail icon claim the channel's dot,
    // the name is what an OS toast shows.
    const asked = holders.rosterAsked
      .filter((r) => r.filter.kinds[0] === 39000)
      .flatMap((r) => r.filter['#d']);
    expect(asked.sort()).toEqual(['allgemein', 'general', 'redesign']);
  });

  it('asks the relay of a listed channel when the deployment names no groups relay', async () => {
    holders.rosters = [
      {
        kind: 39002,
        tags: [
          ['d', 'general'],
          ['p', ME]
        ]
      }
    ];
    await start();
    expect([...groupsLeg().filters[0]['#h']].sort()).toEqual(['allgemein', 'general', 'redesign']);
  });

  it('logs in to a relay that lists me as a member, even when the deployment does not name it', async () => {
    // Without the login the relay refuses the whole request as soon as one of
    // the channels is private, and the open channels beside it stay silent.
    holders.manager.active = { signer: {} };
    holders.rosters = [
      {
        kind: 39002,
        tags: [
          ['d', 'allgemein'],
          ['p', ME]
        ]
      }
    ];
    await start();
    await settle();
    expect(groupsLeg().opts?.beforeReopen).toBeTypeOf('function');
  });

  it('stays anonymous on a relay that neither the deployment names nor lists me as a member', async () => {
    holders.manager.active = { signer: {} };
    await start();
    await settle();
    expect(groupsLeg().opts?.beforeReopen).toBeUndefined();
  });

  it('asks the relay a joined community keeps its members on, and fetches its definition', async () => {
    holders.groups = [];
    eventStore.add({
      id: 'f'.repeat(64),
      kind: 10222,
      pubkey: COMMUNITY,
      created_at: NOW,
      tags: [['membership', 'root', 'wss://members.example']],
      content: '',
      sig: 'x'
    });
    await start();
    expect(holders.rosterAsked).toContainEqual({
      relays: ['wss://communikey.example/'],
      filter: { kinds: [10222], authors: [COMMUNITY] }
    });
    expect(holders.rosterAsked).toContainEqual({
      relays: ['wss://members.example/'],
      filter: { kinds: [39002], '#p': [ME] }
    });
  });

  it('lists unread channels and chats newest first, and drops them once read', async () => {
    await start();
    groupsLeg().onValue(message('allgemein', OTHER, NOW - 10));
    chatLeg().onValue(message(COMMUNITY, OTHER, NOW - 5));
    flushSync();
    expect(unreadConversations()).toEqual([
      { chat: COMMUNITY, at: NOW - 5 },
      { pointer, at: NOW - 10 }
    ]);
    markChatRead(COMMUNITY);
    flushSync();
    expect(unreadConversations()).toEqual([{ pointer, at: NOW - 10 }]);
  });
});
