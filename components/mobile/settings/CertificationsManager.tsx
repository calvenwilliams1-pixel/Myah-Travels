"use client";

/**
 * Certifications on the phone (parity fix slice G): the same
 * add + delete the desktop settings page offers. Certifications
 * show in the site footer.
 */

import React, { useState } from "react";
import { Award } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASSES } from "@/components/ui/Field";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/toast/ToastProvider";
import { depthMutation } from "./depth-client";
import { ErrorBanner, FieldError } from "./SettingsBanners";

export interface MobileCertView {
  id: number;
  title: string;
  organization: string | null;
  yearEarned: string | null;
  imagePath: string | null;
}

export function CertificationsManager({ initial }: { initial: MobileCertView[] }) {
  const { showToast } = useToast();
  const [certs, setCerts] = useState(initial);
  const [title, setTitle] = useState("");
  const [organization, setOrganization] = useState("");
  const [yearEarned, setYearEarned] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string> | undefined>(undefined);
  const [confirmId, setConfirmId] = useState<number | null>(null);

  async function run(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setError(null);
    setFields(undefined);
    const outcome = await depthMutation("/api/m/certifications", "POST", body);
    setBusy(false);
    if (outcome.kind === "error") {
      setError(outcome.message);
      setFields(outcome.fields);
      return false;
    }
    if (Array.isArray(outcome.data.certifications)) {
      setCerts(outcome.data.certifications as MobileCertView[]);
    }
    showToast(done, { variant: "success" });
    return true;
  }

  return (
    <div>
      {error && <ErrorBanner message={error} />}

      {certs.length === 0 ? (
        <EmptyState
          icon={Award}
          title="No certifications yet"
          body="Add your first one below. They show in your site footer."
        />
      ) : (
        <div className="space-y-3">
          {certs.map((cert) => (
            <div
              key={cert.id}
              className="rounded-ui-lg border border-ui-border bg-surface shadow-card px-4 py-3"
            >
              <p className="text-ui-body font-semibold text-ui-text">{cert.title}</p>
              <p className="text-ui-secondary text-ui-muted mt-1">
                {[cert.organization, cert.yearEarned].filter(Boolean).join(" · ") ||
                  "No details"}
              </p>
              {confirmId === cert.id ? (
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() =>
                    void run({ action: "delete", id: cert.id }, "Certification removed.").then(
                      (ok) => {
                        if (ok) setConfirmId(null);
                      }
                    )
                  }
                  className="min-h-11 mt-2 w-full"
                >
                  Yes, remove it
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setConfirmId(cert.id)}
                  className="min-h-11 mt-2"
                >
                  Remove…
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 space-y-4">
        <p className="text-ui-secondary font-semibold text-ui-text">Add a certification</p>
        <div>
          <label htmlFor="cert-title" className="text-ui-secondary font-semibold text-ui-text">
            Title
          </label>
          <input
            id="cert-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoComplete="off"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <FieldError message={fields?.title} />
        </div>
        <div>
          <label htmlFor="cert-org" className="text-ui-secondary font-semibold text-ui-text">
            Organization
          </label>
          <input
            id="cert-org"
            type="text"
            value={organization}
            onChange={(e) => setOrganization(e.target.value)}
            autoComplete="off"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <FieldError message={fields?.organization} />
        </div>
        <div>
          <label htmlFor="cert-year" className="text-ui-secondary font-semibold text-ui-text">
            Year earned
          </label>
          <input
            id="cert-year"
            type="text"
            inputMode="numeric"
            value={yearEarned}
            onChange={(e) => setYearEarned(e.target.value)}
            autoComplete="off"
            className={`${INPUT_CLASSES} mt-2`}
          />
          <FieldError message={fields?.yearEarned} />
        </div>
        <Button
          disabled={busy || title.trim() === ""}
          onClick={() =>
            void run(
              {
                action: "add",
                title: title.trim(),
                organization: organization.trim() || undefined,
                yearEarned: yearEarned.trim() || undefined,
              },
              "Certification added."
            ).then((ok) => {
              if (ok) {
                setTitle("");
                setOrganization("");
                setYearEarned("");
              }
            })
          }
          className="min-h-11 w-full"
        >
          {busy ? "Saving…" : "Add certification"}
        </Button>
      </div>
    </div>
  );
}
