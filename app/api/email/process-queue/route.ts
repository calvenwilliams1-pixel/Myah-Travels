import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { processEmailQueue } from "@/lib/email";
import {
  cleanupExpiredMagicLinks,
  cleanupExpiredPortalSessions,
  cleanupProcessedEmails,
  publishScheduledPosts,
} from "@/lib/jobs";

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await processEmailQueue(50);

    // Housekeeping that previously had no caller anywhere: expired magic
    // links and portal sessions, plus processed-email retention. Runs on
    // the cron's coattails; best-effort — a cleanup failure must never
    // mask the email result.
    try {
      await cleanupExpiredMagicLinks();
      await cleanupExpiredPortalSessions();
      await cleanupProcessedEmails(30);
    } catch (cleanupError) {
      console.error("Cron cleanup failed:", cleanupError);
    }

    // Scheduled posts go live here (parity slice B): the publish
    // job existed but had no caller, so nothing ever fired. Runs
    // on the same per-minute cron; best-effort like the cleanups.
    let scheduledPublished = 0;
    try {
      const published = await publishScheduledPosts();
      scheduledPublished = published.total;
      if (published.total > 0) {
        revalidatePath("/");
        revalidatePath("/blog");
        for (const slug of published.postSlugs) {
          revalidatePath(`/blog/${slug}`);
        }
      }
    } catch (publishError) {
      console.error("Scheduled publish failed:", publishError);
    }

    return NextResponse.json({ ...result, scheduledPublished });
  } catch (error) {
    console.error("Queue processing failed:", error);
    return NextResponse.json(
      { error: "Queue processing failed" },
      { status: 500 }
    );
  }
}
