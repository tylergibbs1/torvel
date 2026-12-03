type ClassValue = string | false | null | undefined;

/** Joins truthy class names. Order is preserved so later classes win in Tailwind. */
export function cx(...values: ClassValue[]): string {
  let out = "";
  for (const value of values) {
    if (value) out = out ? `${out} ${value}` : value;
  }
  return out;
}
