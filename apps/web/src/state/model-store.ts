import { createContext, createElement, type ReactNode, useContext } from "react";
import { createStore, type StoreApi, useStore } from "zustand";
import type {
  BlockKind,
  Footprint,
  ModelDocument,
  ObjectId,
  PortId,
  ProjectSummary,
  XY,
} from "../data/types.ts";
import type { BlockClipboard } from "./clipboard.ts";
import * as ops from "./document-ops.ts";
import {
  beginGesture,
  cancelGesture,
  canRedo,
  canUndo,
  commit,
  createHistory,
  endGesture,
  type History,
  redo,
  transient,
  undo,
} from "./history.ts";

export interface ModelState {
  project: ProjectSummary;
  history: History<ModelDocument>;
  /** Document as of the last save, to show the unsaved marker. */
  savedDocument: ModelDocument;

  addBlock(kind: BlockKind, at: XY): ObjectId;
  deleteObjects(ids: readonly string[]): void;
  duplicate(ids: readonly string[]): ObjectId[];
  /** Adds copies of the clipboard's blocks in one undo step; returns the new ids. */
  paste(clip: BlockClipboard): ObjectId[];
  rename(id: string, name: string): void;
  update: <K extends BlockKind>(
    id: string,
    kind: K,
    label: string,
    fn: Parameters<typeof ops.updateBlock<K>>[3],
  ) => void;
  connect(from: string, port: PortId, to: string): ops.ConnectResult;
  beginGesture(): void;
  moveDiagramTransient(positions: Readonly<Record<string, XY>>): void;
  moveFootprintTransient(id: string, at: XY): void;
  endGesture(label: string): void;
  /** Ends a gesture without recording it: the document returns to where the gesture began. */
  cancelGesture(): void;
  /** Moves footprints to final floor positions in one undo step (end of a drag). */
  moveFootprints(moves: Readonly<Record<string, XY>>, label: string): void;
  /** Adds a block and puts its footprint at `floorAt`, in one undo step. */
  placeBlock(kind: BlockKind, floorAt: XY): ObjectId;
  /** Sets one footprint's position, size and rotation in one undo step (end of a handle drag). */
  setFootprint(id: string, footprint: Footprint, label: string): void;
  /** Replaces the whole model as one undoable edit (opening a sample into an empty model). */
  replaceDocument(document: ModelDocument, label: string): void;
  undo(): void;
  redo(): void;
  markSaved(revision: number): void;
  /**
   * Shows a model someone else changed (an agent, another tool): it replaces the
   * document and starts a fresh undo history, so undo can never silently revert
   * their change. Unsaved stays as it was, since the file on disk did not change.
   */
  adopt(project: ProjectSummary, document: ModelDocument): void;
}

export function createModelStore(init: {
  project: ProjectSummary;
  document: ModelDocument;
}): StoreApi<ModelState> {
  return createStore<ModelState>()((set, get) => {
    const apply = (label: string, fn: (doc: ModelDocument) => ModelDocument) => {
      const h = get().history;
      const next = fn(h.present);
      if (next !== h.present) set({ history: commit(h, next, label) });
    };
    return {
      project: init.project,
      history: createHistory(init.document),
      savedDocument: init.document,

      addBlock(kind, at) {
        const { doc, id } = ops.addBlock(get().history.present, kind, at);
        set({ history: commit(get().history, doc, `Add ${kind}`) });
        return id;
      },
      deleteObjects(ids) {
        apply(ids.length > 1 ? `Delete ${ids.length} objects` : "Delete", (d) =>
          ops.deleteObjects(d, ids),
        );
      },
      duplicate(ids) {
        const { doc, ids: created } = ops.duplicateObjects(get().history.present, ids);
        if (created.length) set({ history: commit(get().history, doc, "Duplicate") });
        return created;
      },
      paste(clip) {
        const { doc, ids: created } = ops.copyBlocks(get().history.present, clip.source, clip.ids);
        if (created.length) set({ history: commit(get().history, doc, "Paste") });
        return created;
      },
      rename(id, name) {
        apply("Rename", (d) => ops.renameBlock(d, id, name));
      },
      update(id, kind, label, fn) {
        apply(label, (d) => ops.updateBlock(d, id, kind, fn));
      },
      connect(from, port, to) {
        const result = ops.connect(get().history.present, from, port, to);
        if (result.ok) set({ history: commit(get().history, result.doc, "Connect") });
        return result;
      },
      beginGesture() {
        set({ history: beginGesture(get().history) });
      },
      moveDiagramTransient(positions) {
        const h = get().history;
        set({ history: transient(h, ops.moveDiagram(h.present, positions)) });
      },
      moveFootprintTransient(id, at) {
        const h = get().history;
        set({ history: transient(h, ops.moveFootprint(h.present, id, at)) });
      },
      endGesture(label) {
        set({ history: endGesture(get().history, label) });
      },
      cancelGesture() {
        set({ history: cancelGesture(get().history) });
      },
      moveFootprints(moves, label) {
        apply(label, (d) =>
          Object.entries(moves).reduce((acc, [id, at]) => ops.moveFootprint(acc, id, at), d),
        );
      },
      placeBlock(kind, floorAt) {
        const before = get().history.present;
        const diagramAt = {
          x: Math.max(0, ...Object.values(before.diagram).map((p) => p.x)) + 224,
          y: Math.min(...Object.values(before.diagram).map((p) => p.y), 160),
        };
        const added = ops.addBlock(before, kind, diagramAt);
        const doc = ops.moveFootprint(added.doc, added.id, floorAt);
        set({ history: commit(get().history, doc, `Add ${kind}`) });
        return added.id;
      },
      setFootprint(id, footprint, label) {
        apply(label, (d) => ops.setFootprint(d, id, footprint));
      },
      replaceDocument(document, label) {
        apply(label, () => document);
      },
      undo() {
        set({ history: undo(get().history) });
      },
      redo() {
        set({ history: redo(get().history) });
      },
      markSaved(revision) {
        set({ savedDocument: get().history.present, project: { ...get().project, revision } });
      },
      adopt(project, document) {
        set({ project, history: createHistory(document) });
      },
    };
  });
}

const ModelContext = createContext<StoreApi<ModelState> | null>(null);

export function ModelStoreProvider({
  store,
  children,
}: {
  store: StoreApi<ModelState>;
  children: ReactNode;
}) {
  return createElement(ModelContext.Provider, { value: store }, children);
}

export function useModelStore(): StoreApi<ModelState> {
  const store = useContext(ModelContext);
  if (!store) throw new Error("useModelStore must be used inside <ModelStoreProvider>");
  return store;
}

export function useModel<T>(selector: (s: ModelState) => T): T {
  return useStore(useModelStore(), selector);
}

export const useDoc = () => useModel((s) => s.history.present);
export const useCanUndo = () => useModel((s) => canUndo(s.history));
export const useCanRedo = () => useModel((s) => canRedo(s.history));
export const useDirty = () => useModel((s) => s.history.present !== s.savedDocument);
