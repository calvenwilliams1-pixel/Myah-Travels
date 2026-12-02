import React from "react";
import DOMPurify from "isomorphic-dompurify";
import { PURIFY_CONFIG } from "@/lib/editor/extensions";
import DocumentViewer from "./DocumentViewer";
import ExpandableText from "./ExpandableText";
import OfflineDocMarker from "./OfflineDocMarker";
import { resolveDisplayMode } from "@/lib/portal-items/display-mode";

interface WallItemProps {
  item: {
    id: number;
    sourceType: string;
    resolvedTitle: string;
    resolvedDescription: string | null;
    resolvedType: string;
    resolvedCategory: string | null;
    resolvedFilePath: string | null;
    resolvedTextContent: string | null;
    displayMode?: string | null;
    portalSlug?: string;
    itineraryId?: number | null;
    resolvedFileSize?: number | null;
    itineraryRevision?: number | null;
    itineraryUpdatedAt?: string | null;
  };
  mode?: "client" | "admin-preview";
  portalId?: number;
}

const CATEGORY_ICONS: Record<string, string> = {
  guide: "📘",
  checklist: "☑️",
  faq: "❓",
  alert: "⚠️",
  document: "📄",
  other: "📌",
};

const TYPE_ICONS: Record<string, string> = {
  pdf: "📄",
  image: "🖼️",
  text: "📝",
  itinerary: "📋",
};

function getIcon(category: string | null, type: string): string {
  if (category && CATEGORY_ICONS[category]) {
    return CATEGORY_ICONS[category];
  }
  return TYPE_ICONS[type] || "📌";
}

/**
 * Sanitized rich text vs pre-wrap plain text — one node, shared by
 * the full rendering and the card-mode clamp.
 */
function renderTextContent(textContent: string) {
  if (/<\/?(p|h[1-6]|ul|ol|li|strong|em|b|i|a|br|blockquote|div|span)\b/i.test(textContent)) {
    // Written in the rich text editor: render the formatting,
    // sanitized with the same rules as every other renderer.
    return (
      <div
        className="prose prose-sm max-w-none mt-2 text-gray-800 [overflow-wrap:anywhere]"
        dangerouslySetInnerHTML={{
          __html: DOMPurify.sanitize(textContent, PURIFY_CONFIG),
        }}
      />
    );
  }
  return <p className="text-sm text-gray-800 mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{textContent}</p>;
}

export default function WallItemRenderer({
  item,
  mode = "client",
  portalId,
}: WallItemProps) {
  const { resolvedType, resolvedTitle, resolvedDescription, resolvedCategory, resolvedFilePath, resolvedTextContent } = item;
  const icon = getIcon(resolvedCategory, resolvedType);
  // Read-tracking beacons fire for real clients only, never while
  // Myah previews the wall as admin.
  const trackItemId = mode === "client" ? item.id : undefined;
  const displayMode = resolveDisplayMode({
    sourceType: item.sourceType,
    type: resolvedType,
    displayMode: item.displayMode,
  });

  if (resolvedType === "pdf") {
    // "pdf" is the uploaded-document type generally: PDFs and plain
    // text read right here in the portal; Office files (Word, Excel)
    // can't render in a browser, so those stay download-to-open.
    // Always a card; embeddable files open from a tap anywhere on
    // the card (stretched-button pattern — the viewer trigger
    // overlays the card, Download sits above it).
    const ext = (resolvedFilePath ?? "").split(".").pop()?.toLowerCase() ?? "";
    const embeddable = ext === "pdf" || ext === "txt";
    const fileUrl = resolvedFilePath ? `/api/uploads/${resolvedFilePath}` : null;
    return (
      <div className="relative bg-white border border-gray-200 rounded-lg p-3 sm:p-4 shadow-sm">
        <div className="text-4xl mb-3">{icon}</div>
        <h3 className="font-semibold break-words">{resolvedTitle}</h3>
        {resolvedDescription && (
          <p className="text-sm text-gray-600 mt-1 break-words [overflow-wrap:anywhere]">{resolvedDescription}</p>
        )}
        {!embeddable && fileUrl && (
          <p className="text-xs text-gray-500 mt-1">
            {ext === "doc" || ext === "docx" ? "Word document" : "Office document"}: download to open.
          </p>
        )}
        {fileUrl && (
          <div className="flex items-center gap-4">
            {embeddable && (
              <span className="inline-block mt-3 text-sm font-medium text-primary" aria-hidden="true">
                View
              </span>
            )}
            <a
              href={fileUrl}
              download
              className="relative z-20 inline-block mt-3 text-sm text-primary hover:underline"
            >
              Download
            </a>
            <OfflineDocMarker url={fileUrl} size={item.resolvedFileSize ?? null} />
          </div>
        )}
        {fileUrl && embeddable && (
          <DocumentViewer
            title={resolvedTitle}
            url={fileUrl}
            kind="embed"
            triggerVariant="block"
            triggerClassName="absolute inset-0 z-10 print:hidden"
            triggerAriaLabel={`Open ${resolvedTitle}`}
            trackItemId={trackItemId}
          >
            <span className="sr-only">Open {resolvedTitle}</span>
          </DocumentViewer>
        )}
      </div>
    );
  }

  if (resolvedType === "image") {
    const fileUrl = resolvedFilePath ? `/api/uploads/${resolvedFilePath}` : null;
    // Card mode: compact thumbnail row; the whole row opens the viewer.
    if (displayMode === "card" && fileUrl) {
      return (
        <div className="bg-white border border-gray-200 rounded-lg shadow-sm">
          <DocumentViewer
            title={resolvedTitle}
            url={fileUrl}
            kind="image"
            triggerVariant="block"
            triggerClassName="flex w-full items-center gap-3 p-3 text-left"
            triggerAriaLabel={`Enlarge ${resolvedTitle}`}
            trackItemId={trackItemId}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl}
              alt=""
              loading="lazy"
              className="h-16 w-16 shrink-0 rounded-md object-cover"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-gray-900 break-words">{resolvedTitle}</span>
              {resolvedDescription && (
                <span className="mt-0.5 block text-sm text-gray-600 line-clamp-2 break-words [overflow-wrap:anywhere]">
                  {resolvedDescription}
                </span>
              )}
              <span className="mt-1 block text-sm font-medium text-primary">Tap to enlarge</span>
            </span>
          </DocumentViewer>
        </div>
      );
    }
    // Full mode: the photo itself; the whole image is tappable to
    // blow up (the Enlarge link below opens the same viewer).
    return (
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden shadow-sm">
        {fileUrl && (
          <DocumentViewer
            title={resolvedTitle}
            url={fileUrl}
            kind="image"
            triggerVariant="block"
            triggerClassName="relative block w-full"
            triggerAriaLabel={`Enlarge ${resolvedTitle}`}
            trackItemId={trackItemId}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fileUrl}
              alt={resolvedTitle}
              loading="lazy"
              className="w-full h-auto"
            />
            <span
              aria-hidden="true"
              className="absolute bottom-2 right-2 rounded-full bg-black/55 px-2 py-0.5 text-xs font-medium text-white print:hidden"
            >
              ⤢ Enlarge
            </span>
          </DocumentViewer>
        )}
        <div className="p-3 sm:p-4">
          <h3 className="font-semibold break-words">
            <span className="mr-2">{icon}</span>
            {resolvedTitle}
          </h3>
          {resolvedDescription && (
            <p className="text-sm text-gray-600 mt-1 break-words [overflow-wrap:anywhere]">{resolvedDescription}</p>
          )}
          {fileUrl && (
            <DocumentViewer title={resolvedTitle} url={fileUrl} kind="image" triggerLabel="Enlarge" trackItemId={trackItemId} />
          )}
        </div>
      </div>
    );
  }

  if (resolvedType === "itinerary") {
    const href =
      mode === "admin-preview" && portalId
        ? `/admin/portals/${portalId}/itinerary/${item.itineraryId}/preview`
        : `/portal/${item.portalSlug}/itinerary/${item.itineraryId}`;

    return (
      <a
        href={href}
        className="group relative flex flex-col bg-gradient-to-br from-primary/5 to-primary/10 border border-primary/20 rounded-xl p-4 sm:p-5 shadow-sm hover:shadow-md hover:border-primary/40 transition-all"
      >
        <div className="flex items-center gap-2 mb-3">
          <span className="text-2xl">📋</span>
          <span className="text-xs font-semibold uppercase tracking-wider text-primary">
            Full Itinerary
          </span>
        </div>
        <h3 className="text-lg font-bold text-gray-900 leading-tight mb-3 break-words">
          {resolvedTitle}
        </h3>
        <div className="flex items-center justify-between mt-auto pt-2">
          <span className="text-xs text-gray-600">
            Complete day-by-day document
          </span>
          <span className="text-sm text-primary font-medium group-hover:translate-x-1 transition-transform">
            View →
          </span>
        </div>
      </a>
    );
  }

  // Text, card mode: 3-line clamp, tap to expand inline.
  if (displayMode === "card" && resolvedTextContent) {
    return (
      <ExpandableText
        title={resolvedTitle}
        icon={icon}
        description={resolvedDescription}
        trackItemId={trackItemId}
      >
        {renderTextContent(resolvedTextContent)}
      </ExpandableText>
    );
  }

  // Text type, full mode: as before 0043.
  return (
    <div className="bg-white border border-gray-200 rounded-lg p-3 sm:p-4 shadow-sm">
      <h3 className="font-semibold break-words">
        <span className="mr-2">{icon}</span>
        {resolvedTitle}
      </h3>
      {resolvedDescription && (
        <p className="text-sm text-gray-600 mt-1 break-words [overflow-wrap:anywhere]">{resolvedDescription}</p>
      )}
      {resolvedTextContent && renderTextContent(resolvedTextContent)}
    </div>
  );
}
