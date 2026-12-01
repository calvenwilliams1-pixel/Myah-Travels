"use client";

// Shared rich-text toolbar (multi-body plan, 2026-12-01): the
// exact button set of the inline first-body editor, extracted so
// the body sheet editor offers identical controls — nothing new
// to learn. Link/photo actions are callbacks (each editor owns
// its sub-sheets).

import React from "react";
import type { Editor } from "@tiptap/react";
import {
  Image as ImageIcon,
  Link2,
  List,
  ListOrdered,
  Minus,
  Quote,
} from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export default function EditorToolbar({
  editor,
  onLink,
  onImage,
}: {
  editor: Editor | null;
  onLink: () => void;
  onImage: () => void;
}) {
  if (!editor) return null;

  const toolBtn = (
    label: React.ReactNode,
    active: boolean,
    onClick: () => void,
    ariaLabel: string
  ) => (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-pressed={active}
      onPointerDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`shrink-0 min-w-11 h-11 px-2 flex items-center justify-center rounded-ui-sm font-sans text-ui-secondary font-medium transition duration-press active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
        active ? "bg-primary text-[var(--color-on-primary)]" : "text-ui-text"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex items-center gap-1 px-2 py-1 overflow-x-auto">
      {toolBtn("H2", editor.isActive("heading", { level: 2 }), () =>
        editor.chain().focus().toggleHeading({ level: 2 }).run(), "Heading 2")}
      {toolBtn("H3", editor.isActive("heading", { level: 3 }), () =>
        editor.chain().focus().toggleHeading({ level: 3 }).run(), "Heading 3")}
      {toolBtn(<span className="font-bold">B</span>, editor.isActive("bold"), () =>
        editor.chain().focus().toggleBold().run(), "Bold")}
      {toolBtn(<span className="italic">I</span>, editor.isActive("italic"), () =>
        editor.chain().focus().toggleItalic().run(), "Italic")}
      {toolBtn(
        <Icon icon={Link2} size={20} />,
        editor.isActive("link"),
        onLink,
        "Add link"
      )}
      {toolBtn(
        <Icon icon={List} size={20} />,
        editor.isActive("bulletList"),
        () => editor.chain().focus().toggleBulletList().run(),
        "Bullet list"
      )}
      {toolBtn(
        <Icon icon={ListOrdered} size={20} />,
        editor.isActive("orderedList"),
        () => editor.chain().focus().toggleOrderedList().run(),
        "Numbered list"
      )}
      {toolBtn(
        <Icon icon={Quote} size={20} />,
        editor.isActive("blockquote"),
        () => editor.chain().focus().toggleBlockquote().run(),
        "Quote"
      )}
      {toolBtn(
        <Icon icon={ImageIcon} size={20} />,
        false,
        onImage,
        "Add photo"
      )}
      {toolBtn(
        <Icon icon={Minus} size={20} />,
        false,
        () => editor.chain().focus().setDivider().run(),
        "Divider line"
      )}
    </div>
  );
}
