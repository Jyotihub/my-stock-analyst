export interface DatedSource {
  title: string;
  url: string;
  published_at: string;
  content: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function getRecentSources(results: unknown[], now: Date): DatedSource[] {
  const cutoff = now.getTime() - 30 * 24 * 60 * 60 * 1000;

  return results.flatMap((result): DatedSource[] => {
    if (
      !isRecord(result) ||
      typeof result.title !== 'string' ||
      typeof result.url !== 'string' ||
      typeof result.published_date !== 'string' ||
      typeof result.content !== 'string'
    ) {
      return [];
    }

    const publishedAt = new Date(result.published_date);
    if (
      Number.isNaN(publishedAt.getTime()) ||
      publishedAt.getTime() < cutoff ||
      publishedAt.getTime() > now.getTime()
    ) {
      return [];
    }

    try {
      const url = new URL(result.url);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
    } catch {
      return [];
    }

    return [{
      title: result.title,
      url: result.url,
      published_at: publishedAt.toISOString(),
      content: result.content,
    }];
  });
}

export function sourceMentionsCandidate(source: DatedSource, companyName: string, symbol: string): boolean {
  const normalize = (value: string) =>
    value.toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const sourceText = normalize(`${source.title} ${source.url} ${source.content}`);
  const companyText = normalize(companyName)
    .split(' ')
    .filter((word) => !['limited', 'ltd', 'private', 'pvt', 'incorporated', 'inc'].includes(word))
    .join(' ');
  const normalizedSymbol = normalize(symbol);
  return Boolean(
    (companyText && sourceText.includes(companyText)) ||
    (normalizedSymbol && ` ${sourceText} `.includes(` ${normalizedSymbol} `))
  );
}
