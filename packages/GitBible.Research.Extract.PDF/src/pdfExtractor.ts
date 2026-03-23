import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { IExtractor, ExtractInput, ExtractionRecord } from "@gitbible/research-extract";

export class PdfExtractor implements IExtractor {
  public async *extract(input: ExtractInput): AsyncIterable<ExtractionRecord> {
    const loadingTask = getDocument({
      data: input.bytes,
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
    });

    const pdf = await loadingTask.promise;

    try {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();

        const text = textContent.items
          .map((item) => {
            if ("str" in item) {
              return item.str;
            }
            return "";
          })
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();

        yield {
          sourceDocumentId: input.sourceDocumentId,
          pageNumber,
          text,
        };

        page.cleanup();
      }
    } finally {
      await pdf.destroy();
    }
  }
}
