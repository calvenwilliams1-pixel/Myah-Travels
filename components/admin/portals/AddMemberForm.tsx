"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface AddMemberFormProps {
  portalId: number;
  action: (formData: FormData) => void | Promise<void>;
}

export default function AddMemberForm({ portalId, action }: AddMemberFormProps) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [lookupPending, setLookupPending] = useState(false);

  async function handleEmailBlur() {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) {
      setLookupMessage(null);
      return;
    }

    setLookupPending(true);
    try {
      const res = await fetch("/api/people/lookup?email=" + encodeURIComponent(trimmed));
      const data = await res.json();
      if (data.person) {
        // Returning client — fill name if empty
        if (!name.trim() && data.person.canonicalName) {
          setName(data.person.canonicalName);
        }
        setLookupMessage("Returning client" + (data.person.canonicalName ? " — " + data.person.canonicalName : ""));
      } else {
        setLookupMessage("New client");
      }
    } catch {
      setLookupMessage(null);
    }
    setLookupPending(false);
  }

  return (
    <form action={action} className="flex flex-col gap-3 mb-4">
      <input type="hidden" name="portalId" value={portalId} />
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex-1 min-w-0">
          <Input
            name="email"
            type="email"
            placeholder="member@email.com"
            required
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setLookupMessage(null);
            }}
            onBlur={handleEmailBlur}
          />
        </div>
        <div className="flex-1 min-w-0">
          <Input
            name="name"
            placeholder="Name (optional)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button type="submit" className="shrink-0">Add</Button>
      </div>
      <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer select-none">
        <input
          type="checkbox"
          name="sendInvite"
          defaultChecked
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 accent-[var(--color-primary)]"
        />
        <span>
          Send invite now
          <span className="block text-xs text-gray-500">
            Untick to add them now and send the invite later, when the portal is ready.
          </span>
        </span>
      </label>
      <div aria-live="polite" className="text-xs">
        {lookupPending && <p className="text-gray-500">Looking up...</p>}
        {!lookupPending && lookupMessage && (
          <p className={lookupMessage.startsWith("Returning") ? "text-primary" : "text-gray-500"}>
            {lookupMessage}
          </p>
        )}
      </div>
    </form>
  );
}
