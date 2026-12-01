/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        // The live pairing is chosen in globals.css (--font-display /
        // --font-sans point at the A or B next/font variables).
        display: ["var(--font-display)", "Georgia", "'Times New Roman'", "serif"],
        sans: ["var(--font-sans)", "system-ui", "-apple-system", "'Segoe UI'", "sans-serif"],
      },
      fontSize: {
        // Type scale (UI style plan, Pass 1a item 2). Use these tokens
        // instead of improvising sizes per component.
        display: ["3rem", { lineHeight: "1.08", letterSpacing: "-0.01em" }],
        h1: ["2.25rem", { lineHeight: "1.15" }],
        h2: ["1.75rem", { lineHeight: "1.25" }],
        h3: ["1.375rem", { lineHeight: "1.35" }],
        // UI round 2 (2026-12-01) /m chrome scale — rem-based so
        // Android font scaling applies. Weights 400/500/600 only.
        "ui-caption": ["0.75rem", { lineHeight: "1rem" }],
        "ui-secondary": ["0.875rem", { lineHeight: "1.25rem" }],
        "ui-body": ["1rem", { lineHeight: "1.5rem" }],
        "ui-row": ["1.125rem", { lineHeight: "1.5rem" }],
        "ui-title": ["1.375rem", { lineHeight: "1.75rem" }],
        "ui-greeting": ["1.75rem", { lineHeight: "2.125rem" }],
      },
      boxShadow: {
        // UI polish pass (2026-11-30): card softened to a 1px key
        // shadow + hairline ring; raise/sheet added for sticky bars
        // and bottom sheets. Desktop/public inherit card passively.
        // UI round 2 (2026-12-01): warm two-level card shadow —
        // cards carry BOTH a hairline border (border-ui-border)
        // and this shadow, so separation survives low-end LCDs.
        card: "0 1px 2px rgb(40 30 20 / 0.06), 0 4px 12px rgb(40 30 20 / 0.05)",
        raise: "0 4px 16px rgb(40 30 20 / 0.10)",
        sheet: "0 -8px 32px rgb(40 30 20 / 0.18)",
      },
      borderRadius: {
        // UI polish pass radius scale. Chips stay rounded-full.
        "ui-sm": "8px",
        ui: "12px",
        "ui-lg": "16px",
        // UI round 2: sheet top corners.
        "ui-sheet": "20px",
      },
      colors: {
        // UI polish pass neutral tokens (globals.css --ui-* vars).
        canvas: "rgb(var(--ui-canvas) / <alpha-value>)",
        surface: "rgb(var(--ui-surface) / <alpha-value>)",
        "ui-sunken": "rgb(var(--ui-sunken) / <alpha-value>)",
        "ui-border": "rgb(var(--ui-border) / <alpha-value>)",
        "ui-border-strong": "rgb(var(--ui-border-strong) / <alpha-value>)",
        "ui-border-input": "rgb(var(--ui-border-input) / <alpha-value>)",
        "ui-text": "rgb(var(--ui-text) / <alpha-value>)",
        "ui-muted": "rgb(var(--ui-text-muted) / <alpha-value>)",
        "ui-subtle": "rgb(var(--ui-text-subtle) / <alpha-value>)",
        // UI round 2 semantic palette (status + destructive only).
        "ui-success": "rgb(var(--ui-success) / <alpha-value>)",
        "ui-success-bg": "rgb(var(--ui-success-bg) / <alpha-value>)",
        "ui-warning": "rgb(var(--ui-warning) / <alpha-value>)",
        "ui-warning-bg": "rgb(var(--ui-warning-bg) / <alpha-value>)",
        "ui-danger": "rgb(var(--ui-danger) / <alpha-value>)",
        "ui-danger-bg": "rgb(var(--ui-danger-bg) / <alpha-value>)",
        primary: "rgb(var(--color-primary-rgb) / <alpha-value>)",
        "primary-dark": "rgb(var(--color-primary-dark-rgb) / <alpha-value>)",
        secondary: "rgb(var(--color-secondary-rgb) / <alpha-value>)",
        "secondary-dark": "rgb(var(--color-secondary-dark-rgb) / <alpha-value>)",
        accent: "rgb(var(--color-accent-rgb) / <alpha-value>)",
        "accent-dark": "rgb(var(--color-accent-dark-rgb) / <alpha-value>)",
        success: "#16a34a",
        warning: "#d97706",
        danger: "#dc2626",
        info: "#2563eb",
      },
      backgroundImage: {
        // UI round 2: the one photo scrim (hero/cover banners only).
        "scrim-bottom": "var(--ui-scrim-bottom)",
      },
      transitionDuration: {
        press: "var(--ui-motion-press)",
        fade: "var(--ui-motion-fade)",
        sheet: "var(--ui-motion-sheet)",
        "sheet-close": "var(--ui-motion-sheet-close)",
      },
      transitionTimingFunction: {
        sheet: "var(--ui-ease-sheet)",
        "sheet-out": "var(--ui-ease-sheet-out)",
      },
      keyframes: {
        "slide-in": {
          "0%": { transform: "translateX(100%)", opacity: "0" },
          "100%": { transform: "translateX(0)", opacity: "1" },
        },
        "fade-out": {
          "0%": { opacity: "1" },
          "100%": { opacity: "0" },
        },
        // UI round 2 motion.
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
        "sheet-up": {
          "0%": { transform: "translateY(24px)", opacity: "0" },
          "100%": { transform: "translateY(0)", opacity: "1" },
        },
        "skeleton-pulse": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.55" },
        },
        "new-item": {
          "0%": { backgroundColor: "#FEF3C7" },
          "100%": { backgroundColor: "transparent" },
        },
      },
      animation: {
        "slide-in": "slide-in 0.2s ease-out",
        "fade-out": "fade-out 0.2s ease-in forwards",
        "fade-in": "fade-in var(--ui-motion-fade) ease-out",
        "sheet-up": "sheet-up var(--ui-motion-sheet) var(--ui-ease-sheet)",
        skeleton: "skeleton-pulse 1.6s ease-in-out infinite",
        "new-item": "new-item 1.5s ease-out",
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
};
