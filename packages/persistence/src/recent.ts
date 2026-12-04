import { mkdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "./atomic-write.ts";
import { serializeDocument } from "./document.ts";
import { readJsonFile } from "./json-file.ts";
import { PROJECT_FILE } from "./project-dir.ts";
import { defaultAppDataDir } from "./recovery.ts";

/** How many projects the list keeps; older ones fall off the end. */
export const RECENT_LIMIT = 10;

const RecentFile = z
  .object({
    recentVersion: z.literal(1),
    projects: z.array(
      z.object({ path: z.string(), name: z.string(), at: z.iso.datetime() }).strict(),
    ),
  })
  .strict();

export interface RecentProject {
  readonly path: string;
  readonly name: string;
  /** When it was last opened or saved. */
  readonly at: string;
  /** False when the folder (or its project.json) is gone: shown, but it cannot be opened. */
  readonly exists: boolean;
}

/**
 * Recently opened and saved project folders, newest first, in the app data folder
 * (`recent.json`), shared by every window, the CLI and agents. A damaged file reads as empty.
 */
export class RecentProjects {
  readonly file: string;
  private writing: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.file = file;
  }

  /** `<app data>/recent.json`, see `defaultAppDataDir`. */
  static atDefaultLocation(): RecentProjects {
    return new RecentProjects(join(defaultAppDataDir(), "recent.json"));
  }

  private async entries(): Promise<z.infer<typeof RecentFile>["projects"]> {
    const raw = await readJsonFile(this.file).catch(() => null);
    const parsed = RecentFile.safeParse(raw);
    return parsed.success ? parsed.data.projects : [];
  }

  /** Moves `dir` to the top of the list. Writes run one at a time, in call order. */
  record(dir: string, name: string): Promise<void> {
    const path = resolve(dir);
    const next = this.writing.then(async () => {
      const rest = (await this.entries()).filter((p) => p.path !== path);
      const projects = [{ path, name, at: new Date().toISOString() }, ...rest].slice(
        0,
        RECENT_LIMIT,
      );
      await mkdir(dirname(this.file), { recursive: true });
      await writeFileAtomic(this.file, serializeDocument({ recentVersion: 1, projects }));
    });
    this.writing = next.catch(() => undefined);
    return next;
  }

  async list(): Promise<readonly RecentProject[]> {
    await this.writing;
    const projects = await this.entries();
    return Promise.all(
      projects.map(async (p) => ({
        ...p,
        exists: await stat(join(p.path, PROJECT_FILE)).then(
          (s) => s.isFile(),
          () => false,
        ),
      })),
    );
  }
}
