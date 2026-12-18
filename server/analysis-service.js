import { createCosineClusterer } from "./clustering.js";
import { cleanComments, normalizeAndTruncate } from "./preprocessing.js";
import { createSemanticProjector } from "./projection.js";
import { selectRepresentativeSamples } from "./sampling.js";

export class AnalysisUnavailableError extends Error {}

export function createAnalysisService({
  source,
  embedder,
  clusterer = createCosineClusterer(),
  projector = createSemanticProjector(),
  analyzer,
  maxCommentCharacters = 320,
  maxClusterSamples = 10,
  now = () => new Date(),
  debugPayloads = false,
}) {
  return {
    async analyze(videoId, limit, { signal } = {}) {
      const metadata = await source.getVideo(videoId, { signal });
      const extracted = await source.listComments(videoId, limit, { signal });
      if (debugPayloads) {
        console.log("youtube_extracted", JSON.stringify({ videoId, metadata, comments: extracted }));
      }

      const comments = cleanComments(extracted, { maxCharacters: maxCommentCharacters });
      if (comments.length === 0) {
        throw new AnalysisUnavailableError("no comments available for analysis");
      }
      if (comments.length < 4) {
        throw new AnalysisUnavailableError("at least four comments are required for analysis");
      }

      const embeddings = await embedder.embed(comments, { signal });
      if (!Array.isArray(embeddings) || embeddings.length !== comments.length) {
        throw new Error("embedder returned an unexpected number of vectors");
      }

      const clustered = clusterer.cluster(comments, embeddings);
      const projected = projector.project(clustered.centeredEmbeddings, clustered.clusters);

      const sampledByClusterId = new Map();
      const clusterInputs = clustered.clusters.map((cluster) => {
        const sampled = selectRepresentativeSamples(
          cluster,
          comments,
          clustered.centeredEmbeddings,
          { maxSamples: maxClusterSamples },
        );
        sampledByClusterId.set(cluster.id, sampled);
        return {
          id: cluster.id,
          commentCount: cluster.commentCount,
          sharePercent: round2((cluster.commentCount / comments.length) * 100),
          totalLikes: cluster.totalLikes,
          cohesion: cluster.cohesion,
          samples: sampled.samples,
        };
      });

      const outlierSamples = clustered.outlierIndices
        .map((index) => comments[index])
        .filter((comment) => !comment.isLowSignal)
        .sort((left, right) => right.likes - left.likes)
        .slice(0, 5)
        .map((comment) => comment.text);

      const description = normalizeAndTruncate(metadata.description, 5000);
      const title = normalizeAndTruncate(metadata.title, 160);
      const draft = await analyzer.analyze(
        videoId,
        {
          title,
          description,
          totalComments: comments.length,
          clusters: clusterInputs,
          outlierCount: clustered.outlierIndices.length,
          outlierSamples,
        },
        { signal },
      );

      return buildResult({
        videoId,
        metadata,
        fetchedCount: extracted.length,
        comments,
        embeddings,
        clustered,
        projected,
        sampledByClusterId,
        draft,
        embedder,
        generatedAt: now(),
      });
    },
  };
}

export function normalizeSentiment(sentiment) {
  const values = [sentiment.positive, sentiment.neutral, sentiment.negative];
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error("analysis sentiment values must be finite and non-negative");
  }
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total === 0) throw new Error("analysis sentiment values must have a positive total");

  let largest = 0;
  values.forEach((value, index) => {
    if (value > values[largest]) largest = index;
  });
  const normalized = [0, 0, 0];
  let remaining = 100;
  values.forEach((value, index) => {
    if (index === largest) return;
    normalized[index] = round2((value / total) * 100);
    remaining -= normalized[index];
  });
  normalized[largest] = round2(remaining);
  return {
    positive: normalized[0],
    neutral: normalized[1],
    negative: normalized[2],
  };
}

export function dominantSentiment(breakdown) {
  if (breakdown.positive >= breakdown.neutral && breakdown.positive >= breakdown.negative) {
    return "positive";
  }
  if (breakdown.negative >= breakdown.neutral && breakdown.negative >= breakdown.positive) {
    return "negative";
  }
  return "neutral";
}

function buildResult({
  videoId,
  metadata,
  fetchedCount,
  comments,
  embeddings,
  clustered,
  projected,
  sampledByClusterId,
  draft,
  embedder,
  generatedAt,
}) {
  const title = normalizeAndTruncate(metadata.title, 160);
  const channel = normalizeAndTruncate(metadata.channel, 100);
  if (!title || !channel) throw new Error("YouTube video metadata is incomplete");

  const overview = normalizeAndTruncate(draft.overview, 420);
  const summary = normalizeAndTruncate(draft.summary, 360);
  if (!overview || !summary) throw new Error("analysis overview and summary are required");
  if (!Array.isArray(draft.clusters) || draft.clusters.length !== clustered.clusters.length) {
    throw new Error(
      `analysis returned ${draft.clusters?.length ?? 0} clusters, expected ${clustered.clusters.length}`,
    );
  }
  if (!Array.isArray(draft.takeaways) || draft.takeaways.length < 2 || draft.takeaways.length > 6) {
    throw new Error("analysis must return between 2 and 6 takeaways");
  }

  const synthesisById = new Map();
  for (const item of draft.clusters) {
    const id = String(item.id ?? "").trim();
    if (!id || synthesisById.has(id)) {
      throw new Error(`cluster synthesis has invalid or duplicate ID ${id}`);
    }
    synthesisById.set(id, item);
  }

  let weightedPositive = 0;
  let weightedNeutral = 0;
  let weightedNegative = 0;
  let totalClusteredComments = 0;

  const clusters = clustered.clusters.map((cluster) => {
    const synthesis = synthesisById.get(cluster.id);
    if (!synthesis) throw new Error(`missing synthesis for cluster ${cluster.id}`);

    const label = normalizeAndTruncate(synthesis.label, 36);
    const description = normalizeAndTruncate(synthesis.description, 180);
    if (!label || !description) throw new Error(`cluster ${cluster.id} has incomplete text`);
    if (!Array.isArray(synthesis.keywords) || synthesis.keywords.length > 6) {
      throw new Error(`cluster ${cluster.id} has too many keywords`);
    }

    const sentimentBreakdown = normalizeSentiment(synthesis.sentimentBreakdown);
    const sentiment = dominantSentiment(sentimentBreakdown);
    const sampled = sampledByClusterId.get(cluster.id);
    const centroid = projected.centroids.get(cluster.id) ?? { x: 0, y: 0 };

    const clusterComments = sampled.orderedMembers.map((member) => {
      const comment = comments[member.commentIndex];
      const point = projected.points[member.commentIndex] ?? { x: 0, y: 0 };
      return {
        id: comment.id,
        author: comment.author,
        text: comment.text,
        likes: comment.likes,
        x: point.x,
        y: point.y,
        similarity: member.similarity,
        isRepresentative: sampled.representativeIndices.has(member.commentIndex),
      };
    });

    weightedPositive += sentimentBreakdown.positive * clusterComments.length;
    weightedNeutral += sentimentBreakdown.neutral * clusterComments.length;
    weightedNegative += sentimentBreakdown.negative * clusterComments.length;
    totalClusteredComments += clusterComments.length;

    return {
      id: cluster.id,
      label,
      description,
      commentCount: clusterComments.length,
      totalLikes: cluster.totalLikes,
      cohesion: cluster.cohesion,
      centroid,
      sentiment,
      sentimentBreakdown,
      keywords: synthesis.keywords
        .map((keyword) => normalizeAndTruncate(keyword, 30))
        .filter(Boolean),
      comments: clusterComments,
    };
  });

  const outliers = clustered.outlierIndices.map((commentIndex) => {
    const comment = comments[commentIndex];
    const point = projected.points[commentIndex] ?? { x: 0, y: 0 };
    return {
      id: comment.id,
      author: comment.author,
      text: comment.text,
      likes: comment.likes,
      x: point.x,
      y: point.y,
    };
  });

  const takeaways = draft.takeaways.map((value, index) => {
    const takeaway = normalizeAndTruncate(value, 220);
    if (!takeaway) throw new Error(`takeaway ${index} is empty`);
    return takeaway;
  });

  const videoSentiment = normalizeSentiment({
    positive: weightedPositive / Math.max(1, totalClusteredComments),
    neutral: weightedNeutral / Math.max(1, totalClusteredComments),
    negative: weightedNegative / Math.max(1, totalClusteredComments),
  });

  const dimensions = embeddings[0]?.length ?? embedder?.dimensions ?? 256;

  return {
    generatedAt: generatedAt.toISOString(),
    overview,
    video: {
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title,
      channel,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      commentCountFetched: Math.max(fetchedCount, comments.length),
      commentCountAnalyzed: totalClusteredComments + outliers.length,
      outlierCount: outliers.length,
      summary,
      sentiment: videoSentiment,
      clusteringMeta: {
        algorithm: clustered.algorithm ?? "cosine-ward-v2",
        embeddingModel: embedder?.model ?? "text-embedding-3-small",
        dimensions,
        clusterCount: clusters.length,
        outlierRatio: round3(outliers.length / Math.max(1, comments.length)),
      },
      clusters,
      outliers,
    },
    takeaways,
  };
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round3(value) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}
