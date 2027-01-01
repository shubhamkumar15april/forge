import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const pushMock = vi.fn();
const backMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: pushMock, back: backMock }),
  usePathname: () => "/members",
  useSearchParams: () => new URLSearchParams(),
}));

import { SessionProvider } from "@/lib/auth/session-context";
import { DemoStoreProvider } from "@/demo/demo-store";
import { ThemeProvider } from "@/lib/theme/theme-context";
import { CustomizationProvider } from "@/lib/customization/preferences";
import { MemberAddWorkspace } from "@/components/members/member-add-workspace";
import { MemberEnrollReceiptPanel } from "@/components/members/member-workspace-panels";
import MembersPage from "@/app/(operations)/members/page";

describe("Members Workspace Hub & Live Duplicate Check", () => {
  const originalEnv = process.env.NEXT_PUBLIC_FORGE_MODE;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "demo";
    pushMock.mockReset();
    backMock.mockReset();
    if (typeof window.matchMedia !== "function") {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });
    }
  });

  afterEach(() => {
    cleanup();
    process.env.NEXT_PUBLIC_FORGE_MODE = originalEnv;
  });

  it("displays typed member name immediately in the bottom duplicate check and flags matching existing members", () => {
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace />
        </DemoStoreProvider>
      </SessionProvider>,
    );

    expect(screen.getByText("Live Duplication Check")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^First name/), {
      target: { value: "Rohan" },
    });

    expect(screen.getByText(/Draft name:/i)).toBeInTheDocument();
    expect(screen.getByText("Rohan", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("Rohan Deshmukh")).toBeInTheDocument();
    expect(screen.getByText("Matching name")).toBeInTheDocument();
  });

  it("renders visible workflow tabs and Add student button alongside the directory", () => {
    render(
      <ThemeProvider>
        <SessionProvider>
          <DemoStoreProvider>
            <CustomizationProvider>
              <MembersPage />
            </CustomizationProvider>
          </DemoStoreProvider>
        </SessionProvider>
      </ThemeProvider>,
    );

    expect(screen.getByLabelText("Students workspace sections")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Directory" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Add student" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enrol & receipts" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Attendance" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Renewals\b/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fee Plans" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Student issues\b/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Rohan Deshmukh" }).length).toBeGreaterThanOrEqual(1);
  });

  it("enforces Enroll -> Pay Now -> Generated Paid Invoice & Receipt progression with working Back button", () => {
    const onBack = vi.fn();
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberEnrollReceiptPanel onOpenAccount={vi.fn()} onBack={onBack} />
        </DemoStoreProvider>
      </SessionProvider>,
    );

    // Step 1: Enrol a student who is already on file
    const search = screen.getByRole("combobox", { name: "Select student" });
    fireEvent.focus(search);
    fireEvent.mouseDown(screen.getByRole("option", { name: /Divya Sharma/ }));
    // Choosing again must still list everyone, not only the one chosen.
    fireEvent.click(search);
    expect(screen.getAllByRole("option").length).toBeGreaterThan(1);
    fireEvent.keyDown(search, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Enrolment/i }));

    // Step 2: Enrollment Confirmed + Pay Now button visible + Back button available
    expect(screen.getByText(/Enrolment Confirmed — Payment Ready/i)).toBeInTheDocument();
    const payNowBtn = screen.getByRole("button", { name: /Pay now/i });
    expect(payNowBtn).toBeInTheDocument();

    // Open payment checkout via Pay now
    fireEvent.click(payNowBtn);
    fireEvent.change(screen.getByLabelText("Paid by"), { target: { value: "cash" } });
    fireEvent.change(screen.getByLabelText("Taken by"), { target: { value: "demo-asha" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm payment & generate invoice/i }));

    // Step 3: Payment Successful -> Paid Invoice & Printable Receipt generated
    expect(screen.getByText(/Payment Successful · Invoice & Receipt Generated/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Print Invoice & Receipt/i })).toBeInTheDocument();
    expect(screen.getByText("paid")).toBeInTheDocument();

    // Back button returns cleanly via onBack handler
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);

    // Ensure redundant side guidelines & standalone footer clutter are removed
    expect(screen.queryByText(/Standalone enroll view/i)).not.toBeInTheDocument();
  });

  it("keeps DemoStoreProvider empty and skips demo sessionStorage writes in Server Mode", () => {
    process.env.NEXT_PUBLIC_FORGE_MODE = "server";
    window.sessionStorage.clear();
    render(
      <SessionProvider>
        <DemoStoreProvider>
          <MemberAddWorkspace />
        </DemoStoreProvider>
      </SessionProvider>,
    );
    expect(screen.queryByText(/Member Record Guidelines/i)).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem("forge.demo.state.v1")).toBeNull();
  });
});
