import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
} from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "#components/collapsible";
import { Label } from "#components/label";
import { cx } from "./cx.ts";
import { EditScopeContext, useScopeReason } from "./edit-scope.ts";
import { Icon } from "./Icon.tsx";
import { Switch } from "./Switch.tsx";
import { Tooltip } from "./Tooltip.tsx";

/**
 * The one state a form row is in. Every kit control reads it from the row, so a row cannot be
 * "disabled" without a reason or "read-only" while its control still accepts input.
 */
export type FieldState =
  | { kind: "editable" }
  | { kind: "readOnly"; reason: string }
  | { kind: "disabled"; reason: string }
  | { kind: "pending"; proposed: string };

export const EDITABLE: FieldState = { kind: "editable" };

/** What a control tells its row about the text being typed. */
export type ControlStatus =
  | { kind: "idle"; derived?: string }
  | { kind: "draft"; derived?: string }
  | { kind: "invalid"; message: string; detail?: string };

const IDLE: ControlStatus = { kind: "idle" };

/** The words a row needs. The app supplies them once, from its message catalogue. */
export interface FieldMessages {
  enterToApply: string;
  /** "Whole number, 1 or more": why a number draft is not accepted. */
  numberRule(rule: NumberRule): string;
  proposed(value: string): string;
}

export interface NumberRule {
  integer: boolean;
  min: number | null;
  max: number | null;
}

const MessagesContext = createContext<FieldMessages | null>(null);

export function FieldMessagesProvider({
  messages,
  children,
}: {
  messages: FieldMessages;
  children: ReactNode;
}) {
  return <MessagesContext.Provider value={messages}>{children}</MessagesContext.Provider>;
}

export function useFieldMessages(): FieldMessages | null {
  return useContext(MessagesContext);
}

interface FieldContextValue {
  controlId: string;
  helpId: string;
  label: string | undefined;
  state: FieldState;
  report(status: ControlStatus): void;
}

const FieldContext = createContext<FieldContextValue | null>(null);

/**
 * Disables every kit control inside it with one reason (a project opened read-only): rows show
 * the reason on their helper line, buttons as their disabled reason. Section headers stay
 * usable, so a viewer can still open and close sections. A row with its own reason keeps it.
 * `null` changes nothing.
 */
export function FieldScope({
  state,
  children,
}: {
  state: Extract<FieldState, { kind: "disabled" }> | null;
  children: ReactNode;
}) {
  if (state === null) return children;
  return (
    <EditScopeContext.Provider value={state.reason}>
      {/* styles.css reads this to show the controls inside as values, not fields. */}
      <div data-slot="field-scope" className="contents">
        {children}
      </div>
    </EditScopeContext.Provider>
  );
}

/** The row a control sits in, or null outside a Field. */
export function useFieldControl(): FieldContextValue | null {
  return useContext(FieldContext);
}

const sameStatus = (a: ControlStatus, b: ControlStatus) =>
  a.kind === b.kind &&
  (a.kind === "invalid"
    ? b.kind === "invalid" && a.message === b.message && a.detail === b.detail
    : a.derived === (b as { derived?: string }).derived);

/**
 * The helper line under a control: one 16 px line, one message, chosen by priority (error, draft
 * hint, disabled reason, derived value, field hint). Nothing to say: no line.
 */
export function FieldHelp({
  id,
  status,
  state,
  derived,
  hint,
}: {
  id?: string;
  status: ControlStatus;
  state: FieldState;
  derived?: ReactNode;
  hint?: ReactNode;
}) {
  const messages = useFieldMessages();
  if (status.kind === "invalid") {
    const body = (
      <span
        id={id}
        role="alert"
        data-slot="field-help"
        data-tone="error"
        className="flex min-w-0 items-start gap-1 text-12 leading-4 text-danger"
      >
        <Icon name="alert" size={12} className="mt-0.5 shrink-0" />
        <span className="line-clamp-2 min-w-0">{status.message}</span>
      </span>
    );
    return status.detail ? (
      <Tooltip content={<span className="block max-w-72">{status.detail}</span>} side="left">
        {body}
      </Tooltip>
    ) : (
      body
    );
  }
  const primary =
    status.kind === "draft"
      ? [status.derived, messages?.enterToApply].filter(Boolean).join(" · ")
      : state.kind === "disabled"
        ? state.reason
        : state.kind === "pending"
          ? (messages?.proposed(state.proposed) ?? state.proposed)
          : (status.derived ?? derived ?? hint);
  if (!primary) return null;
  return (
    <span
      id={id}
      data-slot="field-help"
      data-tone={status.kind === "draft" ? "draft" : "quiet"}
      className={cx(
        "block h-4 min-w-0 truncate text-12 leading-4 whitespace-nowrap tnum",
        status.kind === "draft" ? "text-muted-foreground" : "text-faint",
      )}
      title={typeof primary === "string" ? primary : undefined}
    >
      {primary}
    </span>
  );
}

interface FieldBaseProps {
  state?: FieldState;
  /** A value computed from the field ("mean 6.0 min"). */
  derived?: ReactNode;
  /** What the field means, when nothing more specific is shown. */
  hint?: ReactNode;
  children: ReactNode;
  "data-handle"?: string;
}

export type FieldProps = FieldBaseProps &
  (
    | {
        /** Visible label, above the control; wraps. */
        label: ReactNode;
        labelHidden?: false;
        /**
         * A secondary action at the end of the label line (the value's source). Mark it
         * `data-reveal` to show it only while the row is hovered or holds focus.
         */
        action?: ReactNode;
      }
    | {
        label: ReactNode;
        /**
         * The label is said by the section title (a section with one field): the row keeps it as
         * the accessible name only. Its action, if any, belongs in the section header.
         */
        labelHidden: true;
        action?: never;
      }
  );

/**
 * Form row on the 4 px grid: the label line (label, then an optional action at its end), a
 * full-width 28 px control and one 16 px helper line. The row owns the helper slot; controls
 * report drafts and errors to it.
 *
 * Stacked, never label-left: at Properties' 280–320 px a 96 px label column leaves an expression
 * like `triangular(2, 3, 5)` and its unit 150–190 px, too little, and long labels wrap anyway.
 */
export function Field({
  label,
  labelHidden = false,
  action,
  state: own = EDITABLE,
  derived,
  hint,
  children,
  ...rest
}: FieldProps) {
  const scoped = useScopeReason();
  const state: FieldState =
    own.kind === "editable" && scoped !== null ? { kind: "disabled", reason: scoped } : own;
  const controlId = useId();
  const helpId = useId();
  const [status, setStatus] = useState<ControlStatus>(IDLE);
  const report = useCallback(
    (next: ControlStatus) => setStatus((prev) => (sameStatus(prev, next) ? prev : next)),
    [],
  );
  const ctx = useMemo<FieldContextValue>(
    () => ({
      controlId,
      helpId,
      label: typeof label === "string" ? label : undefined,
      state,
      report,
    }),
    [controlId, helpId, label, state, report],
  );

  const help = (
    <FieldHelp id={helpId} status={status} state={state} derived={derived} hint={hint} />
  );

  const control =
    state.kind === "readOnly" ? (
      <Tooltip content={state.reason} side="left">
        {/* biome-ignore lint/a11y/useSemanticElements: the value can hold links, so it is not an input */}
        <div
          role="textbox"
          tabIndex={0}
          aria-readonly
          id={controlId}
          aria-describedby={helpId}
          data-slot="field-readonly"
          className="group/ro flex min-h-5 min-w-0 items-center gap-1.5 rounded-sm text-13 text-foreground tnum"
        >
          <span className="min-w-0 flex-1 truncate">{children}</span>
          <Icon
            name="lock"
            size={12}
            className="shrink-0 text-faint opacity-0 transition-opacity duration-150 group-hover/ro:opacity-100 group-focus-visible/ro:opacity-100"
          />
          <span className="sr-only">{state.reason}</span>
        </div>
      </Tooltip>
    ) : (
      <div
        className={cx(
          "min-w-0",
          state.kind === "pending" &&
            "rounded-md outline-1 outline-offset-2 outline-line-strong outline-dashed",
        )}
      >
        {children}
      </div>
    );

  const labelElement = (
    <Label
      htmlFor={controlId}
      data-slot="field-label"
      className={cx(
        labelHidden
          ? "sr-only"
          : "block min-w-0 flex-1 text-12 leading-4 font-normal break-words text-muted-foreground",
      )}
    >
      {label}
    </Label>
  );

  return (
    <FieldContext.Provider value={ctx}>
      <div
        data-slot="field-row"
        data-state={state.kind}
        data-invalid={status.kind === "invalid" || undefined}
        data-handle={rest["data-handle"]}
        data-reveal-scope
        className="flex min-w-0 flex-col gap-1"
      >
        {labelHidden ? (
          labelElement
        ) : (
          <div className="flex min-h-4 min-w-0 items-center gap-2">
            {labelElement}
            {action && <span className="-my-1 flex shrink-0 items-center">{action}</span>}
          </div>
        )}
        {control}
        {help}
      </div>
    </FieldContext.Provider>
  );
}

/**
 * Two Fields that are one value's halves (X and Y, width and depth): side by side in a panel 260 px
 * or wider (`--container-field-pair`), stacked below that.
 */
export function FieldPair({ children }: { children: [ReactNode, ReactNode] }) {
  return (
    <div className="@container" data-slot="field-pair">
      <div className="grid grid-cols-1 gap-3 @field-pair:grid-cols-2 @field-pair:gap-2">
        {children}
      </div>
    </div>
  );
}

/** Plain text for a read-only value, sized like a control line. */
export function FieldValue({ children }: { children: ReactNode }) {
  return <span className="text-13 text-foreground tnum">{children}</span>;
}

/** The section header's trailing switch: turns a whole feature on, labelled by the title. */
export interface SectionToggle {
  checked: boolean;
  /** What the section says while off, so it opens like every other section. */
  off: string;
  onCheckedChange: (on: boolean) => void;
  "data-handle"?: string;
}

/**
 * Collapsible form section (shadcn Collapsible). Every section has the same header: disclosure,
 * title, then what it holds when collapsed (`summary`), an `action` and the `toggle` switch for a
 * feature whose fields appear when on. Sections are separated by space, not lines.
 */
export function Section({
  title,
  children,
  action,
  toggle,
  summary,
  defaultOpen = true,
  "data-handle": handle,
}: {
  title: string;
  children: ReactNode;
  /** A secondary action for the section's one field, revealed like a row's (`data-reveal`). */
  action?: ReactNode;
  defaultOpen?: boolean;
  "data-handle"?: string;
} & ({ toggle: SectionToggle; summary?: never } | { toggle?: never; summary?: string })) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot="section"
      data-handle={handle}
      {...(action ? { "data-reveal-scope": true } : {})}
      className="group/section"
    >
      <div className="flex h-8 items-center gap-2 pr-3 transition-colors duration-150 hover:bg-hover">
        <CollapsibleTrigger className="flex h-full min-w-0 flex-1 cursor-default items-center gap-1 rounded-sm pl-3 text-left text-13 font-medium text-fg select-none focus-ring-inset">
          <Icon
            name="chevron-right"
            size={12}
            className="shrink-0 text-faint transition-transform duration-150 ease-out group-data-open/section:rotate-90"
          />
          <span className="min-w-0 flex-1 truncate" data-slot="section-title">
            {title}
          </span>
        </CollapsibleTrigger>
        {summary && !open && (
          <span className="shrink-0 truncate text-12 text-faint tnum" data-slot="section-summary">
            {summary}
          </span>
        )}
        {action}
        {toggle && (
          <Switch
            aria-label={title}
            checked={toggle.checked}
            onCheckedChange={(on) => {
              if (on) setOpen(true);
              toggle.onCheckedChange(on);
            }}
            {...(toggle["data-handle"] ? { "data-handle": toggle["data-handle"] } : {})}
          />
        )}
      </div>
      <CollapsibleContent className="flex flex-col gap-3 px-3 pt-1 pb-4">
        {toggle && !toggle.checked ? (
          <p className="text-12 text-faint" data-slot="section-off">
            {toggle.off}
          </p>
        ) : (
          children
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
