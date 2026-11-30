/* Charts consume supplied records; never fabricate prices, returns or currencies. */
(function(root){
 function model(records,currency,measure){
  if(!['nav','cash'].includes(measure))throw Error('Unsupported measure');
  const rows=records.filter(r=>r.currency===currency&&r[measure]!==null&&r[measure]!==''&&Number.isFinite(Number(r[measure]))).map(r=>({id:r.id,label:String(r.name),value:Number(r[measure])}));
  const max=Math.max(0,...rows.map(r=>Math.abs(r.value)));
  return rows.map(r=>({...r,width:max?Math.abs(r.value)/max*100:0}));
 }
 function mount(host,records,onOpen,onRefresh){
  let data=records,currency=records[0]?.currency||'',measure='nav',table=false;
  const label=document.createElement('h2');label.textContent='Portfolio comparison';host.append(label);
  const tools=document.createElement('div');tools.className='nx-chart-tools';host.append(tools);
  const c=document.createElement('select'),m=document.createElement('select'),view=document.createElement('button'),refresh=document.createElement('button');
  c.setAttribute('aria-label','Chart currency');m.setAttribute('aria-label','Chart measure');
  for(const [value,text] of [['nav','Net asset value'],['cash','Cash']]){const o=new Option(text,value);m.add(o)}
  view.type=refresh.type='button';view.className=refresh.className='btn';view.textContent='Show data';refresh.textContent='Refresh data';tools.append(c,m,view,refresh);
  const plot=document.createElement('div');plot.className='nx-bars';plot.setAttribute('aria-label','Portfolio comparison');host.append(plot);
  const status=document.createElement('p');status.className='mini';status.setAttribute('role','status');host.append(status);
  function currencies(){const values=[...new Set(data.map(r=>r.currency).filter(Boolean))];if(!values.includes(currency))currency=values[0]||'';c.replaceChildren(...values.map(v=>new Option(v,v)));c.value=currency}
  function draw(){plot.replaceChildren();const rows=model(data,currency,measure);view.textContent=table?'Show chart':'Show data';view.setAttribute('aria-pressed',String(table));
   if(!rows.length){status.textContent='No valid data available for this currency.';return}
   status.textContent=`${rows.length} portfolios · ${currency} · Current snapshot. Currency values are not combined.`;
   for(const row of rows){const button=document.createElement('button');button.type='button';button.className='nx-bar-row';button.setAttribute('aria-label',`${row.label}, ${measure==='nav'?'net asset value':'cash'} ${currency} ${row.value.toLocaleString()}. Open portfolio details.`);const title=document.createElement('span');title.textContent=row.label;const track=document.createElement('span');track.className='nx-bar-track';track.hidden=table;const bar=document.createElement('span');bar.className='nx-bar';bar.style.width=row.width+'%';bar.classList.toggle('negative',row.value<0);track.append(bar);const value=document.createElement('strong');value.textContent=`${currency} ${row.value.toLocaleString(undefined,{maximumFractionDigits:2})}`;button.append(title,track,value);button.onclick=()=>onOpen(row.id);plot.append(button)}
  }
  c.onchange=()=>{currency=c.value;draw()};m.onchange=()=>{measure=m.value;draw()};view.onclick=()=>{table=!table;draw()};refresh.onclick=async()=>{refresh.disabled=true;try{data=await onRefresh();currencies();draw()}catch(e){status.textContent='Refresh failed. Previous data retained. '+e.message}finally{refresh.disabled=false}};
  currencies();draw();return {update(records){data=records;currencies();draw()}};
 }
 root.NexusCharts={model,mount};
})(globalThis);
