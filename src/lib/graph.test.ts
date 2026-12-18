import { describe, expect, it } from "vitest";
import { analysisFixture } from "../test/analysisFixture";
import { createInsightGraph } from "./graph";

describe("createInsightGraph (semantic 2D map)", () => {
  it("creates cluster, comment, and outlier nodes without a central video node", () => {
    const graph = createInsightGraph(analysisFixture);
    expect(graph.nodes.filter((node) => node.kind === "cluster")).toHaveLength(4);
    expect(graph.nodes.filter((node) => node.kind === "comment")).toHaveLength(92);
    expect(graph.nodes.filter((node) => node.kind === "outlier")).toHaveLength(8);
    expect(graph.halos).toHaveLength(4);
    expect(graph.edges).toHaveLength(92);
  });

  it("makes clusters with more comments visually stronger", () => {
    const graph = createInsightGraph(analysisFixture);
    const clusters = graph.nodes.filter((node) => node.kind === "cluster");
    expect(clusters[1].radius).toBeGreaterThan(clusters[0].radius);
    expect(clusters[1].commentCount).toBe(24);
  });

  it("does not create an empty metadata chip when a cluster has no keywords", () => {
    const input = structuredClone(analysisFixture);
    input.video.clusters[0].keywords = [];

    const graph = createInsightGraph(input);
    const cluster = graph.nodes.find((node) => node.kind === "cluster" && node.label === "Tema 1");

    expect(cluster?.meta).toEqual(["22 comentários", "Coesão 84%"]);
  });
});
