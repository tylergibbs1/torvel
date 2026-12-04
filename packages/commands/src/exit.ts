/**
 * Ends the process without losing output. A pipe accepts 64 KiB at once and
 * the rest is written asynchronously; `process.exit` drops that rest on Node
 * and, on Bun, can drop all of it. Letting the event loop run empty flushes
 * stdio on both, so this sets the exit code and only forces an exit if some
 * handle still keeps the process alive after a grace period.
 * The only sanctioned way to exit (scripts/check-layers.mjs).
 */
export function endProcess(code: number, graceMs = 5000): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), graceMs).unref();
}
