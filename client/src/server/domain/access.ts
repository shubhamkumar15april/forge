export const roles = ["owner", "manager", "reception", "trainer", "member"] as const;
export type Role = (typeof roles)[number];

export interface Session {
  id: string;
  userId: string;
  role: Role;
  branchId: string;
  branchName: string;
  displayName: string;
  email: string;
  expiresAt: Date;
  mustChangePassword: boolean;
  memberId: string | null;
  trainerId: string | null;
  authUserId: string;
  authSessionId: string;
  /** Sections a non-owner may open; null means the role's defaults. */
  sectionAccess?: string[] | null;
  /** What a custom role allows in the active branch; null or missing for a built-in role. */
  permissions?: string[] | null;
  staffRoleId?: string | null;
  staffRoleName?: string | null;
}

export const management = ["owner", "manager"] as const;
export const desk = ["owner", "manager", "reception"] as const;
export const owners = ["owner"] as const;
export const staff = ["owner", "manager", "reception", "trainer"] as const;
