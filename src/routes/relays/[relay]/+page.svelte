<!--
  A relay's channel directory — the NIP-29 container we did not have.

  Each NIP-29 channel is its own group with no parent object, so the only
  thing that holds a set of them together is the host. Opening a group used to
  drop you straight into ONE chat, which is why a relay with ten channels
  looked like one channel: we only ever drew what the user's own kind-10009
  named. This page asks the relay itself.

  The card grid and the host badges are the ones the community channel
  overview already uses — a channel list is a channel list, and the reader
  should not be able to tell which container produced it. The sidebar beside
  it is the same one every channel of this host shows, so entering a channel
  changes the pane and leaves the navigation where it was.
-->
<script>
  import { ForumIcon, ScrollTextIcon, CalendarIcon } from '$lib/components/icons';
  import { isValidRelayUrl } from '$lib/groups/groups.js';
  import { relayLabel, relayDisplayName, relayIconUrl } from '$lib/groups/relay-directory.js';
  import { useHostChannels } from '$lib/groups/host-channels.svelte.js';
  import { relayBadges } from '$lib/groups/group-badges.js';
  import { announcesNip29 } from '$lib/groups/relay-directory.js';
  import ChannelOverview from '$lib/components/community/channels/ChannelOverview.svelte';
  import HostChannelSidebar from '$lib/components/groups/HostChannelSidebar.svelte';
  import HostContentView from '$lib/components/groups/HostContentView.svelte';
  import { hostSectionOf, hostSectionHref } from '$lib/groups/host-content.js';
  import { useHostSections } from '$lib/groups/host-content.svelte.js';
  import { relayHref } from '$lib/groups/relay-directory.js';
  import { page } from '$app/state';
  import GroupCreateModal from '$lib/components/groups/GroupCreateModal.svelte';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import { setContext } from 'svelte';
  import { GROUP_MEDIA_AUTH } from '$lib/groups/authed-media.js';
  import * as m from '$lib/paraglide/messages';

  let { data } = $props();

  // Whether THIS user may create here is the relay's decision (NIP-29 9007 is
  // permission-gated server-side); the button only needs someone who can sign.
  const getActiveUser = useActiveUser();
  let createOpen = $state(false);

  // Channel pictures on a membership-gated host 401 anonymously — same
  // context GroupChat sets, so the overview and sidebar fetch them signed.
  // `relay` is $derived off route data; the getter keeps the context live.
  setContext(GROUP_MEDIA_AUTH, {
    get relay() {
      return relay ?? '';
    },
    getUser: getActiveUser
  });

  const relay = $derived(isValidRelayUrl(data.rawRelay) ? data.rawRelay : null);

  // `?section=` shows what the relay stores beside its channels.
  const section = $derived(hostSectionOf(page.url.searchParams.get('section')));
  const getContentSections = useHostSections(() => relay);
  const contentLabels = {
    threads: m.host_content_threads,
    articles: m.host_content_articles,
    calendar: m.host_content_calendar
  };
  // Same icons as a community's forum, articles and calendar sections.
  const contentIcons = { threads: ForumIcon, articles: ScrollTextIcon, calendar: CalendarIcon };

  // The three sources, the NIP-42 handling and the merge into rows all live in
  // useHostChannels — shared with the sidebar, so the page and the column
  // beside it can never show different channel lists.
  const getHost = useHostChannels(() => relay);
  const host = $derived(getHost());
  const rows = $derived(host.rows);
  const hostBadges = $derived(relayBadges(host.information));

  // "Nothing here" and "nothing YET" are different sentences, and a relay that
  // simply has not answered must never render as an empty host.
  const settling = $derived(host.loading && rows.length === 0);
  // Measured on relay.damus.io: a general-purpose relay carries stray
  // kind:39000s from ordinary users, and pinning `authors` to the key its
  // NIP-11 names filters them out — a correct zero that reads like a broken
  // page unless we say why.
  const notNip29 = $derived(announcesNip29(host.information) === false && rows.length === 0);
</script>

<svelte:head>
  <title>{relay ? relayLabel(relay) : 'Relay'} — edufeed</title>
</svelte:head>

{#if !relay}
  <div class="p-8 text-center text-sm opacity-70" data-testid="relay-directory-invalid">
    {m.relay_directory_invalid()}
  </div>
{:else}
  <div class="flex h-[calc(100vh-4rem)] min-h-0 overflow-hidden">
    <!-- The page already holds this host's channels, so the column reads
           them instead of opening a second identical subscription. -->
    <HostChannelSidebar {relay} {host} activeSection={section} />
    <div class="flex min-w-0 flex-1 flex-col">
      <!-- The sidebar is desktop-only; below `lg` these tabs are the way in. -->
      {#if getContentSections().length > 0}
        <div class="flex flex-wrap gap-2 px-4 pt-4 lg:hidden" data-testid="host-content-tabs">
          <a href={relayHref(relay)} class="btn btn-sm {section ? 'btn-ghost' : 'btn-primary'}"
            >{m.host_content_channels()}</a
          >
          {#each getContentSections() as id (id)}
            {@const Icon = contentIcons[id]}
            <a
              href={hostSectionHref(relay, id)}
              class="btn btn-sm {section === id ? 'btn-primary' : 'btn-ghost'}"
            >
              <Icon class_="h-4 w-4" />
              {contentLabels[id]()}
            </a>
          {/each}
        </div>
      {/if}
      <!-- A refusal is the relay's own sentence and says more than ours would;
           "sign in" is only right when nobody has tried yet. Both beat a
           spinner that can never end: a gated request emits nothing at all. -->
      {#if section}
        <HostContentView {relay} {section} />
      {:else if host.authRefused && rows.length === 0}
        <p class="p-8 text-center text-sm opacity-70" data-testid="relay-directory-auth-refused">
          {m.relay_directory_auth_refused({ reason: host.authRefused })}
        </p>
      {:else if host.authRequired && rows.length === 0}
        <p class="p-8 text-center text-sm opacity-70" data-testid="relay-directory-auth">
          {m.relay_directory_auth_required()}
        </p>
      {:else if notNip29}
        <p class="p-8 text-center text-sm opacity-70" data-testid="relay-directory-not-nip29">
          {m.relay_directory_not_nip29()}
        </p>
      {:else if settling}
        <p class="p-8 text-center text-sm opacity-70" data-testid="relay-directory-loading">
          {m.relay_directory_loading()}
        </p>
      {:else}
        {#if getActiveUser()?.signer}
          <div class="flex justify-end px-6 pt-4">
            <button
              type="button"
              class="btn btn-outline btn-sm"
              data-testid="relay-create-channel"
              onclick={() => (createOpen = true)}
            >
              + {m.groups_create_here_button()}
            </button>
          </div>
        {/if}
        <ChannelOverview
          {rows}
          {hostBadges}
          title={relayDisplayName(host.information, relay)}
          titleIcon={relayIconUrl(host.information) ?? ''}
          lead={m.relay_directory_lead()}
          empty={m.relay_directory_empty()}
        />
      {/if}
    </div>
  </div>
  {#if createOpen && relay}
    <GroupCreateModal {relay} onClose={() => (createOpen = false)} />
  {/if}
{/if}
