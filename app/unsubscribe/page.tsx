import { redirect } from "next/navigation";
import { loadEmailIdentity } from "@/lib/wording";
import {
  setGlobalAnnouncementOptOut,
  verifyUnsubscribeToken,
} from "@/lib/email/unsubscribe";

// Self-serve unsubscribe for global announcement emails (bug hunt B2,
// 2026-12-02). Announcement emails link here with a per-recipient token
// (lib/email/unsubscribe.ts). A valid token turns announcement emails
// off for that address right away and confirms it on this page, with a
// one-tap undo in case the link was opened by mistake (or by a mail
// scanner checking links). Anything else, including the bare
// /unsubscribe link in emails sent before tokens existed, gets a plain
// explanation. This page never says whether an address is on the list.

export const dynamic = "force-dynamic";

export const metadata = {
  robots: { index: false, follow: false },
};

async function undoUnsubscribe(formData: FormData) {
  "use server";
  const token = String(formData.get("token") || "");
  const email = verifyUnsubscribeToken(token);
  if (email) {
    await setGlobalAnnouncementOptOut(email, false);
  }
  redirect(`/unsubscribe?token=${encodeURIComponent(token)}&back=1`);
}

export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; back?: string }>;
}) {
  const params = await searchParams;
  const token = params.token || "";
  const email = verifyUnsubscribeToken(token);
  const identity = await loadEmailIdentity();
  const siteName = identity.siteName?.trim() || "MyCalTravels";

  // Valid link, first visit: turn the announcements off. The undo form
  // below posts back with back=1 after turning them on again, so that
  // state must not re-run the opt-out.
  let state: "out" | "back" | "help" = "help";
  if (email && params.back === "1") {
    state = "back";
  } else if (email) {
    await setGlobalAnnouncementOptOut(email, true);
    state = "out";
  }

  return (
    <div className="min-h-screen bg-[#FAF7F2] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl bg-white shadow-sm border border-gray-100 px-6 py-8 text-center">
        {state === "out" && (
          <>
            <h1 className="text-2xl font-semibold mb-3">You&apos;re unsubscribed</h1>
            <p className="text-gray-600 leading-relaxed">
              You won&apos;t get announcement emails from {siteName} anymore.
              Emails about your own trips still come through as usual.
            </p>
            <form action={undoUnsubscribe} className="mt-6">
              <input type="hidden" name="token" value={token} />
              <button
                type="submit"
                className="inline-block rounded-full border border-gray-300 px-5 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Changed your mind? Keep the announcements
              </button>
            </form>
          </>
        )}
        {state === "back" && (
          <>
            <h1 className="text-2xl font-semibold mb-3">You&apos;re back on the list</h1>
            <p className="text-gray-600 leading-relaxed">
              Announcement emails from {siteName} will come to you again.
              Every one of them has an unsubscribe link at the bottom if
              you change your mind.
            </p>
          </>
        )}
        {state === "help" && (
          <>
            <h1 className="text-2xl font-semibold mb-3">Announcement emails</h1>
            <p className="text-gray-600 leading-relaxed">
              To stop announcement emails, open one of them and tap the
              unsubscribe link at the bottom. That link is made just for
              your email address, so this page needs it to know who to
              take off the list.
            </p>
            <p className="text-gray-600 leading-relaxed mt-3">
              Can&apos;t find one? Ask your travel advisor and they can
              take you off the list for you.
            </p>
          </>
        )}
        <p className="mt-8">
          <a href="/" className="text-primary font-medium hover:underline">
            Back to {siteName}
          </a>
        </p>
      </div>
    </div>
  );
}
