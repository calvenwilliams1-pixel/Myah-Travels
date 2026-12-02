// Post version history + restore tests (parity fix slice I).
// Runs against the clone's real site.db like the other suites;
// fixture cleanup deletes children first (no FK cascades).

import { describe, it, expect, afterAll } from "vitest";
import { eq, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { posts, postVersions, revisions } from "@/drizzle/schema";
import {
  countWordsInContent,
  formatVersionWhen,
  getPostVersion,
  listPostVersions,
  parseVersionTimestamp,
  restorePostVersion,
  VersionRestoreError,
} from "./versions";

const createdIds: number[] = [];
const uniq = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function contentWithText(text: string): string {
  return JSON.stringify({
    blocks: [
      { id: "b1", type: "title", data: { text: "T" } },
      {
        id: "b2",
        type: "body",
        data: {
          doc: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text }] },
            ],
          },
        },
      },
    ],
    templateId: "story",
  });
}

async function makePost(title: string, content: string) {
  const slug = `slice-i-${uniq()}`;
  const rows = await db
    .insert(posts)
    .values({ title, slug, content, status: "published", revision: 1 })
    .returning();
  createdIds.push(rows[0].id);
  return rows[0];
}

afterAll(async () => {
  for (const id of createdIds) {
    await db.delete(postVersions).where(eq(postVersions.postId, id));
    await db.delete(revisions).where(eq(revisions.contentId, id));
    await db.delete(posts).where(eq(posts.id, id));
  }
});

describe("formatVersionWhen", () => {
  const now = new Date("2026-12-01T20:00:00");

  it("labels today and yesterday", () => {
    expect(formatVersionWhen("2026-12-01T15:12:00", now)).toBe("Today 3:12 pm");
    expect(formatVersionWhen("2026-11-30T15:12:00", now)).toBe(
      "Yesterday 3:12 pm"
    );
  });

  it("uses the weekday within the week", () => {
    // 2026-11-28 is a Saturday.
    expect(formatVersionWhen("2026-11-28T09:05:00", now)).toBe(
      "Saturday 9:05 am"
    );
  });

  it("uses a short date beyond the week, with year when needed", () => {
    expect(formatVersionWhen("2026-11-10T09:05:00", now)).toBe("Nov 10, 9:05 am");
    expect(formatVersionWhen("2025-11-10T09:05:00", now)).toBe(
      "Nov 10, 2025, 9:05 am"
    );
  });

  it("handles SQLite timestamps and junk", () => {
    expect(parseVersionTimestamp("2026-12-01 15:12:00")).toBe(
      Date.parse("2026-12-01T15:12:00Z")
    );
    expect(formatVersionWhen("", now)).toBe("Earlier");
  });
});

describe("countWordsInContent", () => {
  it("counts words inside the block envelope", () => {
    expect(countWordsInContent(contentWithText("one two three"))).toBeGreaterThanOrEqual(3);
  });
  it("falls back to raw text", () => {
    expect(countWordsInContent("hello wide world")).toBe(3);
  });
});

describe("listPostVersions", () => {
  it("merges both tables newest-first and marks current", async () => {
    const post = await makePost("Now title", contentWithText("current words"));
    await db.insert(postVersions).values({
      postId: post.id,
      title: "Old title",
      content: contentWithText("older words here"),
      createdAt: "2026-11-20T10:00:00.000Z",
    });
    await db.insert(revisions).values({
      contentType: "post",
      contentId: post.id,
      revisionData: JSON.stringify({
        ...post,
        title: "Now title",
        content: contentWithText("current words"),
      }),
      createdAt: "2026-11-25 10:00:00",
    });

    const list = await listPostVersions(post.id);
    expect(list).not.toBeNull();
    expect(list!).toHaveLength(2);
    expect(list![0].source).toBe("revisions");
    expect(list![0].isCurrent).toBe(true);
    expect(list![0].titleDiffers).toBe(false);
    expect(list![1].source).toBe("post_versions");
    expect(list![1].isCurrent).toBe(false);
    expect(list![1].titleDiffers).toBe(true);
    expect(list![1].wordCount).toBeGreaterThan(0);
  });

  it("collapses consecutive identical snapshots", async () => {
    const post = await makePost("Dup", contentWithText("same words"));
    const older = contentWithText("before words");
    await db.insert(postVersions).values({
      postId: post.id,
      title: "Dup",
      content: older,
      createdAt: "2026-11-20T10:00:00.000Z",
    });
    await db.insert(revisions).values({
      contentType: "post",
      contentId: post.id,
      revisionData: JSON.stringify({ ...post, content: older }),
      createdAt: "2026-11-20 10:00:01",
    });
    const list = await listPostVersions(post.id);
    expect(list!).toHaveLength(1);
  });

  it("returns null for a missing post", async () => {
    expect(await listPostVersions(999_999_999)).toBeNull();
  });
});

describe("restorePostVersion", () => {
  it("restores title + content, snapshots first, bumps revision", async () => {
    const post = await makePost("New title", contentWithText("new words"));
    const oldContent = contentWithText("old words restored");
    const inserted = await db
      .insert(postVersions)
      .values({
        postId: post.id,
        title: "Old title",
        content: oldContent,
        createdAt: "2026-11-20T10:00:00.000Z",
      })
      .returning();

    const result = restorePostVersion(post.id, "post_versions", inserted[0].id, 1);
    expect(result.revision).toBe(2);
    expect(result.title).toBe("Old title");

    const after = await db.select().from(posts).where(eq(posts.id, post.id));
    expect(after[0].title).toBe("Old title");
    expect(after[0].content).toBe(oldContent);
    expect(after[0].revision).toBe(2);
    // Status and slug untouched.
    expect(after[0].status).toBe("published");
    expect(after[0].slug).toBe(post.slug);

    // Pre-restore state was snapshotted into both tables.
    const pv = await db
      .select()
      .from(postVersions)
      .where(eq(postVersions.postId, post.id))
      .orderBy(desc(postVersions.id));
    expect(pv[0].content).toBe(contentWithText("new words"));
    const rev = await db
      .select()
      .from(revisions)
      .where(eq(revisions.contentId, post.id))
      .orderBy(desc(revisions.id));
    expect(rev.length).toBeGreaterThan(0);
    expect(JSON.parse(rev[0].revisionData).content).toBe(
      contentWithText("new words")
    );
  });

  it("restore-the-restore brings the newer words back", async () => {
    const post = await makePost("V2", contentWithText("second version"));
    const v1 = contentWithText("first version");
    const inserted = await db
      .insert(postVersions)
      .values({
        postId: post.id,
        title: "V1",
        content: v1,
        createdAt: "2026-11-20T10:00:00.000Z",
      })
      .returning();

    restorePostVersion(post.id, "post_versions", inserted[0].id, 1);

    // The snapshot taken by the restore is now the newest version.
    const list = await listPostVersions(post.id);
    const undo = list!.find((v) => !v.isCurrent);
    expect(undo).toBeDefined();
    const detail = await getPostVersion(post.id, undo!.source, undo!.id);
    expect(detail!.content).toBe(contentWithText("second version"));

    restorePostVersion(post.id, undo!.source, undo!.id, 2);
    const after = await db.select().from(posts).where(eq(posts.id, post.id));
    expect(after[0].content).toBe(contentWithText("second version"));
    expect(after[0].title).toBe("V2");
    expect(after[0].revision).toBe(3);
  });

  it("restores from a revisions row too", async () => {
    const post = await makePost("Now", contentWithText("now words"));
    const oldContent = contentWithText("desktop old words");
    const inserted = await db
      .insert(revisions)
      .values({
        contentType: "post",
        contentId: post.id,
        revisionData: JSON.stringify({
          ...post,
          title: "Then",
          content: oldContent,
        }),
        createdAt: "2026-11-20 10:00:00",
      })
      .returning();
    restorePostVersion(post.id, "revisions", inserted[0].id, 1);
    const after = await db.select().from(posts).where(eq(posts.id, post.id));
    expect(after[0].content).toBe(oldContent);
    expect(after[0].title).toBe("Then");
  });

  it("refuses a stale expectedRevision", async () => {
    const post = await makePost("Stale", contentWithText("words"));
    const inserted = await db
      .insert(postVersions)
      .values({
        postId: post.id,
        title: "Stale",
        content: contentWithText("older"),
        createdAt: "2026-11-20T10:00:00.000Z",
      })
      .returning();
    expect(() =>
      restorePostVersion(post.id, "post_versions", inserted[0].id, 99)
    ).toThrowError(VersionRestoreError);
    try {
      restorePostVersion(post.id, "post_versions", inserted[0].id, 99);
    } catch (err) {
      expect((err as VersionRestoreError).code).toBe("stale");
      expect((err as VersionRestoreError).currentRevision).toBe(1);
    }
    // Nothing changed.
    const after = await db.select().from(posts).where(eq(posts.id, post.id));
    expect(after[0].revision).toBe(1);
  });

  it("refuses a version that belongs to another post", async () => {
    const post = await makePost("Mine", contentWithText("mine"));
    const other = await makePost("Other", contentWithText("other"));
    const inserted = await db
      .insert(postVersions)
      .values({
        postId: other.id,
        title: "Other",
        content: contentWithText("other old"),
        createdAt: "2026-11-20T10:00:00.000Z",
      })
      .returning();
    try {
      restorePostVersion(post.id, "post_versions", inserted[0].id, 1);
      expect.unreachable();
    } catch (err) {
      expect((err as VersionRestoreError).code).toBe("bad_version");
    }
  });
});
