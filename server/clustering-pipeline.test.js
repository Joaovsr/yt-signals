import { describe, expect, it, vi } from "vitest";
import { createCosineClusterer } from "./clustering.js";
import { createOpenAIEmbedder, normalizeVector } from "./embeddings.js";
import { cleanComments, isLowSignalText } from "./preprocessing.js";
import { createSemanticProjector } from "./projection.js";
import { selectRepresentativeSamples } from "./sampling.js";

describe("preprocessing", () => {
  it("deduplicates by ID, truncates at 320 chars, and flags low-signal comments", () => {
    const cleaned = cleanComments([
      { id: "1", author: "Ana", text: "a".repeat(400), likes: 12 },
      { id: "1", author: "Dup", text: "ignorar", likes: 99 },
      { id: "2", author: "Beto", text: "Excelente explicação sobre arquitetura", likes: 5 },
      { id: "3", author: "Caio", text: "Faltou comentar sobre custos de escala", likes: 3 },
      { id: "4", author: "Dani", text: "Qual ferramenta você usou nos gráficos?", likes: 1 },
      { id: "5", author: "Eva", text: "🔥🔥🔥 04:32", likes: 0 },
      { id: "6", author: "Gui", text: "https://example.com/spam", likes: 0 },
    ]);

    expect(cleaned).toHaveLength(6);
    expect(Array.from(cleaned[0].text)).toHaveLength(320);
    expect(cleaned.find((c) => c.id === "5")?.isLowSignal).toBe(true);
    expect(cleaned.find((c) => c.id === "6")?.isLowSignal).toBe(true);
    expect(cleaned.find((c) => c.id === "2")?.isLowSignal).toBe(false);
  });

  it("keeps all comments eligible when fewer than four pass low-signal filtering", () => {
    const cleaned = cleanComments([
      { id: "1", text: "c1", likes: 0 },
      { id: "2", text: "c2", likes: 0 },
      { id: "3", text: "c3", likes: 0 },
      { id: "4", text: "c4", likes: 0 },
    ]);

    expect(isLowSignalText("c1")).toBe(true);
    expect(cleaned.every((comment) => !comment.isLowSignal)).toBe(true);
  });
});

describe("embeddings", () => {
  it("deduplicates identical texts and normalizes returned vectors", async () => {
    const create = vi.fn(async ({ input }) => ({
      data: input.map((_, index) => ({
        index,
        embedding: [3, 4, index],
      })),
    }));
    const embedder = createOpenAIEmbedder({
      client: { embeddings: { create } },
      model: "text-embedding-3-small",
      dimensions: 3,
    });

    const vectors = await embedder.embed([
      { text: "Muito bom!", dedupKey: "muito bom!" },
      { text: "muito bom!", dedupKey: "muito bom!" },
      { text: "Discordo bastante", dedupKey: "discordo bastante" },
    ]);

    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0][0].input).toEqual(["Muito bom!", "Discordo bastante"]);
    expect(vectors).toHaveLength(3);
    expect(vectors[0]).toBe(vectors[1]);
    const norm = Math.hypot(...vectors[0]);
    expect(norm).toBeCloseTo(1, 5);
  });
});

describe("clustering and 2D projection", () => {
  it("separates distinct synthetic clusters, isolates outliers, and is deterministic", () => {
    const { comments, embeddings } = buildSyntheticDataset({
      clusterCount: 5,
      perCluster: 18,
      noiseCount: 8,
      lowSignalCount: 4,
      dimensions: 32,
      seed: 101,
    });

    const clusterer = createCosineClusterer();
    const first = clusterer.cluster(comments, embeddings);
    const second = clusterer.cluster(comments, embeddings);

    expect(first.clusters.length).toBeGreaterThanOrEqual(4);
    expect(first.clusters.length).toBeLessThanOrEqual(6);
    expect(first.outlierIndices.length).toBeGreaterThanOrEqual(4);

    // Every comment appears exactly once across clusters + outliers
    const assigned = [
      ...first.clusters.flatMap((cluster) => cluster.members.map((m) => m.commentIndex)),
      ...first.outlierIndices,
    ];
    expect(new Set(assigned).size).toBe(comments.length);
    expect(assigned).toHaveLength(comments.length);

    // Deterministic output
    expect(first.clusters.map((c) => c.members.map((m) => m.commentIndex)))
      .toEqual(second.clusters.map((c) => c.members.map((m) => m.commentIndex)));

    // 2D semantic projection
    const projector = createSemanticProjector({ seed: 1337 });
    const projected = projector.project(first.centeredEmbeddings, first.clusters);
    expect(projected.points).toHaveLength(comments.length);
    for (const point of projected.points) {
      expect(point.x).toBeGreaterThanOrEqual(-1);
      expect(point.x).toBeLessThanOrEqual(1);
      expect(point.y).toBeGreaterThanOrEqual(-1);
      expect(point.y).toBeLessThanOrEqual(1);
    }
    for (const cluster of first.clusters) {
      const centroid = projected.centroids.get(cluster.id);
      expect(centroid).toBeDefined();
      expect(Math.abs(centroid.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(centroid.y)).toBeLessThanOrEqual(1);
    }
  });

  it("handles small videos (4 comments) cleanly via PCA fallback", () => {
    const comments = [
      { id: "c1", author: "A", text: "Ótimo vídeo", likes: 5, isLowSignal: false },
      { id: "c2", author: "B", text: "Excelente conteúdo", likes: 2, isLowSignal: false },
      { id: "c3", author: "C", text: "Áudio muito baixo", likes: 8, isLowSignal: false },
      { id: "c4", author: "D", text: "Som ruim no começo", likes: 1, isLowSignal: false },
    ];
    const embeddings = [
      normalizeVector([1, 0.1, 0, 0]),
      normalizeVector([0.95, 0.2, 0, 0]),
      normalizeVector([0, 0, 1, 0.1]),
      normalizeVector([0, 0, 0.92, 0.2]),
    ];

    const clusterer = createCosineClusterer();
    const clustered = clusterer.cluster(comments, embeddings);
    expect(clustered.clusters.length).toBeGreaterThanOrEqual(2);

    const projector = createSemanticProjector();
    const projected = projector.project(clustered.centeredEmbeddings, clustered.clusters);
    expect(projected.points).toHaveLength(4);
    for (const point of projected.points) {
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
    }
  });

  it("selects representative samples mixing centroid core, top likes, and diversity", () => {
    const { comments, embeddings } = buildSyntheticDataset({
      clusterCount: 2,
      perCluster: 20,
      noiseCount: 0,
      lowSignalCount: 0,
      dimensions: 16,
      seed: 7,
    });
    comments[19].likes = 5000;
    const clustered = createCosineClusterer().cluster(comments, embeddings);
    const targetCluster = clustered.clusters.find((c) => c.members.some((m) => m.commentIndex === 19));
    expect(targetCluster).toBeDefined();

    const sampled = selectRepresentativeSamples(targetCluster, comments, clustered.centeredEmbeddings, {
      maxSamples: 8,
    });
    expect(sampled.samples).toHaveLength(8);
    expect(sampled.representativeIndices.has(19)).toBe(true);
    expect(sampled.orderedMembers.slice(0, 8).every((m) => sampled.representativeIndices.has(m.commentIndex))).toBe(true);
  });

  it("clusters and projects 1,000 comments (256d) within interactive latency", () => {
    const { comments, embeddings } = buildSyntheticDataset({
      clusterCount: 6,
      perCluster: 150,
      noiseCount: 70,
      lowSignalCount: 30,
      dimensions: 256,
      seed: 2026,
    });
    expect(comments).toHaveLength(1000);

    const start = Date.now();
    const clustered = createCosineClusterer().cluster(comments, embeddings);
    const projected = createSemanticProjector().project(clustered.centeredEmbeddings, clustered.clusters);
    const elapsedMs = Date.now() - start;

    expect(clustered.clusters.length).toBeGreaterThanOrEqual(4);
    expect(clustered.clusters.length).toBeLessThanOrEqual(10);
    expect(clustered.outlierIndices.length).toBeGreaterThanOrEqual(30);
    expect(projected.points).toHaveLength(1000);
    expect(elapsedMs).toBeLessThan(8000);
  });

  it("breaks a heavily polarized 1,000-comment video into granular sub-themes instead of collapsing into 2 clusters", () => {
    const { comments, embeddings } = buildPolarizedDataset({
      dimensions: 256,
      seed: 4242,
    });
    expect(comments).toHaveLength(1000);

    const clustered = createCosineClusterer().cluster(comments, embeddings);

    expect(clustered.clusters.length).toBeGreaterThanOrEqual(4);
    expect(clustered.clusters.length).toBeLessThanOrEqual(10);
    // No single cluster should swallow >45% of comments when distinct sub-arguments exist
    const largest = clustered.clusters[0].commentCount;
    expect(largest).toBeLessThan(450);
  });
});

function buildSyntheticDataset({ clusterCount, perCluster, noiseCount, lowSignalCount, dimensions, seed }) {
  const rand = mulberry32(seed);
  // Shared "video topic" offset to simulate real embedding anisotropy
  const sharedOffset = Float32Array.from({ length: dimensions }, () => (rand() - 0.5) * 0.6);
  const centers = Array.from({ length: clusterCount }, (_, clusterIndex) => {
    const vec = new Float32Array(dimensions);
    for (let d = 0; d < dimensions; d += 1) {
      vec[d] = (rand() - 0.5) * 0.4;
    }
    // Give each cluster strong distinct signal in orthogonal bands
    const bandStart = Math.floor((clusterIndex * dimensions) / clusterCount);
    const bandEnd = Math.floor(((clusterIndex + 1) * dimensions) / clusterCount);
    for (let d = bandStart; d < bandEnd; d += 1) {
      vec[d] += 2.2;
    }
    return normalizeVector(vec);
  });

  const comments = [];
  const embeddings = [];
  let idCounter = 1;

  for (let c = 0; c < clusterCount; c += 1) {
    for (let i = 0; i < perCluster; i += 1) {
      const vec = new Float32Array(dimensions);
      for (let d = 0; d < dimensions; d += 1) {
        vec[d] = centers[c][d] + sharedOffset[d] + (rand() - 0.5) * 0.25;
      }
      comments.push({
        id: `c-${idCounter}`,
        author: `Autor ${idCounter}`,
        text: `Comentário detalhado sobre tema ${c + 1} exemplo ${i + 1}`,
        likes: Math.floor(rand() * 100),
        dedupKey: `tema ${c + 1} exemplo ${i + 1}`,
        isLowSignal: false,
      });
      embeddings.push(normalizeVector(vec));
      idCounter += 1;
    }
  }

  for (let i = 0; i < noiseCount; i += 1) {
    const vec = new Float32Array(dimensions);
    for (let d = 0; d < dimensions; d += 1) {
      vec[d] = sharedOffset[d] + (rand() - 0.5) * 2.5;
    }
    comments.push({
      id: `n-${idCounter}`,
      author: `Autor ${idCounter}`,
      text: `Comentário aleatório fora do assunto ${i + 1}`,
      likes: Math.floor(rand() * 10),
      dedupKey: `aleatorio ${i + 1}`,
      isLowSignal: false,
    });
    embeddings.push(normalizeVector(vec));
    idCounter += 1;
  }

  for (let i = 0; i < lowSignalCount; i += 1) {
    const vec = new Float32Array(dimensions);
    for (let d = 0; d < dimensions; d += 1) {
      vec[d] = sharedOffset[d] + (rand() - 0.5) * 1.5;
    }
    comments.push({
      id: `ls-${idCounter}`,
      author: `Autor ${idCounter}`,
      text: "🔥🔥",
      likes: 0,
      dedupKey: "🔥🔥",
      isLowSignal: true,
    });
    embeddings.push(normalizeVector(vec));
    idCounter += 1;
  }

  return { comments, embeddings };
}

function buildPolarizedDataset({ dimensions, seed }) {
  const rand = mulberry32(seed);
  const sharedOffset = Float32Array.from({ length: dimensions }, () => (rand() - 0.5) * 0.5);
  const poleA = Float32Array.from({ length: dimensions }, (_, d) => (d < 40 ? 2.6 : 0));
  const poleB = Float32Array.from({ length: dimensions }, (_, d) => (d >= 40 && d < 80 ? 2.6 : 0));

  // 4 sub-arguments inside Pole A (650 comments total), 2 sub-arguments inside Pole B (260 comments total), 90 noise
  const specs = [
    { pole: poleA, bandStart: 80, bandEnd: 110, count: 180, label: "A1" },
    { pole: poleA, bandStart: 110, bandEnd: 140, count: 170, label: "A2" },
    { pole: poleA, bandStart: 140, bandEnd: 170, count: 160, label: "A3" },
    { pole: poleA, bandStart: 170, bandEnd: 200, count: 140, label: "A4" },
    { pole: poleB, bandStart: 200, bandEnd: 228, count: 140, label: "B1" },
    { pole: poleB, bandStart: 228, bandEnd: 256, count: 120, label: "B2" },
  ];

  const comments = [];
  const embeddings = [];
  let idCounter = 1;

  for (const spec of specs) {
    for (let i = 0; i < spec.count; i += 1) {
      const vec = new Float32Array(dimensions);
      for (let d = 0; d < dimensions; d += 1) {
        const subSignal = d >= spec.bandStart && d < spec.bandEnd ? 1.1 : 0;
        vec[d] = sharedOffset[d] + spec.pole[d] + subSignal + (rand() - 0.5) * 0.45;
      }
      comments.push({
        id: `p-${idCounter}`,
        author: `Autor ${idCounter}`,
        text: `Argumento polarizado ${spec.label} número ${i + 1}`,
        likes: Math.floor(rand() * 50),
        dedupKey: `polarizado ${spec.label} ${i + 1}`,
        isLowSignal: false,
      });
      embeddings.push(normalizeVector(vec));
      idCounter += 1;
    }
  }

  for (let i = 0; i < 90; i += 1) {
    const vec = new Float32Array(dimensions);
    for (let d = 0; d < dimensions; d += 1) {
      vec[d] = sharedOffset[d] + (rand() - 0.5) * 2.2;
    }
    comments.push({
      id: `pn-${idCounter}`,
      author: `Autor ${idCounter}`,
      text: `Comentário disperso ${i + 1}`,
      likes: 0,
      dedupKey: `disperso ${i + 1}`,
      isLowSignal: false,
    });
    embeddings.push(normalizeVector(vec));
    idCounter += 1;
  }

  return { comments, embeddings };
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
