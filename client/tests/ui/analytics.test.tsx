import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HeatMap } from "@/components/analytics/charts";
import { AnalyticsView } from "@/components/analytics/analytics-view";
import { SessionProvider } from "@/lib/auth/session-context";
import { axisTicks, changeSince, compactMoney } from "@/lib/chart-scale";

vi.mock("@/lib/data/mode", () => ({ isDemoMode: () => true, getForgeMode: () => "demo" }));

describe("Chart numbers", () => {
  it("shortens rupees the Indian way", () => {
    expect([0, 95_000, 1_250_000, 9_996_000, 12_000_000, 3_400_000_000, -250_000].map((n) => compactMoney(n, "INR"))).toEqual(["₹0", "₹950", "₹12.5K", "₹1L", "₹1.2L", "₹3.4Cr", "−₹2.5K"]);
  });

  it("puts a round number at the top of the axis", () => {
    expect([axisTicks(0), axisTicks(7), axisTicks(193), axisTicks(850_000)]).toEqual([[0, 1], [0, 4, 8], [0, 100, 200], [0, 500_000, 1_000_000]]);
  });

  it("says whether a change is good, and nothing when there is nothing to compare", () => {
    expect(changeSince(120, 100, "good")).toEqual({ text: "20% more than before", good: true });
    expect(changeSince(120, 100, "bad")).toEqual({ text: "20% more than before", good: false });
    expect(changeSince(100, 0, "good")).toBeNull();
    expect(changeSince(100, 100, "good")).toEqual({ text: "Same as before", good: null });
  });
});

describe("Analytics page", () => {
  it("shows the figures, the charts and the same numbers as a table", () => {
    render(<SessionProvider><AnalyticsView /></SessionProvider>);
    expect(screen.getByRole("region", { name: "Key figures" })).toHaveTextContent("Overdue fees");
    expect(screen.getByRole("img", { name: /^Collected .* and spent/ })).toBeInTheDocument();
    expect(screen.getByText("Lakeside Studio")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "12 months" }));
    expect(screen.getByText("Month")).toBeInTheDocument();
  });

  it("names the busiest hour", () => {
    render(<HeatMap hours={[{ weekday: 1, hour: 9, count: 3 }, { weekday: 6, hour: 18, count: 1 }]} />);
    expect(screen.getByText("Mon, 9 am")).toBeInTheDocument();
  });
});
