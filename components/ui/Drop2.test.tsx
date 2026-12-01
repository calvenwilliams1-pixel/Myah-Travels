// EmptyState + Skeleton (UI round 2 Drop 2, 2026-12-01): the
// circle template and the delayed-loading skeletons.

import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import { Users } from "lucide-react";
import { EmptyState } from "./EmptyState";
import { Skeleton, SkeletonList, SkeletonGrid } from "./Skeleton";
import { useDelayedLoading } from "@/lib/client/use-delayed-loading";

describe("EmptyState", () => {
  it("renders title and body inside the circle template", () => {
    const { container } = render(
      <EmptyState icon={Users} title="No travellers yet" body="Add the first one." />
    );
    expect(screen.getByText("No travellers yet")).toBeTruthy();
    expect(screen.getByText("Add the first one.")).toBeTruthy();
    // 96px circle at default size
    expect(container.querySelector(".h-24.w-24")).toBeTruthy();
  });

  it("sm size uses the 56px circle", () => {
    const { container } = render(
      <EmptyState icon={Users} title="No stays yet" size="sm" />
    );
    expect(container.querySelector(".h-14.w-14")).toBeTruthy();
    expect(container.querySelector(".h-24.w-24")).toBeFalsy();
  });

  it("renders the action when given", () => {
    render(
      <EmptyState
        icon={Users}
        title="No photos match"
        action={<button type="button">Clear search</button>}
      />
    );
    expect(screen.getByRole("button", { name: "Clear search" })).toBeTruthy();
  });
});

describe("Skeleton", () => {
  it("SkeletonList announces loading and renders rows", () => {
    const { container } = render(<SkeletonList rows={2} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(container.querySelectorAll(".min-h-\\[72px\\]").length).toBe(2);
  });

  it("SkeletonGrid renders square tiles", () => {
    const { container } = render(<SkeletonGrid tiles={3} />);
    expect(container.querySelectorAll(".aspect-square").length).toBe(3);
  });

  it("Skeleton block pulses", () => {
    const { container } = render(<Skeleton className="h-4 w-20" />);
    expect(container.querySelector(".animate-skeleton")).toBeTruthy();
  });
});

describe("useDelayedLoading", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays false for fast loads, turns true after 250ms", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDelayedLoading(true));
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);
  });

  it("turns false immediately when loading ends", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ active }: { active: boolean }) => useDelayedLoading(active),
      { initialProps: { active: true } }
    );
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current).toBe(true);
    rerender({ active: false });
    expect(result.current).toBe(false);
  });
});
