<!--
  AMBResourceCard Component
  Displays AMB educational resource preview in card format for feed views
-->

<script>
  import { getDisplayName } from 'applesauce-core/helpers';
  import { profileLink } from '$lib/helpers/nostrUtils.js';
  import { isHttpUrl } from '$lib/helpers/safeUrl.js';
  import { formatCalendarDate } from '$lib/helpers/calendar.js';
  import { nip19 } from 'nostr-tools';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import ReactionBar from '../reactions/ReactionBar.svelte';
  import BookmarkButton from '../bookmarks/BookmarkButton.svelte';
  import EventTags from '../calendar/EventTags.svelte';
  import EventDebugPanel from '../shared/EventDebugPanel.svelte';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import {
    getLabelsWithFallback,
    getLanguageDisplayName
  } from '$lib/helpers/educational/ambTransform.js';
  import { getCachedConcepts, ensureVocabularyLoaded } from '$lib/stores/skos-cache.svelte.js';
  import { getAppRelaysForCategory } from '$lib/services/app-relay-service.svelte.js';
  import * as m from '$lib/paraglide/messages.js';
  import MarkdownRenderer from '../shared/MarkdownRenderer.svelte';
  import ProfileAvatar from '../shared/ProfileAvatar.svelte';
  import CreatorAvatarStack from '../shared/CreatorAvatarStack.svelte';
  import {
    getResourceAttribution,
    formatCreatorNames
  } from '$lib/helpers/educational/resourceAttribution.js';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
  import { RepliesModel } from 'applesauce-common/models';
  import { BookOpenIcon, ChatIcon } from '$lib/components/icons';
  import ResourceCover from './ResourceCover.svelte';
  import {
    describeLinkedMaterials,
    formatMaterialSize
  } from '$lib/helpers/educational/linkedMaterials.js';
  import {
    canDeriveThumbnail,
    getThumbnailSourceUrl
  } from '$lib/helpers/educational/pdfThumbnailGate.js';
  import { loadPdfPageCount } from '$lib/helpers/educational/pdfPageCount.js';

  // Trigger SKOS vocabulary loading for label resolution
  ensureVocabularyLoaded('learningResourceType');
  ensureVocabularyLoaded('about');

  // Helper to determine if identifier is a nostr URI
  /**
   * @param {string|null|undefined} identifier
   */
  function isNostrUri(identifier) {
    return identifier?.startsWith('nostr:') || identifier?.startsWith('naddr1');
  }

  /**
   * @typedef {Object} Props
   * @property {any} resource - Formatted AMB resource object
   * @property {any} [authorProfile] - Author's profile
   * @property {boolean} [compact=false] - Compact display mode
   * @property {'card'|'list'} [variant='card'] - Display variant
   * @property {string} [communityNpub] - Community npub for route construction
   * @property {boolean} [preview=false] - Preview mode: non-interactive, no bookmark/reactions/debug
   */

  /** @type {Props} */
  let {
    resource,
    authorProfile = null,
    compact = false,
    variant = 'card',
    communityNpub = undefined,
    preview = false
  } = $props();

  const isList = $derived(variant === 'list');

  // Attached files (encoding:*) + external references (r tags) — shown as a
  // hover badge on the cover so users know what is behind the card.
  const linkedMaterials = $derived(describeLinkedMaterials(resource?.tags ?? []));

  // Interactive badge: check if resource has webxdc encodings
  const isInteractive = $derived(
    (resource?.encodings ?? []).some(
      (/** @type {{ mimeType?: string }} */ e) => e.mimeType === 'application/x-webxdc'
    )
  );

  /** @type {Record<import('$lib/helpers/educational/linkedMaterials.js').MaterialType, () => string>} */
  const MATERIAL_TYPE_LABEL = {
    pdf: m.amb_card_linked_material_type_pdf,
    image: m.amb_card_linked_material_type_image,
    video: m.amb_card_linked_material_type_video,
    audio: m.amb_card_linked_material_type_audio,
    presentation: m.amb_card_linked_material_type_presentation,
    spreadsheet: m.amb_card_linked_material_type_spreadsheet,
    document: m.amb_card_linked_material_type_document,
    archive: m.amb_card_linked_material_type_archive,
    text: m.amb_card_linked_material_type_text,
    link: m.amb_card_linked_material_type_link,
    file: m.amb_card_linked_material_type_file
  };

  // Page count for a single linked PDF. Not on the event — AMB's encoding:* has
  // no such field — so it comes from /api/pdf-info, gated by the same rights
  // policy as the thumbnail because it means fetching the file. Only for
  // attached files: an `r` link carries no attestation, so an external PDF
  // deliberately gets no page count.
  const pdfPageCountUrl = $derived.by(() => {
    const { count, items } = linkedMaterials;
    if (count !== 1 || items[0].source !== 'upload' || items[0].type !== 'pdf') return null;
    if (!canDeriveThumbnail(resource?.tags)) return null;
    return getThumbnailSourceUrl(resource?.tags);
  });

  let pdfPageCount = $state(/** @type {number | null} */ (null));

  // Fetched on first hover rather than on render: the badge is hover-only, and a
  // feed of cards must not fire a request per card just to sit there. Memoised
  // per URL in the helper, so re-hovering costs nothing.
  async function loadBadgePageCount() {
    const url = pdfPageCountUrl;
    if (!url || pdfPageCount !== null) return;
    pdfPageCount = await loadPdfPageCount(url);
  }

  // A single material says what it is — "PDF · 12 Seiten · 2,4 MB" — which is
  // the point of #57. Several fall back to the count: a per-item list does not
  // fit in a badge, and the resource page already lists them. When the lone item
  // told us nothing at all (no usable mime, no extension, no size) the count
  // string is still the most honest thing to show.
  const linkedMaterialsLabel = $derived.by(() => {
    const { count, items } = linkedMaterials;
    if (count === 0) return null;
    if (count > 1) return m.amb_card_linked_materials({ count });

    const item = items[0];
    const size = formatMaterialSize(item.size, getLocale());
    const typeIsKnown = item.type !== 'file' && item.type !== 'link';
    if (!typeIsKnown && !size) return m.amb_card_linked_materials_one();

    const parts = [MATERIAL_TYPE_LABEL[item.type]()];
    if (pdfPageCount !== null) {
      parts.push(
        pdfPageCount === 1
          ? m.amb_card_linked_material_pages_one()
          : m.amb_card_linked_material_pages({ count: pdfPageCount })
      );
    }
    if (size) parts.push(size);
    return parts.join(' · ');
  });

  // Get author info
  const authorName = $derived(getDisplayName(authorProfile, resource.pubkey.slice(0, 8) + '...'));

  // Get published date
  const publishedAt = $derived(new Date(resource.publishedDate * 1000));
  // Scientific publications (NKBIP-01) share the discover learning tab
  const isPublication = $derived(resource.kind === 30040);

  // Indexer vs. author: when the AMB creator metadata names someone other
  // than the event pubkey, the pubkey is only the indexer — the author slot
  // shows the metadata creator instead and the indexer stays off the card.
  const attribution = $derived(
    getResourceAttribution(resource.rawEvent ?? resource, authorProfile)
  );
  const indexedCreators = $derived(attribution.indexed ? attribution.creators : []);
  const getCreatorProfiles = useProfileMap(() =>
    indexedCreators.flatMap((c) => (c.pubkey ? [c.pubkey] : []))
  );
  /** @param {import('$lib/helpers/educational/resourceAttribution.js').DisplayCreator} c */
  function creatorDisplayName(c) {
    if (c.name) return c.name;
    if (!c.pubkey) return '';
    return getDisplayName(getCreatorProfiles().get(c.pubkey), c.pubkey.slice(0, 8) + '…');
  }
  const displayedAuthorName = $derived(
    indexedCreators.length
      ? formatCreatorNames(indexedCreators.map(creatorDisplayName))
      : authorName
  );
  // Full author list as hover title — the visible line truncates/caps at +N.
  const fullCreatorNames = $derived(
    indexedCreators.length
      ? indexedCreators.map(creatorDisplayName).filter(Boolean).join(', ')
      : undefined
  );
  // The creator name links to a profile only for a single pubkey creator —
  // mixed/multiple author groups stay plain text (the card itself navigates).
  const singleCreatorPubkey = $derived(
    indexedCreators.length === 1 ? indexedCreators[0].pubkey : undefined
  );
  // Indexed byline: source domain + date (dashed avatar alone marks the
  // metadata origin — no extra hint text).
  const attributionLine = $derived(
    [attribution.sourceDomain, formatCalendarDate(publishedAt, 'short')].filter(Boolean).join(' · ')
  );

  // Reactive SKOS concepts for URI-to-label resolution
  const resourceTypeConcepts = $derived(getCachedConcepts('learningResourceType'));
  const aboutConcepts = $derived(getCachedConcepts('about'));

  // Language-aware labels - reactive to locale changes and SKOS cache!
  // Fallback chain: user's language → English → SKOS concept → URI label
  const localizedLearningResourceTypes = $derived(
    getLabelsWithFallback(resource.tags, 'learningResourceType', getLocale(), resourceTypeConcepts)
  );
  const localizedSubjects = $derived(
    getLabelsWithFallback(resource.tags, 'about', getLocale(), aboutConcepts)
  );
  const localizedEducationalLevels = $derived(
    getLabelsWithFallback(resource.tags, 'educationalLevel', getLocale())
  );

  // Generate naddr for navigation to detail view with relay hints
  const resourceNaddr = $derived.by(() => {
    // Get relay hints from resource's seen relays or use AMB relays from config
    const relayHints = resource.event?.seen_on
      ? Array.from(resource.event.seen_on).slice(0, 3)
      : getAppRelaysForCategory('educational').slice(0, 3);

    return nip19.naddrEncode({
      kind: resource.kind,
      pubkey: resource.pubkey,
      identifier: resource.identifier,
      relays: relayHints.length > 0 ? relayHints : undefined
    });
  });

  let commentCount = $state(0);

  // Subscribe to RepliesModel for cached comment counts (no relay fetching).
  // Detail view handles relay fetching when the user navigates to the resource.
  $effect(() => {
    const rawEvent = resource?.rawEvent;
    if (!rawEvent?.id) return;

    const modelSub = eventStore.model(RepliesModel, rawEvent).subscribe((replies) => {
      commentCount = (replies || []).length;
    });

    return () => modelSub.unsubscribe();
  });

  // Content type detection - only show "Open Content" for valid external URLs or nostr URIs
  const hasExternalUrl = $derived(
    resource.identifier?.startsWith('http://') || resource.identifier?.startsWith('https://')
  );
  const shouldShowOpenContentButton = $derived(hasExternalUrl || isNostrUri(resource.identifier));

  /**
   * Build the resolved route for this resource.
   * @returns {string | null}
   */
  function getResourceHref() {
    if (!resourceNaddr) return null;
    if (communityNpub) return resolve(`/c/${communityNpub}/r/${resourceNaddr}`);
    return resolve(`/${resourceNaddr}`);
  }

  /**
   * Navigate to resource detail view
   */
  function navigateToDetail() {
    const href = getResourceHref();
    if (href) goto(href);
  }

  /**
   * Navigate to content - handles both nostr identifiers and external URLs
   */
  function openContent() {
    if (!resource.identifier) return;

    if (isNostrUri(resource.identifier)) {
      // Handle nostr identifiers - strip 'nostr:' prefix if present
      const naddr = resource.identifier.replace(/^nostr:/, '');
      goto(resolve(`/${naddr}`));
    } else {
      // External URL - open in new tab
      window.open(resource.identifier, '_blank', 'noopener,noreferrer');
    }
  }

  /**
   * Handle keyboard navigation
   * @param {KeyboardEvent} e
   */
  function handleKeydown(e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      navigateToDetail();
    }
  }
</script>

{#if isList}
  <!-- List variant: horizontal row -->
  <div
    class="amb-card-list focus:ring-opacity-50 relative flex cursor-pointer items-start gap-3 rounded-lg border border-base-300 bg-base-100 p-3 transition-shadow hover:shadow-sm focus:ring-2 focus:ring-primary focus:outline-none"
    role="button"
    tabindex="0"
    onclick={navigateToDetail}
    onkeydown={handleKeydown}
  >
    {#if resource.rawEvent}
      <div
        class="absolute top-1 right-1"
        role="toolbar"
        tabindex="-1"
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.stopPropagation()}
      >
        <BookmarkButton event={resource.rawEvent} />
      </div>
    {/if}
    <ResourceCover
      {resource}
      size="thumbnail"
      aspect="square"
      class="h-16 w-16 flex-shrink-0 sm:h-20 sm:w-20"
    />
    <div class="min-w-0 flex-1">
      <!-- flex-wrap: several type badges drop below the title instead of
           truncating it to nothing -->
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="max-w-full min-w-0 truncate font-semibold text-base-content"
          >{resource.name}</span
        >
        {#if isPublication}
          <span
            class="badge flex-shrink-0 gap-1 badge-xs badge-secondary"
            data-testid="publication-badge"
            ><BookOpenIcon class_="h-3 w-3" />{m.feed_badge_publication()}</span
          >
        {/if}
        <!-- One badge per resource type: a material can be exercise AND lesson plan
             AND assessment at once, and only naming the first hid the rest. Keyed by
             id — getLabelsWithFallback dedupes ids, so the key is safe. -->
        {#each localizedLearningResourceTypes as type (type.id)}
          <span class="badge flex-shrink-0 badge-xs badge-primary"
            >{type.label}{#if type.fallbackLang}
              ({getLanguageDisplayName(type.fallbackLang, getLocale())}){/if}</span
          >
        {/each}
      </div>
      <div class="truncate text-sm text-base-content/60" title={fullCreatorNames}>
        {displayedAuthorName} · {formatCalendarDate(publishedAt, 'short')}
        {#if resource.license}
          · {resource.license.label}
        {/if}
      </div>
      {#if resource.description}
        <div class="hidden text-sm text-base-content/50 sm:line-clamp-2 sm:block">
          {resource.description}
        </div>
      {/if}
      <!-- Metadata badges -->
      {#if localizedEducationalLevels.length > 0 || resource.isFree || resource.languages.length > 0 || isInteractive}
        <div class="mt-1 flex flex-wrap gap-1">
          {#if localizedEducationalLevels.length > 0}
            <span class="badge badge-xs badge-secondary">{localizedEducationalLevels[0].label}</span
            >
          {/if}
          {#if resource.isFree}
            <span class="badge badge-xs badge-success">{m.amb_resource_free()}</span>
          {/if}
          {#each resource.languages.slice(0, 2) as lang (lang)}
            <span class="badge badge-ghost badge-xs">{lang.toUpperCase()}</span>
          {/each}
          {#if isInteractive}
            <span class="badge badge-xs badge-primary">{m.interactive_badge()}</span>
          {/if}
        </div>
      {/if}
      <!-- Subject tags (desktop only) -->
      {#if localizedSubjects.length > 0}
        <div class="mt-1 hidden flex-wrap gap-1 sm:flex">
          {#each localizedSubjects.slice(0, 3) as subject (subject.id)}
            <span class="rounded bg-base-200 px-1.5 py-0.5 text-xs text-base-content/60"
              >{subject.label}{#if subject.fallbackLang}
                ({getLanguageDisplayName(subject.fallbackLang, getLocale())}){/if}</span
            >
          {/each}
          {#if localizedSubjects.length > 3}
            <span class="rounded bg-base-200 px-1.5 py-0.5 text-xs text-base-content/60"
              >+{localizedSubjects.length - 3}</span
            >
          {/if}
        </div>
      {/if}
    </div>
  </div>
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <!-- tabindex and role='button' are both applied only when !preview, so the
       tabindex is never present without the interactive role. -->
  <div
    class="amb-card rounded-lg border border-base-300 bg-base-100 shadow-sm {preview
      ? ''
      : 'cursor-pointer transition-shadow hover:shadow-md'} {compact ? 'p-3' : 'p-4'}"
    class:focus:outline-none={!preview}
    class:focus:ring-2={!preview}
    class:focus:ring-primary={!preview}
    class:focus:ring-opacity-50={!preview}
    role={preview ? undefined : 'button'}
    tabindex={preview ? undefined : 0}
    onclick={preview ? undefined : navigateToDetail}
    onkeydown={preview ? undefined : handleKeydown}
  >
    <!-- Author Header — for indexed resources the metadata creator takes the
         author slot (dashed avatar = no Nostr profile); the indexer only
         appears on the detail page ("Indexed by"). -->
    <!-- flex-wrap + basis on the author block: a long set of type badges wraps
         onto its own full-width line instead of squeezing the author out. -->
    <div class="mb-3 flex flex-wrap items-center gap-3">
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="flex-shrink-0" onclick={(e) => e.stopPropagation()}>
        {#if indexedCreators.length}
          <CreatorAvatarStack creators={indexedCreators} size="md" />
        {:else}
          <ProfileAvatar
            pubkey={resource.pubkey}
            profile={authorProfile}
            size="md"
            linkToProfile
            showHoverCard
            fallbackType="robohash"
          />
        {/if}
      </div>
      <div class="min-w-0 flex-1 basis-48">
        {#if indexedCreators.length && !singleCreatorPubkey}
          <span
            class="block truncate font-medium text-base-content"
            title={fullCreatorNames}
            data-testid="amb-card-author"
          >
            {displayedAuthorName}
          </span>
        {:else}
          <a
            href={resolve(profileLink(singleCreatorPubkey ?? resource.pubkey))}
            class="block truncate font-medium text-base-content hover:underline"
            title={fullCreatorNames}
            data-testid="amb-card-author"
            onclick={(e) => e.stopPropagation()}
          >
            {displayedAuthorName}
          </a>
        {/if}
        {#if indexedCreators.length}
          <div
            class="truncate font-mono text-xs text-base-content/60"
            data-testid="metadata-attribution"
          >
            {attributionLine}
          </div>
        {:else}
          <div class="text-sm text-base-content/60">
            {formatCalendarDate(publishedAt, 'short')}
          </div>
        {/if}
      </div>
      <!-- Resource Type Badges — one per type (see list variant above) -->
      {#if isPublication || localizedLearningResourceTypes.length > 0}
        <div class="ml-auto flex flex-wrap justify-end gap-1">
          {#if isPublication}
            <div class="badge gap-1 badge-sm badge-secondary" data-testid="publication-badge">
              <BookOpenIcon class_="h-3.5 w-3.5" />{m.feed_badge_publication()}
            </div>
          {/if}
          {#each localizedLearningResourceTypes as type (type.id)}
            <div class="badge badge-sm badge-primary">
              {type.label}{#if type.fallbackLang}
                ({getLanguageDisplayName(type.fallbackLang, getLocale())}){/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Resource cover — image in an adaptive frame (follows the artwork,
         square to 16:9) when present, typo cover at 3:4 (capped) when absent.
         On hover, a badge names what is behind the cover (#57). The pointer
         handler only fills in a linked PDF's page count, which cannot come off
         the event; everything else in the badge is already rendered, so nothing
         is hidden from a keyboard or touch user that CSS hover was not already
         hiding. -->
    {#if !compact}
      <!-- eslint-disable-next-line svelte/a11y-mouse-events-have-key-events -- lazy enrichment of already-rendered text, not an interaction -->
      <!-- Deliberately NOT given a role: this div is not interactive and must
           not announce itself as one. `pointerenter` is a cache warm-up, and
           the badge renders its type and size with or without it, so a user who
           never produces a pointer event only misses the page count. A role
           here would be the accessibility regression.
           The badge is permanent and sits top-left: the license badge owns the
           bottom-right corner of the cover and its hover card would otherwise
           fight with a hover-revealed materials badge in the same spot. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="group relative mb-3" onpointerenter={loadBadgePageCount}>
        <ResourceCover {resource} size="full" aspect="adaptive-card" />
        {#if linkedMaterialsLabel}
          <span
            class="absolute top-2 left-2 badge badge-sm shadow badge-neutral"
            data-testid="linked-materials-badge"
          >
            📎 {linkedMaterialsLabel}
          </span>
        {/if}
      </div>
    {/if}

    <!-- Resource Content -->
    <div class="space-y-2">
      <!-- Title with License Badge -->
      <div class="flex items-start gap-2">
        <h2
          class="line-clamp-2 flex-1 text-xl font-bold text-base-content {compact ? 'text-lg' : ''}"
        >
          {resource.name}
        </h2>
        {#if resource.license}
          <!-- eslint-disable svelte/no-navigation-without-resolve -- external: license URL -->
          <a
            href={isHttpUrl(resource.license.id) ? resource.license.id : undefined}
            target="_blank"
            rel="noopener noreferrer"
            class="badge shrink-0 badge-outline badge-sm"
            title={resource.license.label}
            onclick={(e) => {
              e.stopPropagation();
            }}
          >
            {resource.license.label}
          </a>
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
        {/if}
      </div>

      <!-- Description -->
      {#if resource.description && !compact}
        <MarkdownRenderer
          content={resource.description}
          class="line-clamp-3 text-sm text-base-content/70"
        />
      {/if}

      <!-- Metadata Badges -->
      {#if !compact}
        <div class="flex flex-wrap gap-2">
          <!-- Educational Level -->
          {#if localizedEducationalLevels.length > 0}
            <div class="badge badge-sm badge-secondary">
              {localizedEducationalLevels[0].label}
            </div>
          {/if}

          <!-- Free/Paid Indicator -->
          {#if resource.isFree}
            <div class="badge badge-sm badge-success">{m.amb_resource_free()}</div>
          {/if}

          <!-- Languages -->
          {#each resource.languages.slice(0, 2) as lang (lang)}
            <div class="badge badge-ghost badge-sm">{lang.toUpperCase()}</div>
          {/each}

          <!-- Interactive Badge -->
          {#if isInteractive}
            <div class="badge badge-sm badge-primary">{m.interactive_badge()}</div>
          {/if}
        </div>
      {/if}

      <!-- Subjects/Topics -->
      {#if localizedSubjects.length > 0 && !compact}
        <div class="flex flex-wrap gap-1">
          {#each localizedSubjects.slice(0, 3) as subject (subject.id)}
            <span class="rounded bg-base-200 px-2 py-1 text-xs text-base-content/60">
              {subject.label}{#if subject.fallbackLang}
                ({getLanguageDisplayName(subject.fallbackLang, getLocale())}){/if}
            </span>
          {/each}
          {#if localizedSubjects.length > 3}
            <span class="rounded bg-base-200 px-2 py-1 text-xs text-base-content/60">
              +{localizedSubjects.length - 3} more
            </span>
          {/if}
        </div>
      {/if}

      <!-- Keywords (Tags). The wizard preview shows all of them (a keyword the
           user just added must be visible); feed cards cap at 5 and let
           EventTags render the "+N" overflow instead of silently dropping the rest. -->
      {#if resource.keywords.length > 0 && !compact}
        <div class="flex flex-wrap gap-1">
          <EventTags
            tags={resource.keywords}
            maxDisplay={preview ? undefined : 5}
            size="sm"
            targetRoute="/discover?type=learning"
          />
        </div>
      {/if}

      <!-- Action Button - Only show for external URLs or nostr URIs -->
      {#if shouldShowOpenContentButton}
        <div class="pt-2">
          <button
            class="btn btn-sm btn-primary"
            onclick={(e) => {
              e.stopPropagation();
              openContent();
            }}
          >
            {#if isNostrUri(resource.identifier)}
              <!-- Play/View icon for internal content -->
              <svg
                xmlns="http://www.w3.org/2000/svg"
                class="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"
                />
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              {m.amb_resource_view_content()}
            {:else}
              <!-- External link icon -->
              <svg
                xmlns="http://www.w3.org/2000/svg"
                class="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                />
              </svg>
              {m.amb_resource_open_content()}
            {/if}
          </button>
        </div>
      {/if}

      <!-- Reactions & Comments -->
      {#if !compact && !preview && resource.rawEvent}
        <div
          class="flex items-center gap-2 pt-2"
          role="toolbar"
          tabindex="-1"
          onclick={(e) => e.stopPropagation()}
          onkeydown={(e) => e.stopPropagation()}
        >
          {#if commentCount > 0}
            <span class="flex items-center gap-1 text-sm text-base-content/60">
              <ChatIcon class_="w-4 h-4" title={m.comments_show()} />
              {commentCount}
            </span>
          {/if}
          <ReactionBar event={resource.rawEvent} />
          <BookmarkButton event={resource.rawEvent} />
        </div>
      {/if}

      <!-- Debug Panel -->
      {#if !compact && !preview}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div data-testid="amb-debug-wrapper" onclick={(e) => e.stopPropagation()}>
          <EventDebugPanel event={resource} />
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .amb-card {
    display: flex;
    flex-direction: column;
  }
</style>
