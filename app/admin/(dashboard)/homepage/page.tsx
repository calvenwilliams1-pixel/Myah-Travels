import React from "react";
import WelcomeSettingsForm from "./WelcomeSettingsForm";
import { getWelcomeState } from "@/lib/welcome-server";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Homepage Editor | MyCalTravels Admin",
};

export default async function HomepageEditorPage() {
  // One read for template + content + baseHash (parity pass,
  // 2026-12-01): the hash rides along so the save can spot a
  // welcome that changed on another device.
  const state = getWelcomeState();

  return (
    <div>
      <h1 className="text-2xl font-semibold mb-4">Homepage Editor</h1>

      <WelcomeSettingsForm
        initialTemplate={state.template}
        initialContent={state.content}
        initialBaseHash={state.baseHash}
      />
    </div>
  );
}
