import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Kpi, KpiSamples } from "./kpis.ts";

export const VENV_ENV = "CIW_VENV";
/** Ciw seeds replication i with BASE_SEED + i (its own RNG; independent of Torvel's). */
export const CIW_BASE_SEED = 1;

export interface OracleVersions {
  readonly python: string;
  readonly ciw: string;
  readonly numpy: string;
  readonly networkx: string;
}

/** Resolves the venv Python from the environment, with a message that says how to fix it. */
export function venvPython(env: NodeJS.ProcessEnv): string {
  const venv = env[VENV_ENV];
  const howTo = `Create one with:\n  python3 -m venv <dir> && <dir>/bin/python -I -m pip install ciw==3.2.7\nthen run:\n  ${VENV_ENV}=<dir> pnpm validate:ciw`;
  if (venv === undefined || venv === "")
    throw new Error(
      `${VENV_ENV} is not set. It must point to a Python venv with ciw==3.2.7.\n${howTo}`,
    );
  const python = join(venv, "bin", "python");
  if (!existsSync(python))
    throw new Error(`${VENV_ENV}=${venv} has no bin/python; it is not a venv.\n${howTo}`);
  return python;
}

/** Runs a generated Ciw script in isolated mode (-I) and reads its per-replication KPIs. */
export async function runCiw(
  python: string,
  script: string,
  outJson: string,
  replications: number,
  kpis: readonly Kpi[],
): Promise<{ samples: KpiSamples; versions: OracleVersions }> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      python,
      ["-I", script, String(replications), String(CIW_BASE_SEED), outJson],
      {
        stdio: ["ignore", "inherit", "inherit"],
      },
    );
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`Ciw script ${script} exited with ${code}`)),
    );
  });
  const raw = JSON.parse(readFileSync(outJson, "utf8")) as {
    oracle: OracleVersions;
    kpis: Record<string, number[]>;
  };
  for (const k of kpis) {
    const values = raw.kpis[k.id];
    if (values?.length !== replications || values.some((v) => !Number.isFinite(v)))
      throw new Error(`Ciw output for ${k.id} is missing or not finite`);
  }
  return { samples: raw.kpis, versions: raw.oracle };
}
