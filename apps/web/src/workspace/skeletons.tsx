import { cx } from "@torvel/ui";
import type { ReactNode } from "react";
import { t } from "../locales/t.ts";

/**
 * Loading placeholders for lazy tabs. Each mirrors the structure of the view it stands in for
 * (same container, header, sections and sizes), so the view replaces it without a layout jump.
 */

/** A static placeholder block: calm by default, so no pulse (docs/audits/inspo.md §1.0). */
export function Bone({ className }: { className?: string }) {
  return <div className={cx("rounded-control bg-surface-2", className)} />;
}

function Busy({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={className} aria-busy="true" aria-label={t("view.loading")} role="status">
      {children}
    </div>
  );
}

/** LayoutView: floor rectangle inside edge rulers, zoom controls bottom-left, legend top-right. */
export function LayoutSkeleton() {
  return (
    <Busy className="absolute inset-0 bg-bg">
      <div className="absolute inset-x-0 top-0 h-4.5 bg-bg" />
      <div className="absolute inset-y-0 left-0 w-7 bg-bg" />
      <Bone className="absolute inset-12 rounded-none bg-surface-1" />
      <Bone className="absolute top-7 right-3 h-6 w-72" />
      <Bone className="absolute bottom-3 left-10 h-8 w-40 rounded-panel" />
    </Busy>
  );
}

/** ThreeView: a full-bleed canvas with view controls top-left. */
export function ThreeSkeleton() {
  return (
    <Busy className="absolute inset-0 bg-bg">
      <Bone className="absolute top-3 left-3 h-7 w-48" />
    </Busy>
  );
}

function ViewHeader({ actions }: { actions: number }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="flex flex-col gap-2">
        <Bone className="h-6 w-48" />
        <Bone className="h-4 w-96" />
      </div>
      <div className="flex shrink-0 gap-2">
        {Array.from({ length: actions }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
          <Bone key={i} className="h-7 w-24" />
        ))}
      </div>
    </div>
  );
}

function TableBones({ rows }: { rows: number }) {
  return (
    <div className="overflow-hidden surface-card">
      <div className="flex h-8 items-center px-3 hairline-b">
        <Bone className="h-3 w-32" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
        <div key={i} className="flex h-8 items-center gap-6 px-3 hairline-b last:shadow-none">
          <Bone className="h-3 w-40" />
          <Bone className="h-3 w-24" />
          <Bone className="h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

/** ExperimentsView: header, settings card (two columns), scenario diff table, progress card. */
export function ExperimentsSkeleton() {
  return (
    <Busy className="mx-auto flex max-w-5xl flex-col gap-6 px-8 py-6">
      <ViewHeader actions={2} />
      <div className="grid grid-cols-2 gap-x-10 gap-y-3 surface-card p-4">
        <Bone className="col-span-2 h-4 w-32" />
        {Array.from({ length: 6 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
          <Bone key={i} className="h-7" />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <Bone className="h-4 w-40" />
        <TableBones rows={3} />
      </div>
      <div className="flex flex-col gap-2">
        <Bone className="h-4 w-32" />
        <Bone className="h-28 rounded-panel bg-surface-1" />
      </div>
    </Busy>
  );
}

/** ResultsView: the verdict heading with Export, then the body. */
export function ResultsSkeleton() {
  return (
    <Busy className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-6">
      <ViewHeader actions={1} />
      <ResultsBodySkeleton />
    </Busy>
  );
}

/**
 * The shape results take when they arrive: the KPI strip with its scenario picker, then the
 * Details disclosure, which opens collapsed.
 */
export function ResultsBodySkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <Bone className="h-4 w-56" />
          <Bone className="h-6 w-64" />
        </div>
        <Bone className="h-22 rounded-panel bg-surface-1" />
      </div>
      <Bone className="h-8 w-24" />
    </div>
  );
}

/** AgentFeed: rows of time, command and summary. */
export function AgentFeedSkeleton() {
  return (
    <Busy className="flex flex-col">
      {Array.from({ length: 3 }, (_, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: positional placeholders
          key={i}
          className="grid grid-cols-[--spacing(16)_1fr] gap-3 px-3 py-2 hairline-b"
        >
          <Bone className="h-3 w-10" />
          <div className="flex flex-col gap-1.5">
            <Bone className="h-3.5 w-48" />
            <Bone className="h-3 w-80" />
          </div>
        </div>
      ))}
    </Busy>
  );
}
