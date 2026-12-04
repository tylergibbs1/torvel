import { en } from "./en.gen.ts";

/**
 * A message that shows a count. `count` selects the form (Intl.PluralRules, English: one/other),
 * so "1 change" and "3 changes" come from one id. Any message with `{count}` must be this shape.
 */
export interface PluralMessage {
  readonly one: string;
  readonly other: string;
}
export type Message = string | PluralMessage;

type Catalog = typeof en;
export type MessageId = keyof Catalog;

/** Placeholder names in a message, e.g. "Run {name} at {time}" → "name" | "time". */
type Placeholders<S> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | Placeholders<Rest>
  : never;
type MessageText<M> = M extends PluralMessage ? M["one"] | M["other"] : M;
type Vars<M> = M extends PluralMessage
  ? Record<Exclude<Placeholders<MessageText<M>>, "count">, string | number> & { count: number }
  : Record<Placeholders<M>, string | number>;
/** A plain string with `{count}` cannot be called: give it one/other forms (see BareCountIds). */
type Args<M> = M extends PluralMessage
  ? [vars: Vars<M>]
  : "count" extends Placeholders<M>
    ? [vars: never]
    : [Placeholders<M>] extends [never]
      ? []
      : [vars: Vars<M>];

/** Ids of plain-string messages that show `{count}`. Must stay empty; see the assertion below. */
type BareCountIds = {
  [K in MessageId]: Catalog[K] extends string
    ? "count" extends Placeholders<Catalog[K]>
      ? K
      : never
    : never;
}[MessageId];
/** Fails typecheck, naming the ids, when a message shows `{count}` without plural forms. */
export const EVERY_COUNT_HAS_PLURAL_FORMS: [BareCountIds] extends [never]
  ? true
  : { "messages with {count} need one/other forms": BareCountIds } = true;

const pluralRules = new Intl.PluralRules("en");

/** Looks up a user-facing string. Missing ids, placeholders or plural counts are type errors. */
export function t<K extends MessageId>(id: K, ...args: Args<Catalog[K]>): string {
  const message: Message = en[id];
  const vars = args[0] as Record<string, string | number> | undefined;
  const template =
    typeof message === "string"
      ? message
      : pluralRules.select(Number(vars?.count)) === "one"
        ? message.one
        : message.other;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    if (value === undefined) return `{${name}}`;
    return name === "count" ? countFormat.format(Number(value)) : String(value);
  });
}
const countFormat = new Intl.NumberFormat("en-US");

/** Ids of messages without placeholders: safe to pass around and call `t(id)` on. */
export type PlainMessageId = {
  [K in MessageId]: Catalog[K] extends string
    ? [Placeholders<Catalog[K]>] extends [never]
      ? K
      : never
    : never;
}[MessageId];

const placeholdersOf = (s: string) => new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
/**
 * A number placeholder followed by a plural noun ("{n} errors"): reads "1 errors" for one. Number
 * placeholders are `{n}` and the names below; a name like `{name}` is followed by verbs ("serves").
 */
const NUMBER_THEN_PLURAL_NOUN =
  /\{(?:n|total|done|reps|errors|warnings|scenarios|seeds|runs|\w*Count)\} (?!\w+ss\b)[a-z]+s\b/;

/**
 * What the type check cannot see in a catalog: count shapes that read wrong for 1, and plural
 * forms that disagree. Run over en.json by a test; returns one line per problem.
 */
export function catalogProblems(catalog: Readonly<Record<string, Message>>): string[] {
  return Object.entries(catalog).flatMap(([id, m]): string[] => {
    if (typeof m === "string") {
      if (placeholdersOf(m).has("count")) return [`${id}: {count} needs { one, other } forms`];
      if (NUMBER_THEN_PLURAL_NOUN.test(m))
        return [`${id}: a number before a plural noun needs { one, other } forms with {count}`];
      return [];
    }
    if (!placeholdersOf(m.other).has("count")) return [`${id}: the other form must show {count}`];
    const one = placeholdersOf(m.one);
    one.add("count");
    const other = placeholdersOf(m.other);
    const same = one.size === other.size && [...one].every((p) => other.has(p));
    return same ? [] : [`${id}: one and other must use the same placeholders`];
  });
}
