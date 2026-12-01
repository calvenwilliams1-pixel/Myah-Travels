"use client";

/**
 * Name & tagline editor (settings surface v1, 2026-11-30).
 * Two fields, one-line helpers, counters only near the cap,
 * sticky save bar, localStorage draft net (this screen only —
 * the pickers need none), 409 banner, saved toast with Undo.
 */

import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { codePointLength } from "@/lib/welcome";
import { SETTINGS_CAPS } from "@/lib/settings/normalize";
import {
  useGroupSave,
  type GroupValues,
  type GroupView,
} from "./settings-client";
import { ConflictBanner, ErrorBanner, FieldError } from "./SettingsBanners";

const DRAFT_KEY = "mct:settings-identity-draft";

function Counter({ value, cap }: { value: string; cap: number }) {
  const len = codePointLength(value);
  if (len < cap * 0.85) return null;
  return (
    <span
      className={`text-xs ${len > cap ? "text-red-700 font-semibold" : "text-ui-muted"}`}
    >
      {len}/{cap}
    </span>
  );
}

export function NameEditor({ initial }: { initial: GroupView }) {
  const [siteName, setSiteName] = useState(String(initial.values.site_name ?? ""));
  const [tagline, setTagline] = useState(String(initial.values.tagline ?? ""));
  const [saved, setSaved] = useState({
    site_name: String(initial.values.site_name ?? ""),
    tagline: String(initial.values.tagline ?? ""),
  });

  const applyValues = (values: GroupValues) => {
    const next = {
      site_name: String(values.site_name ?? ""),
      tagline: String(values.tagline ?? ""),
    };
    setSiteName(next.site_name);
    setTagline(next.tagline);
    setSaved(next);
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      // ignore
    }
  };

  const { saving, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("identity", initial, applyValues);

  // Draft net: restore an unsaved draft, keep it fresh as she types.
  useEffect(() => {
    try {
      const draft = localStorage.getItem(DRAFT_KEY);
      if (draft) {
        const parsed = JSON.parse(draft) as { site_name?: string; tagline?: string };
        if (typeof parsed.site_name === "string") setSiteName(parsed.site_name);
        if (typeof parsed.tagline === "string") setTagline(parsed.tagline);
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ site_name: siteName, tagline })
      );
    } catch {
      // ignore
    }
  }, [siteName, tagline]);

  const dirty = siteName !== saved.site_name || tagline !== saved.tagline;

  const onSave = () => {
    const body: Record<string, unknown> = {};
    if (siteName !== saved.site_name) body.site_name = siteName;
    if (tagline !== saved.tagline) body.tagline = tagline;
    void save(body, {
      undoBody: (previous, newHash) => ({
        baseHash: newHash,
        site_name: String(previous.site_name ?? ""),
        tagline: String(previous.tagline ?? ""),
      }),
    });
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}

      <div className="space-y-5">
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="site-name" className="text-sm font-semibold text-ui-text">
              Site name
            </label>
            <Counter value={siteName} cap={SETTINGS_CAPS.site_name} />
          </div>
          <input
            id="site-name"
            type="text"
            value={siteName}
            onChange={(e) => setSiteName(e.target.value)}
            placeholder="MyCalTravels"
            autoComplete="off"
            className="mt-1.5 w-full min-h-[44px] rounded-ui-md border border-ui-border bg-surface px-3 py-2 text-base text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <p className="text-sm text-ui-muted mt-1.5">
            Shows at the top of every page, in the browser tab and in emails.
          </p>
          <FieldError message={fields?.site_name} />
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="site-tagline" className="text-sm font-semibold text-ui-text">
              Tagline
            </label>
            <Counter value={tagline} cap={SETTINGS_CAPS.tagline} />
          </div>
          <textarea
            id="site-tagline"
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            placeholder="A line about what you do"
            rows={3}
            className="mt-1.5 w-full rounded-ui-md border border-ui-border bg-surface px-3 py-2 text-base text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <p className="text-sm text-ui-muted mt-1.5">
            Shows under your name on the homepage.
          </p>
          <FieldError message={fields?.tagline} />
        </div>
      </div>

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button
            onClick={onSave}
            disabled={!dirty || saving}
            className="min-h-[44px] flex-1"
          >
            {saving ? "Saving…" : "Save"}
          </Button>
          {dirty && !saving && (
            <span className="text-sm text-ui-muted">Unsaved changes</span>
          )}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
