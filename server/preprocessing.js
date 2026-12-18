const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/giu;
const TIMESTAMP_PATTERN = /\b\d{1,2}:\d{2}(?::\d{2})?\b/gu;
const LETTER_PATTERN = /\p{L}/gu;

export function normalizeAndTruncate(value, limit) {
  if (limit <= 0) return "";
  const normalized = String(value ?? "").trim().split(/\s+/u).filter(Boolean).join(" ");
  return Array.from(normalized).slice(0, limit).join("");
}

export function normalizeDedupKey(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .trim();
}

export function isLowSignalText(text) {
  const stripped = String(text ?? "")
    .replace(URL_PATTERN, " ")
    .replace(TIMESTAMP_PATTERN, " ")
    .trim();
  const letters = stripped.match(LETTER_PATTERN);
  return !letters || letters.length < 3;
}

export function cleanComments(items, { maxCharacters = 320, minEligibleForFilter = 4 } = {}) {
  const result = [];
  const seen = new Set();

  for (const source of items ?? []) {
    const id = String(source.id ?? "").trim();
    const text = normalizeAndTruncate(source.text, maxCharacters);
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);

    result.push({
      id,
      author: normalizeAndTruncate(source.author, 100) || "Usuário do YouTube",
      text,
      likes: Number.isSafeInteger(source.likes) && source.likes >= 0 ? source.likes : 0,
      dedupKey: normalizeDedupKey(text),
      isLowSignal: isLowSignalText(text),
    });
  }

  // If almost every comment is ultra-short (e.g. emoji reactions or test fixtures),
  // keep all cleaned comments eligible so clustering still produces themes.
  const eligibleCount = result.filter((comment) => !comment.isLowSignal).length;
  if (eligibleCount < minEligibleForFilter) {
    return result.map((comment) => ({ ...comment, isLowSignal: false }));
  }

  return result;
}
