# Item 4 E2EE crypto modules

Pure Web Crypto helpers (no crypto dependency) for identity keys, password/recovery wraps,
ECDH+HKDF data-key wraps, record encryption, and the separate `fintrac-key-material` IndexedDB
key store.

## PBKDF2 calibration (target device)

Password wraps store the exact PBKDF2 iteration count used. Normal validation and wrap/rewrap
creation require **100,000–2,000,000 iterations**; values outside that range are rejected before
PBKDF2 derivation starts. Do not assume a universal work factor within the range: run the
calibration hook on the target browser (e.g. a Pixel-class device) and store/use the returned
count when creating or rewrapping passwords.

**Selected production work factor for this deployment: `1,750,000` iterations** (calibrated for a
~250 ms target within the bounds; see `browser/README.md` for the calibration procedure). Each
password wrap stores its own exact KDF metadata, so existing wraps keep using the parameters they
were created with across recalibration as long as their stored iteration counts are within
`100,000..2,000,000`. Device-specific calibration reports and secrets are not committed.

```ts
import { calibratePbkdf2Iterations } from "./identityWraps";

const iterations = await calibratePbkdf2Iterations({ targetMs: 250 });
// pass `iterations` to wrapIdentityWithPassword() / rewrapPasswordWrap*()
```

Target latency: ~250 ms. Calibration probes may use low explicit options in unit tests, but
password-wrap validation/creation and integration flows enforce the production bounds.

## Guarantees and limits

- Identity private keys and data keys are imported/restored as nonextractable `CryptoKey`s and
  stored only in the separate `fintrac-key-material` IndexedDB database (never `FinTracDB`, legacy
  backup, local/session storage, or logs). The key store validates identity keys are ECDH/P-256/
  private/`deriveBits` and data keys are AES-GCM/256-bit with encrypt/decrypt usages on both store
  and read. Item 4 keeps one identity key version per user: storing a different key version or
  public key for the same user is rejected (`identity-key-version-conflict`).
- `createIdentityKeyMaterial()`, `restoreIdentityPrivateKeyWithPassword()`,
  `restoreIdentityPrivateKeyWithRecovery()`, `createDataKeyForOwner()`, and
  `unwrapDataKeyForOwner()` clear temporary PKCS#8/raw data-key/recovery-key byte copies in
  `finally` blocks. Lower-level raw-byte helpers (`unwrapIdentityKeyPkcs8With*`,
  `generateDataKeyRaw()`) return sensitive raw bytes and require the caller to zeroize them;
  `wrapDataKeyForOwner()` returns a ciphertext wrap object, not raw key bytes, but consumes
  caller-supplied raw data-key bytes that the caller must still zeroize. Prefer the combined
  helpers (for example `createDataKeyForOwner()`) in normal flows.
- Zeroization is best-effort: JavaScript GC and engine copying prevent hard memory-erasure
  guarantees.
- Loss of both the password and the recovery key is unrecoverable by design.
