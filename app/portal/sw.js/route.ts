import fs from "fs";
import path from "path";
import {
  PORTAL_SW_SOURCE,
  PORTAL_SW_KILLSWITCH_SOURCE,
} from "@/lib/portal-sw";

/**
 * Portal service worker, served from a route handler so we control
 * the headers (Service-Worker-Allowed widens the scope to /portal/,
 * no-cache makes updates land immediately).
 *
 * KILL SWITCH — if the portal SW ever misbehaves in the field,
 * activate it either way and every client swaps to a tiny worker
 * that unregisters itself and clears the portal caches:
 *   1. Set env MCT_PORTAL_SW_KILLSWITCH=1 and restart the service, or
 *   2. Create the file data/portal-sw-killswitch in the app directory
 *      (touch data/portal-sw-killswitch) — no restart needed.
 * Remove the env var / file to restore the normal worker.
 */

export const dynamic = "force-dynamic";

function killSwitchActive(): boolean {
  if (process.env.MCT_PORTAL_SW_KILLSWITCH === "1") return true;
  return fs.existsSync(
    path.join(process.cwd(), "data", "portal-sw-killswitch")
  );
}

export async function GET() {
  const source = killSwitchActive()
    ? PORTAL_SW_KILLSWITCH_SOURCE
    : PORTAL_SW_SOURCE;
  return new Response(source, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Service-Worker-Allowed": "/portal/",
      "Cache-Control": "no-cache",
    },
  });
}
