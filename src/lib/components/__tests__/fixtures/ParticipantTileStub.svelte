<script>
  /** Records the identity, isGuest flag, role and pin / full-screen wiring a caller hands ParticipantTile, nothing else. */
  let {
    participant,
    isGuest = false,
    role = null,
    onTogglePin = undefined,
    fullscreen = false,
    onToggleFullscreen = undefined
  } = $props();
</script>

<span
  data-testid="participant-tile-stub"
  data-identity={participant?.identity}
  data-guest={isGuest}
  data-role={role ?? ''}
  data-fullscreen={fullscreen}
></span>
{#if onTogglePin}
  <button data-testid="tile-pin-stub" onclick={onTogglePin}>pin</button>
{/if}
{#if onToggleFullscreen}
  <button data-testid="tile-fullscreen-stub" onclick={onToggleFullscreen}>full screen</button>
{/if}
