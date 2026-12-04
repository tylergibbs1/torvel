import {
  canonicalJson,
  Layout,
  markupEntries,
  markupEntryId,
  Project,
  TorvelError,
  withMarkup,
} from "@torvel/contracts";
import { DynamicsDocument } from "@torvel/hybrid";
import type { ProjectFiles } from "@torvel/persistence";
import type { DiffEntry, SemanticDiff } from "./diff.ts";

type Side = "before" | "after";

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** Replaces, inserts or (for `undefined`) removes the item with `id` in a keyed list. */
function put<T extends { id: string }>(items: readonly T[], id: string, value: unknown): T[] {
  const rest = items.filter((x) => x.id !== id);
  if (value === undefined) return rest;
  const at = items.findIndex((x) => x.id === id);
  const next = value as T;
  if (at < 0) return [...rest, next];
  return [...items.slice(0, at), next, ...items.slice(at + 1)];
}

/** The value an entry's item has in `files`, in the shape `diffProjects` records. */
function current(files: ProjectFiles, e: DiffEntry): unknown {
  const p = files.project;
  const find = <T extends { id: string }>(xs: readonly T[]) => xs.find((x) => x.id === e.id);
  switch (e.collection) {
    case "project":
      return (p as unknown as Record<string, unknown>)[e.id];
    case "entityTypes":
      return find(p.model.entityTypes);
    case "objects":
      return find(p.model.objects);
    case "connections":
      return find(p.model.connections);
    case "schedules":
      return find(p.model.schedules);
    case "assumptions":
      return find(p.model.assumptions);
    case "tables":
      return find(p.model.tables ?? []);
    case "datasets":
      return find(p.model.datasets ?? []);
    case "statistics":
      return find(p.model.statistics ?? []);
    case "scenarios":
      return find(p.scenarios);
    case "viewerParameters":
      return find(p.viewerParameters ?? []);
    case "dashboards":
      return find(p.dashboards ?? []);
    case "layout":
      if (e.id === "editor") return files.layout.editor;
      if (markupEntryId(e.id)) return new Map(markupEntries(files.layout)).get(e.id);
      return (files.layout.objects as Record<string, unknown>)[e.id];
    case "dynamics": {
      const d = files.dynamics;
      if (e.id === "diagram") {
        const empty = Object.keys({ ...d.diagram.stockFlow, ...d.diagram.statechart }).length === 0;
        return empty ? undefined : d.diagram;
      }
      if (e.id === "couplings")
        return d.model.couplings.length === 0 ? undefined : d.model.couplings;
      return e.id === "sd" ? d.model.sd : d.model.abm;
    }
  }
}

function setEntry(files: ProjectFiles, e: DiffEntry, value: unknown): ProjectFiles {
  const p = files.project;
  const m = p.model;
  const model = (patch: Partial<typeof m>) => ({
    ...files,
    project: { ...p, model: { ...m, ...patch } },
  });
  switch (e.collection) {
    case "project": {
      const next = { ...p } as Record<string, unknown>;
      if (value === undefined) delete next[e.id];
      else next[e.id] = value;
      return { ...files, project: next as unknown as typeof p };
    }
    case "entityTypes":
      return model({ entityTypes: put(m.entityTypes, e.id, value) });
    case "objects":
      return model({ objects: put(m.objects, e.id, value) });
    case "connections":
      return model({ connections: put(m.connections, e.id, value) });
    case "schedules":
      return model({ schedules: put(m.schedules, e.id, value) });
    case "assumptions":
      return model({ assumptions: put(m.assumptions, e.id, value) });
    case "tables":
      return model({ tables: put(m.tables ?? [], e.id, value) });
    case "datasets":
    case "statistics": {
      const { [e.collection]: list = [], ...rest } = m;
      const next = put<{ id: string }>(list, e.id, value);
      // None left: the field goes, so the model hashes as it did before any were added.
      return {
        ...files,
        project: {
          ...p,
          model: (next.length === 0 ? rest : { ...rest, [e.collection]: next }) as typeof m,
        },
      };
    }
    case "scenarios":
      return { ...files, project: { ...p, scenarios: put(p.scenarios, e.id, value) } };
    case "viewerParameters": {
      const { viewerParameters: list = [], ...rest } = p;
      const next = put(list, e.id, value);
      // None left: the field goes, so the saved project.json is as it was before any were set.
      return { ...files, project: next.length === 0 ? rest : { ...rest, viewerParameters: next } };
    }
    case "dashboards": {
      const { dashboards: list = [], ...rest } = p;
      const next = put(list, e.id, value);
      return { ...files, project: next.length === 0 ? rest : { ...rest, dashboards: next } };
    }
    case "layout": {
      const l = files.layout;
      if (e.id === "editor") {
        const { editor: _drop, ...rest } = l;
        return {
          ...files,
          layout: (value === undefined ? rest : { ...l, editor: value }) as Layout,
        };
      }
      const markup = markupEntryId(e.id);
      if (markup) return { ...files, layout: withMarkup(l, markup.kind, markup.key, value) };
      const objects = { ...l.objects } as Record<string, unknown>;
      if (value === undefined) delete objects[e.id];
      else objects[e.id] = value;
      return { ...files, layout: { ...l, objects } as Layout };
    }
    case "dynamics": {
      const d = files.dynamics;
      if (e.id === "diagram") {
        const diagram = (value ?? { stockFlow: {}, statechart: {} }) as typeof d.diagram;
        return { ...files, dynamics: { ...d, diagram } };
      }
      if (e.id === "couplings") {
        const couplings = (value ?? []) as typeof d.model.couplings;
        return { ...files, dynamics: { ...d, model: { ...d.model, couplings } } };
      }
      const key = e.id === "sd" ? "sd" : "abm";
      const { [key]: _drop, ...rest } = d.model;
      const model = value === undefined ? rest : { ...d.model, [key]: value };
      return { ...files, dynamics: { ...d, model: model as typeof d.model } };
    }
  }
}

/**
 * The project with one past transaction reverted: every item its diff touched
 * goes back to its value before it. Refuses with `conflict` when a later change
 * touched one of those items, since reverting would silently discard that change.
 */
export function revertDiff(
  files: ProjectFiles,
  diff: SemanticDiff,
  side: Side = "before",
): ProjectFiles {
  const other: Side = side === "before" ? "after" : "before";
  const changedSince = diff.entries.filter((e) => !same(current(files, e), e[other]));
  if (changedSince.length > 0) {
    const ids = changedSince.map((e) => e.id).join(", ");
    throw new TorvelError(
      "conflict",
      `${ids} changed again after this transaction. Undo the later change first, or edit it by hand.`,
    );
  }
  const next = diff.entries.reduce((f, e) => setEntry(f, e, e[side]), files);
  return {
    project: Project.parse(next.project),
    layout: Layout.parse(next.layout),
    dynamics: DynamicsDocument.parse(next.dynamics),
  };
}
