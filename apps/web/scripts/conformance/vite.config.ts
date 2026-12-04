import { mergeConfig } from "vite";
import base from "../../vite.config.ts";

/**
 * The app's Vite config without HMR: other agents' edits must not reload a page halfway
 * through a scan. Edited files are still served fresh to the next page that loads them.
 */
export default mergeConfig(base, { server: { hmr: false } });
