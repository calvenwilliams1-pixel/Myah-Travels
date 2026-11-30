"use client";

// The welcome preview frame (welcome editor, 2026-11-30): renders
// the real WelcomeView from drafts the editor posts in, at a true
// phone/computer viewport width inside an iframe — so media
// queries answer honestly. Reports its height back so the editor
// can size the frame. Auth comes from the /m layout.

import React, { useEffect, useRef, useState } from "react";
import WelcomeView from "@/components/homepage/WelcomeView";
import {
  EMPTY_WELCOME,
  type WelcomeContent,
  type WelcomeTemplateId,
} from "@/lib/welcome";

interface Draft {
  template: WelcomeTemplateId;
  content: WelcomeContent;
  photoSrc: string;
}

export default function WelcomePreviewFrame() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return;
      const data = e.data as {
        type?: string;
        template?: WelcomeTemplateId;
        content?: WelcomeContent;
        photoSrc?: string;
      } | null;
      if (!data || data.type !== "welcome-preview" || !data.content || !data.template) return;
      setDraft({
        template: data.template,
        content: data.content,
        photoSrc: data.photoSrc ?? data.content.photo,
      });
    }
    window.addEventListener("message", onMessage);
    window.parent?.postMessage({ type: "welcome-preview-ready" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const report = () => {
      window.parent?.postMessage(
        { type: "welcome-preview-height", height: Math.ceil(el.getBoundingClientRect().height) },
        window.location.origin
      );
    };
    const ro = new ResizeObserver(report);
    ro.observe(el);
    report();
    return () => ro.disconnect();
  }, [draft]);

  return (
    <div ref={wrapRef} className="bg-white">
      {draft ? (
        <WelcomeView
          template={draft.template}
          content={draft.content}
          photoSrc={draft.photoSrc}
          preview
        />
      ) : (
        <WelcomeView template="banner" content={EMPTY_WELCOME} photoSrc="" preview />
      )}
    </div>
  );
}
