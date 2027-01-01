// @vitest-environment node
/**
 * One device per student, through the real dispatcher and a real Postgres with every migration
 * applied, as the restricted runtime role. Runs when FORGE_TEST_DATABASE_URL is set (an empty
 * throwaway database), otherwise it is skipped. Supabase Auth is stood in for.
 */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { Client } from "pg";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/features/identity/credentials", async (original) => ({ ...await original<object>(), throttle: async () => 1, burstThrottle: () => ({ allowed: true, retryAfterSeconds: 0 }) }));
vi.mock("@/server/platform/supabase-auth", () => ({
  // The stand-in keeps "<auth user>~<auth session>" in the cookie where Supabase keeps its token.
  authClient: (context: { cookie: (name: string, value: string) => void }) => {
    let current = "";
    return {
      signInWithPassword: async ({ email }: { email: string }) => {
        const user = accounts.get(email)!;
        current = `${user}~${crypto.randomUUID()}`;
        context.cookie("forge_auth", current);
        return { data: { session: { access_token: "t" }, user: { id: user, app_metadata: {} } }, error: null };
      },
      getClaims: async () => ({ data: { claims: { session_id: current.split("~")[1] } } }),
      signOut: async () => ({ error: null }),
    };
  },
  verifiedAuthClaims: async (context: { request: NextRequest }) => {
    const [authUserId, authSessionId] = context.request.cookies.get("forge_auth")?.value.split("~") ?? [];
    return authUserId ? { authUserId, authSessionId } : null;
  },
}));

import { dispatch } from "@/server/api/dispatch";
import { withDatabase } from "@/server/platform/postgres";

const url = process.env.FORGE_TEST_DATABASE_URL;
const run = randomUUID().slice(0, 6);
const accounts = new Map<string, string>();
const STUDENT = `student-${run}@example.com`;
const OWNER = `owner-${run}@example.com`;
const sql = <T extends object = Record<string, unknown>>(text: string, values: unknown[] = []) => withDatabase((db) => db.rows<T>(text, values));

/** One phone or browser: its own cookies, like the real thing. */
function device() {
  const cookies = new Map<string, string>();
  let csrf = "";
  const request = async (method: string, path: string, body?: object) => {
    const response = await dispatch(new NextRequest(`http://localhost/api/v1${path}`, {
      method, headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "), "x-csrf-token": csrf, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }));
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) cookies.set(name!, value); else cookies.delete(name!);
    }
    const data = await response.json() as { csrfToken?: string; type?: string; detail?: string; authenticated?: boolean };
    if (data.csrfToken) csrf = data.csrfToken;
    return { status: response.status, code: data.type?.split("/").pop(), data };
  };
  return {
    request,
    signIn: async (email: string, client: "app" | "web" = "app") => {
      await request("GET", "/session");
      expect((await request("POST", "/auth/login", { email, password: "pw", client })).status).toBe(200);
    },
    works: async () => (await request("GET", "/session")).data.authenticated,
  };
}

describe.skipIf(!url)("One device per student", () => {
  beforeAll(async () => {
    process.env.FORGE_DATABASE_URL = url;
    process.env.FORGE_APP_SECRET = "a".repeat(43);
    await sql("INSERT INTO forge.branches VALUES ($1,'B Elite','Asia/Kolkata','INR','+91',4,false,1,now())", [`b_${run}`]);
    const admin = new Client({ connectionString: url!.replace("forge_runtime@", "postgres@") });
    await admin.connect();
    for (const [email, role] of [[STUDENT, "member"], [OWNER, "owner"]] as const) {
      const auth = randomUUID();
      accounts.set(email, auth);
      await admin.query("INSERT INTO auth.users (id,email) VALUES ($1,$2)", [auth, email]);
      await sql("INSERT INTO forge.users (id,auth_user_id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,version,created_at) VALUES ($1,$2,$3,'Asha',$4,'active',false,0,'x',1,now())",
        [`u_${role}_${run}`, auth, email, role]);
      await sql("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2)", [`u_${role}_${run}`, `b_${run}`]);
    }
    await admin.end();
  });
  beforeEach(() => sql("DELETE FROM forge.sessions WHERE user_id LIKE $1", [`%_${run}`]));

  const alerts = () => sql("SELECT 1 FROM forge.push_subscriptions WHERE user_id=$1", [`u_member_${run}`]);

  it("signs the first phone out when the student signs in on a second, and says why every time it asks", async () => {
    const [first, second] = [device(), device()];
    await first.signIn(STUDENT);
    expect(await first.works()).toBe(true);
    await sql("INSERT INTO forge.push_subscriptions (id,user_id,app,endpoint,p256dh,auth) VALUES ($1::text,$2,'student',$1::text,'k','a')", [`psh_${run}`, `u_member_${run}`]);

    await second.signIn(STUDENT);
    expect(await second.works()).toBe(true);
    // A look at the session first must not use up the reason.
    expect(await first.works()).toBe(false);
    for (let i = 0; i < 2; i += 1) {
      expect(await first.request("POST", "/auth/logout")).toMatchObject({ status: 401, code: "signed-in-elsewhere", data: { detail: expect.stringContaining("another device") } });
    }
    expect(await second.works()).toBe(true);
    expect(await alerts()).toHaveLength(0);

    // Signing in on the first phone again moves the student back.
    await first.signIn(STUDENT);
    expect(await first.works()).toBe(true);
    expect(await second.request("POST", "/auth/logout")).toMatchObject({ code: "signed-in-elsewhere" });
  });

  it("still says so to a phone that was offline until its old sign-in was cleaned up", async () => {
    const [first, second] = [device(), device()];
    await first.signIn(STUDENT);
    await second.signIn(STUDENT);
    await sql("DELETE FROM forge.sessions WHERE user_id=$1 AND revoked_at IS NOT NULL", [`u_member_${run}`]);
    expect(await first.request("POST", "/auth/logout")).toMatchObject({ code: "signed-in-elsewhere" });
  });

  it("counts the student portal in a browser as a device", async () => {
    const [phone, computer] = [device(), device()];
    await phone.signIn(STUDENT);
    await computer.signIn(STUDENT, "web");
    expect(await phone.request("POST", "/auth/logout")).toMatchObject({ code: "signed-in-elsewhere" });
  });

  it("keeps the phone's alerts when the student only signs in again on the same phone", async () => {
    const phone = device();
    await phone.signIn(STUDENT);
    await sql("INSERT INTO forge.push_subscriptions (id,user_id,app,endpoint,p256dh,auth) VALUES ($1::text,$2,'student',$1::text,'k','a')", [`psh2_${run}`, `u_member_${run}`]);
    await phone.signIn(STUDENT);
    expect(await phone.works()).toBe(true);
    expect(await alerts()).toHaveLength(1);
  });

  it("does not call an ordinary ended sign-in another device", async () => {
    const phone = device();
    await phone.signIn(STUDENT);
    await sql("UPDATE forge.sessions SET revoked_at=now(),revoke_reason='owner_revoked' WHERE user_id=$1", [`u_member_${run}`]);
    expect(await phone.request("POST", "/auth/logout")).toMatchObject({ status: 401, code: "unauthenticated" });
  });

  it("lets staff stay signed in on several devices", async () => {
    const [desk, laptop] = [device(), device()];
    await desk.signIn(OWNER, "web");
    await laptop.signIn(OWNER, "web");
    expect(await desk.works()).toBe(true);
    expect(await laptop.works()).toBe(true);
  });
});
