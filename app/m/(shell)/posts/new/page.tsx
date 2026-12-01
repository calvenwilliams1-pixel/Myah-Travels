"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { MobileTemplate } from "@/lib/mobile-api/templates";
import { BackLink } from "@/components/ui/BackLink";

export default function NewPostPage() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<MobileTemplate[] | null>(null);
  const keyRef = useRef(crypto.randomUUID());
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/m/templates");
        const data = await res.json().catch(() => null);
        if (!cancelled && res.ok && Array.isArray(data?.templates)) {
          setTemplates(data.templates);
        }
      } catch {
        // Templates are a bonus — the blank start always works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function create(templateId?: string, blank = false) {
    const trimmed = title.trim();
    if (busy) return;
    if (!trimmed) {
      setError("Give it a title first, then pick how to start.");
      titleRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/m/posts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({
          title: trimmed,
          ...(blank ? { blank: true } : templateId ? { templateId } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.post?.id) {
        setError(
          data?.error?.message ?? "That post could not be created. Please try again."
        );
        // A failed create may or may not have landed; a fresh key is
        // safe because the server stored nothing for a non-2xx.
        keyRef.current = crypto.randomUUID();
        return;
      }
      router.replace(`/m/posts/${data.post.id}`);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[640px]">
      <BackLink href="/m/posts">Posts</BackLink>
      <h1 className="font-sans text-ui-title font-semibold text-ui-text mt-3 mb-1">New post</h1>
      <p className="text-ui-secondary text-ui-muted mb-4">
        Start with a title. You can change it any time.
      </p>
      <input
        ref={titleRef}
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void create(undefined, true);
        }}
        placeholder="e.g. Three days in Lisbon"
        autoFocus
        maxLength={200}
        className="h-[52px] w-full rounded-ui border border-ui-border-input bg-surface px-4 font-sans text-ui-row text-ui-text placeholder:text-ui-subtle mb-4 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary"
      />
      {error && <p className="text-ui-danger text-ui-secondary mb-4">{error}</p>}

      <div className="space-y-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void create(undefined, true)}
          className="block w-full text-left bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card hover:border-primary active:border-primary disabled:opacity-50 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <span className="block font-medium text-ui-text">Blank</span>
          <span className="block text-ui-caption text-ui-muted mt-1">
            Just a title and your writing.
          </span>
        </button>
      </div>

      {templates && templates.length > 0 && (
        <div className="mt-8">
          <div className="flex items-baseline justify-between gap-3 mb-1">
            <h2 className="font-sans text-ui-row font-semibold text-ui-text">Or start from a template</h2>
            <a
              href="/m/templates"
              className="font-sans text-ui-secondary font-medium text-[var(--color-primary-text)] hover:underline shrink-0"
            >
              Manage templates
            </a>
          </div>
          <p className="text-ui-secondary text-ui-muted mb-3">
            The post starts with the template&apos;s layout already in place.
          </p>
          <div className="space-y-2">
            {templates.map((t) =>
              t.startable ? (
                <button
                  key={t.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void create(t.id)}
                  className="block w-full text-left bg-surface border border-ui-border rounded-ui-lg p-3 shadow-card hover:border-primary active:border-primary disabled:opacity-50 transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="block font-medium text-ui-text">{t.name}</span>
                  {t.description && (
                    <span className="block text-ui-caption text-ui-muted mt-1">{t.description}</span>
                  )}
                  {t.extraSections.length > 0 && (
                    <span className="block text-ui-caption text-ui-muted mt-1">
                      {t.extraSections.length === 1
                        ? `${t.extraSections[0]} waits for you on the computer.`
                        : `${t.extraSections.slice(0, -1).join(", ")} and ${t.extraSections[t.extraSections.length - 1]} wait for you on the computer.`}
                    </span>
                  )}
                </button>
              ) : (
                <div
                  key={t.id}
                  className="block w-full bg-canvas border border-ui-border rounded-ui-lg p-3 opacity-70"
                >
                  <span className="block font-medium text-ui-text">{t.name}</span>
                  {t.description && (
                    <span className="block text-ui-caption text-ui-muted mt-1">{t.description}</span>
                  )}
                  <span className="block text-ui-caption text-ui-muted mt-1">
                    Built on the computer.
                  </span>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
