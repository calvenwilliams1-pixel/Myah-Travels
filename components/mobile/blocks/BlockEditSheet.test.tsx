// BlockEditSheet behaviour (blocks-editable plan, 2026-11-30):
// local-transaction Done, localStorage drafts (restore + mismatch
// chips), dirty guard, star rating, gallery upload busy state.

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import BlockEditSheet from "./BlockEditSheet";
import { writeDraft, readDraft, clearDraft } from "@/lib/drafts";
import { hashBlockData } from "@/lib/blocks/block-hash";
import type { BlockData } from "@/types/blocks";

vi.mock("@/lib/client/downscale-image", () => ({
  downscaleImageFile: vi.fn(async (f: File) => f),
}));
vi.mock("@/lib/client/upload-retry", () => ({
  fetchWithUploadRetry: vi.fn(() => new Promise(() => {})),
}));

const DRAFT_KEY = "post:1:block:q1";

function quoteBlock(): BlockData {
  return { id: "q1", type: "quote", data: { text: "Old words", author: "Ann" } };
}

function renderSheet(
  block: BlockData,
  opts: { isPublished?: boolean } = {}
) {
  const onDone = vi.fn();
  const onRemove = vi.fn();
  const onClose = vi.fn();
  render(
    <BlockEditSheet
      block={block}
      label="Quote"
      isPublished={opts.isPublished ?? false}
      draftKey={DRAFT_KEY}
      onDone={onDone}
      onRemove={onRemove}
      onClose={onClose}
    />
  );
  return { onDone, onRemove, onClose };
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/m/posts/1");
});

describe("BlockEditSheet", () => {
  it("Done commits the edited data locally", async () => {
    const { onDone } = renderSheet(quoteBlock());
    fireEvent.change(screen.getByLabelText("Quote"), {
      target: { value: "New words" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone.mock.calls[0][0]).toMatchObject({ text: "New words" });
  });

  it("writes a debounced draft while dirty and restores it on reopen", async () => {
    const first = renderSheet(quoteBlock());
    fireEvent.change(screen.getByLabelText("Quote"), {
      target: { value: "Draft words" },
    });
    await waitFor(
      () => {
        const draft = readDraft<{ data: { text: string } }>(DRAFT_KEY);
        expect(draft?.data.text).toBe("Draft words");
      },
      { timeout: 2000 }
    );
    // Simulate the app being killed: unmount without Done.
    first.onClose.mockClear();
    // Reopen (fresh render reads the draft).
    renderSheet(quoteBlock());
    expect(screen.getByText("Picked up where you left off.")).toBeTruthy();
    expect(
      (screen.getByLabelText("Quote") as HTMLTextAreaElement).value
    ).toBe("Draft words");
  });

  it("mismatched draft offers Keep my phone version / Use computer version", async () => {
    writeDraft(DRAFT_KEY, {
      baseHash: "deadbeef",
      data: { text: "Phone draft", author: "Me" },
      ts: Date.now(),
    });
    renderSheet(quoteBlock());
    expect(screen.getByText(/changed on the computer/)).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Keep my phone version" })
    );
    expect(
      (screen.getByLabelText("Quote") as HTMLTextAreaElement).value
    ).toBe("Phone draft");
  });

  it("dirty Cancel asks before discarding; Discard clears the draft", async () => {
    const { onClose } = renderSheet(quoteBlock());
    fireEvent.change(screen.getByLabelText("Quote"), {
      target: { value: "Unsaved" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Discard changes to this section?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText("Discard changes to this section?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(readDraft(DRAFT_KEY)).toBeNull();
  });

  it("clean Cancel closes without a confirm", async () => {
    const { onClose } = renderSheet(quoteBlock());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("published posts carry the not-live-yet line", () => {
    renderSheet(quoteBlock(), { isPublished: true });
    expect(screen.getByText("Not live yet. Tap Save on the post.")).toBeTruthy();
  });

  it("Remove button reports removal", async () => {
    const { onRemove } = renderSheet(quoteBlock());
    fireEvent.click(screen.getByRole("button", { name: "Remove this section" }));
    await waitFor(() => expect(onRemove).toHaveBeenCalled());
  });

  it("verdict stars set and clear the rating", async () => {
    const verdict: BlockData = {
      id: "v1",
      type: "verdict",
      data: { text: "" },
    };
    const onDone = vi.fn();
    render(
      <BlockEditSheet
        block={verdict}
        label="Verdict"
        isPublished={false}
        draftKey="post:1:block:v1"
        onDone={onDone}
        onRemove={vi.fn()}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole("radio", { name: "4 stars" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onDone.mock.calls[0][0]).toMatchObject({ rating: 4 });
  });

  it("gallery: Done disabled while an upload is in flight", async () => {
    const gallery: BlockData = {
      id: "g1",
      type: "gallery",
      data: { images: [] },
    };
    render(
      <BlockEditSheet
        block={gallery}
        label="Gallery"
        isPublished={false}
        draftKey="post:1:block:g1"
        onDone={vi.fn()}
        onRemove={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const input = document.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement;
    const file = new File(["x"], "photo.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Done" }) as HTMLButtonElement)
          .disabled
      ).toBe(true);
    });
    expect(screen.getByText(/Photos still uploading/)).toBeTruthy();
  });

  it("stale #section hash from a reload does not trap the close", async () => {
    // Simulate: app killed with the sheet open, relaunched — the URL
    // still carries #section. Opening a new sheet and tapping Done
    // must still close it.
    window.history.pushState(null, "", "#section");
    const { onDone } = renderSheet(quoteBlock());
    fireEvent.change(screen.getByLabelText("Quote"), {
      target: { value: "After reload" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it("draft baseHash matches the block hash helper", () => {
    // Guard against client/server hash drift: the draft written by
    // the sheet must carry the same hash the server computes.
    const block = quoteBlock();
    writeDraft(DRAFT_KEY, {
      baseHash: hashBlockData(block.data),
      data: { text: "Restored", author: "Ann" },
      ts: Date.now(),
    });
    renderSheet(block);
    expect(screen.getByText("Picked up where you left off.")).toBeTruthy();
    clearDraft(DRAFT_KEY);
  });
});
