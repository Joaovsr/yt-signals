import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { analysisResultSchema } from "../src/lib/analysis.ts";
import { createAnalysisService } from "./analysis-service.js";
import { createApp } from "./app.js";
import { createOpenAIEmbedder } from "./embeddings.js";
import { createOpenAIAnalyzer } from "./openai.js";
import { createYouTubeClient } from "./youtube.js";

describe("full analysis pipeline (v3 clustering)", () => {
  it("turns fake YouTube, OpenAI Embeddings, and Responses into the v3 HTTP contract", async () => {
    const youtubeFetch = vi.fn(async (url) => {
      if (url.pathname.endsWith("/videos")) {
        return jsonResponse({
          items: [{
            snippet: {
              title: "Vídeo integrado",
              description: "Contexto do vídeo integrado",
              channelTitle: "Canal integrado",
              thumbnails: { high: { url: "https://img.test/high.jpg" } },
            },
          }],
        });
      }
      return jsonResponse({ items: [0, 1, 2, 3].map(commentItem) });
    });

    const embeddingsCreate = vi.fn(async ({ input }) => ({
      data: input.map((_, index) => ({
        index,
        embedding: index < 2 ? [1, 0.05 * index, 0, 0] : [0, 0, 1, 0.05 * index],
      })),
    }));

    const responsesCreate = vi.fn(async (request) => {
      const clusterIds = request.text.format.schema.properties.clusters.items.properties.id.enum;
      return {
        output_text: JSON.stringify({
          overview: "Visão integrada dos clusters",
          summary: "Resumo integrado",
          clusters: clusterIds.map((id, index) => ({
            id,
            label: index === 0 ? "Elogios" : "Debate",
            description: "Descrição do cluster",
            sentimentBreakdown: index === 0
              ? { positive: 80, neutral: 15, negative: 5 }
              : { positive: 20, neutral: 50, negative: 30 },
            keywords: ["tema"],
          })),
          takeaways: ["Primeiro sinal", "Segundo sinal"],
        }),
      };
    });

    const service = createAnalysisService({
      source: createYouTubeClient({
        apiKey: "youtube-key",
        baseUrl: "https://youtube.test/v3",
        fetchImpl: youtubeFetch,
      }),
      embedder: createOpenAIEmbedder({
        client: { embeddings: { create: embeddingsCreate } },
        dimensions: 4,
      }),
      analyzer: createOpenAIAnalyzer({
        client: { responses: { create: responsesCreate } },
      }),
      now: () => new Date("2026-08-10T15:00:00.000Z"),
    });

    const response = await callApp(createApp({ analysisService: service, logger: null }));

    expect(response.status).toBe(200);
    expect(analysisResultSchema.safeParse(response.json).success).toBe(true);
    expect(response.json.video).toMatchObject({
      title: "Vídeo integrado",
      channel: "Canal integrado",
      commentCountFetched: 4,
      commentCountAnalyzed: 4,
    });
    expect(response.json.video.clusters.length).toBeGreaterThanOrEqual(2);
    expect(youtubeFetch).toHaveBeenCalledTimes(2);
    expect(embeddingsCreate).toHaveBeenCalledOnce();
    expect(responsesCreate).toHaveBeenCalledOnce();
    expect(responsesCreate.mock.calls[0][0].input).toContain('Descrição em JSON:\n"Contexto do vídeo integrado"');
  });
});

async function callApp(app) {
  const request = Readable.from([JSON.stringify({ maxComments: 1000 })]);
  request.method = "POST";
  request.url = "/api/v1/videos/dQw4w9WgXcQ/comment-analysis";
  const response = new MockResponse();
  await app(request, response);
  return { status: response.statusCode, json: JSON.parse(response.body) };
}

class MockResponse extends EventEmitter {
  statusCode = 200;
  writableEnded = false;
  body = "";
  setHeader() {}
  end(value = "") {
    this.body += value;
    this.writableEnded = true;
  }
}

function commentItem(index) {
  return {
    snippet: {
      topLevelComment: {
        id: `c${index + 1}`,
        snippet: {
          authorDisplayName: `Autor ${index + 1}`,
          textDisplay: `Comentário detalhado número ${index + 1}`,
          likeCount: index,
        },
      },
    },
  };
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
