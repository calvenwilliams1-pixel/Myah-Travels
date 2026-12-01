import React from "react";
import { notFound } from "next/navigation";
import { MobileApiError } from "@/lib/mobile-api";
import { getInquiryDetailForMobile } from "@/lib/mobile-api/clients";
import InquiryDetailScreen from "@/components/mobile/InquiryDetail";
import { BackLink } from "@/components/ui/BackLink";

export const dynamic = "force-dynamic";

export default async function MobileInquiryPage({
  params,
}: {
  params: { id: string };
}) {
  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) notFound();

  let detail;
  try {
    detail = await getInquiryDetailForMobile(id);
  } catch (err) {
    if (err instanceof MobileApiError && err.status === 404) {
      return (
        <div>
          <BackLink href="/m/people?tab=inquiries">Inquiries</BackLink>
          <p className="text-ui-secondary text-ui-muted mt-3">That inquiry isn&apos;t here anymore.</p>
        </div>
      );
    }
    throw err;
  }

  return <InquiryDetailScreen detail={detail} />;
}
