import {
  Badge,
  BLOCK_STATES,
  Button,
  Dialog,
  Field,
  IconButton,
  Input,
  Kbd,
  Menu,
  Meter,
  NumberInput,
  Popover,
  Pressable,
  Section,
  SegmentedControl,
  Select,
  Shortcut,
  STATE_LABEL,
  Stat,
  StateLegend,
  StatusDot,
  Switch,
  Tab,
  Tabs,
  TabsList,
  Tooltip,
  Tree,
} from "@unbuilt/ui";
import { Copy, Pencil, Play, Search, Settings, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import demo from "./demo.json";
import docs from "./docs.json";

export type SpecimenId = keyof typeof docs;

function ButtonSpecimen() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="run">
        <Play />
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
    <Field label={demo.failures}>
      <Switch aria-label={demo.failures} checked={on} onCheckedChange={setOn} />
    </Field>
  );
}

function NumberSpecimen() {
  const [n, setN] = useState(2);
  return (
    <Field label={demo.servers}>
      <NumberInput
        aria-label={demo.servers}
        value={n}
        onChange={setN}
        min={1}
        integer
        unit={demo.parallel}
      />
    </Field>
  );
}

function TabsSpecimen() {
  const [tab, setTab] = useState("process");
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <div className="flex h-9 hairline-b">
        <TabsList aria-label={demo.tabs}>
          <Tab value="process">{demo.tabProcess}</Tab>
          <Tab value="layout">{demo.tabLayout}</Tab>
        </TabsList>
      </div>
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
      <Dialog open={open} onOpenChange={setOpen} title={demo.dialogTitle}>
        <p className="px-4 pt-2 pb-4 text-13 text-muted-foreground">{demo.dialogBody}</p>
      </Dialog>
    </>
  );
}

/** One live specimen per docs.json entry. The record type makes a missing specimen a type error. */
export const SPECIMENS: Record<SpecimenId, () => ReactNode> = {
  button: ButtonSpecimen,
  iconButton: () => (
    <div className="flex items-center gap-1">
      <Tooltip content={demo.settings}>
        <IconButton label={demo.settings} icon={<Settings />} />
      </Tooltip>
      <IconButton label={demo.delete} icon={<Trash2 />} variant="danger" />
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
      <Input aria-label={demo.search} placeholder={demo.search} leading={<Search />} />
    </div>
  ),
  numberInput: NumberSpecimen,
  select: SelectSpecimen,
  segmented: SegmentedSpecimen,
  switch: SwitchSpecimen,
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
        { label: demo.rename, icon: <Pencil />, shortcut: "F2", onSelect: () => {} },
        { label: demo.duplicate, icon: <Copy />, shortcut: "Mod+D", onSelect: () => {} },
        { kind: "separator" },
        {
          label: demo.delete,
          icon: <Trash2 />,
          shortcut: "Delete",
          danger: true,
          onSelect: () => {},
        },
      ]}
    />
  ),
  dialog: DialogSpecimen,
  popover: () => (
    <Popover trigger={<Button>{demo.popover}</Button>}>
      <span className="font-mono text-12 tnum">{demo.popoverBody}</span>
    </Popover>
  ),
};

export const SPECIMEN_IDS = Object.keys(docs) as SpecimenId[];
export { demo, docs };
