import type { ReactElement, SVGProps } from "react";
import type { BlockKind } from "../data/types.ts";

/**
 * Original 20×20 line icons for flowchart blocks (1.5 stroke, round joins).
 * Drawn for Unbuilt; not derived from any other product's artwork.
 */
const paths: Record<BlockKind, ReactElement> = {
  source: (
    <>
      <circle cx="6" cy="10" r="3" />
      <path d="M11.5 10H17M14.5 7.5 17 10l-2.5 2.5" />
    </>
  ),
  sink: (
    <>
      <path d="M3 10h8.5M9 7.5l2.5 2.5L9 12.5" />
      <path d="M14.5 5v10M14.5 5H17M14.5 15H17" />
    </>
  ),
  queue: (
    <>
      <rect x="2.75" y="7" width="3.5" height="6" rx="0.75" />
      <rect x="8.25" y="7" width="3.5" height="6" rx="0.75" />
      <path d="M13.75 10H17.5M15.5 8l2 2-2 2" />
    </>
  ),
  delay: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 6.5V10l2.5 1.5" />
    </>
  ),
  processor: (
    <>
      <rect x="5" y="5" width="10" height="10" rx="1.5" />
      <circle cx="10" cy="10" r="2" />
      <path d="M2 10h3M15 10h3" />
    </>
  ),
  resourcePool: (
    <>
      <circle cx="7" cy="7" r="2" />
      <circle cx="13" cy="7" r="2" />
      <path d="M3.5 15c0-2 1.5-3.5 3.5-3.5s3.5 1.5 3.5 3.5M9.5 15c0-2 1.5-3.5 3.5-3.5s3.5 1.5 3.5 3.5" />
    </>
  ),
  router: (
    <>
      <path d="M2.5 10H7l3-3.5h7M7 10l3 3.5h7" />
      <path d="M15 4.5l2 2-2 2M15 11.5l2 2-2 2" />
    </>
  ),
  batch: (
    <>
      <path d="M2.5 5.5 8 9M2.5 10H8M2.5 14.5 8 11" />
      <rect x="10" y="6.5" width="7" height="7" rx="1.25" />
    </>
  ),
  split: (
    <>
      <rect x="3" y="6.5" width="7" height="7" rx="1.25" />
      <path d="M12 9l5.5-3.5M12 10h5.5M12 11l5.5 3.5" />
    </>
  ),
  transportLink: (
    <>
      <path d="M4.5 15C9 15 8 5 15.5 5" strokeDasharray="2 2.25" />
      <circle cx="4" cy="15" r="1.5" />
      <path d="M13.5 3l2.25 2-2.25 2" />
    </>
  ),
  storage: (
    <>
      <rect x="3" y="3.5" width="14" height="13" rx="1" />
      <path d="M3 8h14M3 12.5h14M10 3.5v13" />
    </>
  ),
};

export function BlockIcon({ kind, ...props }: { kind: BlockKind } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      {paths[kind]}
    </svg>
  );
}
