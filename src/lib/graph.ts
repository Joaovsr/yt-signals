import type { AnalysisResult, Sentiment, SentimentBreakdown } from "./analysis";

export type GraphNodeKind = "cluster" | "comment" | "outlier";

export type GraphNode = {
  id: string;
  kind: GraphNodeKind;
  clusterId?: string;
  x: number;
  y: number;
  fx: number;
  fy: number;
  radius: number;
  color: string;
  label: string;
  eyebrow: string;
  description: string;
  meta: string[];
  evidence?: string[];
  commentCount?: number;
  sentimentBreakdown?: SentimentBreakdown;
  similarity?: number;
  isRepresentative?: boolean;
};

export type GraphEdge = {
  id: string;
  clusterId: string;
  source: string | GraphNode;
  target: string | GraphNode;
  color: string;
  strength: "soft" | "strong";
};

export type ClusterHalo = {
  clusterId: string;
  x: number;
  y: number;
  radius: number;
  color: string;
};

export type InsightGraph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  halos: ClusterHalo[];
};

const WORLD_HALF_SPAN = 420;
const OUTLIER_COLOR = "#7d8590";

const palette = [
  "#ff7ca8",
  "#4fc6e8",
  "#be7cff",
  "#f1c75b",
  "#64d493",
  "#ff9369",
  "#e56b74",
  "#9b8cff",
  "#5ed4c6",
  "#f299c2",
];

const sentimentLabel: Record<Sentiment, string> = {
  positive: "Positivo",
  neutral: "Neutro",
  negative: "Negativo",
};

export function createInsightGraph(result: AnalysisResult): InsightGraph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const halos: ClusterHalo[] = [];

  const video = result.video;
  const clusterNodes: GraphNode[] = [];
  const pointNodes: GraphNode[] = [];

  video.clusters.forEach((cluster, clusterIndex) => {
    const color = palette[clusterIndex % palette.length];
    const clusterNodeId = `cluster:${video.videoId}:${cluster.id}`;
    const cx = cluster.centroid.x * WORLD_HALF_SPAN;
    const cy = cluster.centroid.y * WORLD_HALF_SPAN;
    const clusterRadius = Math.min(34, 12 + Math.sqrt(cluster.commentCount) * 1.9);

    const clusterNode: GraphNode = {
      id: clusterNodeId,
      kind: "cluster",
      clusterId: cluster.id,
      x: cx,
      y: cy,
      fx: cx,
      fy: cy,
      radius: clusterRadius,
      color,
      label: cluster.label,
      eyebrow: `Cluster · ${sentimentLabel[cluster.sentiment]}`,
      description: cluster.description,
      meta: [
        `${cluster.commentCount} comentários`,
        `Coesão ${Math.round(cluster.cohesion * 100)}%`,
        ...(cluster.keywords.length > 0 ? [cluster.keywords.join(" · ")] : []),
      ],
      evidence: cluster.comments.map((comment) => `${comment.author}: ${comment.text}`),
      commentCount: cluster.commentCount,
      sentimentBreakdown: cluster.sentimentBreakdown,
    };
    clusterNodes.push(clusterNode);

    const memberDistances: number[] = [];

    cluster.comments.forEach((comment) => {
      const px = comment.x * WORLD_HALF_SPAN;
      const py = comment.y * WORLD_HALF_SPAN;
      const commentNodeId = `comment:${video.videoId}:${cluster.id}:${comment.id}`;
      const baseRadius = comment.isRepresentative ? 4.4 : 3.2;
      const likeBoost = Math.min(Math.log10(comment.likes + 1), 3) * 1.15;

      const commentNode: GraphNode = {
        id: commentNodeId,
        kind: "comment",
        clusterId: cluster.id,
        x: px,
        y: py,
        fx: px,
        fy: py,
        radius: baseRadius + likeBoost,
        color,
        label: comment.author,
        eyebrow: `Comentário · ${comment.likes.toLocaleString("pt-BR")} likes`,
        description: comment.text,
        meta: [
          cluster.label,
          `Afinidade ${Math.round(comment.similarity * 100)}%`,
          ...(comment.isRepresentative ? ["Representativo"] : []),
        ],
        similarity: comment.similarity,
        isRepresentative: comment.isRepresentative,
      };
      pointNodes.push(commentNode);
      memberDistances.push(Math.hypot(px - cx, py - cy));

      edges.push({
        id: `${clusterNodeId}-${commentNodeId}`,
        clusterId: cluster.id,
        source: clusterNodeId,
        target: commentNodeId,
        color,
        strength: comment.isRepresentative ? "strong" : "soft",
      });
    });

    memberDistances.sort((a, b) => a - b);
    const p80 = memberDistances.length > 0
      ? memberDistances[Math.floor((memberDistances.length - 1) * 0.8)]
      : 48;

    halos.push({
      clusterId: cluster.id,
      x: cx,
      y: cy,
      radius: Math.max(clusterRadius + 28, Math.min(185, p80 + 24)),
      color,
    });
  });

  video.outliers.forEach((outlier) => {
    const px = outlier.x * WORLD_HALF_SPAN;
    const py = outlier.y * WORLD_HALF_SPAN;
    pointNodes.push({
      id: `outlier:${video.videoId}:${outlier.id}`,
      kind: "outlier",
      x: px,
      y: py,
      fx: px,
      fy: py,
      radius: 2.6 + Math.min(Math.log10(outlier.likes + 1), 3) * 0.8,
      color: OUTLIER_COLOR,
      label: outlier.author,
      eyebrow: `Disperso · ${outlier.likes.toLocaleString("pt-BR")} likes`,
      description: outlier.text,
      meta: ["Fora dos temas principais", video.title],
    });
  });

  // Gentle deterministic collision relaxation so nearby points and labels stay readable
  relaxCollisions(pointNodes, 2, 1.4);
  relaxCollisions(clusterNodes, 6, 30);

  // Sync halo centers with relaxed cluster centroids
  const haloByCluster = new Map(halos.map((halo) => [halo.clusterId, halo]));
  for (const clusterNode of clusterNodes) {
    if (!clusterNode.clusterId) continue;
    const halo = haloByCluster.get(clusterNode.clusterId);
    if (halo) {
      halo.x = clusterNode.x;
      halo.y = clusterNode.y;
    }
  }

  // Paint outliers and comments first, then cluster centroids on top
  nodes.push(...pointNodes, ...clusterNodes);
  return { nodes, edges, halos };
}

function relaxCollisions(nodes: GraphNode[], iterations: number, padding: number) {
  const count = nodes.length;
  if (count <= 1) return;

  // Spatial grid keeps collision checks fast even at 1,000 points
  const cellSize = 26;
  for (let iter = 0; iter < iterations; iter += 1) {
    const grid = new Map<string, number[]>();
    for (let i = 0; i < count; i += 1) {
      const gx = Math.floor(nodes[i].x / cellSize);
      const gy = Math.floor(nodes[i].y / cellSize);
      const key = `${gx}:${gy}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(i);
    }

    for (let i = 0; i < count; i += 1) {
      const a = nodes[i];
      const gx = Math.floor(a.x / cellSize);
      const gy = Math.floor(a.y / cellSize);
      const searchSpan = Math.max(1, Math.ceil((a.radius * 2 + padding) / cellSize));

      for (let dx = -searchSpan; dx <= searchSpan; dx += 1) {
        for (let dy = -searchSpan; dy <= searchSpan; dy += 1) {
          const bucket = grid.get(`${gx + dx}:${gy + dy}`);
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            const b = nodes[j];
            const diffX = b.x - a.x;
            const diffY = b.y - a.y;
            const dist = Math.hypot(diffX, diffY);
            const minDist = a.radius + b.radius + padding;
            if (dist < minDist) {
              const overlap = (minDist - dist) * 0.5;
              const angle = dist > 1e-4 ? Math.atan2(diffY, diffX) : ((i + j) % 12) * (Math.PI / 6);
              const shiftX = Math.cos(angle) * overlap;
              const shiftY = Math.sin(angle) * overlap;
              a.x -= shiftX;
              a.y -= shiftY;
              b.x += shiftX;
              b.y += shiftY;
            }
          }
        }
      }
    }
  }

  for (const node of nodes) {
    node.fx = node.x;
    node.fy = node.y;
  }
}
