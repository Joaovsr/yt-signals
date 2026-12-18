import { describe, expect, it, vi } from "vitest";
import { analysisResultSchema } from "../src/lib/analysis.ts";
import { createAnalysisService, dominantSentiment, normalizeSentiment } from "./analysis-service.js";
import { normalizeVector } from "./embeddings.js";

describe("analysis service (v3 clustering)", () => {
  it("runs embeddings, clustering, projection, and weighted synthesis into the v3 contract", async () => {
    const analyzer = {
      analyze: vi.fn(async (_videoId, payload) => ({
        overview: "Visão geral dos clusters",
        summary: "Resumo baseado na descrição e nos clusters",
        clusters: payload.clusters.map((cluster, index) => ({
          id: cluster.id,
          label: index === 0 ? "Elogios ao tema" : "Críticas ao ritmo",
          description: `Descrição do ${cluster.id}`,
          sentimentBreakdown: index === 0
            ? { positive: 80, neutral: 15, negative: 5 }
            : { positive: 10, neutral: 20, negative: 70 },
          keywords: ["tema", `grupo-${index + 1}`],
        })),
        takeaways: ["Sinal um", "Sinal dois"],
      })),
    };

    const embedder = {
      model: "text-embedding-3-small",
      dimensions: 4,
      embed: vi.fn(async (comments) => comments.map((comment) => {
        if (comment.id === "c1" || comment.id === "c2") return normalizeVector([1, 0.05, 0, 0]);
        if (comment.id === "c3" || comment.id === "c4") return normalizeVector([0, 0, 1, 0.05]);
        return normalizeVector([0, 1, 0, 0]);
      })),
    };

    const service = createAnalysisService({
      source: fakeSource([
        { id: "c1", author: "Ana", text: "á".repeat(400), likes: 10 },
        { id: "c1", author: "Duplicada", text: "ignorar", likes: 99 },
        { id: "c2", author: "Beto", text: "  texto   com\n espaços  sobre foco", likes: 5 },
        { id: "c3", author: "Caio", text: "Ritmo lento na segunda parte", likes: 1 },
        { id: "c4", author: "Dani", text: "Ficou um pouco arrastado no final", likes: 0 },
        { id: "c5", author: "Eva", text: "🔥🔥🔥", likes: 0 },
      ]),
      embedder,
      analyzer,
      now: () => new Date("2026-08-10T15:00:00.000Z"),
    });

    const result = await service.analyze("dQw4w9WgXcQ", 1000);

    expect(analysisResultSchema.safeParse(result).success).toBe(true);
    expect(result.video.commentCountFetched).toBe(6);
    expect(result.video.commentCountAnalyzed).toBe(5);
    expect(result.video.outlierCount).toBe(1);
    expect(result.video.outliers[0].id).toBe("c5");
    expect(result.video.clusters).toHaveLength(2);
    expect(result.video.sentiment).toEqual({ positive: 45, neutral: 17.5, negative: 37.5 });
    expect(Array.from(embedder.embed.mock.calls[0][0][0].text)).toHaveLength(320);
    expect(embedder.embed.mock.calls[0][0][1].text).toBe("texto com espaços sobre foco");
    expect(analyzer.analyze.mock.calls[0][1].description).toBe("á".repeat(5000));
  });

  it("rejects synthesis when cluster IDs do not match clustered output", async () => {
    const embedder = {
      model: "text-embedding-3-small",
      dimensions: 4,
      embed: vi.fn(async () => [
        normalizeVector([1, 0, 0, 0]),
        normalizeVector([0.98, 0.1, 0, 0]),
        normalizeVector([0, 0, 1, 0]),
        normalizeVector([0, 0, 0.98, 0.1]),
      ]),
    };

    const service = createAnalysisService({
      source: fakeSource(baseComments()),
      embedder,
      analyzer: {
        analyze: vi.fn().mockResolvedValue({
          overview: "Visão",
          summary: "Resumo",
          clusters: [{
            id: "wrong-id",
            label: "Inválido",
            description: "Desc",
            sentimentBreakdown: { positive: 50, neutral: 50, negative: 0 },
            keywords: [],
          }],
          takeaways: ["Um", "Dois"],
        }),
      },
    });

    await expect(service.analyze("dQw4w9WgXcQ", 1000)).rejects.toThrow("expected");
  });

  it("normalizes rounded percentages to exactly 100 and derives dominant sentiment", () => {
    const result = normalizeSentiment({ positive: 87, neutral: 8, negative: 4 });

    expect(result.positive + result.neutral + result.negative).toBe(100);
    expect(result.positive).toBeGreaterThan(87);
    expect(dominantSentiment(result)).toBe("positive");
    expect(dominantSentiment({ positive: 10, neutral: 20, negative: 70 })).toBe("negative");
  });
});

function fakeSource(comments) {
  return {
    getVideo: vi.fn().mockResolvedValue({
      title: "Vídeo teste",
      channel: "Canal teste",
      description: `  ${"á".repeat(5001)}\n`,
    }),
    listComments: vi.fn().mockResolvedValue(comments),
  };
}

function baseComments() {
  return [
    { id: "c1", text: "Comentário positivo um", likes: 2 },
    { id: "c2", text: "Comentário positivo dois", likes: 1 },
    { id: "c3", text: "Comentário crítico três", likes: 3 },
    { id: "c4", text: "Comentário crítico quatro", likes: 0 },
  ];
}
