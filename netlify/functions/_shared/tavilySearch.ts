const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface TavilySearchOptions {
  topic?: 'general' | 'news' | 'finance';
  timeRange?: 'day' | 'week' | 'month' | 'year';
  includePublishedDate?: boolean;
  filterByPublishedDate?: boolean;
}

export async function searchTavily(
  apiKey: string,
  query: string,
  maxResults: number,
  options: TavilySearchOptions = {}
): Promise<unknown[]> {
  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: 'advanced',
      max_results: maxResults,
      ...(options.topic ? { topic: options.topic } : {}),
      ...(options.timeRange ? { time_range: options.timeRange } : {}),
      ...(options.includePublishedDate ? { include_published_date: true } : {}),
      ...(options.filterByPublishedDate ? { filter_by_published_date: true } : {}),
    }),
  });

  const responseText = await response.text();
  let payload: unknown;
  try {
    payload = JSON.parse(responseText);
  } catch {
    throw new Error(`UPSTREAM: Tavily returned an invalid response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const error = isRecord(payload) ? payload.error ?? payload.detail ?? payload.message : undefined;
    const detail = typeof error === 'string' ? `: ${error}` : '';
    throw new Error(`UPSTREAM: Tavily search failed (HTTP ${response.status})${detail}`);
  }

  if (!isRecord(payload) || !Array.isArray(payload.results)) {
    throw new Error('UPSTREAM: Tavily response did not contain search results.');
  }

  return payload.results;
}
