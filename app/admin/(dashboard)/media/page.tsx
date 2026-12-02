import React from "react";
import Link from "next/link";
import { EyeOff, FileText, Folder, Image as ImageIcon, Tag } from "lucide-react";
import {
  findMediaReferences,
  getAllMedia,
  getHiddenMedia,
  getUnfiledMedia,
  getMediaByFolderId,
} from "@/lib/media";
import { folderPathMap, getFolderById, getFolderTree } from "@/lib/folders";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { PhotoTile } from "@/components/ui/PhotoTile";
import FolderTree from "@/components/admin/media/FolderTree";
import MediaRowActions, { CategorySelect } from "@/components/admin/media/MediaRowActions";
import {
  PHOTO_CATEGORIES,
  PHOTO_FOLDER,
  normalizePhotoCategory,
} from "@/lib/itinerary-photos-shared";
import { listPhotoTagCounts } from "@/lib/mobile-api/media";
import { db } from "@/lib/db";
import { mediaTags } from "@/drizzle/schema";
import { inArray } from "drizzle-orm";
import { uploadMediaAction, deleteMediaAction } from "./actions";

export const dynamic = "force-dynamic";

interface MediaPageProps {
  searchParams: {
    folderId?: string;
    unfiled?: string;
    hidden?: string;
    tag?: string;
    category?: string;
  };
}

async function buildBreadcrumb(folderId: number): Promise<{ id: number; name: string }[]> {
  const path: { id: number; name: string }[] = [];
  let current = await getFolderById(folderId);
  let guard = 0;
  while (current && guard < 20) {
    path.unshift({ id: current.id, name: current.name });
    if (current.parentId === null) break;
    current = await getFolderById(current.parentId);
    guard++;
  }
  return path;
}

/*
 * Parity fix slice H (2026-12-01): the file list is a photo grid
 * now, like the /m Photos screen — square tiles, group chips,
 * folder path under each file (slice F), lucide icons instead of
 * emoji. Folder tree, move, category select, hashtags and
 * hide/show all work exactly as before; only the layout changed.
 * The group chips filter to the same derived groups the phone
 * shows (itinerary photos by category); "All files" still lists
 * every upload, photos and documents alike.
 */
export default async function MediaPage({ searchParams }: MediaPageProps) {
  const folderIdRaw = searchParams?.folderId;
  const unfiledRaw = searchParams?.unfiled;
  const hiddenRaw = searchParams?.hidden;
  const tagRaw = searchParams?.tag;
  const categoryRaw = searchParams?.category;

  const folderId = folderIdRaw ? parseInt(folderIdRaw, 10) : null;
  const validFolderId = folderId !== null && !isNaN(folderId) ? folderId : null;
  const unfiled = unfiledRaw === "1";
  const hidden = hiddenRaw === "1";
  const tag = tagRaw && /^[a-z0-9][a-z0-9-]{0,29}$/.test(tagRaw) ? tagRaw : null;
  const category = PHOTO_CATEGORIES.some((c) => c.slug === categoryRaw)
    ? categoryRaw!
    : null;

  let mediaItems: any[];
  let breadcrumb: { id: number; name: string }[] = [];
  let view: "all" | "unfiled" | "folder" | "hidden" = "all";

  if (hidden) {
    view = "hidden";
    mediaItems = await getHiddenMedia();
  } else if (validFolderId !== null) {
    view = "folder";
    mediaItems = await getMediaByFolderId(validFolderId);
    breadcrumb = await buildBreadcrumb(validFolderId);
  } else if (unfiled) {
    view = "unfiled";
    mediaItems = await getUnfiledMedia();
  } else {
    mediaItems = await getAllMedia();
  }

  // Hashtag filter (parity pass, 2026-12-01): exact tag via
  // media_tags, same rule as the phone's ?tag=.
  const tagsByMedia = new Map<number, string[]>();
  if (mediaItems.length > 0) {
    const ids = mediaItems.map((m) => m.id as number);
    const rows = await db
      .select({ mediaId: mediaTags.mediaId, tag: mediaTags.tag })
      .from(mediaTags)
      .where(inArray(mediaTags.mediaId, ids));
    for (const r of rows) {
      const list = tagsByMedia.get(r.mediaId) ?? [];
      list.push(r.tag);
      tagsByMedia.set(r.mediaId, list);
    }
  }
  if (tag) {
    mediaItems = mediaItems.filter((m) => (tagsByMedia.get(m.id) ?? []).includes(tag));
  }
  // Group filter (slice H): the phone's category chips, same
  // derived grouping — itinerary photos by their library group.
  if (category) {
    mediaItems = mediaItems.filter(
      (m) => m.folder === PHOTO_FOLDER && normalizePhotoCategory(m.category) === category
    );
  }
  const tagCounts = await listPhotoTagCounts();

  // Folder filing (parity fix slice F): show each file's folder
  // path so phone filing is visible here at a glance (the Move
  // button already edits it).
  const folderPaths = folderPathMap(await getFolderTree());

  // Where each file is used (parity pass, 2026-12-01): the same
  // reference graph the delete guard uses.
  const usageById = new Map<number, { count: number; labels: string[] }>();
  await Promise.all(
    mediaItems.map(async (item) => {
      const refs = await findMediaReferences(item.filePath);
      usageById.set(item.id, {
        count: refs.length,
        labels: refs.map((r) => r.label),
      });
    })
  );

  const emptyState =
    view === "hidden" ? (
      <EmptyState
        icon={EyeOff}
        title="No hidden photos."
        body="Photos you hide will wait here until you put them back."
      />
    ) : tag ? (
      <EmptyState icon={Tag} title={`No photos tagged #${tag}.`} />
    ) : category ? (
      <EmptyState icon={ImageIcon} title="No photos in this group." />
    ) : view === "folder" ? (
      <EmptyState
        icon={Folder}
        title="No files in this folder."
        body="Use Move on a file to put it here."
      />
    ) : view === "unfiled" ? (
      <EmptyState icon={Folder} title="No unfiled files." body="Every file is in a folder." />
    ) : (
      <EmptyState
        icon={ImageIcon}
        title="No media uploaded yet."
        body="Upload one above. Photos from trips and posts show up here too."
      />
    );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">Media Library</h2>
        <span className="text-sm text-gray-500">
          {mediaItems.length} {mediaItems.length === 1 ? "file" : "files"}
        </span>
      </div>

      <div className="flex flex-col md:flex-row gap-6">
        <aside className="md:w-64 shrink-0">
          <FolderTree />
        </aside>

        <div className="flex-1 space-y-6 min-w-0">
          <div className="flex items-center gap-1 text-sm text-gray-600">
            <Link href="/admin/media" className="hover:text-primary">
              All files
            </Link>
            {view === "unfiled" && (
              <>
                <span className="text-gray-500">/</span>
                <span className="text-gray-800">Unfiled</span>
              </>
            )}
            {view === "hidden" && (
              <>
                <span className="text-gray-500">/</span>
                <span className="text-gray-800">Hidden photos</span>
              </>
            )}
            {breadcrumb.map((b) => (
              <React.Fragment key={b.id}>
                <span className="text-gray-500">/</span>
                <Link href={`/admin/media?folderId=${b.id}`} className="hover:text-primary">
                  {b.name}
                </Link>
              </React.Fragment>
            ))}
            <span className="ml-auto flex items-center gap-3">
              <Link
                href="/admin/media?hidden=1"
                className="text-primary hover:text-primary-dark font-medium"
              >
                Hidden photos
              </Link>
            </span>
          </div>

          {/* Group chips (slice H): the phone's category filter. */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm text-gray-500">Groups:</span>
            <Link
              href="/admin/media"
              className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                !category
                  ? "bg-primary text-white"
                  : "bg-primary/10 text-primary hover:bg-primary/20"
              }`}
            >
              All
            </Link>
            {PHOTO_CATEGORIES.map((c) => (
              <Link
                key={c.slug}
                href={`/admin/media?category=${encodeURIComponent(c.slug)}`}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                  category === c.slug
                    ? "bg-primary text-white"
                    : "bg-primary/10 text-primary hover:bg-primary/20"
                }`}
              >
                {c.label}
              </Link>
            ))}
          </div>

          {tagCounts.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm text-gray-500">Hashtags:</span>
              {tagCounts.map((t) => (
                <Link
                  key={t.tag}
                  href={`/admin/media?tag=${encodeURIComponent(t.tag)}`}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    tag === t.tag
                      ? "bg-primary text-white"
                      : "bg-primary/10 text-primary hover:bg-primary/20"
                  }`}
                >
                  #{t.tag} ({t.count})
                </Link>
              ))}
              {tag && (
                <Link href="/admin/media" className="text-xs text-gray-500 hover:text-gray-800">
                  Show all
                </Link>
              )}
            </div>
          )}

          <Card>
            <h3 className="font-semibold mb-4">Upload New File</h3>
            <form action={uploadMediaAction} className="space-y-4">
              <input
                type="file"
                name="file"
                required
                className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20"
              />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Input
                  label="Alt Text"
                  name="altText"
                  placeholder="Descriptive text"
                />
                <Input
                  label="Caption"
                  name="caption"
                  placeholder="Optional caption"
                />
                <label className="block text-sm font-medium text-gray-700">
                  Photo category
                  <select
                    name="category"
                    defaultValue="other"
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 bg-white"
                  >
                    {PHOTO_CATEGORIES.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 block text-xs font-normal text-gray-500">
                    Photos join the saved-photo library under this group.
                  </span>
                </label>
              </div>
              <Button type="submit">Upload</Button>
            </form>
          </Card>

          {mediaItems.length === 0 ? (
            <Card padding="none">{emptyState}</Card>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {mediaItems.map((item: any) => {
                const usage = usageById.get(item.id);
                const itemTags = tagsByMedia.get(item.id) ?? [];
                return (
                  <Card key={item.id} padding="sm" className="flex flex-col gap-2">
                    {item.fileType?.startsWith("image/") ? (
                      <PhotoTile
                        src={`/api/uploads/${item.filePath}`}
                        alt={item.altText || item.fileName}
                        className="aspect-[16/10] w-full"
                      />
                    ) : (
                      <span className="flex aspect-[16/10] w-full items-center justify-center rounded-ui border border-ui-border bg-ui-sunken text-ui-subtle">
                        <Icon icon={FileText} size={40} />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium" title={item.fileName}>
                        {item.fileName}
                      </p>
                      {item.caption && (
                        <p className="truncate text-xs text-gray-500" title={item.caption}>
                          {item.caption}
                        </p>
                      )}
                      {item.folderId != null && folderPaths.get(item.folderId) && (
                        <p className="flex items-center gap-1 text-xs text-gray-500">
                          <Icon icon={Folder} size={12} className="shrink-0" />
                          <span className="truncate">{folderPaths.get(item.folderId)}</span>
                        </p>
                      )}
                      {itemTags.length > 0 && (
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {itemTags.map((t) => (
                            <span
                              key={t}
                              className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                      {item.folder === PHOTO_FOLDER ? (
                        <CategorySelect mediaId={item.id} category={item.category ?? null} />
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                      {!usage || usage.count === 0 ? (
                        <span className="text-gray-400">Not used</span>
                      ) : (
                        <span className="text-gray-700" title={usage.labels.join("\n")}>
                          In use ({usage.count})
                        </span>
                      )}
                      <span>
                        {item.fileType?.split("/")[1] || "unknown"} ·{" "}
                        {new Date(item.uploadedAt).toLocaleDateString()}
                      </span>
                    </div>
                    <div className="mt-auto pt-1">
                      <MediaRowActions
                        mediaId={item.id}
                        fileName={item.fileName || `File ${item.id}`}
                        currentFolderId={item.folderId ?? null}
                        folder={item.folder ?? null}
                        hidden={view === "hidden"}
                        caption={item.caption ?? null}
                        altText={item.altText ?? null}
                        category={item.category ?? null}
                        tags={itemTags}
                        deleteAction={deleteMediaAction}
                      />
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
