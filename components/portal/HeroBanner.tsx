import React from "react";

interface HeroBannerProps {
  title: string;
  subtitle?: string;
  image?: string | null;
  preset: string;
  /** Site brand colours for the "brand" preset (Settings palette). */
  brandFrom?: string;
  brandTo?: string;
}

// Every preset's text colour clears WCAG AA 4.5:1 on both gradient
// ends (subtitle is text-lg normal text; the title is large text
// with a 3:1 floor), so subtitles render at full strength with no
// opacity fade. Pinned by HeroBanner.test.tsx — if a stop changes,
// the test recomputes from these classes and fails below AA.
export const PRESETS: Record<string, string> = {
  minimal: "bg-white text-gray-900",
  coastal: "bg-gradient-to-r from-blue-700 to-cyan-700 text-white",
  dark: "bg-gray-900 text-white",
  desert: "bg-gradient-to-r from-amber-300 to-orange-400 text-amber-950",
  alpine: "bg-gradient-to-r from-emerald-700 to-teal-700 text-white",
  tropical: "bg-gradient-to-r from-teal-700 to-rose-600 text-white",
  editorial: "bg-slate-800 text-white",
  sunset: "bg-gradient-to-r from-rose-600 to-orange-700 text-white",
};

export const BRAND_DEFAULT_FROM = "#4a7c59";
export const BRAND_DEFAULT_TO = "#33573f";

export default function HeroBanner({ title, subtitle, image, preset, brandFrom, brandTo }: HeroBannerProps) {
  if (image) {
    return (
      <div className="relative w-full h-64 md:h-80 overflow-hidden">
        <img
          src={image.startsWith("/") ? image : `/api/uploads/${image}`}
          alt={title}
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-black/25" aria-hidden="true" />
        <div className="hero-scrim" aria-hidden="true" />
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center text-white px-4">
            <h1 className="text-3xl md:text-4xl font-bold">{title}</h1>
            {subtitle && <p className="text-lg mt-2">{subtitle}</p>}
          </div>
        </div>
      </div>
    );
  }

  // The default house style: a gradient in the site's own brand
  // colours, so a portal looks styled before anyone picks anything.
  if (preset === "brand") {
    const from = brandFrom || BRAND_DEFAULT_FROM;
    const to = brandTo || BRAND_DEFAULT_TO;
    return (
      <div
        className="w-full py-16 text-center text-white"
        style={{ background: `linear-gradient(120deg, ${from} 0%, ${to} 100%)` }}
      >
        <h1 className="text-3xl md:text-4xl font-bold">{title}</h1>
        {subtitle && <p className="text-lg mt-2">{subtitle}</p>}
      </div>
    );
  }

  const presetClass = PRESETS[preset] || PRESETS.minimal;

  return (
    <div className={`w-full py-16 text-center ${presetClass}`}>
      <h1 className="text-3xl md:text-4xl font-bold">{title}</h1>
      {subtitle && <p className="text-lg mt-2">{subtitle}</p>}
    </div>
  );
}
