"use client";

import React, { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/**
 * Android install button. Chrome only fires beforeinstallprompt
 * when the app is installable and the user has engaged, so the
 * button appears on its own schedule rather than on first load.
 * After accepting, Android mints the home-screen icon in the
 * background — say so, or it looks like nothing happened.
 */
export default function InstallButton() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState(false);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(display-mode: standalone)").matches) {
      setStandalone(true);
      return;
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (standalone) return null;
  if (installing) {
    return (
      <span className="text-xs text-gray-500">
        Installing — the icon appears on your home screen in a few seconds.
      </span>
    );
  }
  if (!deferred) return null;

  return (
    <button
      type="button"
      className="text-sm font-medium text-primary hover:underline"
      onClick={async () => {
        await deferred.prompt();
        const choice = await deferred.userChoice;
        setDeferred(null);
        if (choice.outcome === "accepted") setInstalling(true);
      }}
    >
      Install app
    </button>
  );
}
