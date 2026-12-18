import { describe, expect, it } from "vitest";
import { analysisFixture } from "../test/analysisFixture";
import { analysisResultSchema } from "./analysis";

describe("analysisResultSchema (v3 clustering)", () => {
  it("accepts the complete clustering contract with clusters and outliers", () => {
    expect(analysisResultSchema.safeParse(analysisFixture).success).toBe(true);
  });

  it("accepts up to 1,000 comments across clusters and outliers", () => {
    const candidate = structuredClone(analysisFixture);
    const comments = Array.from({ length: 12 }, (_, index) => ({
      id: `comment-${index}`,
      author: `@viewer-${index}`,
      text: `Comentário ${index}`,
      likes: index,
      x: Number((((index % 4) - 1.5) * 0.3).toFixed(4)),
      y: Number((Math.floor(index / 4) * 0.25 - 0.25).toFixed(4)),
      similarity: 0.85,
      isRepresentative: index % 3 === 0,
    }));
    candidate.video.commentCountFetched = 14;
    candidate.video.commentCountAnalyzed = 14;
    candidate.video.outlierCount = 2;
    candidate.video.outliers = candidate.video.outliers.slice(0, 2);
    candidate.video.clusteringMeta.outlierRatio = 0.143;
    candidate.video.clusters = candidate.video.clusters.map((cluster, clusterIndex) => {
      const start = clusterIndex * 3;
      const clusterComments = comments.slice(start, start + 3);
      return { ...cluster, commentCount: clusterComments.length, comments: clusterComments };
    });

    expect(analysisResultSchema.safeParse(candidate).success).toBe(true);
  });

  it("rejects sentiment percentages that do not total 100", () => {
    const input = structuredClone(analysisFixture);
    input.video.sentiment = { positive: 50, neutral: 20, negative: 5 };
    expect(analysisResultSchema.safeParse(input).success).toBe(false);
  });

  it("rejects coordinates outside the normalized [-1, 1] range", () => {
    const input = structuredClone(analysisFixture);
    input.video.clusters[0].centroid.x = 1.5;
    expect(analysisResultSchema.safeParse(input).success).toBe(false);
  });

  it("rejects video URLs that do not match the video ID", () => {
    const input = structuredClone(analysisFixture);
    input.video.url = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
    expect(analysisResultSchema.safeParse(input).success).toBe(false);
  });

  it("rejects legacy tags payloads missing v3 clustering fields", () => {
    const input = structuredClone(analysisFixture);
    const legacy = {
      ...input,
      video: {
        ...input.video,
        tags: input.video.clusters,
      },
    };
    delete (legacy.video as Partial<typeof legacy.video>).clusters;
    expect(analysisResultSchema.safeParse(legacy).success).toBe(false);
  });

  it("rejects analyses that omit comments or repeat them across clusters and outliers", () => {
    const omitted = structuredClone(analysisFixture);
    omitted.video.clusters[0].comments.pop();
    expect(analysisResultSchema.safeParse(omitted).success).toBe(false);

    const repeatedAcrossClusters = structuredClone(analysisFixture);
    repeatedAcrossClusters.video.clusters[1].comments[0].id = repeatedAcrossClusters.video.clusters[0].comments[0].id;
    expect(analysisResultSchema.safeParse(repeatedAcrossClusters).success).toBe(false);

    const repeatedInOutliers = structuredClone(analysisFixture);
    repeatedInOutliers.video.outliers[0].id = repeatedInOutliers.video.clusters[0].comments[0].id;
    expect(analysisResultSchema.safeParse(repeatedInOutliers).success).toBe(false);
  });
});
