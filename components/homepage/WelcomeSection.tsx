import React from "react";
import { getSetting } from "@/lib/settings";
import { resolveWelcomeContent, parseWelcomeTemplateId } from "@/lib/welcome";
import { resolveWelcomePhotoSrc } from "@/lib/welcome-server";
import WelcomeView from "./WelcomeView";

/**
 * The homepage welcome section (UI style plan, Pass 1b) — server
 * wrapper. Reads the two welcome settings and renders the pure
 * WelcomeView (shared with the phone editor's preview frame, so
 * the preview is the real thing). The freeform canvas welcome
 * that predates the templates was dropped entirely (Cal,
 * 2026-11-24).
 */
export default async function WelcomeSection() {
  const [stored, templateRaw] = await Promise.all([
    getSetting("welcome_content"),
    getSetting("welcome_template"),
  ]);
  const content = resolveWelcomeContent(stored);
  const template = parseWelcomeTemplateId(templateRaw);

  return (
    <WelcomeView
      template={template}
      content={content}
      photoSrc={resolveWelcomePhotoSrc(content.photo)}
    />
  );
}
