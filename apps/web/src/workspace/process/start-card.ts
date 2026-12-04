/**
 * Whether a project has ever held a block. The start card shows only until it has (Excalidraw's
 * welcome-screen rule: deleted elements count), so emptying a model never brings it back.
 * Remembered per project in browser storage; storage that is missing or throws counts as
 * "never", which at worst shows the card once more.
 */
export interface FlagStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const key = (project: string) => `torvel.hadBlocks:${project}`;

export function createBlockMemory(storage: () => FlagStorage | null) {
  return {
    hasHadBlocks(project: string): boolean {
      try {
        return storage()?.getItem(key(project)) === "1";
      } catch {
        return false;
      }
    },
    markHadBlocks(project: string): void {
      try {
        storage()?.setItem(key(project), "1");
      } catch {
        // Private mode or blocked storage: the card may show again next time, nothing breaks.
      }
    },
  };
}

export const blockMemory = createBlockMemory(() =>
  typeof localStorage === "undefined" ? null : localStorage,
);

/** The start card is for a model that is empty and has never had a block. */
export const showsStartCard = (blockCount: number, hadBlocks: boolean): boolean =>
  blockCount === 0 && !hadBlocks;
