<!--
  ScreenShareTile — one screen share on the call stage: the video, who is
  sharing, and pin / full-screen / stop controls. Full screen is the stage's
  to do (the dock must stay): the tile shows the state and asks.
-->
<script>
  import { PinIcon, ExpandIcon, CollapseIcon } from '$lib/components/icons';
  import * as m from '$lib/paraglide/messages';

  /**
   * @type {{
   *   track: import('livekit-client').Track,
   *   label: string,
   *   isLocal?: boolean,
   *   pinned?: boolean,
   *   onTogglePin?: () => void,
   *   onStop?: () => void,
   *   fullscreen?: boolean,
   *   onToggleFullscreen?: () => void,
   *   compact?: boolean
   * }}
   */
  let {
    track,
    label,
    isLocal = false,
    pinned = false,
    onTogglePin = undefined,
    onStop = undefined,
    fullscreen: isFullscreen = false,
    onToggleFullscreen = undefined,
    compact = false
  } = $props();

  /** @type {HTMLVideoElement | undefined} */
  let videoEl = $state(undefined);

  $effect(() => {
    const el = videoEl;
    const t = track;
    if (!el || !t) return;
    t.attach(el);
    return () => t.detach(el);
  });
</script>

<div
  class="group/share relative h-full w-full overflow-hidden rounded-lg bg-black"
  data-testid="call-screen-share"
>
  <video bind:this={videoEl} autoplay playsinline muted class="h-full w-full object-contain"
  ></video>
  <div
    class="absolute right-0 bottom-0 left-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/60 to-transparent px-2 py-1"
  >
    <span class="truncate text-xs text-white">{label}</span>
    <!-- In the strip (compact) only the pin stays: a share parked there can
      be brought back big; full screen and stop belong to the big tile. -->
    {#if onTogglePin || !compact}
      <div class="flex shrink-0 items-center gap-1">
        {#if onTogglePin}
          <button
            class="btn btn-circle text-white btn-ghost btn-xs"
            class:text-primary={pinned}
            aria-label={pinned ? m.groups_call_unpin() : m.groups_call_pin()}
            title={pinned ? m.groups_call_unpin() : m.groups_call_pin()}
            onclick={onTogglePin}
          >
            <PinIcon class_="h-3.5 w-3.5" title="" />
          </button>
        {/if}
        {#if !compact && onToggleFullscreen}
          <button
            class="btn btn-circle text-white btn-ghost btn-xs"
            aria-label={isFullscreen ? m.groups_call_exit_fullscreen() : m.groups_call_fullscreen()}
            title={isFullscreen ? m.groups_call_exit_fullscreen() : m.groups_call_fullscreen()}
            onclick={onToggleFullscreen}
          >
            {#if isFullscreen}
              <CollapseIcon class_="h-3.5 w-3.5" title="" />
            {:else}
              <ExpandIcon class_="h-3.5 w-3.5" title="" />
            {/if}
          </button>
        {/if}
        {#if !compact}
          {#if isLocal && onStop}
            <button class="btn btn-sm btn-error" onclick={onStop}>
              {m.groups_call_screen_share_stop()}
            </button>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
</div>
