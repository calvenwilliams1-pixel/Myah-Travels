import React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MobileApiError } from "@/lib/mobile-api";
import { getPersonDetailForMobile } from "@/lib/mobile-api/clients";
import PersonDetailScreen from "@/components/mobile/PersonDetail";

export const dynamic = "force-dynamic";

export default async function MobilePersonPage({
  params,
}: {
  params: { id: string };
}) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) notFound();

  let detail;
  try {
    detail = await getPersonDetailForMobile(id);
  } catch (err) {
    if (err instanceof MobileApiError && err.status === 404) {
      return (
        <div>
          <Link href="/m/people?tab=clients" className="font-sans text-sm font-medium text-[var(--color-primary-text)] hover:underline min-h-[44px] inline-flex items-center rounded-ui-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            ← Clients
          </Link>
          <p className="text-sm text-ui-muted mt-3">That client isn&apos;t here anymore.</p>
        </div>
      );
    }
    throw err;
  }

  return <PersonDetailScreen detail={detail} />;
}
