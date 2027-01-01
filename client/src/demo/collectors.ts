/** Staff who can take a payment in demo mode. */
export const DEMO_COLLECTORS = [
  { id: "demo-asha", name: "Asha Rao" },
  { id: "demo-ravi", name: "Ravi Iyer" },
  { id: "demo-neha", name: "Neha Shah" },
];

export const demoCollectorName = (id: string): string => DEMO_COLLECTORS.find((p) => p.id === id)?.name ?? "Staff";
