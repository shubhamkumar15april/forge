import {
  Activity,
  BarChart3,
  Bell,
  Calendar,
  CalendarDays,
  CreditCard,
  DoorOpen,
  FileText,
  GraduationCap,
  Home,
  KeyRound,
  Megaphone,
  MessagesSquare,
  Music,
  Package,
  RefreshCw,
  Shield,
  Smartphone,
  TrendingUp,
  UserCheck,
  Users,
  Video,
} from "lucide-react";
import type React from "react";

export interface NavPage {
  label: string;
  href: string;
  roles?: readonly string[];
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
}

export interface NavArea {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  pages: readonly NavPage[];
}

export interface NavSection {
  heading: string;
  areas: readonly NavArea[];
}

/** Pages hidden in demo mode because they require live server infrastructure. */
export const DEMO_SERVER_ONLY_PATHS = new Set([
  "/portal",
  "/members/import",
  "/retention",
  "/admin/reconciliation",
  "/audit",
  "/reports",
  "/accounts",
  "/accounts/roles",
  "/leads",
  "/expenses",
  "/inventory",
  "/assets",
  "/announcements",
  "/workouts",
  "/assessments",
  "/settings/account",
]);

/**
 * Dance-academy navigation: one sidebar entry per area; extra pages in an area appear as sibling tabs under the title.
 * Every page keeps its exact original role list and `canOpenPage(me, href, roles)` check.
 */
export const NAV_SECTIONS: readonly NavSection[] = [
  {
    heading: "Studio",
    areas: [
      {
        id: "desk",
        label: "Studio Desk",
        icon: Home,
        pages: [{ label: "Studio Desk", href: "/overview", roles: ["owner", "manager", "reception"] }],
      },
      {
        id: "students",
        label: "Students",
        icon: Users,
        pages: [
          { label: "Directory", href: "/members", roles: ["owner", "manager", "reception", "trainer"] },
          { label: "Enquiries", href: "/leads", roles: ["owner", "manager", "reception"] },
          { label: "Fee Plans", href: "/plans", roles: ["owner", "manager", "reception"] },
        ],
      },
      {
        id: "attendance",
        label: "Attendance",
        icon: UserCheck,
        pages: [
          { label: "Attendance", href: "/attendance", roles: ["owner", "manager", "reception"] },
          { label: "Entry & Access", href: "/access", roles: ["owner", "manager", "reception"] },
        ],
      },
      {
        id: "classes",
        label: "Classes",
        icon: CalendarDays,
        pages: [
          { label: "Batches", href: "/batches", roles: ["owner", "manager", "reception", "trainer"] },
          { label: "Class Sessions", href: "/classes" },
          { label: "Live Classes", href: "/live", roles: ["owner", "manager", "reception", "trainer"] },
          { label: "Courses", href: "/courses", roles: ["owner", "manager"] },
        ],
      },
      {
        id: "chat",
        label: "Group Chat",
        icon: MessagesSquare,
        pages: [{ label: "Group Chat", href: "/chat", roles: ["owner", "manager", "reception", "trainer"] }],
      },
    ],
  },
  {
    heading: "Operations",
    areas: [
      {
        id: "finance",
        label: "Finance",
        icon: CreditCard,
        pages: [
          { label: "Payments & Invoices", href: "/billing", roles: ["owner", "manager", "reception"] },
          { label: "Online payments", href: "/billing/online", roles: ["owner", "manager", "reception"] },
          { label: "Renewals", href: "/renewals", roles: ["owner", "manager", "reception"] },
          { label: "Expenses", href: "/expenses", roles: ["owner", "manager"] },
          { label: "Reconciliation", href: "/admin/reconciliation", roles: ["owner"] },
        ],
      },
      {
        id: "shop",
        label: "Shop & equipment",
        icon: Package,
        pages: [
          { label: "Costumes & Merch", href: "/inventory", roles: ["owner", "manager", "reception"] },
          { label: "Studio Equipment", href: "/assets", roles: ["owner", "manager", "trainer"] },
        ],
      },
      {
        id: "team",
        label: "Team",
        icon: Shield,
        pages: [
          { label: "Instructors", href: "/trainers", roles: ["owner", "manager", "reception", "trainer"] },
          { label: "Staff", href: "/accounts", roles: ["owner", "manager"] },
          { label: "Staff Roles", href: "/accounts/roles", roles: ["owner"] },
        ],
      },
      {
        id: "communications",
        label: "Announcements & app",
        icon: Megaphone,
        pages: [
          { label: "Announcements", href: "/announcements" },
          { label: "Notifications", href: "/notifications", roles: ["owner", "manager"] },
          { label: "Student App", href: "/student-app", roles: ["owner", "manager"] },
        ],
      },
    ],
  },
  {
    heading: "Training",
    areas: [
      {
        id: "portal",
        label: "Portal",
        icon: Home,
        pages: [{ label: "Portal", href: "/portal", roles: ["trainer", "member"] }],
      },
      {
        id: "workouts",
        label: "Practice Plans",
        icon: Music,
        pages: [{ label: "Practice Plans", href: "/workouts", roles: ["trainer", "member"] }],
      },
      {
        id: "assessments",
        label: "Skill Reviews",
        icon: Activity,
        pages: [{ label: "Skill Reviews", href: "/assessments", roles: ["trainer", "member"] }],
      },
    ],
  },
  {
    heading: "Management",
    areas: [
      {
        id: "insights",
        label: "Insights",
        icon: BarChart3,
        pages: [
          { label: "Analytics", href: "/insights", roles: ["owner", "manager"] },
          { label: "Reports", href: "/reports", roles: ["owner", "manager"] },
          { label: "Audit", href: "/audit", roles: ["owner"] },
        ],
      },
      {
        id: "retention",
        label: "Retention",
        icon: RefreshCw,
        pages: [{ label: "Retention", href: "/retention", roles: ["owner"] }],
      },
    ],
  },
];

/** Plain flat list shown to students (`role === "member"`), without group headings or admin tabs. */
export const MEMBER_NAV_ITEMS: readonly {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  roles?: readonly string[];
}[] = [
  { label: "Portal", href: "/portal", icon: Home, roles: ["trainer", "member"] },
  { label: "Practice Plans", href: "/workouts", icon: Music, roles: ["trainer", "member"] },
  { label: "Skill Reviews", href: "/assessments", icon: Activity, roles: ["trainer", "member"] },
  { label: "Class Sessions", href: "/classes", icon: Calendar },
  { label: "Announcements", href: "/announcements", icon: Megaphone },
];

export const COMMAND_DESTINATIONS: readonly {
  label: string;
  category: string;
  href: string;
  roles?: readonly string[];
}[] = [
  { label: "Studio Desk (Overview)", category: "Studio", href: "/overview", roles: ["owner", "manager", "reception"] },
  { label: "My Portal", category: "Training", href: "/portal", roles: ["trainer", "member"] },
  { label: "Students Directory", category: "Students", href: "/members", roles: ["owner", "manager", "reception", "trainer"] },
  { label: "Add Student (Quick Form)", category: "Students", href: "/members/new", roles: ["owner", "manager", "reception"] },
  { label: "Enrol New Student", category: "Students", href: "/enroll", roles: ["owner", "manager", "reception"] },
  { label: "Import Students CSV", category: "Students", href: "/members/import", roles: ["owner", "manager"] },
  { label: "Attendance & Check-in", category: "Studio", href: "/attendance", roles: ["owner", "manager", "reception"] },
  { label: "Entry & Access (biometric door rules)", category: "Studio", href: "/access", roles: ["owner", "manager", "reception"] },
  { label: "Classes Schedule", category: "Classes", href: "/classes" },
  { label: "Batches & Weekly Schedule", category: "Classes", href: "/batches", roles: ["owner", "manager", "reception", "trainer"] },
  { label: "Group Chat", category: "Classes", href: "/chat", roles: ["owner", "manager", "reception", "trainer"] },
  { label: "Live Classes & Meetings", category: "Classes", href: "/live", roles: ["owner", "manager", "reception", "trainer"] },
  { label: "Create Class Session", category: "Classes", href: "/classes/new", roles: ["owner", "manager", "reception"] },
  { label: "Payments & Invoices", category: "Finance", href: "/billing", roles: ["owner", "manager", "reception"] },
  { label: "Online Payments & Autopay", category: "Finance", href: "/billing/online", roles: ["owner", "manager", "reception"] },
  { label: "Fee Plans", category: "Students", href: "/plans", roles: ["owner", "manager", "reception"] },
  { label: "Renewals Queue", category: "Finance", href: "/renewals", roles: ["owner", "manager", "reception"] },
  { label: "Expenses Ledger", category: "Finance", href: "/expenses", roles: ["owner", "manager"] },
  { label: "Ledger Reconciliation", category: "Finance", href: "/admin/reconciliation", roles: ["owner"] },
  { label: "Costumes & Merchandise", category: "Shop", href: "/inventory", roles: ["owner", "manager", "reception"] },
  { label: "Studio Equipment", category: "Shop", href: "/assets", roles: ["owner", "manager", "trainer"] },
  { label: "Announcements", category: "Communications", href: "/announcements" },
  { label: "Notifications & Nightly Summary", category: "Communications", href: "/notifications", roles: ["owner", "manager"] },
  { label: "Student App (banners, shout outs, plans, slots, leave)", category: "Communications", href: "/student-app", roles: ["owner", "manager"] },
  { label: "Courses, Lessons & Coupons", category: "Classes", href: "/courses", roles: ["owner", "manager"] },
  { label: "Instructors Roster", category: "Team", href: "/trainers", roles: ["owner", "manager", "reception", "trainer"] },
  { label: "Practice Plans", category: "Training", href: "/workouts", roles: ["trainer", "member"] },
  { label: "Skill Reviews", category: "Training", href: "/assessments", roles: ["trainer", "member"] },
  { label: "Analytics & Insights", category: "Insights", href: "/insights", roles: ["owner", "manager"] },
  { label: "Reports & Exports", category: "Insights", href: "/reports", roles: ["owner", "manager"] },
  { label: "Enquiries Pipeline", category: "Students", href: "/leads", roles: ["owner", "manager", "reception"] },
  { label: "Staff Accounts", category: "Team", href: "/accounts", roles: ["owner", "manager"] },
  { label: "Staff Roles", category: "Team", href: "/accounts/roles", roles: ["owner"] },
  { label: "All Settings", category: "Settings", href: "/settings" },
  { label: "Branch & Policies Settings", category: "Settings", href: "/settings/branch", roles: ["owner", "manager"] },
  { label: "Locations & Branches Settings", category: "Settings", href: "/settings/locations", roles: ["owner", "manager"] },
  { label: "Studio Desk Layout Settings", category: "Settings", href: "/settings/desk", roles: ["owner", "manager", "reception"] },
  { label: "Appearance & Menu Settings", category: "Settings", href: "/settings/appearance" },
  { label: "Integrations Settings", category: "Settings", href: "/settings/integrations", roles: ["owner", "manager"] },
  { label: "Team & Compliance Settings", category: "Settings", href: "/settings/team", roles: ["owner", "manager"] },
  { label: "Account & Security", category: "Settings", href: "/settings/account" },
  { label: "Audit Log", category: "Insights", href: "/audit", roles: ["owner"] },
  { label: "Privacy & Retention", category: "Management", href: "/retention", roles: ["owner"] },
];

export const MOBILE_ICONS: Record<string, NavArea["icon"]> = {
  "/overview": Home,
  "/portal": Home,
  "/members": Users,
  "/attendance": UserCheck,
  "/access": DoorOpen,
  "/batches": CalendarDays,
  "/chat": MessagesSquare,
  "/live": Video,
  "/classes": Calendar,
  "/billing": CreditCard,
  "/plans": FileText,
  "/expenses": TrendingUp,
  "/inventory": Package,
  "/assets": Package,
  "/leads": Activity,
  "/insights": BarChart3,
  "/notifications": Bell,
  "/student-app": Smartphone,
  "/courses": GraduationCap,
  "/workouts": Music,
  "/assessments": Activity,
  "/accounts/roles": KeyRound,
};

export const PUBLIC_PATHS = new Set(["/", "/login", "/setup", "/offline", "/403", "/404"]);

/** Cross-module workflow links shown under "Related" in PageHeader (matching v2 RELATED_SETS). */
export const RELATED_SETS: readonly { label: string; pages: readonly { href: string; label: string; roles?: readonly string[] }[] }[] = [
  {
    label: "Renewals",
    pages: [
      { href: "/renewals", label: "Renewals", roles: ["owner", "manager", "reception"] },
      { href: "/plans", label: "Fee Plans", roles: ["owner", "manager", "reception"] },
      { href: "/billing", label: "Payments & Invoices", roles: ["owner", "manager", "reception"] },
    ],
  },
  {
    label: "Door access",
    pages: [
      { href: "/attendance", label: "Attendance", roles: ["owner", "manager", "reception"] },
      { href: "/access", label: "Entry & Access", roles: ["owner", "manager", "reception"] },
      { href: "/settings/integrations", label: "Integrations", roles: ["owner", "manager"] },
    ],
  },
  {
    label: "Privacy",
    pages: [
      { href: "/retention", label: "Retention", roles: ["owner"] },
      { href: "/audit", label: "Audit", roles: ["owner"] },
      { href: "/accounts", label: "Staff", roles: ["owner", "manager"] },
    ],
  },
];

/** Parent fallback for detail & workflow routes so PageHeader renders a clean Back link automatically. */
export const PARENT_ROUTES: readonly { prefix: string; parent: string; label: string }[] = [
  { prefix: "/members/new", parent: "/members", label: "Students" },
  { prefix: "/members/import", parent: "/members", label: "Students" },
  { prefix: "/members/", parent: "/members", label: "Students" },
  { prefix: "/enroll", parent: "/members", label: "Students" },
  { prefix: "/classes/new", parent: "/classes", label: "Class Sessions" },
  { prefix: "/classes/", parent: "/classes", label: "Class Sessions" },
  { prefix: "/live/", parent: "/live", label: "Live Classes" },
  { prefix: "/leads/", parent: "/leads", label: "Enquiries" },
  { prefix: "/trainers/", parent: "/trainers", label: "Instructors" },
  { prefix: "/billing/invoices/", parent: "/billing", label: "Payments & Invoices" },
  { prefix: "/billing/payments/", parent: "/billing", label: "Payments & Invoices" },
  { prefix: "/settings/", parent: "/settings", label: "Settings" },
];
