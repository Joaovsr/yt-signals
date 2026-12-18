import { normalizeVector } from "./embeddings.js";

const DEFAULT_ALGORITHM = "cosine-ward-v2";

export function dotProduct(a, b) {
  let sum = 0;
  for (let index = 0; index < a.length; index += 1) {
    sum += a[index] * b[index];
  }
  return sum;
}

export function centerAndNormalize(vectors, eligibleIndices) {
  if (vectors.length === 0) return [];
  const dimensions = vectors[0].length;
  const mean = new Float64Array(dimensions);
  const indices = eligibleIndices && eligibleIndices.length > 0
    ? eligibleIndices
    : Array.from({ length: vectors.length }, (_, index) => index);

  for (const index of indices) {
    const vector = vectors[index];
    for (let dim = 0; dim < dimensions; dim += 1) {
      mean[dim] += vector[dim];
    }
  }
  const invCount = 1 / indices.length;
  for (let dim = 0; dim < dimensions; dim += 1) {
    mean[dim] *= invCount;
  }

  return vectors.map((vector) => {
    const centered = new Float32Array(dimensions);
    let normSq = 0;
    for (let dim = 0; dim < dimensions; dim += 1) {
      const value = vector[dim] - mean[dim];
      centered[dim] = value;
      normSq += value * value;
    }
    if (normSq <= 1e-12) {
      return normalizeVector(vector);
    }
    const invNorm = 1 / Math.sqrt(normSq);
    for (let dim = 0; dim < dimensions; dim += 1) {
      centered[dim] *= invNorm;
    }
    return centered;
  });
}

export function createCosineClusterer({
  minClusters = 2,
  maxClusters = 10,
} = {}) {
  return {
    algorithm: DEFAULT_ALGORITHM,
    cluster(comments, rawEmbeddings) {
      if (!Array.isArray(comments) || comments.length === 0) {
        throw new Error("Comments are required for clustering");
      }
      if (!Array.isArray(rawEmbeddings) || rawEmbeddings.length !== comments.length) {
        throw new Error("Embeddings length must match comments length");
      }

      const eligibleIndices = [];
      const preFilteredOutlierIndices = [];
      for (let index = 0; index < comments.length; index += 1) {
        if (comments[index].isLowSignal) {
          preFilteredOutlierIndices.push(index);
        } else {
          eligibleIndices.push(index);
        }
      }

      const centeredEmbeddings = centerAndNormalize(rawEmbeddings, eligibleIndices);
      const count = eligibleIndices.length;

      if (count === 0) {
        throw new Error("No eligible comments available for clustering");
      }

      const eligibleVectors = eligibleIndices.map((index) => centeredEmbeddings[index]);
      const eligibleRawVectors = eligibleIndices.map((index) => rawEmbeddings[index]);
      const simMatrix = computeSimilarityMatrix(eligibleVectors);
      const merges = buildWardMerges(simMatrix, count);

      const isSmall = count < 25;
      const isLarge = count >= 150;
      const minClusterSize = isSmall
        ? (count < 8 ? 1 : 2)
        : Math.max(3, Math.min(12, Math.floor(count * 0.015)));
      const targetMin = isSmall
        ? Math.min(2, count)
        : isLarge
          ? Math.max(minClusters, 4)
          : Math.max(minClusters, 2);
      const targetMax = isSmall
        ? Math.min(5, Math.max(targetMin, Math.floor(count / Math.max(1, minClusterSize))))
        : Math.min(maxClusters, Math.max(targetMin, Math.floor(count / Math.max(1, minClusterSize))));

      const cutResult = selectBestCut({
        count,
        merges,
        simMatrix,
        minClusterSize,
        targetMin,
        targetMax,
        isSmall,
        isLarge,
      });

      const splitResult = splitOversizedClusters({
        groups: cutResult.validGroups,
        orphanLocalIndices: cutResult.orphanLocalIndices,
        eligibleRawVectors,
        totalEligible: count,
        minClusterSize,
        maxClusters,
      });

      const refined = refineClustersAndOutliers({
        groups: splitResult.validGroups,
        orphanLocalIndices: splitResult.orphanLocalIndices,
        eligibleVectors,
        maxClusters,
        minClusterSize: isSmall ? (count < 8 ? 1 : 2) : Math.max(3, Math.floor(minClusterSize * 0.75)),
        isSmall,
      });

      const clusterItems = refined.clusters.map((group) => {
        const centroid = computeCentroid(group.localIndices, eligibleVectors);
        const members = group.localIndices.map((localIndex) => {
          const commentIndex = eligibleIndices[localIndex];
          const rawSim = clamp(dotProduct(eligibleVectors[localIndex], centroid), -1, 1);
          return {
            commentIndex,
            similarity: round3((rawSim + 1) / 2),
            rawSimilarity: rawSim,
          };
        });
        const totalLikes = members.reduce((sum, member) => sum + comments[member.commentIndex].likes, 0);
        const cohesion = round3(
          members.reduce((sum, member) => sum + member.similarity, 0) / Math.max(1, members.length),
        );
        return {
          centroidVector: centroid,
          members,
          commentCount: members.length,
          totalLikes,
          cohesion,
        };
      });

      clusterItems.sort((left, right) => (
        right.commentCount - left.commentCount
        || right.totalLikes - left.totalLikes
        || left.members[0].commentIndex - right.members[0].commentIndex
      ));

      const clusters = clusterItems.map((cluster, index) => ({
        id: `cluster-${index + 1}`,
        centroidVector: cluster.centroidVector,
        commentCount: cluster.commentCount,
        totalLikes: cluster.totalLikes,
        cohesion: cluster.cohesion,
        members: cluster.members,
      }));

      const outlierIndices = [
        ...preFilteredOutlierIndices,
        ...refined.outlierLocalIndices.map((localIndex) => eligibleIndices[localIndex]),
      ].sort((a, b) => a - b);

      return {
        algorithm: DEFAULT_ALGORITHM,
        centeredEmbeddings,
        clusters,
        outlierIndices,
      };
    },
  };
}

export function computeSimilarityMatrix(vectors) {
  const count = vectors.length;
  const matrix = new Float32Array(count * count);
  for (let i = 0; i < count; i += 1) {
    matrix[i * count + i] = 1;
    const vi = vectors[i];
    for (let j = i + 1; j < count; j += 1) {
      const sim = clamp(dotProduct(vi, vectors[j]), -1, 1);
      matrix[i * count + j] = sim;
      matrix[j * count + i] = sim;
    }
  }
  return matrix;
}

/**
 * Exact Ward's minimum-variance hierarchical clustering on unit vectors via Nearest-Neighbor Chain in O(N^2).
 * For unit vectors, singleton Ward merge cost Delta-SSE({i}, {j}) = 1 - cosine(i, j).
 * Lance-Williams update preserves exact reducibility and strongly resists single/average-linkage chaining.
 */
function buildWardMerges(simMatrix, count) {
  if (count <= 1) return [];

  const cost = new Float32Array(count * count);
  for (let i = 0; i < count; i += 1) {
    const row = i * count;
    for (let j = i + 1; j < count; j += 1) {
      const dist = Math.max(0, 1 - simMatrix[row + j]);
      cost[row + j] = dist;
      cost[j * count + i] = dist;
    }
  }

  const sizes = new Int32Array(count).fill(1);
  const activeList = Array.from({ length: count }, (_, index) => index);
  const merges = [];
  const chain = [];

  while (activeList.length > 1) {
    if (chain.length === 0) {
      chain.push(activeList[0]);
    }
    const current = chain[chain.length - 1];
    let bestNeighbor = -1;
    let bestCost = Infinity;
    const currentRow = current * count;

    for (let idx = 0; idx < activeList.length; idx += 1) {
      const candidate = activeList[idx];
      if (candidate === current) continue;
      const value = cost[currentRow + candidate];
      if (value < bestCost || (value === bestCost && candidate < bestNeighbor)) {
        bestCost = value;
        bestNeighbor = candidate;
      }
    }

    if (chain.length >= 2 && chain[chain.length - 2] === bestNeighbor) {
      chain.pop();
      chain.pop();

      const keep = Math.min(current, bestNeighbor);
      const drop = Math.max(current, bestNeighbor);
      const sizeKeep = sizes[keep];
      const sizeDrop = sizes[drop];
      const newSize = sizeKeep + sizeDrop;

      merges.push({ keep, drop, cost: bestCost, newSize });

      const keepRow = keep * count;
      const dropRow = drop * count;
      for (let idx = 0; idx < activeList.length; idx += 1) {
        const other = activeList[idx];
        if (other === keep || other === drop) continue;
        const sizeOther = sizes[other];
        const denom = newSize + sizeOther;
        const updated = Math.max(
          0,
          (
            (sizeKeep + sizeOther) * cost[keepRow + other]
            + (sizeDrop + sizeOther) * cost[dropRow + other]
            - sizeOther * bestCost
          ) / denom,
        );
        cost[keepRow + other] = updated;
        cost[other * count + keep] = updated;
      }

      sizes[keep] = newSize;
      const dropPos = activeList.indexOf(drop);
      activeList[dropPos] = activeList[activeList.length - 1];
      activeList.pop();
    } else {
      chain.push(bestNeighbor);
    }
  }

  return merges;
}

function selectBestCut({ count, merges, simMatrix, minClusterSize, targetMin, targetMax, isSmall, isLarge }) {
  // Replay Ward merges in order of ascending merge cost (standard dendrogram height)
  const orderedMerges = [...merges].sort((a, b) => a.cost - b.cost);
  const parent = Int32Array.from({ length: count }, (_, index) => index);
  const size = new Int32Array(count).fill(1);

  const find = (node) => {
    let root = node;
    while (parent[root] !== root) root = parent[root];
    let curr = node;
    while (curr !== root) {
      const next = parent[curr];
      parent[curr] = root;
      curr = next;
    }
    return root;
  };

  let validCount = minClusterSize <= 1 ? count : 0;
  const candidateSteps = [];

  for (let step = 0; step < orderedMerges.length; step += 1) {
    const merge = orderedMerges[step];
    const ra = find(merge.keep);
    const rb = find(merge.drop);
    if (ra === rb) continue;

    const wasValidA = size[ra] >= minClusterSize;
    const wasValidB = size[rb] >= minClusterSize;
    const keep = Math.min(ra, rb);
    const drop = Math.max(ra, rb);
    parent[drop] = keep;
    size[keep] += size[drop];
    const isNowValid = size[keep] >= minClusterSize;

    validCount += (isNowValid ? 1 : 0) - (wasValidA ? 1 : 0) - (wasValidB ? 1 : 0);

    if (validCount >= targetMin && validCount <= targetMax) {
      candidateSteps.push({ step: step + 1, validCount, cost: merge.cost });
    }
  }

  // Keep representative cut points per validCount so every granularity (e.g. 4..10) is fairly evaluated
  const sampledSteps = sampleCandidateStepsByCount(candidateSteps, 32);
  let bestCut = null;

  for (const candidate of sampledSteps) {
    const partition = buildPartitionAtStep(count, orderedMerges, candidate.step, minClusterSize);
    if (partition.validGroups.length < 2) continue;
    const score = evaluatePartition(partition, simMatrix, count, isSmall, isLarge);
    if (!bestCut || score > bestCut.score) {
      bestCut = { ...partition, score };
    }
  }

  if (bestCut) {
    return bestCut;
  }

  const fallbackClusters = Math.min(targetMax, Math.max(1, Math.min(4, count)));
  const fallbackStep = Math.max(0, orderedMerges.length - (fallbackClusters - 1));
  const fallback = buildPartitionAtStep(count, orderedMerges, fallbackStep, 1);
  return {
    validGroups: fallback.validGroups.slice(0, targetMax),
    orphanLocalIndices: fallback.validGroups.slice(targetMax).flat().concat(fallback.orphanLocalIndices),
  };
}

function sampleCandidateStepsByCount(candidates, maxEvaluations) {
  if (candidates.length <= maxEvaluations) return candidates;
  const byCount = new Map();
  for (const item of candidates) {
    let bucket = byCount.get(item.validCount);
    if (!bucket) {
      bucket = [];
      byCount.set(item.validCount, bucket);
    }
    bucket.push(item);
  }

  const perBucket = Math.max(2, Math.floor(maxEvaluations / Math.max(1, byCount.size)));
  const selected = [];
  const seen = new Set();

  for (const bucket of byCount.values()) {
    // Prefer late steps inside each validCount plateau (most complete coverage before merging further)
    const indices = bucket.length <= perBucket
      ? bucket.map((_, idx) => idx)
      : Array.from({ length: perBucket }, (_, idx) => (
        Math.round(((idx + 1) / perBucket) * (bucket.length - 1))
      ));
    for (const idx of indices) {
      const picked = bucket[idx];
      if (!seen.has(picked.step)) {
        seen.add(picked.step);
        selected.push(picked);
      }
    }
  }

  return selected.sort((a, b) => a.step - b.step);
}

/**
 * On large polarized videos, a single macro-cluster can absorb >38% of comments across distinct sub-arguments.
 * Re-centering embeddings locally inside an oversized cluster removes the shared macro-stance and reveals sub-themes.
 */
function splitOversizedClusters({
  groups,
  orphanLocalIndices,
  eligibleRawVectors,
  totalEligible,
  minClusterSize,
  maxClusters,
}) {
  if (totalEligible < 120) {
    return { validGroups: groups, orphanLocalIndices };
  }

  const working = groups.map((members) => [...members]);
  const orphans = [...orphanLocalIndices];
  const maxSplitRounds = 3;

  for (let round = 0; round < maxSplitRounds && working.length < maxClusters; round += 1) {
    let largestIdx = -1;
    let largestSize = 0;
    for (let idx = 0; idx < working.length; idx += 1) {
      if (working[idx].length > largestSize) {
        largestSize = working[idx].length;
        largestIdx = idx;
      }
    }

    const share = largestSize / totalEligible;
    if (largestIdx < 0 || share <= 0.38 || largestSize < minClusterSize * 3) {
      break;
    }

    const targetMembers = working[largestIdx];
    const localRaw = targetMembers.map((localIndex) => eligibleRawVectors[localIndex]);
    const localCentered = centerAndNormalize(localRaw);
    const localSim = computeSimilarityMatrix(localCentered);
    const localMerges = buildWardMerges(localSim, localCentered.length);

    const subMinSize = Math.max(minClusterSize, Math.floor(targetMembers.length * 0.14));
    const maxSubK = Math.min(4, maxClusters - working.length + 1);
    if (maxSubK < 2) break;

    const subCut = selectBestCut({
      count: localCentered.length,
      merges: localMerges,
      simMatrix: localSim,
      minClusterSize: subMinSize,
      targetMin: 2,
      targetMax: maxSubK,
      isSmall: false,
      isLarge: false,
    });

    if (subCut.validGroups.length < 2) break;
    const subSilhouette = computeAverageSilhouette(subCut.validGroups, localSim, localCentered.length);
    if (subSilhouette < 0.025) break;

    // Map sub-cluster indices back to global eligible localIndices
    const subGroupsGlobal = subCut.validGroups.map((subGroup) => (
      subGroup.map((subIdx) => targetMembers[subIdx])
    ));

    // Reassign any sub-orphans to their closest sub-cluster centroid in local centered space
    if (subCut.orphanLocalIndices.length > 0) {
      const subCentroids = subCut.validGroups.map((subGroup) => computeCentroid(subGroup, localCentered));
      for (const subOrphan of subCut.orphanLocalIndices) {
        let bestSub = -1;
        let bestSim = -Infinity;
        for (let c = 0; c < subCentroids.length; c += 1) {
          const sim = dotProduct(localCentered[subOrphan], subCentroids[c]);
          if (sim > bestSim) {
            bestSim = sim;
            bestSub = c;
          }
        }
        if (bestSub >= 0 && bestSim >= 0.15) {
          subGroupsGlobal[bestSub].push(targetMembers[subOrphan]);
        } else {
          orphans.push(targetMembers[subOrphan]);
        }
      }
    }

    working.splice(largestIdx, 1, ...subGroupsGlobal);
  }

  return { validGroups: working, orphanLocalIndices: orphans };
}

function buildPartitionAtStep(count, orderedMerges, steps, minClusterSize) {
  const parent = Int32Array.from({ length: count }, (_, index) => index);
  const find = (node) => {
    let root = node;
    while (parent[root] !== root) root = parent[root];
    let curr = node;
    while (curr !== root) {
      const next = parent[curr];
      parent[curr] = root;
      curr = next;
    }
    return root;
  };

  for (let index = 0; index < steps && index < orderedMerges.length; index += 1) {
    const merge = orderedMerges[index];
    const ra = find(merge.keep);
    const rb = find(merge.drop);
    if (ra !== rb) {
      parent[Math.max(ra, rb)] = Math.min(ra, rb);
    }
  }

  const groupsByRoot = new Map();
  for (let index = 0; index < count; index += 1) {
    const root = find(index);
    let members = groupsByRoot.get(root);
    if (!members) {
      members = [];
      groupsByRoot.set(root, members);
    }
    members.push(index);
  }

  const validGroups = [];
  const orphanLocalIndices = [];
  for (const members of groupsByRoot.values()) {
    if (members.length >= minClusterSize) {
      validGroups.push(members);
    } else {
      orphanLocalIndices.push(...members);
    }
  }

  return { validGroups, orphanLocalIndices };
}

function computeAverageSilhouette(validGroups, simMatrix, count) {
  const clusterCount = validGroups.length;
  let assignedCount = 0;
  let silhouetteSum = 0;

  for (let c = 0; c < clusterCount; c += 1) {
    const members = validGroups[c];
    assignedCount += members.length;
    for (let idx = 0; idx < members.length; idx += 1) {
      const i = members[idx];
      let intraDist = 0;
      if (members.length > 1) {
        let simSum = 0;
        for (let otherIdx = 0; otherIdx < members.length; otherIdx += 1) {
          if (otherIdx === idx) continue;
          simSum += simMatrix[i * count + members[otherIdx]];
        }
        intraDist = 1 - simSum / (members.length - 1);
      }

      let minInterDist = Infinity;
      for (let otherCluster = 0; otherCluster < clusterCount; otherCluster += 1) {
        if (otherCluster === c) continue;
        const otherMembers = validGroups[otherCluster];
        let simSum = 0;
        for (let otherIdx = 0; otherIdx < otherMembers.length; otherIdx += 1) {
          simSum += simMatrix[i * count + otherMembers[otherIdx]];
        }
        const dist = 1 - simSum / otherMembers.length;
        if (dist < minInterDist) minInterDist = dist;
      }

      const denom = Math.max(intraDist, minInterDist);
      const s = denom > 1e-9 ? (minInterDist - intraDist) / denom : 0;
      silhouetteSum += s;
    }
  }

  return silhouetteSum / Math.max(1, assignedCount);
}

function evaluatePartition(partition, simMatrix, count, isSmall, isLarge) {
  const { validGroups } = partition;
  const clusterCount = validGroups.length;
  const assignedCount = validGroups.reduce((sum, group) => sum + group.length, 0);
  const largestClusterSize = validGroups.reduce((max, group) => Math.max(max, group.length), 0);
  const avgSilhouette = computeAverageSilhouette(validGroups, simMatrix, count);
  const coverage = assignedCount / count;

  // Penalize low coverage (<65%), but cap at 1.0 above 65% so merging everything into 2 mega-blobs
  // does not receive an artificial coverage bonus over a clean 5-8 topic partition.
  const coverageFactor = coverage >= 0.65 ? 1 : 0.4 + (coverage / 0.65) * 0.6;

  // Mildly penalize extreme dominance on large videos when a single cluster swallows >45% of comments
  const maxShare = largestClusterSize / Math.max(1, assignedCount);
  const imbalancePenalty = isLarge && maxShare > 0.45 ? (maxShare - 0.45) * 0.28 : 0;

  // Mild granularity preference for 5-8 topics on large videos when silhouette scores are close
  const countBonus = isLarge && clusterCount >= 5 && clusterCount <= 8
    ? 0.04
    : !isSmall && clusterCount >= 4 && clusterCount <= 8
      ? 0.02
      : 0;

  return (avgSilhouette + 1) * coverageFactor + countBonus - imbalancePenalty;
}

function refineClustersAndOutliers({
  groups,
  orphanLocalIndices,
  eligibleVectors,
  maxClusters,
  minClusterSize,
  isSmall,
}) {
  const working = groups.map((localIndices) => ({ localIndices: [...localIndices] }));

  // Merge closest pairs if we exceed maxClusters
  while (working.length > maxClusters) {
    const centroids = working.map((group) => computeCentroid(group.localIndices, eligibleVectors));
    let bestI = 0;
    let bestJ = 1;
    let bestSim = -Infinity;
    for (let i = 0; i < centroids.length; i += 1) {
      for (let j = i + 1; j < centroids.length; j += 1) {
        const sim = dotProduct(centroids[i], centroids[j]);
        if (sim > bestSim) {
          bestSim = sim;
          bestI = i;
          bestJ = j;
        }
      }
    }
    working[bestI].localIndices.push(...working[bestJ].localIndices);
    working.splice(bestJ, 1);
  }

  const centroids = working.map((group) => computeCentroid(group.localIndices, eligibleVectors));
  const stats = working.map((group, idx) => computeCentroidStats(group.localIndices, eligibleVectors, centroids[idx]));

  const outlierLocalIndices = [];

  // 1. Try reassigning orphans to close clusters; otherwise keep as outliers
  for (const localIndex of orphanLocalIndices) {
    let bestIdx = -1;
    let bestSim = -Infinity;
    for (let c = 0; c < centroids.length; c += 1) {
      const sim = dotProduct(eligibleVectors[localIndex], centroids[c]);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = c;
      }
    }
    const threshold = isSmall
      ? 0.12
      : Math.min(0.32, Math.max(0.16, stats[bestIdx].mean - 1.2 * stats[bestIdx].std));
    if (bestIdx >= 0 && bestSim >= threshold) {
      working[bestIdx].localIndices.push(localIndex);
    } else {
      outlierLocalIndices.push(localIndex);
    }
  }

  // 2. Evict weak peripheral members on larger videos
  if (!isSmall) {
    for (let c = 0; c < working.length; c += 1) {
      const group = working[c];
      if (group.localIndices.length < 5) continue;
      const centroid = computeCentroid(group.localIndices, eligibleVectors);
      const { mean, std } = computeCentroidStats(group.localIndices, eligibleVectors, centroid);
      const floor = Math.min(0.22, Math.max(0.05, mean - 2.1 * std));
      const kept = [];
      for (const localIndex of group.localIndices) {
        const sim = dotProduct(eligibleVectors[localIndex], centroid);
        if (sim < floor) {
          outlierLocalIndices.push(localIndex);
        } else {
          kept.push(localIndex);
        }
      }
      group.localIndices = kept;
    }
  }

  // 3. Dissolve any cluster that fell below minClusterSize (keep at least 1 cluster)
  const finalClusters = [];
  for (const group of working) {
    if (group.localIndices.length >= minClusterSize) {
      finalClusters.push(group);
    } else {
      outlierLocalIndices.push(...group.localIndices);
    }
  }

  if (finalClusters.length === 0) {
    const allIndices = Array.from({ length: eligibleVectors.length }, (_, index) => index);
    return {
      clusters: [{ localIndices: allIndices }],
      outlierLocalIndices: [],
    };
  }

  return { clusters: finalClusters, outlierLocalIndices };
}

function computeCentroid(localIndices, vectors) {
  const dimensions = vectors[0].length;
  const sum = new Float32Array(dimensions);
  for (const index of localIndices) {
    const vector = vectors[index];
    for (let dim = 0; dim < dimensions; dim += 1) {
      sum[dim] += vector[dim];
    }
  }
  return normalizeVector(sum);
}

function computeCentroidStats(localIndices, vectors, centroid) {
  if (localIndices.length === 0) return { mean: 0, std: 0 };
  let sum = 0;
  const sims = new Float32Array(localIndices.length);
  for (let idx = 0; idx < localIndices.length; idx += 1) {
    const sim = dotProduct(vectors[localIndices[idx]], centroid);
    sims[idx] = sim;
    sum += sim;
  }
  const mean = sum / localIndices.length;
  let variance = 0;
  for (let idx = 0; idx < sims.length; idx += 1) {
    const diff = sims[idx] - mean;
    variance += diff * diff;
  }
  return { mean, std: Math.sqrt(variance / localIndices.length) };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round3(value) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}
