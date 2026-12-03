"use client";

import React, { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { Check, Users } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Table } from "@/components/ui/Table";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import BanMemberButton from "@/app/admin/(dashboard)/portals/BanMemberButton";

export interface MemberRow {
  id: number;
  name: string | null;
  email: string;
  status: string;
  banReason: string | null;
  personId: number | null;
  link: {
    lastSentAt: string | null;
    openedAt: string | null;
    expiresAt: string | null;
    hasLink: boolean;
  } | null;
  views: {
    lastVisitedAt: string | null;
    documentsOpened: number;
    documentsTotal: number;
    itineraryUpdatedSinceView: boolean;
    offlineReadyAt: string | null;
  } | null;
}

interface MembersManagerProps {
  portalId: number;
  members: MemberRow[];
  sendSelectedAction: (formData: FormData) => void | Promise<void>;
  sendAllAction: (formData: FormData) => void | Promise<void>;
  removeAction: (formData: FormData) => void | Promise<void>;
  unbanAction: (formData: FormData) => void | Promise<void>;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-CA", {
    month: "short",
    day: "numeric",
    timeZone: "America/Toronto",
  });
}

function LinkStatus({ member }: { member: MemberRow }) {
  if (member.status === "banned") {
    return (
      <span
        title={member.banReason ? `Reason: ${member.banReason}` : undefined}
        className="text-xs px-2 py-1 rounded bg-red-100 text-red-700 whitespace-nowrap"
      >
        Banned
      </span>
    );
  }
  const expired =
    member.link?.expiresAt != null &&
    new Date(member.link.expiresAt).getTime() < Date.now();
  if (expired) {
    return (
      <span className="inline-flex flex-col">
        <span className="text-xs px-2 py-1 rounded bg-amber-100 text-amber-800 whitespace-nowrap w-fit">
          Link expired
        </span>
        <span className="text-xs text-gray-500 mt-1">send a new one</span>
      </span>
    );
  }
  if (member.link?.openedAt) {
    return (
      <span className="inline-flex flex-col">
        <span className="text-xs px-2 py-1 rounded bg-green-100 text-green-700 whitespace-nowrap w-fit">
          Opened
        </span>
        <span className="text-xs text-gray-500 mt-1">{fmtDate(member.link.openedAt)}</span>
      </span>
    );
  }
  if (member.link?.hasLink) {
    return (
      <span className="inline-flex flex-col">
        <span className="text-xs px-2 py-1 rounded bg-gray-100 text-gray-600 whitespace-nowrap w-fit">
          Sent
        </span>
        <span className="text-xs text-gray-500 mt-1">
          {fmtDate(member.link.lastSentAt)} · not opened yet
        </span>
      </span>
    );
  }
  return (
    <span className="text-xs px-2 py-1 rounded bg-amber-100 text-amber-800 whitespace-nowrap">
      Not sent yet
    </span>
  );
}

/**
 * Quiet read-tracking summary: dates and counts, no red states.
 * Renders nothing until the member has actually visited, so an
 * unopened portal looks exactly like it did before tracking.
 * The offline-ready line is independent of the visit gate: a
 * device can report its cache complete before any view row
 * lands, and that state is worth showing on its own.
 */
function ViewSummary({ member }: { member: MemberRow }) {
  const v = member.views;
  if (
    !v ||
    (!v.lastVisitedAt &&
      v.documentsOpened === 0 &&
      !v.itineraryUpdatedSinceView &&
      !v.offlineReadyAt)
  ) {
    return null;
  }
  return (
    <span className="inline-flex flex-col text-xs text-gray-500">
      {v.lastVisitedAt && <span>Last visited {fmtDate(v.lastVisitedAt)}</span>}
      {v.offlineReadyAt && (
        <span>
          Offline ready <Icon icon={Check} size={12} className="inline" /> ·{" "}
          {fmtDate(v.offlineReadyAt)}
        </span>
      )}
      {v.documentsTotal > 0 && (
        <span>
          Opened {v.documentsOpened} of {v.documentsTotal}{" "}
          {v.documentsTotal === 1 ? "document" : "documents"}
        </span>
      )}
      {v.itineraryUpdatedSinceView && (
        <span>Itinerary updated since they last looked</span>
      )}
    </span>
  );
}

function MemberCheckbox({
  member,
  checked,
  onToggle,
}: {
  member: MemberRow;
  checked: boolean;
  onToggle: (id: number, checked: boolean) => void;
}) {
  return (
    <label className="inline-flex items-center justify-center p-2 -m-2 cursor-pointer">
      <input
        type="checkbox"
        name="memberIds"
        value={member.id}
        form="send-selected-form"
        autoComplete="off"
        aria-label={`Select ${member.name || member.email}`}
        disabled={member.status === "banned"}
        checked={checked}
        onChange={(e) => onToggle(member.id, e.target.checked)}
        className="h-4 w-4 rounded border-gray-300 accent-[var(--color-primary)] disabled:opacity-40"
      />
    </label>
  );
}

function MemberActions({
  member,
  portalId,
  removeAction,
  unbanAction,
}: {
  member: MemberRow;
  portalId: number;
  removeAction: (formData: FormData) => void | Promise<void>;
  unbanAction: (formData: FormData) => void | Promise<void>;
}) {
  const banned = member.status === "banned";
  return (
    <div className="flex gap-2">
      {banned ? (
        <div className="flex flex-col gap-1">
          <form action={unbanAction}>
            <input type="hidden" name="portalId" value={portalId} />
            <input type="hidden" name="memberId" value={member.id} />
            <Button variant="secondary" size="sm" type="submit">Unban</Button>
          </form>
          <span className="text-xs text-gray-500">They'll get a new sign-in link</span>
        </div>
      ) : (
        <BanMemberButton portalId={portalId} memberId={member.id} />
      )}
      <form action={removeAction}>
        <input type="hidden" name="portalId" value={portalId} />
        <input type="hidden" name="memberId" value={member.id} />
        <Button variant="danger" size="sm" type="submit">Remove</Button>
      </form>
    </div>
  );
}

function MemberName({ member }: { member: MemberRow }) {
  if (member.personId) {
    return (
      <a
        href={`/admin/clients/people/${member.personId}`}
        className="hover:text-primary hover:underline"
        title="Open client page"
      >
        {member.name || "—"}
      </a>
    );
  }
  return <>{member.name || "—"}</>;
}

function SendSelectedButton({ count }: { count: number }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={count === 0 || pending}>
      {pending ? "Sending…" : count > 0 ? `Send to selected (${count})` : "Send to selected"}
    </Button>
  );
}

export default function MembersManager({
  portalId,
  members,
  sendSelectedAction,
  sendAllAction,
  removeAction,
  unbanAction,
}: MembersManagerProps) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showEveryone, setShowEveryone] = useState(false);

  const selectable = useMemo(
    () => members.filter((m) => m.status !== "banned"),
    [members]
  );
  const allSelected =
    selectable.length > 0 && selectable.every((m) => selected.has(m.id));

  const everyoneNames = useMemo(() => {
    const names = selectable.map((m) => m.name?.trim() || m.email);
    if (names.length <= 8) return names.join(", ");
    return `${names.slice(0, 8).join(", ")} and ${names.length - 8} more`;
  }, [selectable]);

  function toggle(id: number, checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelected(checked ? new Set(selectable.map((m) => m.id)) : new Set());
  }

  return (
    <div>
      {/* Phone view: one card per member, no sideways scroll. The
          checkboxes carry the same form association as the table's,
          and the send action dedupes ids, so having both in the
          DOM is harmless. */}
      <div className="sm:hidden">
        {members.length === 0 ? (
          <EmptyState size="sm" icon={Users} tone="emerald" title="No members yet" body="Add the first one." />
        ) : (
          <>
            <label className="flex items-center gap-2 text-sm text-gray-700 pb-3 cursor-pointer">
              <input
                type="checkbox"
                aria-label="Select all members"
                autoComplete="off"
                ref={(el) => {
                  if (el) el.indeterminate = selected.size > 0 && !allSelected;
                }}
                checked={allSelected}
                onChange={(e) => toggleAll(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 accent-[var(--color-primary)]"
              />
              Select all
            </label>
            <div className="space-y-3">
              {members.map((m) => (
                <div key={m.id} className="border border-gray-200 rounded-lg bg-white p-3">
                  <div className="flex items-start gap-3">
                    <div className="pt-0.5">
                      <MemberCheckbox
                        member={m}
                        checked={selected.has(m.id)}
                        onToggle={toggle}
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium text-gray-900">
                          <MemberName member={m} />
                        </span>
                        <LinkStatus member={m} />
                      </div>
                      <p className="text-sm text-gray-600 break-all mt-0.5">{m.email}</p>
                      <div className="mt-1">
                        <ViewSummary member={m} />
                      </div>
                      <div className="mt-3">
                        <MemberActions
                          member={m}
                          portalId={portalId}
                          removeAction={removeAction}
                          unbanAction={unbanAction}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="hidden sm:block">
      <Table
        columns={[
          {
            header: (
              <input
                type="checkbox"
                aria-label="Select all members"
                autoComplete="off"
                ref={(el) => {
                  if (el) el.indeterminate = selected.size > 0 && !allSelected;
                }}
                checked={allSelected}
                onChange={(e) => toggleAll(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 accent-[var(--color-primary)]"
              />
            ),
            accessor: (m: MemberRow) => (
              <MemberCheckbox
                member={m}
                checked={selected.has(m.id)}
                onToggle={toggle}
              />
            ),
          },
          {
            header: "Name",
            accessor: (m: MemberRow) => <MemberName member={m} />,
          },
          { header: "Email", accessor: (m: MemberRow) => m.email },
          {
            header: "Link",
            accessor: (m: MemberRow) => <LinkStatus member={m} />,
          },
          {
            header: "Visits",
            accessor: (m: MemberRow) => <ViewSummary member={m} />,
          },
          {
            header: "Actions",
            accessor: (m: MemberRow) => (
              <MemberActions
                member={m}
                portalId={portalId}
                removeAction={removeAction}
                unbanAction={unbanAction}
              />
            ),
          },
        ]}
        data={members}
        keyExtractor={(m) => m.id}
        emptyMessage="No members yet."
        emptyState={
          <EmptyState size="sm" icon={Users} tone="emerald" title="No members yet" body="Add the first one." />
        }
      />
      </div>

      {members.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 mt-4">
          <form id="send-selected-form" action={sendSelectedAction}>
            <input type="hidden" name="portalId" value={portalId} />
            <SendSelectedButton count={selected.size} />
          </form>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setShowEveryone(true)}
          >
            Send to everyone
          </Button>
          <p className="text-xs text-gray-500">
            Tick members to send only to them. A new link replaces that
            member&apos;s old one, and their old link stops working.
          </p>
        </div>
      )}

      {showEveryone && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="send-everyone-title"
          onClick={() => setShowEveryone(false)}
        >
          <div
            className="bg-white rounded-xl shadow-xl max-w-sm w-full p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 id="send-everyone-title" className="font-semibold text-base mb-2">
              Send a new link to everyone?
            </h4>
            <p className="text-sm text-gray-600 mb-1">
              {selectable.length}{" "}
              {selectable.length === 1 ? "member" : "members"} will get a new
              link by email:
            </p>
            <p className="text-sm text-gray-800 mb-3">{everyoneNames}</p>
            <p className="text-sm text-gray-600 mb-4">
              Their old links will stop working.
            </p>
            <div className="flex gap-3 justify-end">
              <Button
                type="button"
                variant="ghost"
                autoFocus
                onClick={() => setShowEveryone(false)}
              >
                Cancel
              </Button>
              <form action={sendAllAction}>
                <input type="hidden" name="portalId" value={portalId} />
                <Button type="submit">Send to everyone</Button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
