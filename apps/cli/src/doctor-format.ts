import type { DoctorReport } from "@torvel/commands";

/** One line per check (status, id, summary) and the fix indented under any that is not ok. */
export function formatDoctor(report: DoctorReport): string {
  const width = Math.max(...report.checks.map((c) => c.id.length));
  const lines = report.checks.flatMap((c) => [
    `${c.status.padEnd(5)} ${c.id.padEnd(width)}  ${c.summary}`,
    ...(c.fix === null ? [] : [`${" ".repeat(7)}fix: ${c.fix}`]),
  ]);
  const failed = report.checks.filter((c) => c.status === "fail").length;
  const warned = report.checks.filter((c) => c.status === "warn").length;
  lines.push(
    "",
    failed > 0
      ? `${failed} failed, ${warned} to look at.`
      : warned > 0
        ? `No failures; ${warned} to look at.`
        : "All good.",
  );
  return lines.join("\n");
}
