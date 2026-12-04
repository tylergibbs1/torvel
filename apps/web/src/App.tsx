import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  RouterProvider,
} from "@tanstack/react-router";
import { FieldMessagesProvider, ToastProvider, TooltipProvider } from "@torvel/ui";
import { useLayoutEffect, useMemo } from "react";
import type { StoreApi } from "zustand";
import { PerfProbe } from "./lib/perf-probe.tsx";
import { FIELD_MESSAGES } from "./locales/field-messages.ts";
import { type ModelState, ModelStoreProvider } from "./state/model-store.ts";
import { useUi } from "./state/ui-store.ts";
import { Shell } from "./workspace/Shell.tsx";
import { syncNativeTheme } from "./workspace/titlebar.ts";
import { stageOf, toastOffset } from "./workspace/toast-offset.ts";

const rootRoute = createRootRoute();
const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: Shell,
});
/** Component gallery; only registered in dev builds. */
const kitRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/kit",
  component: lazyRouteComponent(() => import("./kit/KitGallery.tsx"), "KitGallery"),
});
const router = createRouter({
  routeTree: rootRoute.addChildren(
    import.meta.env.DEV ? [workspaceRoute, kitRoute] : [workspaceRoute],
  ),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

export function App({ modelStore }: { modelStore: StoreApi<ModelState> }) {
  const theme = useUi((s) => s.theme);
  const panels = useUi((s) => s.panels);
  const selection = useUi((s) => s.selection);
  const stage = useUi((s) => stageOf(s.tab));
  const offset = useMemo(() => toastOffset(panels, selection, stage), [panels, selection, stage]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    syncNativeTheme(theme);
  }, [theme]);

  return (
    <ModelStoreProvider store={modelStore}>
      <TooltipProvider>
        <FieldMessagesProvider messages={FIELD_MESSAGES}>
          <ToastProvider theme={theme} offset={offset}>
            <PerfProbe id="app">
              <RouterProvider router={router} />
            </PerfProbe>
          </ToastProvider>
        </FieldMessagesProvider>
      </TooltipProvider>
    </ModelStoreProvider>
  );
}
