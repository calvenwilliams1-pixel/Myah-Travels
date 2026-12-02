"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { QRCodeSVG } from "qrcode.react";

export default function EnrollTotpForm() {
  const router = useRouter();
  const [secret, setSecret] = useState<string | null>(null);
  const [otpauthUrl, setOtpauthUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // Re-enrolment (2FA already on) asks for the password first.
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState("");
  // 5 wrong codes cancel the pending setup; offer a fresh start.
  const [cancelled, setCancelled] = useState(false);

  const start = useCallback(async (pw?: string) => {
    setError(null);
    const res = await fetch("/api/auth/enroll-2fa/start", {
      method: "POST",
      ...(pw
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ password: pw }),
          }
        : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (
        data.code === "password_required" ||
        data.code === "password_incorrect" ||
        data.code === "password_locked"
      ) {
        setNeedsPassword(true);
      }
      setError(data.error || "Failed to start enrollment");
      return;
    }
    setNeedsPassword(false);
    setCancelled(false);
    setCode("");
    setSecret(data.secret);
    setOtpauthUrl(data.otpauthUrl);
  }, []);

  useEffect(() => {
    start().catch(() => setError("Failed to start enrollment"));
  }, [start]);

  async function confirm() {
    if (!/^\d{6}$/.test(code)) {
      setError("Enter the 6-digit code from your authenticator");
      return;
    }
    setIsSaving(true);
    setError(null);
    const res = await fetch("/api/auth/enroll-2fa/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Invalid code");
      if (data.code === "enrollment_cancelled") setCancelled(true);
      setIsSaving(false);
      return;
    }
    router.push("/admin");
  }

  if (needsPassword) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          Two-factor authentication is already on for this account. Enter your
          password to set it up again.
        </p>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Password
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg"
            autoComplete="current-password"
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button onClick={() => start(password)} disabled={!password}>
          Continue
        </Button>
      </div>
    );
  }

  if (!secret) {
    return error ? (
      <p className="text-sm text-red-600">{error}</p>
    ) : (
      <p className="text-sm text-gray-500">Generating secret...</p>
    );
  }

  return (
    <div className="space-y-4">
      {otpauthUrl && (
        <div className="flex justify-center p-4 bg-white rounded border border-gray-200">
          <QRCodeSVG value={otpauthUrl} size={220} level="M" includeMargin />
        </div>
      )}

      <div className="bg-gray-50 p-3 rounded border border-gray-200">
        <p className="text-xs text-gray-500 mb-1">
          Can&apos;t scan? Enter this secret manually in your authenticator:
        </p>
        <p className="font-mono text-sm break-all">{secret}</p>
      </div>

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          6-digit code
        </label>
        <input
          type="text"
          inputMode="numeric"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-center font-mono text-lg tracking-widest"
          placeholder="000000"
          autoComplete="one-time-code"
        />
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {cancelled ? (
        <Button onClick={() => start()}>Start again</Button>
      ) : (
        <Button onClick={confirm} disabled={isSaving || code.length !== 6}>
          {isSaving ? "Confirming..." : "Enable 2FA"}
        </Button>
      )}
    </div>
  );
}
