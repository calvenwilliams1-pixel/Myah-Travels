import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MyCalTravels",
    short_name: "MyCalTravels",
    description: "Your portals, trips and client previews",
    start_url: "/m",
    scope: "/m",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#374151",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
