"use client";

import React, { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import { NotebookPen, X } from "lucide-react";
import { Card } from "@/components/ui/Card";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import type { TagPersonLink } from "@/lib/notepad/resolve-tag-person-links";
import NotepadEntryForm from "@/components/admin/notepad/NotepadEntryForm";
import PortalTabs from "@/components/admin/portals/PortalTabs";

interface NotepadEntry {
  id: number;
  content: string;
  tags: string | null;
  person_links: string | null;
  createdAt: string;
}

interface PortalMember {
  id: number;
  email: string;
  name: string | null;
}

export default function NotepadPage() {
  const params = useParams();
  const portalId = Number(params.id);

  const [entries, setEntries] = useState<NotepadEntry[]>([]);
  const [distinctTags, setDistinctTags] = useState<string[]>([]);
  const [members, setMembers] = useState<PortalMember[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  async function fetchEntries(query = "") {
    setIsLoading(true);
    const url = query
      ? `/api/portal/${portalId}/notepad?q=${encodeURIComponent(query)}`
      : `/api/portal/${portalId}/notepad`;

    const res = await fetch(url);
    const data = await res.json();
    setEntries(data.entries || []);
    setDistinctTags(data.distinctTags || []);
    setIsLoading(false);
  }

  async function fetchMembers() {
    try {
      const res = await fetch(`/api/portal/${portalId}`);
      const data = await res.json();
      setMembers(data.members || []);
    } catch {
      setMembers([]);
    }
  }

  useEffect(() => {
    fetchEntries();
    fetchMembers();
  }, [portalId]);

  async function handleDelete(id: number) {
    if (!confirm("Delete this note?")) return;
    await fetch(`/api/notepad/${id}`, { method: "DELETE" });
    fetchEntries(searchQuery);
  }

  // Build autocomplete list: member names + distinct tags
  const autocompleteSource = Array.from(new Set([
    ...members.map((m) => m.name || m.email).filter(Boolean),
    ...distinctTags,
  ]));

  return (
    <div className="space-y-6">
      <PortalTabs portalId={portalId} />
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-semibold">Admin Notepad</h2>
          <p className="text-sm text-gray-500 mt-1">
            Private notes for this portal. Not visible to clients.
          </p>
        </div>
        <a href={`/admin/portals/${portalId}`}>
          <Button variant="ghost">← Back to Portal</Button>
        </a>
      </div>

      <Card className="bg-blue-50 border-blue-200">
        <p className="text-sm text-blue-800">
          <strong>Guardrail:</strong> Logistics notes only (dietary needs, mobility, preferences).
          No diagnostic detail, treatment information, or medical history.
        </p>
      </Card>

      <NotepadEntryForm
        portalId={portalId}
        autocompleteSource={autocompleteSource}
        onSaved={() => fetchEntries(searchQuery)}
      />

      <Card>
        <div className="flex gap-3 items-center">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") fetchEntries(searchQuery);
            }}
            placeholder="Search notes or tags..."
            className="flex-1 min-w-0 px-3 py-2 border border-gray-300 rounded-lg text-sm"
          />
          <Button onClick={() => fetchEntries(searchQuery)}>Search</Button>
          {searchQuery && (
            <Button
              variant="ghost"
              onClick={() => {
                setSearchQuery("");
                fetchEntries();
              }}
            >
              Clear
            </Button>
          )}
        </div>
      </Card>

      {isLoading ? (
        <p className="text-gray-500">Loading...</p>
      ) : entries.length === 0 ? (
        <Card padding="none">
          <EmptyState
            icon={NotebookPen}
            title={searchQuery ? "No matching entries." : "No notes yet. Add your first one above."}
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {entries.map((entry) => (
            <Card key={entry.id} padding="md">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-gray-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{entry.content}</p>
                  {entry.tags && (() => {
                    const links: TagPersonLink[] = entry.person_links
                      ? (() => { try { return JSON.parse(entry.person_links); } catch { return []; } })()
                      : [];
                    const linksByTag = new Map<string, TagPersonLink>(
                      links.map((l) => [l.tag.toLowerCase(), l])
                    );
                    return (
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {entry.tags.split(",").map((tag, i) => {
                          const trimmed = tag.trim();
                          if (!trimmed) return null;
                          const link = linksByTag.get(trimmed.toLowerCase());
                          if (link?.personId) {
                            return (
                              <Link
                                key={i}
                                href={`/admin/clients/people/${link.personId}`}
                                className="text-xs px-2 py-0.5 bg-primary/10 text-primary rounded-full hover:bg-primary/20 break-all"
                              >
                                {trimmed}
                              </Link>
                            );
                          }
                          return (
                            <span
                              key={i}
                              className="text-xs px-2 py-0.5 bg-primary/10 text-primary rounded-full break-all"
                            >
                              {trimmed}
                            </span>
                          );
                        })}
                      </div>
                    );
                  })()}
                  <p className="text-xs text-gray-500 mt-2">
                    {new Date(entry.createdAt).toLocaleString()}
                  </p>
                </div>
                <button
                  onClick={() => handleDelete(entry.id)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center text-red-500 hover:text-red-700"
                  aria-label="Delete note"
                >
                  <Icon icon={X} size={16} />
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
