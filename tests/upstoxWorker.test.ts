import { beforeEach,afterEach,expect,test,vi } from 'vitest';
import type { HandlerEvent,HandlerContext } from '@netlify/functions';
import { handler } from '../netlify/functions/upstox-worker-background';
import { ProviderPause } from '../netlify/functions/_shared/upstox';
import { indiaToday } from '../src/lib/finder/input';

const mock=vi.hoisted(()=>({
  claim:vi.fn(),read:vi.fn(),previous:vi.fn(),write:vi.fn(),analyse:vi.fn(),limit:vi.fn(),
}));
vi.mock('../netlify/functions/_shared/authGuard',()=>({
  verifyAuthorizedUser:async()=>({id:'owner'}),
  supabaseAdmin:{
    rpc:mock.claim,
    from:()=>({
      select(){return this;},eq(){return this;},neq(){return this;},gte(){return this;},order(){return this;},
      single:mock.read,limit:mock.previous,update(changes:unknown){mock.write(structuredClone(changes));return this;},
      maybeSingle:async()=>({data:{id:'result'}}),
    }),
  },
}));
vi.mock('../netlify/functions/_shared/upstox',()=>({analyseListing:mock.analyse,ProviderPause:class extends Error{}}));
vi.mock('../netlify/functions/_shared/rateLimiter',()=>({checkRateLimit:mock.limit}));
const run=()=>handler({httpMethod:'POST',body:JSON.stringify({id:'00000000-0000-4000-8000-000000000011'})} as HandlerEvent,
  {} as HandlerContext,()=>{});
const symbols=['one','two','three'].map(isin=>({isin,exchange:'NSE'}));
beforeEach(()=>{
  vi.stubEnv('UPSTOX_ANALYTICS_TOKEN','fixture');
  mock.claim.mockResolvedValue({data:true});
  mock.limit.mockResolvedValue(true);
  mock.read.mockResolvedValue({data:{symbols,results:{one:{close:10}}}});
  mock.previous.mockResolvedValue({data:[]});
});
afterEach(()=>{
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
test('denied worker does not contact the provider',async()=>{
  mock.claim.mockResolvedValue({data:false});
  await run();
  expect(mock.analyse).not.toHaveBeenCalled();
});
test('resume skips completed work, reuses matching prices and isolates exchanges',async()=>{
  const quote={checked:indiaToday(),warnings:[],close:30};
  mock.previous.mockResolvedValue({data:[{symbols:[symbols[1],{...symbols[2],exchange:'BSE'}],
    results:{two:quote,three:quote}}]});
  mock.analyse.mockResolvedValue({close:50});
  await run();
  expect(mock.analyse).toHaveBeenCalledExactlyOnceWith(symbols[2],'fixture');
  expect(mock.write.mock.calls[1][0].results).toEqual({one:{close:10},two:quote,three:{close:50}});
  expect(mock.write.mock.calls[2][0].status).toBe('completed');
});
test('a quota failure pauses and keeps previous progress',async()=>{
  mock.analyse.mockResolvedValueOnce({close:42}).mockRejectedValueOnce(new ProviderPause('Rate limit'));
  await run();
  expect(mock.write.mock.calls[0][0].processed).toBe(2);
  expect(mock.write.mock.calls[1][0]).toMatchObject({status:'paused',message:'Rate limit',worker:null});
});
