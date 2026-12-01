"use client";

/**
 * Links & footer editor (settings surface v1.1, 2026-11-30):
 * Instagram, YouTube, TikTok, Facebook, and the footer line. She
 * can type a handle, an @handle, or paste a profile link — the
 * server stores one canonical form. (TikTok/Facebook joined the
 * phone editor in the 2026-12-01 parity fix pass.)
 */

import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASSES } from "@/components/ui/Field";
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
    <span className={`text-ui-caption ${len > cap ? "text-red-700 font-semibold" : "text-ui-muted"}`}>
      {len}/{cap}
    </span>
  );
}

export function LinksEditor({ initial }: { initial: GroupView }) {
  const [instagram, setInstagram] = useState(String(initial.values.instagram ?? ""));
  const [youtube, setYoutube] = useState(String(initial.values.youtube ?? ""));
  const [tiktok, setTiktok] = useState(String(initial.values.tiktok ?? ""));
  const [facebook, setFacebook] = useState(String(initial.values.facebook ?? ""));
  const [footerText, setFooterText] = useState(String(initial.values.footer_text ?? ""));
  const [saved, setSaved] = useState({
    instagram: String(initial.values.instagram ?? ""),
    youtube: String(initial.values.youtube ?? ""),
    tiktok: String(initial.values.tiktok ?? ""),
    facebook: String(initial.values.facebook ?? ""),
    footer_text: String(initial.values.footer_text ?? ""),
  });

  const applyValues = (values: GroupValues) => {
    const next = {
      instagram: String(values.instagram ?? ""),
      youtube: String(values.youtube ?? ""),
      tiktok: String(values.tiktok ?? ""),
      facebook: String(values.facebook ?? ""),
      footer_text: String(values.footer_text ?? ""),
    };
    setInstagram(next.instagram);
    setYoutube(next.youtube);
    setTiktok(next.tiktok);
    setFacebook(next.facebook);
    setFooterText(next.footer_text);
    setSaved(next);
  };

  const { saving, justSaved, conflict, error, fields, save, useLatest, keepMine } =
    useGroupSave("links", initial, applyValues);

  const dirty =
    instagram !== saved.instagram ||
    youtube !== saved.youtube ||
    tiktok !== saved.tiktok ||
    facebook !== saved.facebook ||
    footerText !== saved.footer_text;

  const onSave = () => {
    const body: Record<string, unknown> = {};
    if (instagram !== saved.instagram) body.instagram = instagram;
    if (youtube !== saved.youtube) body.youtube = youtube;
    if (tiktok !== saved.tiktok) body.tiktok = tiktok;
    if (facebook !== saved.facebook) body.facebook = facebook;
    if (footerText !== saved.footer_text) body.footer_text = footerText;
    void save(body, {
      undoBody: (previous, newHash) => ({
        baseHash: newHash,
        instagram: String(previous.instagram ?? ""),
        youtube: String(previous.youtube ?? ""),
        tiktok: String(previous.tiktok ?? ""),
        facebook: String(previous.facebook ?? ""),
        footer_text: String(previous.footer_text ?? ""),
      }),
    });
  };

  return (
    <div>
      {conflict && <ConflictBanner onUseLatest={useLatest} onKeepMine={keepMine} />}
      {error && <ErrorBanner message={error} />}

      <div className="space-y-6">
        <div>
          <label htmlFor="instagram" className="text-ui-secondary font-semibold text-ui-text">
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
            className={`${INPUT_CLASSES} mt-2`}
          />
          <p className="text-ui-secondary text-ui-muted mt-2">
            Your name there, or a link to your profile. Shows at the bottom of every page.
          </p>
          <FieldError message={fields?.instagram} />
        </div>

        <div>
          <label htmlFor="youtube" className="text-ui-secondary font-semibold text-ui-text">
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
            className={`${INPUT_CLASSES} mt-2`}
          />
          <p className="text-ui-secondary text-ui-muted mt-2">
            Your channel name, or a link to your channel.
          </p>
          <FieldError message={fields?.youtube} />
        </div>

        <div>
          <label htmlFor="tiktok" className="text-ui-secondary font-semibold text-ui-text">
            TikTok
          </label>
          <input
            id="tiktok"
            type="text"
            value={tiktok}
            onChange={(e) => setTiktok(e.target.value)}
            placeholder="@yourname"
            autoComplete="off"
            autoCapitalize="none"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <p className="text-ui-secondary text-ui-muted mt-2">
            Your name there, or a link to your profile.
          </p>
          <FieldError message={fields?.tiktok} />
        </div>

        <div>
          <label htmlFor="facebook" className="text-ui-secondary font-semibold text-ui-text">
            Facebook
          </label>
          <input
            id="facebook"
            type="text"
            value={facebook}
            onChange={(e) => setFacebook(e.target.value)}
            placeholder="yourpage"
            autoComplete="off"
            autoCapitalize="none"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <p className="text-ui-secondary text-ui-muted mt-2">
            Your page name, or a link to your page.
          </p>
          <FieldError message={fields?.facebook} />
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="footer-text" className="text-ui-secondary font-semibold text-ui-text">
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
            className="mt-2 w-full rounded-ui-md border border-ui-border bg-surface px-3 py-2 text-ui-body text-ui-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <p className="text-ui-secondary text-ui-muted mt-2">Shows at the bottom of every page.</p>
          <FieldError message={fields?.footer_text} />
        </div>
      </div>

      <div className="fixed bottom-24 inset-x-4 z-50 max-w-[640px] mx-auto">
        <div className="flex items-center gap-3 rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3">
          <Button onClick={onSave} disabled={!dirty || saving} saved={justSaved} className="min-h-11 flex-1">
            {saving ? "Saving…" : "Save"}
          </Button>
          {dirty && !saving && <span className="text-ui-secondary text-ui-muted">Unsaved changes</span>}
        </div>
      </div>
      <div className="h-24" aria-hidden="true" />
    </div>
  );
}
