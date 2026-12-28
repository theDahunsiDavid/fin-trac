// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import bootstrapHandler from "../../api/bootstrap";
import devicesHandler from "../../api/devices";
import identityKeysHandler from "../../api/identity-keys";
import {
  encodeRecoveryKey,
  generateRecoveryKey,
  rewrapPasswordWrapFromPassword,
  unwrapIdentityKeyPkcs8WithPassword,
  unwrapIdentityKeyPkcs8WithRecovery,
  wrapIdentityWithPassword,
  wrapIdentityWithRecovery,
} from "../../src/services/crypto/identityWraps";
import {
  encodeIdentityPublicKey,
  exportIdentityPrivateKeyPkcs8,
  exportIdentityPublicKeyRaw,
  generateIdentityKeyPair,
  importIdentityPrivateKeyPkcs8,
} from "../../src/services/crypto/identityKey";
import {
  clearKeyStore,
  getIdentityKey,
  storeIdentityKey,
} from "../../src/services/crypto/keyStore";
import type { PasswordWrap, RecoveryWrap } from "../../src/domain/keyMaterial";
import healthHandler from "../../api/health";
import recordsHandlerForRevokedTest from "../../api/records";
import workspacesHandlerForRevokedTest from "../../api/workspaces";
import {
  ITEM4_ENABLED,
  callHandler,
  configureApiEnvironment,
  createUserClient,
  signUpSyntheticUser,
  type LocalConfig,
} from "./helpers";
import { createDataKey, createIdentityUser, makeRecordBody, workspaceMetadata } from "./support";

const describeLocal = ITEM4_ENABLED ? describe : describe.skip;

interface IdentityResponse {
  identityPublicKey: string;
  keyVersion: number;
  revision: number;
  passwordWrap: PasswordWrap;
  recoveryWrap: RecoveryWrap;
}

interface BootstrapResponse {
  workspaces: { workspaceId: string; createdAt: string }[];
  memberships: { workspaceId: string; role: string; status: string }[];
  accounts: { accountId: string; status: string; owned: boolean }[];
  dataKeys: { dataKeyId: string; scope: string; workspaceId: string | null; accountId: string | null; keyVersion: number; status: string }[];
  wrappedDataKeys: { dataKeyId: string; recipientUserId: string; wrap: unknown }[];
  device: { deviceId: string; createdAt: string; lastSeenAt: string };
}

describeLocal("Item 4 Phase 4 identity/device/bootstrap APIs (local Supabase)", () => {
  let config: LocalConfig;

  beforeAll(() => {
    config = configureApiEnvironment();
  });

  it("completes identity bootstrap, password/recovery restore, rewrap, bootstrap metadata, and device lifecycle", async () => {
    const userA = await signUpSyntheticUser(config, "p4a");
    const userB = await signUpSyntheticUser(config, "p4b");
    const runSuffix = randomUUID().slice(0, 8);
    const devA = `dev-a-${runSuffix}`;
    const devA2 = `dev-a2-${runSuffix}`;
    const devA3 = `dev-a3-${runSuffix}`;
    const devA4 = `dev-a4-${runSuffix}`;
    const devOther = `dev-other-${runSuffix}`;
    const devB = `dev-b-${runSuffix}`;

    const pair = await generateIdentityKeyPair();
    const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    const password = "Synthetic-Password-Phase4!";
    const passwordWrap = await wrapIdentityWithPassword(pkcs8, {
      password,
      userId: userA.userId,
      keyVersion: 1,
      iterations: 100_000,
    });
    const recoveryKey = generateRecoveryKey();
    const recoveryKeyEncoded = encodeRecoveryKey(recoveryKey);
    const recoveryWrap = await wrapIdentityWithRecovery(pkcs8, {
      recoveryKey,
      userId: userA.userId,
      keyVersion: 1,
    });

    const unauthenticated = await callHandler(identityKeysHandler, { path: "/api/identity-keys" });
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body).toEqual({ error: { code: "unauthorized" } });

    const badToken = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token: "not.a.jwt",
      deviceId: devA,
    });
    expect(badToken.status).toBe(401);

    const created = await callHandler(identityKeysHandler, {
      method: "POST",
      path: "/api/identity-keys",
      token: userA.accessToken,
      body: {
        identityPublicKey: publicKey,
        keyVersion: 1,
        passwordWrap,
        recoveryWrap,
        deviceId: devA,
      },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      identityPublicKey: publicKey,
      keyVersion: 1,
      revision: 1,
    });

    const duplicate = await callHandler(identityKeysHandler, {
      method: "POST",
      path: "/api/identity-keys",
      token: userA.accessToken,
      body: {
        identityPublicKey: publicKey,
        keyVersion: 1,
        passwordWrap,
        recoveryWrap,
        deviceId: devOther,
      },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({ error: { code: "conflict" } });

    const invalidBootstrapBody = await callHandler(identityKeysHandler, {
      method: "POST",
      path: "/api/identity-keys",
      token: userA.accessToken,
      body: {
        identityPublicKey: publicKey,
        keyVersion: 1,
        passwordWrap: { ...passwordWrap, extra: 1 },
        recoveryWrap,
        deviceId: devOther,
      },
    });
    expect(invalidBootstrapBody.status).toBe(400);
    expect(invalidBootstrapBody.body).toEqual({ error: { code: "invalid-input" } });

    const wrongContentType = await callHandler(identityKeysHandler, {
      method: "POST",
      path: "/api/identity-keys",
      token: userA.accessToken,
      rawBody: JSON.stringify({
        identityPublicKey: publicKey,
        keyVersion: 1,
        passwordWrap,
        recoveryWrap,
        deviceId: devOther,
      }),
      contentType: "text/plain",
    });
    expect(wrongContentType.status).toBe(415);
    expect(wrongContentType.body).toEqual({ error: { code: "unsupported-media-type" } });

    const wrongMethod = await callHandler(identityKeysHandler, {
      method: "PUT",
      path: "/api/identity-keys",
      token: userA.accessToken,
      deviceId: devA,
    });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.body).toEqual({ error: { code: "method-not-allowed" } });

    const missingDevice = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token: userA.accessToken,
    });
    expect(missingDevice.status).toBe(403);
    expect(missingDevice.body).toEqual({ error: { code: "inactive-device" } });

    const got = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token: userA.accessToken,
      deviceId: devA,
    });
    expect(got.status).toBe(200);
    const gotBody = got.body as IdentityResponse;
    expect(gotBody.identityPublicKey).toBe(publicKey);
    expect(gotBody.keyVersion).toBe(1);
    expect(gotBody.revision).toBe(1);
    expect(gotBody.passwordWrap).toEqual(passwordWrap);
    expect(gotBody.recoveryWrap).toEqual(recoveryWrap);

    // Fresh device/key store: password restore path.
    await clearKeyStore();
    const restoredPkcs8 = await unwrapIdentityKeyPkcs8WithPassword(
      gotBody.passwordWrap,
      password,
      { userId: userA.userId, keyVersion: 1 },
    );
    expect(restoredPkcs8).toEqual(pkcs8);
    const restoredPrivate = await importIdentityPrivateKeyPkcs8(restoredPkcs8);
    expect(restoredPrivate.extractable).toBe(false);
    await storeIdentityKey({
      userId: userA.userId,
      publicKey: gotBody.identityPublicKey,
      keyVersion: 1,
      privateKey: restoredPrivate,
    });
    const storedPasswordIdentity = await getIdentityKey(userA.userId);
    expect(storedPasswordIdentity?.privateKey.extractable).toBe(false);

    // Fresh device/key store: independent recovery path.
    await clearKeyStore();
    const recoveredPkcs8 = await unwrapIdentityKeyPkcs8WithRecovery(
      gotBody.recoveryWrap,
      recoveryKeyEncoded,
      { userId: userA.userId, keyVersion: 1 },
    );
    expect(recoveredPkcs8).toEqual(pkcs8);
    const recoveredPrivate = await importIdentityPrivateKeyPkcs8(recoveredPkcs8);
    await storeIdentityKey({
      userId: userA.userId,
      publicKey: gotBody.identityPublicKey,
      keyVersion: 1,
      privateKey: recoveredPrivate,
    });
    expect((await getIdentityKey(userA.userId))?.privateKey.extractable).toBe(false);
    await expect(
      unwrapIdentityKeyPkcs8WithPassword(gotBody.passwordWrap, "wrong password", {
        userId: userA.userId,
        keyVersion: 1,
      }),
    ).rejects.toThrow();
    await expect(
      unwrapIdentityKeyPkcs8WithRecovery(gotBody.recoveryWrap, generateRecoveryKey(), {
        userId: userA.userId,
        keyVersion: 1,
      }),
    ).rejects.toThrow();
    await clearKeyStore();

    // B cannot read A identity; B must register a device before protected routes.
    const registerBDevice = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: userB.accessToken,
      body: { deviceId: devB },
    });
    expect(registerBDevice.status).toBe(201);
    const bIdentity = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token: userB.accessToken,
      deviceId: devB,
    });
    expect(bIdentity.status).toBe(404);
    expect(bIdentity.body).toEqual({ error: { code: "not-found" } });

    // Device registration requires no active header, duplicates conflict.
    const registerA2 = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: userA.accessToken,
      body: { deviceId: devA2 },
    });
    expect(registerA2.status).toBe(201);
    const registerA2Duplicate = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: userA.accessToken,
      body: { deviceId: devA2 },
    });
    expect(registerA2Duplicate.status).toBe(409);

    // Bootstrap metadata is RLS-filtered caller metadata only.
    const bootstrap = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userA.accessToken,
      deviceId: devA,
    });
    expect(bootstrap.status).toBe(200);
    const bootstrapBody = bootstrap.body as BootstrapResponse;
    expect(bootstrapBody.device.deviceId).toBe(devA);
    expect(bootstrapBody.workspaces).toEqual([]);
    expect(bootstrapBody.memberships).toEqual([]);
    expect(bootstrapBody.accounts).toEqual([]);
    expect(bootstrapBody.dataKeys).toEqual([]);
    expect(bootstrapBody.wrappedDataKeys).toEqual([]);
    expect(bootstrap.text).not.toContain("ciphertext");
    expect(bootstrap.text).not.toContain("passwordWrap");
    expect(bootstrapBody).not.toHaveProperty("records");

    const bootstrapB = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userB.accessToken,
      deviceId: devB,
    });
    expect(bootstrapB.status).toBe(200);
    expect((bootstrapB.body as BootstrapResponse).workspaces).toEqual([]);

    const directB = await createUserClient(config, userB.accessToken)
      .from("user_identity_keys")
      .select("user_id");
    expect(directB.error).toBeNull();
    expect(directB.data).toEqual([]);

    // Rewrap password with expected revision and active device.
    const newPassword = "Synthetic-New-Password-Phase4!";
    const newPasswordWrap = await rewrapPasswordWrapFromPassword({
      currentPasswordWrap: gotBody.passwordWrap,
      oldPassword: password,
      newPassword,
      userId: userA.userId,
      keyVersion: 1,
      iterations: 100_000,
    });
    const patchInvalidWrap = await callHandler(identityKeysHandler, {
      method: "PATCH",
      path: "/api/identity-keys",
      token: userA.accessToken,
      deviceId: devA,
      body: { expectedRevision: 1, passwordWrap: { ...newPasswordWrap, extra: 1 } },
    });
    expect(patchInvalidWrap.status).toBe(400);
    expect(patchInvalidWrap.body).toEqual({ error: { code: "invalid-input" } });

    const patchNoDevice = await callHandler(identityKeysHandler, {
      method: "PATCH",
      path: "/api/identity-keys",
      token: userA.accessToken,
      body: { expectedRevision: 1, passwordWrap: newPasswordWrap },
    });
    expect(patchNoDevice.status).toBe(403);
    expect(patchNoDevice.body).toEqual({ error: { code: "inactive-device" } });

    const patched = await callHandler(identityKeysHandler, {
      method: "PATCH",
      path: "/api/identity-keys",
      token: userA.accessToken,
      deviceId: devA,
      body: { expectedRevision: 1, passwordWrap: newPasswordWrap },
    });
    expect(patched.status).toBe(200);
    expect(patched.body).toEqual({ keyVersion: 1, revision: 2 });

    const stalePatch = await callHandler(identityKeysHandler, {
      method: "PATCH",
      path: "/api/identity-keys",
      token: userA.accessToken,
      deviceId: devA,
      body: { expectedRevision: 1, passwordWrap: newPasswordWrap },
    });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body).toEqual({ error: { code: "conflict" } });

    const got2 = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token: userA.accessToken,
      deviceId: devA,
    });
    expect(got2.status).toBe(200);
    const got2Body = got2.body as IdentityResponse;
    expect(got2Body.revision).toBe(2);
    expect(got2Body.identityPublicKey).toBe(publicKey);
    expect(got2Body.recoveryWrap).toEqual(recoveryWrap);
    expect(got2Body.passwordWrap).toEqual(newPasswordWrap);
    expect(
      await unwrapIdentityKeyPkcs8WithPassword(got2Body.passwordWrap, newPassword, {
        userId: userA.userId,
        keyVersion: 1,
      }),
    ).toEqual(pkcs8);
    await expect(
      unwrapIdentityKeyPkcs8WithPassword(got2Body.passwordWrap, password, {
        userId: userA.userId,
        keyVersion: 1,
      }),
    ).rejects.toThrow();
    expect(
      await unwrapIdentityKeyPkcs8WithRecovery(got2Body.recoveryWrap, recoveryKeyEncoded, {
        userId: userA.userId,
        keyVersion: 1,
      }),
    ).toEqual(pkcs8);

    // Device revocation requires active acting header and target ownership.
    const deleteNoHeader = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${devA2}`,
      token: userA.accessToken,
    });
    expect(deleteNoHeader.status).toBe(403);
    expect(deleteNoHeader.body).toEqual({ error: { code: "inactive-device" } });

    const deleteForeignDevice = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${devB}`,
      token: userA.accessToken,
      deviceId: devA,
    });
    expect(deleteForeignDevice.status).toBe(404);

    const deleteInvalidQuery = await callHandler(devicesHandler, {
      method: "DELETE",
      path: "/api/devices?deviceId=",
      token: userA.accessToken,
      deviceId: devA,
    });
    expect(deleteInvalidQuery.status).toBe(400);
    expect(deleteInvalidQuery.body).toEqual({ error: { code: "invalid-input" } });

    const revoked = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${devA2}`,
      token: userA.accessToken,
      deviceId: devA,
    });
    expect(revoked.status).toBe(200);
    expect(revoked.body).toMatchObject({ deviceId: devA2 });
    expect((revoked.body as { revokedAt: string }).revokedAt).toBeTruthy();

    const revokedDeviceGet = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userA.accessToken,
      deviceId: devA2,
    });
    expect(revokedDeviceGet.status).toBe(403);
    expect(revokedDeviceGet.body).toEqual({ error: { code: "inactive-device" } });

    const revokedActingDevice = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${devA}`,
      token: userA.accessToken,
      deviceId: devA2,
    });
    expect(revokedActingDevice.status).toBe(403);
    expect(revokedActingDevice.body).toEqual({ error: { code: "inactive-device" } });

    const replacement = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: userA.accessToken,
      body: { deviceId: devA3 },
    });
    expect(replacement.status).toBe(201);
    const replacementBootstrap = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userA.accessToken,
      deviceId: devA3,
    });
    expect(replacementBootstrap.status).toBe(200);

    // Revoking current/last devices is allowed; the still-valid JWT can
    // register a replacement (metadata/session-adjacent revocation only).
    const revokePriorDevice = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${devA}`,
      token: userA.accessToken,
      deviceId: devA3,
    });
    expect(revokePriorDevice.status).toBe(200);
    const revokeSelfLast = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${devA3}`,
      token: userA.accessToken,
      deviceId: devA3,
    });
    expect(revokeSelfLast.status).toBe(200);
    const noActiveDevice = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userA.accessToken,
      deviceId: devA3,
    });
    expect(noActiveDevice.status).toBe(403);
    const replacementAgain = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: userA.accessToken,
      body: { deviceId: devA4 },
    });
    expect(replacementAgain.status).toBe(201);
    const replacementAgainBootstrap = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userA.accessToken,
      deviceId: devA4,
    });
    expect(replacementAgainBootstrap.status).toBe(200);
  }, 60000);

  it("rejects revoked-device headers across every protected handler", async () => {
    const suffix = randomUUID().slice(0, 8);
    const setup = await createIdentityUser(config, `p4rev-${suffix}`);
    const revokedDevice = `dev-revoked-${suffix}`;
    const registerRevoked = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: setup.user.accessToken,
      body: { deviceId: revokedDevice },
    });
    expect(registerRevoked.status).toBe(201);
    const revoke = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${revokedDevice}`,
      token: setup.user.accessToken,
      deviceId: setup.deviceId,
    });
    expect(revoke.status).toBe(200);

    const ws = `ws-revoked-dev-${suffix}`;
    const key = await createDataKey(setup, "workspace", ws, `key-revoked-dev-${suffix}`);
    const recordBody = await makeRecordBody(
      key.key,
      workspaceMetadata(ws, `rec-revoked-dev-${suffix}`),
      "synthetic",
      `mut-revoked-dev-${suffix}`,
    );
    const protectedCalls = [
      await callHandler(identityKeysHandler, {
        path: "/api/identity-keys",
        token: setup.user.accessToken,
        deviceId: revokedDevice,
      }),
      await callHandler(identityKeysHandler, {
        method: "PATCH",
        path: "/api/identity-keys",
        token: setup.user.accessToken,
        deviceId: revokedDevice,
        body: { expectedRevision: 1, passwordWrap: setup.passwordWrap },
      }),
      await callHandler(bootstrapHandler, {
        path: "/api/bootstrap",
        token: setup.user.accessToken,
        deviceId: revokedDevice,
      }),
      await callHandler(workspacesHandlerForRevokedTest, {
        method: "POST",
        path: "/api/workspaces",
        token: setup.user.accessToken,
        deviceId: revokedDevice,
        body: { workspaceId: ws, workspaceKey: key.bundle },
      }),
      await callHandler(recordsHandlerForRevokedTest, {
        path: `/api/records?scope=workspace&scopeId=${ws}`,
        token: setup.user.accessToken,
        deviceId: revokedDevice,
      }),
      await callHandler(recordsHandlerForRevokedTest, {
        method: "POST",
        path: "/api/records",
        token: setup.user.accessToken,
        deviceId: revokedDevice,
        body: recordBody,
      }),
      await callHandler(devicesHandler, {
        method: "DELETE",
        path: `/api/devices?deviceId=${setup.deviceId}`,
        token: setup.user.accessToken,
        deviceId: revokedDevice,
      }),
    ];
    for (const response of protectedCalls) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: { code: "inactive-device" } });
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    const health = await callHandler(healthHandler, {
      path: "/api/health",
      deviceId: revokedDevice,
    });
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true });
  }, 60000);
});
