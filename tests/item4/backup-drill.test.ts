// @vitest-environment node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import bootstrapHandler from "../../api/bootstrap";
import devicesHandler from "../../api/devices";
import identityKeysHandler from "../../api/identity-keys";
import type { EncryptedRecordEnvelope } from "../../src/domain/envelope";
import { importIdentityPrivateKeyPkcs8 } from "../../src/services/crypto/identityKey";
import { unwrapIdentityKeyPkcs8WithRecovery } from "../../src/services/crypto/identityWraps";
import { clearKeyStore, storeIdentityKey } from "../../src/services/crypto/keyStore";
import { decryptRecordPayload } from "../../src/services/crypto/recordCrypto";
import {
  ITEM4_ENABLED,
  callHandler,
  configureApiEnvironment,
  createPublishableClient,
  psqlLocal,
  runSupabaseCli,
  signInSyntheticUser,
  type LocalConfig,
} from "./helpers";
import {
  accountMetadata,
  appendRecordBody,
  createIdentityUser,
  createWorkspace,
  listRecordPage,
  makeRecordBody,
  unwrapBootstrapDataKey,
  workspaceMetadata,
  type IdentityUser,
  type ListResponse,
} from "./support";

const describeBackup = ITEM4_ENABLED && process.env.ITEM4_BACKUP_DRILL === "1" ? describe : describe.skip;

const LOCAL_DB_ENV = {
  PGPASSWORD: "postgres",
  PGCONNECT_TIMEOUT: "5",
  PATH: process.env.PATH ?? "",
};

const ITEM4_TABLES = [
  "workspaces",
  "workspace_memberships",
  "financial_accounts",
  "account_shares",
  "user_identity_keys",
  "devices",
  "data_keys",
  "wrapped_data_keys",
  "sync_cursors",
  "encrypted_records",
] as const;

function pgDumpLocal(filePath: string): void {
  execFileSync(
    "pg_dump",
    [
      "-h",
      "127.0.0.1",
      "-p",
      "54322",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "--data-only",
      "--no-owner",
      "--no-privileges",
      ...ITEM4_TABLES.map((table) => `--table=public.${table}`),
      "--table=auth.users",
      "--table=auth.identities",
      "-f",
      filePath,
    ],
    { env: LOCAL_DB_ENV, encoding: "utf8", timeout: 120000 },
  );
}

function psqlLocalFile(filePath: string): void {
  execFileSync(
    "psql",
    [
      "-h",
      "127.0.0.1",
      "-p",
      "54322",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-f",
      filePath,
    ],
    { env: LOCAL_DB_ENV, encoding: "utf8", timeout: 120000 },
  );
}

function fingerprint(records: EncryptedRecordEnvelope[]): string {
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

function withFreshSession(owner: IdentityUser, accessToken: string, deviceId: string, privateKey: CryptoKey): IdentityUser {
  return {
    ...owner,
    user: { ...owner.user, accessToken },
    deviceId,
    privateKey,
  };
}

describeBackup("Item 4 Phase 6 Scenario C: local dev backup and restore drill", () => {
  let config: LocalConfig;

  beforeAll(() => {
    config = configureApiEnvironment();
  });

  it("dumps synthetic local data, resets migrations, restores, and decrypts with a fresh client and recovery key", async () => {
    const suffix = randomUUID().slice(0, 8);
    const userA = await createIdentityUser(config, `p6c-${suffix}`);
    const wsA = `ws-c-${suffix}`;
    const acctA = `acct-c-${suffix}`;
    const keysA = await createWorkspace(userA, {
      workspaceId: wsA,
      accountId: acctA,
      dataKeyIdPrefix: `p6c-${suffix}`,
    });
    const recW = `rec-cw-${suffix}`;
    const recA = `rec-ca-${suffix}`;
    const plaintextW = `backup workspace ${suffix}`;
    const plaintextA = `backup ledger ${suffix}`;
    expect((await appendRecordBody(
      userA,
      await makeRecordBody(keysA.workspaceKey.key, workspaceMetadata(wsA, recW), plaintextW, `mut-cw-${suffix}`),
    )).status).toBe(201);
    expect((await appendRecordBody(
      userA,
      await makeRecordBody(keysA.accountKey!.key, accountMetadata(acctA, recA), plaintextA, `mut-ca-${suffix}`),
    )).status).toBe(201);

    const baselineWorkspace = (await listRecordPage(userA, "workspace", wsA)).body as ListResponse;
    const baselineAccount = (await listRecordPage(userA, "account", acctA)).body as ListResponse;
    const baselineIdentity = await callHandler(identityKeysHandler, {
      path: "/api/identity-keys",
      token: userA.user.accessToken,
      deviceId: userA.deviceId,
    });
    expect(baselineIdentity.status).toBe(200);
    const baselineIdentityBody = baselineIdentity.body as {
      identityPublicKey: string;
      revision: number;
      recoveryWrap: unknown;
    };
    expect(baselineIdentityBody.identityPublicKey).toBe(userA.publicKey);

    const backupDir = mkdtempSync(join(tmpdir(), "item4-backup-"));
    const dumpPath = join(backupDir, `local-dump-${suffix}.sql`);
    try {
      expect(resolve(backupDir).startsWith(resolve(process.cwd()))).toBe(false);
      pgDumpLocal(dumpPath);
      expect(existsSync(dumpPath)).toBe(true);
      expect(statSync(dumpPath).size).toBeGreaterThan(0);

      runSupabaseCli(["db", "reset"]);
      psqlLocal("select 1");
      psqlLocalFile(dumpPath);

      // Fresh client memory/session and a fresh empty key store.
      await clearKeyStore();
      const freshToken = await signInSyntheticUser(config, userA.user.email, userA.user.password);
      const authClient = createPublishableClient(config);
      const userResult = await authClient.auth.getUser(freshToken);
      expect(userResult.error).toBeNull();
      expect(userResult.data.user?.id).toBe(userA.user.userId);

      const freshDevice = `dev-restore-${suffix}`;
      const registerDevice = await callHandler(devicesHandler, {
        method: "POST",
        path: "/api/devices",
        token: freshToken,
        body: { deviceId: freshDevice },
      });
      expect(registerDevice.status).toBe(201);

      const restoredIdentityResponse = await callHandler(identityKeysHandler, {
        path: "/api/identity-keys",
        token: freshToken,
        deviceId: freshDevice,
      });
      expect(restoredIdentityResponse.status).toBe(200);
      const restoredIdentity = restoredIdentityResponse.body as {
        identityPublicKey: string;
        revision: number;
        recoveryWrap: unknown;
      };
      expect(restoredIdentity.identityPublicKey).toBe(baselineIdentityBody.identityPublicKey);
      expect(restoredIdentity.revision).toBe(baselineIdentityBody.revision);
      expect(restoredIdentity.recoveryWrap).toEqual(baselineIdentityBody.recoveryWrap);

      const restoredPkcs8 = await unwrapIdentityKeyPkcs8WithRecovery(
        restoredIdentity.recoveryWrap,
        userA.recoveryKeyEncoded,
        { userId: userA.user.userId, keyVersion: 1 },
      );
      expect(restoredPkcs8).toEqual(userA.pkcs8);
      const restoredPrivate = await importIdentityPrivateKeyPkcs8(restoredPkcs8);
      expect(restoredPrivate.extractable).toBe(false);
      await storeIdentityKey({
        userId: userA.user.userId,
        publicKey: restoredIdentity.identityPublicKey,
        keyVersion: 1,
        privateKey: restoredPrivate,
      });

      const restoredOwner = withFreshSession(userA, freshToken, freshDevice, restoredPrivate);
      const restoredWorkspaceKey = await unwrapBootstrapDataKey(
        restoredOwner,
        keysA.workspaceKey.dataKeyId,
        "workspace",
        wsA,
      );
      const restoredAccountKey = await unwrapBootstrapDataKey(
        restoredOwner,
        keysA.accountKey!.dataKeyId,
        "account",
        acctA,
      );

      const restoredWorkspaceList = await listRecordPage(restoredOwner, "workspace", wsA);
      expect(restoredWorkspaceList.status).toBe(200);
      expect(fingerprint((restoredWorkspaceList.body as ListResponse).records)).toBe(fingerprint(baselineWorkspace.records));
      const restoredAccountList = await listRecordPage(restoredOwner, "account", acctA);
      expect(restoredAccountList.status).toBe(200);
      expect(fingerprint((restoredAccountList.body as ListResponse).records)).toBe(fingerprint(baselineAccount.records));

      expect(new TextDecoder().decode(
        await decryptRecordPayload(
          restoredWorkspaceKey,
          (restoredWorkspaceList.body as ListResponse).records.find((record) => record.recordId === recW),
        ),
      )).toBe(plaintextW);
      expect(new TextDecoder().decode(
        await decryptRecordPayload(
          restoredAccountKey,
          (restoredAccountList.body as ListResponse).records.find((record) => record.recordId === recA),
        ),
      )).toBe(plaintextA);

      // Stored ciphertext and cursors are unchanged; fresh device rejected after revoke.
      expect((restoredWorkspaceList.body as ListResponse).records.find((record) => record.recordId === recW)?.crypto.ciphertext)
        .toBe(baselineWorkspace.records.find((record) => record.recordId === recW)?.crypto.ciphertext);
      expect((restoredWorkspaceList.body as ListResponse).records.find((record) => record.recordId === recW)?.ack?.serverCursor)
        .toBe(baselineWorkspace.records.find((record) => record.recordId === recW)?.ack?.serverCursor);
      const revokedDevice = `dev-restore-revoked-${suffix}`;
      const secondDevice = await callHandler(devicesHandler, {
        method: "POST",
        path: "/api/devices",
        token: freshToken,
        body: { deviceId: revokedDevice },
      });
      expect(secondDevice.status).toBe(201);
      const revoke = await callHandler(devicesHandler, {
        method: "DELETE",
        path: `/api/devices?deviceId=${revokedDevice}`,
        token: freshToken,
        deviceId: freshDevice,
      });
      expect(revoke.status).toBe(200);
      const rejected = await callHandler(bootstrapHandler, {
        path: "/api/bootstrap",
        token: freshToken,
        deviceId: revokedDevice,
      });
      expect(rejected.status).toBe(403);
    } finally {
      await clearKeyStore();
      rmSync(backupDir, { recursive: true, force: true });
    }
  }, 300000);
});
