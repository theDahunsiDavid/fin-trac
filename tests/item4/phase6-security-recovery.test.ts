// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import bootstrapHandler from "../../api/bootstrap";
import devicesHandler from "../../api/devices";
import identityKeysHandler from "../../api/identity-keys";
import type { EncryptedRecordEnvelope } from "../../src/domain/envelope";
import { encodeBase64Url } from "../../src/services/crypto/base64url";
import {
  generateRecoveryKey,
  rewrapPasswordWrapFromPassword,
  unwrapIdentityKeyPkcs8WithPassword,
  unwrapIdentityKeyPkcs8WithRecovery,
} from "../../src/services/crypto/identityWraps";
import { importIdentityPrivateKeyPkcs8 } from "../../src/services/crypto/identityKey";
import {
  clearKeyStore,
  getDataKey,
  getIdentityKey,
  storeDataKey,
  storeIdentityKey,
} from "../../src/services/crypto/keyStore";
import { decryptRecordPayload } from "../../src/services/crypto/recordCrypto";
import {
  ITEM4_ENABLED,
  callHandler,
  configureApiEnvironment,
  createUserClient,
  psqlLocal,
  signInSyntheticUser,
  type LocalConfig,
} from "./helpers";
import {
  accountMetadata,
  appendRecordBody,
  createIdentityUser,
  createWorkspace,
  fetchBootstrap,
  listRecordPage,
  makeRecordBody,
  readAllKeyMaterialRecords,
  unwrapBootstrapDataKey,
  workspaceMetadata,
  type IdentityUser,
  type ListResponse,
} from "./support";

const describeLocal = ITEM4_ENABLED ? describe : describe.skip;

function withFreshSession(
  owner: IdentityUser,
  accessToken: string,
  deviceId: string,
  privateKey: CryptoKey = owner.privateKey,
): IdentityUser {
  return {
    ...owner,
    user: { ...owner.user, accessToken },
    deviceId,
    privateKey,
  };
}

async function registerFreshDevice(
  token: string,
  deviceId: string,
): Promise<void> {
  const response = await callHandler(devicesHandler, {
    method: "POST",
    path: "/api/devices",
    token,
    body: { deviceId },
  });
  expect(response.status).toBe(201);
}

async function getIdentity(
  token: string,
  deviceId: string,
): Promise<{ identityPublicKey: string; keyVersion: number; revision: number; passwordWrap: unknown; recoveryWrap: unknown }> {
  const response = await callHandler(identityKeysHandler, {
    path: "/api/identity-keys",
    token,
    deviceId,
  });
  expect(response.status).toBe(200);
  return response.body as { identityPublicKey: string; keyVersion: number; revision: number; passwordWrap: unknown; recoveryWrap: unknown };
}

function recordFingerprint(records: EncryptedRecordEnvelope[]): string {
  return JSON.stringify(
    records.map((record) => ({
      recordId: record.recordId,
      recordKind: record.recordKind,
      keyScope: record.keyScope,
      workspaceId: record.workspaceId ?? null,
      accountId: record.accountId ?? null,
      crypto: record.crypto,
      sync: record.sync,
      ack: record.ack,
    })),
  );
}

async function assertNoPlaintextKeyMaterialPersisted(
  owner: IdentityUser,
  sensitiveStrings: string[],
): Promise<void> {
  const records = await readAllKeyMaterialRecords();
  for (const record of records) {
    for (const value of Object.values(record)) {
      if (
        typeof value === "object" &&
        value !== null &&
        "extractable" in value &&
        typeof (value as { extractable?: unknown }).extractable === "boolean"
      ) {
        expect((value as { extractable: boolean }).extractable).toBe(false);
      }
    }
  }
  const serialized = JSON.stringify(records, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
  for (const secret of sensitiveStrings) {
    expect(serialized).not.toContain(secret);
  }
  expect(serialized).not.toContain(owner.password);
  expect(serialized).not.toContain(owner.recoveryKeyEncoded);
  expect(serialized).not.toContain(encodeBase64Url(owner.pkcs8));
  if (typeof localStorage !== "undefined") {
    expect(localStorage.length).toBe(0);
  }
  if (typeof sessionStorage !== "undefined") {
    expect(sessionStorage.length).toBe(0);
  }
}

describeLocal("Item 4 Phase 6 security and fresh-device recovery (local Supabase)", () => {
  let config: LocalConfig;

  beforeAll(() => {
    config = configureApiEnvironment();
  });

  it("Scenario A: two-user isolation, read-only account share into active workspace, and share/membership revocation", async () => {
    const suffix = randomUUID().slice(0, 8);
    const userA = await createIdentityUser(config, `p6a-${suffix}`);
    const userB = await createIdentityUser(config, `p6b-${suffix}`);
    const wsA = `ws-a-${suffix}`;
    const acctA = `acct-a-${suffix}`;
    const wsB = `ws-b-${suffix}`;

    const keysA = await createWorkspace(userA, {
      workspaceId: wsA,
      accountId: acctA,
      dataKeyIdPrefix: `p6a-${suffix}`,
    });
    expect(keysA.accountKey).not.toBeNull();
    await createWorkspace(userB, {
      workspaceId: wsB,
      accountId: null,
      dataKeyIdPrefix: `p6b-${suffix}`,
    });

    const recW = `rec-w-${suffix}`;
    const recA = `rec-a-${suffix}`;
    const plaintextW = `synthetic workspace ${suffix}`;
    const plaintextA = `synthetic ledger entry ${suffix}`;
    const appendW = await appendRecordBody(
      userA,
      await makeRecordBody(keysA.workspaceKey.key, workspaceMetadata(wsA, recW), plaintextW, `mut-w-${suffix}`),
    );
    expect(appendW.status).toBe(201);
    const appendA = await appendRecordBody(
      userA,
      await makeRecordBody(keysA.accountKey!.key, accountMetadata(acctA, recA), plaintextA, `mut-a-${suffix}`),
    );
    expect(appendA.status).toBe(201);

    // A can decrypt both records using wraps fetched from bootstrap metadata.
    const listAWorkspace = await listRecordPage(userA, "workspace", wsA);
    expect(listAWorkspace.status).toBe(200);
    const workspaceRecords = (listAWorkspace.body as ListResponse).records;
    expect(workspaceRecords.map((record) => record.recordId)).toContain(recW);
    const keyWorkspace = await unwrapBootstrapDataKey(
      userA,
      keysA.workspaceKey.dataKeyId,
      "workspace",
      wsA,
    );
    expect(new TextDecoder().decode(await decryptRecordPayload(keyWorkspace, workspaceRecords.find((record) => record.recordId === recW)))).toBe(plaintextW);

    const listAAccount = await listRecordPage(userA, "account", acctA);
    expect(listAAccount.status).toBe(200);
    const accountRecords = (listAAccount.body as ListResponse).records;
    expect(accountRecords.map((record) => record.recordId)).toContain(recA);
    const keyAccount = await unwrapBootstrapDataKey(
      userA,
      keysA.accountKey!.dataKeyId,
      "account",
      acctA,
    );
    expect(new TextDecoder().decode(await decryptRecordPayload(keyAccount, accountRecords.find((record) => record.recordId === recA)))).toBe(plaintextA);

    // B cannot discover/read/write A data through the API.
    expect((await listRecordPage(userB, "workspace", wsA)).status).toBe(404);
    expect((await listRecordPage(userB, "account", acctA)).status).toBe(404);
    const bWriteWorkspace = await appendRecordBody(
      userB,
      await makeRecordBody(keysA.workspaceKey.key, workspaceMetadata(wsA, `rec-b-w-${suffix}`), "forbidden", `mut-b-w-${suffix}`),
    );
    expect(bWriteWorkspace.status).toBe(404);
    const bWriteAccount = await appendRecordBody(
      userB,
      await makeRecordBody(keysA.accountKey!.key, accountMetadata(acctA, `rec-b-a-${suffix}`), "forbidden", `mut-b-a-${suffix}`),
    );
    expect(bWriteAccount.status).toBe(404);

    const bBootstrapBefore = await fetchBootstrap(userB);
    expect(bBootstrapBefore.workspaces.map((row) => row.workspaceId)).toEqual([wsB]);
    expect(bBootstrapBefore.accounts).toEqual([]);
    expect(bBootstrapBefore.dataKeys.some((row) => row.dataKeyId === keysA.workspaceKey.dataKeyId || row.dataKeyId === keysA.accountKey!.dataKeyId)).toBe(false);
    expect(bBootstrapBefore.wrappedDataKeys.some((row) => row.dataKeyId === keysA.workspaceKey.dataKeyId || row.dataKeyId === keysA.accountKey!.dataKeyId)).toBe(false);

    const clientB = createUserClient(config, userB.user.accessToken);
    for (const [table, column, value] of [
      ["workspaces", "id", wsA],
      ["encrypted_records", "record_id", recW],
      ["financial_accounts", "id", acctA],
      ["data_keys", "id", keysA.workspaceKey.dataKeyId],
      ["data_keys", "id", keysA.accountKey!.dataKeyId],
      ["wrapped_data_keys", "data_key_id", keysA.accountKey!.dataKeyId],
      ["sync_cursors", "scope_id", wsA],
      ["account_shares", "account_id", acctA],
    ] as const) {
      const result = await clientB.from(table).select("*").eq(column, value);
      expect(result.error).toBeNull();
      expect(result.data ?? []).toEqual([]);
    }
    const directWrite = await clientB.from("encrypted_records").insert({ record_id: `direct-${suffix}` });
    expect(directWrite.error?.code).toBe("42501");

    // Active account share into B's active workspace grants read-only access to A's account records.
    psqlLocal(`
      insert into public.account_shares (account_id, workspace_id, shared_by_user_id, status)
      values ('${acctA}', '${wsB}', '${userA.user.userId}', 'active');
    `);
    const bSharedList = await listRecordPage(userB, "account", acctA);
    expect(bSharedList.status).toBe(200);
    const bSharedRecords = (bSharedList.body as ListResponse).records;
    expect(bSharedRecords.map((record) => record.recordId)).toContain(recA);
    expect(bSharedRecords.every((record) => record.workspaceId === undefined && record.accountId === acctA)).toBe(true);
    const bBootstrapShared = await fetchBootstrap(userB);
    expect(bBootstrapShared.accounts).toEqual([
      expect.objectContaining({ accountId: acctA, owned: false, status: "active" }),
    ]);
    // No recipient wrap for B -> B cannot derive A's account data key.
    expect(bBootstrapShared.wrappedDataKeys.some((row) => row.dataKeyId === keysA.accountKey!.dataKeyId)).toBe(false);

    expect((await listRecordPage(userB, "workspace", wsA)).status).toBe(404);
    const bShareWrite = await appendRecordBody(
      userB,
      await makeRecordBody(keysA.accountKey!.key, accountMetadata(acctA, `rec-b-share-${suffix}`), "forbidden", `mut-b-share-${suffix}`),
    );
    expect(bShareWrite.status).toBe(403);
    expect(bShareWrite.body).toEqual({ error: { code: "forbidden" } });

    const directSharedRead = await clientB
      .from("encrypted_records")
      .select("record_id")
      .eq("scope", "account")
      .eq("scope_id", acctA);
    expect(directSharedRead.error).toBeNull();
    expect((directSharedRead.data ?? []).some((row) => row.record_id === recA)).toBe(true);

    // Revoking B's membership removes derived access; restoring it restores access.
    psqlLocal(`
      update public.workspace_memberships set status = 'revoked', revoked_at = now()
      where workspace_id = '${wsB}' and user_id = '${userB.user.userId}';
    `);
    expect((await listRecordPage(userB, "account", acctA)).status).toBe(404);
    const bBootstrapNoMembership = await fetchBootstrap(userB);
    expect(bBootstrapNoMembership.accounts).toEqual([]);
    const directNoMembership = await clientB
      .from("encrypted_records")
      .select("record_id")
      .eq("scope", "account")
      .eq("scope_id", acctA);
    expect(directNoMembership.data ?? []).toEqual([]);

    psqlLocal(`
      update public.workspace_memberships set status = 'active', revoked_at = null
      where workspace_id = '${wsB}' and user_id = '${userB.user.userId}';
    `);
    expect((await listRecordPage(userB, "account", acctA)).status).toBe(200);

    // Revoking the share removes access entirely.
    psqlLocal(`
      update public.account_shares set status = 'revoked', revoked_at = now()
      where account_id = '${acctA}' and workspace_id = '${wsB}';
    `);
    expect((await listRecordPage(userB, "account", acctA)).status).toBe(404);
    expect((await listRecordPage(userB, "workspace", wsA)).status).toBe(404);
    const directAfterRevoke = await clientB
      .from("encrypted_records")
      .select("record_id")
      .eq("scope", "account")
      .eq("scope_id", acctA);
    expect(directAfterRevoke.data ?? []).toEqual([]);

    // A retains access and can still decrypt.
    const listAAfter = await listRecordPage(userA, "account", acctA);
    expect(listAAfter.status).toBe(200);
    expect(new TextDecoder().decode(await decryptRecordPayload(keyAccount, (listAAfter.body as ListResponse).records.find((record) => record.recordId === recA)))).toBe(plaintextA);
  }, 120000);

  it("Scenario B: fresh-device password and recovery restore, rewrap, device revocation, and no persisted secrets", async () => {
    const suffix = randomUUID().slice(0, 8);
    const userA = await createIdentityUser(config, `p6b-${suffix}`);
    const wsA = `ws-b-${suffix}`;
    const acctA = `acct-b-${suffix}`;
    const keysA = await createWorkspace(userA, {
      workspaceId: wsA,
      accountId: acctA,
      dataKeyIdPrefix: `p6b-${suffix}`,
    });
    const recW = `rec-w-${suffix}`;
    const recA = `rec-a-${suffix}`;
    const plaintextW = `device recovery workspace ${suffix}`;
    const plaintextA = `device recovery ledger ${suffix}`;
    expect((await appendRecordBody(
      userA,
      await makeRecordBody(keysA.workspaceKey.key, workspaceMetadata(wsA, recW), plaintextW, `mut-w-${suffix}`),
    )).status).toBe(201);
    expect((await appendRecordBody(
      userA,
      await makeRecordBody(keysA.accountKey!.key, accountMetadata(acctA, recA), plaintextA, `mut-a-${suffix}`),
    )).status).toBe(201);
    const baselineWorkspace = (await listRecordPage(userA, "workspace", wsA)).body as ListResponse;
    const baselineAccount = (await listRecordPage(userA, "account", acctA)).body as ListResponse;

    await clearKeyStore();

    // Fresh device #1: fresh login/session, new device registered without active header, password recovery.
    const passwordToken = await signInSyntheticUser(config, userA.user.email, userA.user.password);
    const passwordDevice = `dev-fresh-pw-${suffix}`;
    await registerFreshDevice(passwordToken, passwordDevice);
    const identityPassword = await getIdentity(passwordToken, passwordDevice);
    expect(identityPassword.identityPublicKey).toBe(userA.publicKey);
    expect(identityPassword.revision).toBe(1);
    const restoredPkcs8Password = await unwrapIdentityKeyPkcs8WithPassword(
      identityPassword.passwordWrap,
      userA.password,
      { userId: userA.user.userId, keyVersion: 1 },
    );
    expect(restoredPkcs8Password).toEqual(userA.pkcs8);
    const restoredPrivatePassword = await importIdentityPrivateKeyPkcs8(restoredPkcs8Password);
    expect(restoredPrivatePassword.extractable).toBe(false);
    await storeIdentityKey({
      userId: userA.user.userId,
      publicKey: identityPassword.identityPublicKey,
      keyVersion: 1,
      privateKey: restoredPrivatePassword,
    });
    const storedIdentityPassword = await getIdentityKey(userA.user.userId);
    expect(storedIdentityPassword?.privateKey.extractable).toBe(false);

    const passwordOwner = withFreshSession(userA, passwordToken, passwordDevice, restoredPrivatePassword);
    const passwordWorkspaceKey = await unwrapBootstrapDataKey(passwordOwner, keysA.workspaceKey.dataKeyId, "workspace", wsA);
    const passwordAccountKey = await unwrapBootstrapDataKey(passwordOwner, keysA.accountKey!.dataKeyId, "account", acctA);
    await storeDataKey({
      scope: "workspace",
      routeId: wsA,
      dataKeyId: keysA.workspaceKey.dataKeyId,
      keyVersion: 1,
      key: passwordWorkspaceKey,
    });
    await storeDataKey({
      scope: "account",
      routeId: acctA,
      dataKeyId: keysA.accountKey!.dataKeyId,
      keyVersion: 1,
      key: passwordAccountKey,
    });
    const storedWorkspaceKey = await getDataKey("workspace", wsA, keysA.workspaceKey.dataKeyId, 1);
    expect(storedWorkspaceKey?.key.extractable).toBe(false);

    const passwordWorkspaceList = await listRecordPage(passwordOwner, "workspace", wsA);
    expect(passwordWorkspaceList.status).toBe(200);
    expect(recordFingerprint((passwordWorkspaceList.body as ListResponse).records)).toBe(recordFingerprint(baselineWorkspace.records));
    const passwordAccountList = await listRecordPage(passwordOwner, "account", acctA);
    expect(passwordAccountList.status).toBe(200);
    expect(recordFingerprint((passwordAccountList.body as ListResponse).records)).toBe(recordFingerprint(baselineAccount.records));
    expect(new TextDecoder().decode(
      await decryptRecordPayload(
        storedWorkspaceKey!.key,
        (passwordWorkspaceList.body as ListResponse).records.find((record) => record.recordId === recW),
      ),
    )).toBe(plaintextW);
    expect(new TextDecoder().decode(
      await decryptRecordPayload(
        passwordAccountKey,
        (passwordAccountList.body as ListResponse).records.find((record) => record.recordId === recA),
      ),
    )).toBe(plaintextA);

    // Fresh device #2: independent recovery-key restore with an empty key store.
    await clearKeyStore();
    const recoveryToken = await signInSyntheticUser(config, userA.user.email, userA.user.password);
    const recoveryDevice = `dev-fresh-rec-${suffix}`;
    await registerFreshDevice(recoveryToken, recoveryDevice);
    const identityRecovery = await getIdentity(recoveryToken, recoveryDevice);
    const restoredPkcs8Recovery = await unwrapIdentityKeyPkcs8WithRecovery(
      identityRecovery.recoveryWrap,
      userA.recoveryKeyEncoded,
      { userId: userA.user.userId, keyVersion: 1 },
    );
    expect(restoredPkcs8Recovery).toEqual(userA.pkcs8);
    const restoredPrivateRecovery = await importIdentityPrivateKeyPkcs8(restoredPkcs8Recovery);
    expect(restoredPrivateRecovery.extractable).toBe(false);
    await storeIdentityKey({
      userId: userA.user.userId,
      publicKey: identityRecovery.identityPublicKey,
      keyVersion: 1,
      privateKey: restoredPrivateRecovery,
    });
    const recoveryOwner = withFreshSession(userA, recoveryToken, recoveryDevice, restoredPrivateRecovery);
    const recoveryWorkspaceKey = await unwrapBootstrapDataKey(recoveryOwner, keysA.workspaceKey.dataKeyId, "workspace", wsA);
    const recoveryAccountKey = await unwrapBootstrapDataKey(recoveryOwner, keysA.accountKey!.dataKeyId, "account", acctA);
    await storeDataKey({
      scope: "workspace",
      routeId: wsA,
      dataKeyId: keysA.workspaceKey.dataKeyId,
      keyVersion: 1,
      key: recoveryWorkspaceKey,
    });
    await storeDataKey({
      scope: "account",
      routeId: acctA,
      dataKeyId: keysA.accountKey!.dataKeyId,
      keyVersion: 1,
      key: recoveryAccountKey,
    });
    const recoveryWorkspaceList = await listRecordPage(recoveryOwner, "workspace", wsA);
    expect(recoveryWorkspaceList.status).toBe(200);
    expect(recordFingerprint((recoveryWorkspaceList.body as ListResponse).records)).toBe(recordFingerprint(baselineWorkspace.records));
    const recoveryAccountList = await listRecordPage(recoveryOwner, "account", acctA);
    expect(recoveryAccountList.status).toBe(200);
    expect(recordFingerprint((recoveryAccountList.body as ListResponse).records)).toBe(recordFingerprint(baselineAccount.records));
    expect(new TextDecoder().decode(
      await decryptRecordPayload(
        recoveryWorkspaceKey,
        (recoveryWorkspaceList.body as ListResponse).records.find((record) => record.recordId === recW),
      ),
    )).toBe(plaintextW);
    expect(new TextDecoder().decode(
      await decryptRecordPayload(
        recoveryAccountKey,
        (recoveryAccountList.body as ListResponse).records.find((record) => record.recordId === recA),
      ),
    )).toBe(plaintextA);

    // Wrong password and wrong recovery key fail.
    await expect(unwrapIdentityKeyPkcs8WithPassword(identityPassword.passwordWrap, "wrong password", {
      userId: userA.user.userId,
      keyVersion: 1,
    })).rejects.toThrow();
    await expect(unwrapIdentityKeyPkcs8WithRecovery(identityRecovery.recoveryWrap, generateRecoveryKey(), {
      userId: userA.user.userId,
      keyVersion: 1,
    })).rejects.toThrow();

    // Password rewrap works; old password fails, new works, recovery wrap preserved.
    const newPassword = `Synthetic-New-${suffix}-Aa1!`;
    const newPasswordWrap = await rewrapPasswordWrapFromPassword({
      currentPasswordWrap: identityPassword.passwordWrap,
      oldPassword: userA.password,
      newPassword,
      userId: userA.user.userId,
      keyVersion: 1,
      iterations: 100_000,
    });
    const patchRewrap = await callHandler(identityKeysHandler, {
      method: "PATCH",
      path: "/api/identity-keys",
      token: recoveryToken,
      deviceId: recoveryDevice,
      body: { expectedRevision: identityRecovery.revision, passwordWrap: newPasswordWrap },
    });
    expect(patchRewrap.status).toBe(200);
    expect(patchRewrap.body).toEqual({ keyVersion: 1, revision: identityRecovery.revision + 1 });
    const identityAfterRewrap = await getIdentity(recoveryToken, recoveryDevice);
    expect(identityAfterRewrap.revision).toBe(identityRecovery.revision + 1);
    expect(identityAfterRewrap.recoveryWrap).toEqual(identityRecovery.recoveryWrap);
    expect(identityAfterRewrap.identityPublicKey).toBe(userA.publicKey);
    await expect(unwrapIdentityKeyPkcs8WithPassword(identityAfterRewrap.passwordWrap, userA.password, {
      userId: userA.user.userId,
      keyVersion: 1,
    })).rejects.toThrow();
    expect(await unwrapIdentityKeyPkcs8WithPassword(identityAfterRewrap.passwordWrap, newPassword, {
      userId: userA.user.userId,
      keyVersion: 1,
    })).toEqual(userA.pkcs8);
    expect(await unwrapIdentityKeyPkcs8WithRecovery(identityAfterRewrap.recoveryWrap, userA.recoveryKeyEncoded, {
      userId: userA.user.userId,
      keyVersion: 1,
    })).toEqual(userA.pkcs8);

    // Revoked device ID is rejected by the API.
    const revokedDevice = `dev-revoked-${suffix}`;
    await registerFreshDevice(recoveryToken, revokedDevice);
    const revokeResponse = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${revokedDevice}`,
      token: recoveryToken,
      deviceId: recoveryDevice,
    });
    expect(revokeResponse.status).toBe(200);
    const rejectedDevice = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: recoveryToken,
      deviceId: revokedDevice,
    });
    expect(rejectedDevice.status).toBe(403);
    expect(rejectedDevice.body).toEqual({ error: { code: "inactive-device" } });

    // Confirm no plaintext private/data keys, passwords, or recovery keys are persisted.
    await assertNoPlaintextKeyMaterialPersisted(userA, [newPassword, userA.recoveryKeyEncoded]);
    await clearKeyStore();
  }, 120000);
});
