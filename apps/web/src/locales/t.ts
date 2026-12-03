import { en } from "./en.gen.ts";

type Catalog = typeof en;
export type MessageId = keyof Catalog;

/** Placeholder names in a message, e.g. "Run {name} at {time}" → "name" | "time". */
type Placeholders<S extends string> = S extends `${string}{${infer P}}${infer Rest}`
  ? P | Placeholders<Rest>
  : never;
type Vars<K extends MessageId> = Record<Placeholders<Catalog[K]>, string | number>;
type Args<K extends MessageId> = [Placeholders<Catalog[K]>] extends [never] ? [] : [vars: Vars<K>];

/** Looks up a user-facing string. Missing ids or placeholders are type errors. */
export function t<K extends MessageId>(id: K, ...args: Args<K>): string {
  const template: string = en[id];
  const vars = args[0] as Record<string, string | number> | undefined;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? `{${name}}`));
}
