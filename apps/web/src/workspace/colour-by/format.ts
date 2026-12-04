import { fmt, fmtSigned } from "../../lib/format.ts";
import { t } from "../../locales/t.ts";
import type { ObjectEncoding, PathEncoding, Unit } from "./field.ts";

/** An encoded value as hover/callout text, with its unit. */
export function formatEncoded(unit: Unit, e: ObjectEncoding | PathEncoding): string {
  switch (unit) {
    case "state":
      return "state" in e && e.state ? t(`state.${e.state}`) : "";
    case "percent":
      return t("colour.value.percent", { n: fmt(e.value * 100, 0) });
    case "entities":
      return t("colour.value.entities", { n: fmt(e.value, 0) });
    case "perHour":
      return t("colour.value.perHour", { n: fmt(e.value, 1) });
    case "points":
      return t("colour.value.points", { n: fmtSigned(e.value * 100, 1) });
    case "share":
      return t("colour.value.share", { n: fmtSigned(e.value * 100, 0) });
  }
}

/** A legend tick for a scale value. */
export function formatTick(unit: Unit, v: number): string {
  switch (unit) {
    case "percent":
      return `${fmt(v * 100, 0)}%`;
    case "points":
      return `${fmtSigned(v * 100, 0)} pp`;
    case "share":
      // Signed: starved below zero, blocked above, so the two ends never read the same.
      return `${fmtSigned(v * 100, 0)}%`;
    case "perHour":
      return `${fmt(v, 0)}/h`;
    case "entities":
      return fmt(v, 0);
    case "state":
      return "";
  }
}
