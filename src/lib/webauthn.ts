// Biometric unlock: a platform passkey with the WebAuthn PRF extension yields 32 secret bytes after
// Face ID / Touch ID / fingerprint. Those bytes wrap the vault's data key in a device-only key slot.
// There is no server: the signature is never verified, only the PRF output is used.
import { type Bytes, randomBytes, unhex } from './bytes';

export class BiometricError extends Error {
  constructor(public kind: 'unsupported' | 'cancelled' | 'no-prf' | 'failed') {
    super(`biometric ${kind}`);
    this.name = 'BiometricError';
  }
}

type Caps = Record<string, boolean | undefined>;

/** Best-effort capability check used to decide whether to show the "Unlock with biometrics" option at all. */
export async function biometricsAvailable(): Promise<boolean> {
  try {
    if (typeof PublicKeyCredential === 'undefined' || !navigator.credentials) return false;
    const pkc = PublicKeyCredential as unknown as {
      getClientCapabilities?: () => Promise<Caps>;
      isUserVerifyingPlatformAuthenticatorAvailable: () => Promise<boolean>;
    };
    if (pkc.getClientCapabilities) {
      const caps = await pkc.getClientCapabilities();
      if (caps['extension:prf'] === false) return false;
      if (caps.userVerifyingPlatformAuthenticator === false) return false;
    }
    return await pkc.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

function mapError(e: unknown): BiometricError {
  if (e instanceof BiometricError) return e;
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return new BiometricError('cancelled');
  if (name === 'NotSupportedError' || name === 'SecurityError') return new BiometricError('unsupported');
  return new BiometricError('failed');
}

interface PrfResults {
  prf?: { enabled?: boolean; results?: { first?: BufferSource } };
}

function prfBytes(cred: PublicKeyCredential): Bytes | null {
  const first = (cred.getClientExtensionResults() as PrfResults).prf?.results?.first;
  if (!first) return null;
  const view = first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
  return view.length === 32 ? new Uint8Array(view) : null;
}

/** Asks the platform authenticator for the PRF output of an existing credential. Prompts for biometrics. */
export async function getPrfOutput(credentialId: Bytes, prfSalt: Bytes): Promise<Bytes> {
  let cred: Credential | null;
  try {
    cred = await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [{ type: 'public-key', id: credentialId, transports: ['internal'] }],
        userVerification: 'required',
        timeout: 60_000,
        extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
      },
    });
  } catch (e) {
    throw mapError(e);
  }
  const out = cred ? prfBytes(cred as PublicKeyCredential) : null;
  if (!out) throw new BiometricError('no-prf');
  return out;
}

/**
 * Creates the passkey. `vaultId` becomes the WebAuthn user id, so enabling biometrics again for the same vault
 * replaces the old passkey instead of piling up duplicates.
 */
export async function createPrfCredential(vaultId: string): Promise<{ credentialId: Bytes; prfSalt: Bytes; prfOutput: Bytes }> {
  const prfSalt = randomBytes(32);
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge: randomBytes(32),
        rp: { name: 'Connect' }, // rp.id defaults to the page's host
        user: { id: unhex(vaultId.replace(/-/g, '')), name: 'Connect vault', displayName: 'Connect vault' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        attestation: 'none',
        timeout: 60_000,
        extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
  } catch (e) {
    throw mapError(e);
  }
  if (!cred) throw new BiometricError('failed');
  const credentialId = new Uint8Array(cred.rawId);
  const ext = (cred.getClientExtensionResults() as PrfResults).prf;
  if (ext?.enabled === false) throw new BiometricError('no-prf');
  // Apple Passwords and Google Password Manager return the output right away; others only on the next get().
  const prfOutput = prfBytes(cred) ?? (await getPrfOutput(credentialId, prfSalt));
  return { credentialId, prfSalt, prfOutput };
}
