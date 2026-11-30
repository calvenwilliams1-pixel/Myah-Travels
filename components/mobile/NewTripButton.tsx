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
        className="w-full rounded-lg bg-primary text-white font-medium py-3 hover:opacity-90 mb-4"
      >
        + New trip
      </button>
      {open && <NewTripSheet onClose={() => setOpen(false)} />}
    </>
  );
}
