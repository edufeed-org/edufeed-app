<!--
  The license badge for an image known only by its SHA-256: looks the kind 1063
  attestation up and renders ImageLicenseOverlay once one is found. Nothing
  while loading or when there is none — most images in posts carry no license,
  and a "no license info" hint on each would be noise.
-->
<script>
  import { useLicenseStatus } from '$lib/stores/image-license.svelte.js';
  import ImageLicenseOverlay from './ImageLicenseOverlay.svelte';

  /** @type {{ hash: string }} */
  let { hash } = $props();
  const getStatus = useLicenseStatus(() => hash);
  const license = $derived(getStatus());
</script>

{#if license.status === 'found'}
  <ImageLicenseOverlay
    licenseEvent={license.event}
    status="found"
    variant="dot"
    position="absolute right-1 bottom-1 bg-base-100/80 backdrop-blur"
  />
{/if}
