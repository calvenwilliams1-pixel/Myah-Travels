import React from "react";
import { BackLink } from "@/components/ui/BackLink";
import { PasswordForm } from "@/components/mobile/settings/PasswordForm";

export const dynamic = "force-dynamic";

/** Change password (parity fix slice G). */
export default function MobilePasswordPage() {
  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Change password
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        The password you sign in with.
      </p>
      <PasswordForm />
    </div>
  );
}
