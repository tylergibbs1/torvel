import {
  AskCard,
  Badge,
  Button,
  Field,
  FieldMessagesProvider,
  Icon,
  Input,
  Meter,
  type MeterTone,
  NumberInput,
  Pressable,
  StepGroup,
  Tooltip,
  Tree,
} from "@torvel/ui";
import { type ReactNode, useState } from "react";
import demo from "../demo.json";
import { SPECIMEN_IDS, SPECIMENS, type SpecimenId } from "../specimens.tsx";
import strings from "./strings.json";

/**
 * Fixtures for the design conformance scan (apps/web/scripts/conformance): every kit specimen,
 * plus the states a specimen does not show on its own (disabled with a reason, read-only,
 * pending, invalid, long text, every meter tone). Rendered one at a time by kit-states.html.
 */

/** The Run button is the one place green is allowed; its handle names it for the scanner. */
function ButtonFixture() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="run" data-handle="kit:run">
        <Icon name="play" />
        {demo.run}
      </Button>
      <Button variant="primary" data-handle="kit:primary">
        {demo.save}
      </Button>
      <Button data-handle="kit:secondary">{demo.cancel}</Button>
      <Button variant="ghost" data-handle="kit:ghost">
        {demo.settings}
      </Button>
      <Button variant="danger" data-handle="kit:danger">
        {demo.delete}
      </Button>
      <Button size="sm" data-handle="kit:small">
        {demo.save}
      </Button>
    </div>
  );
}

function DisabledFixture() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Tooltip content={strings.disabledReason}>
        <Button variant="run" aria-disabled data-handle="kit:run">
          <Icon name="play" />
          {demo.run}
        </Button>
      </Tooltip>
      <Tooltip content={strings.disabledReason}>
        <Button aria-disabled data-handle="kit:secondary">
          {demo.save}
        </Button>
      </Tooltip>
      <Button disabled>{demo.cancel}</Button>
    </div>
  );
}

const messages = {
  enterToApply: strings.enterToApply,
  numberRule: () => strings.numberRule,
  proposed: (value: string) => strings.proposed.replace("{value}", value),
};

function NumberInvalidFixture() {
  const [n, setN] = useState(2);
  return (
    <FieldMessagesProvider messages={messages}>
      <div className="w-80">
        <Field label={demo.servers}>
          <NumberInput
            aria-label={demo.servers}
            value={n}
            onChange={setN}
            min={1}
            integer
            unit={strings.parallel}
          />
        </Field>
      </div>
    </FieldMessagesProvider>
  );
}

function LongTextFixture() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(["long"]));
  return (
    <div className="flex w-60 flex-col gap-2">
      <Tree
        aria-label={demo.project}
        selectedIds={selected}
        onSelect={(id) => setSelected(new Set([id]))}
        defaultExpanded={["flow"]}
        nodes={[
          {
            id: "flow",
            label: demo.flowchart,
            selectable: false,
            children: [
              { id: "src", label: demo.source },
              { id: "long", label: strings.longBlock },
            ],
          },
        ]}
      />
      <Pressable variant="row">{strings.longBlock}</Pressable>
      <Badge>{strings.longChip}</Badge>
      <Input aria-label={demo.name} defaultValue={strings.longBlock} />
    </div>
  );
}

const TONES: readonly MeterTone[] = ["neutral", "busy", "blocked", "starved", "down"];

function MeterTonesFixture() {
  return (
    <div className="flex w-60 flex-col gap-2">
      {TONES.map((tone) => (
        <Meter key={tone} label={demo.utilization} value={0.63} tone={tone} />
      ))}
    </div>
  );
}

/** An approval being carried out (Accept pressed, presence prompt open): no second press. */
function AskBusyFixture() {
  return (
    <AskCard
      className="w-80"
      question={demo.askQuestion}
      handle="kit:ask"
      busy
      choices={[
        { id: "accept", label: demo.accept, icon: <Icon name="check" />, onChoose: () => {} },
        { id: "reject", label: demo.reject, icon: <Icon name="close" />, onChoose: () => {} },
      ]}
    />
  );
}

/** A settled question stays as a record, without choices or the pending frame. */
function AskSettledFixture() {
  return <AskCard className="w-80" question={strings.askAccepted} handle="kit:ask" choices={[]} />;
}

/** A long agent name and a long folded line in a narrow column. */
function StepsLongFixture() {
  return (
    <div className="flex w-64 items-start gap-2">
      <span className="max-w-24 shrink-0 truncate text-12 font-medium" title={strings.longAgent}>
        {strings.longAgent}
      </span>
      <StepGroup
        className="flex-1"
        title={strings.longSteps}
        handle="kit:steps-long"
        steps={[
          { id: "1", label: strings.longSteps, outcome: "finished", outcomeLabel: demo.stepDone },
          { id: "2", label: demo.stepRead, outcome: "stopped", outcomeLabel: demo.outcomeStopped },
        ]}
      />
    </div>
  );
}

const EXTRA = {
  askBusy: AskBusyFixture,
  askSettled: AskSettledFixture,
  stepsLong: StepsLongFixture,
  disabled: DisabledFixture,
  numberInvalid: NumberInvalidFixture,
  longText: LongTextFixture,
  meterTones: MeterTonesFixture,
} satisfies Record<string, () => ReactNode>;

/** An extra fixture may not reuse a specimen id: the spread below would silently replace it. */
type Collision = keyof typeof EXTRA & SpecimenId;
const noCollision: [Collision] extends [never] ? true : Collision = true;
void noCollision;

export type KitFixtureId = SpecimenId | keyof typeof EXTRA;

export const KIT_FIXTURES: Record<KitFixtureId, () => ReactNode> = {
  ...SPECIMENS,
  button: ButtonFixture,
  ...EXTRA,
};

export const KIT_FIXTURE_IDS = [...SPECIMEN_IDS, ...(Object.keys(EXTRA) as (keyof typeof EXTRA)[])];

export const isKitFixtureId = (id: string | null): id is KitFixtureId =>
  id !== null && Object.hasOwn(KIT_FIXTURES, id);
