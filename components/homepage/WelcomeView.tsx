import React from "react";
import Image from "next/image";
import Link from "next/link";
import {
  isExternalHref,
  sanitizeButtonHref,
  type WelcomeContent,
  type WelcomeTemplateId,
} from "@/lib/welcome";

/**
 * The welcome section, pure (welcome editor, 2026-11-30): one of
 * three designed layouts filled with the owner's photo and words.
 * The public homepage renders it through WelcomeSection (server
 * wrapper that reads settings); the phone editor's preview frame
 * renders the same component from postMessage drafts, so what
 * Myah sees while editing is what visitors get.
 *
 * preview mode: plain <img> (no optimizer round-trip) and a
 * non-navigating button, so taps inside the preview frame go
 * nowhere.
 */

export interface WelcomeViewProps {
  template: WelcomeTemplateId;
  content: WelcomeContent;
  /** Resolved photo URL (public wrapper upgrades to the 2400px variant). */
  photoSrc?: string;
  preview?: boolean;
}

export default function WelcomeView({
  template,
  content,
  photoSrc,
  preview = false,
}: WelcomeViewProps) {
  const src = photoSrc ?? content.photo;
  if (template === "overlay") return <OverlayWelcome content={content} src={src} preview={preview} />;
  if (template === "split") return <SplitWelcome content={content} src={src} preview={preview} />;
  return <BannerWelcome content={content} src={src} preview={preview} />;
}

/** Focal preset → object-position (parity pass, 2026-12-01). */
const FOCAL_CLASS = {
  top: "object-top",
  center: "object-center",
  bottom: "object-bottom",
} as const;

function WelcomePhoto({
  src,
  preview,
  sizes,
  focal = "center",
}: {
  src: string;
  preview: boolean;
  sizes: string;
  focal?: WelcomeContent["photoFocal"];
}) {
  const focalClass = FOCAL_CLASS[focal] ?? "object-center";
  if (preview) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- preview frame renders drafts directly
      <img src={src} alt="" className={`absolute inset-0 h-full w-full object-cover ${focalClass}`} />
    );
  }
  return <Image src={src} alt="" fill priority sizes={sizes} className={`object-cover ${focalClass}`} />;
}

function WelcomeButton({
  content,
  light,
  preview,
}: {
  content: WelcomeContent;
  light?: boolean;
  preview?: boolean;
}) {
  if (!content.buttonLabel) return null;
  // Render-time sanitize: rows stored before the shared validator
  // existed can hold anything; unsafe links fall back to /contact.
  const href = sanitizeButtonHref(content.buttonHref) ?? "/contact";
  const className = light
    ? "btn-primary bg-white text-primary-dark hover:bg-white/90"
    : "btn-primary";
  if (preview) {
    return (
      <span className={className} aria-hidden="true">
        {content.buttonLabel}
      </span>
    );
  }
  return (
    <Link
      href={href}
      className={className}
      {...(isExternalHref(href) ? { rel: "noopener noreferrer" } : {})}
    >
      {content.buttonLabel}
    </Link>
  );
}

function BannerWelcome({
  content,
  src,
  preview,
}: {
  content: WelcomeContent;
  src: string;
  preview: boolean;
}) {
  return (
    <section className="mx-auto max-w-6xl px-4 pt-8 md:pt-10">
      <div className="relative aspect-[21/9] overflow-hidden rounded-2xl bg-gray-100">
        {src ? (
          <WelcomePhoto src={src} preview={preview} sizes="(max-width: 1152px) 100vw, 1152px" focal={content.photoFocal} />
        ) : (
          <div className="hero-fallback absolute inset-0" aria-hidden="true" />
        )}
      </div>
      <div className="mx-auto max-w-2xl py-10 text-center md:py-12">
        {content.heading && (
          <h2 className="mb-4 text-display font-semibold text-gray-900">{content.heading}</h2>
        )}
        {content.text && <p className="mb-8 leading-relaxed text-gray-700">{content.text}</p>}
        <WelcomeButton content={content} preview={preview} />
      </div>
    </section>
  );
}

function OverlayWelcome({
  content,
  src,
  preview,
}: {
  content: WelcomeContent;
  src: string;
  preview: boolean;
}) {
  return (
    <section className="relative overflow-hidden">
      <div className="relative flex min-h-[430px] items-end md:min-h-[520px]">
        {src ? (
          <>
            <WelcomePhoto src={src} preview={preview} sizes="100vw" focal={content.photoFocal} />
            <div className="hero-scrim" aria-hidden="true" />
          </>
        ) : (
          <div className="hero-fallback absolute inset-0" aria-hidden="true" />
        )}
        <div className="relative mx-auto w-full max-w-3xl px-4 pb-12 pt-24 text-center">
          {content.heading && (
            <h2 className="mb-4 text-display font-semibold text-white">{content.heading}</h2>
          )}
          {content.text && <p className="mb-8 leading-relaxed text-white/90">{content.text}</p>}
          <WelcomeButton content={content} light preview={preview} />
        </div>
      </div>
    </section>
  );
}

function SplitWelcome({
  content,
  src,
  preview,
}: {
  content: WelcomeContent;
  src: string;
  preview: boolean;
}) {
  return (
    <section className="mx-auto max-w-6xl px-4 py-10 md:py-14">
      <div className="grid items-center gap-8 md:grid-cols-2">
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-gray-100">
          {src ? (
            <WelcomePhoto src={src} preview={preview} sizes="(max-width: 768px) 100vw, 576px" focal={content.photoFocal} />
          ) : (
            <div className="hero-fallback absolute inset-0" aria-hidden="true" />
          )}
        </div>
        <div>
          {content.heading && (
            <h2 className="mb-4 text-display font-semibold text-gray-900">{content.heading}</h2>
          )}
          {content.text && <p className="mb-8 leading-relaxed text-gray-700">{content.text}</p>}
          <WelcomeButton content={content} preview={preview} />
        </div>
      </div>
    </section>
  );
}
