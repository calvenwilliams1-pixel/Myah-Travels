import React from "react";
import Link from "next/link";
import { getAllSettings, getCertifications } from "@/lib/settings";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import PalettePicker from "./PalettePicker";
import FontPicker from "./FontPicker";
import LogoPicker from "./LogoPicker";
import { saveSettingsAction, addCertificationAction, deleteCertificationAction } from "./actions";
import { Table } from "@/components/ui/Table";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const settings = await getAllSettings();
  const certs = await getCertifications();
  const { error } = await searchParams;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">Settings</h2>
        <div className="flex gap-4">
          <a
            href="/admin/settings/tags"
            className="text-sm text-primary hover:text-primary-dark font-medium"
          >
            Manage Tags →
          </a>
          <a
            href="/admin/settings/password"
            className="text-sm text-primary hover:text-primary-dark font-medium"
          >
            Change Password →
          </a>
        </div>
      </div>

      <Card>
        <h3 className="font-semibold mb-2">Words clients read</h3>
        <p className="text-sm text-gray-600 mb-3">
          The words in the invite email clients get, on the page they land on, and in
          the messages they see if a link runs out. Edit them all in one place.
        </p>
        <a
          href="/admin/settings/wording"
          className="text-sm text-primary hover:text-primary-dark font-medium"
        >
          Edit client wording →
        </a>
      </Card>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      <form action={saveSettingsAction} className="space-y-6">
        <Card>
          <h3 className="font-semibold mb-4">Site Settings</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Site Name"
              name="site_name"
              defaultValue={settings.site_name || ""}
            />
            <Input
              label="Tagline"
              name="tagline"
              defaultValue={settings.tagline || ""}
            />
            <Input
              label="Admin Email"
              name="admin_email"
              type="email"
              defaultValue={settings.admin_email || ""}
            />
            <LogoPicker initialLogoPath={settings.logo_path || ""} />
          </div>
        </Card>

        <Card>
          <h3 className="font-semibold mb-4">Colors</h3>
          
          {/* Curated Palettes */}
          <PalettePicker />

          {/* Curated font pairings */}
          <FontPicker current={settings.font_pairing} />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Primary Color"
              name="primary_color"
              type="color"
              defaultValue={settings.primary_color || "#4a7c59"}
            />
            <Input
              label="Accent Color"
              name="accent_color"
              type="color"
              defaultValue={settings.accent_color || "#6b9ac4"}
            />
          </div>
        </Card>


        <Card>
          <h3 className="font-semibold mb-4">Typography</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block text-sm font-medium text-gray-700">
              Font Family
              <select
                name="font_family"
                defaultValue={settings.font_family || "Inter"}
                className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg"
              >
                <option value="Inter">Inter</option>
                <option value="Open Sans">Open Sans</option>
                <option value="Roboto">Roboto</option>
                <option value="Lato">Lato</option>
                <option value="Source Sans Pro">Source Sans Pro</option>
              </select>
            </label>
            <Input
              label="Footer Text"
              name="footer_text"
              defaultValue={settings.footer_text || ""}
            />
          </div>
        </Card>

        <Card>
          <h3 className="font-semibold mb-4">Social Handles</h3>
          <p className="text-sm text-gray-500 mb-4">
            Full URLs. Leave blank to omit a platform. These are for linking only — no auto-posting.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Instagram"
              name="instagram_url"
              defaultValue={settings.instagram_url || ""}
              placeholder="https://instagram.com/yourhandle"
            />
            <Input
              label="TikTok"
              name="tiktok_url"
              defaultValue={settings.tiktok_url || ""}
              placeholder="https://tiktok.com/@yourhandle"
            />
            <Input
              label="Facebook"
              name="facebook_url"
              defaultValue={settings.facebook_url || ""}
              placeholder="https://facebook.com/yourpage"
            />
            <Input
              label="YouTube"
              name="youtube_url"
              defaultValue={settings.youtube_url || ""}
              placeholder="https://youtube.com/@yourchannel"
            />
          </div>
        </Card>

        <Card>
          <h3 className="font-semibold mb-4">Client Portals</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Offline save button label"
              name="portal_install_label"
              defaultValue={settings.portal_install_label || "Save this trip to your phone"}
              helperText="Shown on client portals on the button that saves the trip to their phone."
            />
          </div>
        </Card>

        <Button type="submit">Save Settings</Button>
      </form>

      <Card>
        <h3 className="font-semibold mb-4">Maintenance</h3>
        <p className="text-sm text-gray-500 mb-4">
          Background tools and cleanup utilities. These run periodically or on-demand.
        </p>
        <div className="space-y-2">
          <Link
            href="/admin/suggestions/stale-entities"
            className="block px-3 py-2 rounded border border-gray-200 hover:border-primary hover:bg-primary/5"
          >
            <p className="font-medium text-sm">Stale entities</p>
            <p className="text-xs text-gray-500">
              Entities used once and untouched for 90+ days. Safe to prune.
            </p>
          </Link>
          <Link
            href="/admin/settings/email"
            className="block px-3 py-2 rounded border border-gray-200 hover:border-primary hover:bg-primary/5"
          >
            <p className="font-medium text-sm">Email queue</p>
            <p className="text-xs text-gray-500">
              Magic links and notifications waiting to send, plus any that failed and need a retry.
            </p>
          </Link>
        </div>
      </Card>

      <Card>
        <h3 className="font-semibold mb-4">Certifications</h3>
        
        <form action={addCertificationAction} className="flex gap-3 mb-4">
          <Input name="title" placeholder="Certification Title" required />
          <Input name="organization" placeholder="Organization" />
          <Input name="yearEarned" placeholder="Year" />
          <Button type="submit">Add</Button>
        </form>

        {certs.length > 0 ? (
          <Table
            columns={[
              { header: "Title", accessor: (cert: any) => cert.title },
              { header: "Organization", accessor: (cert: any) => cert.organization || "—" },
              { header: "Year", accessor: (cert: any) => cert.yearEarned || "—" },
              {
                header: "Actions",
                accessor: (cert: any) => (
                  <form action={deleteCertificationAction}>
                    <input type="hidden" name="id" value={cert.id} />
                    <Button variant="danger" size="sm" type="submit">Delete</Button>
                  </form>
                ),
              },
            ]}
            data={certs}
            keyExtractor={(cert) => cert.id}
            emptyMessage="No certifications added."
          />
        ) : (
          <p className="text-gray-500 text-sm">No certifications yet.</p>
        )}
      </Card>
    </div>
  );
}
