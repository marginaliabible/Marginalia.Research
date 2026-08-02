import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import {
  PAPERLESS_SOURCE_TYPE,
  PaperlessClient,
  createPaperlessDocumentSource,
  toPaperlessDocumentMeta,
} from "../packages/Marginalia.Research.Load.Paperless/dist/index.js";

async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not start test server");
  }

  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("PaperlessClient streams paged documents and sends auth header", async () => {
  const requests = [];

  await withServer((req, res) => {
    requests.push({
      url: req.url ?? "",
      auth: req.headers.authorization ?? "",
    });

    const fullUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const origin = `http://${req.headers.host}`;
    if (fullUrl.pathname === "/api/documents/" && fullUrl.searchParams.get("page") === "2") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        next: null,
        previous: `${origin}/api/documents/?page_size=2`,
        count: 2,
        results: [{ id: 2, title: "Doc 2" }],
      }));
      return;
    }

    if (fullUrl.pathname === "/api/documents/") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({
        next: `${origin}/api/documents/?page=2&page_size=2`,
        previous: null,
        count: 2,
        results: [{ id: 1, title: "Doc 1" }],
      }));
      return;
    }

    res.statusCode = 404;
    res.end();
  }, async (baseUrl) => {
    const client = new PaperlessClient({
      baseUrl,
      apiToken: "token-123",
      pageSize: 2,
    });

    const docs = [];
    for await (const document of client.streamDocuments()) {
      docs.push(document);
    }

    assert.deepEqual(docs.map((doc) => doc.id), [1, 2]);
    assert.equal(requests.length, 2);
    assert.equal(requests[0]?.auth, "Token token-123");
    assert.equal(requests[1]?.auth, "Token token-123");
    assert.equal(requests[0]?.url.includes("page_size=2"), true);
  });
});

test("PaperlessClient downloads documents and writes back tags", async () => {
  const patches = [];

  await withServer((req, res) => {
    if (req.url === "/api/documents/55/download/") {
      res.setHeader("Content-Type", "application/pdf");
      res.end(Buffer.from([1, 2, 3, 4]));
      return;
    }

    if (req.url === "/api/documents/55/" && req.method === "PATCH") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        patches.push(JSON.parse(body));
        res.statusCode = 200;
        res.end("{}");
      });
      return;
    }

    res.statusCode = 404;
    res.end();
  }, async (baseUrl) => {
    const client = new PaperlessClient({
      baseUrl,
      apiToken: "token-abc",
    });

    const bytes = await client.downloadDocument("55");
    assert.deepEqual([...bytes], [1, 2, 3, 4]);

    await client.writeBackTag("55", { tagId: 999 });
    assert.deepEqual(patches, [{ tags: [999] }]);
  });
});

test("PaperlessClient throws informative errors for failed requests", async () => {
  await withServer((req, res) => {
    if (req.url === "/api/documents/99/download/") {
      res.statusCode = 500;
      res.statusMessage = "Boom";
      res.end("error");
      return;
    }

    res.statusCode = 404;
    res.end();
  }, async (baseUrl) => {
    const client = new PaperlessClient({
      baseUrl,
      apiToken: "token-err",
    });

    await assert.rejects(
      () => client.downloadDocument("99"),
      /Failed to download paperless document 99: 500/,
    );
  });
});

test("Paperless document source maps API fields to canonical metadata", async () => {
  const mapped = toPaperlessDocumentMeta({
    id: 42,
    title: "My Doc",
    content: "text",
    created: "2026-03-26",
    original_file_name: "my.pdf",
  });

  assert.deepEqual(mapped, {
    id: "42",
    sourceType: PAPERLESS_SOURCE_TYPE,
    title: "My Doc",
    content: "text",
    createdAt: "2026-03-26",
    originalFileName: "my.pdf",
  });

  const source = createPaperlessDocumentSource({
    async *streamDocuments() {
      yield { id: 7, title: "From Source" };
    },
  });

  const docs = [];
  for await (const document of source.streamDocuments()) {
    docs.push(document);
  }

  assert.equal(docs.length, 1);
  assert.equal(docs[0]?.id, "7");
  assert.equal(docs[0]?.sourceType, PAPERLESS_SOURCE_TYPE);
});

test("Paperless document source extracts only selected tags with case-insensitive matching and sorted output", async () => {
  const source = createPaperlessDocumentSource({
    async *streamDocuments() {
      yield { id: 9, title: "Tagged Doc", tags: [3, 7, 1] };
    },
    async resolveTagNames(tagIds) {
      const byId = new Map([
        [1, "alpha"],
        [3, "Topic"],
        [7, "Series"],
      ]);
      return tagIds.map((id) => byId.get(id)).filter(Boolean);
    },
  }, {
    extractTags: ["series", "TOPIC"],
  });

  const docs = [];
  for await (const document of source.streamDocuments()) {
    docs.push(document);
  }

  assert.equal(docs.length, 1);
  assert.deepEqual(docs[0]?.tags, ["Series", "Topic"]);
});
