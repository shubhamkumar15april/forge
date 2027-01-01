import { prepareMedia } from "@/lib/media/compress";
import { putFile } from "@/lib/chat/files";
import type { useSession } from "@/lib/auth/session-context";

/** The words and helpers shared by the Add Student form and the student's profile. */

export const GENDERS = [["female", "Female"], ["male", "Male"], ["other", "Other"]] as const;
export const MARITAL_STATUSES = [["unmarried", "Unmarried"], ["married", "Married"], ["unspecified", "Unspecified"]] as const;
export const RELATIONS = ["Mother", "Father", "Guardian", "Husband", "Wife", "Brother", "Sister", "Grandparent", "Friend", "Other"];
export const PICTURE_ACCEPT = "image/png,image/jpeg";

export const labelFor = (list: readonly (readonly [string, string])[], value: string | null | undefined) =>
  list.find(([key]) => key === value)?.[1] ?? "";

/** Whole years between a date of birth and today, both as YYYY-MM-DD. */
export function ageFrom(dateOfBirth: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || dateOfBirth > today) return null;
  const years = Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return today.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}

export function oneYearAfter(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.toISOString().slice(0, 10);
}

/** Shrinks a photo on this device, uploads it to R2 and returns the name to save on the student. */
export async function uploadStudentFile(apiFetch: ReturnType<typeof useSession>["apiFetch"], file: File): Promise<string> {
  if (!PICTURE_ACCEPT.split(",").includes(file.type)) throw new Error(`${file.name}: choose a PNG or JPEG picture.`);
  const { blob } = await prepareMedia(file);
  const { data } = await apiFetch<{ ref: string; uploadUrl: string; contentType: string }>("/api/v1/member-files", {
    method: "POST", body: { contentType: blob.type, size: blob.size },
  });
  await putFile(data.uploadUrl, data.contentType, blob);
  return data.ref;
}
