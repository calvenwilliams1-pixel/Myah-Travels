"use client";

import React, { useState } from "react";
import NewTripSheet from "./NewTripSheet";

export default function NewTripButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-ui bg-primary text-[var(--color-on-primary)] font-medium py-3 font-sans min-h-11 transition duration-100 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 hover:opacity-90 mb-4"
      >
        + New trip
      </button>
      {open && <NewTripSheet onClose={() => setOpen(false)} />}
    </>
  );
}
