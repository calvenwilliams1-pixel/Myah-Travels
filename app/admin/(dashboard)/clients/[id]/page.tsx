import React from "react";
import Link from "next/link";
import { getClientById, getClientAttachments } from "@/lib/clients";
import { requireAuth } from "@/lib/auth";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { updateClientAction, deleteClientAction, anonymizeClientAction, startTripAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { error?: string };
}) {
  await requireAuth();

  const client = await getClientById(Number(params.id));
  const attachments = await getClientAttachments(Number(params.id));

  if (!client) {
    return <div>Client not found</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-2xl font-semibold break-words">{client.fullName}</h2>
          <p className="text-sm text-gray-500">
            Received: {client.createdAt ? new Date(client.createdAt).toLocaleDateString() : "Not available"}
          </p>
        </div>
        <Link href="/admin/clients">
          <Button variant="ghost">Back</Button>
        </Link>
      </div>

      {searchParams?.error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {searchParams.error}
        </p>
      )}

      {client.status !== "booked" && client.status !== "archived" && (
        <Card>
          <h3 className="font-semibold mb-2">Start their trip</h3>
          <p className="mb-3 text-sm text-gray-600">
            Creates the trip portal, adds {client.fullName} as a traveller, and marks this
            inquiry booked. Dates stay blank for you to set on the trip.
          </p>
          <form action={startTripAction}>
            <input type="hidden" name="id" value={client.id} />
            <Button type="submit">Start a trip from this inquiry</Button>
          </form>
        </Card>
      )}

      <Card>
        <h3 className="font-semibold mb-4">Contact Information</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <p className="min-w-0 break-all"><strong>Email:</strong> {client.email || "—"}</p>
          <p className="min-w-0 break-words"><strong>Phone:</strong> {client.phone || "—"}</p>
          <p className="min-w-0 break-words"><strong>How Found:</strong> {client.howFound || "—"}</p>
          <p className="min-w-0 break-words"><strong>Best Time:</strong> {client.bestTimeToContact || "—"}</p>
          <p className="min-w-0 break-words"><strong>Consent:</strong> {client.consentToContact ? "Yes" : "No"}</p>
          <p className="min-w-0 break-words"><strong>Status:</strong> {client.status}</p>
        </div>
      </Card>

      <Card>
        <h3 className="font-semibold mb-4">Trip Details</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <p className="min-w-0 break-words"><strong>Destination:</strong> {client.destination || "—"}</p>
          <p className="min-w-0 break-words"><strong>Duration:</strong> {client.tripDurationDays ? `${client.tripDurationDays} days` : "—"}</p>
          <p className="min-w-0 break-words"><strong>Departure:</strong> {client.departureMonthYear || "—"}</p>
          <p className="min-w-0 break-words"><strong>Return:</strong> {client.returnMonthYear || "—"}</p>
        </div>
        {client.customStatement && (
          <div className="mt-4">
            <strong>Statement:</strong>
            <p className="mt-1 text-gray-700 break-words [overflow-wrap:anywhere]">{client.customStatement}</p>
          </div>
        )}
      </Card>

      {client.notes && (
        <Card>
          <h3 className="font-semibold mb-2">Notes</h3>
          <p className="text-gray-700 break-words [overflow-wrap:anywhere]">{client.notes}</p>
        </Card>
      )}

      {attachments.length > 0 && (
        <Card>
          <h3 className="font-semibold mb-4">Attachments ({attachments.length})</h3>
          <ul className="space-y-2">
            {attachments.map((att) => (
              <li key={att.id}>
                <a href={`/api/uploads/${att.filePath}`} className="text-primary hover:underline break-all">
                  📄 {att.fileName}
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <h3 className="font-semibold mb-4">Update</h3>
        <form action={updateClientAction} className="space-y-4">
          <input type="hidden" name="id" value={client.id} />
          
          <label className="block text-sm font-medium text-gray-700">
            Status
            <select
              name="status"
              defaultValue={client.status ?? "new"}
              className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg"
            >
              <option value="new">New</option>
              <option value="contacted">Contacted</option>
              <option value="booked">Booked</option>
              <option value="archived">Archived</option>
            </select>
          </label>

          <label className="block text-sm font-medium text-gray-700">
            Notes
            <textarea
              name="notes"
              rows={4}
              defaultValue={client.notes || ""}
              className="mt-1 w-full px-3 py-2 border border-gray-300 rounded-lg"
            />
          </label>

          <Button type="submit">Update Client</Button>
        </form>
      </Card>

      <div className="flex gap-3">
        <form action={anonymizeClientAction}>
          <input type="hidden" name="id" value={client.id} />
          <Button type="submit" variant="ghost">
            Anonymize
          </Button>
        </form>

        <form action={deleteClientAction}>
          <input type="hidden" name="id" value={client.id} />
          <Button type="submit" variant="danger">
            Delete
          </Button>
        </form>
      </div>
    </div>
  );
}
