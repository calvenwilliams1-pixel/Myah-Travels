/** Hero preset names shared by desktop, client wall and the phone. */
export const HERO_PRESETS = [
  "brand",
  "minimal",
  "coastal",
  "dark",
  "desert",
  "alpine",
  "tropical",
  "editorial",
  "sunset",
] as const;

export type HeroPreset = (typeof HERO_PRESETS)[number];
