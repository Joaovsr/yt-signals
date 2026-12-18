import type { AnalysisResult } from "../lib/analysis.js";

const clusterCenters = [
  { x: -0.58, y: -0.42 },
  { x: 0.56, y: -0.38 },
  { x: -0.48, y: 0.52 },
  { x: 0.54, y: 0.48 },
];

const clusterSizes = [22, 24, 22, 24];

export const analysisFixture: AnalysisResult = {
  generatedAt: "2026-08-08T15:00:00.000Z",
  overview: "A audiência discute foco, constância e tolerância ao tédio em quatro grandes grupos temáticos.",
  video: {
    videoId: "_RvNczunfsQ",
    url: "https://www.youtube.com/watch?v=_RvNczunfsQ",
    title: "Master boredom to get ahead",
    channel: "Daniel Barada",
    thumbnail: "https://i.ytimg.com/vi/_RvNczunfsQ/hqdefault.jpg",
    commentCountFetched: 100,
    commentCountAnalyzed: 100,
    outlierCount: 8,
    summary: "A descrição apresenta a tolerância ao tédio como caminho para o foco; os comentários relatam dificuldades com distrações e valorizam a constância.",
    sentiment: { positive: 68, neutral: 22, negative: 10 },
    clusteringMeta: {
      algorithm: "cosine-agglomerative-v1",
      embeddingModel: "text-embedding-3-small",
      dimensions: 256,
      clusterCount: 4,
      outlierRatio: 0.08,
    },
    clusters: clusterSizes.map((commentCount, index) => {
      const previousComments = clusterSizes.slice(0, index).reduce((total, count) => total + count, 0);
      const center = clusterCenters[index];
      const comments = Array.from({ length: commentCount }, (_, commentIndex) => {
        const angle = (Math.PI * 2 * commentIndex) / commentCount;
        const radius = 0.06 + (commentIndex % 4) * 0.045;
        return {
          id: `comment-${previousComments + commentIndex}`,
          author: `@viewer-${previousComments + commentIndex}`,
          text: `Comentário ${previousComments + commentIndex} da audiência.`,
          likes: commentIndex,
          x: Math.max(-1, Math.min(1, Number((center.x + Math.cos(angle) * radius).toFixed(4)))),
          y: Math.max(-1, Math.min(1, Number((center.y + Math.sin(angle) * radius).toFixed(4)))),
          similarity: Number((0.92 - (commentIndex % 5) * 0.04).toFixed(3)),
          isRepresentative: commentIndex < 4,
        };
      });
      return {
        id: `cluster-${index + 1}`,
        label: `Tema ${index + 1}`,
        description: "Descrição do tema identificado por clustering nos comentários.",
        commentCount,
        totalLikes: comments.reduce((sum, item) => sum + item.likes, 0),
        cohesion: 0.84,
        centroid: center,
        sentiment: "positive" as const,
        sentimentBreakdown: { positive: 68, neutral: 22, negative: 10 },
        keywords: ["foco", "constância"],
        comments,
      };
    }),
    outliers: Array.from({ length: 8 }, (_, index) => ({
      id: `outlier-${index}`,
      author: `@disperso-${index}`,
      text: `Comentário disperso ${index} fora dos temas centrais.`,
      likes: index,
      x: Number((Math.cos(index * 0.9) * 0.86).toFixed(4)),
      y: Number((Math.sin(index * 0.9) * 0.86).toFixed(4)),
    })),
  },
  takeaways: ["Persistência é o tema central.", "Distrações digitais aparecem com frequência."],
};
