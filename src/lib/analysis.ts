import { z } from "zod";

export const sentimentSchema = z.enum(["positive", "neutral", "negative"]);

export const sentimentBreakdownSchema = z.object({
  positive: z.number().min(0).max(100),
  neutral: z.number().min(0).max(100),
  negative: z.number().min(0).max(100),
}).refine(
  (value) => Math.abs(value.positive + value.neutral + value.negative - 100) < 0.02,
  "Os percentuais de sentimento devem totalizar 100.",
);

export const coordinateSchema = z.number().min(-1).max(1);

export const point2DSchema = z.object({
  x: coordinateSchema,
  y: coordinateSchema,
});

export const analyzedCommentSchema = z.object({
  id: z.string().min(1),
  author: z.string().min(1),
  text: z.string().min(1),
  likes: z.number().int().nonnegative(),
  x: coordinateSchema,
  y: coordinateSchema,
  similarity: z.number().min(0).max(1),
  isRepresentative: z.boolean(),
});

export const outlierCommentSchema = z.object({
  id: z.string().min(1),
  author: z.string().min(1),
  text: z.string().min(1),
  likes: z.number().int().nonnegative(),
  x: coordinateSchema,
  y: coordinateSchema,
});

export const clusterAnalysisSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(36),
  description: z.string().min(1).max(180),
  commentCount: z.number().int().min(1).max(1000),
  totalLikes: z.number().int().nonnegative(),
  cohesion: z.number().min(0).max(1),
  centroid: point2DSchema,
  sentiment: sentimentSchema,
  sentimentBreakdown: sentimentBreakdownSchema,
  keywords: z.array(z.string().min(1).max(30)).max(6),
  comments: z.array(analyzedCommentSchema).min(1).max(1000),
});

export const clusteringMetaSchema = z.object({
  algorithm: z.string().min(1).max(64),
  embeddingModel: z.string().min(1).max(80),
  dimensions: z.number().int().min(1).max(4096),
  clusterCount: z.number().int().min(1).max(12),
  outlierRatio: z.number().min(0).max(1),
});

export const videoAnalysisSchema = z.object({
  videoId: z.string().regex(/^[\w-]{11}$/),
  url: z.string().url(),
  title: z.string().min(1).max(160),
  channel: z.string().min(1).max(100),
  thumbnail: z.string().url(),
  commentCountFetched: z.number().int().min(1).max(1000),
  commentCountAnalyzed: z.number().int().min(1).max(1000),
  outlierCount: z.number().int().min(0).max(1000),
  summary: z.string().min(1).max(360),
  sentiment: sentimentBreakdownSchema,
  clusteringMeta: clusteringMetaSchema,
  clusters: z.array(clusterAnalysisSchema).min(1).max(12),
  outliers: z.array(outlierCommentSchema).max(1000),
}).superRefine((video, context) => {
  if (video.url !== `https://www.youtube.com/watch?v=${video.videoId}`) {
    context.addIssue({ code: "custom", path: ["url"], message: "A URL não corresponde ao videoId." });
  }
  if (video.thumbnail !== `https://i.ytimg.com/vi/${video.videoId}/hqdefault.jpg`) {
    context.addIssue({ code: "custom", path: ["thumbnail"], message: "A thumbnail não corresponde ao videoId." });
  }
  const clusterIds = video.clusters.map((cluster) => cluster.id);
  if (new Set(clusterIds).size !== clusterIds.length) {
    context.addIssue({ code: "custom", path: ["clusters"], message: "IDs de clusters devem ser únicos." });
  }
  if (video.clusteringMeta.clusterCount !== video.clusters.length) {
    context.addIssue({
      code: "custom",
      path: ["clusteringMeta", "clusterCount"],
      message: "A contagem de clusters nos metadados deve corresponder aos clusters retornados.",
    });
  }
  const clusteredIds = video.clusters.flatMap((cluster) => cluster.comments.map((comment) => comment.id));
  const outlierIds = video.outliers.map((comment) => comment.id);
  const allCommentIds = [...clusteredIds, ...outlierIds];
  if (new Set(allCommentIds).size !== allCommentIds.length) {
    context.addIssue({
      code: "custom",
      path: ["clusters"],
      message: "Cada comentário deve pertencer a um único cluster ou à lista de dispersos.",
    });
  }
  video.clusters.forEach((cluster, index) => {
    if (cluster.commentCount !== cluster.comments.length) {
      context.addIssue({
        code: "custom",
        path: ["clusters", index, "commentCount"],
        message: "A contagem do cluster deve corresponder aos comentários incluídos.",
      });
    }
  });
  if (video.outlierCount !== video.outliers.length) {
    context.addIssue({
      code: "custom",
      path: ["outlierCount"],
      message: "A contagem de dispersos deve corresponder aos outliers incluídos.",
    });
  }
  if (allCommentIds.length !== video.commentCountAnalyzed) {
    context.addIssue({
      code: "custom",
      path: ["commentCountAnalyzed"],
      message: "Todos os comentários analisados devem estar presentes nos clusters ou nos dispersos.",
    });
  }
});

export const analysisResultSchema = z.object({
  generatedAt: z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Data ISO-8601 inválida."),
  overview: z.string().min(1).max(420),
  video: videoAnalysisSchema,
  takeaways: z.array(z.string().min(1).max(220)).min(2).max(6),
});

export type AnalysisResult = z.infer<typeof analysisResultSchema>;
export type VideoAnalysis = z.infer<typeof videoAnalysisSchema>;
export type ClusterAnalysis = z.infer<typeof clusterAnalysisSchema>;
export type AnalyzedComment = z.infer<typeof analyzedCommentSchema>;
export type OutlierComment = z.infer<typeof outlierCommentSchema>;
export type Sentiment = z.infer<typeof sentimentSchema>;
export type SentimentBreakdown = z.infer<typeof sentimentBreakdownSchema>;
