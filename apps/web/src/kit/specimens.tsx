import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  AskCard,
  Badge,
  BLOCK_STATES,
  type Bounded,
  BoundedInput,
  BRAND_LOGOS,
  BrandLogo,
  type BrandName,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ChangeDiff,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  ContextMenu,
  Dialog,
  DialogClose,
  DockButton,
  DockSeparator,
  Field,
  FieldHelp,
  type FieldMessages,
  FieldMessagesProvider,
  FieldPair,
  FieldScope,
  FieldValue,
  FileButton,
  FloatingCard,
  FloatingDock,
  FloatingPill,
  fieldFrame,
  ICON_NAMES,
  Icon,
  IconButton,
  Input,
  Kbd,
  Logo,
  Menu,
  Meter,
  NumberInput,
  Panel,
  PanelHeader,
  Popover,
  PopoverDescription,
  PopoverTitle,
  Pressable,
  type RampKind,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  RUN_GLYPHS,
  type RunGlyph,
  RunStatusGlyph,
  rampGradient,
  ScrollArea,
  Section,
  SegmentedControl,
  Select,
  Separator,
  Shortcut,
  Slider,
  Sparkline,
  STATE_LABEL,
  Stat,
  StateGlyph,
  StateLegend,
  StatusDot,
  type Step,
  StepGroup,
  SwapLabel,
  showTaskNotice,
  showToast,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TabPanel,
  Tabs,
  TabsList,
  TaskNotice,
  Tooltip,
  Tree,
  UnitSelect,
  Working,
} from "@torvel/ui";
import { type ReactNode, useState } from "react";
import demo from "./demo.json";
import docs from "./docs.json";

export type SpecimenId = keyof typeof docs;

function ButtonSpecimen() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="run">
        <Icon name="play" />
        {demo.run}
      </Button>
      <Button variant="primary">{demo.save}</Button>
      <Button>{demo.cancel}</Button>
      <Button variant="ghost">{demo.settings}</Button>
      <Button variant="danger">{demo.delete}</Button>
      <Button size="sm">{demo.save}</Button>
    </div>
  );
}

const ICON_SIZES = [12, 16, 20] as const;

/** Every glyph in the set at each size, named, so a drawing that closes up at 12 px shows. */
function IconSpecimen() {
  return (
    <div className="grid w-full grid-cols-4 gap-x-4 gap-y-2" data-handle="kit:icons">
      {ICON_NAMES.map((name) => (
        <div key={name} className="flex min-w-0 items-center gap-2" data-glyph-row={name}>
          {ICON_SIZES.map((size) => (
            <Icon key={size} name={name} size={size} />
          ))}
          <code className="min-w-0 truncate font-mono text-11 text-muted-foreground">{name}</code>
        </div>
      ))}
    </div>
  );
}

function SelectSpecimen() {
  const [unit, setUnit] = useState<"s" | "min" | "h">("min");
  return (
    <Select
      aria-label={demo.unit}
      value={unit}
      onValueChange={setUnit}
      items={[
        { value: "s", label: demo.unitSeconds },
        { value: "min", label: demo.unitMinutes },
        { value: "h", label: demo.unitHours },
      ]}
      className="w-48"
    />
  );
}

function SegmentedSpecimen() {
  const [speed, setSpeed] = useState<"slow" | "fast">("slow");
  return (
    <SegmentedControl
      aria-label={demo.speed}
      value={speed}
      onValueChange={setSpeed}
      options={[
        { value: "slow", label: demo.slow },
        { value: "fast", label: demo.fast },
      ]}
    />
  );
}

function SwitchSpecimen() {
  const [on, setOn] = useState(true);
  return (
    <div className="w-72">
      <Section
        title={demo.downtime}
        toggle={{ checked: on, onCheckedChange: setOn, off: demo.downtimeOff }}
      >
        <Field label={demo.failures}>
          <NumberInput aria-label={demo.failures} value={4} onChange={() => {}} />
        </Field>
        <FieldPair>
          <Field label={demo.x}>
            <NumberInput aria-label={demo.x} value={29} onChange={() => {}} unit={demo.metres} />
          </Field>
          <Field label={demo.y}>
            <NumberInput aria-label={demo.y} value={10} onChange={() => {}} unit={demo.metres} />
          </Field>
        </FieldPair>
      </Section>
    </div>
  );
}

function BoundedSpecimen() {
  const [value, setValue] = useState<Bounded>({ kind: "unbounded" });
  const [queue, setQueue] = useState<Bounded>({ kind: "finite", value: 0 });
  return (
    <div className="flex w-72 flex-col gap-3">
      <Field label={demo.maxArrivals}>
        <BoundedInput
          aria-label={demo.maxArrivals}
          value={value}
          onChange={setValue}
          labels={{ unlimited: demo.unlimited }}
          unit={demo.entities}
        />
      </Field>
      <Field
        label={demo.queueCapacity}
        {...(queue.kind === "finite" && queue.value === 0 ? { hint: demo.noWaitingRoom } : {})}
      >
        <BoundedInput
          aria-label={demo.queueCapacity}
          value={queue}
          onChange={setQueue}
          labels={{ unlimited: demo.unlimited }}
          unit={demo.entities}
        />
      </Field>
    </div>
  );
}

function FieldStatesSpecimen() {
  const [n, setN] = useState(2);
  return (
    <div className="flex w-72 flex-col gap-3">
      <Field
        label={demo.servers}
        action={
          <IconButton size="sm" data-reveal label={demo.setSource} icon={<Icon name="labels" />} />
        }
      >
        <NumberInput aria-label={demo.servers} value={n} onChange={setN} min={1} integer />
      </Field>
      <Field
        label={demo.meanTime}
        action={
          <Pressable variant="chip" aria-label={demo.sourceSet} className="py-0 leading-5">
            {demo.fieldPartsNote}
          </Pressable>
        }
      >
        <NumberInput aria-label={demo.meanTime} value={1.6} onChange={() => {}} />
      </Field>
      <Field label={demo.delayTime}>
        <Input mono aria-label={demo.delayTime} aria-invalid defaultValue={demo.invalidExpr} />
      </Field>
      <Field label={demo.addPool} state={{ kind: "disabled", reason: demo.seizedReason }}>
        <Select
          aria-label={demo.addPool}
          value=""
          placeholder={demo.addPool}
          items={[]}
          onValueChange={() => {}}
        />
      </Field>
      <Field label={demo.horizon} state={{ kind: "readOnly", reason: demo.horizonReason }}>
        {demo.horizonText}
      </Field>
      <Field label={demo.servers} state={{ kind: "pending", proposed: demo.proposedThree }}>
        <NumberInput aria-label={demo.servers} value={n} onChange={setN} min={1} integer />
      </Field>
      {/* A whole project opened read-only: every row inside the scope is disabled with one reason. */}
      <FieldScope state={{ kind: "disabled", reason: demo.scopeReason }}>
        <Field label={demo.scopeLabel}>
          <NumberInput
            aria-label={demo.scopeLabel}
            value={10}
            onChange={() => {}}
            min={1}
            integer
          />
        </Field>
      </FieldScope>
    </div>
  );
}

function NumberSpecimen() {
  const [n, setN] = useState(2);
  return (
    <Field label={demo.servers}>
      <NumberInput aria-label={demo.servers} value={n} onChange={setN} min={1} integer />
    </Field>
  );
}

function TabsSpecimen() {
  const [tab, setTab] = useState("process");
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <div className="flex h-10 items-center">
        <TabsList aria-label={demo.tabs}>
          <Tab value="process">{demo.tabProcess}</Tab>
          <Tab value="layout">{demo.tabLayout}</Tab>
        </TabsList>
      </div>
      <TabPanel value="process" className="pt-2 text-12 text-muted-foreground">
        {demo.tabPanelBody}
      </TabPanel>
    </Tabs>
  );
}

function TreeSpecimen() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(["cut"]));
  return (
    <Tree
      aria-label={demo.project}
      selectedIds={selected}
      onSelect={(id) => setSelected(new Set([id]))}
      defaultExpanded={["main", "flow"]}
      nodes={[
        {
          id: "main",
          label: demo.main,
          selectable: false,
          children: [
            {
              id: "flow",
              label: demo.flowchart,
              selectable: false,
              children: [
                { id: "src", label: demo.source },
                { id: "cut", label: demo.service, meta: <StatusDot state="busy" /> },
              ],
            },
          ],
        },
      ]}
      className="w-60"
    />
  );
}

function DialogSpecimen() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>{demo.dialog}</Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={demo.dialogTitle}
        footer={<DialogClose render={<Button />}>{demo.dialogClose}</DialogClose>}
      >
        <p className="px-4 pt-2 pb-4 text-13 text-muted-foreground">{demo.dialogBody}</p>
      </Dialog>
    </>
  );
}

/** Tailwind needs literal class names, so each step is spelled out. */
const ELEVATION = [
  "shadow-elevation-0",
  "shadow-elevation-1",
  "shadow-elevation-2",
  "shadow-elevation-3",
  "shadow-elevation-4",
  "shadow-elevation-5",
  "shadow-elevation-6",
] as const;

/** The colours that carry meaning: the accent, the block states and the chart series. */
const ROLES = [
  ["bg-accent", demo.roleAccent],
  ["bg-busy", demo.busy],
  ["bg-blocked", demo.blocked],
  ["bg-starved", demo.roleStarved],
  ["bg-down", demo.roleDown],
  ["bg-setup", demo.roleSetup],
  ["bg-series-2", demo.roleSeries2],
  ["bg-series-3", demo.roleSeries3],
] as const;

function SliderSpecimen() {
  const [value, setValue] = useState(60);
  return (
    <Field label={demo.utilization}>
      <div className="flex h-7 items-center gap-3">
        <Slider
          className="w-48"
          aria-label={demo.utilization}
          value={value}
          onValueChange={(v) => setValue(typeof v === "number" ? v : (v[0] ?? 0))}
        />
        <span className="w-8 text-end font-mono text-12 tnum">{value}</span>
      </div>
    </Field>
  );
}

const LOG_LINES = Array.from({ length: 24 }, (_, i) =>
  demo.logLine.replaceAll("{n}", String(i + 1).padStart(2, "0")),
);

const FIELD_MESSAGES: FieldMessages = {
  enterToApply: demo.enterToApply,
  numberRule: () => demo.numberRule,
  proposed: (value) => demo.proposedPrefix.replace("{value}", value),
};

function FieldPartsSpecimen() {
  const [unit, setUnit] = useState<"s" | "min" | "h">("min");
  return (
    <FieldMessagesProvider messages={FIELD_MESSAGES}>
      <div className="flex w-72 flex-col gap-2">
        <Field label={demo.meanTime}>
          <NumberInput
            aria-label={demo.meanTime}
            value={1.6}
            onChange={() => {}}
            unitSelect={
              <UnitSelect
                aria-label={demo.unit}
                value={unit}
                onValueChange={setUnit}
                units={["s", "min", "h"]}
              />
            }
          />
        </Field>
        <FieldHelp
          status={{ kind: "invalid", message: demo.fieldPartsInvalid }}
          state={{ kind: "editable" }}
        />
        <FieldHelp
          status={{ kind: "idle" }}
          state={{ kind: "editable" }}
          derived={demo.fieldPartsDerived}
        />
        <div className={fieldFrame}>
          <FieldValue>{demo.horizonText}</FieldValue>
        </div>
      </div>
    </FieldMessagesProvider>
  );
}

function CollapsibleSpecimen() {
  return (
    <Collapsible className="group/collapsible w-72">
      <CollapsibleTrigger render={<Pressable variant="trigger" />}>
        <Icon
          name="chevron-right"
          size={12}
          className="transition-transform duration-150 group-data-open/collapsible:rotate-90"
        />
        {demo.collapsibleTrigger}
      </CollapsibleTrigger>
      <CollapsibleContent className="px-2 pt-1 text-12 text-muted-foreground">
        {demo.collapsibleBody}
      </CollapsibleContent>
    </Collapsible>
  );
}

const RAMP_LEGEND: readonly { kind: RampKind; name: string; low: string; high: string }[] = [
  { kind: "sequential", name: demo.rampSequential, low: demo.rampLow, high: demo.rampHigh },
  { kind: "diverging", name: demo.rampDiverging, low: demo.rampBetter, high: demo.rampWorse },
];

const TABLE_ROWS = [
  [demo.rowCutting, demo.valCutting, demo.qCutting],
  [demo.rowAssembly, demo.valAssembly, demo.qAssembly],
  [demo.rowInspection, demo.valInspection, demo.qInspection],
] as const;

const RUN_DEMO: Record<RunGlyph, string> = {
  starting: demo.runStarting,
  running: demo.runRunning,
  paused: demo.runPaused,
  finished: demo.runFinished,
  stopped: demo.runStopped,
  failed: demo.runFailed,
};

const DIFF_LABELS = { to: demo.diffTo, added: demo.diffNew, removed: demo.diffGone };

function DiffSpecimen() {
  return (
    <ChangeDiff
      labels={DIFF_LABELS}
      objects={[
        {
          key: "assembly",
          name: demo.diffObject,
          change: "changed",
          fields: [{ field: demo.diffField, before: "2", after: "3" }],
        },
        { key: "buffer", name: demo.diffAdded, change: "added" },
        { key: "rework", name: demo.diffRemoved, change: "removed" },
      ]}
    />
  );
}

const STEPS: readonly Step[] = [
  {
    id: "1",
    label: demo.stepRead,
    outcome: "finished",
    outcomeLabel: demo.stepDone,
    time: "10:41:02",
  },
  {
    id: "2",
    label: demo.stepRan,
    outcome: "failed",
    outcomeLabel: demo.stepFailed,
    time: "10:41:09",
  },
  {
    id: "3",
    label: demo.stepChanged,
    outcome: "finished",
    outcomeLabel: demo.stepDone,
    time: "10:41:15",
    detail: <DiffSpecimen />,
  },
];

function StepGroupSpecimen() {
  return (
    <div className="flex w-80 flex-col gap-3">
      <StepGroup title={demo.stepsTitle} steps={STEPS} defaultOpen handle="kit:steps" />
      <StepGroup
        title={demo.stepRead}
        steps={[
          { id: "w", label: demo.stepRead, outcome: "working", outcomeLabel: demo.stepWorking },
        ]}
        working={demo.agentWorking}
      />
    </div>
  );
}

function AskCardSpecimen() {
  return (
    <AskCard
      className="w-80"
      question={demo.askQuestion}
      handle="kit:ask"
      meta={<span className="font-mono text-11 text-faint tnum">10:42:10</span>}
      choices={[
        { id: "accept", label: demo.accept, icon: <Icon name="check" />, onChoose: () => {} },
        { id: "reject", label: demo.reject, icon: <Icon name="close" />, onChoose: () => {} },
      ]}
    >
      <DiffSpecimen />
    </AskCard>
  );
}

function TaskNoticeSpecimen() {
  return (
    <div className="flex w-96 flex-col gap-2">
      <TaskNotice
        outcome="finished"
        outcomeLabel={demo.outcomeFinished}
        title={demo.noticeFinished}
        note={demo.noticeFinishedNote}
        action={{ label: demo.openResults, onSelect: () => {}, handle: "kit:notice" }}
      />
      <TaskNotice outcome="stopped" outcomeLabel={demo.outcomeStopped} title={demo.noticeStopped} />
      <TaskNotice
        outcome="failed"
        outcomeLabel={demo.outcomeFailed}
        title={demo.noticeFailed}
        note={demo.noticeFailedNote}
        action={{ label: demo.showRun, onSelect: () => {} }}
      />
      <Button
        size="sm"
        className="self-start"
        data-handle="kit:show-notice"
        onClick={() =>
          showTaskNotice({
            id: "kit-notice",
            outcome: "finished",
            outcomeLabel: demo.outcomeFinished,
            title: demo.noticeFinished,
            note: demo.noticeFinishedNote,
            action: { label: demo.openResults, onSelect: () => {} },
          })
        }
      >
        {demo.showNotice}
      </Button>
    </div>
  );
}

/** One live specimen per docs.json entry. The record type makes a missing specimen a type error. */
export const SPECIMENS: Record<SpecimenId, () => ReactNode> = {
  button: ButtonSpecimen,
  fileButton: () => (
    <FileButton variant="secondary" accept=".csv" onFile={() => undefined}>
      <Icon name="file" />
      {demo.chooseFile}
    </FileButton>
  ),
  iconButton: () => (
    <div className="flex items-center gap-1">
      <Tooltip content={demo.settings}>
        <IconButton label={demo.settings} icon={<Icon name="settings" />} />
      </Tooltip>
      <IconButton label={demo.delete} icon={<Icon name="trash" />} variant="danger" />
    </div>
  ),
  pressable: () => (
    <div className="flex w-60 flex-col gap-2">
      <Pressable variant="row">{demo.pressRow}</Pressable>
      <Pressable variant="chip" className="self-start">
        {demo.pressChip}
      </Pressable>
    </div>
  ),
  input: () => (
    <div className="flex w-60 flex-col gap-2">
      <Input aria-label={demo.name} defaultValue={demo.service} />
      <Input aria-label={demo.search} placeholder={demo.search} leading={<Icon name="search" />} />
    </div>
  ),
  numberInput: NumberSpecimen,
  select: SelectSpecimen,
  segmented: SegmentedSpecimen,
  switch: SwitchSpecimen,
  bounded: BoundedSpecimen,
  fieldStates: FieldStatesSpecimen,
  badge: () => (
    <div className="flex items-center gap-2">
      <Badge>{demo.imported}</Badge>
      <Badge tone="success">{demo.measured}</Badge>
      <Badge tone="warning">{demo.pressChip}</Badge>
      <Badge tone="danger">{demo.unknown}</Badge>
    </div>
  ),
  statusDot: () => (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        {BLOCK_STATES.map((s) => (
          <StatusDot key={s} state={s} pulse={s === "down"} />
        ))}
      </div>
      <StateLegend states={BLOCK_STATES} label={(s) => STATE_LABEL[s]} />
      <svg width={BLOCK_STATES.length * 20} height={20} role="img" aria-label={demo.stateGlyph}>
        {BLOCK_STATES.map((st, i) => (
          <StateGlyph key={st} state={st} cx={10 + i * 20} cy={10} />
        ))}
      </svg>
    </div>
  ),
  runStatus: () => (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-12 text-muted-foreground">
      {RUN_GLYPHS.map((g) => (
        <span key={g} className="flex items-center gap-1.5">
          <RunStatusGlyph status={g} label={RUN_DEMO[g]} />
          <span aria-hidden>{RUN_DEMO[g]}</span>
        </span>
      ))}
    </div>
  ),
  kbd: () => (
    <div className="flex items-center gap-3">
      <Kbd>F5</Kbd>
      <Shortcut keys="Mod+K" />
    </div>
  ),
  tooltip: () => (
    <Tooltip content={demo.shortcut} shortcut="Mod+K">
      <Button>{demo.search}</Button>
    </Tooltip>
  ),
  tabs: TabsSpecimen,
  meter: () => <Meter label={demo.utilization} value={0.63} className="w-60" />,
  stat: () => (
    <Stat label={demo.throughput} value="43.7" unit={demo.perHour} detail={demo.last8h} />
  ),
  sparkline: () => (
    <div className="flex items-center gap-4">
      <Sparkline label={demo.throughputTrend} values={[31, 36, 35, 40, 42, 41, 44, 43.7]} />
      <Sparkline
        label={demo.wipTrend}
        values={[4, 6, 9, 12, 15, 19]}
        limit={{ value: 12, kind: "max" }}
      />
    </div>
  ),
  section: () => (
    <div className="w-72">
      <Section title={demo.section}>
        <NumberSpecimen />
      </Section>
    </div>
  ),
  tree: TreeSpecimen,
  menu: () => (
    <Menu
      trigger={<Button>{demo.menu}</Button>}
      entries={[
        { label: demo.rename, icon: <Icon name="edit" />, shortcut: "F2", onSelect: () => {} },
        {
          label: demo.duplicate,
          icon: <Icon name="copy" />,
          shortcut: "Mod+D",
          onSelect: () => {},
        },
        { kind: "separator" },
        {
          label: demo.delete,
          icon: <Icon name="trash" />,
          shortcut: "Delete",
          danger: true,
          onSelect: () => {},
        },
      ]}
    />
  ),
  dialog: DialogSpecimen,
  slider: SliderSpecimen,
  elevation: () => (
    <div className="flex flex-wrap items-end gap-4 rounded-lg bg-canvas p-4">
      {ELEVATION.map((shadow, n) => (
        <div
          key={shadow}
          className={`flex size-14 items-end rounded-lg bg-surface-1 p-1.5 font-mono text-11 text-faint tnum ${shadow}`}
        >
          {n}
        </div>
      ))}
    </div>
  ),
  colorRoles: () => (
    <ul className="grid grid-cols-4 gap-x-6 gap-y-2.5">
      {ROLES.map(([fill, name]) => (
        <li key={fill} className="flex items-center gap-2 text-12">
          {/* The accent swatch documents the token itself, so it opts in to the accent role. */}
          <span
            className={`size-3 shrink-0 rounded-sm ${fill}`}
            aria-hidden
            {...(fill === "bg-accent" ? { "data-accent-role": "swatch" } : {})}
          />
          {name}
        </li>
      ))}
    </ul>
  ),
  logo: () => (
    <div className="flex flex-wrap items-end gap-6">
      <Logo size={16} label={demo.productName} />
      <Logo size={20} label={demo.productName} />
      <Logo size={32} label={demo.productName} />
      <Logo size={64} label={demo.productName} />
      <Logo size={32} tone="mono" label={demo.productName} />
      <Logo kind="lockup" size={32} label={demo.productName} />
    </div>
  ),
  icon: IconSpecimen,
  brandLogo: () => (
    <div className="flex flex-wrap items-center gap-6 text-12 text-muted-foreground">
      {(Object.keys(BRAND_LOGOS) as BrandName[]).map((b) => (
        <span key={b} className="flex items-center gap-2">
          {ICON_SIZES.map((size) => (
            <BrandLogo key={size} product={b} size={size} decorative={size !== 16} />
          ))}
          <span aria-hidden>{BRAND_LOGOS[b].name}</span>
        </span>
      ))}
    </div>
  ),
  popover: () => (
    <Popover trigger={<Button>{demo.popover}</Button>}>
      <PopoverTitle>{demo.popoverTitle}</PopoverTitle>
      <PopoverDescription className="font-mono text-12 tnum">{demo.popoverBody}</PopoverDescription>
    </Popover>
  ),
  card: () => (
    <Card className="w-72">
      <CardHeader>
        <CardTitle>{demo.cardTitle}</CardTitle>
        <CardDescription>{demo.last8h}</CardDescription>
      </CardHeader>
      <CardContent className="text-muted-foreground">{demo.cardBody}</CardContent>
    </Card>
  ),
  alert: () => (
    <Alert role="status" className="w-96">
      <Icon name="warning" className="text-warning" />
      <AlertTitle>{demo.alertTitle}</AlertTitle>
      <AlertDescription>{demo.alertBody}</AlertDescription>
      <AlertAction>
        <Button size="sm">{demo.alertAction}</Button>
      </AlertAction>
    </Alert>
  ),
  table: () => (
    <Table className="w-96">
      <TableHeader>
        <TableRow>
          <TableHead>{demo.tableBlock}</TableHead>
          <TableHead className="text-end">{demo.tableUtil}</TableHead>
          <TableHead className="text-end">{demo.tableQueue}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {TABLE_ROWS.map(([name, util, queue]) => (
          <TableRow key={name}>
            <TableCell>{name}</TableCell>
            <TableCell className="text-end font-mono text-12 tnum">{util}</TableCell>
            <TableCell className="text-end font-mono text-12 tnum">{queue}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
  command: () => (
    <Command label={demo.commandLabel} className="w-80 rounded-panel bg-popover shadow-popover">
      <CommandInput placeholder={demo.commandPlaceholder} />
      <CommandList>
        <CommandEmpty>{demo.commandEmpty}</CommandEmpty>
        <CommandGroup heading={demo.commandGroup}>
          <CommandItem value="run">
            <Icon name="play" />
            {demo.commandRun}
            <CommandShortcut>
              <Shortcut keys="F5" />
            </CommandShortcut>
          </CommandItem>
          <CommandItem value="add">
            <Icon name="plus" />
            {demo.commandAdd}
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  ),
  contextMenu: () => (
    <ContextMenu
      className="flex h-20 w-60 items-center justify-center rounded-control text-12 text-muted-foreground edge"
      entries={[
        { label: demo.rename, icon: <Icon name="edit" />, shortcut: "F2", onSelect: () => {} },
        {
          label: demo.duplicate,
          icon: <Icon name="copy" />,
          shortcut: "Mod+D",
          onSelect: () => {},
        },
        { kind: "separator" },
        { label: demo.delete, icon: <Icon name="trash" />, danger: true, onSelect: () => {} },
      ]}
    >
      {demo.contextTarget}
    </ContextMenu>
  ),
  resizable: () => (
    <ResizablePanelGroup orientation="horizontal" className="h-24! w-96 rounded-control edge">
      <ResizablePanel defaultSize="35%" minSize="20%">
        <div className="p-3 text-12 text-muted-foreground">{demo.resizeLeft}</div>
      </ResizablePanel>
      <ResizableHandle aria-label={demo.resizeHandle} />
      <ResizablePanel minSize="30%">
        <div className="p-3 text-12 text-muted-foreground">{demo.resizeRight}</div>
      </ResizablePanel>
    </ResizablePanelGroup>
  ),
  scrollArea: () => (
    <ScrollArea aria-label={demo.scrollLabel} className="h-28 w-80 rounded-control edge">
      <ul className="flex flex-col px-3 py-2 font-mono text-12 text-muted-foreground tnum">
        {LOG_LINES.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </ScrollArea>
  ),
  separator: () => (
    <div className="flex h-7 items-center gap-3 text-13">
      {demo.separatorLeft}
      <Separator orientation="vertical" className="h-4 data-vertical:self-center" />
      {demo.separatorRight}
    </div>
  ),
  toast: () => (
    <Button onClick={() => showToast({ title: demo.toastTitle, description: demo.toastBody })}>
      {demo.toastShow}
    </Button>
  ),
  panel: () => (
    <div className="flex w-72 flex-col gap-3">
      <Panel
        title={demo.panelTitle}
        actions={<IconButton size="sm" label={demo.settings} icon={<Icon name="settings" />} />}
        className="rounded-control edge"
        bodyClassName="p-3 text-12 text-muted-foreground"
      >
        {demo.panelBody}
      </Panel>
      <div className="rounded-control edge">
        <PanelHeader>{demo.panelTitle}</PanelHeader>
      </div>
    </div>
  ),
  floatingDock: () => (
    <div className="flex flex-col items-center gap-3 rounded-control bg-bg p-4">
      <FloatingPill>{demo.pillText}</FloatingPill>
      <FloatingDock label={demo.dockLabel}>
        <DockButton label={demo.dockFit} icon={<Icon name="fit" />} shortcut="Shift+1" />
        <DockButton label={demo.dockGrid} icon={<Icon name="grid" />} active />
        <DockSeparator />
        <DockButton
          label={demo.dockTop}
          icon={<Icon name="locate" />}
          disabledReason={demo.dockDisabled}
        />
      </FloatingDock>
      <FloatingCard className="px-3 py-2 text-12 text-muted-foreground">
        {demo.floatingCardText}
      </FloatingCard>
    </div>
  ),
  fieldParts: FieldPartsSpecimen,
  collapsible: CollapsibleSpecimen,
  stepGroup: StepGroupSpecimen,
  askCard: AskCardSpecimen,
  changeDiff: DiffSpecimen,
  taskNotice: TaskNoticeSpecimen,
  working: () => (
    <span className="flex items-center gap-2 text-12 text-muted-foreground">
      <Working label={demo.agentWorking} />
      <span aria-hidden>{demo.agentWorking}</span>
    </span>
  ),
  swapLabel: () => (
    <div className="flex items-center gap-2">
      {(["run", "resume"] as const).map((show) => (
        <Button key={show} size="sm">
          <SwapLabel
            labels={{ run: demo.swapRun, pause: demo.swapPause, resume: demo.swapResume }}
            show={show}
          />
        </Button>
      ))}
    </div>
  ),
  colourRamps: () => (
    <div className="flex w-80 flex-col gap-3">
      {RAMP_LEGEND.map(({ kind, name, low, high }) => (
        <figure key={kind} className="flex flex-col gap-1">
          <figcaption className="text-12">{name}</figcaption>
          <div
            className="h-2 rounded-meter"
            style={{ backgroundImage: rampGradient(kind) }}
            role="img"
            aria-label={name}
          />
          <div className="flex justify-between text-11 text-faint">
            <span>{low}</span>
            <span>{high}</span>
          </div>
        </figure>
      ))}
    </div>
  ),
};

export const SPECIMEN_IDS = Object.keys(docs) as SpecimenId[];
export { demo, docs };
