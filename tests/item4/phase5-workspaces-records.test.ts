// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import bootstrapHandler from "../../api/bootstrap";
import identityKeysHandler from "../../api/identity-keys";
import recordsHandler from "../../api/records";
import workspacesHandler from "../../api/workspaces";
import type { EncryptedRecordEnvelope, KeyScope, RecordKind } from "../../src/domain/envelope";
import {
  encodeIdentityPublicKey,
  exportIdentityPrivateKeyPkcs8,
  exportIdentityPublicKeyRaw,
  generateIdentityKeyPair,
  importIdentityPrivateKeyPkcs8,
} from "../../src/services/crypto/identityKey";
import {
  encodeRecoveryKey,
  generateRecoveryKey,
  wrapIdentityWithPassword,
  wrapIdentityWithRecovery,
} from "../../src/services/crypto/identityWraps";
import {
  generateDataKeyRaw,
  importDataKey,
  unwrapDataKeyForOwner,
  wrapDataKeyForOwner,
} from "../../src/services/crypto/dataKeyWrap";
import {
  decryptRecordPayload,
  encryptRecordPayload,
  type RecordEncryptMetadata,
} from "../../src/services/crypto/recordCrypto";
import {
  ITEM4_ENABLED,
  callHandler,
  configureApiEnvironment,
  createUserClient,
  psqlLocal,
  signUpSyntheticUser,
  type LocalConfig,
  type SyntheticUser,
} from "./helpers";

const describeLocal = ITEM4_ENABLED ? describe : describe.skip;

interface UserSetup {
  user: SyntheticUser;
  deviceId: string;
  pkcs8: Uint8Array;
  privateKey: CryptoKey;
  publicKey: string;
}

interface DataKeySetup {
  dataKeyId: string;
  key: CryptoKey;
  bundle: { dataKeyId: string; keyVersion: number; wrap: unknown };
}

interface RecordResponse {
  ack: { mutationId: string; recordId: string; serverRevision: number; serverCursor: string };
}

interface ListResponse {
  records: EncryptedRecordEnvelope[];
  nextCursor: string | null;
  hasMore: boolean;
}

describeLocal("Item 4 Phase 5 workspace bootstrap and encrypted records APIs (local Supabase)", () => {
  let config: LocalConfig;

  beforeAll(() => {
    config = configureApiEnvironment();
  });

  async function createIdentityUser(label: string): Promise<UserSetup> {
    const user = await signUpSyntheticUser(config, label);
    const deviceId = `dev-${label}-${randomUUID().slice(0, 8)}`;
    const pair = await generateIdentityKeyPair();
    const pkcs8 = await exportIdentityPrivateKeyPkcs8(pair.privateKey);
    const publicKey = encodeIdentityPublicKey(await exportIdentityPublicKeyRaw(pair.publicKey));
    const password = `Synthetic-${label}-${randomUUID()}-Aa1!`;
    const passwordWrap = await wrapIdentityWithPassword(pkcs8, {
      password,
      userId: user.userId,
      keyVersion: 1,
      iterations: 100_000,
    });
    const recoveryKey = generateRecoveryKey();
    const recoveryWrap = await wrapIdentityWithRecovery(pkcs8, {
      recoveryKey,
      userId: user.userId,
      keyVersion: 1,
    });
    expect(recoveryWrap.keyVersion).toBe(1);
    expect(encodeRecoveryKey(recoveryKey)).toHaveLength(43);
    const created = await callHandler(identityKeysHandler, {
      method: "POST",
      path: "/api/identity-keys",
      token: user.accessToken,
      body: {
        identityPublicKey: publicKey,
        keyVersion: 1,
        passwordWrap,
        recoveryWrap,
        deviceId,
      },
    });
    expect(created.status).toBe(201);
    return {
      user,
      deviceId,
      pkcs8,
      privateKey: await importIdentityPrivateKeyPkcs8(pkcs8),
      publicKey,
    };
  }

  async function createDataKey(
    owner: UserSetup,
    scope: KeyScope,
    routeId: string,
    dataKeyId: string,
  ): Promise<DataKeySetup> {
    const raw = generateDataKeyRaw();
    const wrap = await wrapDataKeyForOwner(raw, {
      recipientUserId: owner.user.userId,
      dataKeyId,
      keyVersion: 1,
      scope,
      routeId,
      ownerPublicKey: owner.publicKey,
    });
    return {
      dataKeyId,
      key: await importDataKey(raw),
      bundle: { dataKeyId, keyVersion: 1, wrap },
    };
  }

  function envelopeBody(
    metadata: RecordEncryptMetadata,
    crypto: Awaited<ReturnType<typeof encryptRecordPayload>>,
    mutationId: string,
  ): Record<string, unknown> {
    return {
      envelopeVersion: metadata.envelopeVersion,
      schemaVersion: metadata.schemaVersion,
      recordKind: metadata.recordKind,
      recordId: metadata.recordId,
      ...(metadata.workspaceId === undefined ? {} : { workspaceId: metadata.workspaceId }),
      ...(metadata.accountId === undefined ? {} : { accountId: metadata.accountId }),
      keyScope: metadata.keyScope,
      crypto,
      sync: { mutationId, localRevision: 1 },
    };
  }

  async function appendEncrypted(
    setup: UserSetup,
    dataKey: CryptoKey,
    metadata: RecordEncryptMetadata,
    plaintext: string,
    mutationId: string,
  ): Promise<{ status: number; body: unknown; bodyObject: Record<string, unknown> }> {
    const payload = await encryptRecordPayload(dataKey, metadata, new TextEncoder().encode(plaintext));
    const body = envelopeBody(metadata, payload, mutationId);
    const response = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: setup.user.accessToken,
      deviceId: setup.deviceId,
      body,
    });
    return { status: response.status, body: response.body, bodyObject: body };
  }

  it("bootstraps workspace/account keys, appends/decrypts records, paginates, isolates users/shares, and handles concurrency", async () => {
    const consoleSpies = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
    ];
    const suffix = randomUUID().slice(0, 8);
    const userA = await createIdentityUser(`p5a-${suffix}`);
    const userB = await createIdentityUser(`p5b-${suffix}`);
    const wsA = `ws-a-${suffix}`;
    const acctA = `acct-a-${suffix}`;
    const wsB = `ws-b-${suffix}`;
    const wsLimit = `ws-limit-${suffix}`;

    const keyWsA = await createDataKey(userA, "workspace", wsA, `key-ws-a-${suffix}`);
    const keyAcctA = await createDataKey(userA, "account", acctA, `key-acct-a-${suffix}`);
    const keyWsB = await createDataKey(userB, "workspace", wsB, `key-ws-b-${suffix}`);

    const wsCreate = await callHandler(workspacesHandler, {
      method: "POST",
      path: "/api/workspaces",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: {
        workspaceId: wsA,
        accountId: acctA,
        workspaceKey: keyWsA.bundle,
        accountKey: keyAcctA.bundle,
      },
    });
    expect(wsCreate.status).toBe(201);
    expect(wsCreate.body).toEqual({ workspaceId: wsA, accountId: acctA });

    const wsDuplicate = await callHandler(workspacesHandler, {
      method: "POST",
      path: "/api/workspaces",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: {
        workspaceId: wsA,
        workspaceKey: keyWsA.bundle,
      },
    });
    expect(wsDuplicate.status).toBe(409);
    expect(wsDuplicate.body).toEqual({ error: { code: "conflict" } });

    const wsInvalid = await callHandler(workspacesHandler, {
      method: "POST",
      path: "/api/workspaces",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: {
        workspaceId: `ws-invalid-${suffix}`,
        accountId: acctA,
        workspaceKey: keyWsA.bundle,
      },
    });
    expect(wsInvalid.status).toBe(400);
    expect(wsInvalid.body).toEqual({ error: { code: "invalid-input" } });

    const wsCreateB = await callHandler(workspacesHandler, {
      method: "POST",
      path: "/api/workspaces",
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
      body: { workspaceId: wsB, workspaceKey: keyWsB.bundle },
    });
    expect(wsCreateB.status).toBe(201);
    expect(wsCreateB.body).toEqual({ workspaceId: wsB, accountId: null });

    // Bootstrap metadata returns only caller keys and wraps, no records or other users' data.
    const bootstrapA = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(bootstrapA.status).toBe(200);
    const bootstrapABody = bootstrapA.body as {
      workspaces: { workspaceId: string }[];
      memberships: { workspaceId: string; role: string; status: string }[];
      accounts: { accountId: string; owned: boolean; status: string }[];
      dataKeys: { dataKeyId: string; scope: string; workspaceId: string | null; accountId: string | null; keyVersion: number }[];
      wrappedDataKeys: { dataKeyId: string; recipientUserId: string; wrap: unknown }[];
      device: { deviceId: string };
    };
    expect(bootstrapABody.workspaces.map((row) => row.workspaceId)).toEqual([wsA]);
    expect(bootstrapABody.memberships).toEqual([
      expect.objectContaining({ workspaceId: wsA, role: "owner", status: "active" }),
    ]);
    expect(bootstrapABody.accounts).toEqual([
      expect.objectContaining({ accountId: acctA, owned: true, status: "active" }),
    ]);
    expect(bootstrapABody.dataKeys.map((row) => row.dataKeyId).sort()).toEqual(
      [keyAcctA.dataKeyId, keyWsA.dataKeyId].sort(),
    );
    expect(bootstrapABody.wrappedDataKeys.map((row) => row.dataKeyId).sort()).toEqual(
      [keyAcctA.dataKeyId, keyWsA.dataKeyId].sort(),
    );
    expect(bootstrapABody.wrappedDataKeys.every((row) => row.recipientUserId === userA.user.userId)).toBe(true);
    expect(bootstrapABody.device.deviceId).toBe(userA.deviceId);
    expect(bootstrapA.text).not.toContain("synthetic ledger");
    expect(bootstrapA.text).not.toContain(wsB);

    const bootstrapB = await callHandler(bootstrapHandler, {
      path: "/api/bootstrap",
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bootstrapB.status).toBe(200);
    const bootstrapBBody = bootstrapB.body as typeof bootstrapABody;
    expect(bootstrapBBody.workspaces.map((row) => row.workspaceId)).toEqual([wsB]);
    expect(bootstrapBBody.dataKeys.map((row) => row.dataKeyId)).toEqual([keyWsB.dataKeyId]);
    expect(bootstrapBBody.accounts).toEqual([]);
    expect(bootstrapB.text).not.toContain(wsA);
    expect(bootstrapB.text).not.toContain(keyAcctA.dataKeyId);

    // Rewrap data keys from the bootstrap metadata to prove the stored wraps round-trip.
    const unwrapKeyFromBootstrap = async (
      owner: UserSetup,
      dataKeyId: string,
      scope: KeyScope,
      routeId: string,
    ): Promise<CryptoKey> => {
      const bootstrap = await callHandler(bootstrapHandler, {
        path: "/api/bootstrap",
        token: owner.user.accessToken,
        deviceId: owner.deviceId,
      });
      const body = bootstrap.body as typeof bootstrapABody;
      const matched = body.wrappedDataKeys.find((row) => row.dataKeyId === dataKeyId);
      expect(matched).toBeDefined();
      return unwrapDataKeyForOwner(matched!.wrap, owner.privateKey, {
        recipientUserId: owner.user.userId,
        dataKeyId,
        keyVersion: 1,
        scope,
        routeId,
      });
    };
    const keyWsAFromBootstrap = await unwrapKeyFromBootstrap(userA, keyWsA.dataKeyId, "workspace", wsA);
    const keyAcctAFromBootstrap = await unwrapKeyFromBootstrap(userA, keyAcctA.dataKeyId, "account", acctA);
    expect(keyWsAFromBootstrap.extractable).toBe(false);

    const workspaceMeta = (recordId: string): RecordEncryptMetadata => ({
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind: "workspace" as RecordKind,
      recordId,
      keyScope: "workspace",
      workspaceId: wsA,
      keyVersion: 1,
    });
    const accountMeta = (recordId: string, recordKind: "ledger-entry" | "financial-account" = "ledger-entry"): RecordEncryptMetadata => ({
      envelopeVersion: 1,
      schemaVersion: 1,
      recordKind,
      recordId,
      keyScope: "account",
      accountId: acctA,
      keyVersion: 1,
    });

    // Workspace and account appends use separate cursors; decryption works from fetched data.
    const recW1 = `rec-w1-${suffix}`;
    const mutW1 = `mut-w1-${suffix}`;
    const appendedW1 = await appendEncrypted(
      userA,
      keyWsA.key,
      workspaceMeta(recW1),
      "synthetic ledger workspace one",
      mutW1,
    );
    expect(appendedW1.status).toBe(201);
    const ackW1 = (appendedW1.body as RecordResponse).ack;
    expect(ackW1).toEqual({ mutationId: mutW1, recordId: recW1, serverRevision: 1, serverCursor: "1" });

    const replayW1 = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: appendedW1.bodyObject,
    });
    expect(replayW1.status).toBe(200);
    expect((replayW1.body as RecordResponse).ack).toEqual(ackW1);

    const changedW1 = await appendEncrypted(
      userA,
      keyWsA.key,
      workspaceMeta(recW1),
      "synthetic ledger workspace changed",
      mutW1,
    );
    expect(changedW1.status).toBe(409);
    expect(changedW1.body).toEqual({ error: { code: "conflict" } });

    const reusedRecordId = await appendEncrypted(
      userA,
      keyWsA.key,
      workspaceMeta(recW1),
      "synthetic ledger workspace one",
      `mut-w1b-${suffix}`,
    );
    expect(reusedRecordId.status).toBe(409);

    const recW2 = `rec-w2-${suffix}`;
    const appendedW2 = await appendEncrypted(
      userA,
      keyWsA.key,
      workspaceMeta(recW2),
      "synthetic ledger workspace two",
      `mut-w2-${suffix}`,
    );
    expect(appendedW2.status).toBe(201);
    expect((appendedW2.body as RecordResponse).ack.serverCursor).toBe("2");

    const recA1 = `rec-a1-${suffix}`;
    const appendedA1 = await appendEncrypted(
      userA,
      keyAcctA.key,
      accountMeta(recA1, "ledger-entry"),
      "synthetic ledger account one",
      `mut-a1-${suffix}`,
    );
    expect(appendedA1.status).toBe(201);
    expect((appendedA1.body as RecordResponse).ack.serverCursor).toBe("1");

    const recA2 = `rec-a2-${suffix}`;
    const appendedA2 = await appendEncrypted(
      userA,
      keyAcctA.key,
      accountMeta(recA2, "financial-account"),
      "synthetic account metadata record",
      `mut-a2-${suffix}`,
    );
    expect(appendedA2.status).toBe(201);
    expect((appendedA2.body as RecordResponse).ack.serverCursor).toBe("2");

    // Account-scope writes require no workspace route; invalid metadata/routing/version rejected.
    const accountNoWorkspace = envelopeBody(
      accountMeta(`rec-a3-${suffix}`),
      await encryptRecordPayload(keyAcctA.key, accountMeta(`rec-a3-${suffix}`), new TextEncoder().encode("without workspace")),
      `mut-a3-${suffix}`,
    );
    expect(accountNoWorkspace).not.toHaveProperty("workspaceId");
    const accountNoWorkspaceResult = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: accountNoWorkspace,
    });
    expect(accountNoWorkspaceResult.status).toBe(201);
    expect((accountNoWorkspaceResult.body as RecordResponse).ack.serverCursor).toBe("3");

    const invalidPlaintext = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: { ...appendedW1.bodyObject, amount: 42 },
    });
    expect(invalidPlaintext.status).toBe(400);
    expect(invalidPlaintext.body).toEqual({ error: { code: "invalid-input" } });

    const invalidAck = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: { ...appendedW1.bodyObject, ack: ackW1 },
    });
    expect(invalidAck.status).toBe(400);

    const invalidRoute = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: { ...accountNoWorkspace, workspaceId: wsA },
    });
    expect(invalidRoute.status).toBe(400);

    const invalidKind = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: { ...appendedW1.bodyObject, recordKind: "ledger-entry" },
    });
    expect(invalidKind.status).toBe(400);

    const wrongKeyVersion = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: { ...appendedW1.bodyObject, crypto: { ...(appendedW1.bodyObject.crypto as object), keyVersion: 2 } },
    });
    expect(wrongKeyVersion.status).toBe(400);

    const missingDevice = await callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      body: appendedW1.bodyObject,
    });
    expect(missingDevice.status).toBe(403);
    expect(missingDevice.body).toEqual({ error: { code: "inactive-device" } });

    // Other user cannot append to A scopes or read them.
    const foreignWorkspaceAppend = await appendEncrypted(
      userB,
      keyWsA.key,
      workspaceMeta(`rec-b-foreign-${suffix}`),
      "should fail",
      `mut-b-foreign-${suffix}`,
    );
    expect(foreignWorkspaceAppend.status).toBe(404);
    expect(foreignWorkspaceAppend.body).toEqual({ error: { code: "not-found" } });
    const foreignAccountAppend = await appendEncrypted(
      userB,
      keyAcctA.key,
      accountMeta(`rec-b-foreign-account-${suffix}`),
      "should fail",
      `mut-b-foreign-account-${suffix}`,
    );
    expect(foreignAccountAppend.status).toBe(404);

    const directBForeShare = await createUserClient(config, userB.user.accessToken)
      .from("encrypted_records")
      .select("record_id");
    expect(directBForeShare.error).toBeNull();
    expect(directBForeShare.data).toEqual([]);

    // GET records returns stored envelopes with acks and decrypts to the original plaintext.
    const listWsResult = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(listWsResult.status).toBe(200);
    const listWs = listWsResult.body as ListResponse;
    expect(listWs.hasMore).toBe(false);
    expect(listWs.nextCursor).toBeNull();
    expect(listWs.records.map((record) => record.recordId)).toEqual([recW1, recW2]);
    expect(listWs.records.map((record) => record.ack?.serverCursor)).toEqual(["1", "2"]);
    expect(listWs.records[0]?.workspaceId).toBe(wsA);
    expect(listWs.records[0]?.accountId).toBeUndefined();
    const decryptedW1 = await decryptRecordPayload(keyWsAFromBootstrap, listWs.records[0]);
    expect(new TextDecoder().decode(decryptedW1)).toBe("synthetic ledger workspace one");
    const decryptedW2 = await decryptRecordPayload(keyWsAFromBootstrap, listWs.records[1]);
    expect(new TextDecoder().decode(decryptedW2)).toBe("synthetic ledger workspace two");

    const listAcctResult = await callHandler(recordsHandler, {
      path: `/api/records?scope=account&scopeId=${acctA}`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(listAcctResult.status).toBe(200);
    const listAcct = listAcctResult.body as ListResponse;
    expect(listAcct.records.map((record) => record.recordId)).toEqual([recA1, recA2, `rec-a3-${suffix}`]);
    expect(listAcct.records[0]?.accountId).toBe(acctA);
    expect(listAcct.records[0]?.workspaceId).toBeUndefined();
    expect(new TextDecoder().decode(await decryptRecordPayload(keyAcctAFromBootstrap, listAcct.records[0]))).toBe("synthetic ledger account one");
    expect(new TextDecoder().decode(await decryptRecordPayload(keyAcctAFromBootstrap, listAcct.records[1]))).toBe("synthetic account metadata record");

    // Pagination has no duplicates/skips and validates bounds.
    const recW3 = `rec-w3-${suffix}`;
    const recW4 = `rec-w4-${suffix}`;
    const recW5 = `rec-w5-${suffix}`;
    for (const [recordId, index] of [[recW3, 3], [recW4, 4], [recW5, 5]] as const) {
      const result = await appendEncrypted(
        userA,
        keyWsA.key,
        workspaceMeta(recordId),
        `synthetic page ${index}`,
        `mut-w${index}-${suffix}`,
      );
      expect(result.status).toBe(201);
    }

    const page1Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}&limit=2`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(page1Response.status).toBe(200);
    const page1 = page1Response.body as ListResponse;
    expect(page1.records.map((record) => record.recordId)).toEqual([recW1, recW2]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBe("2");

    const page2Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}&limit=2&cursor=${page1.nextCursor}`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(page2Response.status).toBe(200);
    const page2 = page2Response.body as ListResponse;
    expect(page2.records.map((record) => record.recordId)).toEqual([recW3, recW4]);
    expect(page2.hasMore).toBe(true);
    expect(page2.nextCursor).toBe("4");

    const page3Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}&limit=2&cursor=${page2.nextCursor}`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(page3Response.status).toBe(200);
    const page3 = page3Response.body as ListResponse;
    expect(page3.records.map((record) => record.recordId)).toEqual([recW5]);
    expect(page3.hasMore).toBe(false);
    expect(page3.nextCursor).toBeNull();

    const allScanned = [...page1.records, ...page2.records, ...page3.records];
    expect(new Set(allScanned.map((record) => record.recordId)).size).toBe(5);
    expect(allScanned.map((record) => record.ack?.serverCursor)).toEqual(["1", "2", "3", "4", "5"]);

    // Public limit cap 100 with internal 101-record probe.
    psqlLocal(`
      insert into public.workspaces (id, owner_user_id) values ('${wsLimit}', '${userA.user.userId}');
      insert into public.workspace_memberships (workspace_id, user_id, role, status)
        values ('${wsLimit}', '${userA.user.userId}', 'owner', 'active');
      insert into public.sync_cursors (scope, scope_id, workspace_id, last_cursor)
        values ('workspace', '${wsLimit}', '${wsLimit}', 101);
      insert into public.encrypted_records (
        record_id, actor_user_id, scope, scope_id, workspace_id, account_id, key_scope,
        mutation_id, envelope_version, schema_version, record_kind,
        crypto_algorithm_id, crypto_key_version, crypto_nonce, crypto_ciphertext, crypto_auth_tag,
        local_revision, server_revision, server_cursor
      )
      select
        'rec-bulk-${suffix}-' || g,
        '${userA.user.userId}',
        'workspace', '${wsLimit}', '${wsLimit}', null, 'workspace',
        'mut-bulk-${suffix}-' || g, 1, 1, 'workspace',
        'AES-256-GCM', 1, repeat('A', 16), 'AAAA', repeat('A', 22),
        1, 1, g
      from generate_series(1, 101) g;
    `);
    const limit100Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsLimit}&limit=100`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(limit100Response.status).toBe(200);
    const limit100 = limit100Response.body as ListResponse;
    expect(limit100.records).toHaveLength(100);
    expect(limit100.hasMore).toBe(true);
    expect(limit100.nextCursor).toBe("100");
    const limit100Next = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsLimit}&limit=100&cursor=100`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(limit100Next.status).toBe(200);
    const limit100NextBody = limit100Next.body as ListResponse;
    expect(limit100NextBody.records).toHaveLength(1);
    expect(limit100NextBody.hasMore).toBe(false);
    expect(limit100NextBody.nextCursor).toBeNull();

    // Exactly 100 records at limit=100 reports hasMore false and no next cursor.
    const wsExact = `ws-exact-${suffix}`;
    psqlLocal(`
      insert into public.workspaces (id, owner_user_id) values ('${wsExact}', '${userA.user.userId}');
      insert into public.workspace_memberships (workspace_id, user_id, role, status)
        values ('${wsExact}', '${userA.user.userId}', 'owner', 'active');
      insert into public.sync_cursors (scope, scope_id, workspace_id, last_cursor)
        values ('workspace', '${wsExact}', '${wsExact}', 100);
      insert into public.encrypted_records (
        record_id, actor_user_id, scope, scope_id, workspace_id, account_id, key_scope,
        mutation_id, envelope_version, schema_version, record_kind,
        crypto_algorithm_id, crypto_key_version, crypto_nonce, crypto_ciphertext, crypto_auth_tag,
        local_revision, server_revision, server_cursor
      )
      select
        'rec-exact-${suffix}-' || g,
        '${userA.user.userId}',
        'workspace', '${wsExact}', '${wsExact}', null, 'workspace',
        'mut-exact-${suffix}-' || g, 1, 1, 'workspace',
        'AES-256-GCM', 1, repeat('A', 16), 'AAAA', repeat('A', 22),
        1, 1, g
      from generate_series(1, 100) g;
    `);
    const exact100Response = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsExact}&limit=100`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(exact100Response.status).toBe(200);
    const exact100 = exact100Response.body as ListResponse;
    expect(exact100.records).toHaveLength(100);
    expect(exact100.hasMore).toBe(false);
    expect(exact100.nextCursor).toBeNull();
    expect(exact100.records[0]?.ack?.serverCursor).toBe("1");
    expect(exact100.records[99]?.ack?.serverCursor).toBe("100");

    // Large cursor values (> Number.MAX_SAFE_INTEGER) round-trip through append and list.
    const wsBig = `ws-big-${suffix}`;
    const keyWsBig = await createDataKey(userA, "workspace", wsBig, `key-ws-big-${suffix}`);
    const wsBigCreate = await callHandler(workspacesHandler, {
      method: "POST",
      path: "/api/workspaces",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body: { workspaceId: wsBig, workspaceKey: keyWsBig.bundle },
    });
    expect(wsBigCreate.status).toBe(201);
    psqlLocal(`
      update public.sync_cursors set last_cursor = 9007199254740993
      where scope = 'workspace' and scope_id = '${wsBig}';
    `);
    const recBig = `rec-big-${suffix}`;
    const bigAppend = await appendEncrypted(
      userA,
      keyWsBig.key,
      {
        envelopeVersion: 1,
        schemaVersion: 1,
        recordKind: "workspace",
        recordId: recBig,
        keyScope: "workspace",
        workspaceId: wsBig,
        keyVersion: 1,
      },
      "large cursor workspace record",
      `mut-big-${suffix}`,
    );
    expect(bigAppend.status).toBe(201);
    expect((bigAppend.body as RecordResponse).ack.serverCursor).toBe("9007199254740994");
    const bigPageResponse = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsBig}&cursor=9007199254740993&limit=1`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(bigPageResponse.status).toBe(200);
    const bigPage = bigPageResponse.body as ListResponse;
    expect(bigPage.records.map((record) => record.recordId)).toEqual([recBig]);
    expect(bigPage.records[0]?.ack?.serverCursor).toBe("9007199254740994");
    expect(bigPage.hasMore).toBe(false);
    expect(bigPage.nextCursor).toBeNull();
    const bigExhausted = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsBig}&cursor=9007199254740994&limit=50`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(bigExhausted.status).toBe(200);
    expect((bigExhausted.body as ListResponse).records).toEqual([]);
    expect((bigExhausted.body as ListResponse).nextCursor).toBeNull();

    for (const path of [
      `/api/records?scope=workspace&scopeId=${wsA}&limit=101`,
      `/api/records?scope=workspace&scopeId=${wsA}&limit=0`,
      `/api/records?scope=workspace&scopeId=${wsA}&limit=abc`,
      `/api/records?scope=bogus&scopeId=${wsA}`,
      `/api/records?scope=workspace&scopeId=`,
      `/api/records?scope=workspace&scopeId=${wsA}&cursor=bad`,
      `/api/records?scope=workspace&scopeId=${wsA}&cursor=99999999999999999999`,
    ]) {
      const invalidQuery = await callHandler(recordsHandler, {
        path,
        token: userA.user.accessToken,
        deviceId: userA.deviceId,
      });
      expect(invalidQuery.status).toBe(400);
      expect(invalidQuery.body).toEqual({ error: { code: "invalid-input" } });
    }

    const missingScope = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=ws-missing-${suffix}`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(missingScope.status).toBe(404);
    expect(missingScope.body).toEqual({ error: { code: "not-found" } });
    const bListWsA = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bListWsA.status).toBe(404);
    const bListAcctA = await callHandler(recordsHandler, {
      path: `/api/records?scope=account&scopeId=${acctA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bListAcctA.status).toBe(404);

    // Cross-scope cursor values do not cross scope filters.
    const acctCursorPage = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}&cursor=3`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(acctCursorPage.status).toBe(200);
    expect((acctCursorPage.body as ListResponse).records.map((record) => record.recordId)).toEqual([recW4, recW5]);
    expect((acctCursorPage.body as ListResponse).records.every((record) => record.keyScope === "workspace")).toBe(true);

    // Read-only active account share into B's active workspace; revoking share/membership removes access.
    psqlLocal(`
      insert into public.account_shares (account_id, workspace_id, shared_by_user_id, status)
      values ('${acctA}', '${wsB}', '${userA.user.userId}', 'active');
    `);
    const bSharedAcct = await callHandler(recordsHandler, {
      path: `/api/records?scope=account&scopeId=${acctA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bSharedAcct.status).toBe(200);
    const bSharedAcctBody = bSharedAcct.body as ListResponse;
    expect(bSharedAcctBody.records.map((record) => record.recordId)).toEqual([recA1, recA2, `rec-a3-${suffix}`]);
    expect(bSharedAcctBody.records.every((record) => record.accountId === acctA && record.workspaceId === undefined)).toBe(true);
    const bListWsAStill = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bListWsAStill.status).toBe(404);

    const bShareWrite = await appendEncrypted(
      userB,
      keyAcctA.key,
      accountMeta(`rec-b-share-write-${suffix}`),
      "share writers are read-only",
      `mut-b-share-write-${suffix}`,
    );
    expect(bShareWrite.status).toBe(403);
    expect(bShareWrite.body).toEqual({ error: { code: "forbidden" } });

    const directBShared = await createUserClient(config, userB.user.accessToken)
      .from("encrypted_records")
      .select("record_id")
      .eq("scope", "account")
      .eq("scope_id", acctA);
    expect(directBShared.error).toBeNull();
    expect((directBShared.data ?? []).length).toBeGreaterThan(0);
    const directInsert = await createUserClient(config, userB.user.accessToken)
      .from("encrypted_records")
      .insert({
        record_id: "direct-forbidden",
        actor_user_id: userB.user.userId,
        scope: "account",
        scope_id: acctA,
        account_id: acctA,
        key_scope: "account",
        mutation_id: "direct-forbidden",
        envelope_version: 1,
        schema_version: 1,
        record_kind: "ledger-entry",
        crypto_algorithm_id: "AES-256-GCM",
        crypto_key_version: 1,
        crypto_nonce: "A".repeat(16),
        crypto_ciphertext: "AAAA",
        crypto_auth_tag: "A".repeat(22),
        local_revision: 1,
        server_cursor: 999999,
      });
    expect(directInsert.error?.code).toBe("42501");

    psqlLocal(`
      update public.workspace_memberships set status = 'revoked', revoked_at = now()
      where workspace_id = '${wsB}' and user_id = '${userB.user.userId}';
    `);
    const bAfterMembershipRevoked = await callHandler(recordsHandler, {
      path: `/api/records?scope=account&scopeId=${acctA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bAfterMembershipRevoked.status).toBe(404);
    psqlLocal(`
      update public.workspace_memberships set status = 'active', revoked_at = null
      where workspace_id = '${wsB}' and user_id = '${userB.user.userId}';
      update public.account_shares set status = 'revoked', revoked_at = now()
      where account_id = '${acctA}' and workspace_id = '${wsB}';
    `);
    const bAfterShareRevoked = await callHandler(recordsHandler, {
      path: `/api/records?scope=account&scopeId=${acctA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bAfterShareRevoked.status).toBe(404);

    // Non-owner active workspace member can read but not write.
    psqlLocal(`
      insert into public.workspace_memberships (workspace_id, user_id, role, status)
      values ('${wsA}', '${userB.user.userId}', 'member', 'active');
    `);
    const bMemberRead = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bMemberRead.status).toBe(200);
    expect((bMemberRead.body as ListResponse).records.length).toBe(5);
    const bMemberWrite = await appendEncrypted(
      userB,
      keyWsA.key,
      workspaceMeta(`rec-b-member-write-${suffix}`),
      "member writes forbidden",
      `mut-b-member-write-${suffix}`,
    );
    expect(bMemberWrite.status).toBe(403);
    expect(bMemberWrite.body).toEqual({ error: { code: "forbidden" } });
    psqlLocal(`
      update public.workspace_memberships set status = 'revoked', revoked_at = now()
      where workspace_id = '${wsA}' and user_id = '${userB.user.userId}';
    `);
    const bAfterWsMembershipRevoked = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bAfterWsMembershipRevoked.status).toBe(404);

    // Concurrent duplicate submissions converge to one row and one ack.
    const concDupRec = `rec-dup-${suffix}`;
    const concDupMut = `mut-dup-${suffix}`;
    const concDupMeta = workspaceMeta(concDupRec);
    const concDupPayload = await encryptRecordPayload(
      keyWsA.key,
      concDupMeta,
      new TextEncoder().encode("concurrent duplicate"),
    );
    const concDupBody = envelopeBody(concDupMeta, concDupPayload, concDupMut);
    const concDupResponses = await Promise.all(
      Array.from({ length: 4 }, () => callHandler(recordsHandler, {
        method: "POST",
        path: "/api/records",
        token: userA.user.accessToken,
        deviceId: userA.deviceId,
        body: concDupBody,
      })),
    );
    const concDupAcks = concDupResponses.map((response) => (response.body as RecordResponse).ack);
    expect(concDupResponses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(concDupResponses.filter((response) => response.status === 200)).toHaveLength(3);
    expect(new Set(concDupAcks.map((ack) => `${ack.serverCursor}|${ack.serverRevision}`)).size).toBe(1);
    const dupScan = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}&limit=100`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    const dupRecords = (dupScan.body as ListResponse).records.filter((record) => record.recordId === concDupRec);
    expect(dupRecords).toHaveLength(1);
    expect(dupRecords[0]?.ack?.serverCursor).toBe(concDupAcks[0]?.serverCursor);

    // Concurrent distinct inserts get unique ordered cursors and a full scan sees all.
    const concurrentRecords = Array.from({ length: 5 }, (_, index) => `rec-conc-${suffix}-${index}`);
    const concurrentBodies = await Promise.all(concurrentRecords.map(async (recordId, index) => {
      const metadata = workspaceMeta(recordId);
      const payload = await encryptRecordPayload(keyWsA.key, metadata, new TextEncoder().encode(`concurrent ${index}`));
      return envelopeBody(metadata, payload, `mut-conc-${suffix}-${index}`);
    }));
    const concurrentResponses = await Promise.all(concurrentBodies.map((body) => callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body,
    })));
    expect(concurrentResponses.every((response) => response.status === 201)).toBe(true);
    const concurrentCursors = concurrentResponses.map((response) => Number((response.body as RecordResponse).ack.serverCursor));
    expect(new Set(concurrentCursors).size).toBe(5);
    const sortedCursors = [...concurrentCursors].sort((a, b) => a - b);
    for (let index = 1; index < sortedCursors.length; index += 1) {
      expect(sortedCursors[index]).toBe((sortedCursors[index - 1] as number) + 1);
    }
    const concurrentScan = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsA}&limit=100`,
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(concurrentScan.status).toBe(200);
    const scannedIds = new Set((concurrentScan.body as ListResponse).records.map((record) => record.recordId));
    for (const recordId of concurrentRecords) expect(scannedIds.has(recordId)).toBe(true);
    const scannedCursors = (concurrentScan.body as ListResponse).records.map((record) => Number(record.ack?.serverCursor));
    expect(new Set(scannedCursors).size).toBe(scannedCursors.length);
    expect([...scannedCursors].sort((a, b) => a - b)).toEqual(scannedCursors);

    // Account-scope concurrent distinct inserts get ordered account cursors separately.
    const accountConcurrent = Array.from({ length: 3 }, (_, index) => `rec-acct-conc-${suffix}-${index}`);
    const accountConcurrentBodies = await Promise.all(accountConcurrent.map(async (recordId, index) => {
      const metadata = accountMeta(recordId);
      const payload = await encryptRecordPayload(keyAcctA.key, metadata, new TextEncoder().encode(`account concurrent ${index}`));
      return envelopeBody(metadata, payload, `mut-acct-conc-${suffix}-${index}`);
    }));
    const accountConcurrentResponses = await Promise.all(accountConcurrentBodies.map((body) => callHandler(recordsHandler, {
      method: "POST",
      path: "/api/records",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
      body,
    })));
    expect(accountConcurrentResponses.every((response) => response.status === 201)).toBe(true);
    const accountConcurrentCursors = accountConcurrentResponses
      .map((response) => Number((response.body as RecordResponse).ack.serverCursor))
      .sort((a, b) => a - b);
    expect(accountConcurrentCursors).toEqual([4, 5, 6]);

    // Other user cannot use A's scope keys/cursor for writes or reads.
    const bWorkspaceList = await callHandler(recordsHandler, {
      path: `/api/records?scope=workspace&scopeId=${wsB}`,
      token: userB.user.accessToken,
      deviceId: userB.deviceId,
    });
    expect(bWorkspaceList.status).toBe(200);
    expect((bWorkspaceList.body as ListResponse).records).toEqual([]);

    expect(Object.keys(appendedW1.bodyObject)).not.toContain("ack");
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  }, 120000);
});
