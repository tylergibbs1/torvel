import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AskCard } from "../src/AskCard.tsx";
import { ChangeDiff } from "../src/ChangeDiff.tsx";
import { type Step, StepGroup } from "../src/StepGroup.tsx";
import { TaskNotice } from "../src/TaskNotice.tsx";
import { Working } from "../src/Working.tsx";

const steps: Step[] = [
  { id: "1", label: "Read the model", outcome: "finished", outcomeLabel: "Done" },
  {
    id: "2",
    label: "Changed 1 block",
    outcome: "failed",
    outcomeLabel: "Failed",
    detail: h("p", null, "Assembly · Servers 2 → 3"),
  },
];

describe("StepGroup (folded tool calls)", () => {
  it("folds every step into one line that opens to each step with its outcome", () => {
    const closed = renderToStaticMarkup(
      h(StepGroup, { title: "Changed 1 block · 2 steps", steps }),
    );
    expect(closed).toContain("Changed 1 block · 2 steps");
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain("Read the model");

    const open = renderToStaticMarkup(
      h(StepGroup, { title: "Changed 1 block · 2 steps", steps, defaultOpen: true }),
    );
    expect(open).toContain("Read the model");
    // The outcome is a shape with a name, not a colour alone.
    expect(open).toContain('aria-label="Done"');
    expect(open).toContain('data-run-status="failed"');
    expect(open).toContain("Assembly · Servers 2 → 3");
  });

  it("shows a lone step's detail without repeating its line", () => {
    const [, only] = steps;
    if (only === undefined) throw new Error("fixture");
    const html = renderToStaticMarkup(
      h(StepGroup, { title: "Changed 1 block", steps: [only], defaultOpen: true }),
    );
    expect(html).toContain("Assembly · Servers 2 → 3");
    expect(html).not.toContain('aria-label="Failed"');
  });

  it("says a step is still working with the working indicator, not a colour", () => {
    const html = renderToStaticMarkup(
      h(StepGroup, {
        title: "Reading",
        steps: [{ id: "w", label: "Reading", outcome: "working", outcomeLabel: "Working" }],
        working: "Working",
      }),
    );
    expect(html).toContain('data-slot="working"');
    expect(html).toContain('aria-label="Working"');
  });
});

describe("AskCard (a decision put to the user)", () => {
  it("offers each choice as a button, the first as the primary", () => {
    const html = renderToStaticMarkup(
      h(AskCard, {
        question: "claude wants to change 1 block",
        choices: [
          { id: "accept", label: "Accept", onChoose: () => {} },
          { id: "reject", label: "Reject", onChoose: () => {} },
        ],
        handle: "ask",
      }),
    );
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain('data-handle="ask:accept"');
    expect(html).toContain("claude wants to change 1 block");
    // A decision waits on the user: the dashed frame every pending change carries.
    expect(html).toContain('data-pending="true"');
  });

  it("keeps a settled question as a record, its choices no longer offered", () => {
    const html = renderToStaticMarkup(
      h(AskCard, { question: "Accepted", choices: [], handle: "ask" }),
    );
    expect(html).not.toContain("<button");
    expect(html).not.toContain("data-pending");
  });
});

describe("TaskNotice (a background job ended)", () => {
  it("names the outcome with a shape and offers one next step", () => {
    const html = renderToStaticMarkup(
      h(TaskNotice, {
        outcome: "failed",
        outcomeLabel: "Failed",
        title: "Experiment failed",
        note: "12 of 24 runs",
        action: { label: "Open experiment", onSelect: () => {}, handle: "notice:open" },
      }),
    );
    expect(html).toContain('data-run-status="failed"');
    expect(html).toContain('aria-label="Failed"');
    expect(html).toContain("12 of 24 runs");
    expect(html).toContain('data-handle="notice:open"');
  });
});

describe("Working", () => {
  it("is named for assistive technology and animates only when motion is allowed", () => {
    const html = renderToStaticMarkup(h(Working, { label: "Agent working" }));
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Agent working"');
    expect(html).toContain("working-dots");
    // Never the accent: it takes the colour of the text it sits in.
    expect(html).not.toMatch(/accent|primary|violet/);
  });
});

describe("ChangeDiff (a proposed change in the user's words)", () => {
  const html = renderToStaticMarkup(
    h(ChangeDiff, {
      objects: [
        {
          key: "proc_assembly",
          name: "Assembly",
          change: "changed",
          fields: [{ field: "Servers", before: "2", after: "3" }],
        },
        { key: "q2", name: "Buffer 2", change: "added" },
        { key: "sink", name: "Exit", change: "removed" },
      ],
      labels: { to: "to", added: "new", removed: "removed", more: "2 more" },
    }),
  );

  it("draws a coloured gutter only for objects that come or go", () => {
    const gutter = (key: string) =>
      html.match(new RegExp(`data-diff-object="${key}"[^>]*>(?:(?!</li>).)*`))?.[0] ?? "";
    expect(gutter("q2")).toMatch(/data-gutter="added"[^>]*bg-success/);
    expect(gutter("sink")).toMatch(/data-gutter="removed"[^>]*bg-danger/);
    expect(gutter("proc_assembly")).not.toMatch(/data-gutter|success|danger/);
  });

  it("says each change in words too, so colour never carries it alone", () => {
    expect(html).toContain("Assembly");
    expect(html).toContain(">to<");
    expect(html).toContain(">new<");
    expect(html).toContain(">removed<");
    expect(html).toContain("2 more");
  });
});
