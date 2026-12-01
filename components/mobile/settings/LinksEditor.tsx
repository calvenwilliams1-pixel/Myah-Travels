"use client";

/**
 * Links & footer editor (settings surface v1.1, 2026-11-30):
 * Instagram, YouTube, and the footer line. She can type a
 * handle, an @handle, or paste a profile link — the server
 * stores one canonical form. TikTok and Facebook stay off the
 * phone (they don't show on the site yet).
 */

import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { codePointLength } from "@/lib/welcome";
import { SETTINGS_CAPS } from "@/lib/settings/normalize";
import {
  useGroupSave,
  type GroupValues,
  type GroupView,
} from "./settings-client";
import { ConflictBanner, ErrorBanner, FieldError } from "./SettingsBanners";

function Counter({ value, cap }: { value: string; cap: number }) {
  const len = codePointLength(value);
  if (len < cap * 0.85) return null;
  return (
    <span className={`text-xs ${len > cap ? "text-red-700 font-semibold" : "text-ui-muted"}`}>
      {len}/{cap}
    </span>
  );
}

export function LinksEditor({ initial }: { initial: GroupView }) {
  const [instagram, setInstagram] = useState(String(initial.values.instagram ?? ""));
  const [youtube, setYoutube] = useState(String(initial.values.youtube ?? ""));
  const [footerText, setFooterText] = useState(String(initial.values.footer_text ?? ""));
  const [saved, setSaved] = useState({
    instagram: String(initial.values.instagram ?? ""),
    youtube: String(initial.values.youtube ?? ""),
    footer_text: String(initial.values.footer_text ?? ""),
  });

  const applyValues = (values: GroupValues) => {
    const next = {
      instagram: String(values.instagram ?? ""),
      youtube: String(values.youtube ?? ""),
      footer_text: String(values.footer_text ?? ""),
    };
    setInstagram(next.instagram);
    setYoutube(next.youtube);
    setFooterText(next.footer_text);
    setSaved(next);
  };

  const { saving, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("links", initial, applyValues);

  const dirty =
    instagram !== saved.instagram ||
    youtube !== saved.youtube ||
    footerText !== saved.footer_text;

  const onSave = () => {
    const body: Record<string, unknown> = {};
    if (instagram !== saved.instagram) body.instagram = instagram;
    if (youtube !== saved.youtube) body.youtube = youtube;
    if (footerText !== saved.footer_text) body.footer_text = footerText;
    void save(body, {
      undoBody: (previous, newHash) => ({
        baseHash: newHash,
        instagram: String(previous.instagram ?? ""),
        youtube: String(previous.youtube ?? ""),
        footer_text: String(previous.footer_text ?? ""),
      }),
    });
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}

      <div className="space-y-5">
        <div>
          <label htmlFor="instagram" className="text-sm font-semibold text-ui-text">
            Instagram
          </label>
          <input
            id="instagram"
            type="text"
            value={instagram}
            onChange={(e) => setInstagram(e.target.value)}
            placeholder="@yourname"
            autoComplete="off"
            autoCapitalize="none"
            className="mt-1.5 w-full min-h-[44px] rounded-ui-md border border-ui-border bg-surface px-3 py-2 text-base text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <p className="text-sm text-ui-muted mt-1.5">
            Your name there, or a link to your profile. Shows at the bottom of every page.
          </p>
          <FieldError message={fields?.instagram} />
        </div>

        <div>
          <label htmlFor="youtube" className="text-sm font-semibold text-ui-text">
            YouTube
          </label>
          <input
            id="youtube"
            type="text"
            value={youtube}
            onChange={(e) => setYoutube(e.target.value)}
            placeholder="@yourchannel"
            autoComplete="off"
            autoCapitalize="none"
            className="mt-1.5 w-full min-h-[44px] rounded-ui-md border border-ui-border bg-surface px-3 py-2 text-base text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <p className="text-sm text-ui-muted mt-1.5">
            Your channel name, or a link to your channel.
          </p>
          <FieldError message={fields?.youtube} />
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="footer-text" className="text-sm font-semibold text-ui-text">
              Footer line
            </label>
            <Counter value={footerText} cap={SETTINGS_CAPS.footer_text} />
          </div>
          <textarea
            id="footer-text"
            value={footerText}
            onChange={(e) => setFooterText(e.target.value)}
            placeholder="A short line at the bottom of every page"
            rows={3}
            className="mt-1.5 w-full rounded-ui-md border border-ui-border bg-surface px-3 py-2 text-base text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <p className="text-sm text-ui-muted mt-1.5">Shows at the bottom of every page.</p>
          <FieldError message={fields?.footer_text} />
        </div>
      </div>

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-2xl mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button onClick={onSave} disabled={!dirty || saving} className="min-h-[44px] flex-1">
            {saving ? "Saving…" : "Save"}
          </Button>
          {dirty && !saving && <span className="text-sm text-ui-muted">Unsaved changes</span>}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
