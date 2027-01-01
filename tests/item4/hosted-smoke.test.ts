// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import bootstrapHandler from "../../api/bootstrap";
import devicesHandler from "../../api/devices";
import healthHandler from "../../api/health";
import identityKeysHandler from "../../api/identity-keys";
import recordsHandler from "../../api/records";
import workspacesHandler from "../../api/workspaces";
import type { EncryptedRecordEnvelope, KeyScope, RecordKind } from "../../src/domain/envelope";
import type { DataKeyWrap, PasswordWrap, RecoveryWrap } from "../../src/domain/keyMaterial";
import {
  createDataKeyForOwner,
  unwrapDataKeyForOwner,
} from "../../src/services/crypto/dataKeyWrap";
import {
  createIdentityKeyMaterial,
  encodeRecoveryKey,
  generateRecoveryKey,
  restoreIdentityPrivateKeyWithPassword,
  restoreIdentityPrivateKeyWithRecovery,
  rewrapPasswordWrapFromPassword,
} from "../../src/services/crypto/identityWraps";
import {
  decryptRecordPayload,
  encryptRecordPayload,
} from "../../src/services/crypto/recordCrypto";
import {
  ITEM4_HOSTED_DEV_ENABLED,
  callHandler,
  configureHostedApiEnvironment,
  createPublishableClient,
  createUserClient,
  getHostedDevConfig,
  signInSyntheticUser,
  type HostedDevConfig,
} from "./helpers";

const describeHosted = ITEM4_HOSTED_DEV_ENABLED ? describe : describe.skip;

interface IdentityResponse {
  identityPublicKey: string;
  keyVersion: number;
  revision: number;
  passwordWrap: PasswordWrap;
  recoveryWrap: RecoveryWrap;
}

interface BootstrapResponse {
  workspaces: { workspaceId: string }[];
  memberships: { workspaceId: string; role: string; status: string }[];
  accounts: { accountId: string; owned: boolean; status: string }[];
  dataKeys: { dataKeyId: string; scope: string; workspaceId: string | null; accountId: string | null; keyVersion: number }[];
  wrappedDataKeys: { dataKeyId: string; recipientUserId: string; wrap: DataKeyWrap }[];
  device: { deviceId: string };
}

interface ListResponse {
  records: EncryptedRecordEnvelope[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface AckResponse {
  ack: { mutationId: string; recordId: string; serverRevision: number; serverCursor: string };
}

const SMOKE_ITERATIONS = 100_000;

afterEach(() => {
  vi.restoreAllMocks();
});

describeHosted("Item 4 hosted-dev smoke (publishable key + synthetic user JWT only)", () => {
  let config: HostedDevConfig;

  beforeAll(() => {
    config = getHostedDevConfig();
    configureHostedApiEnvironment(config);
  });

  it("exercises health, hosted Auth/RLS/RPCs, identity, devices, workspace/account keys, records, decrypt, and rewrap", async () => {
    const consoleSpies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
    ];

    const suffix = randomUUID().slice(0, 8);
    const token = await signInSyntheticUser(config, config.email, config.password);
    const authClient = createPublishableClient(config);
    const authUser = await authClient.auth.getUser(token);
    expect(authUser.error).toBeNull();
    const userId = authUser.data.user?.id;
    expect(typeof userId).toBe("string");
    if (!userId) throw new Error("hosted smoke user missing");

    const token2 = await signInSyntheticUser(config, config.email2, config.password2);
    const authUser2 = await authClient.auth.getUser(token2);
    expect(authUser2.error).toBeNull();
    const userId2 = authUser2.data.user?.id;
    expect(typeof userId2).toBe("string");
    if (!userId2) throw new Error("second hosted smoke user missing");
    expect(userId2).not.toBe(userId);

    const health = await callHandler(healthHandler, { path: "/api/health" });
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ ok: true });

    const device1 = `hosted-smoke-dev-${suffix}`;
    const device2 = `hosted-smoke-dev2-${suffix}`;
    const password = `Hosted-Smoke-${suffix}-Aa1!`;
    const recoveryKey = generateRecoveryKey();
    const recoveryKeyEncoded = encodeRecoveryKey(recoveryKey);

    const freshIdentity = await createIdentityKeyMaterial({
      password,
      recoveryKey,
      userId,
      keyVersion: 1,
      iterations: SMOKE_ITERATIONS,
    });

    const createdIdentity = await callHandler(identityKeysHandler, {
      method: "POST",
      path: "/api/identity-keys",
      token,
      body: {
        identityPublicKey: freshIdentity.publicKey,
        keyVersion: 1,
        passwordWrap: freshIdentity.passwordWrap,
        recoveryWrap: freshIdentity.recoveryWrap,
        deviceId: device1,
      },
    });
    expect(createdIdentity.status).toBe(201);
    expect(createdIdentity.body).toMatchObject({
      identityPublicKey: freshIdentity.publicKey,
      keyVersion: 1,
      revision: 1,
    });

    const fetchedIdentity = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token,
      deviceId: device1,
    });
    expect(fetchedIdentity.status).toBe(200);
    const identityBody = fetchedIdentity.body as IdentityResponse;
    expect(identityBody.identityPublicKey).toBe(freshIdentity.publicKey);
    expect(identityBody.passwordWrap).toEqual(freshIdentity.passwordWrap);
    expect(identityBody.recoveryWrap).toEqual(freshIdentity.recoveryWrap);

    const restoredPasswordKey = await restoreIdentityPrivateKeyWithPassword(
      identityBody.passwordWrap,
      password,
      { userId, keyVersion: 1 },
    );
    expect(restoredPasswordKey.extractable).toBe(false);
    const restoredRecoveryKey = await restoreIdentityPrivateKeyWithRecovery(
      identityBody.recoveryWrap,
      recoveryKeyEncoded,
      { userId, keyVersion: 1 },
    );
    expect(restoredRecoveryKey.extractable).toBe(false);

    const registerDevice2 = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token,
      body: { deviceId: device2 },
    });
    expect(registerDevice2.status).toBe(201);
    const duplicateDevice2 = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token,
      body: { deviceId: device2 },
    });
    expect(duplicateDevice2.status).toBe(409);

    const workspaceId = `hosted-smoke-ws-${suffix}`;
    const accountId = `hosted-smoke-acct-${suffix}`;
    const workspaceKeyId = `hosted-smoke-key-ws-${suffix}`;
    const accountKeyId = `hosted-smoke-key-acct-${suffix}`;

    const workspaceDataKey = await createDataKeyForOwner({
      recipientUserId: userId,
      dataKeyId: workspaceKeyId,
      keyVersion: 1,
      scope: "workspace",
      routeId: workspaceId,
      ownerPublicKey: freshIdentity.publicKey,
      salt: new Uint8Array(16).fill(11),
      nonce: new Uint8Array(12).fill(12),
    });
    const accountDataKey = await createDataKeyForOwner({
      recipientUserId: userId,
      dataKeyId: accountKeyId,
      keyVersion: 1,
      scope: "account",
      routeId: accountId,
      ownerPublicKey: freshIdentity.publicKey,
      salt: new Uint8Array(16).fill(13),
      nonce: new Uint8Array(12).fill(14),
    });

    const createdWorkspace = await callHandler(workspacesHandler, {
      method: "POST",
      path: "/api/workspaces",
      token,
      deviceId: device1,
      body: {
        workspaceId,
        accountId,
        workspaceKey: { dataKeyId: workspaceKeyId, keyVersion: 1, wrap: workspaceDataKey.wrap },
        accountKey: { dataKeyId: accountKeyId, keyVersion: 1, wrap: accountDataKey.wrap },
      },
    });
    expect(createdWorkspace.status).toBe(201);
    expect(createdWorkspace.body).toEqual({ workspaceId, accountId });

    const bootstrap = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token,
      deviceId: device1,
    });
    expect(bootstrap.status).toBe(200);
    const bootstrapBody = bootstrap.body as BootstrapResponse;
    expect(bootstrapBody.device.deviceId).toBe(device1);
    expect(bootstrapBody.workspaces.map((row) => row.workspaceId)).toContain(workspaceId);
    expect(bootstrapBody.accounts).toContainEqual(
      expect.objectContaining({ accountId, owned: true, status: "active" }),
    );
    expect(bootstrapBody.dataKeys.map((row) => row.dataKeyId).sort()).toEqual(
      [accountKeyId, workspaceKeyId].sort(),
    );
    expect(bootstrapBody.wrappedDataKeys.map((row) => row.dataKeyId).sort()).toEqual(
      [accountKeyId, workspaceKeyId].sort(),
    );
    expect(bootstrapBody).not.toHaveProperty("records");
    expect(bootstrap.text).not.toContain("passwordWrap");

    const workspaceMeta = {
      envelopeVersion: 1 as const,
      schemaVersion: 1,
      recordKind: "workspace" as RecordKind,
      recordId: `hosted-smoke-rec-w-${suffix}`,
      keyScope: "workspace" as KeyScope,
      workspaceId,
      keyVersion: 1,
    };
    const accountMeta = {
      envelopeVersion: 1 as const,
      schemaVersion: 1,
      recordKind: "ledger-entry" as RecordKind,
      recordId: `hosted-smoke-rec-a-${suffix}`,
      keyScope: "account" as KeyScope,
      accountId,
      keyVersion: 1,
    };
    const plaintextWorkspace = `hosted synthetic workspace ledger ${suffix}`;
    const plaintextAccount = `hosted synthetic account ledger ${suffix}`;
    const workspaceCrypto = await encryptRecordPayload(
      workspaceDataKey.key,
      workspaceMeta,
      new TextEncoder().encode(plaintextWorkspace),
    );
    const accountCrypto = await encryptRecordPayload(
      accountDataKey.key,
      accountMeta,
      new TextEncoder().encode(plaintextAccount),
    );
    const workspaceRecordBody = {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "workspace",
      recordId: workspaceMeta.recordId,
      workspaceId,
      keyScope: "workspace",
      crypto: workspaceCrypto,
      sync: { mutationId: `hosted-smoke-mut-w-${suffix}`, localRevision: 1 },
    };
    const accountRecordBody = {
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "ledger-entry",
      recordId: accountMeta.recordId,
      accountId,
      keyScope: "account",
      crypto: accountCrypto,
      sync: { mutationId: `hosted-smoke-mut-a-${suffix}`, localRevision: 1 },
    };

    const appendWorkspace = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token,
      deviceId: device1,
      body: workspaceRecordBody,
    });
    expect(appendWorkspace.status).toBe(201);
    const workspaceAck = (appendWorkspace.body as AckResponse).ack;
    expect(workspaceAck.recordId).toBe(workspaceMeta.recordId);
    expect(workspaceAck.serverRevision).toBe(1);
    expect(workspaceAck.serverCursor).toBe("1");

    const replayWorkspace = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token,
      deviceId: device1,
      body: workspaceRecordBody,
    });
    expect(replayWorkspace.status).toBe(200);
    expect((replayWorkspace.body as AckResponse).ack).toEqual(workspaceAck);

    const appendAccount = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token,
      deviceId: device1,
      body: accountRecordBody,
    });
    expect(appendAccount.status).toBe(201);
    const accountAck = (appendAccount.body as AckResponse).ack;
    expect(accountAck.serverCursor).toBe("1");
    expect(accountRecordBody).not.toHaveProperty("workspaceId");
    const replayAccount = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token,
      deviceId: device1,
      body: accountRecordBody,
    });
    expect(replayAccount.status).toBe(200);
    expect((replayAccount.body as AckResponse).ack).toEqual(accountAck);

    const listWorkspace = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${workspaceId}`,
      token,
      deviceId: device1,
    });
    expect(listWorkspace.status).toBe(200);
    const workspaceList = listWorkspace.body as ListResponse;
    expect(workspaceList.records.map((record) => record.recordId)).toEqual([workspaceMeta.recordId]);
    expect(workspaceList.records[0]?.workspaceId).toBe(workspaceId);
    expect(workspaceList.records[0]?.accountId).toBeUndefined();
    expect(workspaceList.records[0]?.ack).toEqual(workspaceAck);

    const listAccount = await callHandler(recordsHandler, {
      path: `/api/records?scope=account&scopeId=${accountId}`,
      token,
      deviceId: device1,
    });
    expect(listAccount.status).toBe(200);
    const accountList = listAccount.body as ListResponse;
    expect(accountList.records.map((record) => record.recordId)).toEqual([accountMeta.recordId]);
    expect(accountList.records[0]?.accountId).toBe(accountId);
    expect(accountList.records[0]?.workspaceId).toBeUndefined();

    const workspaceWrap = bootstrapBody.wrappedDataKeys.find((row) => row.dataKeyId === workspaceKeyId);
    const accountWrap = bootstrapBody.wrappedDataKeys.find((row) => row.dataKeyId === accountKeyId);
    expect(workspaceWrap).toBeDefined();
    expect(accountWrap).toBeDefined();
    const unwrappedWorkspaceKey = await unwrapDataKeyForOwner(workspaceWrap!.wrap, restoredPasswordKey, {
      recipientUserId: userId,
      dataKeyId: workspaceKeyId,
      keyVersion: 1,
      scope: "workspace",
      routeId: workspaceId,
    });
    const unwrappedAccountKey = await unwrapDataKeyForOwner(accountWrap!.wrap, restoredPasswordKey, {
      recipientUserId: userId,
      dataKeyId: accountKeyId,
      keyVersion: 1,
      scope: "account",
      routeId: accountId,
    });
    expect(
      new TextDecoder().decode(await decryptRecordPayload(unwrappedWorkspaceKey, workspaceList.records[0])),
    ).toBe(plaintextWorkspace);
    expect(
      new TextDecoder().decode(await decryptRecordPayload(unwrappedAccountKey, accountList.records[0])),
    ).toBe(plaintextAccount);

    // Changed payload under the same mutation ID conflicts.
    const conflictWorkspaceBody = {
      ...workspaceRecordBody,
      crypto: await encryptRecordPayload(
        workspaceDataKey.key,
        workspaceMeta,
        new TextEncoder().encode("hosted synthetic changed payload"),
      ),
    };
    const conflictResponse = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token,
      deviceId: device1,
      body: conflictWorkspaceBody,
    });
    expect(conflictResponse.status).toBe(409);
    expect(conflictResponse.body).toEqual({ error: { code: "conflict" } });

    // Concurrent identical submissions converge to one row and one ack.
    const concDupMeta = { ...workspaceMeta, recordId: `hosted-smoke-rec-dup-${suffix}` };
    const concDupBody = {
      ...workspaceRecordBody,
      recordId: concDupMeta.recordId,
      crypto: await encryptRecordPayload(
        workspaceDataKey.key,
        concDupMeta,
        new TextEncoder().encode(`hosted synthetic concurrent duplicate ${suffix}`),
      ),
      sync: { mutationId: `hosted-smoke-mut-dup-${suffix}`, localRevision: 1 },
    };
    const concDupResponses = await Promise.all(
      Array.from({ length: 4 }, () => callHandler(recordsHandler, {
        method: "POST",
        path: "/api/records",
        token,
        deviceId: device1,
        body: concDupBody,
      })),
    );
    expect(concDupResponses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(concDupResponses.filter((response) => response.status === 200)).toHaveLength(3);
    const concDupAck = (concDupResponses[0]?.body as AckResponse).ack;
    for (const response of concDupResponses) {
      expect((response.body as AckResponse).ack).toEqual(concDupAck);
    }
    expect(concDupAck.serverCursor).toBe("2");

    // Concurrent distinct submissions receive unique ordered cursors.
    const concDistinctRecords = [0, 1, 2].map((index) => ({
      meta: { ...workspaceMeta, recordId: `hosted-smoke-rec-conc-${suffix}-${index}` },
      mutationId: `hosted-smoke-mut-conc-${suffix}-${index}`,
      plaintext: `hosted synthetic concurrent ${index} ${suffix}`,
    }));
    const concDistinctBodies = await Promise.all(concDistinctRecords.map(async (entry) => ({
      ...workspaceRecordBody,
      recordId: entry.meta.recordId,
      crypto: await encryptRecordPayload(
        workspaceDataKey.key,
        entry.meta,
        new TextEncoder().encode(entry.plaintext),
      ),
      sync: { mutationId: entry.mutationId, localRevision: 1 },
    })));
    const concDistinctResponses = await Promise.all(concDistinctBodies.map((body) => callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token,
      deviceId: device1,
      body,
    })));
    expect(concDistinctResponses.every((response) => response.status === 201)).toBe(true);
    const concDistinctCursors = concDistinctResponses
      .map((response) => (response.body as AckResponse).ack.serverCursor)
      .sort((a, b) => Number(a) - Number(b));
    expect(concDistinctCursors).toEqual(["3", "4", "5"]);

    // Multi-page pagination has no skips or duplicates.
    const expectedWorkspaceIds = [
      workspaceMeta.recordId,
      concDupMeta.recordId,
      ...concDistinctRecords.map((entry) => entry.meta.recordId),
    ];
    const page1Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${workspaceId}&limit=2`,
      token,
      deviceId: device1,
    });
    expect(page1Response.status).toBe(200);
    const page1 = page1Response.body as ListResponse;
    expect(page1.records).toHaveLength(2);
    expect(page1.records.map((record) => record.recordId)).toEqual([
      workspaceMeta.recordId,
      concDupMeta.recordId,
    ]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe("2");

    const page2Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${workspaceId}&limit=2&cursor=${page1.nextCursor}`,
      token,
      deviceId: device1,
    });
    expect(page2Response.status).toBe(200);
    const page2 = page2Response.body as ListResponse;
    expect(page2.records).toHaveLength(2);
    expect(page2.hasMore).toBe(true);
    expect(page2.nextCursor).toBe("4");

    const page3Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${workspaceId}&limit=2&cursor=${page2.nextCursor}`,
      token,
      deviceId: device1,
    });
    expect(page3Response.status).toBe(200);
    const page3 = page3Response.body as ListResponse;
    expect(page3.records).toHaveLength(1);
    expect(page3.hasMore).toBe(false);
    expect(page3.nextCursor).toBeNull();

    const scannedWorkspace = [...page1.records, ...page2.records, ...page3.records];
    expect(scannedWorkspace.map((record) => record.ack?.serverCursor)).toEqual(["1", "2", "3", "4", "5"]);
    expect(new Set(scannedWorkspace.map((record) => record.recordId))).toEqual(new Set(expectedWorkspaceIds));

    const directClient = createUserClient(config, token);
    const directRead = await directClient.from("workspaces").select("id").eq("id", workspaceId);
    expect(directRead.error).toBeNull();
    expect(directRead.data ?? []).toEqual([{ id: workspaceId }]);
    const directInsert = await directClient.from("encrypted_records").insert({
      record_id: `hosted-smoke-direct-${suffix}`,
      actor_user_id: userId,
      scope: "workspace",
      scope_id: workspaceId,
      workspace_id: workspaceId,
      key_scope: "workspace",
      mutation_id: `hosted-smoke-direct-mut-${suffix}`,
      envelope_version: 1,
      schema_version: 1,
      record_kind: "workspace",
      crypto_algorithm_id: "AES-256-GCM",
      crypto_key_version: 1,
      crypto_nonce: "A".repeat(16),
      crypto_ciphertext: "AAAA",
      crypto_auth_tag: "A".repeat(22),
      local_revision: 1,
      server_cursor: 999999,
    });
    expect(directInsert.error?.code).toBe("42501");

    // Second synthetic user cannot see or write the first user's data.
    const deviceB = `hosted-smoke-user2-dev-${suffix}`;
    const registerBDevice = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: token2,
      body: { deviceId: deviceB },
    });
    expect(registerBDevice.status).toBe(201);
    const bootstrapBResponse = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: token2,
      deviceId: deviceB,
    });
    expect(bootstrapBResponse.status).toBe(200);
    const bootstrapB = bootstrapBResponse.body as BootstrapResponse;
    expect(bootstrapB.device.deviceId).toBe(deviceB);
    expect(bootstrapB.workspaces.some((row) => row.workspaceId === workspaceId)).toBe(false);
    expect(bootstrapB.accounts.some((row) => row.accountId === accountId)).toBe(false);
    expect(bootstrapB.dataKeys.some((row) => row.dataKeyId === workspaceKeyId || row.dataKeyId === accountKeyId)).toBe(false);
    expect(bootstrapB.wrappedDataKeys.some((row) => row.dataKeyId === workspaceKeyId || row.dataKeyId === accountKeyId)).toBe(false);

    const bListWorkspace = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${workspaceId}`,
      token: token2,
      deviceId: deviceB,
    });
    expect(bListWorkspace.status).toBe(404);
    expect(bListWorkspace.body).toEqual({ error: { code: "not-found" } });
    const bListAccount = await callHandler(recordsHandler, {
      path: `/api/records?scope=account&scopeId=${accountId}`,
      token: token2,
      deviceId: deviceB,
    });
    expect(bListAccount.status).toBe(404);
    const bAppendWorkspace = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: token2,
      deviceId: deviceB,
      body: {
        ...workspaceRecordBody,
        recordId: `hosted-smoke-rec-user2-${suffix}`,
        sync: { mutationId: `hosted-smoke-mut-user2-${suffix}`, localRevision: 1 },
      },
    });
    expect(bAppendWorkspace.status).toBe(404);
    const bAppendAccount = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: token2,
      deviceId: deviceB,
      body: {
        ...accountRecordBody,
        recordId: `hosted-smoke-rec-user2-a-${suffix}`,
        sync: { mutationId: `hosted-smoke-mut-user2-a-${suffix}`, localRevision: 1 },
      },
    });
    expect(bAppendAccount.status).toBe(404);

    const directClientB = createUserClient(config, token2);
    const bWorkspaces = await directClientB.from("workspaces").select("id").eq("id", workspaceId);
    expect(bWorkspaces.error).toBeNull();
    expect(bWorkspaces.data ?? []).toEqual([]);
    const bAccounts = await directClientB.from("financial_accounts").select("id").eq("id", accountId);
    expect(bAccounts.error).toBeNull();
    expect(bAccounts.data ?? []).toEqual([]);
    const bRecords = await directClientB.from("encrypted_records").select("record_id").eq("scope_id", workspaceId);
    expect(bRecords.error).toBeNull();
    expect(bRecords.data ?? []).toEqual([]);
    const bDataKeys = await directClientB.from("data_keys").select("id").eq("workspace_id", workspaceId);
    expect(bDataKeys.error).toBeNull();
    expect(bDataKeys.data ?? []).toEqual([]);
    const bWraps = await directClientB.from("wrapped_data_keys").select("data_key_id").eq("data_key_id", workspaceKeyId);
    expect(bWraps.error).toBeNull();
    expect(bWraps.data ?? []).toEqual([]);
    const bIdentityKeys = await directClientB.from("user_identity_keys").select("user_id").eq("user_id", userId);
    expect(bIdentityKeys.error).toBeNull();
    expect(bIdentityKeys.data ?? []).toEqual([]);

    const newPassword = `Hosted-Smoke-New-${suffix}-Aa1!`;
    const newPasswordWrap = await rewrapPasswordWrapFromPassword({
      currentPasswordWrap: identityBody.passwordWrap,
      oldPassword: password,
      newPassword,
      userId,
      keyVersion: 1,
      iterations: SMOKE_ITERATIONS,
    });
    const patchedIdentity = await callHandler(identityKeysHandler, {
      method: "PATCH",
      path: "/api/identity-keys",
      token,
      deviceId: device1,
      body: { expectedRevision: identityBody.revision, passwordWrap: newPasswordWrap },
    });
    expect(patchedIdentity.status).toBe(200);
    expect(patchedIdentity.body).toEqual({ keyVersion: 1, revision: identityBody.revision + 1 });

    const identityAfterRewrap = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token,
      deviceId: device1,
    });
    expect(identityAfterRewrap.status).toBe(200);
    const identityAfterBody = identityAfterRewrap.body as IdentityResponse;
    expect(identityAfterBody.revision).toBe(identityBody.revision + 1);
    expect(identityAfterBody.recoveryWrap).toEqual(identityBody.recoveryWrap);
    const restoredNewPasswordKey = await restoreIdentityPrivateKeyWithPassword(
      identityAfterBody.passwordWrap,
      newPassword,
      { userId, keyVersion: 1 },
    );
    expect(restoredNewPasswordKey.extractable).toBe(false);
    await expect(restoreIdentityPrivateKeyWithPassword(
      identityAfterBody.passwordWrap,
      password,
      { userId, keyVersion: 1 },
    )).rejects.toThrow();
    const restoredRecoveryAfterRewrap = await restoreIdentityPrivateKeyWithRecovery(
      identityAfterBody.recoveryWrap,
      recoveryKeyEncoded,
      { userId, keyVersion: 1 },
    );
    expect(restoredRecoveryAfterRewrap.extractable).toBe(false);

    // Fresh hosted session + new device can recover with password and independently with recovery key.
    const freshToken = await signInSyntheticUser(config, config.email, config.password);
    const device3 = `hosted-smoke-dev3-${suffix}`;
    const registerDevice3 = await callHandler(devicesHandler, {
      method: "POST",
      path: "/api/devices",
      token: freshToken,
      body: { deviceId: device3 },
    });
    expect(registerDevice3.status).toBe(201);
    const freshIdentityResponse = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token: freshToken,
      deviceId: device3,
    });
    expect(freshIdentityResponse.status).toBe(200);
    const freshIdentityBody = freshIdentityResponse.body as IdentityResponse;
    expect(freshIdentityBody.identityPublicKey).toBe(identityBody.identityPublicKey);
    expect(freshIdentityBody.revision).toBe(identityAfterBody.revision);
    expect(freshIdentityBody.passwordWrap).toEqual(identityAfterBody.passwordWrap);
    expect(freshIdentityBody.recoveryWrap).toEqual(identityAfterBody.recoveryWrap);

    const freshPasswordKey = await restoreIdentityPrivateKeyWithPassword(
      freshIdentityBody.passwordWrap,
      newPassword,
      { userId, keyVersion: 1 },
    );
    expect(freshPasswordKey.extractable).toBe(false);
    const freshRecoveryKey = await restoreIdentityPrivateKeyWithRecovery(
      freshIdentityBody.recoveryWrap,
      recoveryKeyEncoded,
      { userId, keyVersion: 1 },
    );
    expect(freshRecoveryKey.extractable).toBe(false);

    const freshBootstrapResponse = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: freshToken,
      deviceId: device3,
    });
    expect(freshBootstrapResponse.status).toBe(200);
    const freshBootstrap = freshBootstrapResponse.body as BootstrapResponse;
    const freshWorkspaceWrap = freshBootstrap.wrappedDataKeys.find((row) => row.dataKeyId === workspaceKeyId);
    expect(freshWorkspaceWrap).toBeDefined();
    const freshListResponse = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${workspaceId}&limit=50`,
      token: freshToken,
      deviceId: device3,
    });
    expect(freshListResponse.status).toBe(200);
    const freshWorkspaceRecord = (freshListResponse.body as ListResponse).records.find(
      (record) => record.recordId === workspaceMeta.recordId,
    );
    expect(freshWorkspaceRecord).toBeDefined();

    for (const privateKey of [freshPasswordKey, freshRecoveryKey]) {
      const dataKey = await unwrapDataKeyForOwner(freshWorkspaceWrap!.wrap, privateKey, {
        recipientUserId: userId,
        dataKeyId: workspaceKeyId,
        keyVersion: 1,
        scope: "workspace",
        routeId: workspaceId,
      });
      expect(
        new TextDecoder().decode(await decryptRecordPayload(dataKey, freshWorkspaceRecord)),
      ).toBe(plaintextWorkspace);
    }

    const revokedDevice2 = await callHandler(devicesHandler, {
      method: "DELETE",
      path: `/api/devices?deviceId=${device2}`,
      token,
      deviceId: device1,
    });
    expect(revokedDevice2.status).toBe(200);
    const revokedHeaderBootstrap = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token,
      deviceId: device2,
    });
    expect(revokedHeaderBootstrap.status).toBe(403);
    expect(revokedHeaderBootstrap.body).toEqual({ error: { code: "inactive-device" } });
    const revokedHeaderIdentity = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token,
      deviceId: device2,
    });
    expect(revokedHeaderIdentity.status).toBe(403);
    expect(revokedHeaderIdentity.body).toEqual({ error: { code: "inactive-device" } });
    const revokedHeaderRecords = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${workspaceId}`,
      token,
      deviceId: device2,
    });
    expect(revokedHeaderRecords.status).toBe(403);
    expect(revokedHeaderRecords.body).toEqual({ error: { code: "inactive-device" } });

    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  }, 180000);
});
