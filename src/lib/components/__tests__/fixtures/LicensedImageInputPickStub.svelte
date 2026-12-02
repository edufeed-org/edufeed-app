<!-- Stands in for LicensedImageInput: one click "picks" a licensed image. -->
<script>
  let { onadd = undefined, urlInput = true } = $props();
  const HASH = 'a'.repeat(64);
  const url = `https://blossom.example/${HASH}.png`;
</script>

<button
  data-testid="stub-pick-image"
  data-url-input={String(urlInput)}
  onclick={() =>
    onadd?.({
      url,
      licenseEvent: {
        kind: 1063,
        tags: [
          ['url', url],
          ['x', HASH],
          ['m', 'image/png']
        ]
      }
    })}>pick</button
>
