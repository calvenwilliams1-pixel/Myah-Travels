import React from "react";
import { validateMagicLink, getPortalById } from "@/lib/portal";
import { getWording, substituteTokens } from "@/lib/wording";
import { getWelcomeState, resolveWelcomePhotoSrc } from "@/lib/welcome-server";
import { Button } from "@/components/ui/Button";

export default async function PortalAccessPage({ params }: { params: { token: string } }) {
  const link = await validateMagicLink(params.token);
  const portal = link ? await getPortalById(link.portalId) : null;
  const wording = await getWording();
  // Banner: the portal's own hero image, else the site's welcome
  // photo (Settings) — whatever Myah uploaded in the welcome editor.
  const welcomePhoto = resolveWelcomePhotoSrc(getWelcomeState().content.photo);
  const banner = portal?.heroImage || welcomePhoto;

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-card text-center">
        {banner && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={banner} alt="" className="h-44 w-full object-cover" />
        )}
        <div className="p-6 sm:p-8">{children}</div>
      </div>
    </div>
  );

  if (!link || !portal) {
    return shell(
      <>
        <h1 className="text-2xl font-semibold mb-4">{wording.deadlink_heading}</h1>
        <p className="text-gray-600">{wording.deadlink_body}</p>
      </>
    );
  }

  return shell(
    <>
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-gray-500 mb-2">
        {substituteTokens(wording.invite_eyebrow, { portal: portal.name })}
      </p>
      <h1 className="font-display text-3xl font-semibold mb-3">
        {portal.heroTitle || portal.name}
      </h1>
      {portal.heroSubtitle && (
        <p className="text-gray-600 mb-6">{portal.heroSubtitle}</p>
      )}
      <form action={`/portal/consume/${params.token}`} method="POST">
        <Button type="submit" size="lg" className="w-full">
          Continue to Portal
        </Button>
      </form>
      <p className="text-gray-500 text-sm mt-5">{wording.access_note}</p>
    </>
  );
}
