import { header, kinds, parseCSV, type Kind } from './input';

// Fixed historical dates keep the demonstration reproducible. Never save or
// submit these records to providers from the example workspace.
export const exampleDate = '2025-06-30';
export function exampleCSV(kind: Kind) {
  const lines = [header(kind)];
  for (const [i,isin] of ['INE000Z01019','INE000Z01027','INE000Z01035'].entries()) {
    const source = 'https://example.invalid/' + isin + '/' + kind;
    const add = (date:string, published:string, ...values:(number|string)[]) =>
      lines.push([isin,date,published,source,...values].join(','));
    if (kind === 'annual') {
      for (let y=0; y<6; y++) {
        const sales = Math.round(700 * (i===1 ? 1.05 : 1.28)**y);
        const pat = Math.round(sales * 0.13);
        add((2020+y)+'-03-31',(2020+y)+'-05-21',sales,pat,pat/10,Math.round(sales*(0.17+y*0.01)),
          Math.round(sales*0.45),Math.round(sales*0.53),40,4,Math.round(pat*1.2),25,Math.round(sales*0.12));
      }
    } else if (kind === 'quote') {
      const symbol = ['DEMOA','DEMOB','DEMOC'][i];
      const date = new Date(exampleDate);
      for (let j=0; j<61; date.setUTCDate(date.getUTCDate()-1)) {
        if ([0,6].includes(date.getUTCDay())) continue;
        const d = date.toISOString().slice(0,10);
        add(d,d,symbol,'NSE','Example ' + ['Motion','Textiles','Works'][i],
          i===1 ? 'Textiles' : 'Engineering','operating',350-j,10,6,350-j,100);
        j++;
      }
    } else if (kind === 'quarter') {
      for (let j=0;j<5;j++) {
        const d = new Date(Date.UTC(2024,3+j*3,0));
        const sales = 420+45*j;
        add(d.toISOString().slice(0,10),new Date(+d+40*86400000).toISOString().slice(0,10),
          sales,Math.round(sales*0.13),Math.round(sales*0.13)/10);
      }
    } else if (i!==2) {
      add('2025-06-20','2025-06-20','clear',0,4,4,4,21,20,'Fictional evidence for demonstration only');
    }
  }
  return lines.join('\n')+'\n';
}
export const exampleInputs = () => kinds.flatMap(kind => parseCSV(exampleCSV(kind),exampleDate));
