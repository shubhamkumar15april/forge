"use client";

import React from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { AccountSecurityPanels } from "@/components/settings/account-security-panels";
import { useSession } from "@/lib/auth/session-context";

export default function MyAccountPage() {
  const { mustChangePassword } = useSession();

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Account"
        subtitle="Manage your session, password, and Super admin TOTP MFA"
        actions={
          !mustChangePassword ? (
            <Button asChild variant="secondary">
              <Link href="/settings">Open All Settings</Link>
            </Button>
          ) : undefined
        }
      />

      {mustChangePassword ? (
        <Notice tone="warning">
          <span className="block font-semibold">Temporary password change required</span>
          <span className="mt-1 block text-xs">
            You must set a new password (12+ characters) before accessing other Forge screens.
          </span>
        </Notice>
      ) : null}

      <AccountSecurityPanels />
    </div>
  );
}
