"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function NewPostPage() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(crypto.randomUUID());

  async function create() {
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/m/posts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": keyRef.current,
        },
        body: JSON.stringify({ title: trimmed }),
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
    <div>
      <Link href="/m/posts" className="text-sm text-primary hover:underline">
        ← Posts
      </Link>
      <h1 className="text-xl font-semibold mt-3 mb-1">New post</h1>
      <p className="text-sm text-gray-500 mb-4">
        Start with a title. You can change it any time.
      </p>
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void create();
        }}
        placeholder="e.g. Three days in Lisbon"
        autoFocus
        maxLength={200}
        className="w-full border border-gray-300 rounded-lg px-3 py-3 text-lg mb-4"
      />
      {error && <p className="text-red-600 text-sm mb-4">{error}</p>}
      <button
        type="button"
        disabled={!title.trim() || busy}
        onClick={() => void create()}
        className="w-full rounded-lg bg-primary text-white font-medium py-3 hover:opacity-90 disabled:opacity-50"
      >
        {busy ? "Creating…" : "Start writing"}
      </button>
    </div>
  );
}
