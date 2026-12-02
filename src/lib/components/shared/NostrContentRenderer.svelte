<!--
  NostrContentRenderer - Renders parsed Nostr event content (NAST tree)
  Handles NIP-27 mentions, NIP-30 custom emojis, links, hashtags
-->

<script>
  import { parseEventContent } from '$lib/helpers/nostrContent.js';
  import { parseChatMarkdown } from '$lib/helpers/chatMarkdown.js';
  import {
    getImetaByUrl,
    parseImetaDimensions,
    attachmentDisplayName,
    formatFileSize
  } from '$lib/helpers/media-meta.js';
  import { previewableNostrId, truncateMiddle, splitNostrIds } from '$lib/helpers/link-render.js';
  import { QUOTE_POINTERS, quotePointersOf } from '$lib/helpers/quote-pointers.js';
  import { setContext } from 'svelte';
  import * as m from '$lib/paraglide/messages';
  import NostrIdentifier from './NostrIdentifier.svelte';
  import MediaLightbox from './MediaLightbox.svelte';
  import MediaVideo from './MediaVideo.svelte';
  import ImageWithFallback from './ImageWithFallback.svelte';
  import ImageLicenseByHash from './ImageLicenseByHash.svelte';
  import { sha256FromUrl } from '$lib/helpers/sha256.js';

  /**
   * `markdown` is opt-in and defaults off. Seven of this component's eight
   * render callers are notes, comments, DMs, previews and thread detail —
   * and ThreadDetailView deliberately gives markdown to kind 11 while
   * withholding it from kind 1 and 1111. Only chat bubbles pass it.
   *
   * `hashtagHref` (opt-in) turns hashtags into links: tag name → href. Without
   * it a hashtag stays a coloured span, as in notes.
   * @type {{
   *   event: any,
   *   class?: string,
   *   depth?: number,
   *   markdown?: boolean,
   *   hashtagHref?: (tag: string) => string,
   *   embeds?: boolean
   * }}
   */
  let {
    event,
    class: className = '',
    depth = 0,
    markdown = false,
    hashtagHref = undefined,
    // false = links stay links: no image/video/file/gallery embeds and no
    // event preview cards (profile About boxes).
    embeds = true
  } = $props();

  // The relay hint + author of every note this event quotes (q tags). The
  // inline previews read them: a `note1…` reference names neither, and the
  // author is what lets NotePreview fall back to the author's outboxes.
  const quotePointers = $derived(quotePointersOf(event));
  setContext(QUOTE_POINTERS, () => quotePointers);

  // Use $state + $effect instead of $derived because parseEventContent and
  // getImetaByUrl mutate the event object (symbol-based caching)
  /** @type {any} */
  let tree = $state.raw(null);
  let md = /** @type {{ blocks: any[], nodes: any[] } | null} */ ($state(null));
  /** @type {Map<string, any>} */
  let imeta = $state.raw(new Map());

  $effect(() => {
    tree = event && !markdown ? parseEventContent(event) : null;
    md = event && markdown ? parseChatMarkdown(event) : null;
    imeta = event ? getImetaByUrl(event) : new Map();
  });

  /**
   * Every NAST node in render order. In markdown mode the nodes live inside
   * nested blocks, so the lightbox arithmetic below runs over this flat list
   * and each markdown run carries its `offset` into it — same maths as before,
   * one more level of nesting.
   */
  const flatNodes = $derived(markdown ? (md?.nodes ?? []) : (tree?.children ?? []));

  const imageExts = /\.(jpe?g|png|gif|webp|svg|avif|bmp)(\?.*)?$/i;
  const videoExts = /\.(mp4|webm|mov|ogg)(\?.*)?$/i;

  // Detection reads the extension OR the imeta-declared MIME: chat uploads
  // (ours and Armada's) are content-addressed Blossom URLs that may carry no
  // extension, with the type only in the NIP-92 imeta tag.
  /** @param {string} url */
  function isImageUrl(url) {
    return imageExts.test(url) || Boolean(imetaFor(url)?.type?.startsWith('image/'));
  }

  /** @param {string} url */
  function isVideoUrl(url) {
    return videoExts.test(url) || Boolean(imetaFor(url)?.type?.startsWith('video/'));
  }

  /**
   * A non-media upload (PDF, zip, …) renders as a download file card. Gated on
   * an imeta entry so ordinary pasted links stay plain links; webxdc shares are
   * excluded — their launch card renders via the chat attachments snippet.
   * @param {string} url
   */
  function fileCardFor(url) {
    const meta = imetaFor(url);
    if (!meta || meta.type === 'application/x-webxdc') return undefined;
    return meta;
  }

  /** NIP-92 imeta fields for a media URL, if the event carries them. @param {string} href */
  function imetaFor(href) {
    try {
      return imeta.get(new URL(href).toString());
    } catch {
      return undefined;
    }
  }

  /**
   * SHA-256 to look an image's license attestation up by. Notes only: chat
   * uploads carry no license by design, and a lookup per chat image would be
   * one wasted REQ each.
   * @param {string} href
   */
  function licenseHashFor(href) {
    if (event?.kind !== 1) return null;
    return imetaFor(href)?.sha256 || sha256FromUrl(href);
  }

  // All post images in render order — the lightbox collection
  const allImages = $derived.by(() => {
    /** @type {Array<{ src: string, alt?: string }>} */
    const out = [];
    for (const node of flatNodes) {
      if (node.type === 'link' && isImageUrl(node.href)) {
        out.push({ src: node.href, alt: imetaFor(node.href)?.alt });
      } else if (node.type === 'gallery') {
        for (const link of node.links) out.push({ src: link, alt: imetaFor(link)?.alt });
      }
    }
    return out;
  });

  // Flat node index → index of its first image within allImages (sparse array)
  const imageStartIndex = $derived.by(() => {
    /** @type {number[]} */
    const starts = [];
    let n = 0;
    flatNodes.forEach((/** @type {any} */ node, /** @type {number} */ i) => {
      if (node.type === 'link' && isImageUrl(node.href)) {
        starts[i] = n;
        n += 1;
      } else if (node.type === 'gallery') {
        starts[i] = n;
        n += node.links.length;
      }
    });
    return starts;
  });

  /** @type {{ index: number } | null} */
  let lightbox = $state(null);

  /** @param {MouseEvent} e @param {number} index */
  function openLightbox(e, index) {
    // Don't bubble into click-to-navigate host cards
    e.stopPropagation();
    lightbox = { index };
  }
</script>

<!--
  The NAST node walk, shared by both paths. Plain mode renders the whole tree
  through it once at offset 0; markdown mode renders one call per inline run,
  each with its offset into `flatNodes`, so the lightbox index stays global.
  One walk means one place that can regress, not two.
-->
{#snippet nodeRun(/** @type {any[]} */ nodes, /** @type {number} */ offset)}
  {#each nodes as node, k (k)}
    {@const i = offset + k}
    {#if node.type === 'text'}
      {#each splitNostrIds(node.value) as seg, j (j)}
        {#if 'id' in seg}
          <NostrIdentifier identifier={seg.id} inline={false} {depth} />
        {:else if markdown}
          <!-- Markdown mode drops `whitespace-pre-wrap`, so line breaks are
                 emitted explicitly. Emitting both is what double-spaces lists
                 and fences. -->
          {#each seg.text.split('\n') as line, l (l)}
            {#if l > 0}<br />{/if}{line}
          {/each}
        {:else}
          {seg.text}
        {/if}
      {/each}
    {:else if node.type === 'emoji'}
      <ImageWithFallback
        src={node.url}
        alt=":{node.code}:"
        title=":{node.code}:"
        size="emoji"
        fallbackType="generic"
        class="inline h-5 w-5 align-text-bottom"
      />
    {:else if node.type === 'mention'}
      <NostrIdentifier identifier={node.encoded} inline={true} {depth} />
    {:else if node.type === 'link' && !embeds}
      {#if previewableNostrId(node.href)}
        <NostrIdentifier identifier={previewableNostrId(node.href)} inline={true} {depth} />
      {:else}
        <a
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          class="link link-primary"
          title={node.value}>{truncateMiddle(node.value)}</a
        >
      {/if}
    {:else if node.type === 'gallery' && !embeds}
      {#each node.links as link, j (j)}
        {#if j > 0}<br />{/if}<a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          class="link link-primary"
          title={link}>{truncateMiddle(link)}</a
        >
      {/each}
    {:else if node.type === 'link'}
      {#if isImageUrl(node.href)}
        {@const meta = imetaFor(node.href)}
        {@const dims = parseImetaDimensions(meta)}
        {@const licenseHash = licenseHashFor(node.href)}
        <!-- The badge is a sibling of the button: it is interactive itself.
             flex: the space between the two would be a text line of its own
             under the host's whitespace-pre-wrap. -->
        <div class="relative mt-3 flex w-fit max-w-full">
          <button
            type="button"
            data-testid="media-image"
            aria-label={m.media_image_open()}
            class="block max-w-full cursor-zoom-in p-0 text-left"
            onclick={(e) => openLightbox(e, imageStartIndex[i] ?? 0)}
          >
            <ImageWithFallback
              src={node.href}
              alt={meta?.alt || node.mdAlt || ''}
              loading="lazy"
              width={dims?.width}
              height={dims?.height}
              size="content"
              fallbackType="generic"
              class="block h-auto max-h-[480px] w-auto max-w-full rounded-xl"
            />
          </button>
          {#if licenseHash}
            <ImageLicenseByHash hash={licenseHash} />
          {/if}
        </div>
      {:else if isVideoUrl(node.href)}
        {@const meta = imetaFor(node.href)}
        {@const dims = parseImetaDimensions(meta)}
        <div class="mt-3">
          <MediaVideo
            src={node.href}
            poster={meta?.image || meta?.thumbnail}
            width={dims?.width}
            height={dims?.height}
          />
        </div>
      {:else if previewableNostrId(node.href)}
        <NostrIdentifier identifier={previewableNostrId(node.href)} inline={false} {depth} />
      {:else if fileCardFor(node.href)}
        {@const meta = fileCardFor(node.href)}
        {@const sizeLabel = formatFileSize(meta?.size)}
        <a
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          download
          data-testid="file-attachment-card"
          class="mt-2 flex max-w-xs items-center gap-2 rounded-xl border border-base-300 bg-base-100 px-3 py-2 text-sm text-base-content no-underline"
        >
          <span aria-hidden="true">📎</span>
          <span class="min-w-0">
            <span class="block truncate font-medium">
              {attachmentDisplayName(node.href, meta)}
            </span>
            {#if sizeLabel}
              <span class="block text-xs opacity-60">{sizeLabel}</span>
            {/if}
          </span>
        </a>
      {:else}
        <a
          href={node.href}
          target="_blank"
          rel="noopener noreferrer"
          class="link link-primary"
          title={node.value}>{truncateMiddle(node.value)}</a
        >
      {/if}
    {:else if node.type === 'hashtag'}
      {#if hashtagHref}
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the caller resolves the href -->
        <a href={hashtagHref(node.name)} class="link link-primary no-underline hover:underline"
          >#{node.name}</a
        >
      {:else}
        <span class="text-primary">#{node.name}</span>
      {/if}
    {:else if node.type === 'gallery'}
      {@const start = imageStartIndex[i] ?? 0}
      {@const count = node.links.length}
      <div
        data-testid="media-gallery"
        class="mt-3 grid h-[340px] grid-cols-2 gap-1.5 overflow-hidden rounded-xl {count > 2
          ? 'grid-rows-2'
          : ''}"
      >
        {#each node.links.slice(0, 4) as link, j (j)}
          {@const licenseHash = licenseHashFor(link)}
          <!-- the cell wraps the button so the license badge can sit beside it -->
          <div
            class="relative flex h-full w-full overflow-hidden {count === 3 && j === 0
              ? 'row-span-2'
              : ''}"
          >
            <button
              type="button"
              data-testid="media-gallery-item"
              aria-label={m.media_image_open()}
              class="relative block h-full w-full cursor-zoom-in p-0"
              onclick={(e) => openLightbox(e, start + j)}
            >
              <ImageWithFallback
                src={link}
                alt={imetaFor(link)?.alt || ''}
                loading="lazy"
                size="content"
                fallbackType="generic"
                class="h-full w-full object-cover"
              />
              {#if j === 3 && count > 4}
                <span
                  data-testid="media-gallery-more"
                  class="absolute inset-0 grid place-items-center bg-black/50 text-lg font-semibold text-white"
                  >+{count - 4}</span
                >
              {/if}
            </button>
            {#if licenseHash}
              <ImageLicenseByHash hash={licenseHash} />
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/each}
{/snippet}

<!-- Restricted markdown blocks. Chat only; see the `markdown` prop. -->
{#snippet blockList(/** @type {any[]} */ blocks)}
  {#each blocks as block, i (i)}
    {#if block.type === 'paragraph'}
      <p class="chat-md-p">{@render inlineList(block.children)}</p>
    {:else if block.type === 'code'}
      <pre class="my-1 overflow-x-auto rounded bg-base-300/60 p-2 text-xs text-base-content"><code
          >{block.text}</code
        ></pre>
    {:else if block.type === 'blockquote'}
      <blockquote class="my-1 border-l-2 border-current/30 pl-2 opacity-80">
        {@render blockList(block.children)}
      </blockquote>
    {:else if block.type === 'table'}
      <!-- Wide content scrolls its own container; the bubble never does. -->
      <div class="my-1 overflow-x-auto">
        <table class="table table-zebra table-xs">
          <thead>
            <tr>
              {#each block.header as cell, j (j)}
                <th
                  class={block.align?.[j] === 'right'
                    ? 'text-right'
                    : block.align?.[j] === 'center'
                      ? 'text-center'
                      : ''}>{@render inlineList(cell)}</th
                >
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each block.rows as row, j (j)}
              <tr>
                {#each row as cell, k (k)}
                  <td
                    class={block.align?.[k] === 'right'
                      ? 'text-right'
                      : block.align?.[k] === 'center'
                        ? 'text-center'
                        : ''}>{@render inlineList(cell)}</td
                  >
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if block.type === 'list'}
      {#if block.ordered}
        <ol class="my-1 list-decimal pl-5" start={block.start ?? undefined}>
          {#each block.items as item, j (j)}
            <li>{@render blockList(item.children)}</li>
          {/each}
        </ol>
      {:else}
        <ul class="my-1 list-disc pl-5">
          {#each block.items as item, j (j)}
            <li>{@render blockList(item.children)}</li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/each}
{/snippet}

{#snippet inlineList(/** @type {any[]} */ children)}
  {#each children as child, i (i)}
    {#if child.type === 'nostr'}
      {@render nodeRun(child.nodes, child.offset)}
    {:else if child.type === 'strong'}
      <strong>{@render inlineList(child.children)}</strong>
    {:else if child.type === 'em'}
      <em>{@render inlineList(child.children)}</em>
    {:else if child.type === 'del'}
      <del>{@render inlineList(child.children)}</del>
    {:else if child.type === 'codespan'}
      <code class="rounded bg-base-300/60 px-1 py-0.5 text-xs">{child.text}</code>
    {:else if child.type === 'br'}
      <br />
    {:else if child.type === 'link'}
      <!-- href already filtered by safeHref; this path emits no {@html}, so
           there is no DOMPurify downstream to catch a bad scheme. -->
      <a href={child.href} target="_blank" rel="noopener noreferrer" class="link link-primary"
        >{@render inlineList(child.children)}</a
      >
    {/if}
  {/each}
{/snippet}

<div class="{className} break-words {markdown ? '' : 'whitespace-pre-wrap'}">
  {#if markdown}
    {@render blockList(md?.blocks ?? [])}
  {:else if tree}
    {@render nodeRun(tree.children, 0)}
  {/if}

  {#if lightbox}
    <MediaLightbox
      items={allImages}
      startIndex={lightbox.index}
      onclose={() => (lightbox = null)}
    />
  {/if}
</div>

<style>
  /*
   * Inside a primary chat bubble the background is `--color-primary`, so
   * `.link-primary` / `.text-primary` (also primary) become invisible. Flip
   * them to `primary-content` (the on-primary foreground) for contrast. The
   * same goes for `.text-info`, which @mentions (UserProfilePreview) use: on
   * the teal bubble the light info blue was unreadable (issue 933ba08f).
   */
  :global(.chat-bubble-primary .link-primary),
  :global(.chat-bubble-primary .text-primary),
  :global(.chat-bubble-primary .text-info) {
    color: var(--color-primary-content);
  }

  /*
   * ...but NOT inside embedded preview cards (.nostr-preview-surface), which
   * paint their own opaque base-100 background — there primary-content would
   * be white-on-white, so restore the normal colors.
   */
  :global(.chat-bubble-primary .nostr-preview-surface .link-primary),
  :global(.chat-bubble-primary .nostr-preview-surface .text-primary) {
    color: var(--color-primary);
  }
  :global(.chat-bubble-primary .nostr-preview-surface .text-info) {
    color: var(--color-info);
  }
</style>
