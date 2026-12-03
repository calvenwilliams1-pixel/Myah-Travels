import React from "react";
import Link from "next/link";
import { Inbox, Search } from "lucide-react";
import { getClients } from "@/lib/clients";
import { requireAuth } from "@/lib/auth";
import { Table } from "@/components/ui/Table";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import ClientsPeopleList from "@/components/admin/clients/ClientsPeopleList";

export const dynamic = "force-dynamic";

export default async function ClientsPage({
  searchParams,
}: {
  searchParams?: { sort?: string; search?: string; tab?: string };
}) {
  await requireAuth();

  const clients = await getClients({
    search: searchParams?.search,
  });

  const activeTab = searchParams?.tab === "people" ? "people" : "inquiries";

  if (activeTab === "people") {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex gap-4">
            <a
              href="/admin/clients"
              className="text-sm text-gray-500 hover:text-primary font-medium pb-1"
            >
              Inquiries
            </a>
            <a
              href="/admin/clients?tab=people"
              className="text-sm text-primary font-medium border-b-2 border-primary pb-1"
            >
              Clients
            </a>
          </div>
        </div>
        <p className="text-sm text-gray-500">
          Client records persist across portals. Notes and trip history live here.
        </p>
        <ClientsPeopleList />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex gap-4">
          <a
            href="/admin/clients"
            className="text-sm text-primary font-medium border-b-2 border-primary pb-1"
          >
            Inquiries
          </a>
          <a
            href="/admin/clients?tab=people"
            className="text-sm text-gray-500 hover:text-primary font-medium pb-1"
          >
            Clients
          </a>
        </div>
        <h2 className="sr-only">Client Inquiries</h2>
        <div className="flex gap-3 items-center">
          <a href="/api/clients/export">
            <Button variant="ghost">Export CSV</Button>
          </a>
          <span className="text-sm text-gray-500">{clients.length} total</span>
        </div>
      </div>

      <form className="flex gap-3">
        <input
          type="text"
          name="search"
          placeholder="Search by name, email, or destination..."
          defaultValue={searchParams?.search || ""}
          className="flex-1 min-w-0 px-3 py-2 border border-gray-300 rounded-lg"
        />
        <button type="submit" className="shrink-0 px-4 py-2 bg-primary text-white rounded-lg">
          Search
        </button>
      </form>

      <Card padding="none">
        <Table
          columns={[
            {
              header: "Name",
              accessor: (client: any) => (
                <Link href={`/admin/clients/${client.id}`} className="font-medium hover:text-primary">
                  {client.fullName}
                </Link>
              ),
            },
            {
              header: "Contact",
              accessor: (client: any) => client.email || client.phone || "—",
            },
            {
              header: "Destination",
              accessor: (client: any) => client.destination || "—",
            },
            {
              header: "Status",
              accessor: (client: any) => (
                <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                  client.status === "new" ? "bg-blue-100 text-blue-800" :
                  client.status === "contacted" ? "bg-amber-100 text-amber-800" :
                  client.status === "booked" ? "bg-success/10 text-success" :
                  "bg-gray-100 text-gray-600"
                }`}>
                  {client.status}
                </span>
              ),
            },
            {
              header: "Received",
              accessor: (client: any) =>
                client.createdAt ? new Date(client.createdAt).toLocaleDateString() : "Not available",
            },
          ]}
          data={clients}
          keyExtractor={(client) => client.id}
          emptyMessage="No inquiries yet."
          emptyState={
            searchParams?.search?.trim() ? (
              <EmptyState icon={Search} title="Nothing matches that search." />
            ) : (
              <EmptyState
                icon={Inbox}
                title="No inquiries yet."
                body="When someone fills in the contact form, they'll appear here — and you'll get an email too."
              />
            )
          }
        />
      </Card>
    </div>
  );
}
