import { dotProduct } from "./clustering.js";

export function selectRepresentativeSamples(
  cluster,
  comments,
  centeredEmbeddings,
  { maxSamples = 10, coreQuota = 5, likesQuota = 3 } = {},
) {
  const members = cluster.members;
  if (members.length === 0) return { representativeIndices: new Set(), orderedMembers: [] };

  const selected = [];
  const selectedSet = new Set();

  // 1. Closest to centroid
  const bySimilarity = [...members].sort((a, b) => (
    b.similarity - a.similarity
    || comments[b.commentIndex].likes - comments[a.commentIndex].likes
    || a.commentIndex - b.commentIndex
  ));
  for (const member of bySimilarity) {
    if (selected.length >= Math.min(coreQuota, maxSamples)) break;
    selected.push(member);
    selectedSet.add(member.commentIndex);
  }

  // 2. Highest likes not yet selected
  const byLikes = [...members].sort((a, b) => (
    comments[b.commentIndex].likes - comments[a.commentIndex].likes
    || b.similarity - a.similarity
    || a.commentIndex - b.commentIndex
  ));
  let likesPicked = 0;
  for (const member of byLikes) {
    if (selected.length >= maxSamples || likesPicked >= likesQuota) break;
    if (selectedSet.has(member.commentIndex)) continue;
    selected.push(member);
    selectedSet.add(member.commentIndex);
    likesPicked += 1;
  }

  // 3. Most diverse remaining members (max-min cosine distance to already selected)
  while (selected.length < maxSamples && selected.length < members.length) {
    let bestMember = null;
    let lowestMaxSim = Infinity;

    for (const candidate of members) {
      if (selectedSet.has(candidate.commentIndex)) continue;
      const candidateVec = centeredEmbeddings[candidate.commentIndex];
      let maxSimToSelected = -Infinity;
      for (const picked of selected) {
        const sim = dotProduct(candidateVec, centeredEmbeddings[picked.commentIndex]);
        if (sim > maxSimToSelected) maxSimToSelected = sim;
      }
      if (maxSimToSelected < lowestMaxSim) {
        lowestMaxSim = maxSimToSelected;
        bestMember = candidate;
      }
    }

    if (!bestMember) break;
    selected.push(bestMember);
    selectedSet.add(bestMember.commentIndex);
  }

  const orderedMembers = [...members].sort((a, b) => {
    const aRep = selectedSet.has(a.commentIndex) ? 1 : 0;
    const bRep = selectedSet.has(b.commentIndex) ? 1 : 0;
    return (
      bRep - aRep
      || b.similarity - a.similarity
      || comments[b.commentIndex].likes - comments[a.commentIndex].likes
      || a.commentIndex - b.commentIndex
    );
  });

  return {
    representativeIndices: selectedSet,
    samples: selected.map((member) => ({
      text: comments[member.commentIndex].text,
      likes: comments[member.commentIndex].likes,
      similarity: member.similarity,
    })),
    orderedMembers,
  };
}
