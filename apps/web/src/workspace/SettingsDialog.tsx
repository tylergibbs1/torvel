import { SegmentedControl } from "@torvel/ui";
import type { ReactNode } from "react";
import { t } from "../locales/t.ts";
import { type ThemePreference, useUi } from "../state/ui-store.ts";
import { AgentAccessPanel } from "./agent/AgentAccessPanel.tsx";
import { FittedDialog } from "./FittedDialog.tsx";
import { KEYMAP_NAMES, type KeymapName } from "./keymap.ts";
import { KEYMAP_LABEL } from "./shortcuts.tsx";

/** Preferences in one place: theme, keyboard profile and agent access (`view.settings`, ⌘,). */
export function SettingsDialog() {
  const open = useUi((s) => s.modal.kind === "settings");
  const setOpen = useUi((s) => s.setSettingsOpen);
  const theme = useUi((s) => s.themePreference);
  const keymap = useUi((s) => s.keymap);
  return (
    <FittedDialog
      open={open}
      onOpenChange={setOpen}
      title={t("settings.title")}
      description={t("settings.description")}
    >
      <div className="flex flex-col gap-4 p-4" data-handle="settings">
        <Row label={t("settings.theme")}>
          <SegmentedControl<ThemePreference>
            aria-label={t("settings.theme")}
            data-handle="settings:theme"
            value={theme}
            onValueChange={(v) => useUi.getState().setTheme(v)}
            options={[
              { value: "system", label: t("settings.themeSystem") },
              { value: "light", label: t("settings.themeLight") },
              { value: "dark", label: t("settings.themeDark") },
            ]}
          />
        </Row>
        <Row label={t("settings.keymap")} hint={t("settings.keymapHint")}>
          <SegmentedControl<KeymapName>
            aria-label={t("settings.keymap")}
            data-handle="settings:keymap"
            value={keymap}
            onValueChange={(v) => useUi.getState().setKeymap(v)}
            options={KEYMAP_NAMES.map((k) => ({
              value: k,
              label: t(KEYMAP_LABEL[k]),
            }))}
          />
        </Row>
        <section className="flex flex-col gap-3 pt-4 hairline-t" aria-labelledby="settings-agents">
          <h3 id="settings-agents" className="text-13 font-semibold">
            {t("settings.agents")}
          </h3>
          <AgentAccessPanel />
        </section>
      </div>
    </FittedDialog>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="flex min-w-0 flex-col gap-0.5 pt-1">
        <span className="text-13 font-medium">{label}</span>
        {hint && <span className="text-12 text-muted-foreground">{hint}</span>}
      </div>
      {children}
    </div>
  );
}
