import type { Movement, SpaceMarkup, Table } from "@torvel/contracts";
import { createContext, createElement, type ReactNode, useContext } from "react";
import { createStore, type StoreApi, useStore } from "zustand";
import { fitFloor } from "../data/floor-extent.ts";
import { EDIT_ACCESS, type ProjectAccess } from "../data/source.ts";
import type {
  BlockKind,
  Footprint,
  ModelDocument,
  ObjectId,
  PortId,
  ProjectSummary,
  WorkSchedule,
  XY,
} from "../data/types.ts";
import type { BlockClipboard } from "./clipboard.ts";
import * as ops from "./document-ops.ts";
import {
  beginGesture,
  cancelGesture,
  canRedo,
  canUndo,
  commit as commitHistory,
  createHistory,
  endGesture,
  type History,
  redo,
  transient as transientHistory,
  undo,
} from "./history.ts";
import { nextSave, type SaveState } from "./save-state.ts";

// Every edit, live gesture steps included, goes through these: the floor grows under whatever
// is drawn or moved past its edge, whichever editor made the change.
const commit = (h: History<ModelDocument>, next: ModelDocument, label: string) =>
  commitHistory(h, fitFloor(next), label);
const transient = (h: History<ModelDocument>, next: ModelDocument) =>
  transientHistory(h, fitFloor(next));

export interface ModelState {
  project: ProjectSummary;
  /** Edit, or view: opened read-only, every edit affordance off (`editing` in commands.tsx). */
  readonly access: ProjectAccess;
  history: History<ModelDocument>;
  /** What the folder holds and what a save is writing (see save-state.ts). */
  save: SaveState;

  addBlock(kind: BlockKind, at: XY): ObjectId;
  deleteObjects(ids: readonly string[]): void;
  duplicate(ids: readonly string[]): ObjectId[];
  /** Adds copies of the clipboard's blocks in one undo step; returns the new ids. */
  paste(clip: BlockClipboard): ObjectId[];
  rename(id: string, name: string): void;
  /** Replaces the shift calendars in one undo step. */
  setSchedules(schedules: readonly WorkSchedule[], label: string): void;
  /** Adds a model table or replaces the one with its id, in one undo step. */
  setTable(table: Table, label: string): void;
  removeTable(id: string): void;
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
  /** Adds a block at `floorAt`, on `level` (left out: the ground floor). */
  placeBlock(kind: BlockKind, floorAt: XY, level?: string): ObjectId;
  /** Sets one footprint's position, size and rotation in one undo step (end of a handle drag). */
  setFootprint(id: string, footprint: Footprint, label: string): void;
  /** Sets several footprints at once in one undo step (a quarter turn of a selection). */
  setFootprints(footprints: Readonly<Record<string, Footprint>>, label: string): void;
  /** Replaces the whole model as one undoable edit (opening a sample into an empty model). */
  replaceDocument(document: ModelDocument, label: string): void;
  /** What the project draws for people and vehicles, replaced in one undo step. */
  setMovement(movement: Movement, label: string): void;
  /** The levels, networks, walls, areas and floor plans, replaced in one undo step. */
  setSpace(space: SpaceMarkup, label: string): void;
  /**
   * Records a step the server made outside the document (a dynamics edit) in the same undo
   * history: a copy of the document that names the step. Returns that copy, which undo and
   * redo recognise (workspace/server-undo.ts).
   */
  markServerStep(label: string): ModelDocument;
  undo(): void;
  redo(): void;
  /** Starts a save of the document on screen and returns it: pass it to `endSave`. */
  beginSave(): ModelDocument;
  /** Ends the save of `document`: only that document becomes saved, never later edits. */
  endSave(document: ModelDocument, outcome: { revision: number } | "failed"): void;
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
  /** Default edit; the workspace passes what the server reported. */
  access?: ProjectAccess;
  /** Starts unsaved (a recovery copy): no document on screen matches the folder yet. */
  unsaved?: boolean;
}): StoreApi<ModelState> {
  return createStore<ModelState>()((set, get) => {
    const apply = (label: string, fn: (doc: ModelDocument) => ModelDocument) => {
      const h = get().history;
      const next = fn(h.present);
      if (next !== h.present) set({ history: commit(h, next, label) });
    };
    return {
      project: init.project,
      access: init.access ?? EDIT_ACCESS,
      history: createHistory(fitFloor(init.document)),
      save: { kind: "idle", saved: init.unsaved ? null : init.document },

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
      setSchedules(schedules, label) {
        apply(label, (d) => ops.setSchedules(d, schedules));
      },
      setTable(table, label) {
        apply(label, (d) => ops.setTable(d, table));
      },
      removeTable(id) {
        apply("Delete table", (d) => ops.removeTable(d, id));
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
      placeBlock(kind, floorAt, level) {
        const before = get().history.present;
        const diagramAt = {
          x: Math.max(0, ...Object.values(before.diagram).map((p) => p.x)) + 224,
          y: Math.min(...Object.values(before.diagram).map((p) => p.y), 160),
        };
        const added = ops.addBlock(before, kind, diagramAt);
        const moved = ops.moveFootprint(added.doc, added.id, floorAt);
        const fp = moved.layout.footprints[added.id];
        const doc =
          level === undefined || !fp
            ? moved
            : {
                ...moved,
                layout: {
                  ...moved.layout,
                  footprints: { ...moved.layout.footprints, [added.id]: { ...fp, level } },
                },
              };
        set({ history: commit(get().history, doc, `Add ${kind}`) });
        return added.id;
      },
      setFootprint(id, footprint, label) {
        apply(label, (d) => ops.setFootprint(d, id, footprint));
      },
      setFootprints(footprints, label) {
        apply(label, (d) =>
          Object.entries(footprints).reduce((acc, [id, fp]) => ops.setFootprint(acc, id, fp), d),
        );
      },
      replaceDocument(document, label) {
        apply(label, () => document);
      },
      setMovement(movement, label) {
        apply(label, (d) => ({ ...d, movement }));
      },
      setSpace(space, label) {
        apply(label, (d) => ({ ...d, space }));
      },
      markServerStep(label) {
        const marker = { ...get().history.present };
        set({ history: commit(get().history, marker, label) });
        return marker;
      },
      undo() {
        set({ history: undo(get().history) });
      },
      redo() {
        set({ history: redo(get().history) });
      },
      beginSave() {
        const document = get().history.present;
        set({ save: nextSave(get().save, { type: "start", document }) });
        return document;
      },
      endSave(document, outcome) {
        if (outcome === "failed") {
          set({ save: nextSave(get().save, { type: "failed", document }) });
          return;
        }
        set({
          save: nextSave(get().save, { type: "done", document }),
          project: { ...get().project, revision: outcome.revision },
        });
      },
      adopt(project, document) {
        set({ project, history: createHistory(fitFloor(document)) });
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
export const useDirty = () => useModel((s) => s.history.present !== s.save.saved);
