import type { Handler } from '@netlify/functions';
import { randomUUID } from 'crypto';
import { verifyAuthorizedUser, supabaseAdmin } from './_shared/authGuard';
import { checkRateLimit } from './_shared/rateLimiter';

export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    const user = await verifyAuthorizedUser(event);
    if (!checkRateLimit(`multibagger:${user.id}`, 5, 60_000)) {
      return { statusCode: 429, body: JSON.stringify({ error: 'Rate limit exceeded.' }) };
    }

    const openAiKey = process.env.OPENAI_API_KEY;
    const tavilyKey = process.env.TAVILY_API_KEY;
    if (!openAiKey || !tavilyKey) {
      return {
        statusCode: 503,
        body: JSON.stringify({
          error: 'API_NOT_CONFIGURED: Set OPENAI_API_KEY and TAVILY_API_KEY in Netlify to run AI Multibagger Discovery.',
        }),
      };
    }

    const { sector_focus = 'All Structural Growth Sectors', count = 10 } = JSON.parse(event.body || '{}');

    const tavilyRes = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: tavilyKey,
        query: `India high growth small cap mid cap fundamentally strong stocks ROCE debt free ${sector_focus} NSE 2026`,
        search_depth: 'advanced',
        max_results: 10,
      }),
    });

    const tavilyData = tavilyRes.ok ? await tavilyRes.json() : { results: [] };

    const prompt = `You are an Indian Institutional Equity Analyst screening NSE/BSE Mid-Cap and Small-Cap companies for long-term (5-10 year) wealth creation.
Sector Focus: ${sector_focus}. Requested count: ${Math.min(20, Math.max(5, Number(count)))}.
Web Research Context: ${JSON.stringify(tavilyData.results || [])}

Scoring Framework (Total 100 points):
- business_quality (max 20)
- growth (max 20)
- financial_health (max 15)
- valuation (max 15)
- industry_growth (max 10)
- governance (max 10)
- technical_strength (max 10)

CRITICAL RULES:
- Exclude companies with severe governance red flags, high promoter pledge, or negative operating cash flow.
- Never promise or guarantee multibagger returns.
- Return ONLY JSON: { "candidates": [ { "rank_position": 1, "symbol": "NSE_TICKER", "exchange": "NSE", "company_name": "string", "industry": "string", "structural_theme": "string", "market_cap_category": "Small Cap | Mid Cap", "cmp": number, "market_cap_cr": number, "total_score": number, "score_breakdown": { "business_quality": number, "growth": number, "financial_health": number, "valuation": number, "industry_growth": number, "governance": number, "technical_strength": number }, "fundamental_highlights": ["string"], "growth_drivers": ["string"], "key_risks": ["string"], "valuation_summary": "string", "suggested_entry_low": number, "suggested_entry_high": number, "scenarios": { "bear": "string", "base": "string", "bull": "string" }, "latest_sources": ["url"] } ] }`;

    const aiRes = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openAiKey}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o',
        response_format: { type: 'json_object' },
        temperature: 0.25,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    const aiData = await aiRes.json();
    const parsed = JSON.parse(aiData.choices[0].message.content);
    const batchId = randomUUID();

    const rows = (parsed.candidates || []).map((c: any, idx: number) => ({
      user_id: user.id,
      scan_batch_id: batchId,
      rank_position: c.rank_position || idx + 1,
      symbol: String(c.symbol).toUpperCase(),
      exchange: c.exchange === 'BSE' ? 'BSE' : 'NSE',
      company_name: c.company_name,
      industry: c.industry,
      structural_theme: c.structural_theme,
      market_cap_category: c.market_cap_category === 'Large Cap' ? 'Mid Cap' : c.market_cap_category,
      cmp: Number(c.cmp) || 0,
      market_cap_cr: Number(c.market_cap_cr) || null,
      total_score: Number(c.total_score) || 0,
      score_breakdown: c.score_breakdown,
      fundamental_highlights: c.fundamental_highlights || [],
      growth_drivers: c.growth_drivers || [],
      key_risks: c.key_risks || [],
      valuation_summary: c.valuation_summary,
      suggested_entry_low: Number(c.suggested_entry_low) || null,
      suggested_entry_high: Number(c.suggested_entry_high) || null,
      scenarios: c.scenarios || {},
      latest_sources: c.latest_sources || [],
    }));

    if (rows.length > 0) {
      await supabaseAdmin.from('multibagger_candidates').insert(rows);
    }

    return { statusCode: 200, body: JSON.stringify({ batch_id: batchId, candidates: rows }) };
  } catch (err: any) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};