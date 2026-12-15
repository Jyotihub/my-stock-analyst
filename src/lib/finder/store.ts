import type { SupabaseClient } from '@supabase/supabase-js';
import { validate, type Input } from './input';

export async function loadInputs(client: SupabaseClient, owner: string, isin?: string) {
  const rows: Input[] = [];
  for (;;) {
    let query = client.from('finder_inputs').select('isin,kind,period,published,payload')
      .eq('user_id',owner).order('isin').order('kind').order('period').order('published');
    if (isin) query = query.eq('isin',isin);
    const {data,error} = await query.range(rows.length,rows.length+499);
    if (error) throw new Error(error.message);
    rows.push(...(data as Input[]).map(r => validate(r)));
    if (data.length < 500) return rows;
  }
}

export const topics = ['Business','Execution','Governance','Bear case','Thesis invalidation'] as const;
export type Report = {
  findings: {topic:string; text:string; url:string; published:string}[];
  generated: string;
};
export type Budget = {limit:number; used:number; ready:boolean};
