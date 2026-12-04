import { FloatingPill } from "@torvel/ui";
import { t } from "../../locales/t.ts";
import { Anchored } from "../canvas/OverlayLayout.tsx";
import { usePackShown } from "./mesh-pack.ts";

/** The attribution the mesh pack's licence (CC BY 4.0) asks for, while its meshes are on screen. */
export function MeshCredits() {
  if (!usePackShown()) return null;
  return (
    <Anchored id="credits">
      <FloatingPill className="px-2 py-0.5 text-11 whitespace-nowrap text-muted-foreground">
        {t("scene.meshCredits")}
      </FloatingPill>
    </Anchored>
  );
}
