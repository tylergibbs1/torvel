# Tier 2 validation: Torvel vs Ciw

- **Date**: 2026-12-03
- **Oracle**: Ciw 3.2.7 (MIT), numpy 2.5.5, networkx 3.7, Python 3.14.10
- **Engine**: Torvel engine 0.1.0
- **Regenerate**: `CIW_VENV=<venv with ciw==3.2.7> pnpm validate:ciw` (not part of `pnpm check`). Generated projects and Ciw scripts land in `tools/validation/ciw/out/`, raw results in `tools/validation/ciw/out/results.json`.

Each model is one typed spec (`tools/validation/ciw/src/models.ts`) that emits both an Torvel project (parsed by the contracts schema) and a Ciw script. Both run the same horizon and warm-up with independent seeds; one value per replication per KPI is compared.

## Method

- **Equivalence of means**: Welch two one-sided tests (TOST). Margins relative to the Ciw mean: throughput and utilization ±2%, time in system, number in system and queue length ±5% (validation-data.md §6.2).
- **Real difference**: one-sided Welch test that |difference| exceeds the margin.
- **Distribution**: two-sample Kolmogorov–Smirnov on per-replication values.
- Each family is Holm-corrected within a model at α = 0.05; the tables show adjusted p-values.
- **PASS**: TOST rejects and neither KS nor the beyond-margin test rejects. **FAIL**: KS or beyond-margin rejects. **INCONCLUSIVE**: otherwise; the replications per simulator for 80% TOST power at the observed gap and spread is given.

## Summary

| Model                                                            | Replications | Verdict | KPIs PASS / FAIL / INCONCLUSIVE |
| ---------------------------------------------------------------- | -----------: | ------- | ------------------------------- |
| M/M/1 (`mm1`)                                                    |          300 | PASS    | 5 / 0 / 0                       |
| M/M/3 (`mmc`)                                                    |         3000 | PASS    | 5 / 0 / 0                       |
| Tandem line with finite buffers (exponential) (`tandemblock`)    |         3000 | PASS    | 8 / 0 / 0                       |
| Open network with probabilistic routing and feedback (`jackson`) |          300 | PASS    | 9 / 0 / 0                       |
| Non-Markovian line with blocking (`nonmarkov`)                   |          300 | PASS    | 10 / 0 / 0                      |
| Two customer classes with class-specific routing (`twoclass`)    |          300 | PASS    | 9 / 0 / 0                       |
| Server schedule (non-preemptive shifts) (`shifts`)               |          300 | PASS    | 7 / 0 / 0                       |
| Two-station line with lognormal and Erlang service (`lognormal`) |          300 | PASS    | 7 / 0 / 0                       |
| Two stations blocking on one finite buffer (`blockorder`)        |         4000 | PASS    | 9 / 0 / 0                       |
| Finite entry queue that drops arrivals (`drop`)                  |          300 | PASS    | 8 / 0 / 0                       |
| Two priority classes (non-preemptive) (`priority`)               |          300 | PASS    | 9 / 0 / 0                       |
| Pure loss station (Erlang B) (`erlangb`)                         |          300 | PASS    | 5 / 0 / 0                       |

## M/M/1 (`mm1`)

Single FIFO server, Poisson arrivals, exponential service (rho = 0.75). Horizon 5000 min, warm-up 500 min, 300 replications each.

| KPI                       |    Ciw mean (sd) | Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ------------------------- | ---------------: | ---------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)        |   59.92 (0.9007) |   60.02 (0.8799) | +0.16% | -0.08% to +0.40% |  <1e-4 |   1.0000 | 0.083 (0.7136) | PASS    |
| Mean time in system (min) |   3.017 (0.3310) |   2.976 (0.2990) | -1.36% | -3.03% to +0.32% |  <1e-4 |   1.0000 | 0.103 (0.3796) | PASS    |
| Mean number in system     |   3.015 (0.3526) |   2.978 (0.3196) | -1.22% | -3.01% to +0.57% |  <1e-4 |   1.0000 | 0.083 (0.7136) | PASS    |
| Mean queue length, Server |   2.266 (0.3415) |   2.228 (0.3083) | -1.64% | -3.94% to +0.66% | 0.0022 |   1.0000 | 0.100 (0.3796) | PASS    |
| Utilization, Server       | 0.7497 (0.01534) | 0.7500 (0.01580) | +0.04% | -0.29% to +0.37% |  <1e-4 |   1.0000 | 0.053 (0.7762) | PASS    |

## M/M/3 (`mmc`)

Three parallel servers sharing one FIFO queue (rho = 0.8). Horizon 3000 min, warm-up 500 min, 3000 replications each.

| KPI                        |    Ciw mean (sd) | Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| -------------------------- | ---------------: | ---------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)         |    120.0 (1.712) |    120.0 (1.673) | -0.01% | -0.08% to +0.07% |  <1e-4 |   1.0000 | 0.015 (1.0000) | PASS    |
| Mean time in system (min)  |   2.498 (0.2568) |   2.485 (0.2475) | -0.53% | -1.04% to -0.02% |  <1e-4 |   1.0000 | 0.025 (1.0000) | PASS    |
| Mean number in system      |   5.000 (0.5508) |   4.973 (0.5306) | -0.54% | -1.09% to +0.00% |  <1e-4 |   1.0000 | 0.022 (1.0000) | PASS    |
| Mean queue length, Servers |   2.600 (0.5152) |   2.573 (0.4953) | -1.01% | -2.00% to -0.03% |  <1e-4 |   1.0000 | 0.022 (1.0000) | PASS    |
| Utilization, Servers       | 0.8002 (0.01607) | 0.7999 (0.01596) | -0.04% | -0.14% to +0.06% |  <1e-4 |   1.0000 | 0.025 (1.0000) | PASS    |

## Tandem line with finite buffers (exponential) (`tandemblock`)

Three stations in series with 1 and 0 waiting places before stations 2 and 3: blocking after service. Horizon 6000 min, warm-up 1000 min, 3000 replications each.

| KPI                          |    Ciw mean (sd) | Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ---------------------------- | ---------------: | ---------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)           |   30.01 (0.6048) |   29.99 (0.5941) | -0.05% | -0.15% to +0.05% |  <1e-4 |   1.0000 | 0.031 (0.7224) | PASS    |
| Mean time in system (min)    |    8.798 (1.055) |    8.765 (1.024) | -0.37% | -0.97% to +0.23% |  <1e-4 |   1.0000 | 0.019 (1.0000) | PASS    |
| Mean number in system        |   4.406 (0.5819) |   4.387 (0.5647) | -0.43% | -1.09% to +0.23% |  <1e-4 |   1.0000 | 0.021 (1.0000) | PASS    |
| Mean queue length, Station A |   2.054 (0.5166) |   2.037 (0.5006) | -0.84% | -2.10% to +0.41% |  <1e-4 |   1.0000 | 0.022 (1.0000) | PASS    |
| Utilization, Station A       | 0.5004 (0.01422) | 0.4995 (0.01404) | -0.17% | -0.31% to -0.03% |  <1e-4 |   1.0000 | 0.038 (0.1894) | PASS    |
| Mean queue length, Station B | 0.4459 (0.02743) | 0.4458 (0.02703) | -0.03% | -0.34% to +0.28% |  <1e-4 |   1.0000 | 0.015 (1.0000) | PASS    |
| Utilization, Station B       | 0.4999 (0.01411) | 0.5001 (0.01395) | +0.03% | -0.11% to +0.17% |  <1e-4 |   1.0000 | 0.014 (1.0000) | PASS    |
| Utilization, Station C       | 0.5004 (0.01408) | 0.5000 (0.01399) | -0.06% | -0.21% to +0.08% |  <1e-4 |   1.0000 | 0.023 (1.0000) | PASS    |

## Open network with probabilistic routing and feedback (`jackson`)

Router branches and a feedback loop (Select Output vs routing matrix). Horizon 4000 min, warm-up 500 min, 300 replications each.

| KPI                          |    Ciw mean (sd) | Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ---------------------------- | ---------------: | ---------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)           |    59.90 (1.047) |   60.01 (0.9896) | +0.18% | -0.09% to +0.46% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |
| Mean time in system (min)    |   4.493 (0.2839) |   4.479 (0.2680) | -0.31% | -1.29% to +0.68% |  <1e-4 |   1.0000 | 0.037 (1.0000) | PASS    |
| Mean number in system        |   4.488 (0.3304) |   4.482 (0.3080) | -0.13% | -1.27% to +1.01% |  <1e-4 |   1.0000 | 0.053 (1.0000) | PASS    |
| Mean queue length, Station A |   1.707 (0.2640) |   1.705 (0.2405) | -0.14% | -2.51% to +2.23% |  <1e-4 |   1.0000 | 0.043 (1.0000) | PASS    |
| Utilization, Station A       | 0.7048 (0.01754) | 0.7055 (0.01646) | +0.11% | -0.27% to +0.50% |  <1e-4 |   1.0000 | 0.077 (1.0000) | PASS    |
| Mean queue length, Station B | 0.4149 (0.06995) | 0.4079 (0.06670) | -1.69% | -4.34% to +0.95% | 0.0071 |   1.0000 | 0.067 (1.0000) | PASS    |
| Utilization, Station B       | 0.5287 (0.01672) | 0.5296 (0.01557) | +0.17% | -0.32% to +0.66% |  <1e-4 |   1.0000 | 0.057 (1.0000) | PASS    |
| Mean queue length, Station C | 0.2275 (0.02938) | 0.2276 (0.02951) | +0.06% | -2.02% to +2.13% |  <1e-4 |   1.0000 | 0.053 (1.0000) | PASS    |
| Utilization, Station C       | 0.3758 (0.01369) | 0.3766 (0.01330) | +0.20% | -0.37% to +0.78% |  <1e-4 |   1.0000 | 0.053 (1.0000) | PASS    |

## Non-Markovian line with blocking (`nonmarkov`)

Triangular arrivals; uniform, triangular, deterministic and empirical service; buffers of 1, 0 and 2. No closed form. Horizon 5000 min, warm-up 500 min, 300 replications each.

| KPI                          |      Ciw mean (sd) |   Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ---------------------------- | -----------------: | -----------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)           |     60.01 (0.1834) |     60.00 (0.1809) | -0.02% | -0.07% to +0.03% |  <1e-4 |   1.0000 | 0.080 (1.0000) | PASS    |
| Mean time in system (min)    |    3.269 (0.01084) |    3.268 (0.01047) | -0.01% | -0.06% to +0.04% |  <1e-4 |   1.0000 | 0.057 (1.0000) | PASS    |
| Mean number in system        |    3.269 (0.01807) |    3.268 (0.01724) | -0.03% | -0.11% to +0.06% |  <1e-4 |   1.0000 | 0.053 (1.0000) | PASS    |
| Mean queue length, Station 1 | 0.06716 (0.004537) | 0.06726 (0.004156) | +0.15% | -0.89% to +1.19% |  <1e-4 |   1.0000 | 0.063 (1.0000) | PASS    |
| Utilization, Station 1       |  0.7999 (0.003682) |  0.7999 (0.003504) | +0.01% | -0.07% to +0.08% |  <1e-4 |   1.0000 | 0.067 (1.0000) | PASS    |
| Mean queue length, Station 2 | 0.04889 (0.002411) | 0.04884 (0.002616) | -0.11% | -0.93% to +0.72% |  <1e-4 |   1.0000 | 0.053 (1.0000) | PASS    |
| Utilization, Station 2       |  0.7336 (0.003122) |  0.7334 (0.003120) | -0.02% | -0.09% to +0.04% |  <1e-4 |   1.0000 | 0.090 (1.0000) | PASS    |
| Utilization, Station 3       |  0.7501 (0.002288) |  0.7500 (0.002257) | -0.02% | -0.07% to +0.03% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |
| Mean queue length, Station 4 | 0.07379 (0.004098) | 0.07333 (0.004322) | -0.63% | -1.54% to +0.29% |  <1e-4 |   1.0000 | 0.090 (1.0000) | PASS    |
| Utilization, Station 4       |  0.7701 (0.003988) |  0.7699 (0.003842) | -0.03% | -0.11% to +0.05% |  <1e-4 |   1.0000 | 0.060 (1.0000) | PASS    |

## Two customer classes with class-specific routing (`twoclass`)

Two arrival streams share a FIFO station, then route by class (byAttribute router vs per-class routing matrices); class b feeds back. Horizon 5000 min, warm-up 500 min, 300 replications each.

| KPI                                |    Ciw mean (sd) | Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ---------------------------------- | ---------------: | ---------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)                 |   61.44 (0.8941) |   61.45 (0.9758) | +0.01% | -0.23% to +0.25% |  <1e-4 |   1.0000 | 0.047 (1.0000) | PASS    |
| Mean time in system (min)          |   5.709 (0.3659) |   5.744 (0.3850) | +0.62% | -0.43% to +1.68% |  <1e-4 |   1.0000 | 0.060 (1.0000) | PASS    |
| Mean number in system              |   5.849 (0.4177) |   5.888 (0.4503) | +0.66% | -0.53% to +1.85% |  <1e-4 |   1.0000 | 0.053 (1.0000) | PASS    |
| Mean queue length, Shared station  |   1.344 (0.1805) |   1.358 (0.1861) | +1.03% | -1.16% to +3.22% | 0.0004 |   1.0000 | 0.093 (1.0000) | PASS    |
| Utilization, Shared station        | 0.7762 (0.01230) | 0.7773 (0.01405) | +0.14% | -0.13% to +0.41% |  <1e-4 |   1.0000 | 0.067 (1.0000) | PASS    |
| Mean queue length, Class A station | 0.3282 (0.03095) | 0.3288 (0.03537) | +0.20% | -1.42% to +1.83% |  <1e-4 |   1.0000 | 0.047 (1.0000) | PASS    |
| Utilization, Class A station       | 0.6250 (0.01258) | 0.6245 (0.01326) | -0.09% | -0.42% to +0.24% |  <1e-4 |   1.0000 | 0.067 (1.0000) | PASS    |
| Mean queue length, Class B station |   1.316 (0.2696) |   1.336 (0.2871) | +1.50% | -1.89% to +4.89% | 0.0216 |   1.0000 | 0.067 (1.0000) | PASS    |
| Utilization, Class B station       | 0.6834 (0.02325) | 0.6859 (0.02463) | +0.37% | -0.19% to +0.93% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |

## Server schedule (non-preemptive shifts) (`shifts`)

Two servers work 480 of every 600 minutes; the backlog built off shift flows into a deterministic second station. Horizon 6000 min, warm-up 1200 min, 300 replications each.

| KPI                              |     Ciw mean (sd) |  Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| -------------------------------- | ----------------: | ----------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)               |    71.93 (0.8767) |    71.98 (0.9408) | +0.06% | -0.14% to +0.27% |  <1e-4 |   1.0000 | 0.080 (1.0000) | PASS    |
| Mean time in system (min)        |     45.85 (2.323) |     46.17 (2.410) | +0.70% | -0.13% to +1.53% |  <1e-4 |   1.0000 | 0.073 (1.0000) | PASS    |
| Mean number in system            |     54.98 (3.190) |     55.41 (3.323) | +0.77% | -0.18% to +1.72% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |
| Mean queue length, Shift station |     36.61 (2.178) |     36.92 (2.243) | +0.85% | -0.12% to +1.82% |  <1e-4 |   1.0000 | 0.080 (1.0000) | PASS    |
| Utilization, Shift station       |  0.5995 (0.01108) |  0.6001 (0.01132) | +0.11% | -0.19% to +0.40% |  <1e-4 |   1.0000 | 0.063 (1.0000) | PASS    |
| Mean queue length, Downstream    |     16.46 (1.825) |     16.57 (1.892) | +0.68% | -1.13% to +2.49% |  <1e-4 |   1.0000 | 0.087 (1.0000) | PASS    |
| Utilization, Downstream          | 0.7193 (0.008767) | 0.7198 (0.009408) | +0.06% | -0.14% to +0.27% |  <1e-4 |   1.0000 | 0.077 (1.0000) | PASS    |

## Two-station line with lognormal and Erlang service (`lognormal`)

Lognormal service (mean 0.8, sd 1.0, a heavy right tail) feeding an Erlang-4 station (mean 0.7); unbounded queues. Horizon 5000 min, warm-up 500 min, 300 replications each.

| KPI                                  |    Ciw mean (sd) | Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ------------------------------------ | ---------------: | ---------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)                   |   59.95 (0.9037) |   60.02 (0.8754) | +0.11% | -0.13% to +0.34% |  <1e-4 |   1.0000 | 0.057 (1.0000) | PASS    |
| Mean time in system (min)            |    6.791 (1.017) |   6.789 (0.8913) | -0.02% | -2.28% to +2.24% |  <1e-4 |   1.0000 | 0.090 (1.0000) | PASS    |
| Mean number in system                |    6.791 (1.066) |   6.794 (0.9348) | +0.05% | -2.31% to +2.42% |  <1e-4 |   1.0000 | 0.073 (1.0000) | PASS    |
| Mean queue length, Lognormal station |   4.070 (0.9686) |   4.060 (0.8416) | -0.24% | -3.81% to +3.34% | 0.0045 |   1.0000 | 0.060 (1.0000) | PASS    |
| Utilization, Lognormal station       | 0.7993 (0.01883) | 0.7999 (0.01930) | +0.08% | -0.31% to +0.46% |  <1e-4 |   1.0000 | 0.067 (1.0000) | PASS    |
| Mean queue length, Erlang station    |   1.222 (0.1431) |   1.233 (0.1293) | +0.93% | -0.86% to +2.72% |  <1e-4 |   1.0000 | 0.077 (1.0000) | PASS    |
| Utilization, Erlang station          | 0.6993 (0.01162) | 0.7006 (0.01129) | +0.18% | -0.08% to +0.44% |  <1e-4 |   1.0000 | 0.073 (1.0000) | PASS    |

## Two stations blocking on one finite buffer (`blockorder`)

A fast and a slow station feed a one-place buffer before a busy station (rho = 0.84): several feeders block at once and enter in order of block time. Horizon 5000 min, warm-up 500 min, 4000 replications each.

| KPI                               |     Ciw mean (sd) |  Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| --------------------------------- | ----------------: | ----------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)                |    36.01 (0.7015) |    35.99 (0.6891) | -0.04% | -0.12% to +0.05% |  <1e-4 |   1.0000 | 0.028 (0.8131) | PASS    |
| Mean time in system (min)         |     13.48 (3.642) |     13.47 (3.633) | -0.05% | -1.23% to +1.13% |  <1e-4 |   1.0000 | 0.012 (1.0000) | PASS    |
| Mean number in system             |     8.113 (2.298) |     8.103 (2.288) | -0.12% | -1.36% to +1.12% |  <1e-4 |   1.0000 | 0.015 (1.0000) | PASS    |
| Mean queue length, Fast feeder    |   0.9198 (0.2580) |   0.9250 (0.2675) | +0.57% | -0.68% to +1.82% |  <1e-4 |   1.0000 | 0.015 (1.0000) | PASS    |
| Utilization, Fast feeder          | 0.1501 (0.005755) | 0.1500 (0.005787) | -0.11% | -0.28% to +0.06% |  <1e-4 |   1.0000 | 0.021 (1.0000) | PASS    |
| Mean queue length, Slow feeder    |     4.341 (2.046) |     4.326 (2.023) | -0.34% | -2.39% to +1.72% |  <1e-4 |   1.0000 | 0.018 (1.0000) | PASS    |
| Utilization, Slow feeder          |  0.4500 (0.01737) |  0.4503 (0.01734) | +0.07% | -0.10% to +0.24% |  <1e-4 |   1.0000 | 0.014 (1.0000) | PASS    |
| Mean queue length, Shared station |  0.6811 (0.03773) |  0.6810 (0.03711) | -0.01% | -0.25% to +0.23% |  <1e-4 |   1.0000 | 0.016 (1.0000) | PASS    |
| Utilization, Shared station       |  0.8403 (0.02310) |  0.8404 (0.02281) | +0.01% | -0.11% to +0.13% |  <1e-4 |   1.0000 | 0.011 (1.0000) | PASS    |

## Finite entry queue that drops arrivals (`drop`)

Two servers with two waiting places (M/M/2/4, offered load 1.67): arrivals finding it full are dropped (Ciw rejection), then a downstream station. Horizon 5000 min, warm-up 500 min, 300 replications each.

| KPI                             |     Ciw mean (sd) |  Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ------------------------------- | ----------------: | ----------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)              |    84.38 (0.8143) |    84.43 (0.8597) | +0.05% | -0.11% to +0.21% |  <1e-4 |   1.0000 | 0.060 (1.0000) | PASS    |
| Mean time in system (min)       |   2.827 (0.09245) |   2.831 (0.08571) | +0.15% | -0.35% to +0.66% |  <1e-4 |   1.0000 | 0.067 (1.0000) | PASS    |
| Mean number in system           |    3.976 (0.1457) |    3.983 (0.1299) | +0.18% | -0.37% to +0.74% |  <1e-4 |   1.0000 | 0.087 (1.0000) | PASS    |
| Dropped at full entry (per h)   |    15.53 (0.8414) |    15.59 (0.7617) | +0.37% | -0.46% to +1.20% |  <1e-4 |   1.0000 | 0.087 (1.0000) | PASS    |
| Mean queue length, Loss station |  0.4982 (0.01661) |  0.5000 (0.01544) | +0.38% | -0.14% to +0.90% |  <1e-4 |   1.0000 | 0.080 (1.0000) | PASS    |
| Utilization, Loss station       | 0.7030 (0.007851) | 0.7034 (0.007547) | +0.05% | -0.13% to +0.22% |  <1e-4 |   1.0000 | 0.073 (1.0000) | PASS    |
| Mean queue length, Downstream   |    1.368 (0.1288) |    1.372 (0.1182) | +0.30% | -1.15% to +1.74% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |
| Utilization, Downstream         |  0.7035 (0.01125) |  0.7042 (0.01089) | +0.10% | -0.15% to +0.35% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |

## Two priority classes (non-preemptive) (`priority`)

A high and a low priority class share a single server (rho = 0.7), then a two-server station; priority queues rank by class, FIFO within a class. Horizon 5000 min, warm-up 500 min, 300 replications each.

| KPI                                |     Ciw mean (sd) | Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ---------------------------------- | ----------------: | ---------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)                 |    41.97 (0.6499) |   42.02 (0.7255) | +0.11% | -0.15% to +0.37% |  <1e-4 |   1.0000 | 0.083 (1.0000) | PASS    |
| Mean time in system (min)          |    4.804 (0.3331) |   4.803 (0.3659) | -0.03% | -1.20% to +1.14% |  <1e-4 |   1.0000 | 0.087 (1.0000) | PASS    |
| Mean number in system              |    3.363 (0.2579) |   3.365 (0.2860) | +0.09% | -1.21% to +1.39% |  <1e-4 |   1.0000 | 0.077 (1.0000) | PASS    |
| Mean time in system, High (min)    |    3.352 (0.1041) |   3.342 (0.1091) | -0.32% | -0.83% to +0.19% |  <1e-4 |   1.0000 | 0.073 (1.0000) | PASS    |
| Mean time in system, Low (min)     |    5.893 (0.5424) |   5.899 (0.5809) | +0.11% | -1.42% to +1.63% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |
| Mean queue length, Priority server |    1.643 (0.2323) |   1.643 (0.2520) | -0.04% | -2.41% to +2.32% |  <1e-4 |   1.0000 | 0.097 (1.0000) | PASS    |
| Utilization, Priority server       |  0.7007 (0.01640) | 0.7003 (0.01805) | -0.05% | -0.45% to +0.34% |  <1e-4 |   1.0000 | 0.097 (1.0000) | PASS    |
| Mean queue length, Second station  |  0.1785 (0.02305) | 0.1811 (0.02576) | +1.48% | -0.72% to +3.68% | 0.0009 |   1.0000 | 0.087 (1.0000) | PASS    |
| Utilization, Second station        | 0.4201 (0.009886) | 0.4208 (0.01063) | +0.17% | -0.23% to +0.56% |  <1e-4 |   1.0000 | 0.053 (1.0000) | PASS    |

## Pure loss station (Erlang B) (`erlangb`)

Three servers and no waiting places (M/M/3/3, offered load 2): an arrival finding every server busy is dropped (Ciw rejection; Torvel zero-place dropping queue). Horizon 5000 min, warm-up 500 min, 300 replications each.

| KPI                           |     Ciw mean (sd) |  Torvel mean (sd) |   Diff | 95% CI of diff   | TOST p | Beyond p | KS D (p)       | Verdict |
| ----------------------------- | ----------------: | ----------------: | -----: | ---------------- | -----: | -------: | -------------- | ------- |
| Throughput (per h)            |    94.60 (0.8118) |    94.73 (0.8364) | +0.14% | -0.00% to +0.28% |  <1e-4 |   1.0000 | 0.097 (0.5710) | PASS    |
| Mean time in system (min)     |   1.001 (0.01203) |   1.000 (0.01268) | -0.06% | -0.26% to +0.14% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |
| Mean number in system         |   1.578 (0.01669) |   1.579 (0.01737) | +0.07% | -0.10% to +0.25% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |
| Dropped at full entry (per h) |    25.28 (0.8697) |    25.27 (0.8574) | -0.02% | -0.57% to +0.53% |  <1e-4 |   1.0000 | 0.063 (1.0000) | PASS    |
| Utilization, Loss servers     | 0.5260 (0.005562) | 0.5264 (0.005791) | +0.07% | -0.10% to +0.25% |  <1e-4 |   1.0000 | 0.070 (1.0000) | PASS    |

## Semantic mappings

- **Station**: A Ciw node (FIFO queue + c servers) is an Torvel Queue feeding a Processor with capacity c. A queue capacity of 0 omits the Queue and connects straight to the Processor, except at an entry station, where a Queue with no places and `whenFull: drop` passes arrivals to a free server and drops the rest (Erlang B).
- **Queue capacity**: Ciw `queue_capacities` counts waiting places only (node capacity = queue + servers); Torvel Queue capacity counts the same places, and a finished entity waits in its Processor slot.
- **Blocking**: Ciw Type I blocking (blocked customer keeps its server) = Torvel Processor holding a finished entity until downstream accepts. Blocked time is not busy time in either.
- **Arrivals at a full entry**: Ciw rejects an arrival that finds its first node full (queue full and every server busy). An Torvel entry Queue with `whenFull: drop` removes it and counts it in system.dropped. A finite entry queue may take arrivals only (Ciw would block a transfer from another station there) and has no shift. Dropped = rejections (Ciw) or drops (Torvel) in the window, per hour.
- **First arrival**: Torvel's Source creates its first entity at `startAt` = 0; Ciw samples the first inter-arrival. The generated script wraps each arrival distribution in `FirstAtZero` so both start with an arrival at t = 0.
- **Finite buffers with several feeders**: Both admit blocked customers in order of blocking time: Ciw's node blocked_queue, Torvel's WaitList (first refusal time, then refusal order, ahead of same-instant newcomers). A finite queue may be fed by any number of other stations, not by its own.
- **Routing**: Ciw routing matrix row (rest exits) = Torvel probability Router after the Processor (target chosen at service end; the entity waits for that target). Classes that route differently get a byAttribute Router on the `cls` attribute first.
- **Customer classes**: One Ciw class = one Torvel entity type with a `cls` attribute defaulting to its id, created by its own Source. Service times cannot depend on the class in Torvel, so they do not in the spec. Without priorities both serve FIFO across classes.
- **Priorities**: Ciw `priority_classes` (lower first, non-preemptive, at every node) = a `priority` number attribute on each entity type and Queues with discipline `{kind: priority, attribute: priority, order: lowestFirst}` (stable, so FIFO within a class). Every queue must be unbounded. Models with priorities also compare time in system per class, which priorities change while the overall mean barely moves.
- **Shifts**: Ciw `Schedule([c, 0], [onUntil, cycle], preemption=False)` = Torvel Schedule with one shift [0, onUntil) on the Processor (off shift it starts no new work; work in progress finishes). The queue must be unbounded because Ciw sizes a node with its current server count.
- **Distributions**: exponential(mean) = Exponential(rate = 1/mean); constant = Deterministic; uniform = Uniform; triangular = Triangular; empirical(values, weights) = Pmf; lognormal(mean, sd) = Lognormal(mean = mu, sd = sigma) with sigma² = ln(1 + sd²/mean²), mu = ln(mean) − sigma²/2 (Ciw takes the underlying normal's parameters); erlang(k, mean) = Erlang(rate = k/mean, num_phases = k).
- **Time base**: All times are minutes. Torvel rounds each sample to a 1 ms tick (half-even), negligible at minute scale. Both process events with t < horizon and measure over [warm-up, horizon).
- **KPIs**: Throughput = exits in the window per hour. Time in system = exit minus system arrival, for customers exiting in the window. Number in system, queue length and utilization are time averages over the window; utilization = busy server-time / (c x window). Ciw values are rebuilt from service and incomplete records; Torvel values are system.throughputPerHour, entity-type cycle times, system.wip, Queue occupancy and Processor calendar utilization.
