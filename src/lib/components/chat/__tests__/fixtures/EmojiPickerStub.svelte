<script>
  let { onSelect } = $props();
</script>

<button data-testid="emoji-picker-stub" onclick={() => onSelect('🔥')}>pick</button>
