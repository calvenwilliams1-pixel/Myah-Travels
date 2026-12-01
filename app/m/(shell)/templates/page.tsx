import React from "react";
import TemplatesManager from "@/components/mobile/TemplatesManager";

export const dynamic = "force-dynamic";

export default function MobileTemplatesPage() {
  return (
    <div className="mx-auto w-full max-w-[640px]">
      <TemplatesManager />
    </div>
  );
}
