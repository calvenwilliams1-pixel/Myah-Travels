"use client";

import React, { useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/Button";
import { Table } from "@/components/ui/Table";
import ConfirmSubmitButton from "@/components/ui/ConfirmSubmitButton";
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
    hasLink: boolean;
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

  const selectable = useMemo(
    () => members.filter((m) => m.status !== "banned"),
    [members]
  );
  const allSelected =
    selectable.length > 0 && selectable.every((m) => selected.has(m.id));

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
      <Table
        columns={[
          {
            header: (
              <input
                type="checkbox"
                aria-label="Select all members"
                checked={allSelected}
                onChange={(e) => toggleAll(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 accent-[var(--color-primary)]"
              />
            ),
            accessor: (m: MemberRow) => (
              <input
                type="checkbox"
                name="memberIds"
                value={m.id}
                form="send-selected-form"
                aria-label={`Select ${m.name || m.email}`}
                disabled={m.status === "banned"}
                checked={selected.has(m.id)}
                onChange={(e) => toggle(m.id, e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 accent-[var(--color-primary)] disabled:opacity-40"
              />
            ),
          },
          {
            header: "Name",
            accessor: (m: MemberRow) =>
              m.personId ? (
                <a
                  href={`/admin/clients/people/${m.personId}`}
                  className="hover:text-primary hover:underline"
                  title="Open client page"
                >
                  {m.name || "—"}
                </a>
              ) : (
                m.name || "—"
              ),
          },
          { header: "Email", accessor: (m: MemberRow) => m.email },
          {
            header: "Link",
            accessor: (m: MemberRow) => <LinkStatus member={m} />,
          },
          {
            header: "Actions",
            accessor: (m: MemberRow) => {
              const banned = m.status === "banned";
              return (
                <div className="flex gap-2">
                  {banned ? (
                    <form action={unbanAction}>
                      <input type="hidden" name="portalId" value={portalId} />
                      <input type="hidden" name="memberId" value={m.id} />
                      <Button variant="secondary" size="sm" type="submit">Unban</Button>
                    </form>
                  ) : (
                    <BanMemberButton portalId={portalId} memberId={m.id} />
                  )}
                  <form action={removeAction}>
                    <input type="hidden" name="portalId" value={portalId} />
                    <input type="hidden" name="memberId" value={m.id} />
                    <Button variant="danger" size="sm" type="submit">Remove</Button>
                  </form>
                </div>
              );
            },
          },
        ]}
        data={members}
        keyExtractor={(m) => m.id}
        emptyMessage="No members yet."
      />

      {members.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 mt-4">
          <form id="send-selected-form" action={sendSelectedAction}>
            <input type="hidden" name="portalId" value={portalId} />
            <SendSelectedButton count={selected.size} />
          </form>
          <form action={sendAllAction}>
            <input type="hidden" name="portalId" value={portalId} />
            <ConfirmSubmitButton
              confirmMessage={`Send a new link to all ${members.length} members? Their old links will stop working.`}
              className="inline-flex items-center justify-center font-medium rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed px-4 py-2 text-base bg-white text-[var(--color-primary)] border border-[var(--color-primary)] hover:bg-[var(--color-primary)] hover:text-white focus:ring-[var(--color-primary)]"
            >
              Send to everyone
            </ConfirmSubmitButton>
          </form>
          <p className="text-xs text-gray-500">
            Tick members to send only to them. Sending a new link replaces that
            member&apos;s old one.
          </p>
        </div>
      )}
    </div>
  );
}
