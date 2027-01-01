import { branch } from "./branches";
import { desk, management, owners } from "../domain/access";
import { formatBranchLocalDateTime, gymDay, parseDeviceLocalPunchAt } from "../domain/dates";
import { identify, type Context, type Route } from "../api/context";
import { choice, day, integer, json, limit, optional, queryKeys, string } from "../api/input";
import { conflict, forbidden, invalid, missing, Problem } from "../api/problem";
import { id } from "../platform/crypto";
import {
  decryptApiKey,
  encryptApiKey,
  idmsAddUser,
  idmsDeleteUser,
  idmsGetCommands,
  idmsGetDeviceList,
  idmsGetPunchData,
  idmsGetUserDetails,
  idmsPullLogs,
  idmsSyncTime,
  maskApiKey,
  normalizeIdmsBaseUrl,
  type IdmsConnectionConfig,
} from "../platform/biometric-idms";
import {
  assertStrongConnectorSecret,
  redactUpstreamMessage,
} from "../platform/outbound-security";
import { classifyBiometricPunch } from "../platform/biometric-punches";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { throttle } from "./identity/credentials";
import { member, memberAccess } from "./members";
import {
  evaluateAccess,
  sameDeviceWindow,
  type AccessFacts,
  type AccessDecision,
  type AccessPolicy,
  type DeviceMode,
} from "../domain/access-rules";
import {
  evaluateAndStore,
  loadAccessFacts,
  loadAccessPolicy,
  type AccessBranch,
  type EvaluatedMember,
} from "../services/member-access";
import { reconcileMember } from "./memberships";
import { can } from "../../lib/access/permissions";

interface ConnectorRow {
  branch_id: string;
  provider: string;
  base_url: string;
  api_key_ciphertext: string;
  api_key_mask: string;
  allow_lan_http: boolean;
  enabled: boolean;
  last_tested_at: Date | null;
  last_error: string | null;
  version: number;
  updated_at: Date;
}

interface DeviceRow {
  id: string;
  vendorDeviceId: number | null;
  serialNumber: string;
  deviceName: string;
  deviceIp: string | null;
  status: string;
  userCount: number;
  faceCount: number;
  fingerCount: number;
  lastConnectedAt: string | null;
  lastLogAt: string | null;
  lastSyncedAt: Date;
  revokedAt: Date | null;
  version: number;
}

const DATETIME_LOCAL_SPACE = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?$/;

async function loadActiveConnector(context: Context): Promise<{ row: ConnectorRow; config: IdmsConnectionConfig }> {
  const { branchId } = identify(context);
  const row = await context.db.one<ConnectorRow>(
    `SELECT branch_id, provider, base_url, api_key_ciphertext, api_key_mask, allow_lan_http,
       enabled, last_tested_at, last_error, version, updated_at
     FROM forge.biometric_connectors WHERE branch_id=$1`,
    [branchId],
  );
  if (!row || !row.enabled) {
    throw new Problem(
      409,
      "biometric-not-configured",
      "Configure and enable the TimeWatch iDMS biometric connector in Settings -> Integrations first.",
    );
  }
  return {
    row,
    config: {
      baseUrl: row.base_url,
      apiKey: decryptApiKey(row.api_key_ciphertext, `biometric:${branchId}`),
      allowLanHttp: row.allow_lan_http,
    },
  };
}

async function listBranchDevices(context: Context, branchId: string): Promise<DeviceRow[]> {
  return context.db.rows<DeviceRow>(
    `SELECT id, vendor_device_id AS "vendorDeviceId", serial_number AS "serialNumber",
       device_name AS "deviceName", device_ip AS "deviceIp", status,
       user_count AS "userCount", face_count AS "faceCount", finger_count AS "fingerCount",
       last_connected_at AS "lastConnectedAt", last_log_at AS "lastLogAt",
       last_synced_at AS "lastSyncedAt", revoked_at AS "revokedAt", version
     FROM forge.biometric_devices WHERE branch_id=$1 ORDER BY device_name, serial_number`,
    [branchId],
  );
}

async function getBiometricState(context: Context) {
  queryKeys(context, []);
  const { branchId } = identify(context);
  const connector = await context.db.one<ConnectorRow>(
    `SELECT branch_id, provider, base_url, api_key_mask, allow_lan_http,
       enabled, last_tested_at, last_error, version, updated_at
     FROM forge.biometric_connectors WHERE branch_id=$1`,
    [branchId],
  );
  const devices = await listBranchDevices(context, branchId);
  return {
    connector: connector
      ? {
          provider: connector.provider,
          baseUrl: connector.base_url,
          apiKeyMask: connector.api_key_mask,
          allowLanHttp: connector.allow_lan_http,
          enabled: connector.enabled,
          lastTestedAt: connector.last_tested_at,
          lastError: connector.last_error,
          version: connector.version,
          updatedAt: connector.updated_at,
        }
      : null,
    devices,
  };
}

async function upsertBiometricConnector(context: Context) {
  const actor = identify(context);
  await throttle(context, "bio-connector-write", actor.branchId, 10, "global");
  const input = await json(context);
  const allowLanHttp = input.allowLanHttp === true;
  const enabled = input.enabled !== false;
  const baseUrl = normalizeIdmsBaseUrl(string(input.baseUrl, "baseUrl", 500), allowLanHttp);
  const rawApiKey = optional(input.apiKey, "apiKey", 300);

  const validatedApiKey = rawApiKey
    ? assertStrongConnectorSecret(rawApiKey, 12, "Biometric gateway API key")
    : null;

  return context.db.transaction(async () => {
    const existing = await context.db.one<ConnectorRow>(
      "SELECT branch_id, api_key_ciphertext, api_key_mask, version FROM forge.biometric_connectors WHERE branch_id=$1 FOR UPDATE",
      [actor.branchId],
    );
    if (!existing && !validatedApiKey) {
      invalid("An API key secret is required when setting up the biometric gateway for the first time.");
    }
    const ciphertext = validatedApiKey
      ? encryptApiKey(validatedApiKey, `biometric:${actor.branchId}`)
      : existing!.api_key_ciphertext;
    const mask = validatedApiKey ? maskApiKey(validatedApiKey) : existing!.api_key_mask;
    const nextVersion = (existing?.version ?? 0) + 1;

    await context.db.rows(
      `INSERT INTO forge.biometric_connectors
         (branch_id, provider, base_url, api_key_ciphertext, api_key_mask, allow_lan_http, enabled,
          last_error, version, updated_by, updated_at, created_at)
       VALUES ($1, 'timewatch_idms', $2, $3, $4, $5, $6, NULL, $7, $8, now(), now())
       ON CONFLICT (branch_id) DO UPDATE SET
         base_url = excluded.base_url,
         api_key_ciphertext = excluded.api_key_ciphertext,
         api_key_mask = excluded.api_key_mask,
         allow_lan_http = excluded.allow_lan_http,
         enabled = excluded.enabled,
         last_error = NULL,
         version = biometric_connectors.version + 1,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      [actor.branchId, baseUrl, ciphertext, mask, allowLanHttp, enabled, nextVersion, actor.userId],
    );
    await audit(context, "biometric.connector_updated", "branch", actor.branchId, {
      provider: "timewatch_idms",
      enabled,
      allowLanHttp,
      keyRotated: Boolean(rawApiKey),
    });

    const updated = await getBiometricState(context);
    return updated;
  });
}

async function syncDevices(context: Context) {
  const actor = identify(context);
  const { config } = await loadActiveConnector(context);
  const serialFilter = optional(context.query.get("serial"), "serial", 128);

  try {
    const { message, devices } = await idmsGetDeviceList(config, serialFilter);
    const now = new Date();
    await context.db.transaction(async () => {
      for (const dev of devices) {
        const serial = typeof dev.SerialNumber === "string" ? dev.SerialNumber.trim().slice(0, 128) : "";
        if (!serial) continue;
        await context.db.rows(
          `INSERT INTO forge.biometric_devices
             (id, branch_id, vendor_device_id, serial_number, device_name, device_ip, status,
              user_count, face_count, finger_count, last_connected_at, last_log_at, last_synced_at, version, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 1, $13)
           ON CONFLICT (branch_id, serial_number) DO UPDATE SET
             vendor_device_id = excluded.vendor_device_id,
             device_name = excluded.device_name,
             device_ip = excluded.device_ip,
             status = excluded.status,
             user_count = excluded.user_count,
             face_count = excluded.face_count,
             finger_count = excluded.finger_count,
             last_connected_at = excluded.last_connected_at,
             last_log_at = excluded.last_log_at,
             last_synced_at = excluded.last_synced_at,
             version = biometric_devices.version + 1`,
          [
            id("bdev"),
            actor.branchId,
            typeof dev.DeviceID === "number" ? dev.DeviceID : null,
            serial,
            (typeof dev.DeviceName === "string" && dev.DeviceName.trim() ? dev.DeviceName.trim() : serial).slice(0, 200),
            typeof dev.DeviceIP === "string" ? dev.DeviceIP.slice(0, 64) : null,
            typeof dev.Status === "string" ? dev.Status.slice(0, 32) : "Unknown",
            Number.isFinite(dev.UserCount) ? dev.UserCount : 0,
            Number.isFinite(dev.FaceCount) ? dev.FaceCount : 0,
            Number.isFinite(dev.FingerCount) ? dev.FingerCount : 0,
            typeof dev.LastConnected === "string" ? dev.LastConnected.slice(0, 64) : null,
            typeof dev.LastLog === "string" ? dev.LastLog.slice(0, 64) : null,
            now,
          ],
        );
      }
      await context.db.rows(
        "UPDATE forge.biometric_connectors SET last_tested_at=$2, last_error=NULL WHERE branch_id=$1",
        [actor.branchId, now],
      );
      await audit(context, "biometric.devices_synced", "branch", actor.branchId, { count: devices.length });
    });

    return {
      message,
      syncedCount: devices.length,
      devices: await listBranchDevices(context, actor.branchId),
    };
  } catch (err) {
    const rawMsg = err instanceof Problem ? err.message : "Device sync failed.";
    const safeMsg = redactUpstreamMessage(rawMsg, [config.apiKey]);
    await context.db.rows(
      "UPDATE forge.biometric_connectors SET last_tested_at=now(), last_error=$2 WHERE branch_id=$1",
      [actor.branchId, safeMsg],
    );
    throw err;
  }
}

async function verifyBranchDevice(context: Context, serial: string) {
  const { branchId } = identify(context);
  const dev = await context.db.one<{ serial_number: string; revoked_at: Date | null }>(
    "SELECT serial_number, revoked_at FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2",
    [branchId, serial],
  );
  if (!dev) missing("Biometric device not found in this branch. Run Sync Devices first.");
  if (dev.revoked_at) invalid("Biometric device credential has been revoked.");
  return dev.serial_number;
}

async function syncDeviceTime(context: Context) {
  const actor = identify(context);
  const serial = string(context.params.serial, "serial", 128);
  await verifyBranchDevice(context, serial);
  const { config } = await loadActiveConnector(context);
  const res = await idmsSyncTime(config, [serial]);
  await audit(context, "biometric.time_synced", "biometric_device", serial, { branchId: actor.branchId });
  return { serialNumber: serial, message: res.message };
}

async function pullDeviceLogs(context: Context) {
  const actor = identify(context);
  const serial = string(context.params.serial, "serial", 128);
  await verifyBranchDevice(context, serial);
  const input = await json(context).catch(() => ({} as Record<string, unknown>));
  const fromDate = optional(input.fromDate, "fromDate", 32);
  const toDate = optional(input.toDate, "toDate", 32);
  if (fromDate && !DATETIME_LOCAL_SPACE.test(fromDate)) {
    invalid("fromDate must match 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD HH:mm:ss'.");
  }
  if (toDate && !DATETIME_LOCAL_SPACE.test(toDate)) {
    invalid("toDate must match 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD HH:mm:ss'.");
  }
  const { config } = await loadActiveConnector(context);
  const res = await idmsPullLogs(config, { deviceList: [serial], fromDate, toDate });
  await audit(context, "biometric.logs_pulled", "biometric_device", serial, {
    branchId: actor.branchId,
    hasRange: Boolean(fromDate || toDate),
  });
  return { serialNumber: serial, message: res.message };
}

async function getCommands(context: Context) {
  queryKeys(context, ["executed", "serial"]);
  const serial = optional(context.query.get("serial"), "serial", 128);
  if (serial) await verifyBranchDevice(context, serial);
  const executedParam = (context.query.get("executed") ?? "false").toLowerCase();
  if (executedParam !== "true" && executedParam !== "false") {
    invalid("executed must be 'true' or 'false'.");
  }
  const { config } = await loadActiveConnector(context);
  const res = await idmsGetCommands(config, {
    executed: executedParam === "true",
    transferToDevice: serial,
  });
  return { message: res.message, items: res.commands };
}

interface MappingRow {
  id: string;
  memberId: string;
  memberCode: string;
  memberName: string;
  memberStatus: string;
  accessStatus: string;
  deviceSerial: string;
  deviceName: string | null;
  deviceRevokedAt: Date | null;
  externalUserId: string;
  cardNumber: string | null;
  accessFrom: Date | null;
  accessTo: Date | null;
  syncStatus: string;
  lastSyncedAt: Date | null;
  lastError: string | null;
  updatedAt: Date;
}

async function fetchMappingById(context: Context, branchId: string, mappingId: string): Promise<MappingRow> {
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const row = await context.db.one<MappingRow>(
    `SELECT mp.id,
       mp.member_id AS "memberId",
       m.member_code AS "memberCode",
       trim(m.first_name || ' ' || m.last_name) AS "memberName",
       m.status AS "memberStatus",
       forge.member_access_status($1, m.id, $3) AS "accessStatus",
       mp.device_serial AS "deviceSerial",
       d.device_name AS "deviceName",
       d.revoked_at AS "deviceRevokedAt",
       mp.external_user_id AS "externalUserId",
       mp.card_number AS "cardNumber",
       mp.access_from AS "accessFrom",
       mp.access_to AS "accessTo",
       mp.sync_status AS "syncStatus",
       mp.last_synced_at AS "lastSyncedAt",
       mp.last_error AS "lastError",
       mp.updated_at AS "updatedAt"
     FROM forge.biometric_member_mappings mp
     JOIN forge.members m ON m.id = mp.member_id
     LEFT JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
     WHERE mp.branch_id = $1 AND mp.id = $2`,
    [branchId, mappingId, today],
  );
  if (!row) missing("Biometric student mapping not found.");
  return row;
}

interface DeviceMapping {
  id: string;
  memberId: string;
  deviceSerial: string;
  externalUserId: string;
  cardNumber: string | null;
  accessFrom: Date | null;
  accessTo: Date | null;
  syncStatus: string;
  fullName: string;
  memberCode: string;
}

type PushOutcome = { ok: true; eligible: boolean; pushed: boolean } | { ok: false; error: string; problem: unknown };

/** Programs one device user to match the access decision. Skips the call when the device already matches. */
async function pushDecisionToMapping(
  context: Context,
  config: IdmsConnectionConfig,
  timeZone: string,
  deviceMode: DeviceMode,
  mapping: DeviceMapping,
  decision: AccessDecision,
  force: boolean,
): Promise<PushOutcome> {
  const now = new Date();
  const desired = decision.device;
  if (!force && sameDeviceWindow(desired, { from: mapping.accessFrom, to: mapping.accessTo, status: mapping.syncStatus }, now)) {
    return { ok: true, eligible: Boolean(desired), pushed: false };
  }
  try {
    if (desired || deviceMode !== "delete") {
      // Blocked in validity mode: keep the user and their fingerprints, but end the validity a minute ago.
      const window = desired ?? { from: new Date(now.getTime() - 2 * 86_400_000), to: new Date(now.getTime() - 60_000) };
      await idmsAddUser(config, {
        userId: mapping.externalUserId,
        name: mapping.fullName.slice(0, 64) || mapping.memberCode,
        deviceId: mapping.deviceSerial,
        accesstimeFrom: formatBranchLocalDateTime(timeZone, window.from),
        accesstimeTo: formatBranchLocalDateTime(timeZone, window.to),
        card: mapping.cardNumber,
      });
      await context.db.rows(
        `UPDATE forge.biometric_member_mappings
         SET access_from=$2, access_to=$3, sync_status='synced', last_synced_at=$4, last_error=NULL, updated_at=$4
         WHERE id=$1`,
        [mapping.id, window.from, window.to, now],
      );
    } else {
      await idmsDeleteUser(config, { userId: mapping.externalUserId, deviceId: mapping.deviceSerial });
      await context.db.rows(
        `UPDATE forge.biometric_member_mappings
         SET access_from=NULL, access_to=NULL, sync_status='suspended', last_synced_at=$2, last_error=NULL, updated_at=$2
         WHERE id=$1`,
        [mapping.id, now],
      );
    }
    return { ok: true, eligible: Boolean(desired), pushed: true };
  } catch (err) {
    const rawErr = err instanceof Problem ? err.message : "Device sync failed.";
    const safeErr = redactUpstreamMessage(rawErr, [config.apiKey]);
    await context.db.rows(
      `UPDATE forge.biometric_member_mappings SET sync_status='failed', last_error=$2, updated_at=$3 WHERE id=$1`,
      [mapping.id, safeErr, now],
    );
    return { ok: false, error: safeErr, problem: err };
  }
}

async function loadConnectorConfig(context: Context, branchId: string): Promise<IdmsConnectionConfig | null> {
  const connector = await context.db.one<ConnectorRow>(
    "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1",
    [branchId],
  );
  if (!connector?.enabled) return null;
  return {
    baseUrl: connector.base_url,
    apiKey: decryptApiKey(connector.api_key_ciphertext, `biometric:${branchId}`),
    allowLanHttp: connector.allow_lan_http,
  };
}

async function loadDeviceMappings(context: Context, branchId: string, memberIds: string[], mappingId?: string): Promise<DeviceMapping[]> {
  return context.db.rows<DeviceMapping>(
    `SELECT mp.id, mp.member_id AS "memberId", mp.device_serial AS "deviceSerial",
       mp.external_user_id AS "externalUserId", mp.card_number AS "cardNumber",
       mp.access_from AS "accessFrom", mp.access_to AS "accessTo", mp.sync_status AS "syncStatus",
       trim(m.first_name || ' ' || m.last_name) AS "fullName", m.member_code AS "memberCode"
     FROM forge.biometric_member_mappings mp
     JOIN forge.members m ON m.id = mp.member_id
     JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
     WHERE mp.branch_id = $1 AND mp.member_id = ANY($2::text[]) AND d.revoked_at IS NULL
       AND ($3::text IS NULL OR mp.id = $3)
     ORDER BY mp.updated_at`,
    [branchId, memberIds, mappingId ?? null],
  );
}

export interface DeviceSyncSummary { pushed: number; skipped: number; failed: number; deferred: number; lastProblem: unknown }

/**
 * Brings the biometric devices in line with already-evaluated access decisions.
 * At most `maxPushes` gateway calls are made so one Worker request stays within its limits;
 * the rest are left for the next scheduler run.
 */
export async function syncDecisionsToDevices(
  context: Context,
  branch: AccessBranch,
  policy: AccessPolicy,
  evaluated: EvaluatedMember[],
  options: { force?: boolean; maxPushes?: number; mappingId?: string } = {},
): Promise<DeviceSyncSummary> {
  const summary: DeviceSyncSummary = { pushed: 0, skipped: 0, failed: 0, deferred: 0, lastProblem: null };
  if (!evaluated.length) return summary;
  const config = await loadConnectorConfig(context, branch.id);
  if (!config) return summary;
  const byMember = new Map(evaluated.map((e) => [e.memberId, e.deviceDecision]));
  const mappings = await loadDeviceMappings(context, branch.id, [...byMember.keys()], options.mappingId);
  const maxPushes = options.maxPushes ?? Number.POSITIVE_INFINITY;
  const deferredMembers: string[] = [];
  for (const mapping of mappings) {
    const decision = byMember.get(mapping.memberId);
    if (!decision) continue;
    if (summary.pushed + summary.failed >= maxPushes) {
      summary.deferred += 1;
      deferredMembers.push(mapping.memberId);
      continue;
    }
    const out = await pushDecisionToMapping(context, config, branch.timeZone, policy.deviceMode, mapping, decision, Boolean(options.force));
    if (!out.ok) {
      summary.failed += 1;
      summary.lastProblem = out.problem;
    } else if (out.pushed) summary.pushed += 1;
    else summary.skipped += 1;
  }
  if (deferredMembers.length) {
    await context.db.rows(
      "UPDATE forge.member_access_state SET next_check_at=now() WHERE branch_id=$1 AND member_id = ANY($2::text[])",
      [branch.id, deferredMembers],
    );
  }
  return summary;
}

/** Re-checks one student now and updates their devices. Never throws. */
export async function refreshMemberAccessBestEffort(context: Context, branch: AccessBranch, memberId: string): Promise<void> {
  try {
    const { policy } = await loadAccessPolicy(context, branch.id);
    const evaluated = await evaluateAndStore(context, branch, policy, [memberId]);
    await syncDecisionsToDevices(context, branch, policy, evaluated);
  } catch {
    // Best-effort: the member stays due in member_access_state and the scheduler retries.
  }
}

/**
 * Best-effort post-commit hook triggered by membership/privacy lifecycle transitions.
 * Never throws so core membership/billing requests succeed even when LAN hardware is offline.
 */
export async function syncMemberBiometricsBestEffort(context: Context, memberId: string): Promise<void> {
  try {
    const b = await branch(context);
    await refreshMemberAccessBestEffort(context, { id: b.id, timeZone: b.timeZone }, memberId);
  } catch {
    // Lifecycle sync is intentionally best-effort.
  }
}

export async function deleteBiometricMappingsBestEffort(
  context: Context,
  mappings: Array<{ deviceSerial: string; externalUserId: string }>,
): Promise<void> {
  if (mappings.length === 0) return;
  try {
    const b = await branch(context);
    const connector = await context.db.one<ConnectorRow>(
      "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1",
      [b.id],
    );
    if (!connector?.enabled) return;

    const config: IdmsConnectionConfig = {
      baseUrl: connector.base_url,
      apiKey: decryptApiKey(connector.api_key_ciphertext, `biometric:${b.id}`),
      allowLanHttp: connector.allow_lan_http,
    };

    for (const mapping of mappings) {
      await idmsDeleteUser(config, {
        userId: mapping.externalUserId,
        deviceId: mapping.deviceSerial,
      }).catch(() => undefined);
    }
  } catch {
    // Best-effort hardware cleanup must not fail verified deletion after DB commit.
  }
}

async function listMemberMappings(context: Context) {
  queryKeys(context, ["serial", "memberId"]);
  const b = await branch(context);
  const serial = optional(context.query.get("serial"), "serial", 128);
  const memberId = optional(context.query.get("memberId"), "memberId", 64);
  const today = gymDay(b.timeZone);
  const items = await context.db.rows<MappingRow>(
    `SELECT mp.id,
       mp.member_id AS "memberId",
       m.member_code AS "memberCode",
       trim(m.first_name || ' ' || m.last_name) AS "memberName",
       m.status AS "memberStatus",
       forge.member_access_status($1, m.id, $2) AS "accessStatus",
       mp.device_serial AS "deviceSerial",
       d.device_name AS "deviceName",
       d.revoked_at AS "deviceRevokedAt",
       mp.external_user_id AS "externalUserId",
       mp.card_number AS "cardNumber",
       mp.access_from AS "accessFrom",
       mp.access_to AS "accessTo",
       mp.sync_status AS "syncStatus",
       mp.last_synced_at AS "lastSyncedAt",
       mp.last_error AS "lastError",
       mp.updated_at AS "updatedAt"
     FROM forge.biometric_member_mappings mp
     JOIN forge.members m ON m.id = mp.member_id
     LEFT JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
     WHERE mp.branch_id = $1
       AND ($3::text IS NULL OR mp.device_serial = $3)
       AND ($4::text IS NULL OR mp.member_id = $4)
     ORDER BY mp.updated_at DESC, mp.id`,
    [b.id, today, serial, memberId],
  );
  return { items };
}

/** Evaluates one student now and forces their device user(s) to match. */
async function pushMemberNow(context: Context, ref: AccessBranch, memberId: string, mappingId?: string) {
  const { policy } = await loadAccessPolicy(context, ref.id);
  const evaluated = await evaluateAndStore(context, ref, policy, [memberId]);
  const out = await syncDecisionsToDevices(context, ref, policy, evaluated, { force: true, mappingId });
  return { ...out, allowed: Boolean(evaluated[0]?.deviceDecision.device) };
}

async function enrollMemberMapping(context: Context) {
  identify(context);
  const b = await branch(context);
  const input = await json(context);
  const memberId = string(input.memberId, "memberId", 64);
  const serial = string(input.serial, "serial", 128);
  const requestedUserId = optional(input.externalUserId, "externalUserId", 64);
  const cardNumber = optional(input.cardNumber, "cardNumber", 64);

  await verifyBranchDevice(context, serial);
  await loadActiveConnector(context);
  const state = await context.db.one<{ memberStatus: string; memberCode: string }>(
    `SELECT status AS "memberStatus", member_code AS "memberCode" FROM forge.members WHERE branch_id=$1 AND id=$2`,
    [b.id, memberId],
  );
  if (!state) missing("Student not found.");
  if (state.memberStatus === "anonymized") {
    conflict("Anonymized students cannot be enrolled onto biometric hardware.");
  }
  const externalUserId = requestedUserId ?? state.memberCode;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(externalUserId)) {
    invalid("externalUserId may only contain letters, numbers, '-' or '_'.");
  }

  const now = new Date();
  const mappingId = await context.db.transaction(async () => {
    const conflictingUser = await context.db.one<{ member_id: string }>(
      `SELECT member_id FROM forge.biometric_member_mappings
       WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3 AND member_id<>$4`,
      [b.id, serial, externalUserId, memberId],
    );
    if (conflictingUser) {
      conflict(`Device user ID "${externalUserId}" is already assigned to another student on ${serial}.`);
    }

    const row = await context.db.one<{ id: string }>(
      `INSERT INTO forge.biometric_member_mappings
         (id, branch_id, member_id, device_serial, external_user_id, card_number, sync_status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $7)
       ON CONFLICT (branch_id, member_id, device_serial) DO UPDATE SET
         external_user_id = excluded.external_user_id,
         card_number = excluded.card_number,
         sync_status = 'pending',
         last_error = NULL,
         updated_at = excluded.updated_at
       RETURNING id`,
      [id("bm"), b.id, memberId, serial, externalUserId, cardNumber, now],
    );
    await audit(context, "biometric.member_mapped", "biometric_member_mapping", row!.id, {
      memberId,
      serial,
      externalUserId,
    });
    return row!.id;
  });

  const syncOutcome = await pushMemberNow(context, { id: b.id, timeZone: b.timeZone }, memberId, mappingId);

  const saved = await fetchMappingById(context, b.id, mappingId);
  if (syncOutcome.failed && syncOutcome.lastProblem instanceof Problem) {
    throw syncOutcome.lastProblem;
  }
  return {
    status: 201,
    location: `/api/v1/integrations/biometrics/mappings/${mappingId}`,
    body: { mapping: saved, synced: !syncOutcome.failed, activeAccess: !syncOutcome.failed && syncOutcome.allowed },
  };
}

async function resyncMemberMapping(context: Context) {
  identify(context);
  const b = await branch(context);
  const mappingId = string(context.params.id, "id", 64);
  const mapping = await fetchMappingById(context, b.id, mappingId);
  if (mapping.deviceRevokedAt) {
    invalid("Biometric device credential has been revoked.");
  }
  await loadActiveConnector(context);
  const outcome = await pushMemberNow(context, { id: b.id, timeZone: b.timeZone }, mapping.memberId, mapping.id);
  await audit(context, "biometric.member_resynced", "biometric_member_mapping", mapping.id, {
    memberId: mapping.memberId,
    serial: mapping.deviceSerial,
    ok: !outcome.failed,
  });
  if (outcome.failed && outcome.lastProblem instanceof Problem) {
    throw outcome.lastProblem;
  }
  return { mapping: await fetchMappingById(context, b.id, mapping.id) };
}

async function removeMemberMapping(context: Context) {
  queryKeys(context, ["force"]);
  const b = await branch(context);
  const mappingId = string(context.params.id, "id", 64);
  const force = context.query.get("force") === "true";
  const mapping = await fetchMappingById(context, b.id, mappingId);

  if (!force) {
    const connector = await context.db.one<ConnectorRow>(
      "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1",
      [b.id],
    );
    if (connector?.enabled && !mapping.deviceRevokedAt) {
      await idmsDeleteUser(
        {
          baseUrl: connector.base_url,
          apiKey: decryptApiKey(connector.api_key_ciphertext, `biometric:${b.id}`),
          allowLanHttp: connector.allow_lan_http,
        },
        { userId: mapping.externalUserId, deviceId: mapping.deviceSerial },
      );
    }
  }

  await context.db.rows("DELETE FROM forge.biometric_member_mappings WHERE id=$1 AND branch_id=$2", [mapping.id, b.id]);
  await audit(context, "biometric.member_removed", "biometric_member_mapping", mapping.id, {
    memberId: mapping.memberId,
    serial: mapping.deviceSerial,
    force,
  });
  return { deleted: true, id: mapping.id };
}

async function lookupDeviceUsers(context: Context) {
  const actor = identify(context);
  const input = await json(context);
  const serial = optional(input.serial, "serial", 128);
  const externalUserId = optional(input.externalUserId, "externalUserId", 64);
  if (!serial && !externalUserId) {
    invalid("Provide either device serial or externalUserId to inspect TimeWatch device users.");
  }
  if (serial) await verifyBranchDevice(context, serial);
  const { config } = await loadActiveConnector(context);
  const res = await idmsGetUserDetails(config, { deviceId: serial, userId: externalUserId });
  await audit(context, "biometric.device_users_inspected", "branch", actor.branchId, {
    serial: serial ?? "all",
    count: res.users.length,
  });
  return {
    message: res.message,
    items: res.users.map((u) => ({
      RowID: u.RowID ?? null,
      Name: u.Name,
      UserID: u.UserID,
      DeviceID: u.DeviceID,
      AccesstimeFrom: u.AccesstimeFrom ?? null,
      AccesstimeTo: u.AccesstimeTo ?? null,
      UpdatedOn: u.UpdatedOn ?? null,
      hasFaceTemplate: Boolean(u.FaceTemplate && u.FaceTemplate.length > 0),
      faceTemplateBytes: u.FaceTemplate ? u.FaceTemplate.length : 0,
    })),
  };
}

async function listPunches(context: Context) {
  queryKeys(context, ["status", "serial", "limit"]);
  const b = await branch(context);
  const status = optional(context.query.get("status"), "status", 32);
  const serial = optional(context.query.get("serial"), "serial", 128);
  const pageSize = limit(context, 100);

  const items = await context.db.rows<{
    id: string;
    deviceSerial: string;
    deviceName: string | null;
    externalUserId: string;
    punchTimeRaw: string;
    punchAt: Date;
    insertedOnRaw: string | null;
    inOutMode: string | null;
    verifyMode: string | null;
    memberId: string | null;
    memberCode: string | null;
    memberName: string | null;
    attendanceId: string | null;
    ingestStatus: string;
    reviewedBy: string | null;
    reviewedAt: Date | null;
    createdAt: Date;
  }>(
    `SELECT p.id,
       p.device_serial AS "deviceSerial",
       coalesce(d.device_name, p.device_name) AS "deviceName",
       p.external_user_id AS "externalUserId",
       p.punch_time_raw AS "punchTimeRaw",
       p.punch_at AS "punchAt",
       p.inserted_on_raw AS "insertedOnRaw",
       p.in_out_mode AS "inOutMode",
       p.verify_mode AS "verifyMode",
       p.member_id AS "memberId",
       m.member_code AS "memberCode",
       CASE WHEN m.id IS NOT NULL THEN trim(m.first_name || ' ' || m.last_name) ELSE NULL END AS "memberName",
       p.attendance_id AS "attendanceId",
       p.ingest_status AS "ingestStatus",
       p.reviewed_by AS "reviewedBy",
       p.reviewed_at AS "reviewedAt",
       p.created_at AS "createdAt"
     FROM forge.biometric_punch_events p
     LEFT JOIN forge.biometric_devices d ON d.branch_id = p.branch_id AND d.serial_number = p.device_serial
     LEFT JOIN forge.members m ON m.id = p.member_id AND m.branch_id = p.branch_id
     WHERE p.branch_id = $1
       AND ($2::text IS NULL OR $2 = 'all' OR ($2 = 'needs_review' AND p.ingest_status IN ('unmapped','clock_skew_review','rejected_policy','revoked_device')) OR p.ingest_status = $2)
       AND ($3::text IS NULL OR p.device_serial = $3)
     ORDER BY p.punch_at DESC, p.created_at DESC, p.id DESC
     LIMIT $4`,
    [b.id, status, serial, pageSize],
  );
  return { items };
}

async function ingestPunches(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "bio-punches-ingest", b.id, 10, "global");
  const input = await json(context).catch(() => ({} as Record<string, unknown>));
  const today = gymDay(b.timeZone);
  const fromDate = input.fromDate ? day(input.fromDate, "fromDate") : today;
  const toDate = input.toDate ? day(input.toDate, "toDate") : today;
  if (toDate < fromDate) invalid("toDate cannot precede fromDate.");
  const serial = optional(input.serial, "serial", 128);
  const externalUserId = optional(input.externalUserId, "externalUserId", 64);
  const maxSkewMinutes =
    input.maxSkewMinutes == null ? 5 : integer(input.maxSkewMinutes, "maxSkewMinutes", 1, 1440);

  if (serial) await verifyBranchDevice(context, serial);
  const { config } = await loadActiveConnector(context);
  const res = await idmsGetPunchData(config, {
    fromDate,
    toDate,
    deviceId: serial,
    userId: externalUserId,
  });

  const serverNow = new Date();
  const sortedPunches = [...res.punches].sort((left, right) => left.PunchTime.localeCompare(right.PunchTime));

  const summary = await context.db.transaction(async () => {
    const policyRow = await context.db.one<{ cooldown: number | null }>(
      "SELECT (value->>'duplicateCheckInMinutes')::int AS cooldown FROM forge.settings WHERE branch_id=$1 AND key='policies'",
      [b.id],
    );
    const cooldownMinutes = Math.max(0, policyRow?.cooldown ?? 60);
    const { policy: accessPolicy } = await loadAccessPolicy(context, b.id);
    const factsCache = new Map<string, AccessFacts | undefined>();

    const deviceRows = await context.db.rows<{ serial_number: string; revoked_at: Date | null }>(
      "SELECT serial_number, revoked_at FROM forge.biometric_devices WHERE branch_id=$1",
      [b.id],
    );
    const revokedSet = new Set(deviceRows.filter((d) => Boolean(d.revoked_at)).map((d) => d.serial_number));

    const counts = {
      fetched: sortedPunches.length,
      inserted: 0,
      replayedSkipped: 0,
      admitted: 0,
      needsReview: 0,
      cooldownDuplicates: 0,
    };

    for (const raw of sortedPunches) {
      const devSerial = String(raw.DeviceID ?? "").trim().slice(0, 128);
      const extUser = String(raw.UserID ?? "").trim().slice(0, 128);
      const rawTime = String(raw.PunchTime ?? "").trim().slice(0, 64);
      if (!devSerial || !extUser || !rawTime) continue;

      const mapped = await context.db.one<{
        memberId: string;
        memberStatus: string;
      }>(
        `SELECT mp.member_id AS "memberId", m.status AS "memberStatus"
         FROM forge.biometric_member_mappings mp
         JOIN forge.members m ON m.id = mp.member_id
         WHERE mp.branch_id = $1 AND mp.device_serial = $2 AND mp.external_user_id = $3`,
        [b.id, devSerial, extUser],
      );

      let accessStatus = "inactive";
      let lastCheckInAt: Date | null = null;
      let accessDecision: { allowed: boolean; reason: string } | null = null;
      const parsedPunch = parseDeviceLocalPunchAt(b.timeZone, rawTime);
      if (mapped) {
        const currentDay = gymDay(b.timeZone, serverNow);
        const punchDay = parsedPunch ? gymDay(b.timeZone, parsedPunch) : currentDay;
        await reconcileMember(context, b, mapped.memberId, currentDay);
        accessStatus = await memberAccess(context, mapped.memberId, punchDay);
        const prior = await context.db.one<{ checked_in_at: Date }>(
          `SELECT checked_in_at FROM forge.attendance
           WHERE branch_id = $1 AND member_id = $2 AND checked_in_at <= $3
           ORDER BY checked_in_at DESC LIMIT 1`,
          [b.id, mapped.memberId, parsedPunch ?? serverNow],
        );
        lastCheckInAt = prior?.checked_in_at ?? null;
        if (accessPolicy.enabled && parsedPunch) {
          if (!factsCache.has(mapped.memberId)) {
            const loaded = await loadAccessFacts(context, { id: b.id, timeZone: b.timeZone }, [mapped.memberId], parsedPunch);
            factsCache.set(mapped.memberId, loaded.get(mapped.memberId));
          }
          const facts = factsCache.get(mapped.memberId);
          if (facts) {
            const atPunch = evaluateAccess({ now: parsedPunch, timeZone: b.timeZone, policy: accessPolicy, facts });
            accessDecision = { allowed: atPunch.allowed, reason: atPunch.reason };
          }
        }
      }

      const decision = classifyBiometricPunch({
        branchTimeZone: b.timeZone,
        punchTimeRaw: rawTime,
        serverNow,
        maxFutureSkewMinutes: maxSkewMinutes,
        deviceRevoked: revokedSet.has(devSerial),
        mapping: mapped ? { ...mapped, accessStatus } : null,
        lastCheckInAt,
        cooldownMinutes,
        accessDecision,
      });

      const punchId = id("bp");
      const insertedEvent = await context.db.one<{ id: string }>(
        `INSERT INTO forge.biometric_punch_events
           (id, branch_id, device_serial, device_name, external_user_id, punch_time_raw, punch_at,
            inserted_on_raw, in_out_mode, verify_mode, member_id, ingest_status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
         ON CONFLICT (branch_id, device_serial, external_user_id, punch_time_raw) DO NOTHING
         RETURNING id`,
        [
          punchId,
          b.id,
          devSerial,
          raw.DeviceName ? String(raw.DeviceName).slice(0, 200) : null,
          extUser,
          rawTime,
          decision.punchAt,
          raw.InsertedOn ? String(raw.InsertedOn).slice(0, 64) : null,
          raw.InOutMode ? String(raw.InOutMode).slice(0, 32) : null,
          raw.VerifyMode ? String(raw.VerifyMode).slice(0, 64) : null,
          mapped?.memberId ?? null,
          decision.ingestStatus,
        ],
      );

      if (!insertedEvent) {
        counts.replayedSkipped += 1;
        continue;
      }
      counts.inserted += 1;

      if (decision.ingestStatus === "admitted" && mapped) {
        const attendanceId = id("att");
        await insert(context.db, "attendance", {
          id: attendanceId,
          branch_id: b.id,
          member_id: mapped.memberId,
          gym_day: decision.punchGymDay,
          checked_in_at: decision.punchAt,
          source: "biometric",
          override_reason: null,
          recorded_by: actor.userId,
          created_at: new Date(),
        });
        await context.db.rows("UPDATE forge.biometric_punch_events SET attendance_id=$2 WHERE id=$1", [
          punchId,
          attendanceId,
        ]);
        counts.admitted += 1;
      } else if (decision.ingestStatus === "cooldown_duplicate") {
        counts.cooldownDuplicates += 1;
      } else {
        counts.needsReview += 1;
      }
    }

    await audit(context, "biometric.punches_ingested", "branch", b.id, counts);
    return counts;
  });

  return { message: res.message, fromDate, toDate, ...summary };
}

async function resolvePunch(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  const punchId = string(context.params.id, "id", 64);
  const input = await json(context);
  const action = choice(input.action, "action", ["assign_and_admit", "admit_override", "dismiss"]);
  const overrideReason = optional(input.reason, "reason", 300);
  const targetMemberId = optional(input.memberId, "memberId", 64);

  return context.db.transaction(async () => {
    const punch = await context.db.one<{
      id: string;
      device_serial: string;
      external_user_id: string;
      punch_at: Date;
      member_id: string | null;
      ingest_status: string;
      attendance_id: string | null;
    }>(
      `SELECT id, device_serial, external_user_id, punch_at, member_id, ingest_status, attendance_id
       FROM forge.biometric_punch_events WHERE id=$1 AND branch_id=$2 FOR UPDATE`,
      [punchId, b.id],
    );
    if (!punch) missing("Biometric punch event not found.");
    if (["admitted", "resolved", "dismissed"].includes(punch.ingest_status) || punch.attendance_id) {
      conflict(`Punch event has already been handled (${punch.ingest_status}).`);
    }

    if (action === "dismiss") {
      await context.db.rows(
        "UPDATE forge.biometric_punch_events SET ingest_status='dismissed', reviewed_by=$2, reviewed_at=now() WHERE id=$1",
        [punch.id, actor.userId],
      );
      await audit(context, "biometric.punch_resolved", "biometric_punch_event", punch.id, { action: "dismiss" });
      return { id: punch.id, ingestStatus: "dismissed", attendanceId: null };
    }

    const resolvedMemberId = targetMemberId ?? punch.member_id;
    if (!resolvedMemberId) {
      invalid("Select a Forge student to admit this punch.");
    }
    const m = await member(context, resolvedMemberId, { lock: true });
    if (m.status === "anonymized") conflict("Anonymized students cannot check in.");

    const today = gymDay(b.timeZone, punch.punch_at);
    await reconcileMember(context, b, m.id, today);
    const active = (await memberAccess(context, m.id, today)) === "active";

    if (action === "assign_and_admit" && !active) {
      conflict("Student has no active enrolment covering this punch date. Use Management Override with a reason.");
    }
    if (action === "admit_override") {
      if (!overrideReason || overrideReason.length < 3) {
        invalid("A documented reason is required for override admission.");
      }
      if (!active && !can(actor, "attendance.override")) {
        forbidden("Only Super admins or Branch admins may admit inactive/frozen biometric punches via override.");
      }
    }

    if (targetMemberId) {
      if (!can(actor, "biometrics.manage")) {
        forbidden("Only Super admins or Branch admins may create or overwrite biometric student mappings.");
      }
      await context.db.rows(
        `INSERT INTO forge.biometric_member_mappings
           (id, branch_id, member_id, device_serial, external_user_id, sync_status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'pending', now(), now())
         ON CONFLICT (branch_id, device_serial, external_user_id) DO UPDATE SET
           member_id = excluded.member_id, updated_at = now()`,
        [id("bm"), b.id, m.id, punch.device_serial, punch.external_user_id],
      );
    }

    const attendanceId = id("att");
    await insert(context.db, "attendance", {
      id: attendanceId,
      branch_id: b.id,
      member_id: m.id,
      gym_day: today,
      checked_in_at: punch.punch_at,
      source: "biometric",
      override_reason: action === "admit_override" ? overrideReason : "Manual biometric punch review",
      recorded_by: actor.userId,
      created_at: new Date(),
    });

    await context.db.rows(
      `UPDATE forge.biometric_punch_events
       SET member_id=$2, attendance_id=$3, ingest_status='resolved', reviewed_by=$4, reviewed_at=now()
       WHERE id=$1`,
      [punch.id, m.id, attendanceId, actor.userId],
    );
    await audit(context, "biometric.punch_resolved", "biometric_punch_event", punch.id, {
      action,
      memberId: m.id,
      attendanceId,
    });
    return { id: punch.id, ingestStatus: "resolved", memberId: m.id, attendanceId };
  });
}

async function revokeDevice(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  const serial = string(context.params.serial, "serial", 128);
  const input = await json(context).catch(() => ({} as Record<string, unknown>));
  const reason = optional(input.reason, "reason", 300) ?? "Super admin revoked device credentials.";

  const updated = await context.db.transaction(async () => {
    const dev = await context.db.one<{ id: string; revoked_at: Date | null }>(
      "SELECT id, revoked_at FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2 FOR UPDATE",
      [b.id, serial],
    );
    if (!dev) missing("Biometric device not found.");
    await context.db.rows(
      "UPDATE forge.biometric_devices SET revoked_at=now(), status='Revoked', version=version+1 WHERE id=$1",
      [dev.id],
    );
    await context.db.rows(
      `UPDATE forge.biometric_member_mappings
       SET sync_status='revoked', last_error=$3, updated_at=now()
       WHERE branch_id=$1 AND device_serial=$2`,
      [b.id, serial, reason],
    );
    await audit(context, "biometric.device_revoked", "biometric_device", serial, {
      branchId: actor.branchId,
      reason,
    });
    return { serialNumber: serial, revoked: true };
  });
  return updated;
}

async function reinstateDevice(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  const serial = string(context.params.serial, "serial", 128);

  return context.db.transaction(async () => {
    const dev = await context.db.one<{ id: string }>(
      "SELECT id FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2 FOR UPDATE",
      [b.id, serial],
    );
    if (!dev) missing("Biometric device not found.");
    await context.db.rows(
      "UPDATE forge.biometric_devices SET revoked_at=NULL, status='Online', version=version+1 WHERE id=$1",
      [dev.id],
    );
    await context.db.rows(
      `UPDATE forge.biometric_member_mappings
       SET sync_status='pending', last_error=NULL, updated_at=now()
       WHERE branch_id=$1 AND device_serial=$2 AND sync_status='revoked'`,
      [b.id, serial],
    );
    await audit(context, "biometric.device_reinstated", "biometric_device", serial, { branchId: actor.branchId });
    return { serialNumber: serial, revoked: false };
  });
}

async function reconcileAllMappings(context: Context) {
  const actor = identify(context);
  const b = await branch(context);
  await throttle(context, "bio-reconcile-all", b.id, 10, "global");
  await loadActiveConnector(context);
  const today = gymDay(b.timeZone);

  const mappings = await context.db.rows<{
    id: string;
    memberId: string;
    deviceSerial: string;
    externalUserId: string;
    cardNumber: string | null;
  }>(
    `SELECT mp.id, mp.member_id AS "memberId", mp.device_serial AS "deviceSerial",
       mp.external_user_id AS "externalUserId", mp.card_number AS "cardNumber"
     FROM forge.biometric_member_mappings mp
     JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
     WHERE mp.branch_id = $1 AND d.revoked_at IS NULL
     ORDER BY mp.updated_at ASC
     LIMIT 250`,
    [b.id],
  );

  const ref = { id: b.id, timeZone: b.timeZone };
  const { policy } = await loadAccessPolicy(context, b.id);
  const memberIds = [...new Set(mappings.map((mp) => mp.memberId))];
  for (const memberId of memberIds) await reconcileMember(context, b, memberId, today);
  const evaluated: EvaluatedMember[] = [];
  for (let i = 0; i < memberIds.length; i += 100) {
    evaluated.push(...await evaluateAndStore(context, ref, policy, memberIds.slice(i, i + 100)));
  }
  const outcome = await syncDecisionsToDevices(context, ref, policy, evaluated, { force: true });
  const synced = outcome.pushed;
  const failed = outcome.failed;

  await audit(context, "biometric.branch_reconciled", "branch", actor.branchId, {
    total: mappings.length,
    synced,
    failed,
  });
  return { total: mappings.length, synced, failed };
}

export const biometricRoutes: Route[] = [
  { method: "GET", path: "/integrations/biometrics", access: management, handler: getBiometricState },
  { method: "PUT", path: "/integrations/biometrics", access: owners, handler: upsertBiometricConnector },
  { method: "POST", path: "/integrations/biometrics/devices/sync", access: management, handler: syncDevices },
  { method: "POST", path: "/integrations/biometrics/devices/{serial}/sync-time", access: management, handler: syncDeviceTime },
  { method: "POST", path: "/integrations/biometrics/devices/{serial}/pull-logs", access: management, handler: pullDeviceLogs },
  { method: "POST", path: "/integrations/biometrics/devices/{serial}/revoke", access: owners, handler: revokeDevice },
  { method: "POST", path: "/integrations/biometrics/devices/{serial}/reinstate", access: owners, handler: reinstateDevice },
  { method: "POST", path: "/integrations/biometrics/reconcile-all", access: management, handler: reconcileAllMappings },
  { method: "GET", path: "/integrations/biometrics/commands", access: management, handler: getCommands },
  { method: "GET", path: "/integrations/biometrics/mappings", access: management, handler: listMemberMappings },
  { method: "POST", path: "/integrations/biometrics/mappings", access: management, handler: enrollMemberMapping },
  { method: "POST", path: "/integrations/biometrics/mappings/{id}/resync", access: management, handler: resyncMemberMapping },
  { method: "DELETE", path: "/integrations/biometrics/mappings/{id}", access: management, handler: removeMemberMapping },
  { method: "POST", path: "/integrations/biometrics/device-users", access: management, handler: lookupDeviceUsers },
  { method: "GET", path: "/integrations/biometrics/punches", access: desk, handler: listPunches },
  { method: "POST", path: "/integrations/biometrics/punches/ingest", access: management, handler: ingestPunches },
  { method: "POST", path: "/integrations/biometrics/punches/{id}/resolve", access: desk, handler: resolvePunch },
];
