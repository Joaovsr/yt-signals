import { createAnalysisService } from "./analysis-service.js";
import { createCosineClusterer } from "./clustering.js";
import { loadConfig } from "./config.js";
import { createOpenAIEmbedder } from "./embeddings.js";
import { createOpenAIAnalyzer } from "./openai.js";
import { createSemanticProjector } from "./projection.js";
import { createYouTubeClient } from "./youtube.js";

export function createServiceFromEnv(env = process.env) {
  const config = loadConfig(env);
  const source = createYouTubeClient({ apiKey: config.youtubeApiKey });
  const embedder = createOpenAIEmbedder({
    apiKey: config.openaiApiKey,
    model: config.openaiEmbeddingModel,
    dimensions: config.openaiEmbeddingDimensions,
    timeout: config.openaiTimeoutMs,
  });
  const clusterer = createCosineClusterer();
  const projector = createSemanticProjector();
  const analyzer = createOpenAIAnalyzer({
    apiKey: config.openaiApiKey,
    model: config.openaiModel,
    effort: config.reasoningEffort,
    timeout: config.openaiTimeoutMs,
    debugPayloads: config.debugPayloads,
  });
  return createAnalysisService({
    source,
    embedder,
    clusterer,
    projector,
    analyzer,
    maxCommentCharacters: 320,
    debugPayloads: config.debugPayloads,
  });
}
