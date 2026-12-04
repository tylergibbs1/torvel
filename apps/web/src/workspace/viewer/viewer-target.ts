import type { Project } from "@torvel/contracts";
import { modelField } from "../../data/server/mapping/shared.ts";
import type { BlockKind, BlockOfKind, ModelDocument } from "../../data/types.ts";
import type { NumberRange } from "../properties/controls.tsx";
import type { FormField } from "../properties/forms.tsx";

/** The project field a Properties row edits, when a viewer could be allowed to change it. */
export interface ViewerTarget {
  readonly objectId: string;
  readonly path: readonly [string];
  /** Its value now, which a new range starts around. */
  readonly value: number;
  /** What the row itself accepts; a viewer's range must sit inside it. */
  readonly accepts: NumberRange;
}

/**
 * A row can be offered to viewers when it edits one plain number and the server's project holds
 * a number under the same name (after the editor-to-model renames). A row whose model field is
 * shaped otherwise (a router's chance is a rule, a duration a distribution) is not offered.
 */
export function viewerTarget<K extends BlockKind>(
  field: FormField<K>,
  block: BlockOfKind<K>,
  doc: ModelDocument,
  project: Project,
): ViewerTarget | null {
  if (field.range === null) return null;
  const value = field.fromModel(block, doc);
  if (typeof value !== "number") return null;
  const name = modelField(block.kind, field.id);
  const id: string = block.id;
  const object = project.model.objects.find((o) => o.id === id);
  if (typeof (object as Record<string, unknown> | undefined)?.[name] !== "number") return null;
  return { objectId: block.id, path: [name], value, accepts: field.range };
}
