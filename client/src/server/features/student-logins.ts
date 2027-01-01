import "server-only";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { identify, type Context } from "../api/context";
import { Problem } from "../api/problem";
import { id, signature } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { audit } from "../services/audit";
import { provisionAccount } from "./identity/credentials";
import { member } from "./members";

/*
 * The student app login every new student gets: their email is the username and
 * their mobile number the first password. They may change it in the app, and are
 * not made to. It runs after the student is saved, because it talks to Supabase
 * Auth, and never fails the request that saved them.
 */

export type StudentLoginResult =
  | { status: "created" | "exists"; email: string; passwordIsMobile: boolean }
  | { status: "skipped"; reason: string };

export const NO_LOGIN = {
  email: "No app login yet: add the student's email address first.",
  phone: "No app login yet: add the student's mobile number first.",
  taken: "No app login: this email address already signs someone else in. Each student needs their own.",
  unavailable: "The app login could not be created just now. Open the student's profile and try again.",
} as const;

/** The number as the student would type it, without the country code. */
export function mobilePassword(phone: string): string {
  return parsePhoneNumberFromString(phone)?.nationalNumber ?? phone.replace(/\D/g, "");
}

export async function studentLogin(context: Context, memberId: string): Promise<{ email: string; passwordIsMobile: boolean; disabled: boolean } | null> {
  const row = await context.db.one<{ email: string; passwordIsMobile: boolean; disabled: boolean }>(`
    SELECT email,(NOT must_change_password AND auth_password_version IS NULL) AS "passwordIsMobile",status<>'active' AS disabled
    FROM forge.users WHERE member_id=$1 AND role='member' ORDER BY (status='active') DESC,created_at LIMIT 1
  `, [memberId]);
  return row ?? null;
}

export async function createStudentLogin(context: Context, memberId: string): Promise<StudentLoginResult> {
  const actor = identify(context);
  const student = await member(context, memberId, { active: true });
  const current = await studentLogin(context, student.id);
  if (current) return { status: "exists", email: current.email, passwordIsMobile: current.passwordIsMobile };
  if (!student.email) return { status: "skipped", reason: NO_LOGIN.email };
  if (!student.phone) return { status: "skipped", reason: NO_LOGIN.phone };
  const email = student.email.toLowerCase();
  if (await context.db.one("SELECT 1 FROM forge.users WHERE email=$1", [email])) return { status: "skipped", reason: NO_LOGIN.taken };
  try {
    const authUserId = await provisionAccount(context, email, mobilePassword(student.phone), signature(`student-login:${student.id}`));
    await context.db.transaction(async () => {
      const userId = id("usr");
      await insert(context.db, "users", {
        id: userId, email, display_name: `${student.firstName} ${student.lastName}`.slice(0, 200), auth_user_id: authUserId, role: "member",
        status: "active", must_change_password: false, failed_login_count: 0, security_stamp: id("sec"), member_id: student.id,
        trainer_id: null, version: 1, created_at: new Date(),
      });
      await context.db.rows("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1,$2)", [userId, actor.branchId]);
      await audit(context, "user.created", "user", userId, { role: "member", memberId: student.id, automatic: true });
    });
    return { status: "created", email, passwordIsMobile: true };
  } catch (error) {
    if (error instanceof Problem && error.code === "duplicate-email") return { status: "skipped", reason: NO_LOGIN.taken };
    console.error("Creating a student login failed", { memberId: student.id, message: error instanceof Error ? error.message : "unknown" });
    return { status: "skipped", reason: NO_LOGIN.unavailable };
  }
}

/** Adds the login to the answer of a request that has just created a student. */
export async function withStudentLogin(context: Context, response: unknown, memberId: string | null, wanted: unknown): Promise<unknown> {
  if (!memberId || wanted === false || !(response instanceof Response) || !response.ok) return response;
  const appLogin = await createStudentLogin(context, memberId);
  return context.respond({ ...await response.json() as object, appLogin }, response.status);
}

/** The staff button for a student who has no login yet. */
export async function createLoginRoute(context: Context) {
  const student = await member(context, context.params.id, { active: true });
  return createStudentLogin(context, student.id);
}
