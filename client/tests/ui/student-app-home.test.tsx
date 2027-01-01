import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_MOTION, defaultSettings, type AppBanner, type AppPersonal } from "@/lib/student-app/config";

vi.mock("../../student-app/src/components", () => ({ Animation: () => null, Picture: () => null, DateTile: () => null, Empty: ({ children }: { children: React.ReactNode }) => <p>{children}</p>, SPEED: {}, Beats: () => null, initials: () => "" }));
import { Banners, Cards, CurrentPlans } from "../../student-app/src/blocks";

afterEach(cleanup);
const now = Date.parse("2026-12-19T06:00:00Z");
const me: AppPersonal = {
  student: { id: "m", code: "M-1", firstName: "Anaya", lastName: "Rao", phone: null, email: null, accessStatus: "active" },
  branch: { name: "Main", timeZone: "Asia/Kolkata", currency: "INR" },
  enrolments: [{ id: "e1", plan: "Yoga", startDate: "2026-11-28", endDate: "2026-12-27", status: "active", totalMinor: 150000, paidMinor: 50000, currency: "INR" }],
  invoices: [{ id: "i1", number: "INV-1", status: "issued", issueDate: "2026-11-28", dueDate: "2026-11-28", totalMinor: 150000, dueMinor: 100000, currency: "INR" }],
  batches: [], chats: [], classes: [], attendance: ["2026-12-18", "2026-12-16", "2026-11-30"], replies: {}, bookings: [], leave: [], payments: [], online: null, autopay: null, courses: { owned: [], done: [], waiting: [] }, meetings: [],
};
const cards = (student: AppPersonal) => {
  const { container } = render(<Cards settings={defaultSettings()} me={student} events={[]} now={now} />);
  return [...container.querySelectorAll("a")].map((a) => [a.querySelector("b")!.textContent, a.querySelector(".tile-note")!.textContent]);
};

describe("Student app home", () => {
  it("sums up plans, end date, balance and this month's attendance", () => {
    expect(cards(me)).toEqual([["1", "Yoga"], ["27 Dec", "8 days left"], ["₹1,000", "Was due 28 Nov"], ["2", "Last on 18 Dec"]]);
  });

  it("stays clear for a student without a plan, and once a plan has ended", () => {
    expect(cards({ ...me, enrolments: [], invoices: [], attendance: [] })).toEqual([["0", "Ask the front desk"], ["None", "No fee plan yet"], ["₹0", "All paid"], ["0", "No visits yet"]]);
    expect(cards({ ...me, enrolments: [{ ...me.enrolments[0]!, endDate: "2026-12-10" }] })[1]).toEqual(["10 Dec", "Ended"]);
  });

  it("shows what is paid on each plan, and still draws copies saved before amounts were sent", () => {
    const { rerender } = render(<CurrentPlans me={me} today="2026-12-19" />);
    expect(screen.getByText("Balance").nextSibling).toHaveTextContent("₹1,000");
    const old = { ...me.enrolments[0]!, totalMinor: undefined, paidMinor: undefined };
    rerender(<CurrentPlans me={{ ...me, enrolments: [old] }} today="2026-12-19" />);
    expect(screen.getByText("Yoga")).toBeInTheDocument();
    expect(screen.queryByText("Balance")).toBeNull();
  });
});

describe("Student app banners", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("keep moving by themselves after the student swipes, but not under their finger", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const banner = (id: string): AppBanner => ({
      id, title: id, body: null, imageRef: null, pictureOnly: false, background: "brand", animationRef: null, buttonLabel: null, buttonTarget: null,
      startsAt: "2026-12-01T00:00:00Z", endsAt: null,
    });
    const { container } = render(<Banners banners={[banner("a"), banner("b"), banner("c")]} motion={{ ...DEFAULT_MOTION, bannerSeconds: 5 }} now={now} />);
    const track = container.querySelector<HTMLElement>(".banner-track")!;
    Object.defineProperty(track, "clientWidth", { value: 300 });
    const moves: number[] = [];
    track.scrollTo = ((to: ScrollToOptions) => { moves.push(to.left! / 300); track.scrollLeft = to.left!; fireEvent.scroll(track); }) as typeof track.scrollTo;
    const pass = (seconds: number) => act(() => { vi.advanceTimersByTime(seconds * 1000); });

    pass(5);
    expect(moves).toEqual([1]);
    fireEvent.touchStart(track);
    pass(20);
    expect(moves).toEqual([1]);
    track.scrollLeft = 600;
    fireEvent.scroll(track);
    fireEvent.touchEnd(track);
    pass(4);
    expect(moves).toEqual([1]);
    pass(1);
    expect(moves).toEqual([1, 0]);
    pass(5);
    expect(moves).toEqual([1, 0, 1]);
  });
});
