import { ResizablePanel, ResizablePanelGroup } from "@unbuilt/ui";
import { PerfProbe } from "../lib/perf-probe.tsx";
import { t } from "../locales/t.ts";
import { panelCollapsed } from "../state/panels.ts";
import { useUi } from "../state/ui-store.ts";
import { ConflictBar } from "./agent/ConflictBar.tsx";
import { Center } from "./Center.tsx";
import { CommandPalette } from "./CommandPalette.tsx";
import { useCommands } from "./commands.tsx";
import { Dock } from "./dock/Dock.tsx";
import { LeftRail } from "./LeftRail.tsx";
import { PanelBoundary } from "./PanelBoundary.tsx";
import { PanelCard, PanelHandle, RegisteredPanel } from "./PanelSplit.tsx";
import { PropertiesPanel } from "./properties/PropertiesPanel.tsx";
import { ShortcutsDialog, useGlobalShortcuts, useMenuCommands } from "./shortcuts.tsx";
import { Toolbar } from "./Toolbar.tsx";

export function Shell() {
  const leftCollapsed = useUi((s) => panelCollapsed(s.panels, "projects"));
  const dockCollapsed = useUi((s) => panelCollapsed(s.panels, "dock"));
  const commands = useCommands();
  useGlobalShortcuts(commands);
  useMenuCommands(commands);

  return (
    <div className="flex h-full flex-col bg-canvas">
      <PerfProbe id="toolbar">
        <Toolbar commands={commands} />
      </PerfProbe>
      <ConflictBar />
      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1 px-0.75 pb-0.75">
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
            <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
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
              <div className="h-11.5 shrink-0">
                <PanelCard>
                  <Dock />
                </PanelCard>
              </div>
            )}
          </main>
        </ResizablePanel>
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
      </ResizablePanelGroup>
      <CommandPalette commands={commands} />
      <ShortcutsDialog />
    </div>
  );
}
