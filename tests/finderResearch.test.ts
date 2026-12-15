import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { handler } from '../netlify/functions/finder-research';
import { exampleInputs } from '../src/lib/finder/example';
import { indiaToday } from '../src/lib/finder/input';
import type { HandlerEvent, HandlerContext } from '@netlify/functions';

const mock = vi.hoisted(()=>({
  rpc:vi.fn(), read:vi.fn(), save:vi.fn(), load:vi.fn(), search:vi.fn(), ai:vi.fn(),
}));
vi.mock('../netlify/functions/_shared/authGuard',()=>({
  verifyAuthorizedUser:async()=>({id:'owner'}),
  getErrorStatusCode:()=>500,
  supabaseAdmin:{
    rpc:mock.rpc,
    from:()=>({
      select(){return this;},eq(){return this;},not(){return this;},gt(){return this;},
      order(){return this;},limit(){return this;},update(){return this;},
      maybeSingle:mock.read,single:mock.save,
    }),
  },
}));
vi.mock('../netlify/functions/_shared/rateLimiter',()=>({checkRateLimit:async()=>true}));
vi.mock('../netlify/functions/_shared/tavilySearch',()=>({searchTavily:mock.search}));
vi.mock('../netlify/functions/_shared/geminiChat',()=>({requestGeminiChatCompletion:mock.ai}));
vi.mock('../src/lib/finder/store',async importOriginal=>({
  ...await importOriginal<typeof import('../src/lib/finder/store')>(),loadInputs:mock.load,
}));
const post = async (confirm:boolean) => {
  const res = await handler({httpMethod:'POST',body:JSON.stringify({isin:'INE000Z01019',strategy:'Balanced',confirm})} as HandlerEvent,
    {} as HandlerContext,()=>{});
  if (!res?.body) throw Error('missing response');
  return {status:res.statusCode,...JSON.parse(res.body)};
};
beforeEach(()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2025-06-30T08:00:00Z'));
  vi.stubEnv('FINDER_MONTHLY_REPORTS','1');
  vi.stubEnv('OPENAI_API_KEY','test');
  vi.stubEnv('TAVILY_API_KEY','test');
  const rows = exampleInputs().filter(r=>r.isin==='INE000Z01019');
  for (const row of rows) row.payload.source='https://example.org/source';
  mock.load.mockResolvedValue(rows);
  mock.read.mockResolvedValue({data:null});
  mock.save.mockResolvedValue({error:null});
  mock.rpc.mockResolvedValue({data:{reserved:'2025-06-30T08:00:00Z'}});
});
afterEach(()=>{
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test('preflight, disabled budget and exhausted slots never call paid APIs', async()=>{
  expect(await post(false)).toMatchObject({needsConfirmation:true});
  vi.stubEnv('FINDER_MONTHLY_REPORTS','0');
  expect((await post(true)).status).toBe(403);
  expect(mock.rpc).not.toHaveBeenCalled();
  vi.stubEnv('FINDER_MONTHLY_REPORTS','1');
  mock.rpc.mockResolvedValue({data:{exhausted:true}});
  expect((await post(true)).status).toBe(429);
  expect(mock.search).not.toHaveBeenCalled();
  expect(mock.ai).not.toHaveBeenCalled();
});
test('cached data can be read with zero budget and without a reservation', async()=>{
  vi.stubEnv('FINDER_MONTHLY_REPORTS','0');
  mock.read.mockResolvedValue({data:{report:{findings:[]}}});
  expect((await post(false)).cached).toBe(true);
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.search).not.toHaveBeenCalled();
});
test('unqualified candidates cannot request research and empty evidence skips AI', async()=>{
  mock.load.mockResolvedValueOnce([]);
  expect((await post(true)).status).toBe(422);
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.search.mockResolvedValue([]);
  expect((await post(true)).status).toBe(422);
  expect(mock.ai).not.toHaveBeenCalled();
});
test('a single AI request retains only cited topics from matching recent sources',async()=>{
  const url='https://example.org/report';
  mock.search.mockResolvedValue([{title:'DEMOA releases results',content:'Quarterly revenues',url,published_date:indiaToday()}]);
  mock.ai.mockResolvedValue(JSON.stringify({
    Business:{text:'Review quarterly revenue',url},
    Governance:{text:'Unsupported',url:'https://elsewhere.invalid/'},
  }));
  const {report} = await post(true);
  expect(report.findings).toHaveLength(1);
  expect(report.findings[0].topic).toBe('Business');
  expect(mock.search).toHaveBeenCalledTimes(1);
  expect(mock.ai).toHaveBeenCalledTimes(1);
  expect(mock.ai.mock.calls[0][0].singleAttempt).toBe(true);
  expect(mock.save).toHaveBeenCalledOnce();
});
