import { IMPORT_LIMITS, ImportLimitError } from "@torvel/model";
import { describe, expect, it } from "vitest";
import { readFailure, readTableFile } from "../src/data/table-import.ts";

// The editor reads a picked file in the page: the same import limits apply there, worded.

describe("reading a picked file within the import limits", () => {
  it("refuses a file over the size limit before reading it, and says so", async () => {
    const big = new File([new Uint8Array(IMPORT_LIMITS.fileBytes + 1)], "big.xlsx");
    const err = await readTableFile(big).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportLimitError);
    expect(readFailure(err)).toBe(
      `The file is larger than ${IMPORT_LIMITS.fileBytes.toLocaleString()} bytes, the most an import reads`,
    );
  });

  it("refuses a tab-separated file with too many columns", async () => {
    const wide = new File([`${"a\t".repeat(IMPORT_LIMITS.columns)}a\n`], "wide.tsv");
    await expect(readTableFile(wide)).rejects.toMatchObject({ limit: "columns" });
  });

  it("refuses a workbook that is not a zip", async () => {
    const fake = new File(["a,b\n"], "fake.xlsx");
    await expect(readTableFile(fake)).rejects.toMatchObject({ code: "invalid_input" });
  });
});
