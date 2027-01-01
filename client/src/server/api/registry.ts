import "server-only";
import { accessControlRoutes } from "../features/access-control";
import { adminRoutes } from "../features/admin";
import { billingRoutes } from "../features/billing";
import { bootstrapRoutes } from "../features/bootstrap";
import { brandingRoutes } from "../features/branding";
import { biometricRoutes } from "../features/biometrics";
import { catalogRoutes } from "../features/catalog";
import { chatRoutes } from "../features/chat";
import { classRoutes } from "../features/classes";
import { courseRoutes } from "../features/courses";
import { danceRoutes } from "../features/dance";
import { mfaRoutes } from "../features/identity/mfa";
import { authRoutes } from "../features/identity/routes";
import { importRoutes } from "../features/imports";
import { integrationRoutes } from "../features/integrations";
import { leadRoutes } from "../features/leads";
import { memberRoutes } from "../features/members";
import { studentFileRoutes } from "../features/student-files";
import { meetingRoutes } from "../features/meetings";
import { membershipRoutes } from "../features/memberships";
import { operationRoutes } from "../features/operations";
import { portalRoutes } from "../features/portal";
import { privacyRoutes } from "../features/privacy";
import { reportRoutes } from "../features/reports";
import { staffRoleRoutes } from "../features/staff-roles";
import { studentAppRoutes } from "../features/student-app";
import { studentAppItemRoutes } from "../features/student-app-items";
import { studentAppSlotRoutes } from "../features/student-app-slots";
import type { Route } from "./context";
import { notificationRoutes } from "../features/notifications";
import { onlinePaymentRoutes } from "../features/online-payments";
import { analyticsRoutes } from "../features/analytics";

export const routes: readonly Route[] = [
  ...authRoutes,
  ...bootstrapRoutes,
  ...mfaRoutes,
  ...billingRoutes,
  ...brandingRoutes,
  ...biometricRoutes,
  ...accessControlRoutes,
  ...adminRoutes,
  ...catalogRoutes,
  ...chatRoutes,
  ...classRoutes,
  ...courseRoutes,
  ...danceRoutes,
  ...meetingRoutes,
  ...memberRoutes,
  ...studentFileRoutes,
  ...leadRoutes,
  ...membershipRoutes,
  ...operationRoutes,
  ...portalRoutes,
  ...privacyRoutes,
  ...reportRoutes,
  ...importRoutes,
  ...integrationRoutes,
  ...staffRoleRoutes,
  ...notificationRoutes,
  ...onlinePaymentRoutes,
  ...analyticsRoutes,
  ...studentAppRoutes,
  ...studentAppItemRoutes,
  ...studentAppSlotRoutes,
  { method: "GET", path: "/health", access: "public", async handler({ db }) {
    await db.one("SELECT 1");
    return { status: "ok", database: "connected", timestampUtc: new Date().toISOString() };
  } },
];
