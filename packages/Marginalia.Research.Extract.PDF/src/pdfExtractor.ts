import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { IExtractor, ExtractInput, ExtractionRecord } from "@marginalia/research-extract";

export class PdfExtractor implements IExtractor {
  public async *extract(input: ExtractInput): AsyncIterable<ExtractionRecord> {
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      const msg = String(args[0] ?? "");
      if (msg.startsWith("Warning: TT:") || msg.startsWith("Warning: Type2") || msg.startsWith("Warning: cmap")) {
        return;
      }
      originalWarn.apply(console, args);
    };

    const loadingTask = getDocument({
      data: input.bytes,
      useWorkerFetch: false,
      disableFontFace: true,
      verbosity: VerbosityLevel.ERRORS,
    });

    const pdf = await loadingTask.promise;

    try {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent(
          { disableCombineTextItems: true } as Parameters<typeof page.getTextContent>[0],
        );
        const text = this.reconstructPageText(textContent.items);

        yield {
          documentId: input.documentId,
          pageNumber,
          text,
        };

        page.cleanup();
      }
    } finally {
      await pdf.cleanup();
      await pdf.loadingTask.destroy();
      console.warn = originalWarn;
    }
  }

  private reconstructPageText(items: Array<unknown>): string {
    let text = "";

    for (const item of items) {
      if (!item || typeof item !== "object" || !('str' in item)) {
        continue;
      }

      const str = String((item as { str?: unknown }).str ?? "");
      const hasEOL = Boolean((item as { hasEOL?: unknown }).hasEOL);
      text += str;

      if (hasEOL) {
        text += "\n";
      } else if (str && !/\s$/.test(str)) {
        text += " ";
      }
    }

    return text
      .replace(/\r/g, "")
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").replace(/[ \t]+$/g, ""))
      .join("\n")
      .trim();
  }
}
