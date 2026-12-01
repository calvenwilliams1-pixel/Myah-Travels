"use client";

import React, { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import DateInput from "@/components/ui/DateInput";
import HeroEditor from "@/components/admin/portals/HeroEditor";
import PortalTabs from "@/components/admin/portals/PortalTabs";
import PortalItemsList from "@/components/admin/portals/PortalItemsList";
import PortalDocumentsSection from "@/components/admin/portals/PortalDocumentsSection";
import AttachLibraryModal from "@/components/admin/portals/AttachLibraryModal";
import PortalSpecificItemModal from "@/components/admin/portals/PortalSpecificItemModal";
import { updatePortalAction } from "../../actions";

interface PortalItem {
  id: number;
  sourceType: string;
  resolvedTitle: string;
  resolvedType: string;
  resolvedCategory: string | null;
  position: number;
  isVisible?: boolean;
  displayMode?: string | null;
}

export default function PortalEditPage() {
  const params = useParams();
  const portalId = Number(params.id);

  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [departureDate, setDepartureDate] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [keepUntil, setKeepUntil] = useState("");
  const [heroTitle, setHeroTitle] = useState("");
  const [heroSubtitle, setHeroSubtitle] = useState("");
  const [heroImage, setHeroImage] = useState("");
  const [heroPreset, setHeroPreset] = useState("minimal");
  const [items, setItems] = useState<PortalItem[]>([]);
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [showSpecificModal, setShowSpecificModal] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  async function fetchPortal() {
    const res = await fetch(`/api/portal/${portalId}`);
    if (!res.ok) {
      setIsLoading(false);
      return;
    }
    const data = await res.json();
    if (data.portal) {
      setSlug(data.portal.slug || "");
      setName(data.portal.name || "");
      setDepartureDate(data.portal.departureDate || "");
      setReturnDate(data.portal.returnDate || "");
      setKeepUntil(data.portal.keepUntil || "");
      setHeroTitle(data.portal.heroTitle || "");
      setHeroSubtitle(data.portal.heroSubtitle || "");
      setHeroImage(data.portal.heroImage || "");
      setHeroPreset(data.portal.heroPreset || "minimal");
    }
  }

  async function fetchItems() {
    const res = await fetch(`/api/portal/${portalId}/items`);
    const data = await res.json();
    setItems(data.items || []);
    setIsLoading(false);
  }

  useEffect(() => {
    fetchPortal();
    fetchItems();
  }, [portalId]);

  function handleHeroChange(field: string, value: string) {
    if (field === "heroTitle") setHeroTitle(value);
    if (field === "heroSubtitle") setHeroSubtitle(value);
    if (field === "heroImage") setHeroImage(value);
    if (field === "heroPreset") setHeroPreset(value);
  }

  return (
    <div className="space-y-6">
      <PortalTabs portalId={portalId} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-2xl font-semibold">Edit Portal</h2>
        <div className="flex flex-wrap gap-3">
          <a href={`/admin/portals/${portalId}/preview`} target="_blank" rel="noopener noreferrer">
            <Button variant="ghost" className="whitespace-nowrap">Preview Wall ↗</Button>
          </a>
          <Button variant="secondary" className="whitespace-nowrap" onClick={() => setShowAttachModal(true)}>
            + Attach from Library
          </Button>
          <Button variant="secondary" className="whitespace-nowrap" onClick={() => setShowSpecificModal(true)}>
            + Portal-Specific Content
          </Button>
        </div>
      </div>

      <form action={updatePortalAction}>
        <input type="hidden" name="portalId" value={portalId} />
        <input type="hidden" name="keepUntil" value={keepUntil} />
        <input type="hidden" name="heroTitle" value={heroTitle} />
        <input type="hidden" name="heroSubtitle" value={heroSubtitle} />
        <input type="hidden" name="heroImage" value={heroImage} />
        <input type="hidden" name="heroPreset" value={heroPreset} />

        <Card>
          <h3 className="font-semibold mb-4">Portal Info</h3>
          <div className="space-y-4">
            <Input
              label="Portal Name *"
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Smith Family Disney Trip"
              required
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Departure Date</label>
                <DateInput
                  type="date"
                  name="departureDate"
                  value={departureDate}
                  onChange={(e) => setDepartureDate(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Return Date</label>
                <DateInput
                  type="date"
                  name="returnDate"
                  value={returnDate}
                  onChange={(e) => setReturnDate(e.target.value)}
                />
              </div>
            </div>

            <div>
              <Input
                label="Keep until (optional)"
                type="date"
                value={keepUntil}
                onChange={(e) => setKeepUntil(e.target.value)}
                helperText="Overrides the default 90-day purge window. Portal deletes on this date, or the default (return date + 90 days) if left blank."
              />
            </div>
          </div>
        </Card>

        <Card className="mt-6">
          <HeroEditor
            heroTitle={heroTitle}
            heroSubtitle={heroSubtitle}
            heroImage={heroImage}
            heroPreset={heroPreset}
            onChange={handleHeroChange}
          />
        </Card>

        <div className="mt-6 flex justify-end">
          <Button type="submit">Save Changes</Button>
        </div>
      </form>

      <Card>
        <h3 className="font-semibold mb-4">Content on Wall ({items.length})</h3>
        {isLoading ? (
          <p className="text-gray-500">Loading...</p>
        ) : (
          <PortalItemsList portalId={portalId} items={items} onChanged={fetchItems} />
        )}
      </Card>

      <Card>
        <PortalDocumentsSection portalId={portalId} />
      </Card>

      {showAttachModal && (
        <AttachLibraryModal
          portalId={portalId}
          onClose={() => setShowAttachModal(false)}
          onAttached={() => {
            setShowAttachModal(false);
            fetchItems();
          }}
        />
      )}

      {showSpecificModal && (
        <PortalSpecificItemModal
          portalId={portalId}
          onClose={() => setShowSpecificModal(false)}
          onSaved={() => {
            setShowSpecificModal(false);
            fetchItems();
          }}
        />
      )}
    </div>
  );
}
