import { z } from "zod";
import type { Command } from "./command.ts";
import { abmRun, abmValidate } from "./commands/abm.ts";
import {
  agentCreateToken,
  agentListTokens,
  agentRevokeToken,
  sessionWhoami,
} from "./commands/agents.ts";
import { resultsDistribution, resultsSeries } from "./commands/analysis.ts";
import { dataExportTable, dataFitDistribution, dataImportTable } from "./commands/data.ts";
import { designGet } from "./commands/design.ts";
import { systemDoctor } from "./commands/doctor.ts";
import { dynamicsApply, dynamicsGet } from "./commands/dynamics.ts";
import { envReset, envStep } from "./commands/env.ts";
import {
  experimentCancel,
  experimentRun,
  experimentStatus,
  experimentStudy,
} from "./commands/experiment.ts";
import { historyList, historyRedo, historyRevert, historyUndo } from "./commands/history.ts";
import { hybridRun, hybridValidate } from "./commands/hybrid.ts";
import { jobCancel, jobStatus } from "./commands/job.ts";
import {
  layoutImportUnderlay,
  layoutScaleUnderlay,
  layoutStoreUnderlay,
  layoutUnderlayImage,
} from "./commands/layout.ts";
import {
  modelApply,
  modelDiff,
  modelGetObject,
  modelInspect,
  modelValidate,
} from "./commands/model.ts";
import { sampleModel } from "./commands/model-samples.ts";
import { movementRun } from "./commands/movement.ts";
import {
  resultsDashboardRemove,
  resultsDashboardSet,
  resultsDatasetRemove,
  resultsDatasetSet,
  resultsStatisticRemove,
  resultsStatisticSet,
} from "./commands/observe.ts";
import { pedestrianFundamentalDiagram, pedestrianRun } from "./commands/pedestrian.ts";
import {
  projectGet,
  projectInfo,
  projectNew,
  projectOpen,
  projectRecent,
  projectSave,
  sampleList,
  sampleOpen,
} from "./commands/project.ts";
import { resultsQuery } from "./commands/query.ts";
import { replayExport } from "./commands/replay.ts";
import { resultsCompare, resultsExport, resultsGet, resultsList } from "./commands/results.ts";
import {
  scenarioCreate,
  scenarioDelete,
  scenarioList,
  scenarioUpdate,
} from "./commands/scenario.ts";
import { sdConvert, sdRun, sdValidate } from "./commands/sd.ts";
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
import { viewCapture, viewCaptureReply } from "./commands/view.ts";
import {
  viewerAllow,
  viewerDisallow,
  viewerExportScenario,
  viewerParameters,
  viewerReset,
  viewerSet,
} from "./commands/viewer.ts";
import { workersConnect, workersDisconnect, workersList } from "./commands/workers.ts";
import { workspaceGet, workspacePublish } from "./commands/workspace.ts";
import { PresenceCommand } from "./presence-wire.ts";
import type { Registry } from "./session.ts";
import { ViewImage } from "./view.ts";

export const COMMANDS: readonly Command[] = [
  projectNew,
  projectOpen,
  projectSave,
  projectRecent,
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
  viewerParameters,
  viewerSet,
  viewerReset,
  viewerExportScenario,
  viewerAllow,
  viewerDisallow,
  simulationStart,
  simulationStatus,
  simulationStep,
  simulationAdvance,
  simulationHistory,
  simulationMotion,
  simulationCancel,
  experimentRun,
  experimentStudy,
  experimentStatus,
  experimentCancel,
  workersConnect,
  workersList,
  workersDisconnect,
  movementRun,
  pedestrianRun,
  pedestrianFundamentalDiagram,
  trafficRun,
  jobStatus,
  jobCancel,
  resultsList,
  resultsGet,
  resultsCompare,
  resultsExport,
  replayExport,
  resultsSeries,
  envReset,
  envStep,
  resultsDistribution,
  resultsQuery,
  resultsDatasetSet,
  resultsDatasetRemove,
  resultsStatisticSet,
  resultsStatisticRemove,
  resultsDashboardSet,
  resultsDashboardRemove,
  dataImportCsv,
  dataImportTable,
  dataExportTable,
  dataFitDistribution,
  layoutImportUnderlay,
  layoutScaleUnderlay,
  layoutStoreUnderlay,
  layoutUnderlayImage,
  sdValidate,
  sdRun,
  sdConvert,
  abmValidate,
  abmRun,
  hybridValidate,
  hybridRun,
  dynamicsGet,
  dynamicsApply,
  sampleModel,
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
  viewCapture,
  viewCaptureReply,
  systemVersion,
  systemDoctor,
];

function carriesImage(c: Command): boolean {
  return c.output instanceof z.ZodObject && c.output.shape.image === ViewImage;
}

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
    if (c.media === "image" && !carriesImage(c)) {
      throw new Error(`${c.name}: media "image" needs an output object whose image is ViewImage`);
    }
    byName.set(c.name, c);
  }
  return { get: (name) => byName.get(name), list: () => commands };
}
