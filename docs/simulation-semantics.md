# Simulation semantics

- Time is integer ticks of 1 ms. Durations are converted once, rounded half-to-even. Events with `t < horizon` are processed.
- Simultaneous events run by phase: departures, then failures/repairs/shift changes, then arrivals, then dispatch; ties by insertion order.
- A finished entity keeps its processing slot until downstream accepts it. Multi-resource requests are acquired atomically.
- Failures preempt processing; repaired stations resume with the remaining time. Shifts are non-preemptive.
- Statistics cover `[warmup, horizon)`; every metric's definition is recorded in the run manifest.

Full decisions and their reference fixtures: [PLAN.md](PLAN.md). Statistics and verdicts: [DESIGN.md](DESIGN.md), "Comparisons and verdicts".
