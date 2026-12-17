export interface GeminiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface GeminiChatOptions {
  apiKey: string;
  model?: string;
  messages: GeminiChatMessage[];
  temperature: number;
  jsonMode?: boolean;
  singleAttempt?: boolean;
  signal?: AbortSignal;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const MAX_ATTEMPTS = 3;

function getRetryDelayMs(retryAfter: string | null, attempt: number): number {
  const retryAfterSeconds = retryAfter === null ? Number.NaN : Number(retryAfter);
  const retryAfterDate = retryAfter === null ? Number.NaN : Date.parse(retryAfter);
  const requestedDelay = Number.isFinite(retryAfterSeconds)
    ? retryAfterSeconds * 1000
    : Number.isFinite(retryAfterDate)
      ? retryAfterDate - Date.now()
      : 0;

  return Math.min(2000, Math.max(500 * (attempt + 1), requestedDelay));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export async function requestGeminiChatCompletion({
  apiKey,
  model,
  messages,
  temperature,
  jsonMode = false,
  singleAttempt = false,
  signal,
}: GeminiChatOptions): Promise<string> {
  const attempts = singleAttempt ? 1 : MAX_ATTEMPTS;
  let response: Response | undefined;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let currentResponse: Response;
    try {
      currentResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
        method: 'POST',
        signal: signal ?? (singleAttempt ? AbortSignal.timeout(15000) : undefined),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || process.env.GEMINI_MODEL || 'gemini-3.8-flash',
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
          temperature,
          ...(singleAttempt ? { max_tokens: 1800 } : {}),
          messages,
        }),
      });
    } catch (error: unknown) {
      if (signal?.aborted) throw signal.reason;
      if (attempt === attempts - 1) {
        throw new Error(`UPSTREAM: Gemini request failed after ${attempts} attempts`);
      }

      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      continue;
    }

    response = currentResponse;
    if (isRetryableStatus(currentResponse.status) && attempt < attempts - 1) {
      await new Promise((resolve) =>
        setTimeout(resolve, getRetryDelayMs(currentResponse.headers.get('Retry-After'), attempt))
      );
      continue;
    }
    break;
  }

  if (!response) {
    throw new Error(`UPSTREAM: Gemini request failed after ${attempts} attempts.`);
  }

  const responseText = await response.text();
  let payload: unknown;
  try {
    payload = JSON.parse(responseText);
  } catch {
    throw new Error(`UPSTREAM: Gemini returned an invalid response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    throw new Error(`UPSTREAM: Gemini request failed (HTTP ${response.status})`);
  }

  const choices = isRecord(payload) && Array.isArray(payload.choices) ? payload.choices : [];
  const firstChoice = choices[0];
  const completionMessage = isRecord(firstChoice) ? firstChoice.message : undefined;
  const content = isRecord(completionMessage) ? completionMessage.content : undefined;
  if (typeof content !== 'string' || !content.trim()) {
    if (isRecord(firstChoice) && firstChoice.finish_reason === 'length')
      throw new Error('UPSTREAM: Gemini exhausted its response budget.');
    if (isRecord(firstChoice) && firstChoice.finish_reason === 'content_filter')
      throw new Error('UPSTREAM: Gemini filtered this response.');
    throw new Error('UPSTREAM: Gemini returned no completion content.');
  }

  return content;
}
