import { IconButton, ResizablePanel, ResizablePanelGroup, Tooltip } from "@torvel/ui";
import { PanelRightOpen } from "lucide-react";
import { PerfProbe } from "../lib/perf-probe.tsx";
import { t } from "../locales/t.ts";
import { panelCollapsed } from "../state/panels.ts";
import { useUi } from "../state/ui-store.ts";
import { ConflictBar } from "./agent/ConflictBar.tsx";
import { Center } from "./Center.tsx";
import { CommandPalette } from "./CommandPalette.tsx";
import { propertiesShown, useCommands } from "./commands.tsx";
import { Dock } from "./dock/Dock.tsx";
import { LeftRail } from "./LeftRail.tsx";
import { PanelBoundary } from "./PanelBoundary.tsx";
import {
  CollapsedPanelBar,
  PanelCard,
  PanelHandle,
  persistUserLayout,
  RegisteredPanel,
} from "./PanelSplit.tsx";
import { PropertiesPanel } from "./properties/PropertiesPanel.tsx";
import { RunAnnouncer } from "./run-announcer.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { ShortcutsDialog, useGlobalShortcuts, useMenuCommands } from "./shortcuts.tsx";
import { Toolbar } from "./Toolbar.tsx";
import { useWindowTitle } from "./window-title.ts";

export function Shell() {
  const leftCollapsed = useUi((s) => panelCollapsed(s.panels, "projects"));
  const dockCollapsed = useUi((s) => panelCollapsed(s.panels, "dock"));
  const showProperties = useUi((s) =>
    propertiesShown(s.selection, panelCollapsed(s.panels, "properties")),
  );
  const commands = useCommands();
  useGlobalShortcuts(commands);
  useMenuCommands(commands);
  useWindowTitle();

  return (
    <div className="flex h-full flex-col bg-canvas">
      <PerfProbe id="toolbar">
        <Toolbar commands={commands} />
      </PerfProbe>
      <ConflictBar />
      <div className="flex min-h-0 flex-1 px-0.75 pb-0.75">
        <ResizablePanelGroup
          orientation="horizontal"
          className="min-h-0 flex-1"
          onLayoutChanged={persistUserLayout}
        >
          {!leftCollapsed && (
            <>
              <RegisteredPanel id="projects">
                <PerfProbe id="leftRail">
                  <PanelBoundary name="projects">
                    <LeftRail />
                  </PanelBoundary>
                </PerfProbe>
              </RegisteredPanel>
              <PanelHandle panel="projects" label={t("panel.resizeProjects")} />
            </>
          )}
          <ResizablePanel id="main" minSize={360}>
            <main className="flex h-full min-w-0 flex-col">
              <ResizablePanelGroup
                orientation="vertical"
                className="min-h-0 flex-1"
                onLayoutChanged={persistUserLayout}
              >
                <ResizablePanel id="center" minSize={160}>
                  <PanelCard stage>
                    <PerfProbe id="center">
                      <Center />
                    </PerfProbe>
                  </PanelCard>
                </ResizablePanel>
                {!dockCollapsed && (
                  <>
                    <PanelHandle panel="dock" label={t("panel.resizeDock")} />
                    <RegisteredPanel id="dock">
                      <PanelCard>
                        <PerfProbe id="dock">
                          <Dock />
                        </PerfProbe>
                      </PanelCard>
                    </RegisteredPanel>
                  </>
                )}
              </ResizablePanelGroup>
              {dockCollapsed && (
                <CollapsedPanelBar>
                  <Dock />
                </CollapsedPanelBar>
              )}
            </main>
          </ResizablePanel>
          {showProperties && (
            <>
              <PanelHandle panel="properties" label={t("panel.resizeProperties")} />
              <RegisteredPanel id="properties">
                <PerfProbe id="properties">
                  <PanelCard>
                    <PanelBoundary name="properties">
                      <PropertiesPanel />
                    </PanelBoundary>
                  </PanelCard>
                </PerfProbe>
              </RegisteredPanel>
            </>
          )}
        </ResizablePanelGroup>
        {!showProperties && <PropertiesRail />}
      </div>
      <CommandPalette commands={commands} />
      <ShortcutsDialog />
      <SettingsDialog />
      <RunAnnouncer />
    </div>
  );
}

/** Properties folded to a slim rail while nothing is selected; it opens the model's properties. */
function PropertiesRail() {
  const label = t("props.open");
  return (
    <div className="w-11 shrink-0">
      <PanelCard>
        <div className="flex justify-center pt-1">
          <Tooltip content={label} shortcut="Alt+Enter" side="left">
            <IconButton
              size="sm"
              label={label}
              data-handle="properties:open"
              icon={<PanelRightOpen />}
              onClick={() =>
                useUi
                  .getState()
                  .dispatchPanels({ type: "setCollapsed", id: "properties", collapsed: false })
              }
            />
          </Tooltip>
        </div>
      </PanelCard>
    </div>
  );
}
