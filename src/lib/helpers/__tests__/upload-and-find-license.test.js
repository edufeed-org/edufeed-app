/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach } from 'vitest';

if (typeof window !== 'undefined' && !window.matchMedia) {
  // @ts-expect-error
  window.matchMedia = () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {}
  });
}

const mocks = vi.hoisted(() => ({
  /** @type {any} */
  existingLicense: null,
  uploadResult: /** @type {any} */ ({
    url: 'https://blossom.example/abc.jpg',
    sha256: 'a'.repeat(64),
    size: 1234,
    type: 'image/jpeg'
  }),
  getActiveBlossomServer: vi.fn(() => 'https://blossom.example')
}));

vi.mock('blossom-client-sdk', () => ({
  BlossomClient: class {
    constructor() {}
    async uploadBlob() {
      return mocks.uploadResult;
    }
  }
}));

vi.mock('$lib/services/blossom-settings-service.js', () => ({
  getActiveBlossomServer: mocks.getActiveBlossomServer,
  getBlossomUploadServers: (/** @type {any} */ pubkey, /** @type {any} */ store) => [
    /** @type {any} */ (mocks.getActiveBlossomServer)(pubkey, store)
  ],
  getPublicBlossomServers: () => ['https://blossom.primal.net'],
  isDefaultBlossomServer: () => false
}));
vi.mock('$app/navigation', () => ({ goto: () => {} }));
const uploadProfileImage = vi.hoisted(() => vi.fn());
vi.mock('$lib/helpers/profile-image-upload.js', () => ({ uploadProfileImage }));
vi.mock('$lib/stores/blossom-eligibility.svelte.js', () => ({
  isBlossomEligible: () => true,
  refreshBlossomEligibility: async () => {}
}));

vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: { add: () => {} },
  pool: {
    request: () => {
      throw new Error('pool.request not expected here');
    }
  }
}));

vi.mock('$lib/helpers/image-license.js', async () => {
  const actual = /** @type {any} */ (await vi.importActual('$lib/helpers/image-license.js'));
  return {
    ...actual,
    findExistingLicense: vi.fn(async () => mocks.existingLicense)
  };
});

const { uploadAndFindLicense } = await import('../upload-and-find-license.js');

const PUB = 'a'.repeat(64);

const signer = {
  getPublicKey: vi.fn(async () => PUB),
  signEvent: vi.fn(async (/** @type {any} */ template) => ({
    ...template,
    id: 'signed-id',
    sig: 'sig'
  }))
};

beforeEach(() => {
  mocks.existingLicense = null;
  mocks.getActiveBlossomServer.mockClear();
  mocks.getActiveBlossomServer.mockReturnValue('https://blossom.example');
  signer.getPublicKey.mockClear();
  signer.signEvent.mockClear();
});

describe('uploadAndFindLicense', () => {
  it('returns the blob descriptor + null when no existing license', async () => {
    const result = await uploadAndFindLicense(/** @type {any} */ (new Blob(['x'])), { signer });
    expect(result.url).toBe('https://blossom.example/abc.jpg');
    expect(result.sha256).toBe('a'.repeat(64));
    expect(result.existingLicense).toBeNull();
  });

  it('returns the existing license when findExistingLicense resolves one', async () => {
    mocks.existingLicense = { id: 'existing', kind: 1063 };
    const result = await uploadAndFindLicense(/** @type {any} */ (new Blob(['x'])), { signer });
    expect(result.existingLicense?.id).toBe('existing');
  });

  it('never signs or publishes', async () => {
    await uploadAndFindLicense(/** @type {any} */ (new Blob(['x'])), { signer });
    expect(signer.signEvent).not.toHaveBeenCalled();
  });

  it('resolves the pubkey via getPublicKey() for blossom server selection', async () => {
    // Signers like applesauce's PrivateKeySigner have no synchronous `.pubkey`,
    // only async getPublicKey(). The helper must resolve it so the user's
    // preferred blossom server (kind 10063) is honored instead of the default.
    await uploadAndFindLicense(/** @type {any} */ (new Blob(['x'])), { signer });
    expect(signer.getPublicKey).toHaveBeenCalled();
    expect(mocks.getActiveBlossomServer).toHaveBeenCalledWith(PUB, expect.anything());
  });
});

describe('uploadAndFindLicense — profile images', () => {
  it('routes through the profile image upload only when asked to', async () => {
    uploadProfileImage.mockResolvedValue({
      blob: {
        url: 'https://blossom.example/p.webp',
        sha256: 'b'.repeat(64),
        size: 5,
        type: 'image/webp'
      },
      serverUrl: 'https://blossom.example'
    });
    const file = new Blob(['x'], { type: 'image/png' });

    await uploadAndFindLicense(file, { signer });
    expect(uploadProfileImage).not.toHaveBeenCalled();

    const result = await uploadAndFindLicense(file, { signer, profileImage: true });
    expect(uploadProfileImage).toHaveBeenCalledWith(file, { signer, userPubkey: PUB });
    expect(result.url).toBe('https://blossom.example/p.webp');
    expect(result.sha256).toBe('b'.repeat(64));
  });
});
