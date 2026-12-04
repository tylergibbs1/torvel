import type { Table } from "@torvel/contracts";
import { Button, Icon, IconButton, Input, Menu, Tooltip } from "@torvel/ui";
import { useState } from "react";
import { COLUMN_TYPES, columnTypeLabel } from "../../data/column-types.ts";
import {
  addColumn,
  addRow,
  addRowBlocked,
  type TableEdit,
  tableReaders,
} from "../../data/tables.ts";
import { t } from "../../locales/t.ts";
import {
  useCanRedo,
  useCanUndo,
  useDoc,
  useModel,
  useModelStore,
} from "../../state/model-store.ts";
import { useUi } from "../../state/ui-store.ts";
import { FittedDialog } from "../FittedDialog.tsx";
import { TableGrid } from "./TableGrid.tsx";
import { TableImport } from "./TableImport.tsx";

/** The open table editor (modal "table"): a model table's grid, or its import step. */
export function TableEditor() {
  const modal = useUi((s) => s.modal);
  const doc = useDoc();
  const id = modal.kind === "table" ? modal.table : null;
  const table = id === null ? undefined : doc.tables.find((x) => x.id === id);
  // Undoing the table's creation removes it: the editor closes with it.
  return (
    <FittedDialog
      open={table !== undefined}
      onOpenChange={(open) => {
        if (!open) useUi.getState().closeModal();
      }}
      title={table?.name ?? ""}
      description={table && t("table.description", { id: table.id })}
      className="sm:max-w-240"
    >
      {table && modal.kind === "table" && (
        <EditorBody key={table.id} table={table} importing={modal.importing} />
      )}
    </FittedDialog>
  );
}

function EditorBody({ table, importing }: { table: Table; importing: boolean }) {
  const [step, setStep] = useState<"grid" | "import">(importing ? "import" : "grid");
  const [refused, setRefused] = useState<string | null>(null);
  const store = useModelStore();
  // A project open read-only shows its tables without any control that would change them.
  const viewing = useModel((s) => s.access.kind === "view");
  const commit = (edit: TableEdit, label: string) => {
    if (!edit.ok) {
      setRefused(edit.reason);
      return false;
    }
    setRefused(null);
    store.getState().setTable(edit.table, label);
    return true;
  };
  if (step === "import")
    return (
      <TableImport
        table={table}
        onDone={(imported) => {
          if (imported !== null)
            store.getState().setTable(imported, t("table.undoImport", { name: table.name }));
          setStep("grid");
        }}
      />
    );
  if (viewing)
    return (
      <div className="flex flex-col gap-3 p-4" data-handle={`table:${table.id}`}>
        <p className="text-12 text-muted-foreground" data-handle="table:readOnly">
          {t("viewer.editReason")}
        </p>
        <TableGrid table={table} commit={commit} readOnly />
      </div>
    );
  return (
    <div className="flex flex-col gap-3 p-4" data-handle={`table:${table.id}`}>
      <Toolbar table={table} commit={commit} onImport={() => setStep("import")} />
      {/* One reserved line: a refused edit says why without moving the grid. */}
      <p
        role="status"
        className="min-h-4 text-12 text-danger"
        data-handle={`table:${table.id}:refused`}
      >
        {refused ?? ""}
      </p>
      <TableGrid table={table} commit={commit} readOnly={false} />
    </div>
  );
}

function Toolbar({
  table,
  commit,
  onImport,
}: {
  table: Table;
  commit: (edit: TableEdit, label: string) => boolean;
  onImport: () => void;
}) {
  const doc = useDoc();
  const store = useModelStore();
  const canUndo = useCanUndo();
  const canRedo = useCanRedo();
  const readers = tableReaders(doc, table.id);
  const rowBlocked = addRowBlocked(table, doc);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TableName table={table} commit={commit} />
      <Button
        variant="secondary"
        size="sm"
        data-handle="table:addRow"
        disabledReason={rowBlocked ?? undefined}
        onClick={() => commit(addRow(table, doc), t("table.undoAddRow"))}
      >
        <Icon name="plus" />
        {t("table.addRow")}
      </Button>
      <Menu
        trigger={
          <Button variant="secondary" size="sm" data-handle="table:addColumn">
            <Icon name="plus" />
            {t("table.addColumn")}
          </Button>
        }
        entries={COLUMN_TYPES.map((type) => ({
          label: columnTypeLabel(type),
          onSelect: () => commit(addColumn(table, type, doc), t("table.undoAddColumn")),
        }))}
      />
      <Button variant="secondary" size="sm" data-handle="table:import" onClick={onImport}>
        <Icon name="file-plus" />
        {t("table.import")}
      </Button>
      <span className="flex-1" />
      <Tooltip content={t("cmd.edit.undo")}>
        <IconButton
          size="sm"
          label={t("cmd.edit.undo")}
          icon={<Icon name="undo" />}
          disabledReason={canUndo ? undefined : t("table.nothingToUndo")}
          onClick={() => store.getState().undo()}
        />
      </Tooltip>
      <Tooltip content={t("cmd.edit.redo")}>
        <IconButton
          size="sm"
          label={t("cmd.edit.redo")}
          icon={<Icon name="redo" />}
          disabledReason={canRedo ? undefined : t("table.nothingToRedo")}
          onClick={() => store.getState().redo()}
        />
      </Tooltip>
      <Button
        variant="ghost"
        size="sm"
        data-handle="table:delete"
        disabledReason={
          readers.length > 0 ? t("table.readBy", { blocks: readers.join(", ") }) : undefined
        }
        onClick={() => {
          store.getState().removeTable(table.id);
          useUi.getState().closeModal();
        }}
      >
        <Icon name="trash" />
        {t("table.delete")}
      </Button>
    </div>
  );
}

function TableName({
  table,
  commit,
}: {
  table: Table;
  commit: (edit: TableEdit, label: string) => boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = () => {
    const name = draft?.trim();
    if (draft !== null && name !== undefined && name !== "" && name !== table.name)
      commit({ ok: true, table: { ...table, name } }, t("table.undoRename"));
    setDraft(null);
  };
  return (
    <Input
      aria-label={t("table.name")}
      data-handle="table:name"
      frameClassName="w-48"
      value={draft ?? table.name}
      maxLength={120}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}
