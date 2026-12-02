"use client";

import React, { useState, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Map } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/toast/ToastProvider";
import PortalTabs from "@/components/admin/portals/PortalTabs";

interface Itinerary {
  id: number;
  title: string;
  createdAt: string;
}

interface WallItem {
  id: number;
  sourceType: string;
  itineraryId: number | null;
  isVisible?: boolean;
}

interface ViewState {
  full: boolean;
  glance: boolean;
  today: boolean;
}

function viewStateFor(items: WallItem[], itineraryId: number): ViewState {
  const mine = items.filter((i) => i.itineraryId === itineraryId);
  const on = (sourceType: string) =>
    mine.some((i) => i.sourceType === sourceType && i.isVisible !== false);
  return {
    full: on("itinerary"),
    glance: on("itinerary_glance"),
    today: on("itinerary_today"),
  };
}

export default function ItineraryListPage() {
  const params = useParams();
  const router = useRouter();
  const portalId = Number(params.id);

  const [itineraries, setItineraries] = useState<Itinerary[]>([]);
  const [wallItems, setWallItems] = useState<WallItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const { showToast } = useToast();

  async function fetchItineraries() {
    const res = await fetch(`/api/portal/${portalId}/itineraries`);
    const data = await res.json();
    setItineraries(data.itineraries || []);
    setIsLoading(false);
  }

  async function fetchWallItems() {
    const res = await fetch(`/api/portal/${portalId}/items`);
    const data = await res.json().catch(() => null);
    if (Array.isArray(data?.items)) setWallItems(data.items);
  }

  useEffect(() => {
    fetchItineraries();
    fetchWallItems();
  }, [portalId]);

  async function handleCreate() {
    if (!newTitle.trim()) return;
    setIsCreating(true);

    const res = await fetch(`/api/portal/${portalId}/itineraries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: newTitle }),
    });

    const data = await res.json();
    if (data.success) {
      router.push(`/admin/portals/${portalId}/itinerary/${data.itinerary.id}`);
    }
    setIsCreating(false);
  }

  async function handleDelete(id: number) {
    if (!confirm("Delete this itinerary?")) return;
    await fetch(`/api/itineraries/${id}`, { method: "DELETE" });
    fetchItineraries();
  }

  async function handleAttach(
    id: number,
    viewType: "full" | "glance" | "today" = "full"
  ) {
    const res = await fetch(`/api/itineraries/${id}/attach`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ portalId, viewType }),
    });
    if (res.status === 409) {
      showToast("This itinerary is already attached with that view type", {
        variant: "info",
      });
      return;
    }
    const data = await res.json();
    if (data.success) {
      const labels = { full: "Full", glance: "At a Glance", today: "Day by Day" };
      showToast(`Itinerary attached as ${labels[viewType]}`, {
        variant: "success",
      });
      fetchWallItems();
    }
  }

  async function handleToggleView(
    id: number,
    viewType: "glance" | "today",
    on: boolean
  ) {
    const res = await fetch(`/api/itineraries/${id}/views`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ portalId, viewType, on }),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.success) {
      const label = viewType === "glance" ? "At a Glance" : "Day by Day";
      showToast(`${label} ${on ? "on" : "off"}`, { variant: "success" });
      fetchWallItems();
    } else {
      showToast(data?.error ?? "Couldn't save. Try again.", { variant: "error" });
    }
  }

  return (
    <div className="space-y-6">
      <PortalTabs portalId={portalId} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold">Itineraries</h2>
          <p className="text-sm text-gray-500 mt-1">
            Attaching an itinerary puts it on the client wall with At a Glance
            and Day by Day on. Turn either off per trip if you don&apos;t want
            it.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <a href={`/admin/portals/${portalId}`}>
            <Button variant="ghost" className="whitespace-nowrap">← Back to Portal</Button>
          </a>
          <Button className="whitespace-nowrap" onClick={() => setShowNewForm(true)}>+ New Itinerary</Button>
        </div>
      </div>

      {showNewForm && (
        <Card>
          <h3 className="font-semibold mb-3">New Itinerary</h3>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex-1 w-full">
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Japan Trip Oct 2026"
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreate();
                }}
              />
            </div>
            <div className="flex gap-3">
              <Button onClick={handleCreate} disabled={isCreating || !newTitle.trim()}>
                {isCreating ? "Creating..." : "Create"}
              </Button>
              <Button variant="ghost" onClick={() => setShowNewForm(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      )}

      {isLoading ? (
        <p className="text-gray-500">Loading...</p>
      ) : itineraries.length === 0 ? (
        <Card padding="none">
          <EmptyState icon={Map} tone="sky" title="No itineraries yet. Create your first one!" />
        </Card>
      ) : (
        <div className="space-y-3">
          {itineraries.map((itinerary) => (
            <Card key={itinerary.id} padding="md">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-semibold">{itinerary.title}</h3>
                  <p className="text-xs text-gray-500 mt-1">
                    Created {new Date(itinerary.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex gap-2 items-center flex-wrap">
                  {(() => {
                    const views = viewStateFor(wallItems, itinerary.id);
                    if (!views.full) {
                      return (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleAttach(itinerary.id, "full")}
                        >
                          Attach to wall
                        </Button>
                      );
                    }
                    return (
                      <>
                        <span className="text-xs px-2 py-1 rounded-full bg-success/10 text-success font-medium">
                          On wall
                        </span>
                        <Button
                          size="sm"
                          variant={views.glance ? "primary" : "secondary"}
                          aria-pressed={views.glance}
                          onClick={() =>
                            handleToggleView(itinerary.id, "glance", !views.glance)
                          }
                        >
                          At a Glance: {views.glance ? "On" : "Off"}
                        </Button>
                        <Button
                          size="sm"
                          variant={views.today ? "primary" : "secondary"}
                          aria-pressed={views.today}
                          onClick={() =>
                            handleToggleView(itinerary.id, "today", !views.today)
                          }
                        >
                          Day by Day: {views.today ? "On" : "Off"}
                        </Button>
                      </>
                    );
                  })()}
                  <Button
                    size="sm"
                    onClick={() =>
                      router.push(`/admin/portals/${portalId}/itinerary/${itinerary.id}`)
                    }
                  >
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDelete(itinerary.id)}
                    className="text-red-500"
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
