// Only the query/transaction subset used by the offline delivery regressions.
function offlineDb(state, now = new Date("2026-10-31T17:00:00Z")) {
  const tables = new Map(Object.entries(state).map(([name,rows]) => [name,new Map(rows.map(r=>[r._id,r]))]));
  const field = (row,path) => path.split(".").reduce((v,k)=>v?.[k],row);
  const cmd = {};
  const expression = test => ({test,and:other=>expression((v)=>test(v)&&other.test(v))});
  for (const [name,op] of Object.entries({gte:(x,v)=>x>=v, gt:(x,v)=>x>v, lte:(x,v)=>x<=v, lt:(x,v)=>x<v,
    in:(x,v)=>v.includes(x), exists:(x,v)=>(x!==undefined)===v})) cmd[name]=v=>expression(x=>op(x,v));
  function match(r,q) {
    return q.test ? q.test(r) : Object.entries(q).every(([k,v])=> v?.test ? v.test(field(r,k)) : field(r,k)===v);
  }
  cmd.and = qs=>expression(r=>qs.every(q=>match(r,q)));
  cmd.or = qs=>expression(r=>qs.some(q=>match(r,q)));
  cmd.inc = n=>({increment:n});
  const evaluate = (value, row) => typeof value === "function" ? value(row) :
    typeof value === "string" && value.startsWith("$") ? field(row,value.slice(1)) : value;
  cmd.aggregate = {
    sum: value => value,
    subtract: ([a,b]) => row => evaluate(a,row) - evaluate(b,row),
    ifNull: ([a,b]) => row => evaluate(a,row) ?? evaluate(b,row)
  };
  function collection(name,undo) {
    if (!tables.has(name)) tables.set(name,new Map());
    const table=tables.get(name);
    let filter={}, limit=100, sorts=[], skip=0;
    const q={ aggregate() {
      let condition = {}, spec = {};
      const agg = { match(v){ condition = v; return agg; }, group(v){ spec = v; return agg; },
        async end() {
          const rows = [...table.values()].filter(row => match(row,condition));
          const totals = {};
          for (const [key,expr] of Object.entries(spec)) if (key !== "_id")
            totals[key] = rows.reduce((n,row) => n + evaluate(expr,row),0);
          return { list:rows.length ? [totals] : [] };
        }
      }; return agg;
    }, where(v){filter=v;return q}, field(){return q}, orderBy(k,d){sorts.push([k,d]);return q},
      limit(n){limit=n;return q}, skip(n){skip=n;return q},
      async get(){
        const input=typeof filter._id==="string" ? [table.get(filter._id)].filter(Boolean) : [...table.values()];
        const data=input.filter(r=>match(r,filter)).sort((a,b)=>{
          for(const [k,d] of sorts){if(a[k]<b[k])return d==="desc"?1:-1;if(a[k]>b[k])return d==="desc"?-1:1}return 0;
        });
        return {data:data.slice(skip,skip+limit)};
      },
      async count(){return {total:[...table.values()].filter(r=>match(r,filter)).length}},
      async add({data:r}){if(table.has(r._id))throw Error("duplicate key");table.set(r._id,r);undo?.push(()=>table.delete(r._id));return {_id:r._id}},
      doc(id){return {update:async({data})=>{
        const old=table.get(id);if(!old)throw Error("missing document");
        const obj={...old};for(const [k,v] of Object.entries(data))obj[k]=v?.increment ? old[k]+v.increment : v;
        table.set(id,obj);undo?.push(()=>table.set(id,old));return {stats:{updated:1}};
      }}}
    };return q;
  }
  const db={tables,command:cmd,serverDate:()=>now,collection:n=>collection(n),async runTransaction(fn){
    const undo=[];try{return {result:await fn({collection:n=>collection(n,undo)})}}catch(e){undo.reverse().forEach(f=>f());throw e}
  }};
  return db;
}
module.exports={offlineDb};
