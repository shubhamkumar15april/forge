// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { routes } from "@/server/api/registry";
import { timeInput, weekdaysInput } from "@/server/features/dance";
import { sectionForApiPath } from "@/lib/access/sections";
import { formatWeekdays } from "@/lib/dance/dance-api";
import { roleLabel } from "@/lib/wording";

describe("Dance foundation", () => {
  it("validates batch weekdays and start times", () => {
    expect(weekdaysInput([6, 2, 4, 2])).toEqual([2, 4, 6]);
    expect(() => weekdaysInput([])).toThrow(/weekday/);
    expect(() => weekdaysInput([0])).toThrow();
    expect(() => weekdaysInput([8])).toThrow();
    expect(timeInput("17:30")).toBe("17:30");
    expect(() => timeInput("25:00")).toThrow(/HH:MM/);
    expect(() => timeInput("5pm")).toThrow();
    expect(formatWeekdays([2, 4, 6])).toBe("Tue, Thu, Sat");
  });

  it("puts batches, styles and guardians behind the right sections and roles", () => {
    expect(sectionForApiPath("/batches/{id}/students")).toBe("classes");
    expect(sectionForApiPath("/dance-styles")).toBe("classes");
    expect(sectionForApiPath("/members/{id}/guardians")).toBe("members");
    const access = (method: string, path: string) => routes.find((r) => r.method === method && r.path === path)?.access;
    expect(access("POST", "/batches")).toEqual(["owner", "manager"]);
    expect(access("POST", "/batches/{id}/students")).toEqual(["owner", "manager", "reception"]);
    expect(access("DELETE", "/members/{id}/guardians/{guardianId}")).toEqual(["owner", "manager", "reception"]);
  });

  it("uses dance academy names for roles", () => {
    expect(roleLabel("owner")).toBe("Super admin");
    expect(roleLabel("trainer")).toBe("Instructor");
    expect(roleLabel("member")).toBe("Student");
  });
});
