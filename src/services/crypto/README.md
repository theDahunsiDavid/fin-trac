# Item 4 E2EE crypto modules

Pure Web Crypto helpers (no crypto dependency) for identity keys, password/recovery wraps,
ECDH+HKDF data-key wraps, record encryption, and the separate `fintrac-key-material` IndexedDB
key store.

## PBKDF2 calibration (target device)

Password wraps store the exact PBKDF2 iteration count used, and validation accepts the declared
parameters. Do not assume a universal work factor: run the calibration hook on the target browser
(e.g. a Pixel-class device) and store/use the returned count when creating or rewrapping passwords.

```ts
import { calibratePbkdf2Iterations } from "./identityWraps";

const iterations = await calibratePbkdf2Iterations({ targetMs: 250 });
// pass `iterations` to wrapIdentityWithPassword() / rewrapPasswordWrap*()
```

Target latency: ~250 ms. Unit tests use low iteration fixtures (e.g. 1000) only to keep the suite
fast; production wraps must use a calibrated count.

## Guarantees and limits

- Identity private keys and data keys are imported/restored as nonextractable `CryptoKey`s and
  stored only in the separate `fintrac-key-material` IndexedDB database (never `FinTracDB`, legacy
  backup, local/session storage, or logs).
- Temporary byte arrays are zeroized best-effort after use; JavaScript GC prevents hard memory
  erasure guarantees.
- Loss of both the password and the recovery key is unrecoverable by design.
