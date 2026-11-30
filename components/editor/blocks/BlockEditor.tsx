"use client";

import { ErrorBoundary } from "@/components/ErrorBoundary";

import React, { useState, useEffect } from "react";
import { BlockData, BlockType } from "@/types/blocks";
import { getBlockDefinition, getAllBlockDefinitions } from "@/lib/blocks/registry";
import { getTemplateById as getStaticTemplateById, getAllTemplates as getStaticAllTemplates } from "@/lib/blocks/templates";
import TitleBlockEditor from "./TitleBlockEditor";
import BodyBlockEditor from "./BodyBlockEditor";
import CalloutBlockEditor from "./CalloutBlockEditor";
import HeroBlockEditor from "./HeroBlockEditor";
import ImageBlockEditor from "./ImageBlockEditor";
import GalleryBlockEditor from "./GalleryBlockEditor";
import QuickFactsBlockEditor from "./QuickFactsBlockEditor";
import QuoteBlockEditor from "./QuoteBlockEditor";
import ProsConsBlockEditor from "./ProsConsBlockEditor";
import VerdictBlockEditor from "./VerdictBlockEditor";
import PreviewPopout from "../PreviewPopout";
import { usePreviewPopup } from "@/lib/hooks/usePreviewPopup";
import { useRouter } from "next/navigation";
import { sectionsFromLayout, isLayoutTemplate } from "@/lib/blocks/layout";
import type { Template } from "@/types/blocks";

const IMPLEMENTED_BLOCKS: BlockType[] = [
  "title",
  "body",
  "callout",
  "hero",
  "image",
  "gallery",
  "quickFacts",
  "quote",
  "prosCons",
  "verdict",
];

interface BlockEditorProps {
  initialBlocks?: BlockData[];
  initialTemplateId?: string;
  onChange?: (blocks: BlockData[], templateId: string) => void;
  templates?: import("@/types/blocks").Template[];
  /** Server action that persists a template (from the templates admin). */
  onSaveAsTemplate?: (
    template: import("@/types/blocks").Template,
    mode: "create" | "update"
  ) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;
}

export default function BlockEditor({
  initialBlocks = [],
  initialTemplateId = "story",
  onChange,
  templates,
  onSaveAsTemplate,
}: BlockEditorProps) {
  const [blocks, setBlocks] = useState<BlockData[]>(initialBlocks);
  const [templateId, setTemplateId] = useState(initialTemplateId);
  const [isInitialised, setIsInitialised] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const popup = usePreviewPopup();
  const router = useRouter();
  const [showSavePanel, setShowSavePanel] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveState, setSaveState] = useState<
    | { kind: "idle" }
    | { kind: "saving" }
    | { kind: "error"; message: string }
    | { kind: "saved"; name: string }
  >({ kind: "idle" });

  function handlePreviewClick() {
    const currentTemplate = resolveTemplate(templateId) ?? listTemplates()[0];
    if (!currentTemplate) return;
    popup.open(blocks, currentTemplate);
  }

  // Broadcast state to the popup on every change. The hook debounces
  // the actual channel send to ~150ms so typing stays smooth.
  useEffect(() => {
    if (!popup.isOpen) return;
    const currentTemplate = resolveTemplate(templateId) ?? listTemplates()[0];
    if (!currentTemplate) return;
    popup.send(blocks, currentTemplate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks, templateId, popup.isOpen]);

  // Template resolution: prefer DB-loaded templates (from parent), fall
  // back to static starters so this component works regardless of
  // whether the caller has migrated.
  const resolveTemplate = (id: string) =>
    templates?.find((t) => t.id === id) ?? getStaticTemplateById(id);
  const listTemplates = () =>
    templates ?? getStaticAllTemplates();


  const loadTemplate = (newTemplateId: string) => {
    const template = resolveTemplate(newTemplateId);
    if (!template) return;

    const newBlocks: BlockData[] = [];

    const pushDefault = (type: BlockType) => {
      const def = getBlockDefinition(type);
      if (!def || typeof def.getDefaultData !== "function") {
        // Malformed block type — skip it rather than crashing the
        // whole editor. Log so it's diagnosable if it happens again.
        console.warn(
          "[BlockEditor] unknown block type in template " + template.id + ":",
          type
        );
        return;
      }
      newBlocks.push(def.getDefaultData());
    };

    if (Array.isArray(template.layout) && template.layout.length > 0) {
      // Saved layout: place the full arrangement, in order, duplicates
      // included — this is the setup the writer actually made.
      template.layout.forEach(pushDefault);
    } else {
      // Rules-only template: seed the required blocks.
      // Defensive: some legacy rows may have sections undefined.
      const sections = Array.isArray(template.sections) ? template.sections : [];
      sections.forEach((section) => {
        if (section.state !== "required") return;
        pushDefault(section.type);
      });
    }

    setBlocks(newBlocks);
    setTemplateId(newTemplateId);
    onChange?.(newBlocks, newTemplateId);
  };

  /**
   * "Save as template": snapshot the current arrangement (block types
   * in order) as a brand-new template — which, since the overhaul, is
   * also a new post type with its own homepage filter.
   */
  const handleSaveAsTemplate = async () => {
    if (!onSaveAsTemplate) return;
    const name = saveName.trim();
    if (!name) {
      setSaveState({ kind: "error", message: "Give the template a name first." });
      return;
    }
    if (blocks.length === 0) {
      setSaveState({ kind: "error", message: "Add at least one block first." });
      return;
    }
    setSaveState({ kind: "saving" });
    const layout = blocks.map((b) => b.type);
    const current = resolveTemplate(templateId);
    const template: Template = {
      id: "",
      name,
      description: "",
      themeVariant: current?.themeVariant ?? "minimal",
      sections: sectionsFromLayout(layout),
      layout,
    };
    const result = await onSaveAsTemplate(template, "create");
    if (!result.ok) {
      setSaveState({ kind: "error", message: result.error });
      return;
    }
    setSaveState({ kind: "saved", name });
    setShowSavePanel(false);
    setSaveName("");
    // This post now belongs to the new type; its blocks already match
    // the saved layout, so nothing resets.
    setTemplateId(result.id);
    onChange?.(blocks, result.id);
    router.refresh();
  };

  // Auto-load required blocks on first render
  useEffect(() => {
    if (!isInitialised && blocks.length === 0) {
      loadTemplate(initialTemplateId);
      setIsInitialised(true);
    }
  }, [isInitialised, blocks.length, initialTemplateId]);

  const handleTemplateChange = (newTemplateId: string) => {
    if (blocks.length > 0) {
      const confirmed = confirm("Switching templates will reset your content. Continue?");
      if (!confirmed) return;
    }
    loadTemplate(newTemplateId);
  };

  const canDeleteBlock = (blockId: string): boolean => {
    const block = blocks.find((b) => b.id === blockId);
    if (!block) return false;

    const template = resolveTemplate(templateId);
    if (!template) return true;

    // A layout template is a starting arrangement, not a rulebook:
    // any block it placed can be removed again (Cal, 2026-11-24).
    if (isLayoutTemplate(template)) return true;

    const section = template.sections.find((s) => s.type === block.type);
    return section?.state !== "required";
  };

  const canAddBlock = (type: BlockType): boolean => {
    const template = resolveTemplate(templateId);
    if (!template) return true;

    // Same rule as deleting: with a layout template, any block can
    // be added after the starting arrangement is placed.
    if (isLayoutTemplate(template)) return true;

    const section = template.sections.find((s) => s.type === type);
    if (!section) return false;

    const currentCount = blocks.filter((b) => b.type === type).length;
    return currentCount < section.maxCount;
  };

  const handleAddBlock = (type: BlockType) => {
    if (!canAddBlock(type)) return;

    const def = getBlockDefinition(type);
    const newBlock = def.getDefaultData();
    const updated = [...blocks, newBlock];
    setBlocks(updated);
    onChange?.(updated, templateId);
  };

  const handleRemoveBlock = (id: string) => {
    if (!canDeleteBlock(id)) return;

    const updated = blocks.filter((b) => b.id !== id);
    setBlocks(updated);
    onChange?.(updated, templateId);
  };

  const handleMoveBlock = (id: string, direction: "up" | "down") => {
    const index = blocks.findIndex((b) => b.id === id);
    if (index === -1) return;

    const newIndex = direction === "up" ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= blocks.length) return;

    const updated = [...blocks];
    [updated[index], updated[newIndex]] = [updated[newIndex], updated[index]];
    setBlocks(updated);
    onChange?.(updated, templateId);
  };

  const handleUpdateBlock = (id: string, data: any) => {
    const updated = blocks.map((b) =>
      b.id === id ? { ...b, data: { ...b.data, ...data } } : b
    );
    setBlocks(updated);
    onChange?.(updated, templateId);
  };

  const renderBlockEditor = (block: BlockData) => {
    switch (block.type) {
      case "title":
        return (
          <TitleBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "body":
        return (
          <BodyBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "callout":
        return (
          <CalloutBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "hero":
        return (
          <HeroBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "image":
        return (
          <ImageBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "gallery":
        return (
          <GalleryBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "quickFacts":
        return (
          <QuickFactsBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "quote":
        return (
          <QuoteBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "prosCons":
        return (
          <ProsConsBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      case "verdict":
        return (
          <VerdictBlockEditor
            data={block.data as any}
            onChange={(data) => handleUpdateBlock(block.id, data)}
          />
        );
      default:
        return null;
    }
  };

  const allowedBlocks = getAllBlockDefinitions().filter(
    (block) => IMPLEMENTED_BLOCKS.includes(block.type)
  );

  const [showAddMenu, setShowAddMenu] = useState(false);

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <button
          type="button"
          onClick={() => {
            handlePreviewClick();
            if (popup.isBlocked) setPreviewOpen(true);
          }}
          className="shrink-0 px-3 py-2 text-sm border border-gray-300 rounded hover:bg-gray-50"
          title="Open preview"
        >
          Preview
        </button>
        <label className="shrink-0 text-sm font-medium">Template:</label>
        <select
          value={templateId}
          onChange={(e) => handleTemplateChange(e.target.value)}
          className="min-w-0 flex-1 sm:flex-none px-3 py-2 border border-gray-300 rounded text-sm"
        >
          {listTemplates().map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        {onSaveAsTemplate && (
          <button
            type="button"
            onClick={() => {
              setShowSavePanel((v) => !v);
              setSaveState({ kind: "idle" });
            }}
            className="shrink-0 px-3 py-2 text-sm border border-gray-300 rounded hover:bg-gray-50"
            title="Save this arrangement of blocks as a new template you can reuse"
          >
            Save as template
          </button>
        )}
      </div>

      {onSaveAsTemplate && showSavePanel && (
        <div className="border border-gray-200 rounded-lg p-4 bg-gray-50 space-y-3">
          <p className="text-sm text-gray-600">
            Save these {blocks.length} blocks, in this order, as a new template.
            New posts can start from it — and it becomes a filter on your homepage
            once a post using it is published.
          </p>
          <div className="flex gap-2 items-center flex-wrap">
            <input
              type="text"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Template name — e.g. Stories"
              maxLength={100}
              className="form-control max-w-xs"
            />
            <button
              type="button"
              onClick={handleSaveAsTemplate}
              disabled={saveState.kind === "saving"}
              className="btn-primary"
            >
              {saveState.kind === "saving" ? "Saving…" : "Save template"}
            </button>
            <button
              type="button"
              onClick={() => setShowSavePanel(false)}
              className="px-3 py-2 text-sm text-gray-500 hover:text-gray-700"
            >
              Cancel
            </button>
          </div>
          {saveState.kind === "error" && (
            <p className="text-sm text-red-600">{saveState.message}</p>
          )}
        </div>
      )}

      {saveState.kind === "saved" && !showSavePanel && (
        <p className="text-sm text-green-700">
          Saved as the “{saveState.name}” template — this post uses it now, and
          it&apos;s in the Template list above for future posts.
        </p>
      )}

      <div className="space-y-3">
        {blocks.map((block, index) => (
          <div
            key={block.id}
            className="bg-white border border-gray-200 rounded-lg p-4"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-gray-500 font-medium">
                {getBlockDefinition(block.type).icon} {getBlockDefinition(block.type).label}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => handleMoveBlock(block.id, "up")}
                  disabled={index === 0}
                  aria-label="Move block up"
                  className="text-base text-gray-400 hover:text-gray-600 disabled:opacity-30 px-2 py-1"
                >
                  ↑
                </button>
                <button
                  onClick={() => handleMoveBlock(block.id, "down")}
                  disabled={index === blocks.length - 1}
                  aria-label="Move block down"
                  className="text-base text-gray-400 hover:text-gray-600 disabled:opacity-30 px-2 py-1"
                >
                  ↓
                </button>
                {canDeleteBlock(block.id) ? (
                  <button
                    onClick={() => handleRemoveBlock(block.id)}
                    className="text-xs text-red-500 hover:text-red-700"
                  >
                    ✕
                  </button>
                ) : (
                  <span className="text-xs text-gray-300" title="Required block">🔒</span>
                )}
              </div>
            </div>
            <ErrorBoundary
              fallback={
                <div className="border-2 border-dashed border-red-300 rounded p-4 text-center">
                  <p className="text-sm text-red-500">
                    This {getBlockDefinition(block.type).label} block failed to render.
                  </p>
                </div>
              }
            >
              {renderBlockEditor(block)}
            </ErrorBoundary>
          </div>
        ))}

        {blocks.length === 0 && (
          <div className="text-center py-8 text-gray-400">
            No content yet. Add a block below.
          </div>
        )}
      </div>

      <div className="relative">
        <button
          onClick={() => setShowAddMenu(!showAddMenu)}
          className="w-full px-4 py-3 border-2 border-dashed border-gray-300 rounded-lg text-sm text-gray-500 hover:border-primary hover:text-primary"
        >
          + Add Block
        </button>

        {showAddMenu && (
          <div className="absolute z-10 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg p-2">
            {allowedBlocks.map((block) => {
              const canAdd = canAddBlock(block.type);
              return (
                <button
                  key={block.type}
                  onClick={() => {
                    if (canAdd) {
                      handleAddBlock(block.type);
                      setShowAddMenu(false);
                    }
                  }}
                  disabled={!canAdd}
                  title={canAdd ? undefined : "Already at max count or required block already added"}
                  className={`w-full text-left px-3 py-2 text-sm rounded flex items-center gap-2 ${
                    canAdd ? "hover:bg-primary/10" : "opacity-40 cursor-not-allowed"
                  }`}
                >
                  <span>{block.icon}</span>
                  <span>{block.label}</span>
                  <span className="text-xs text-gray-400 ml-auto">{block.description}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      </div>

      {previewOpen && (() => {
        const currentTemplate = resolveTemplate(templateId) ?? listTemplates()[0];
        if (!currentTemplate) return null;
        return (
          <PreviewPopout
            blocks={blocks}
            template={currentTemplate}
            onClose={() => setPreviewOpen(false)}
          />
        );
      })()}
    </div>
  );
}
