"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { RequiredMark } from "@/components/ui/required-mark";
import { ApiProblemError, useSession } from "@/lib/auth/session-context";
import { isDemoMode } from "@/lib/data/mode";

export default function SetupPage() {
  const router = useRouter();
  const demo = isDemoMode();
  const { apiFetch } = useSession();

  const [initialized, setInitialized] = useState<boolean | null>(null);
  const [setupToken, setSetupToken] = useState("");
  const [branchName, setBranchName] = useState("Forge Flagship");
  const [timeZone, setTimeZone] = useState("Asia/Kolkata");
  const [currency, setCurrency] = useState("INR");
  const [defaultCountryCode, setDefaultCountryCode] = useState("+91");
  const [fyStartMonth, setFyStartMonth] = useState(4);
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (demo) return;
    let active = true;
    void fetch("/api/v1/setup/status", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Status check failed"))))
      .then((json: { initialized?: boolean } | null) => {
        if (active && json) setInitialized(Boolean(json.initialized));
      })
      .catch(() => {
        if (active) setStatusError("Unable to check server setup status. Verify the Forge server is running.");
      });
    return () => {
      active = false;
    };
  }, [demo]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch("/api/v1/setup", {
        method: "POST",
        body: {
          setupToken: setupToken.trim(),
          branch: {
            name: branchName.trim(),
            timeZone: timeZone.trim(),
            currency: currency.trim().toUpperCase(),
            defaultCountryCode: defaultCountryCode.trim(),
            financialYearStartMonth: Number(fyStartMonth),
          },
          owner: {
            displayName: ownerName.trim(),
            email: ownerEmail.trim(),
            password: ownerPassword,
          },
        },
      });
      router.push("/login");
    } catch (err) {
      setError(err instanceof ApiProblemError ? err.message : "Failed to complete initial setup.");
    } finally {
      setSubmitting(false);
    }
  };

  if (demo) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <Card className="space-y-3">
          <CardTitle>First-run setup</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            Initial setup only applies when running against a live Forge API in Server Mode.
          </p>
          <Button asChild allowOffline>
            <Link href="/overview">Return to Demo Overview</Link>
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <PageHeader
        title="Initial Forge Setup"
        subtitle="Configure your first academy branch, local timezone, currency, and primary Super admin account"
      />

      {statusError ? (
        <Card className="space-y-3">
          <Notice tone="error">{statusError}</Notice>
          <Button asChild variant="secondary" allowOffline>
            <Link href="/login">Back to Sign in</Link>
          </Button>
        </Card>
      ) : initialized === null ? (
        <Card>
          <p className="text-sm text-[var(--color-text-secondary)]">Checking deployment initialization status...</p>
        </Card>
      ) : initialized ? (
        <Card className="space-y-3">
          <CardTitle>Forge is already initialized</CardTitle>
          <p className="text-sm text-[var(--color-text-secondary)]">
            First-run setup has already completed for this deployment.
          </p>
          <Button asChild allowOffline>
            <Link href="/login">Go to Sign in</Link>
          </Button>
        </Card>
      ) : (
        <Card>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="setup-token" className="mb-1 block text-sm font-medium">
                One-time setup token<RequiredMark />
              </label>
              <input
                id="setup-token"
                required
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                className="field w-full font-mono"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="branch-name" className="mb-1 block text-sm font-medium">
                  Branch name<RequiredMark />
                </label>
                <input
                  id="branch-name"
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="branch-tz" className="mb-1 block text-sm font-medium">
                  IANA Time zone<RequiredMark />
                </label>
                <input
                  id="branch-tz"
                  required
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                  className="field w-full"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="branch-currency" className="mb-1 block text-sm font-medium">
                  Currency
                </label>
                <input
                  id="branch-currency"
                  required
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  className="field w-full font-mono uppercase"
                />
              </div>
              <div>
                <label htmlFor="branch-cc" className="mb-1 block text-sm font-medium">
                  Default country code
                </label>
                <input
                  id="branch-cc"
                  required
                  value={defaultCountryCode}
                  onChange={(e) => setDefaultCountryCode(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="branch-fy" className="mb-1 block text-sm font-medium">
                  FY start month
                </label>
                <select
                  id="branch-fy"
                  value={fyStartMonth}
                  onChange={(e) => setFyStartMonth(Number(e.target.value))}
                  className="field w-full"
                >
                  {[
                    "January", "February", "March", "April", "May", "June",
                    "July", "August", "September", "October", "November", "December",
                  ].map((m, idx) => (
                    <option key={m} value={idx + 1}>
                      {idx + 1} — {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="owner-name" className="mb-1 block text-sm font-medium">
                  Super admin display name<RequiredMark />
                </label>
                <input
                  id="owner-name"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="field w-full"
                />
              </div>
              <div>
                <label htmlFor="owner-email" className="mb-1 block text-sm font-medium">
                  Super admin email<RequiredMark />
                </label>
                <input
                  id="owner-email"
                  type="email"
                  required
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="field w-full"
                />
              </div>
            </div>

            <div>
              <label htmlFor="owner-password" className="mb-1 block text-sm font-medium">
                Super admin password (minimum 12 characters)<RequiredMark />
              </label>
              <div className="relative">
                <input
                  id="owner-password"
                  type={showPassword ? "text" : "password"}
                  minLength={12}
                  required
                  value={ownerPassword}
                  onChange={(e) => setOwnerPassword(e.target.value)}
                  className="field w-full pr-16"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute top-1/2 right-1.5 inline-flex h-8 -translate-y-1/2 items-center rounded px-2 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <Notice tone="error">{error}</Notice>

            <Button type="submit" loading={submitting} className="w-full">
              {submitting ? "Initializing branch..." : "Initialize Forge"}
            </Button>

            <p className="text-center text-xs text-[var(--color-text-secondary)]">
              Already configured?{" "}
              <Link href="/login" className="font-semibold text-[var(--color-accent-text)] hover:underline">
                Go to Sign in
              </Link>
            </p>
          </form>
        </Card>
      )}
    </div>
  );
}
