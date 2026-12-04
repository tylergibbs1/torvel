# Analysis and experiment methods

Which statistical method each analysis and experiment uses, why, where it comes from, and how it is validated. Every method here comes from a textbook or paper cited below (allowed sources under [CLEAN-ROOM.md](CLEAN-ROOM.md)); no vendor material was used. Results state their method, budget and uncertainty in the verdict style of [DESIGN.md](DESIGN.md) ("Comparisons and verdicts").

## Analysis (wave 4)

Three read commands analyse a batch run, and a fourth searches past results. Recording is opt-in, so runs without it are unchanged bit for bit (a test runs the same replication with and without recording and compares every metric and the trace): `simulation.start` takes `observe: {buckets, tallies}`.

**Two kinds of statistic, two kinds of interval.** A _time-persistent_ quantity (WIP, an object's occupancy) is averaged over time; a _per-entity_ tally (cycle time, time in an object, queue wait) is averaged over entities. Every output says which it is (`method: "time-weighted"` or `"per-entity"`). Across independent replications both get the usual Student-t interval on one value per replication. Within one long run, observations are autocorrelated and the sample variance understates the error, so the steady-state interval uses batch means (below), never the naive formula.

### Time series (`results.series`)

`observe.buckets` records, per equal bucket of [warm-up, horizon), the time-weighted mean of WIP and of every flow object's occupancy (the integral over the bucket divided by its width, so the plain average of bucket means is the time-weighted mean of the window; a test checks this against the engine's own WIP and occupancy means to 1e-9). The command returns the across-replication mean per bucket with a 95% Student-t band.

**Warm-up: MSER-5** (White 1997 [A1]; compared with four other truncation rules by White, Cobb and Spratt 2000 [A2], and among the rules Hoad, Robinson and Davies 2010 [A3] recommend automating). The series is averaged in batches of 5 (of 1 below 40 buckets), and the truncation d minimising Σ_{i>d}(x_i − x̄_d)² / (n − d)² is the suggestion. It runs on the replication-averaged series, which damps noise as Welch's procedure does. A minimum in the second half is reported as `reliable: false` (run longer), the rule White et al. give.

**Steady-state interval: non-overlapping batch means** (Schmeiser 1982 [A4]; Law, _Simulation Modeling and Analysis_, ch. 9 [A5]) on one replication: 20 contiguous batches (Schmeiser finds 10 to 30 enough; fewer than 10 values gives no interval), a Student-t interval on the batch means with 19 degrees of freedom. Its validity needs batches long enough that their means are nearly independent, so every interval carries a verdict: `independent` only when the batches are at least five correlation times long, (1 + r)/(1 − r) from the lag-1 autocorrelation r of the values (exact for AR(1)), and the lag-1 autocorrelation of the batch means is at most 2/√b. Otherwise `correlated`: the interval is likely too narrow. The command reports the interval over the full window and after the MSER cut.

Validation (heavy lane, `packages/experiments/test/batch-means-coverage.test.ts`), with the bars written before each run:

- AR(1), φ = 0.9, 20 000 values, 500 runs: coverage of the nominal 95% interval in [0.92, 0.975]; passed, with at most 15% of runs flagged.
- AR(1), φ = 0.99, batches of 100 values (shorter than the correlation time of about 200): the first check (lag-1 of the batch means alone) flagged 39 of 100 runs against a bar of more than 50, so it failed; it has little power with 20 batches. Adding the five-correlation-times rule, then re-registering the bar at more than 90 of 100, passed.
- MSER then batch means after an initial transient: the first design (φ = 0.99, 10 000 values) covered 0.73, because its batches were shorter than five correlation times, which the verdict now flags. Re-registered at φ = 0.95, 200 runs, bar 0.90: measured 0.885 (too little power at 200 runs). Third registration, 1000 runs: truncated coverage 0.901 passed, but the claim that truncation improves coverage is **dead**: the untruncated run covered 0.953. A small transient adds little bias over a long run, and MSER's data-dependent cut on autocorrelated output adds selection bias of its own. That is why `results.series` reports both intervals, and the test now guards both measured rates.
- MSER-5 on a known transient (bias 20·e^(−t/40), 2000 values): cut between 80 and 600 values and reliable; a series still drifting at the end is flagged unreliable.

### Distributions and percentiles (`results.distribution`)

`observe.tallies` keeps every per-entity observation in a **relative-accuracy sketch** (DDSketch, Masson, Rim and Lee 2019 [A6]): a positive value x falls in bin ⌈log_γ x⌉ with γ = (1 + α)/(1 − α), α = 1%, and the bin reports 2γ^i/(γ + 1). Any quantile read from it is within 1% of the exact sample value of the same rank, x_(⌊p(n − 1)⌋); zeros are counted apart and count, sum, min and max are exact. Sketches merge exactly across replications, take memory proportional to the log of the value range rather than the number of entities, and use DetMath's log and exp, so they are bit-identical across runtimes. Chosen over t-digest (no worst-case bound) and KLL (rank error, probabilistic) because a deterministic relative error on the value is what a lead-time percentile needs. Tests check the bound at every percentile 0..100 on exponential, lognormal and zero-inflated samples of 20 000 values, that merging equals recording together, and that each sketch's count equals the engine's own count for the same tally.

Percentiles come two ways. _Pooled_ reads one percentile from the merged sketch of every observation: a point estimate within 1%, but with no interval, since observations within a run are dependent. _Across replications_ takes the percentile in each replication and gives their mean with a 95% Student-t interval: the interval to quote, valid because replications are independent. The histogram has equal-width bins over [min, max] filled from the sketch, so a count can sit one bin off when an observation is within 1% of a bin edge.

### Run database (`results.query`)

A read-only, typed query over the project's stored runs and experiments and this session's: kind, scenario (or experiment arm), experiment-name substring, creation range, a patch (an arm that sets `objectId.path` to a value) and up to five metric predicates on the mean, combined with AND, newest first and paged. Each row is a run or one experiment arm with the mean of each requested metric. **Deviation from [PARITY.md](PARITY.md):** the plan named an embedded SQLite file with read-only SQL. A typed filter gives agents the questions they ask (which runs met 40 per hour, which arms ran two assemblers) while every input is parsed by zod at the edge, nothing can write, and no SQL dialect becomes part of the agent surface. It scans at most the newest 500 results and says when it stopped there.

### Export

The new data travels with the run: `results.export` as JSON includes each replication's `series` and `tallies`, `results.series` returns CSV with `format: "csv"`, and the GUI panels (`SeriesPanel`, `DistributionPanel` in `apps/web/src/workspace/results/AnalysisPanels.tsx`) draw the time plot with its band and warm-up mark and the histogram with its percentiles.

## Experiments (wave 5)

All of these are one command, `experiment.study` (MCP `experiment_study`), so the GUI, the CLI and agents run the same code. A study varies **factors** (a model field: `objectId` + `path`, with a continuous, integer or categorical domain) on top of a scenario. Every design point becomes a candidate arm, every arm runs the same seed list (replication i of every point uses seed `baseSeed + i`, common random numbers), and the result is stored as an ordinary experiment result with a `study` block: the definition, the analysis, a statement in the verdict style (method, budget, finding, uncertainty) and the references. The baseline (the scenario unchanged) always runs too, so every point has a paired difference against it. The design itself is seeded by `designSeed` through PCG32 substreams, so the same definition gives the same points and the same result bit for bit, whatever the number of workers (results are stored by arm and replication, never by completion order). Algorithms work in the unit cube; integer and categorical factors own equal cells of it.

Budgets are bounded in the schema: at most 1000 design points and 250 000 replication runs per study, counted before anything runs (`studyPoints`).

### Parameter sweep

- **Grid**: full factorial, `levels` evenly spaced values per continuous factor (both ends included), every integer up to `levels` of them, every category.
- **Latin hypercube** (McKay, Beckman and Conover 1979 [E1]): `points` points; each factor's range is cut into `points` equal strata, each stratum used exactly once, with a uniform position inside it and an independent random permutation per factor. Chosen over plain random sampling because it covers every factor's range evenly at any budget.
- A sweep names no winner. Points carry 95% Student-t intervals and paired differences against the baseline; selecting among them is the optimize study's job.

### Monte Carlo over uncertain parameters

Two levels: outer samples of the uncertain factors (each drawn from its `distribution`: uniform, triangular or a normal truncated to the domain by inversion), inner replications per sample. Reported per metric: the grand mean with a Student-t interval over the sample means, quantiles (5, 25, 50, 75, 95%) and a histogram of the sample means (Freedman–Diaconis bins, Sturges fallback [E15, E16]), and a **one-way random-effects variance split** [E13, E14]: noise = the mean within-sample variance; parameter = var(sample means) − noise × mean(1/Rᵢ), floored at 0; `parameterShare` = parameter / total. With fewer than two inner replications the noise cannot be estimated and the share is null rather than guessed.

### Sensitivity: Morris screening

Morris (1991) [E2] one-at-a-time trajectories: `trajectories` random starts on a `levels`-level grid, each moving every factor once by Δ = levels / (2(levels − 1)). Influence is **μ\*** (mean absolute elementary effect, Campolongo, Cariboni and Saltelli 2007 [E3]) with μ and σ, each effect in output units per full range of the factor, and a 95% percentile bootstrap interval of μ\* over trajectories (1000 resamples). Cost: r(d + 1) points. For integer factors the effect divides by the step the model actually took, not the design's Δ (a regression test pins this: a two-level integer factor otherwise reads 1.5× too strong). Screening ranks; it does not apportion variance.

### Sensitivity: Sobol indices

Saltelli et al. (2010) [E4] design: two N × d sample matrices A and B and d matrices A_B^(i) (A with column i from B), N(d + 2) points. First-order index S_i by the Saltelli 2010 estimator, (1/N) Σ f(B)(f(A_B^(i)) − f(A)) / V; total index S_Ti by Jansen (1999) [E5], (1/2N) Σ (f(A) − f(A_B^(i)))² / V, with V the variance of f over A and B. 95% percentile bootstrap intervals over the N row groups (`bootstrap` resamples, default 500). **Documented sample sizes:** `baseSamples` N between 16 and 512, default 64, so a 5-factor study costs 448 points; Saltelli et al. recommend N in the hundreds to thousands for stable totals, which is why every index carries its interval. On a stochastic simulation the point means carry noise; the statement reports the noise share of the output variance, since noise inflates total indices. Validated on Ishigami (a = 7, b = 0.1, [E6]) at N = 4096: every index within 0.05 of its analytic value and at least 5 of 6 analytic values inside their intervals; on an additive function S1 = ST within 0.05.

### Optimization

**Search: CMA-ES with margin.** CMA-ES (Hansen and Ostermeier 2001 [E7]; default parameters from Hansen's tutorial [E8]) is the standard robust black-box optimizer for continuous problems: rank-based (so only the order of points matters, which makes it insensitive to the objective's scale and to monotone noise), invariant to rotations, and nearly parameter-free. Integer and categorical factors use the margin of Hamano et al. (2022) [E9], which lower-bounds the probability of leaving a discrete cell so the search cannot freeze on one integer. Chosen over Bayesian optimization with a GP surrogate because the search budget here is hundreds of points rather than tens, CMA-ES scales without a surrogate's cubic cost, and its behaviour is reproducible bit for bit from a seed with only `sqrt` (Jacobi eigendecomposition) and DetMath. **Constraints** use Deb's feasibility rule on the point means: any point meeting every constraint ranks above any point that does not, infeasible points rank by their total relative violation. Each point runs the study's `replications`; CMA-ES then needs only ranks.

**Selection: Kim and Nelson's KN.** The best points of a noisy search are biased upwards (the winner's curse), so the search's best is not the answer. Up to `finalists` distinct feasible points go to KN (Kim and Nelson 2001 [E10]), a fully sequential indifference-zone procedure: first-stage variances of the _pairwise differences_, η = ½[(2α/(k − 1))^(−2/(n₀ − 1)) − 1], h² = 2η(n₀ − 1), and elimination when a point's mean trails another's by more than W = max(0, δ/(2r)(h²S²/δ² − r)). Using variances of differences is what keeps the guarantee under common random numbers, and CRN in turn shrinks those variances so KN stops sooner (the PCS simulation below needed 204 replications on average with ρ = 0.5 against 391 independent). **Guarantee stated in every result:** probability of correct selection ≥ 1 − α when the best finalist beats the others by at least the indifference zone δ, for normal observations. When KN reaches `maxReplications` it says so and lists the points still in contention rather than naming one. OCBA (Chen et al. 2000 [E11]) was considered: it maximizes PCS for a fixed budget but gives no guarantee, and agents need the guarantee. Constraints on the selected point are re-checked on their 95% intervals and reported.

### Calibration

**ABC population Monte Carlo** (Beaumont, Cornuet, Marin and Robert 2009 [E12]; ABC-SMC of Toni et al. 2009 [E17]) with the adaptive tolerance and particle retention of Lenormand, Jabot and Deffuant (2013) [E18]. Each generation proposes ⌈particles / acceptRate⌉ points (from the prior in generation 0, then by perturbing weighted particles with a Gaussian kernel of twice their weighted covariance), runs each with the study's replications, and keeps the `particles` closest of the old and new particles together, so the tolerance only falls. Importance weights are prior / Σ w_j K. The distance is the root mean square of the scaled residuals (replication mean − observed) / scale over the targets (scale defaults to |observed|). The result is an **approximate posterior**: weighted mean, sd and 2.5/50/97.5% quantiles per factor, and the closest point's residuals. **Identifiability:** a factor whose posterior sd stays above 0.7 of its prior sd is flagged "not identified" (the targets barely constrain it), which is how a non-unique fit is reported instead of a spurious best value. Chosen over Bayesian optimization on a discrepancy because it returns uncertainty, not just a minimizer, and needs no surrogate; Kennedy and O'Hagan's model-discrepancy calibration [E19] is out of scope (it needs a GP emulator and field data in more than summary form).

### Replications until a precision target

Law's sequential procedure [E20, §9.4.1]: run `initialReplications` (default 10, Law's recommended minimum) on every arm, then add one replication to all arms at a time until every tracked metric's 95% half-width is at most the target: absolute, or relative γ via Law's adjusted γ/(1 + γ) so the actual relative error is at most γ. All arms run the same seeds in lockstep, so they stay paired. The statement notes that sequential stopping can make the nominal 95% slightly optimistic with a small first stage, and says when `maxReplications` ran out instead.

### Validation (all seeded, bounded run time)

Each bar was written in the test before its first run; failures are recorded rather than the bar moved.

| What                                 | Test                                                          | Bar                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sobol on Ishigami, additive function | `packages/experiments/test/study-sensitivity.test.ts` (heavy) | indices within 0.05, ≥ 5 of 6 true values inside their 95% intervals                                                                                                                                                                                                                     |
| Morris known effects                 | `study-design.test.ts`                                        | linear coefficients recovered exactly; ranking correct; integer factors divided by their real step                                                                                                                                                                                       |
| LHS, grid, priors                    | `study-design.test.ts`                                        | exact stratification; decode round-trips; prior densities integrate to 1                                                                                                                                                                                                                 |
| CMA-ES known optima                  | `study-cmaes.test.ts`                                         | sphere d = 5 to 1e−8 in 3000 evaluations; shifted Rosenbrock d = 4; mixed-integer optimum hit exactly in the integers                                                                                                                                                                    |
| KN probability of correct selection  | `study-kn.test.ts` (heavy)                                    | PCS ≥ 0.95 − 3 Monte Carlo s.e. over 1000 macro-replications, independent (0.965) and CRN-correlated (0.971)                                                                                                                                                                             |
| ABC known posterior                  | `study-abc.test.ts`                                           | conjugate normal mean: posterior mean within 0.1 prior sd, sd within 30%; an ignored factor stays "not identified"                                                                                                                                                                       |
| End to end on M/M/c (Erlang C)       | `study-known.test.ts` (heavy)                                 | optimize selects c = 5 (fewest servers with mean wait ≤ 15 s); calibrate's 95% interval covers the true arrival rate and flags the unidentifiable service time; Monte Carlo attributes > 80% of throughput variance to the uncertain arrival rate; Morris ranks service time above slots |

Recorded misses: a noisy-sphere CMA-ES bar (final mean within 0.05 of the optimum under N(0, 0.1) noise) failed at the default population and was dropped; that is why selection among finalists uses KN on more replications rather than trusting the search's last mean. A first ABC version with a fixed acceptance quantile failed its posterior-sd bar (0.092 against 0.05) and was replaced by Lenormand's retention scheme, which passed on the same seed and five fresh ones.

## References

DOIs were checked against OpenAlex.

- [E1] McKay, Beckman & Conover (1979). A comparison of three methods for selecting values of input variables in the analysis of output from a computer code. Technometrics. doi:10.1080/00401706.1979.10489755
- [E2] Morris (1991). Factorial sampling plans for preliminary computational experiments. Technometrics. doi:10.1080/00401706.1991.10484804
- [E3] Campolongo, Cariboni & Saltelli (2007). An effective screening design for sensitivity analysis of large models. Environmental Modelling & Software. doi:10.1016/j.envsoft.2006.10.004
- [E4] Saltelli, Annoni, Azzini, Campolongo, Ratto & Tarantola (2010). Variance based sensitivity analysis of model output. Design and estimator for the total sensitivity index. Computer Physics Communications. doi:10.1016/j.cpc.2009.09.018
- [E5] Jansen (1999). Analysis of variance designs for model output. Computer Physics Communications. doi:10.1016/s0010-4655(98)00154-4
- [E6] Ishigami & Homma (1990). An importance quantification technique in uncertainty analysis for computer models. Proc. ISUMA '90.
- [E7] Hansen & Ostermeier (2001). Completely derandomized self-adaptation in evolution strategies. Evolutionary Computation. doi:10.1162/106365601750190398
- [E8] Hansen (2016). The CMA evolution strategy: a tutorial. arXiv:1604.00772
- [E9] Hamano, Saito, Nomura & Shirakawa (2022). CMA-ES with margin: lower-bounding marginal probability for mixed-integer black-box optimization. GECCO. doi:10.1145/3512290.3528827
- [E10] Kim & Nelson (2001). A fully sequential procedure for indifference-zone selection in simulation. ACM TOMACS. doi:10.1145/502109.502111
- [E11] Chen, Lin, Yücesan & Chick (2000). Simulation budget allocation for further enhancing the efficiency of ordinal optimization. Discrete Event Dynamic Systems. doi:10.1023/a:1008349927281
- [E12] Beaumont, Cornuet, Marin & Robert (2009). Adaptive approximate Bayesian computation. Biometrika. doi:10.1093/biomet/asp052
- [E13] Searle, Casella & McCulloch (1992). Variance Components. Wiley. doi:10.1002/9780470316856
- [E14] Song, Nelson & Pegden (2014). Advanced tutorial: input uncertainty quantification. Winter Simulation Conference. doi:10.1109/wsc.2014.7019886
- [E15] Freedman & Diaconis (1981). On the histogram as a density estimator: L2 theory. doi:10.1007/bf01025868
- [E16] Sturges (1926). The choice of a class interval. JASA. doi:10.1080/01621459.1926.10502161
- [E17] Toni, Welch, Strelkowa, Ipsen & Stumpf (2009). Approximate Bayesian computation scheme for parameter inference and model selection in dynamical systems. J. R. Soc. Interface. doi:10.1098/rsif.2008.0172
- [E18] Lenormand, Jabot & Deffuant (2013). Adaptive approximate Bayesian computation for complex models. Computational Statistics. doi:10.1007/s00180-013-0428-3
- [E19] Kennedy & O'Hagan (2001). Bayesian calibration of computer models. JRSS B. doi:10.1111/1467-9868.00294
- [E20] Law. Simulation Modeling and Analysis (textbook): ch. 9 output analysis, §9.4.1 sequential procedure, ch. 11 common random numbers.
- Normal CDF: rational approximation of erfc from Press et al., Numerical Recipes, 3rd ed., §6.2 (formula only).

- [A1] White (1997). An effective truncation heuristic for bias reduction in simulation output. Simulation. doi:10.1177/003754979706900601
- [A2] White, Cobb & Spratt (2000). A comparison of five steady-state truncation heuristics for simulation. Winter Simulation Conference. doi:10.1109/wsc.2000.899843
- [A3] Hoad, Robinson & Davies (2010). Automating warm-up length estimation. Journal of the Operational Research Society. doi:10.1057/jors.2009.87
- [A4] Schmeiser (1982). Batch size effects in the analysis of simulation output. Operations Research. doi:10.1287/opre.30.3.556
- [A5] Law (2015). Simulation Modeling and Analysis, 5th ed., ch. 9 (output analysis for a single system). McGraw-Hill.
- [A6] Masson, Rim & Lee (2019). DDSketch: a fast and fully-mergeable quantile sketch with relative-error guarantees. Proceedings of the VLDB Endowment. doi:10.14778/3352063.3352135
