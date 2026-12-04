# Expressions

Torvel has one expression language for every field that takes a computed number, duration, text or condition: router conditions, Assign values, Delay and Service times, and table lookups. It is small, typed and pure: no loops, no assignment, no I/O. Text is parsed and type-checked when the model is validated, so a run never meets a type error; errors carry the character offset they refer to.

The parser, printer and checker are `packages/model/src/expr/`; the engine evaluates the compiled form in `packages/engine/src/expr/`. Tests: `packages/model/test/expr.test.ts` (including the parse, print, parse identity property over random trees).

## Grammar

```
expr        := operand (binary-op operand)*   grouped by the precedence table below
operand     := "-" operand                    its operand extends over ^ only
             | "not" operand                  its operand extends over comparisons and arithmetic
             | "if" expr "then" expr "else" expr    the else branch extends as far right as it can
             | atom
binary-op   := "or" | "and" | "=" | "!=" | "<" | "<=" | ">" | ">="
             | "+" | "-" | "*" | "/" | "%" | "^"
atom        := number unit?                   5, 2.5, 1e-3, 30 s, 1.5 min
             | string                         "text", with \" and \\ escapes
             | "true" | "false"
             | name                           an entity attribute
             | function "(" (expr ("," expr)*)? ")"
             | "(" expr ")"
unit        := ms | s | min | h               (also sec, seconds, minutes, hr, hours, ...)
name        := identifier | "`" any text except ` "`"
```

Identifiers are letters, digits and `_`, not starting with a digit. Keywords (`and or not if then else true false`) are lower case and name an attribute only in backticks: `` `if` ``. A number followed by a unit is a duration literal; a number is never negative itself (`-3` is negation of `3`). Text is at most 4,000 characters and nests at most 64 levels.

| Precedence (loosest first) | Operators        | Grouping                      |
| -------------------------- | ---------------- | ----------------------------- |
| 1                          | `or`             | left                          |
| 2                          | `and`            | left                          |
| 3                          | `not` (prefix)   |                               |
| 4                          | `= != < <= > >=` | none: `a < b < c` is an error |
| 5                          | `+ -`            | left                          |
| 6                          | `* / %`          | left                          |
| 7                          | `-` (prefix)     |                               |
| 8                          | `^`              | right: `2^3^2` is `2^(3^2)`   |

So `-2^2` is `-(2^2)`, `not a = b` is `not (a = b)` and `1 + if c then 2 else 3 * 4` is `1 + (if c then 2 else (3 * 4))`.

The printer writes back the fewest brackets these rules need. For every tree, printing then parsing gives the same tree.

## Types

Every expression has exactly one of four types: **number**, **duration**, **text** and **condition** (a boolean).

| Form                       | Rule                                                                                            |
| -------------------------- | ----------------------------------------------------------------------------------------------- |
| `5`, `30 s`, `"a"`, `true` | number, duration, text, condition                                                               |
| attribute name             | its type in the entity types (number or text); a name typed differently in two types is refused |
| `- x`                      | number or duration, same type                                                                   |
| `x + y`, `x - y`, `x % y`  | both number, or both duration; same type                                                        |
| `x * y`                    | number × number is a number; number × duration (either order) is a duration                     |
| `x / y`                    | number / number and duration / number keep the left type; duration / duration is a number       |
| `x ^ y`                    | numbers only                                                                                    |
| `<  <=  >  >=`             | both number or both duration; a condition                                                       |
| `=  !=`                    | the same type on both sides; a condition                                                        |
| `and`, `or`, `not`         | conditions                                                                                      |
| `if c then a else b`       | `c` a condition; `a` and `b` the same type, which is the result                                 |

Functions (the table is closed; an unknown name is an error with the nearest known name):

| Function                                    | Arguments and result                                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `min(a, …)`, `max(a, …)`                    | one or more, all number or all duration; that type                                                                   |
| `abs(x)`                                    | number or duration; same type                                                                                        |
| `floor(x)`, `ceil(x)`, `round(x)`           | number; `round` takes ties to even                                                                                   |
| `sqrt(x)`, `ln(x)`, `exp(x)`                | number                                                                                                               |
| `now()`                                     | the model time, a duration                                                                                           |
| `random()`                                  | a uniform number in (0, 1)                                                                                           |
| `uniform(min, max)`                         | all number or all duration; that type                                                                                |
| `triangular(min, mode, max)`                | as above                                                                                                             |
| `exponential(mean)`                         | as above (the mean, not a rate)                                                                                      |
| `normal(mean, sd)`, `lognormal(mean, sd)`   | as above; `lognormal` takes the mean and sd of the value itself                                                      |
| `erlang(k, mean)`                           | `k` a whole number from 1 to 1,000; `mean` number or duration; the type of `mean`                                    |
| `lookup("table", "key", key, "value"[, d])` | table and column names written as text; `key` has the key column's type; result and `d` have the value column's type |

State functions read the running model. Only datasets and statistics may use them (elsewhere they are an error), and those fields may not draw random numbers, so observing never changes a run:

| Function                        | Result                                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `wip()`                         | entities in the system now, a number                                                                                             |
| `completed()`, `arrivals()`     | entities completed and arrived in the observation window, numbers                                                                |
| `contents("id")`                | entities inside object `id` now; for a resource pool, units in use                                                               |
| `entered("id")`, `exited("id")` | entities that entered and left flow object `id` in the observation window                                                        |
| `state("id")`                   | the object's state as text: `"busy"`, `"idle"`, `"blocked"`, `"starved"`, `"down"`, `"offShift"`, `"setup"`, `"waitingResource"` |

Table columns read as: number columns as numbers, duration columns as durations, and text, enum and object columns as text.

### Fields

Each field says which types it takes and whether there is an entity (only fields evaluated for an entity may name attributes):

| Field                                   | Takes                                                                        | Entity |
| --------------------------------------- | ---------------------------------------------------------------------------- | ------ |
| router condition case (`when`)          | condition                                                                    | yes    |
| Assign or source value (`expression`)   | the attribute's type                                                         | yes    |
| Delay `duration`, Service `processTime` | number (in the field's unit) or duration                                     | yes    |
| dataset `expr`, level statistic `value` | number, duration or condition; state functions, no draws                     | no     |
| tally statistic `value` and `when`      | number, duration or condition (`when`: condition); state functions, no draws | yes    |

### Statechart conditions

An agent's condition transitions and guards use the same grammar, read by the same parser (`parseGuard`), restricted to what a statechart evaluates: comparisons of a quantity with a number, joined by `and`. A quantity is one of the agent's variables, `neighbors()` or `neighbors(State)` (how many neighbours, in that state), `neighbor_share(…)` (what share of them) or `similar(variable)` (the share with the same value). Anything else (`or`, `not`, `if`, a unit, a variable on the right) is refused with its position. They are stored as comparisons, so models saved before this language load unchanged.

### System dynamics equations

Stock, flow and auxiliary equations keep the syntax of XMILE 1.0 (OASIS, 2015), the standard that system dynamics tools exchange, so imported models need no translation. The two languages share their arithmetic, comparisons, `and`, `or`, `not` and `if … then … else`; an equation also reads this language's `!=` (XMILE `<>`) and `%` (XMILE `MOD`).

### In the editor

Each field above is one text field. It is read as you type: a parse or type issue shows in the row's helper line with the full message as its tooltip, and Enter puts the caret where the issue is. Names that fit at the caret are listed below the field (attributes, functions and keywords; inside `lookup("` the tables, then that table's columns; inside `neighbors(` the agent's states). Arrow keys move through the list, Enter or Tab inserts, Escape closes it. A draft that does not read never reaches the model.

## Evaluation

- Durations are milliseconds at run time; a time field's value is rounded half to even to whole ticks. A time field whose value is negative or not finite fails the run with `expression_failed`, naming the object and field.
- `/` and `%` follow IEEE 754 (division by zero gives an infinity, which fails a time field). `%` keeps the sign of the left operand. `^` multiplies for whole exponents up to 1,024 and uses DetMath `exp` and `log` otherwise, so results are bit-identical across runtimes.
- An attribute the entity's type lacks, or a `lookup` key the table lacks (without a default), is **missing**. Missing propagates through every operator. A condition that is missing does not hold; an Assign whose value is missing leaves the attribute as it was; a time field that is missing fails the run.
- `and`, `or` and `if` evaluate left to right and stop once the result is known, so a branch not taken neither reads attributes nor draws random numbers.
- Random functions draw from the field's own stream (`(seed, object, purpose)`), one uniform per call except `erlang(k, …)`, which takes `k`. Draws happen in evaluation order.
- `lookup` uses the first row whose key matches.

## Migration

Router conditions were stored as `{ attribute, op, value }` before expressions. Such a case is read as the expression `attribute op value` (a text value quoted, a negative number as a negation), which behaves identically: an entity whose type lacks the attribute does not satisfy it.
