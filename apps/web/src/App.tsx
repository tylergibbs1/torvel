import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  RouterProvider,
} from "@tanstack/react-router";
import { ToastProvider, TooltipProvider } from "@unbuilt/ui";
import { useLayoutEffect } from "react";
import type { StoreApi } from "zustand";
import { PerfProbe } from "./lib/perf-probe.tsx";
import { type ModelState, ModelStoreProvider } from "./state/model-store.ts";
import { useUi } from "./state/ui-store.ts";
import { Shell } from "./workspace/Shell.tsx";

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
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <ModelStoreProvider store={modelStore}>
      <TooltipProvider>
        <ToastProvider theme={theme}>
          <PerfProbe id="app">
            <RouterProvider router={router} />
          </PerfProbe>
        </ToastProvider>
      </TooltipProvider>
    </ModelStoreProvider>
  );
}
