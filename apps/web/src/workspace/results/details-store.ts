import { create } from "zustand";
import { persist } from "zustand/middleware";

/** Whether the Results "Details" section (KPI table and charts) is open; a per-user preference. */
export const useResultsDetails = create<{ open: boolean; setOpen(open: boolean): void }>()(
  persist((set) => ({ open: false, setOpen: (open) => set({ open }) }), {
    name: "torvel.results.details",
    version: 1,
  }),
);
