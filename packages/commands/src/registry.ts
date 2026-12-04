import type { Command } from "./command.ts";
import {
  agentCreateToken,
  agentListTokens,
  agentRevokeToken,
  sessionWhoami,
} from "./commands/agents.ts";
import { designGet } from "./commands/design.ts";
import { experimentCancel, experimentRun, experimentStatus } from "./commands/experiment.ts";
import { historyList, historyRedo, historyRevert, historyUndo } from "./commands/history.ts";
import { jobCancel, jobStatus } from "./commands/job.ts";
import {
  modelApply,
  modelDiff,
  modelGetObject,
  modelInspect,
  modelValidate,
} from "./commands/model.ts";
import { pedestrianFundamentalDiagram, pedestrianRun } from "./commands/pedestrian.ts";
import {
  projectGet,
  projectInfo,
  projectNew,
  projectOpen,
  projectSave,
  sampleList,
  sampleOpen,
} from "./commands/project.ts";
import { resultsCompare, resultsExport, resultsGet, resultsList } from "./commands/results.ts";
import {
  scenarioCreate,
  scenarioDelete,
  scenarioList,
  scenarioUpdate,
} from "./commands/scenario.ts";
import {
  simulationAdvance,
  simulationCancel,
  simulationHistory,
  simulationMotion,
  simulationStart,
  simulationStatus,
  simulationStep,
} from "./commands/simulation.ts";
import {
  approvalAccept,
  approvalList,
  approvalReject,
  approvalWithdraw,
  auditList,
  catalogList,
  dataImportCsv,
  permissionsGet,
  permissionsSet,
} from "./commands/system.ts";
import { trafficRun } from "./commands/traffic.ts";
import { systemVersion } from "./commands/version.ts";
import { workspaceGet, workspacePublish } from "./commands/workspace.ts";
import { PresenceCommand } from "./presence-wire.ts";
import type { Registry } from "./session.ts";

export const COMMANDS: readonly Command[] = [
  projectNew,
  projectOpen,
  projectSave,
  projectInfo,
  projectGet,
  sampleList,
  sampleOpen,
  modelInspect,
  modelGetObject,
  modelValidate,
  modelApply,
  modelDiff,
  historyUndo,
  historyRevert,
  historyRedo,
  historyList,
  scenarioList,
  scenarioCreate,
  scenarioUpdate,
  scenarioDelete,
  simulationStart,
  simulationStatus,
  simulationStep,
  simulationAdvance,
  simulationHistory,
  simulationMotion,
  simulationCancel,
  experimentRun,
  experimentStatus,
  experimentCancel,
  pedestrianRun,
  pedestrianFundamentalDiagram,
  trafficRun,
  jobStatus,
  jobCancel,
  resultsList,
  resultsGet,
  resultsCompare,
  resultsExport,
  dataImportCsv,
  catalogList,
  designGet,
  auditList,
  approvalList,
  approvalAccept,
  approvalReject,
  approvalWithdraw,
  permissionsGet,
  permissionsSet,
  agentCreateToken,
  agentListTokens,
  agentRevokeToken,
  sessionWhoami,
  workspaceGet,
  workspacePublish,
  systemVersion,
];

/** Builds a registry, rejecting duplicate or malformed names at startup. */
export function createRegistry(commands: readonly Command[] = COMMANDS): Registry {
  const byName = new Map<string, Command>();
  for (const c of commands) {
    if (!/^[a-z]+\.[a-z_]+$/.test(c.name)) throw new Error(`Bad command name ${c.name}`);
    if (byName.has(c.name)) throw new Error(`Duplicate command ${c.name}`);
    const listed = PresenceCommand.safeParse(c.name).success;
    if (listed !== (c.presence !== null)) {
      throw new Error(
        `${c.name}: a presence rule and PRESENCE_COMMANDS must agree (rule: ${c.presence !== null}, listed: ${listed})`,
      );
    }
    byName.set(c.name, c);
  }
  return { get: (name) => byName.get(name), list: () => commands };
}
