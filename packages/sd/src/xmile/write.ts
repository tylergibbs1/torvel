import type { LookupTable, SdModel } from "../schema.ts";
import { escapeXml } from "./xml.ts";

/** Writes a model as an XMILE 1.0 document (OASIS Standard, 2015) that `importXmile` reads back. */
export function exportXmile(model: SdModel, version: string): string {
  const lines: string[] = [];
  const el = (indent: number, name: string, text: string) =>
    lines.push(`${"  ".repeat(indent)}<${name}>${escapeXml(text)}</${name}>`);
  const extras = (v: { units?: string | undefined; doc?: string | undefined }) => {
    if (v.units !== undefined) el(4, "units", v.units);
    if (v.doc !== undefined) el(4, "doc", v.doc);
  };
  const gf = (indent: number, t: LookupTable, name?: string, units?: string) => {
    const pad = "  ".repeat(indent);
    const nameAttr = name === undefined ? "" : ` name="${escapeXml(name)}"`;
    const type = t.extrapolate ? "extrapolate" : "continuous";
    lines.push(`${pad}<gf${nameAttr} type="${type}">`);
    el(indent + 1, "xpts", t.points.map((p) => String(p[0])).join(","));
    el(indent + 1, "ypts", t.points.map((p) => String(p[1])).join(","));
    if (units !== undefined) el(indent + 1, "units", units);
    lines.push(`${pad}</gf>`);
  };
  const open = (kind: string, name: string) =>
    lines.push(`      <${kind} name="${escapeXml(name)}">`);

  lines.push('<?xml version="1.0" encoding="utf-8"?>');
  lines.push('<xmile version="1.0" xmlns="http://docs.oasis-open.org/xmile/ns/XMILE/v1.0">');
  lines.push("  <header>");
  el(2, "name", model.name);
  lines.push(`    <product version="${escapeXml(version)}">Torvel</product>`);
  el(2, "vendor", "Torvel");
  lines.push("  </header>");
  const method = model.method === "rk4" ? "RK4" : "Euler";
  lines.push(`  <sim_specs method="${method}" time_units="${escapeXml(model.time.units)}">`);
  el(2, "start", String(model.time.start));
  el(2, "stop", String(model.time.stop));
  el(2, "dt", String(model.time.dt));
  lines.push("  </sim_specs>");
  lines.push("  <model>");
  lines.push("    <variables>");
  for (const s of model.stocks) {
    open("stock", s.name);
    el(4, "eqn", String(s.initial));
    for (const f of s.inflows) el(4, "inflow", f);
    for (const f of s.outflows) el(4, "outflow", f);
    extras(s);
    lines.push("      </stock>");
  }
  for (const f of model.flows) {
    open("flow", f.name);
    el(4, "eqn", String(f.equation));
    extras(f);
    lines.push("      </flow>");
  }
  for (const a of model.auxes) {
    open("aux", a.name);
    el(4, "eqn", String(a.equation));
    if (a.lookup !== undefined) gf(4, a.lookup);
    extras(a);
    lines.push("      </aux>");
  }
  for (const p of model.parameters) {
    open("aux", p.name);
    el(4, "eqn", String(p.value));
    extras(p);
    lines.push("      </aux>");
  }
  for (const l of model.lookups) gf(3, l, l.name, l.units);
  lines.push("    </variables>");
  lines.push("  </model>");
  lines.push("</xmile>");
  return `${lines.join("\n")}\n`;
}
