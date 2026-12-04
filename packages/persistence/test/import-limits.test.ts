import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IMPORT_LIMITS, ImportLimitError } from "@torvel/model";
import { afterAll, describe, expect, it } from "vitest";
import { importTableCsv, importTableXlsx, readImportFile } from "../src/index.ts";
import { xlsx } from "./fixtures/xlsx.ts";

// CSV and .xlsx files are untrusted input (SECURITY.md): each import limit is refused at the
// boundary with an error that names it.

const target = { id: "t", name: "T" };

const refusedFor = (limit: string) =>
  expect.objectContaining({ code: "too_large", limit, name: "TorvelError" });

const dir = await mkdtemp(join(tmpdir(), "torvel-limits-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("import limits", () => {
  it("stops a zip bomb while it inflates, whatever size the zip claims", async () => {
    // 80 MiB of zeros deflate to about 80 KiB; the directory claims 1 KiB.
    const bomb = xlsx({ Sheet: [["a"], [1]] }, [
      {
        name: "xl/media/zeros.bin",
        data: new Uint8Array(80 * 1024 * 1024),
        deflate: true,
        claimedSize: 1024,
      },
    ]);
    expect(bomb.length).toBeLessThan(IMPORT_LIMITS.fileBytes);
    const err = await importTableXlsx(bomb, target).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportLimitError);
    expect(err).toEqual(refusedFor("uncompressedBytes"));
    expect((err as Error).message).toMatch(/import limit uncompressedBytes/);
  });

  it("refuses a workbook with too many parts or too many bytes", async () => {
    const parts = Array.from({ length: IMPORT_LIMITS.zipEntries }, (_, i) => ({
      name: `xl/media/p${i}.txt`,
      data: "x",
    }));
    await expect(importTableXlsx(xlsx({ S: [["a"]] }, parts), target)).rejects.toEqual(
      refusedFor("zipEntries"),
    );
    await expect(
      importTableXlsx(new Uint8Array(IMPORT_LIMITS.fileBytes + 1), target),
    ).rejects.toEqual(refusedFor("fileBytes"));
  });

  it("refuses a sheet with too many columns", async () => {
    const wide = [Array.from({ length: IMPORT_LIMITS.columns + 1 }, (_, i) => `c${i}`)];
    await expect(importTableXlsx(xlsx({ S: wide }), target)).rejects.toEqual(refusedFor("columns"));
  });

  it("imports a formula cell as the value it was saved with, never evaluating it", async () => {
    const book = xlsx({
      S: [
        ["n", "label"],
        [{ formula: "1+1", cached: 7 }, { formula: 'HYPERLINK("http://example.invalid")' }],
      ],
    });
    const { table } = await importTableXlsx(book, target, [
      { from: "n", name: "n", type: "number" },
      { from: "label", name: "label", type: "string" },
    ]);
    expect(table?.rows).toEqual([[7, ""]]);
  });

  it("refuses an oversized CSV, one with too many rows, and one with too many columns", () => {
    expect(() => importTableCsv("a\n".repeat(IMPORT_LIMITS.fileBytes / 2 + 1), target)).toThrow(
      expect.objectContaining({ code: "too_large", limit: "fileBytes" }),
    );
    expect(() => importTableCsv("1\n".repeat(IMPORT_LIMITS.rows + 1), target)).toThrow(
      expect.objectContaining({ limit: "rows" }),
    );
    expect(() => importTableCsv(`${"x,".repeat(IMPORT_LIMITS.columns)}x\n`, target)).toThrow(
      expect.objectContaining({ limit: "columns" }),
    );
  });

  it("refuses a file on disk over the size limit before reading it", async () => {
    const big = join(dir, "big.csv");
    await writeFile(big, "");
    await truncate(big, IMPORT_LIMITS.fileBytes + 1);
    await expect(readImportFile(big)).rejects.toEqual(refusedFor("fileBytes"));
    const small = join(dir, "small.csv");
    await writeFile(small, "a\n1\n");
    expect((await readImportFile(small)).toString()).toBe("a\n1\n");
  });
});
