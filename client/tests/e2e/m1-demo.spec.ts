import { test, expect } from "@playwright/test";

const M1_ROUTES = [
  "/overview",
  "/members",
  "/members/new",
  "/members/m_01",
  "/members/m_01/history",
  "/enroll",
  "/attendance",
  "/courses",
  "/classes",
  "/classes/new",
  "/classes/cls_02",
  "/renewals",
  "/billing",
  "/billing/invoices/inv_06",
  "/billing/payments/pay_09",
  "/plans",
  "/trainers",
  "/trainers/tr_01",
];

test.describe("Milestone M1 Demo Acceptance Tests", () => {
  test("Custom theme colors and transparency persist independently in light and dark mode", async ({ page }) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "no-preference" }],
    });
    await page.goto("/settings?section=appearance");
    const mode = page.getByLabel("Color mode", { exact: true });
    const transparency = page.getByRole("slider", { name: "Glass transparency" });
    const root = page.locator("html");
    const preview = page.locator("figure").filter({ hasText: "Live preview" }).locator(".glass-navigation");
    const previewPanel = page.locator("figure").filter({ hasText: "Live preview" }).locator(".glass-panel");

    await mode.selectOption("light");
    await expect(root).toHaveClass("light");
    await expect(preview).toHaveCSS("backdrop-filter", "blur(24px) saturate(1.8)");
    await page.getByText("Background & glass", { exact: true }).click();
    const background = page.getByLabel("Page background", { exact: true });
    await background.fill("#E0F2FE");
    await background.press("Enter");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(224, 242, 254)");
    await transparency.fill("0");
    await expect.poll(() => previewPanel.evaluate((node) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = getComputedStyle(node).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    })).toBe(255);

    await mode.selectOption("dark");
    await expect(root).toHaveClass("dark");
    await expect(transparency).toHaveValue("45");
    await expect(background).not.toHaveValue("#E0F2FE");
    await background.fill("#151B29");
    await background.press("Enter");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(21, 27, 41)");
    await page.getByRole("button", { name: "Standard Studio Desk", exact: false }).click();

    await page.reload();
    await expect(mode).toHaveValue("dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(21, 27, 41)");
    await mode.selectOption("light");
    await expect(transparency).toHaveValue("0");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(224, 242, 254)");
    await page.getByRole("button", { name: "Reset light customizations" }).click();
    await expect(transparency).toHaveValue("45");
    await expect(page.locator("body")).not.toHaveCSS("background-color", "rgb(224, 242, 254)");
    await mode.selectOption("dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(21, 27, 41)");

    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    await expect(transparency).toHaveValue("0");
    await expect(preview).toHaveCSS("backdrop-filter", "none");
    await transparency.fill("70");
    await expect(preview).toHaveCSS("backdrop-filter", "blur(24px) saturate(1.8)");
  });

  test("AC-043: Browser refresh reloads cleanly on every implemented M1 route", async ({ page }) => {
    for (const route of M1_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `Expected 200 on ${route}`).toBeLessThan(400);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.reload();
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    }
  });

  test("AC-044: Predictable browser Back/Forward across list and detail views", async ({ page }) => {
    await page.goto("/members");
    await page.getByRole("link", { name: "Rohan Deshmukh" }).click();
    await expect(page).toHaveURL(/\/members\/m_01$/);
    await expect(page.getByRole("heading", { name: "Rohan Deshmukh" })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/members$/);

    await page.goForward();
    await expect(page).toHaveURL(/\/members\/m_01$/);
  });

  test("AC-045: Closing route-backed drawer restores parent list URL", async ({ page }) => {
    await page.goto("/members?status=active");
    await page.getByRole("button", { name: "Quick view" }).first().click();
    await expect(page).toHaveURL(/preview=/);
    await expect(page.getByRole("dialog")).toBeVisible();

    await page.getByRole("button", { name: "Close drawer" }).click();
    await expect(page).toHaveURL(/\/members\?status=active$/);
  });

  test("AC-046: Unknown route opens 404 page with links to Overview/Portal", async ({ page }) => {
    await page.goto("/this-route-does-not-exist");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: /Studio Desk|Overview/i }).first()).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Portal" })).toBeVisible();
  });

  test("AC-047: Zero horizontal page overflow at 390 px width on main M1 pages", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of ["/overview", "/members", "/attendance", "/access", "/classes", "/billing", "/plans", "/trainers"]) {
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `Horizontal overflow detected at 390px on ${route}`).toBe(false);
    }
  });

  test("Phase 1: desk can extend a student's door access and the rules save in Demo mode", async ({ page }) => {
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/") && request.method() !== "GET") writes.push(request.url());
    });
    await page.goto("/access");
    await expect(page.getByRole("heading", { name: "Entry & access" })).toBeVisible();
    await page.getByLabel("Show").selectOption("blocked");
    await page.getByRole("listitem").getByRole("button").first().click();
    await page.getByRole("button", { name: "Allow 1 hour" }).click();
    await expect(page.getByText("Student allowed.")).toBeVisible();
    await expect(page.getByText("Allowed by staff: Extra time at the desk").first()).toBeVisible();

    await page.getByRole("tab", { name: "Rules" }).click();
    await page.getByLabel("Days after the due date before blocking").fill("10");
    await page.getByRole("button", { name: "Save rules" }).click();
    await expect(page.getByText(/Rules saved/)).toBeVisible();
    await page.reload();
    await page.getByRole("tab", { name: "Rules" }).click();
    await expect(page.getByLabel("Days after the due date before blocking")).toHaveValue("10");
    expect(writes).toEqual([]);
  });

  test("AC-050: Core workflows in demo mode send zero write requests to server", async ({ page }) => {
    const serverWrites: string[] = [];
    page.on("request", (req) => {
      if (["POST", "PATCH", "PUT", "DELETE"].includes(req.method()) && req.url().includes("/api/")) {
        serverWrites.push(`${req.method()} ${req.url()}`);
      }
    });

    await page.goto("/overview");
    await expect(page.getByText("Demo mode · Fictional sample data (not saved to a live database)")).toBeVisible();

    // 1. Add a student on one page, then take the fee later
    await page.goto("/enroll");
    await page.getByLabel(/^First name/).fill("Demo");
    await page.getByLabel(/^Last name/).fill("Tester");
    await page.getByLabel(/^Contact/).fill("9812345678");
    await page.getByLabel(/^Email/).fill("demo.tester@example.com");
    await page.getByLabel(/^Gender/).selectOption("female");
    await page.getByLabel(/^Status/).selectOption("unmarried");
    await page.getByLabel(/^Batch/).selectOption({ label: "Kathak Juniors" });
    await page.getByRole("combobox", { name: "Membership" }).selectOption({ index: 1 });
    const instructor = page.getByLabel(/^Instructor/);
    await instructor.selectOption({ index: 1 });
    await page.getByRole("button", { name: "Create student" }).click();
    const payment = page.getByRole("dialog");
    await expect(payment.getByRole("img", { name: "QR code of the payment link" })).toBeVisible();
    await payment.getByRole("button", { name: "Pay later" }).click();
    await expect(page.getByRole("heading", { name: "Demo Tester" })).toBeVisible();

    // 2. Search & check in active member
    await page.goto("/attendance");
    await page.getByLabel("Lookup student for check-in").fill("Kabir");
    await page.getByRole("button", { name: /Kabir Malhotra/i }).first().click();
    await page.getByRole("button", { name: "Confirm check-in" }).click();
    await expect(page.getByText(/Checked in Kabir Malhotra/i)).toBeVisible();

    // 3. Record manual payment
    await page.goto("/billing");
    await page.getByRole("button", { name: "Record payment" }).first().click();
    await page.getByLabel("Paid by").selectOption("cash");
    await page.getByLabel("Taken by").selectOption({ label: "Asha Rao" });
    await page.getByRole("button", { name: "Record" }).click();
    await expect(page.getByText(/Recorded demo payment/i)).toBeVisible();

    expect(serverWrites).toEqual([]);
  });

  test("Online classes support Google Meet and Zoom links in Demo mode", async ({ page }) => {
    await page.goto("/classes/new");
    await page.getByLabel(/^Class name/).fill("Live Stretch via Meet");
    await page.getByLabel("Class format").selectOption("google_meet");
    await page.getByLabel(/^Meeting link/).fill("https://meet.google.com/for-geui-tst");
    await page.getByRole("button", { name: "Save class" }).click();

    await expect(page).toHaveURL(/\/classes\/cls_/);
    await expect(page.getByRole("link", { name: "Join Google Meet" })).toHaveAttribute(
      "href",
      "https://meet.google.com/for-geui-tst",
    );

    await page.goto("/classes");
    await page.getByRole("button", { name: "Agenda" }).click();
    await expect(page.getByRole("link", { name: "Join Zoom" }).first()).toBeVisible();
  });

  test("Live classes: schedule for invited students, change, cancel and see who came in Demo mode", async ({ page }) => {
    await page.goto("/live");
    await expect(page.getByText("Kathak footwork, online")).toBeVisible();
    await page.getByRole("button", { name: "Schedule" }).click();
    const form = page.locator("form");
    await form.getByLabel("Title").fill("Salsa turns");
    await form.getByRole("button", { name: "Schedule" }).click();
    await expect(form.getByRole("alert")).toContainText("Invite at least one student");
    await form.getByLabel(/Every student of this branch/).check();
    await form.getByLabel("Repeat").selectOption({ label: "Every week, 2 times" });
    await form.getByRole("button", { name: "Schedule" }).click();
    await expect(page.getByText("The invitation is on its way")).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit Salsa turns" })).toHaveCount(2);

    await page.getByRole("button", { name: "Cancel Salsa turns" }).first().click();
    await page.getByLabel(/later classes of this weekly series/).check();
    await page.getByRole("button", { name: "Cancel the class" }).click();
    await expect(page.getByText("2 classes were cancelled.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit Salsa turns" })).toHaveCount(0);

    await page.getByRole("button", { name: "Past" }).click();
    await page.getByRole("button", { name: "Who came" }).click();
    await expect(page.getByRole("cell", { name: "Ananya Kulkarni" })).toBeVisible();
  });

  test("Live classes: change how video and data start in Demo mode", async ({ page }) => {
    await page.goto("/live");
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: /Save data/ })).toBeChecked();
    await page.getByLabel(/Pictures on one page/).selectOption("16");
    await page.getByRole("checkbox", { name: /Save data/ }).uncheck();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Change", exact: true }).click();
    await expect(page.getByLabel(/Pictures on one page/)).toHaveValue("16");
    await expect(page.getByRole("checkbox", { name: /Save data/ })).not.toBeChecked();
  });

  test("Customization: Desk KPI toggles, role preset, and ViewCustomizer persist across reloads in Demo mode", async ({ page }) => {
    await page.goto("/overview");
    await page.getByRole("button", { name: "Customize Desk" }).click();
    await expect(page.getByRole("heading", { name: "Customize Studio Desk" })).toBeVisible();

    // Hide a KPI card & apply Done
    const revCheckbox = page.getByLabel("Revenue (Month)");
    await expect(revCheckbox).toBeChecked();
    await revCheckbox.uncheck();
    await page.getByRole("button", { name: "Done" }).click();

    await page.reload();
    await page.getByRole("button", { name: "Customize Desk" }).click();
    await expect(page.getByLabel("Revenue (Month)")).not.toBeChecked();

    // Apply role preset and verify UI updates + ViewCustomizer persistence + reset works
    await page.getByRole("button", { name: /Instructor Desk/i }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await page.goto("/members");
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await page.getByRole("button", { name: "Compact" }).click();
    await page.getByRole("button", { name: "Done" }).click();

    await page.reload();
    await page.getByRole("button", { name: "Customize", exact: true }).click();
    await expect(page.getByRole("button", { name: "Compact" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Reset section" }).click();
    await page.getByRole("button", { name: "Done" }).click();

    // Account menu stays focused (theme + shortcuts); Settings has one entry (the topbar gear icon).
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("group", { name: "Color theme" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /Branch & policies/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Locations & branches/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Studio Desk layout/i })).toHaveCount(0);
    await expect(page.getByRole("menu").getByRole("link", { name: /^Settings$/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Settings$/i })).toHaveCount(1);
    await page.keyboard.press("Escape");

    // Open Settings Hub via the single topbar gear icon
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByRole("link", { name: /Appearance & Menu/i }).first().click();
    await expect(page).toHaveURL(/\/settings\/appearance$/);
    await expect(page.getByRole("heading", { name: /Settings/ })).toBeVisible();
    await expect(page.getByLabel("Filter settings")).toBeVisible();

    // Desktop sidebar '<' / '>' collapse & expand persistence + Settings left rail collapse
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();

    await page.getByRole("button", { name: "Pin" }).first().click();
    await expect(page.getByText("Pinned", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Reset UI defaults" }).click();
  });

  test("App designer manages shout outs, plans, slots, leave and chat rules", async ({ page }) => {
    await page.goto("/student-app");
    const phone = page.frameLocator('iframe[title="Student app preview"]');
    await page.getByRole("button", { name: "Content", exact: true }).click();
    await page.getByRole("button", { name: "New shout out" }).click();
    await page.getByLabel(/^Title/).fill("Best beginner");
    await page.getByLabel("Add a student").fill("Neha");
    await page.getByRole("option", { name: /Neha Kapoor/ }).click();
    await expect(phone.getByText("Neha K.")).toBeVisible();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText("Shout out published.")).toBeVisible();

    await page.getByRole("button", { name: "Diet plans", exact: true }).click();
    await page.getByRole("button", { name: "New diet plan" }).click();
    await page.getByLabel("Plan name").fill("Light week");
    await page.getByLabel("Breakfast, line 1", { exact: true }).fill("Idli and sambar");
    await expect(phone.getByText("Idli and sambar")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();

    await page.getByRole("button", { name: /^Requests/ }).click();
    await page.getByRole("button", { name: "Pause Studio practice" }).click();
    await expect(phone.getByRole("link", { name: /Studio practice/ })).toHaveCount(0);
    await page.getByRole("button", { name: /^Leave/ }).click();
    await page.getByLabel("Note to Sneha Patel (optional)").fill("Have fun");
    await page.getByRole("button", { name: "Approve" }).first().click();
    await expect(page.getByText("Leave approved for Sneha Patel.")).toBeVisible();

    await page.getByRole("button", { name: "Settings", exact: true }).last().click();
    await page.getByRole("button", { name: "Group chat", exact: true }).click();
    await page.getByRole("checkbox", { name: "Photos", exact: true }).check();
    await expect(phone.getByText(/photos/i)).toBeVisible();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page.getByText("Everything is saved.")).toBeVisible();
  });

  test("App designer shows unsaved changes in the live preview and publishes banners and events", async ({ page }) => {
    await page.goto("/student-app");
    const phone = page.frameLocator('iframe[title="Student app preview"]');
    await expect(phone.getByText("Hi, Anaya")).toBeVisible();
    await page.getByLabel("Heading for Events").fill("Shows");
    await expect(phone.getByRole("heading", { name: "Shows" })).toBeVisible();
    await page.getByRole("button", { name: "Save design" }).click();
    await expect(page.getByText("Everything is saved.")).toBeVisible();

    await page.getByRole("button", { name: "Side menu", exact: true }).click();
    const menu = phone.getByRole("dialog", { name: "Menu" });
    await page.getByLabel("Menu name for Practice plan").fill("Workout plan");
    await expect(menu.getByRole("link", { name: "Workout plan" })).toBeVisible();
    await page.getByRole("checkbox", { name: "Attendance" }).uncheck();
    await expect(menu.getByRole("link", { name: "Attendance" })).toHaveCount(0);
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(phone.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Save design" }).click();
    await expect(page.getByText("Everything is saved.")).toBeVisible();

    await page.getByRole("button", { name: "Banners", exact: true }).click();
    await page.getByRole("button", { name: "New banner" }).click();
    await page.getByLabel("Title").fill("Summer camp");
    await expect(phone.getByText("Summer camp")).toBeVisible();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByText("Banner published.")).toBeVisible();

    await page.getByRole("button", { name: "Content", exact: true }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    await page.getByRole("button", { name: "New event" }).click();
    await page.getByLabel("Title").fill("Garba night");
    await expect(phone.getByRole("heading", { name: "Garba night" })).toBeVisible();
    await page.getByRole("button", { name: "Save as draft" }).click();
    await expect(page.getByText("Students cannot see it.")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Content", exact: true }).click();
    await page.getByRole("button", { name: "Events", exact: true }).click();
    await expect(page.getByText("Garba night")).toBeVisible();
  });
});
