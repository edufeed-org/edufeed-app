<!--
  CallTimerDialog — a host or co-host times a phase of the meeting
  (groups/call-timer.js): minutes, an optional phase name, start; while one
  runs, stop it or start the next over it.
-->
<script>
  import { TIMER_LABEL_MAX, TIMER_MAX_MS } from '$lib/groups/call-timer.js';
  import * as m from '$lib/paraglide/messages';

  /**
   * @type {{
   *   running: boolean,
   *   onStart: (seconds: number, label: string) => void,
   *   onStop: () => void,
   *   onClose: () => void
   * }}
   */
  let { running, onStart, onStop, onClose } = $props();

  const PRESETS = [1, 2, 5, 10, 15];
  const MAX_MINUTES = TIMER_MAX_MS / 60_000;
  let minutes = $state(5);
  let label = $state('');
  // Focus by hand: Escape and Enter must work from the first moment, also
  // when the dialog was opened from the pill.
  /** @type {HTMLInputElement | undefined} */
  let minutesEl = $state(undefined);
  $effect(() => {
    minutesEl?.focus();
  });
  const valid = $derived(Number.isFinite(minutes) && minutes >= 1 && minutes <= MAX_MINUTES);

  /** @param {SubmitEvent} e */
  function submit(e) {
    e.preventDefault();
    if (!valid) return;
    onStart(Math.round(minutes * 60), label);
    onClose();
  }
</script>

<div
  class="modal-open modal"
  role="dialog"
  aria-modal="true"
  aria-labelledby="call-timer-title"
  tabindex="-1"
  data-testid="call-timer-dialog"
  onkeydown={(e) => e.key === 'Escape' && onClose()}
>
  <form class="modal-box flex max-w-sm flex-col gap-3" onsubmit={submit}>
    <h3 id="call-timer-title" class="font-bold">{m.groups_call_timer_title()}</h3>
    <p class="text-sm text-base-content/70">{m.groups_call_timer_hint()}</p>

    <div class="flex flex-wrap gap-2">
      {#each PRESETS as n (n)}
        <button
          type="button"
          class="btn btn-sm {minutes === n ? 'btn-primary' : 'btn-outline'}"
          aria-pressed={minutes === n}
          onclick={() => (minutes = n)}
          data-testid="call-timer-preset-{n}"
        >
          {m.groups_call_timer_preset({ n })}
        </button>
      {/each}
    </div>

    <label class="flex flex-col gap-2 text-sm">
      {m.groups_call_timer_minutes()}
      <input
        type="number"
        class="input w-full"
        min="1"
        max={MAX_MINUTES}
        step="1"
        required
        bind:this={minutesEl}
        bind:value={minutes}
        data-testid="call-timer-minutes"
      />
    </label>

    <label class="flex flex-col gap-2 text-sm">
      {m.groups_call_timer_label()}
      <input
        type="text"
        class="input w-full"
        maxlength={TIMER_LABEL_MAX}
        placeholder={m.groups_call_timer_label_placeholder()}
        bind:value={label}
        data-testid="call-timer-label"
      />
    </label>

    <div class="modal-action mt-1">
      <button type="button" class="btn btn-ghost" onclick={onClose}>{m.common_cancel()}</button>
      {#if running}
        <button
          type="button"
          class="btn btn-outline"
          onclick={() => {
            onStop();
            onClose();
          }}
          data-testid="call-timer-stop"
        >
          {m.groups_call_timer_stop()}
        </button>
      {/if}
      <button
        type="submit"
        class="btn btn-primary"
        disabled={!valid}
        data-testid="call-timer-start"
      >
        {m.groups_call_timer_start()}
      </button>
    </div>
  </form>
</div>
