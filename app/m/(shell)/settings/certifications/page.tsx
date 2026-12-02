import React from "react";
import { BackLink } from "@/components/ui/BackLink";
import { CertificationsManager } from "@/components/mobile/settings/CertificationsManager";
import { listCertificationsForMobile } from "@/lib/mobile-api/settings-depth";

export const dynamic = "force-dynamic";

/** Certifications (parity fix slice G). */
export default async function MobileCertificationsPage() {
  const { certifications } = await listCertificationsForMobile();

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/settings">Site settings</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-2 mb-1">
        Certifications
      </h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Shown in your site footer.
      </p>
      <CertificationsManager initial={certifications} />
    </div>
  );
}
