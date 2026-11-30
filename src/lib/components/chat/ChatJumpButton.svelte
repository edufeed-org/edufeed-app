<!--
  ChatJumpButton — "jump to latest", shown while the reader is away from the
  bottom. Goes LAST inside the scroller: sticky at its bottom edge, no layout
  height.
-->
<script>
  import * as m from '$lib/paraglide/messages';

  /** @type {{ onclick: () => void }} */
  let { onclick } = $props();
</script>

<div class="sticky bottom-2 z-10 flex h-0 justify-end overflow-visible pr-2">
  <button
    type="button"
    data-testid="chat-jump-to-bottom"
    class="btn btn-circle -translate-y-full shadow-md btn-sm"
    title={m.chat_jump_to_bottom()}
    aria-label={m.chat_jump_to_bottom()}
    {onclick}>↓</button
  >
</div>
