import React from "react";
import Link from "next/link";
import { PenLine, Search, Trash2 } from "lucide-react";
import { getPosts } from "@/lib/content";
import { Button } from "@/components/ui/Button";
import { Table } from "@/components/ui/Table";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import FeedAdminControls from "@/components/admin/FeedAdminControls";
import { deletePostAction, restorePostAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function PostsPage({ searchParams }: { searchParams: { filter?: string; q?: string } }) {
  const filter = searchParams.filter || "active";
  const q = (searchParams.q || "").trim();
  const posts = await getPosts({ includeDeleted: filter === "deleted" || filter === "all", q });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h2 className="text-2xl font-semibold">Blog Posts</h2>
        <div className="flex flex-wrap gap-3 items-center">
          <div className="flex gap-1">
            <Link href={`/admin/posts?filter=active${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={`px-3 py-1 rounded text-xs ${filter === "active" ? "bg-primary text-white" : "bg-gray-100"}`}>Active</Link>
            <Link href={`/admin/posts?filter=deleted${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={`px-3 py-1 rounded text-xs ${filter === "deleted" ? "bg-red-600 text-white" : "bg-gray-100"}`}>Deleted</Link>
          </div>
          <form className="flex flex-wrap gap-2">
            <input type="hidden" name="filter" value={filter} />
            <input
              type="text"
              name="q"
              defaultValue={q}
              placeholder="Search by title..."
              className="min-w-0 flex-1 basis-40 px-3 py-1.5 border border-gray-300 rounded text-sm"
            />
            <Button type="submit" variant="secondary" size="sm">Search</Button>
          </form>
          <Link href="/admin/posts/new">
            <Button>+ New Post</Button>
          </Link>
        </div>
      </div>

      <Card padding="none">
        <Table
          columns={[
            {
              header: "Title",
              accessor: (post: any) => (
                <Link href={`/admin/posts/${post.id}`} className="font-medium hover:text-primary break-words">
                  {post.title}
                </Link>
              ),
            },
            {
              header: "Status",
              accessor: (post: any) => (
                <span>
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                    post.status === "published" ? "bg-success/10 text-success" :
                    post.status === "draft" ? "bg-gray-100 text-gray-600" :
                    post.status === "scheduled" ? "bg-blue-100 text-blue-800" :
                    "bg-amber-100 text-amber-800"
                  }`}>
                    {post.status}
                  </span>
                  {post.status === "scheduled" && post.scheduledAt && (
                    <span className="block text-xs text-gray-500 mt-1">
                      for {new Date(post.scheduledAt).toLocaleString("en-CA", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        timeZone: "America/Toronto",
                      })}
                    </span>
                  )}
                </span>
              ),
            },
            {
              header: "Created",
              accessor: (post: any) =>
                post.createdAt ? new Date(post.createdAt).toLocaleDateString() : "Not available",
            },
            {
              header: "Feed",
              accessor: (post: any) => (
                <FeedAdminControls
                  postId={post.id}
                  isPinned={post.isPinned || false}
                  isHighlighted={post.isHighlighted || false}
                  apiPath={`/api/admin/posts/${post.id}/toggle`}
                />
              ),
            },
            {
              header: "Actions",
              accessor: (post: any) => (
                post.deletedAt ? (
                  <form action={restorePostAction.bind(null, post.id)}>
                    <button type="submit" className="text-xs text-primary hover:text-primary-dark">Restore</button>
                  </form>
                ) : (
                  <form action={deletePostAction.bind(null, post.id)}>
                    <button type="submit" className="text-xs text-red-600 hover:text-red-800">Delete</button>
                  </form>
                )
              ),
            },
          ]}
          data={posts}
          keyExtractor={(post) => post.id}
          emptyMessage={q ? "No posts match that search." : "No posts yet. Create your first post!"}
          emptyState={
            q ? (
              <EmptyState icon={Search} title="No posts match that search." />
            ) : filter === "deleted" ? (
              <EmptyState icon={Trash2} title="Nothing deleted." />
            ) : (
              <EmptyState
                icon={PenLine}
                title="No posts yet. Create your first post!"
                action={
                  <Link href="/admin/posts/new">
                    <Button>Write your first post</Button>
                  </Link>
                }
              />
            )
          }
        />
      </Card>
    </div>
  );
}
