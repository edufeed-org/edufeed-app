import adapter from '@sveltejs/adapter-node';
import { readFileSync } from 'node:fs';
import { resolveAppVersion } from './scripts/app-version.mjs';

const { version: pkgVersion } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8')
);

/** @type {import('@sveltejs/kit').Config} */
const config = {
  kit: {
    // Update detection: the client polls /_app/version.json every 5 minutes
    // and `updated.current` ($app/state) flips once a build with another
    // `name` is deployed — the root layout then offers a reload. The name is
    // `<package version>+<short sha>` (see scripts/app-version.mjs), the same
    // string vite.config.js exposes as __APP_VERSION__.
    version: {
      name: resolveAppVersion({ pkgVersion }),
      pollInterval: 300_000
    },
    adapter: adapter({
      out: 'build',
      precompress: false,
      envPrefix: ''
    }),
    alias: {
      $paraglide: './src/lib/paraglide'
    },
    // Backstop against script injection (stored XSS through event data):
    // only our own files and SvelteKit's nonced inline scripts run, so an
    // injected <script>, inline handler or javascript: URL does not. Scripts
    // only: relays, images and media come from arbitrary hosts by design.
    csp: {
      mode: 'auto',
      directives: {
        // wasm: the secp256k1 verifier and MediaPipe (call backgrounds)
        'script-src': ['self', 'wasm-unsafe-eval'],
        // Svelte's server output puts exactly `this.__e=event` on <img onload/
        // onerror> to keep an event that fires before hydration; allow that one
        // string and no other inline handler.
        'script-src-attr': ['unsafe-hashes', 'sha256-7dQwUgLau1NFCCGjfn9FsYptB6ZtWxJin6VohGIu20I='],
        'worker-src': ['self', 'blob:'],
        'object-src': ['none'],
        'base-uri': ['self']
      }
    }
  }
};

export default config;
