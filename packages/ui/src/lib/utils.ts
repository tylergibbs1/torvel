import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { fontSize, radii } from "../tokens.ts";

/** tailwind-merge taught Unbuilt's named type sizes and radii, so `text-12` overrides `text-sm`. */
const twMerge = extendTailwindMerge({
  extend: {
    theme: { radius: Object.keys(radii), text: Object.keys(fontSize) },
  },
});

/** shadcn's class combiner: clsx for conditionals, tailwind-merge so later classes win. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
