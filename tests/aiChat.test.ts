import { afterEach, expect, test, vi } from 'vitest';
import type { HandlerContext, HandlerEvent } from '@netlify/functions';
import { handler } from '../netlify/functions/ai-chat';

const mock=vi.hoisted(()=>({verify:vi.fn(),from:vi.fn()}));
vi.mock('../netlify/functions/_shared/authGuard',()=>({
  verifyAuthorizedUser:mock.verify,supabaseAdmin:{from:mock.from},getErrorStatusCode:()=>502,
}));
vi.mock('../netlify/functions/_shared/rateLimiter',()=>({checkRateLimit:async()=>true}));

function run(){
  vi.stubEnv('OPENAI_API_KEY','test');
  vi.stubEnv('GEMINI_CHAT_MODEL','');
  vi.stubEnv('GEMINI_MODEL','');
  mock.verify.mockResolvedValue({id:'owner'});
  mock.from.mockImplementation((table:string)=>({
    select(){return this},eq(){return this},in(){return this},
    abortSignal(){
      if(table==='user_settings') return {single:async()=>({data:{available_cash:12}})};
      const rows=[{symbol:'ABC',exchange:'NSE'}];
      if(table==='stock_prices') rows.push({symbol:'ABC',exchange:'BSE'});
      return {data:rows};
    }
  }));
  return handler({httpMethod:'POST',body:JSON.stringify({message:'My question',
    history:[{role:'user',content:'My question'}]})} as HandlerEvent,{} as HandlerContext,()=>{});
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs();vi.clearAllMocks()});

test('slow Gemini request is aborted before the local runtime deadline',async()=>{
  vi.useFakeTimers();
  const fetch=vi.fn((_url:string,init:RequestInit)=>new Promise((_resolve,reject)=>{
    init.signal?.addEventListener('abort',()=>reject(init.signal?.reason));
  }));
  vi.stubGlobal('fetch',fetch);
  const response=run();
  await vi.advanceTimersByTimeAsync(25000);
  expect(await response).toMatchObject({statusCode:504});
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
});

test('chat includes the question once and only matching exchange prices',async()=>{
  const fetch=vi.fn().mockResolvedValue(Response.json({choices:[{message:{content:'Done'}}]}));
  vi.stubGlobal('fetch',fetch);
  expect(await run()).toMatchObject({statusCode:200,body:'{"reply":"Done"}'});
  const {messages,model}=JSON.parse(fetch.mock.calls[0][1].body);
  expect(model).toBe('gemini-3.5-flash-lite');
  expect(messages.map((m:{role:string})=>m.role)).toEqual(['system','user']);
  expect(messages[0].content).toContain('NSE');
  expect(messages[0].content).not.toContain('BSE');
});

test('chat does not retry Gemini rate limits',async()=>{
  const fetch=vi.fn().mockResolvedValue(Response.json({}, {status:429}));
  vi.stubGlobal('fetch',fetch);
  expect(await run()).toMatchObject({statusCode:429});
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('distinguishes Gemini service failures and never logs provider response bodies',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
  try {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({error:'private-body'},{status:503})));
    const response=await run();
    expect(response).toMatchObject({statusCode:503});
    expect(warn).toHaveBeenCalledWith('ai-chat failure',{stage:'gemini',status:503,upstream:503});
    expect(JSON.stringify([response,warn.mock.calls])).not.toContain('private-body');
  } finally {warn.mockRestore()}
});