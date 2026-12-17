<script>
  import { onMount } from 'svelte';
  import * as m from '$lib/paraglide/messages';

  // Christmas decoration: snow, a string of lights and an ostrich with a
  // Santa hat that runs across the screen now and then. Decoration only —
  // nothing here takes a click except the one button that hides it.

  const HIDDEN_KEY = 'festive.hidden';
  const BULB_COLORS = ['var(--color-secondary)', 'var(--color-accent)', 'var(--color-primary)'];

  // Fixed pseudo-random spread, so the server and every re-render agree.
  const flakes = Array.from({ length: 30 }, (_, i) => ({
    left: (i * 37) % 100,
    size: 10 + ((i * 7) % 13),
    duration: 9 + ((i * 5) % 10),
    delay: -((i * 13) % 19),
    drift: ((i * 11) % 7) - 3
  }));
  const bulbs = Array.from({ length: 24 }, (_, i) => i);

  let hidden = $state(false);
  let running = $state(false);

  function hide() {
    hidden = true;
    try {
      localStorage.setItem(HIDDEN_KEY, '1');
    } catch {
      // private window: hidden for this page view only
    }
  }

  onMount(() => {
    try {
      hidden = localStorage.getItem(HIDDEN_KEY) === '1';
    } catch {
      // storage blocked: show the decoration
    }
    // First run soon after arriving, then every 30 seconds (a run takes 9).
    const first = setTimeout(() => (running = true), 6_000);
    const again = setInterval(() => (running = true), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  });
</script>

{#if !hidden}
  <div class="festive pointer-events-none fixed inset-0 z-[55] overflow-hidden">
    <div aria-hidden="true">
      {#each flakes as f, i (i)}
        <span
          class="flake"
          style="left:{f.left}%;font-size:{f.size}px;animation-duration:{f.duration}s;animation-delay:{f.delay}s;--drift:{f.drift}vw"
          >❄</span
        >
      {/each}
    </div>

    {#if running}
      <div class="runner" aria-hidden="true" onanimationend={() => (running = false)}>
        <img src="/running_nostr_xmas.webp" alt="" />
      </div>
    {/if}
  </div>

  <!-- In the flow of <main>: the lights hang from its top edge, under the navbar. -->
  <div class="festive pointer-events-none sticky top-0 z-[55] h-0 overflow-visible">
    <div class="lights" aria-hidden="true">
      {#each bulbs as i (i)}
        <span
          class="bulb"
          style="--bulb:{BULB_COLORS[i % BULB_COLORS.length]};animation-delay:{(i % 3) * 0.6}s"
        ></span>
      {/each}
    </div>
    <button
      type="button"
      class="btn pointer-events-auto absolute top-5 right-2 btn-circle btn-ghost btn-xs"
      aria-label={m.festive_hide()}
      title={m.festive_hide()}
      onclick={hide}>✕</button
    >
  </div>
{/if}

<style>
  /* Motion is the whole point of this layer; without it there is nothing to show. */
  @media (prefers-reduced-motion: reduce) {
    .festive {
      display: none;
    }
  }

  .flake {
    position: absolute;
    top: -2rem;
    /* pure white vanishes on the paper cards, so the flakes carry a hint of the primary */
    color: color-mix(in oklab, var(--color-primary) 30%, white);
    text-shadow: 0 0 2px color-mix(in oklab, var(--color-primary) 60%, transparent);
    animation: fall linear infinite;
  }
  @keyframes fall {
    to {
      transform: translate(var(--drift), 105vh) rotate(360deg);
    }
  }

  .lights {
    display: flex;
    justify-content: space-around;
    border-top: 2px solid color-mix(in oklab, var(--color-base-content) 55%, transparent);
  }
  .bulb {
    width: 9px;
    height: 13px;
    margin-top: 2px;
    border-radius: 50% 50% 50% 50% / 40% 40% 60% 60%;
    background: var(--bulb);
    box-shadow: 0 0 10px 2px var(--bulb);
    animation: twinkle 1.8s ease-in-out infinite;
  }
  .bulb:nth-child(even) {
    margin-top: 7px;
  }
  @keyframes twinkle {
    50% {
      opacity: 0.35;
      box-shadow: none;
    }
  }

  .runner {
    position: absolute;
    bottom: 0.5rem;
    left: 0;
    width: 5rem;
    animation: run 9s linear forwards;
  }
  .runner img {
    display: block;
    width: 100%;
  }
  @keyframes run {
    from {
      transform: translateX(-6rem);
    }
    to {
      transform: translateX(100vw);
    }
  }
</style>
