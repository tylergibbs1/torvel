/**
 * Asks the user for one file through the browser's file chooser and reads it as base64. Null
 * when they cancel. The chooser is the browser's own window, so no element joins the page.
 */
export function pickFile(accept: string): Promise<{ name: string; base64: string } | null> {
  return new Promise((resolve) => {
    const chooser = document.createElement("input");
    chooser.type = "file";
    chooser.accept = accept;
    chooser.addEventListener("cancel", () => resolve(null));
    chooser.addEventListener("change", () => {
      const file = chooser.files?.[0];
      if (!file) return resolve(null);
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result);
        resolve({ name: file.name, base64: url.slice(url.indexOf(",") + 1) });
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    chooser.click();
  });
}
