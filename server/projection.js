import { UMAP } from "umap-js";
import { dotProduct } from "./clustering.js";

const DEFAULT_SEED = 1337;

export function createSemanticProjector({ seed = DEFAULT_SEED } = {}) {
  return {
    project(centeredEmbeddings, clusters) {
      const count = centeredEmbeddings.length;
      if (count === 0) {
        return { points: [], centroids: new Map() };
      }

      let rawCoords;
      if (count === 1) {
        rawCoords = [[0, 0]];
      } else if (count < 15) {
        rawCoords = projectWithPca2d(centeredEmbeddings);
      } else {
        rawCoords = projectWithUmap2d(centeredEmbeddings, seed);
      }

      const normalized = normalizeCoordinates(rawCoords, seed);
      const centroids = new Map();

      for (const cluster of clusters) {
        let sumX = 0;
        let sumY = 0;
        let weightSum = 0;
        for (const member of cluster.members) {
          const point = normalized[member.commentIndex];
          const weight = Math.max(0.1, member.similarity);
          sumX += point.x * weight;
          sumY += point.y * weight;
          weightSum += weight;
        }
        centroids.set(cluster.id, {
          x: round4(clamp(sumX / Math.max(1e-9, weightSum), -1, 1)),
          y: round4(clamp(sumY / Math.max(1e-9, weightSum), -1, 1)),
        });
      }

      return { points: normalized, centroids };
    },
  };
}

function projectWithUmap2d(vectors, seed) {
  const count = vectors.length;
  const nNeighbors = Math.min(15, Math.max(4, Math.floor(count / 5)));
  const { knnIndices, knnDistances } = computeExactCosineKnn(vectors, nNeighbors);
  const nEpochs = count > 400 ? 180 : 220;

  const umap = new UMAP({
    nComponents: 2,
    nNeighbors,
    minDist: 0.18,
    spread: 1.0,
    nEpochs,
    random: mulberry32(seed),
  });
  umap.setPrecomputedKNN(knnIndices, knnDistances);

  // Pass lightweight placeholder rows matching count since KNN is already precomputed.
  const dummyX = Array.from({ length: count }, () => [0]);
  return umap.fit(dummyX);
}

function computeExactCosineKnn(vectors, k) {
  const count = vectors.length;
  const knnIndices = new Array(count);
  const knnDistances = new Array(count);

  // Compute full pairwise cosine distance matrix once (symmetric)
  const distMatrix = new Float32Array(count * count);
  for (let i = 0; i < count; i += 1) {
    const vi = vectors[i];
    for (let j = i + 1; j < count; j += 1) {
      const sim = clamp(dotProduct(vi, vectors[j]), -1, 1);
      // Use tiny floor for distinct indices so identical vectors remain connected in UMAP search graph
      const dist = Math.max(1e-6, 1 - sim);
      distMatrix[i * count + j] = dist;
      distMatrix[j * count + i] = dist;
    }
  }

  for (let i = 0; i < count; i += 1) {
    const rowOffset = i * count;
    const indices = new Array(k);
    const distances = new Array(k);
    indices[0] = i;
    distances[0] = 0;

    // Maintain sorted top (k - 1) nearest neighbors via insertion
    let filled = 1;
    for (let j = 0; j < count; j += 1) {
      if (j === i) continue;
      const dist = distMatrix[rowOffset + j];
      if (filled < k) {
        let pos = filled;
        while (pos > 1 && distances[pos - 1] > dist) {
          distances[pos] = distances[pos - 1];
          indices[pos] = indices[pos - 1];
          pos -= 1;
        }
        distances[pos] = dist;
        indices[pos] = j;
        filled += 1;
      } else if (dist < distances[k - 1]) {
        let pos = k - 1;
        while (pos > 1 && distances[pos - 1] > dist) {
          distances[pos] = distances[pos - 1];
          indices[pos] = indices[pos - 1];
          pos -= 1;
        }
        distances[pos] = dist;
        indices[pos] = j;
      }
    }

    knnIndices[i] = indices;
    knnDistances[i] = distances;
  }

  return { knnIndices, knnDistances };
}

/**
 * Deterministic 2D PCA via Gram-matrix power iteration (used for N < 15 where UMAP has too few points).
 */
function projectWithPca2d(vectors) {
  const count = vectors.length;
  const dims = vectors[0].length;
  const mean = new Float64Array(dims);
  for (let i = 0; i < count; i += 1) {
    for (let d = 0; d < dims; d += 1) {
      mean[d] += vectors[i][d];
    }
  }
  for (let d = 0; d < dims; d += 1) mean[d] /= count;

  const centered = vectors.map((v) => {
    const out = new Float64Array(dims);
    for (let d = 0; d < dims; d += 1) out[d] = v[d] - mean[d];
    return out;
  });

  // Gram matrix G (N x N) where G[i,j] = centered[i] . centered[j]
  const gram = new Float64Array(count * count);
  for (let i = 0; i < count; i += 1) {
    for (let j = i; j < count; j += 1) {
      let sum = 0;
      for (let d = 0; d < dims; d += 1) sum += centered[i][d] * centered[j][d];
      gram[i * count + j] = sum;
      gram[j * count + i] = sum;
    }
  }

  const first = powerIteration(gram, count, null);
  const second = powerIteration(gram, count, first.vector);

  const scale1 = Math.sqrt(Math.max(0, first.eigenvalue));
  const scale2 = Math.sqrt(Math.max(0, second.eigenvalue));

  return Array.from({ length: count }, (_, i) => [
    first.vector[i] * (scale1 || 1),
    second.vector[i] * (scale2 || 1),
  ]);
}

function powerIteration(matrix, size, orthogonalTo) {
  let vec = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    vec[i] = Math.sin((i + 1) * 1.61803398875) + (orthogonalTo ? Math.cos((i + 1) * 2.71828) : 0);
  }
  if (orthogonalTo) deflateVector(vec, orthogonalTo);
  normalize64(vec);

  let eigenvalue = 0;
  for (let iter = 0; iter < 60; iter += 1) {
    const next = new Float64Array(size);
    for (let i = 0; i < size; i += 1) {
      let sum = 0;
      const rowOffset = i * size;
      for (let j = 0; j < size; j += 1) {
        sum += matrix[rowOffset + j] * vec[j];
      }
      next[i] = sum;
    }
    if (orthogonalTo) deflateVector(next, orthogonalTo);
    eigenvalue = norm64(next);
    if (eigenvalue <= 1e-12) break;
    for (let i = 0; i < size; i += 1) next[i] /= eigenvalue;
    vec = next;
  }

  return { vector: vec, eigenvalue };
}

function deflateVector(vec, basis) {
  let proj = 0;
  for (let i = 0; i < vec.length; i += 1) proj += vec[i] * basis[i];
  for (let i = 0; i < vec.length; i += 1) vec[i] -= proj * basis[i];
}

function norm64(vec) {
  let sum = 0;
  for (let i = 0; i < vec.length; i += 1) sum += vec[i] * vec[i];
  return Math.sqrt(sum);
}

function normalize64(vec) {
  const length = norm64(vec);
  if (length <= 1e-12) return;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= length;
}

function normalizeCoordinates(rawCoords, seed) {
  const count = rawCoords.length;
  const xs = rawCoords.map((coord) => (Number.isFinite(coord[0]) ? coord[0] : 0));
  const ys = rawCoords.map((coord) => (Number.isFinite(coord[1]) ? coord[1] : 0));

  const xBounds = robustBounds(xs);
  const yBounds = robustBounds(ys);
  const xCenter = (xBounds.min + xBounds.max) / 2;
  const yCenter = (yBounds.min + yBounds.max) / 2;
  const halfSpan = Math.max((xBounds.max - xBounds.min) / 2, (yBounds.max - yBounds.min) / 2, 1e-6);

  const rand = mulberry32(seed + 97);
  const seen = new Map();

  return rawCoords.map((_, index) => {
    let x = clamp(((xs[index] - xCenter) / halfSpan) * 0.92, -1, 1);
    let y = clamp(((ys[index] - yCenter) / halfSpan) * 0.92, -1, 1);

    // Prevent identical coordinates from stacking invisibly on top of each other
    const key = `${Math.round(x * 1000)}:${Math.round(y * 1000)}`;
    const collisions = seen.get(key) ?? 0;
    seen.set(key, collisions + 1);
    if (collisions > 0) {
      const angle = rand() * Math.PI * 2;
      const radius = 0.008 + Math.min(collisions, 8) * 0.003;
      x = clamp(x + Math.cos(angle) * radius, -1, 1);
      y = clamp(y + Math.sin(angle) * radius, -1, 1);
    }

    return { x: round4(x), y: round4(y) };
  });
}

function robustBounds(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < 20) {
    return { min: sorted[0], max: sorted[sorted.length - 1] };
  }
  const lowIndex = Math.floor((sorted.length - 1) * 0.02);
  const highIndex = Math.ceil((sorted.length - 1) * 0.98);
  return { min: sorted[lowIndex], max: sorted[highIndex] };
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

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round4(value) {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}
