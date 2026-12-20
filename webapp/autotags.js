const common = new Set((
  'about after again against all also among and any are around ask available based been before being between book books both ' +
  'but can card case chapter come could day days demo did does doing download during each either end enough even every example ' +
  'first for form from get gets give going got had has have here how however into its just keep know least left let like link ' +
  'look made make many may might more most much must nearly need new next none note notes now off once one only open other our ' +
  'out over own page pages part past per please read record recent report research same save search see section should show ' +
  'since site some source sources still such take tell than that the their them then there these they thing things this those ' +
  'through time title today together too top toward under unless until upon use used user uses very via want was way well went ' +
  'were what when where whether which while who whom why will with within without work would year years yet you your www https http'
).split(/\s+/));

const cache = new WeakMap();
const stableEndings = /(?:ss|us|is|ics|ous|ness|series|species)$/;
function lemma(word) {
  if(word.length<4 || stableEndings.test(word) || /[-'’]/.test(word) || word==='news' || word==='lens') return word;
  if(word.endsWith('ies')) return word.slice(0,-3)+'y';
  if(/(?:ches|shes|xes|sses|zzes)$/.test(word)) return word.slice(0,-2);
  if(/[^s]s$/.test(word)) return word.slice(0,-1);
  return word;
}
function sourceTerms(source) {
  const parts = [source.title || '',source.body || '',source.importedText?.slice(0,32000) || '',
    (source.passages || []).map(p=>p.text).join('\n').slice(0,8000)];
  const previous = cache.get(source);
  if (previous && previous.parts.every((part,i)=>part===parts[i])) return previous.terms;
  const terms = new Map();
  for(const [index,part] of parts.entries()) {
    for(const line of part.split(/[^\p{L}\p{N}'’ \t-]+/u)) {
      const matches=[...line.toLowerCase().matchAll(/[\p{L}][\p{L}\p{N}'’-]*|\d{3,4}s?/gu)];
      const words=matches.map(match=>match[0]);
      for(let i=0;i<words.length;i++) {
        for(let size=1;size<=3 && i+size<=words.length;size++) {
          const tokens=words.slice(i,i+size);
          if(tokens.some(word=>word.length<3 || common.has(word) || common.has(lemma(word))) || tokens.every(word=>/^\d/.test(word))) continue;
          const tag=tokens.map(lemma).join(' ');
          const row=terms.get(tag) || {count:0,title:false,notes:false,size,context:[]};
          row.count++;
          if(row.context.length<3) {
            const offset=matches[i].index;
            const context=line.slice(Math.max(0,offset-90),offset+135).trim();
            if(!row.context.includes(context)) row.context.push(context);
          }
          row.title ||= index===0;
          row.notes ||= index===1 || index===3;
          terms.set(tag,row);
        }
      }
    }
  }
  cache.set(source,{parts,terms});
  return terms;
}

export function tagConcordance(source, tag) {
  return sourceTerms(source).get(tag) || {count:0,context:[]};
}
const analysisCache = new WeakMap();
export function wordIndex(source, grouped) {
  const text = source.importedText || source.body || '';
  const cached = analysisCache.get(source);
  if(cached?.text===text && cached.grouped===grouped) return cached;
  const terms=new Map();
  let total=0;
  const pageMarkers=source.pdfPages?[...text.matchAll(/^\[Page (\d+)\]$/gm)]:[];
  let pageIndex=-1;
  for(const match of text.matchAll(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu)) {
    while(pageMarkers[pageIndex+1]?.index<=match.index) pageIndex++;
    if(pageIndex>=0 && match.index<pageMarkers[pageIndex].index+pageMarkers[pageIndex][0].length) continue;
    total++;
    const word=match[0].toLowerCase().replaceAll('’',"'");
    const term=grouped?lemma(word):word;
    if(term.length<2 || !/\p{L}/u.test(term) || common.has(word) || common.has(term)) continue;
    const row=terms.get(term) || {count:0,hits:[]};
    row.count++;
    if(row.hits.length<5) {
      const offset=match.index;
      const page=pageMarkers[pageIndex]?.[1] || '';
      row.hits.push({before:text.slice(Math.max(0,offset-76),offset),
        word:match[0],after:text.slice(offset+match[0].length,offset+match[0].length+76),page});
    }
    terms.set(term,row);
  }
  const index={text,grouped,terms,total};
  analysisCache.set(source,index);
  return index;
}

export function notebookTags(sources) {
  const catalogs=sources.map(sourceTerms);
  const appearances=new Map();
  for(const catalog of catalogs) for(const word of catalog.keys()) appearances.set(word,(appearances.get(word)||0)+1);
  return new Map(sources.map((source,index)=>{
    const best=[...catalogs[index]].filter(([_,row])=>row.title || row.count>1 || row.notes)
      .map(([tag,row])=>{
        const shared=appearances.get(tag);
        const score=(row.title?5:0)+(row.notes?2:0)+Math.min(row.count,4)+(row.size-1)*(row.count>1||row.title?1.5:0)
          + (shared>1?Math.min(shared-1,4)*1.25:0)-(row.size>1 && !row.title && row.count===1?2:0);
        return {tag,score};
      }).sort((a,b)=>b.score-a.score || a.tag.localeCompare(b.tag));
    const chosen=[];
    for(const {tag} of best) {
      const padded=' '+tag+' ';
      if(chosen.some(existing=>padded.includes(' '+existing+' ') || (' '+existing+' ').includes(padded))) continue;
      chosen.push(tag);
      if(chosen.length===4) break;
    }
    return [source.id,chosen];
  }));
}
