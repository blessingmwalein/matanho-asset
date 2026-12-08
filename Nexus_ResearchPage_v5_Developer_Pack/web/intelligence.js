/* Nexus Research Pro v5 - evidence, factor screen, portfolio and controlled decision lab.
   Browser preview: synthetic fixtures only. Server mode: real server RBAC/audit demo.
   There are NO live feeds, AI inference, official IBOR results or market orders. */
(()=>{'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const bridge=window.NexusResearchBridge;
if(!bridge){console.warn('Nexus Research bridge missing');return}
const ROOT=$('#nx5Root');if(!ROOT)return;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=(v,def=0)=>{const x=Number(v);return Number.isFinite(x)?x:def};
const money=(v,d=0)=>Number(v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const pct=(v,d=2)=>`${v>=0?'+':''}${money(v,d)}%`;
const fmt=(v,d=2)=>money(v,d);
const promptName='Nexus Research Pro v5';
const universe=[
 {key:'DLTA',name:'Delta Corporation',ticker:'DLTA.ZW',market:'ZSE',sector:'Consumer staples',type:'Equity',currency:'ZWG',price:31.94,pe:11.4,roe:17.8,growth:13,series:[24.3,25.8,25,27.2,26.6,28.6,28,29.9,30.5,30.1,31.94]},
 {key:'INN',name:'Innscor Africa',ticker:'INN.ZW',market:'ZSE',sector:'Consumer staples',type:'Equity',currency:'ZWG',price:17.5,pe:13.1,roe:19.6,growth:12,series:[11.9,12.2,12.5,13.1,13.6,14.1,13.9,14.8,15.3,16.7,17.5]},
 {key:'ECO',name:'Econet Wireless',ticker:'ECO.ZW',market:'ZSE',sector:'Telecommunications',type:'Equity',currency:'ZWG',price:8.84,pe:11.2,roe:13.1,growth:10,series:[7.1,7.4,6.9,7.7,8,7.6,8.3,8.2,8.6,8.5,8.84]},
 {key:'SIM',name:'Simbisa Brands',ticker:'SIM.VX',market:'VFEX',sector:'Consumer services',type:'Equity',currency:'USD',price:.56,pe:13.0,roe:21.3,growth:14,series:[.44,.45,.46,.47,.46,.5,.49,.53,.52,.55,.56]},
 {key:'PDL',name:'Padenga Holdings',ticker:'PDL.VX',market:'VFEX',sector:'Agriculture',type:'Equity',currency:'USD',price:.41,pe:11.8,roe:15.6,growth:9,series:[.36,.38,.37,.39,.42,.41,.43,.44,.45,.43,.41]},
 {key:'ZB',name:'ZB Financial Holdings',ticker:'ZBFH.ZW',market:'ZSE',sector:'Banking',type:'Bank',currency:'ZWG',price:6.3,pe:10.5,roe:14.4,growth:8,series:[4.8,5,4.9,5.1,5.3,5.2,5.7,5.6,5.8,6,6.3]},
 {key:'TB28',name:'Sovereign note 2028',ticker:'TB28.USD',market:'FI',sector:'Fixed income',type:'Bond',currency:'USD',price:96.42,pe:null,roe:null,growth:null,series:[91.2,91.5,92.3,93,94,92.5,93.2,94.1,94.8,95.7,96.42]}
];
const portfolios={
 bgf:{name:'Balanced Growth Fund',nav_usd:28600000,cash_pct:11.4,limit_pct:5,weights:{DLTA:3.1,INN:4.4,ECO:2.1,SIM:1.7,PDL:.8,ZB:1.4,TB28:3.6}},
 uef:{name:'USD Equity Fund',nav_usd:15800000,cash_pct:8.2,limit_pct:7,weights:{DLTA:0,INN:0,ECO:0,SIM:4.9,PDL:3.8,ZB:0,TB28:0}},
 pension:{name:'Pension Mandate 04',nav_usd:9400000,cash_pct:6.3,limit_pct:6,weights:{DLTA:4.5,INN:5.2,ECO:1.5,SIM:.9,PDL:.5,ZB:1.8,TB28:5.4}}
};
const fixtures=[
 {id:'D-001',security:'DLTA',title:'FY2026 fictional financial observations',source:'Synthetic financial fixture',document_date:'2026-11-29',verified:1,passage:'Revenue 142.0 million units, EBITDA 32.8 million units, operating cash flow 27.1 million units and capex 13.4 million units. Values are synthetic and must not be presented as issuer disclosures.',page:1},
 {id:'D-002',security:'DLTA',title:'Consumer demand and distribution analysis',source:'Synthetic analyst fixture',document_date:'2026-11-30',verified:1,passage:'A 5% reduction in forecast volumes would weaken earnings. Higher working-capital needs may reduce free cash flow. This research is a generated test scenario, not a management statement.',page:1},
 {id:'D-003',security:'DLTA',title:'Portfolio controls snapshot',source:'Synthetic IBOR fixture',document_date:'2026-12-01',verified:1,passage:'Balanced Growth Fund holds 3.10 percent of NAV in Delta Corporation; issuer concentration limit is 5 percent. Portfolio NAV is USD 28.6 million. These are fabricated test values.',page:1},
 {id:'D-004',security:'SIM',title:'Regional restaurant expansion scenario',source:'Synthetic issuer fixture',document_date:'2026-12-01',verified:1,passage:'Simbisa sample growth assumption is 14 percent and selected price USD 0.56. No official financial filings or verified market prices are connected.',page:1},
 {id:'D-005',security:'ZB',title:'Bank credit and funding review',source:'Synthetic bank fixture',document_date:'2026-12-01',verified:1,passage:'For a banking investment, tangible book value, sustainable return on equity and cost of equity should be used together. Credit loss assumptions must be independently validated.',page:1},
 {id:'D-006',security:'TB28',title:'Fixed-income scenario assumptions',source:'Synthetic bond fixture',document_date:'2026-12-01',verified:1,passage:'Discount contractual coupon cash flows and face value using a yield consistent with cash-flow frequency. Price duration and spread sensitivity using a repeatable valuation schedule.',page:1}
];
const localKey='nexus-v5-intelligence-local';
const fallback={view:'cockpit',portfolio:'bgf',target:3.8,shock:-15,fxShock:-10,fxRate:30,costs:35,selectedDoc:'D-001',demoRole:'Analyst',documents:[],cases:{},query:'',filter:{market:'all',minGrowth:0,maxPE:25,sort:'score'}};
let local;
try{local={...fallback,...(JSON.parse(localStorage.getItem(localKey)||'{}')||{})}}catch{local={...fallback}}
let isApi=false,session=null,apiCase=null,apiDocs=null,retrieved=[],serverPortfolios=null,caseError='',authError='';
const tokenKey='nexus-v5-token';
let token=null;try{token=sessionStorage.getItem(tokenKey)}catch{}
const source=()=>universe.find(x=>x.key===bridge.snapshot().security.key)||universe[0];
const secKey=()=>source().key;
const activePortfolio=()=>portfolios[local.portfolio]||portfolios.bgf;
const persist=()=>{try{localStorage.setItem(localKey,JSON.stringify(local))}catch{}};
const notify=s=>bridge.notify(s);
const e=(s)=>esc(s);
function setText(id,value){const el=$('#'+id);if(el)el.textContent=value}
function saveCSV(name,rows){const txt=rows.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');download(name,txt,'text/csv;charset=utf-8')}
function download(name,txt,mime='text/plain;charset=utf-8'){const blob=new Blob([txt],{type:mime});const href=URL.createObjectURL(blob);const a=document.createElement('a');a.href=href;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(href),600)}
function safeInput(id,lo,hi){const el=$('#'+id);const v=Number(el?.value);return Number.isFinite(v)&&v>=lo&&v<=hi?v:NaN}
function factorData(x){const returns=[];for(let i=1;i<x.series.length;i++)returns.push(x.series[i]/x.series[i-1]-1);
 const mean=returns.reduce((a,b)=>a+b,0)/returns.length;
 const vol=Math.sqrt(returns.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,returns.length-1))*Math.sqrt(12)*100;
 return {...x,momentum:(x.series.at(-1)/x.series[0]-1)*100,vol};}
function percentRank(values,x,higher=true){const ordered=[...values].sort((a,b)=>a-b);if(ordered.length<2)return 50;let rank=ordered.findIndex(y=>y===x);if(rank<0)rank=0;const r=100*rank/(ordered.length-1);return higher?r:100-r;}
function scoreSet(){let eq=universe.filter(s=>s.type==='Equity').map(factorData);
 const p=key=>eq.map(x=>x[key]);
 return eq.map(x=>({...x,valueScore:percentRank(p('pe'),x.pe,false),qualityScore:percentRank(p('roe'),x.roe,true),growthScore:percentRank(p('growth'),x.growth,true),momentumScore:percentRank(p('momentum'),x.momentum,true)})).map(x=>({...x,score:.35*x.valueScore+.25*x.qualityScore+.25*x.growthScore+.15*x.momentumScore}));}
const scoreByKey=k=>scoreSet().find(x=>x.key===k);
function sessionLabel(){return session?`${session.username} · ${session.role}`:'Not signed in'}
async function api(path,options={}){
 if(!isApi)throw Error('Backend is not connected. Open the project through the supplied local server.');
 const headers={...(options.headers||{})};if(session?.token)headers.Authorization=`Bearer ${session.token}`;
 if(options.body && !(options.body instanceof FormData))headers['Content-Type']='application/json';
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),10000);
 try{const res=await fetch('/api'+path,{...options,headers,signal:controller.signal});let out={};try{out=await res.json()}catch{};
 if(!res.ok)throw Error(typeof out.detail==='string'?out.detail:`Request failed (${res.status})`);return out;}finally{clearTimeout(timer)}
}
async function probe(){
 if(location.protocol==='file:'){isApi=false;return}
 try{const c=new AbortController();const t=setTimeout(()=>c.abort(),2500);const r=await fetch('/api/health',{signal:c.signal});clearTimeout(t);if(!r.ok)return;const h=await r.json();isApi=h.mode==='synthetic-reference';}catch{isApi=false}
 if(isApi&&token){try{session={token};session={token,...(await api('/auth/me'))};await refreshServer()}catch{session=null;try{sessionStorage.removeItem(tokenKey)}catch{}}}
}
function allDocs(){return apiDocs||[...fixtures,...(local.documents||[])].filter(x=>x.security===secKey());}
function hasDoc(id){return allDocs().find(d=>d.id===id)}
function setView(v){local.view=v;persist();$$('.nx5-subnav [data-nx5-view-target]').forEach(btn=>{const is=btn.dataset.nx5ViewTarget===v;btn.classList.toggle('active',is);btn.setAttribute('aria-selected',String(is))});$$('.nx5-page[data-nx5-view]').forEach(p=>p.hidden=p.dataset.nx5View!==v);renderView(v);if(v==='evidence'&&!retrieved.length){const q=local.query||'cash flow';$('#nx5Query').value=q;runSearch(q);}}
function renderHeader(){const s=source(),snap=bridge.snapshot(),p=activePortfolio(),w=p.weights[s.key]||0;const c=activeCase();const sc=scoreByKey(s.key);
 setText('nx5DataState', '● Sample data · no live feeds');setText('nx5ApiState',isApi?(session?'Review server · signed in':'Review server · sign in'):'Preview only · offline');
 $('#nx5Headline').innerHTML=`<div><span>Selected security</span><strong>${e(s.ticker)}</strong><small>${e(s.sector)}</small></div><div><span>Screening score</span><strong>${sc?fmt(sc.score,0)+'/100':s.type==='Bank'?'Bank model':'Bond model'}</strong><small>${sc?'Based on sample factors':'Separate valuation model'}</small></div><div><span>Portfolio weight</span><strong>${fmt(w)}%</strong><small>${e(p.name)}</small></div><div><span>Case status</span><strong>${e(c.status)}</strong><small>${isApi?'Sign in to take action':'Preview only'}</small></div>`;
}
function renderView(view){renderHeader();if(view==='cockpit')renderCockpit();if(view==='evidence')renderEvidence();if(view==='screener')renderScreener();if(view==='portfolio')renderPortfolio();if(view==='review')renderReview();}
function renderCockpit(){const s=source(),snap=bridge.snapshot(),p=activePortfolio(),c=activeCase(),sc=scoreByKey(s.key),docs=allDocs();const weight=p.weights[s.key]||0;
 const isTight=weight/p.limit_pct>=.8;
 const metrics=[['Room under issuer limit',fmt(p.limit_pct-weight)+' pp',p.name],['Research documents',String(docs.length)+' source'+(docs.length===1?'':'s'),'Sample and uploaded'],['Model version',c.model_version?`v${c.model_version}`:'Not saved','Requires separate approval']];
 $('#nx5QuickMetrics').innerHTML=metrics.map(z=>`<div class="nx5-kpi"><span>${e(z[0])}</span><strong>${e(z[1])}</strong><small>${e(z[2])}</small></div>`).join('');
 const signals=[
 ['DATA','Check research sources',`${docs.some(d=>d.verified)?'Sample documents available':'No reviewed documents linked'} · Prices and filings are not live`,'evidence'],
 ['RISK',isTight?'Position approaching issuer limit':'Current portfolio position',''+fmt(weight)+'% NAV vs '+fmt(p.limit_pct)+'% issuer limit · '+e(p.name),'portfolio'],
 ['MODEL',s.type==='Equity'?'Review earnings assumptions':'Valuation method',s.type==='Bank'?'Use a bank P/B and profitability model':s.type==='Bond'?'Use discounted coupons and credit spread':'Compare DCF with peer valuations','screener'],
 ['GOV','Investment case',`Case is ${c.status}; ${c.evidence?.length||0} source(s) linked and version ${c.model_version||0} saved`,'review']];
 $('#nx5Signals').innerHTML=signals.map((r,i)=>`<div class="nx5-signal"><span class="nx5-signal-index">${String(i+1).padStart(2,'0')}</span><div class="nx5-signal-main"><strong>${e(r[1])}</strong><small>${e(r[2])}</small></div><button data-nx5-view-target="${e(r[3])}">Open →</button></div>`).join('');
 const checklist=[['Security and market information',true],['Model version saved',c.model_version>0],['Reviewed sources linked',(c.evidence||[]).length>0],['Risk and committee approval',['Approved','OrderProposed'].includes(c.status)]];
 $('#nx5Completeness').innerHTML=checklist.map(r=>`<div class="nx5-coverage"><span>${e(r[0])}</span><span class="nx5-pill ${r[1]?'good':'warn'}">${r[1]?'Complete':'Not complete'}</span></div>`).join('');
 setText('nx5EvidenceCount',String(docs.length));setText('nx5VerifCount',docs.filter(d=>d.verified).length+'/'+docs.length);
 const f=sc?[['Value',sc.valueScore],['Quality',sc.qualityScore],['Growth',sc.growthScore],['Momentum',sc.momentumScore]]:s.type==='Bank'?[['Credit review',50],['ROE durability',60],['Funding',45]]:[['Yield curve',55],['Credit spread',50],['Duration',65]];
 $('#nx5FactorBars').innerHTML=f.map(([k,v])=>`<div class="nx5-coverage"><span>${e(k)}</span><span class="bar"><i style="width:${Math.max(0,Math.min(100,v))}%"></i></span><b>${fmt(v,0)}/100</b></div>`).join('');
}
function highlight(t,q){let text=esc(t);const first=q.trim().split(/\s+/).find(x=>x.length>3);if(!first)return text;const safe=first.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');try{return text.replace(new RegExp('('+safe+')','ig'),'<mark class="nx5-mark">$1</mark>')}catch{return text}}
async function runSearch(q){local.query=q;persist();const key=secKey();
 if(isApi&&session){try{const r=await api('/search?q='+encodeURIComponent(q)+'&security='+encodeURIComponent(key));retrieved=r.results.map(z=>({id:z.doc_id,title:z.title,source:z.source,document_date:z.document_date,verified:z.verified,passage:z.body,page:z.page,score:z.score}));}catch(err){notify(err.message);retrieved=[]}}
 else{const tokens=q.toLowerCase().match(/[a-z0-9]{3,}/g)||[];retrieved=allDocs().map(d=>{const txt=(d.passage||'').toLowerCase();return {...d,score:tokens.reduce((s,t)=>s+txt.split(t).length-1,0)}}).filter(d=>!tokens.length||d.score>0).sort((a,b)=>b.score-a.score)}
 renderResults(q);
}
function renderResults(q=''){setText('nx5MatchCount',retrieved.length+' passage'+(retrieved.length===1?'':'s'));
 setText('nx5RetrievalState',retrieved.length?`Found ${retrieved.length} matching passages. Check the document date and context before using any figures.`:'No matches. Try a broader search or add another document.');
 $('#nx5Results').innerHTML=retrieved.length?retrieved.slice(0,10).map(r=>`<div class="nx5-source"><div class="nx5-source-head"><div><strong>${e(r.title)}</strong><small style="display:block;margin-top:4px">[${e(r.id)} · p${n(r.page,1)}] · ${e(r.document_date||'Unknown date')} · ${e(r.source||'Sample document')}</small></div><span class="nx5-pill ${r.verified?'good':'warn'}">${r.verified?'Reviewed (demo)':'Not reviewed'}</span></div><p>${highlight((r.passage||'').slice(0,650),q)}</p><div class="nx5-source-actions"><button data-nx5-action="copy-citation" data-docid="${e(r.id)}" data-page="${n(r.page,1)}">Copy citation</button><button data-nx5-action="open-doc" data-docid="${e(r.id)}">Document details</button><button data-nx5-action="link-doc" data-docid="${e(r.id)}">Add to case</button></div></div>`).join(''):'<div class="nx5-empty">No matching documents. Try another search term or add a source.</div>';
}
function renderEvidence(){const docs=allDocs();$('#nx5Query').value=local.query||'';
 $('#nx5Documents').innerHTML=docs.length?docs.map(d=>`<div class="nx5-doc ${d.id===local.selectedDoc?'active':''}"><button data-nx5-action="open-doc" data-docid="${e(d.id)}"><b>${e(d.title)}</b><small>${e(d.id)} · ${e(d.document_date)} · ${e(d.source)}</small></button><span class="nx5-pill ${d.verified?'good':'warn'}">${d.verified?'Reviewed (demo)':'Not reviewed'}</span></div>`).join(''):'<div class="nx5-empty">No indexed documents for this security.</div>';
 const d=docs.find(x=>x.id===local.selectedDoc)||docs[0];
 $('#nx5DocDetail').innerHTML=d?`<span class="nx5-kicker">DOCUMENT DETAILS</span><h4>${e(d.title)}</h4><p><strong>Source:</strong> ${e(d.source)}<br><strong>Document date:</strong> ${e(d.document_date)}<br><strong>Identity:</strong> ${e(d.id)}</p><code>[${e(d.id)} · page ${n(d.page,1)}]</code><p style="margin-top:11px">${e(d.passage||'Open Search to retrieve document extracts.')}</p><div class="nx5-actions"><button class="nx5-btn soft" data-nx5-action="link-doc" data-docid="${e(d.id)}">Add to investment case</button>${isApi&&session?.role==='Risk Officer'&&!d.verified?`<button class="nx5-btn" data-nx5-action="verify-doc" data-docid="${e(d.id)}">Mark reviewed</button>`:''}</div>`:'<p>Select a document to see its details.</p>';
 if(retrieved.length)renderResults(local.query);else setText('nx5RetrievalState','Search the documents for a passage you can cite in your research.');
}
function activeCase(){if(isApi&&session&&apiCase)return {...apiCase.case,evidence:apiCase.evidence||[],comments:apiCase.comments||[],proposals:apiCase.proposals||[]};
 if(!local.cases)local.cases={};if(!local.cases[secKey()])local.cases[secKey()]={id:'LOCAL-'+secKey(),status:'Draft',author:'analyst',reviewer:null,chair:null,model_price:null,model_rationale:'',model_version:0,target_weight:3.8,portfolio_id:'bgf',evidence:[],comments:[],audit:[],proposals:[]};
 return local.cases[secKey()];}
function screenRows(){const market=$('#nx5ScreenMarket').value,ming=safeInput('nx5MinGrowth',-50,100),maxp=safeInput('nx5MaxPE',1,100),sort=$('#nx5ScreenSort').value;
 const values=scoreSet().filter(x=>(market==='all'||x.market===market)&&x.growth>=ming&&x.pe<=maxp);
 values.sort((a,b)=>sort==='pe'?a.pe-b.pe:sort==='growth'?b.growth-a.growth:sort==='vol'?a.vol-b.vol:sort==='momentum'?b.momentum-a.momentum:b.score-a.score);return values;}
function renderScreener(){const f=local.filter||fallback.filter;$('#nx5ScreenMarket').value=f.market;$('#nx5MinGrowth').value=f.minGrowth;$('#nx5MaxPE').value=f.maxPE;$('#nx5ScreenSort').value=f.sort;
 const rows=screenRows();setText('nx5ScreenCount',rows.length+' equities');
 $('#nx5ScreenTable').innerHTML=`<table aria-label="Equity factor screen"><thead><tr><th>Security</th><th>Market</th><th>P/E</th><th>ROE</th><th>EPS growth</th><th>Momentum</th><th>Realised vol.</th><th>Composite</th><th>Action</th></tr></thead><tbody>${rows.map(x=>`<tr><td><strong>${e(x.name)}</strong><br><small>${e(x.ticker)}</small></td><td>${e(x.market)}</td><td>${fmt(x.pe,1)}×</td><td>${fmt(x.roe,1)}%</td><td>${fmt(x.growth,1)}%</td><td style="color:${x.momentum<0?'#c63851':'#158b69'}">${pct(x.momentum,1)}</td><td>${fmt(x.vol,1)}%</td><td><span class="nx5-mini-bar"><i style="width:${fmt(x.score,0)}%"></i></span><b>${fmt(x.score,0)}</b></td><td><button data-nx5-action="choose-security" data-key="${e(x.key)}">Open →</button></td></tr>`).join('')}</tbody></table>${!rows.length?'<div class="nx5-empty">No equities match these filters.</div>':''}`;
 $('#nx5ScreenerBar').innerHTML=rows.slice(0,6).map(x=>`<div data-label="${e(x.ticker)} · ${fmt(x.score,0)}" style="height:${Math.max(6,x.score)}%"></div>`).join('');
}
function calcPortfolio(){const s=source(),p=activePortfolio(),current=n(p.weights[s.key],0),target=safeInput('nx5TargetWeight',0,100),move=safeInput('nx5PriceShock',-100,1000),fx=safeInput('nx5FxShock',-99,200),fxRate=safeInput('nx5FxRate',.00001,100000),costs=safeInput('nx5Costs',0,500);
 const valid=[target,move,fx,fxRate,costs].every(Number.isFinite);
 if(!valid)return {valid:false,reason:'All scenario inputs must be valid finite values within their permitted ranges.'};
 const notional=(target-current)*p.nav_usd/100;
 const fee=notional>0?notional*costs/10000:0;
 const cashBefore=p.nav_usd*p.cash_pct/100;
 const cashAfter=cashBefore-notional-fee;
 const priceUSD=s.currency==='ZWG'?s.price/fxRate:s.price;
 const shares=notional>0?Math.floor(notional/priceUSD):0;
 const fxMultiplier=s.currency==='ZWG'?1+fx/100:1;
 const stressedReturn=(1+move/100)*fxMultiplier-1;
 const navEffect=p.nav_usd*(target/100)*stressedReturn;
 const contribPct=100*navEffect/p.nav_usd;
 const blocks=[];
 if(target>p.limit_pct+1e-9)blocks.push('Issuer concentration exceeds the mandate limit');
 if(cashAfter<0)blocks.push('Estimated cash becomes negative after fees');
 if(target<current)blocks.push('Sell scenario requires its own disposal workflow');
 if(s.type==='Bond')blocks.push('Bond dealing uses face-value and clean/dirty-price convention, not equity shares');
 return {valid:true,s,p,current,target,move,fx,fxRate,costs,notional,fee,cashBefore,cashAfter,shares,priceUSD,navEffect,contribPct,blocks,pass:blocks.length===0};}
function renderPortfolio(){const s=source();if($('#nx5PortfolioChoice').value!==local.portfolio)$('#nx5PortfolioChoice').value=local.portfolio;
 $('#nx5TargetWeight').value=local.target;$('#nx5PriceShock').value=local.shock;$('#nx5FxShock').value=local.fxShock;$('#nx5FxRate').value=local.fxRate;$('#nx5Costs').value=local.costs;
 const r=calcPortfolio();if(!r.valid){$('#nx5PortfolioKpis').innerHTML=`<div class="nx5-warning">${e(r.reason)}</div>`;return;}
 $('#nx5PortfolioKpis').innerHTML=[['Estimated order value',`${r.notional<0?'-':''}US$ ${money(Math.abs(r.notional))}`,'Excludes transaction costs'],['Cash after order',`US$ ${money(r.cashAfter)}`,'Includes estimated costs'],['Estimated shares',r.notional>=0?money(r.shares):'A sale would be required',`${r.s.currency} price · test FX ${fmt(r.fxRate)}`]].map(a=>`<div class="nx5-kpi"><span>${e(a[0])}</span><strong>${e(a[1])}</strong><small>${e(a[2])}</small></div>`).join('');
 $('#nx5PortfolioState').className='nx5-pill '+(r.pass?'good':'bad');setText('nx5PortfolioState',r.pass?'Within sample limits':'Review required');
 const checks=[['Concentration',r.target<=r.p.limit_pct,`${fmt(r.target)}% after trade vs ${fmt(r.p.limit_pct)}% limit`],['Cash sufficiency',r.cashAfter>=0,`US$ ${money(r.cashAfter)} remaining after estimated fees`],['Order direction',r.target>=r.current,`From ${fmt(r.current)}% to ${fmt(r.target)}%`],['Portfolio data',false,'Sample holdings only; portfolio accounting is not connected']];
 $('#nx5PortfolioChecks').innerHTML=checks.map((c,i)=>`<div class="nx5-step ${c[1]?'done':'pending'}"><span class="dot">${c[1]?'✓':'!'}</span><div><strong>${e(c[0])}</strong><small>${e(c[2])}</small></div></div>`).join('');
 $('#nx5ScenarioResult').innerHTML=`<div class="nx5-big-number" style="color:${r.navEffect<0?'#bd3651':'#0a9068'}">${r.navEffect<0?'-':'+'}US$ ${money(Math.abs(r.navEffect))}</div><p><strong>${pct(r.contribPct,2)} of portfolio NAV</strong> from this security under a price change of ${fmt(r.move,0)}%${r.s.currency==='ZWG'?` and currency ${fmt(r.fx,0)}%`:''} shock.</p><div class="nx5-coverage"><span>Current weight</span><b>${fmt(r.current)}%</b></div><div class="nx5-coverage"><span>Post-trade weight</span><b>${fmt(r.target)}%</b></div><div class="nx5-coverage"><span>Trading costs</span><b>US$ ${money(r.fee)}</b></div><div class="nx5-coverage"><span>Test FX rate</span><b>${fmt(r.fxRate)} ZWG / USD</b></div>`;
 $('#nx5PortfolioMatrix').innerHTML=`<table aria-label="Selected security across mandates"><thead><tr><th>Portfolio</th><th>NAV USD</th><th>Current weight</th><th>Limit</th><th>Headroom</th><th>Cash available</th><th>State</th><th></th></tr></thead><tbody>${Object.entries(portfolios).map(([id,p])=>{const w=n(p.weights[s.key]),h=p.limit_pct-w;return `<tr><td><strong>${e(p.name)}</strong></td><td>${money(p.nav_usd)}</td><td>${fmt(w)}%</td><td>${fmt(p.limit_pct)}%</td><td><span class="nx5-mini-bar ${h<1?'red':''}"><i style="width:${Math.max(0,Math.min(100,100*w/p.limit_pct))}%"></i></span>${fmt(h)} pp</td><td>${fmt(p.cash_pct)}%</td><td><span class="nx5-pill ${h<1?'warn':'good'}">${h<1?'Tight':'Within'}</span></td><td><button data-nx5-action="switch-portfolio" data-pid="${e(id)}">${id===local.portfolio?'Selected':'Analyse'}</button></td></tr>`}).join('')}</tbody></table>`;
}
function renderAuth(){const a=$('#nx5AuthArea');if(isApi){
  if(session){a.innerHTML=`<div class="nx5-authbar"><span class="nx5-pill good">Signed in to demo</span><strong>${e(sessionLabel())}</strong><button class="nx5-btn" data-nx5-action="logout">Sign out</button></div>`;}
  else{a.innerHTML=`<div class="nx5-authbar"><label class="nx5-field"><span>Account</span><select id="nx5Username"><option value="analyst">analyst · author</option><option value="risk">risk · independent reviewer</option><option value="chair">chair · IC</option><option value="pm">pm · portfolio manager</option></select></label><label class="nx5-field"><span>Demo password</span><input type="password" id="nx5Password" value="nexus-demo-only" autocomplete="off" /></label><button class="nx5-btn primary" data-nx5-action="login">Sign in</button><span style="color:#af5266">${e(authError)}</span></div>`;}
 }else{a.innerHTML=`<div class="nx5-authbar"><span class="nx5-pill warn">Offline preview</span><label class="nx5-field"><span>Preview as</span><select id="nx5Persona"><option value="Analyst">Analyst</option><option value="Risk Officer">Risk Officer</option><option value="IC Chair">IC Chair</option><option value="Portfolio Manager">Portfolio Manager</option></select></label><span class="nx5-note">This role selector is for the preview only. Actual approval checks require the local server.</span></div>`;$('#nx5Persona').value=local.demoRole;}
}
function renderReview(){const c=activeCase();renderAuth();setText('nx5CaseStatus',c.status);
 const controls=isApi&&session?apiCase?.controls:localControls(c);
 const steps=[['Valuation version saved',c.model_version>0],['Reviewed sources linked',(c.evidence||[]).length>0],['Analyst submitted',['Submitted','RiskCleared','Approved','OrderProposed'].includes(c.status)],['Risk cleared',['RiskCleared','Approved','OrderProposed'].includes(c.status)],['IC approved',['Approved','OrderProposed'].includes(c.status)],['Order proposal created',c.status==='OrderProposed']];
 $('#nx5CaseSummary').innerHTML=`<p><strong>Case:</strong> ${e(c.id)} · ${e(secKey())} · ${e(c.portfolio_id||'bgf')}</p><p><strong>Snapshot:</strong> <span class="nx5-small-mono">${e(apiCase?.snapshot?.slice(0,26)||'local-non-authoritative')}</span></p><p><strong>Trading checks:</strong> ${e(controls?.reason||'Not evaluated')}</p>${steps.map((s,i)=>`<div class="nx5-step ${s[1]?'done':'pending'}"><span class="dot">${s[1]?'✓':String(i+1)}</span><div><strong>${e(s[0])}</strong><small>${s[1]?'Recorded in case':'Required before approval'}</small></div></div>`).join('')}`;
 const r=isApi?session?.role:local.demoRole;
 $('#nx5CaseActions').innerHTML=[
  ['submit-case','Submit for risk review','Draft', 'Analyst'],['risk-clear','Approve risk review','Submitted','Risk Officer'],['approve-case','Approve at IC','RiskCleared','IC Chair'],['create-proposal','Prepare order proposal','Approved','Portfolio Manager'],['new-revision','Revise approved case',null,'Analyst']
 ].map(([action,title,status,rr])=>{let enabled=Boolean(r)&&r===rr&&(status?c.status===status:!['Draft'].includes(c.status));return `<button class="nx5-btn ${action==='approve-case'?'primary':'soft'}" data-nx5-action="${e(action)}" ${enabled?'':'disabled'} title="${e(rr+' required'+(status?' at '+status+' state':''))}">${e(title)}</button>`}).join('');
 $('#nx5CasePrice').value=c.model_price||36.1;$('#nx5CasePortfolio').value=c.portfolio_id||'bgf';$('#nx5CaseTarget').value=c.target_weight??3.8;$('#nx5CaseRationale').value=c.model_rationale||'Revised the forecast after reviewing the latest results and portfolio exposure.';
 $('#nx5CasePrice').disabled=c.status!=='Draft'||(isApi&&!session)||r!=='Analyst';$('#nx5CaseTarget').disabled=$('#nx5CasePrice').disabled;$('#nx5CasePortfolio').disabled=$('#nx5CasePrice').disabled;$('#nx5CaseRationale').disabled=$('#nx5CasePrice').disabled;
 const save=$('[data-nx5-action="save-case-model"]');if(save)save.disabled=$('#nx5CasePrice').disabled;
 const post=$('[data-nx5-action="post-comment"]');if(post)post.disabled=isApi&&!session;
 const comments=c.comments||[];
 $('#nx5CommentList').innerHTML=comments.length?comments.map(x=>`<div class="nx5-comment"><div class="nx5-comment-meta"><b>${e(x.actor)}</b><span>· ${e(x.anchor)}</span><span>· ${e(x.ts)}</span></div><p>${e(x.body)}</p></div>`).join(''):'<div class="nx5-empty">No comments yet. Questions and replies will appear here.</div>';
 const events=isApi?(apiCase?.audits||[]):(c.audit||[]);
 $('#nx5AuditList').innerHTML=events.length?events.slice().reverse().slice(0,12).map(x=>`<div class="nx5-comment"><div class="nx5-comment-meta"><b>${e(x.actor)}</b><span>${e(x.ts)}</span></div><p>${e(x.action)}</p></div>`).join(''):'<div class="nx5-empty">There is no activity to show yet.</div>';
 if(caseError)$('#nx5CaseActions').insertAdjacentHTML('beforeend',`<div class="nx5-inline-alert">${e(caseError)}</div>`);
}
function localControls(c){const p=portfolios[c.portfolio_id]||portfolios.bgf,w=p.weights[secKey()]||0,t=n(c.target_weight);const ok=t>=w&&t<=p.limit_pct&&t-w<=p.cash_pct;
 return {ok,reason:ok?'Sample limit and cash checks pass':'Concentration / cash / disposal check failed'};}
async function refreshServer(){if(!isApi||!session)return;
 try{const key=secKey();const out=await Promise.all([api('/cases/'+key),api('/documents?security='+key),api('/portfolios')]);apiCase=out[0];apiDocs=out[1].documents;serverPortfolios=out[2].portfolios;
  // For document excerpts search runs on demand to avoid downloading all uploads.
  if(apiDocs.length){const searchAll=await api('/search?security='+key);apiDocs=apiDocs.map(d=>{const found=searchAll.results.find(x=>x.doc_id===d.id);return {...d,passage:found?.body||'Use Search evidence to inspect extracted pages.',page:found?.page||1}})}
  caseError='';
 }catch(err){caseError=err.message;notify(err.message)}
}
async function login(){const username=$('#nx5Username').value,password=$('#nx5Password').value;
 try{const out=await api('/auth/login',{method:'POST',body:JSON.stringify({username,password})});session={token:out.token,username:out.username,role:out.role};try{sessionStorage.setItem(tokenKey,out.token)}catch{};authError='';await refreshServer();notify('Signed in to controlled demonstration backend.');renderView('review')}
 catch(err){authError=err.message;renderAuth()}}
async function logout(){if(session)try{await api('/auth/logout',{method:'POST'})}catch{}session=null;apiCase=null;apiDocs=null;try{sessionStorage.removeItem(tokenKey)}catch{};notify('Signed out.');renderView('review')}
function stamp(){return new Date().toLocaleString('en-GB',{dateStyle:'short',timeStyle:'short'})}
async function actionCase(action){caseError='';const key=secKey();const roleName=isApi?session?.role:local.demoRole;
 try{
 if(isApi){if(!session)throw Error('Sign in first');let r;
  if(action==='save-case-model'){
    const price=safeInput('nx5CasePrice',.000001,1e9),weight=safeInput('nx5CaseTarget',0,100),rationale=$('#nx5CaseRationale').value.trim(),p=$('#nx5CasePortfolio').value;
    if(!Number.isFinite(price)||!Number.isFinite(weight)||rationale.length<10)throw Error('Provide a positive value, a valid weight and a rationale of at least ten characters.');
    r=await api('/cases/'+key+'/model',{method:'POST',body:JSON.stringify({target_price:price,target_weight:weight,rationale,portfolio_id:p})});
  }else if(action==='create-proposal'){
    r=(await api('/cases/'+key+'/order-proposal',{method:'POST',body:JSON.stringify({idempotency_key:'nx5-'+crypto.randomUUID()})})).case;
  }else{
    const endpoint={'submit-case':'submit','risk-clear':'risk-clear','approve-case':'approve','new-revision':'new-revision'}[action];
    if(!endpoint)throw Error('Unknown workflow action');r=await api('/cases/'+key+'/'+endpoint,{method:'POST'});
  }
  apiCase=r;await refreshServer();notify('Server action recorded and audited. No order was sent.');
 }else{
  const c=activeCase();const requireRole={ 'save-case-model':'Analyst','submit-case':'Analyst','risk-clear':'Risk Officer','approve-case':'IC Chair','create-proposal':'Portfolio Manager','new-revision':'Analyst'}[action];
  if(roleName!==requireRole)throw Error('Simulation role mismatch: '+requireRole+' required');
  if(action==='save-case-model'){
   if(c.status!=='Draft')throw Error('Only a draft model can change');
   const price=safeInput('nx5CasePrice',.000001,1e9),target=safeInput('nx5CaseTarget',0,100),rationale=$('#nx5CaseRationale').value.trim();
   if(!Number.isFinite(price)||!Number.isFinite(target)||rationale.length<10)throw Error('Check fair value, target position and change rationale');
   Object.assign(c,{model_price:price,target_weight:target,portfolio_id:$('#nx5CasePortfolio').value,model_rationale:rationale,model_version:c.model_version+1});
  }else if(action==='submit-case'){
   if(c.status!=='Draft'||!c.model_version||!(c.evidence||[]).length)throw Error('Save a model and link verified evidence first');c.status='Submitted';
  }else if(action==='risk-clear'){
   if(c.status!=='Submitted'||!localControls(c).ok)throw Error('Risk clearance blocked by state or mandate controls');c.status='RiskCleared';c.reviewer='risk';
  }else if(action==='approve-case'){
   if(c.status!=='RiskCleared')throw Error('Independent risk clearance required');c.status='Approved';c.chair='chair';
  }else if(action==='create-proposal'){
   if(c.status!=='Approved'||!localControls(c).ok)throw Error('Approval and fresh checks required');c.status='OrderProposed';c.proposals.push({status:'DRAFT_NOT_TRANSMITTED',ts:stamp()});
  }else if(action==='new-revision'){
   if(c.status==='Draft')throw Error('A draft already exists');local.cases[key]={...c,id:c.id+'-REV'+(c.model_version+1),status:'Draft',evidence:[],comments:[],audit:[],reviewer:null,chair:null,proposals:[]};
  }
  const updated=activeCase();updated.audit.push({ts:stamp(),actor:local.demoRole,action});persist();notify('Demo review updated. This does not authorise a trade.');
 }
 }catch(err){caseError=err.message;notify(err.message)}renderView('review');}
async function linkEvidence(id){const d=hasDoc(id);if(!d)return notify('Source not found in this security');if(!d.verified)return notify('Independent verification required before linking');
 if(isApi){try{if(!session)throw Error('Sign in as analyst to link evidence');apiCase=await api('/cases/'+secKey()+'/evidence/'+encodeURIComponent(id),{method:'POST'});await refreshServer();notify('Reviewed document added to the case.')}catch(err){notify(err.message)}}
 else{const c=activeCase();if(local.demoRole!=='Analyst'||c.status!=='Draft')return notify('Only an analyst can add documents to a draft case');if(!c.evidence.includes(id))c.evidence.push(id);c.audit.push({ts:stamp(),actor:local.demoRole,action:'evidence.linked '+id});persist();notify('Document added to the demo case.')}
 renderView('evidence');}
async function verifyDocument(id){if(!isApi)return notify('Document verification requires connected backend');try{await api('/documents/'+encodeURIComponent(id)+'/verify',{method:'POST'});await refreshServer();renderView('evidence');notify('Source verified by independent role.')}catch(err){notify(err.message)}}
async function postComment(){const body=$('#nx5CommentText').value.trim(),anchor=$('#nx5CommentAnchor').value;if(body.length<2)return notify('Enter a review comment');
 if(isApi){try{if(!session)throw Error('Sign in first');apiCase=await api('/cases/'+secKey()+'/comments',{method:'POST',body:JSON.stringify({anchor,body})});await refreshServer()}catch(err){return notify(err.message)}}
 else{const c=activeCase();c.comments.unshift({actor:local.demoRole,anchor,body,ts:stamp()});c.audit.push({ts:stamp(),actor:local.demoRole,action:'comment.created'});persist()}
 renderView('review');notify('Review comment recorded.');}
async function uploadFile(file){if(!file)return;
 if(!isApi){return notify('PDF/TXT ingestion is available through the local backend. The standalone file does not verify or index PDF documents.');}
 try{if(!session)throw Error('Sign in as analyst to upload');const form=new FormData();form.append('file',file);
 const r=await api('/documents/upload?security='+encodeURIComponent(secKey()),{method:'POST',body:form});await refreshServer();renderView('evidence');notify('Imported '+r.id+' — review required before linking.');
 }catch(err){notify(err.message)}}
function refreshFromSecurity(){apiCase=null;apiDocs=null;retrieved=[];const p=portfolios[local.portfolio];local.target=Math.min(p.limit_pct,(p.weights[secKey()]||0)+.5);persist();if(isApi&&session)refreshServer().then(()=>renderView(local.view));else renderView(local.view)}
function csvExport(type){const s=source();if(type==='evidence')return saveCSV('Nexus_Evidence_'+s.key+'.csv',[['id','title','date','source','verified'],...allDocs().map(d=>[d.id,d.title,d.document_date,d.source,d.verified])]);
 if(type==='screener')return saveCSV('Nexus_Equity_Screen.csv',[['security','market','PE','ROE','growth','momentum','volatility','score'],...screenRows().map(d=>[d.ticker,d.market,d.pe,d.roe,d.growth,d.momentum,d.vol,d.score])]);
 if(type==='portfolio'){const r=calcPortfolio();return saveCSV('Nexus_Impact_'+s.key+'.csv',[['security','portfolio','weight_current_pct','weight_target_pct','trade_usd','fee_usd','cash_after_usd','shock_nav_pct','fx_assumption','data_status'],[s.ticker,r.p?.name,r.current,r.target,r.notional,r.fee,r.cashAfter,r.contribPct,r.fxRate,'SYNTHETIC']]);}
 if(type==='audit')return download('Nexus_Case_Record_'+s.key+'.txt',JSON.stringify({case:activeCase(),security:s.ticker,disclaimer:'Synthetic demonstrator; not a signed legal approval record'},null,2));
 if(type==='brief')return download('Nexus_Decision_Brief_'+s.key+'.txt',`${promptName}\n${s.ticker} | ${s.name}\nAs-of: SAMPLE DATA (no live feeds)\nModel: ${JSON.stringify(bridge.snapshot().model)}\nCase status: ${activeCase().status}\nPortfolio: ${activePortfolio().name}\nEvidence: ${allDocs().map(d=>d.id).join(', ')}\n\nAll results require source and independent validation.`);}
function bind(){
 document.addEventListener('click',ev=>{
  const b=ev.target.closest('button');
  if(!b||!$('#tab-intelligence')?.classList.contains('active'))return;
  if(b.id==='newCaseButton'||b.id==='exportButton'){
   ev.preventDefault();ev.stopImmediatePropagation();
   if(b.id==='newCaseButton')setView('review');else csvExport('brief');
  }
 },true);
 document.addEventListener('click',async ev=>{
 const btn=ev.target.closest('button');if(!btn||!ROOT.contains(btn))return;
 if(btn.dataset.nx5ViewTarget){setView(btn.dataset.nx5ViewTarget);return}
 if(btn.dataset.nx5Query){$('#nx5Query').value=btn.dataset.nx5Query;await runSearch(btn.dataset.nx5Query);return}
 const a=btn.dataset.nx5Action;if(!a)return;
 if(a==='choose-security'){const el=$(`[data-security="${btn.dataset.key}"]`);if(el)el.click();else notify('Select this security from the issuer universe');return;}
 if(a==='switch-portfolio'){local.portfolio=btn.dataset.pid;local.target=Math.min(activePortfolio().limit_pct,(activePortfolio().weights[secKey()]||0)+.5);persist();const master=$('#portfolioSelect');if(master){master.value=local.portfolio;master.dispatchEvent(new Event('change',{bubbles:true}))}renderView('portfolio');return;}
 if(a==='open-model-lab'){bridge.setTab('lab');return;}
 if(a==='open-upload'){$('#nx5Upload').click();return;}
 if(a==='open-doc'){local.selectedDoc=btn.dataset.docid;persist();renderEvidence();return;}
 if(a==='link-doc'){await linkEvidence(btn.dataset.docid);return;}
 if(a==='verify-doc'){await verifyDocument(btn.dataset.docid);return;}
 if(a==='copy-citation'){const content=`[${btn.dataset.docid} p${btn.dataset.page}] · ${source().ticker} · synthetic source fixture`;try{await navigator.clipboard.writeText(content);notify('Citation copied.')}catch{notify(content)}return;}
 if(a==='reset-screen'){Object.assign(local.filter,{market:'all',minGrowth:0,maxPE:25,sort:'score'});persist();renderScreener();return;}
 if(a==='login'){await login();return}if(a==='logout'){await logout();return}
 if(a==='post-comment'){await postComment();return}
 if(a==='refresh-case'){if(isApi&&session)await refreshServer();renderView('review');return}
 if(['save-case-model','submit-case','risk-clear','approve-case','create-proposal','new-revision'].includes(a)){await actionCase(a);return}
 if(a==='export-brief')csvExport('brief');if(a==='export-evidence')csvExport('evidence');if(a==='export-screener')csvExport('screener');if(a==='export-portfolio')csvExport('portfolio');if(a==='export-audit')csvExport('audit');
 });
 $('#nx5RunSearch').addEventListener('click',()=>runSearch($('#nx5Query').value));$('#nx5Query').addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();runSearch(ev.target.value)}});
 $('#nx5Upload').addEventListener('change',ev=>{uploadFile(ev.target.files?.[0]);ev.target.value=''});
 for(const [id,key] of [['nx5ScreenMarket','market'],['nx5MinGrowth','minGrowth'],['nx5MaxPE','maxPE'],['nx5ScreenSort','sort']])$('#'+id).addEventListener('change',ev=>{local.filter[key]=ev.target.value;persist();renderScreener()});
 for(const [id,key] of [['nx5PortfolioChoice','portfolio'],['nx5TargetWeight','target'],['nx5PriceShock','shock'],['nx5FxShock','fxShock'],['nx5FxRate','fxRate'],['nx5Costs','costs']])$('#'+id).addEventListener('change',ev=>{local[key]=ev.target.value;persist();renderPortfolio()});
 $('#nx5Root').addEventListener('change',ev=>{if(ev.target.id==='nx5Persona'){local.demoRole=ev.target.value;persist();renderReview()}});
 document.addEventListener('nexus:tab',ev=>{if(ev.detail.tab==='intelligence'){document.querySelector('#app')?.classList.add('lab-wide');renderView(local.view)}else{document.querySelector('#app')?.classList.toggle('lab-wide',ev.detail.tab==='lab')}});
 const name=$('#securityName');if(name){const observer=new MutationObserver(()=>{refreshFromSecurity()});observer.observe(name,{subtree:true,characterData:true,childList:true});}
 $('#portfolioSelect')?.addEventListener('change',ev=>{local.portfolio=ev.target.value;local.target=Math.min(activePortfolio().limit_pct,(activePortfolio().weights[secKey()]||0)+.5);persist();if(!$('#tab-intelligence').classList.contains('active'))return;renderView(local.view)});
}
// Legacy client-side IC controls remain visible for navigation history only.
// The v5 decision desk owns approvals; legacy buttons are deliberately non-actionable.
const legacy=$('#tab-decision');
if(legacy){
 const warning=document.createElement('div');warning.className='nx5-warning';warning.style.margin='10px 14px';
 warning.textContent='Earlier approval preview (read-only). Use Investment review > IC review for case actions. This screen cannot authorise an order.';
 legacy.prepend(warning);
 for(const id of ['submitCase','approveCase','createDraftOrder','requestChanges']){
  const b=$('#'+id);if(b){b.disabled=true;b.title='Read-only preview. Open IC review to take action.';}
 }
}
(async()=>{bind();await probe();if(isApi&&!session){authError='Sign in with demonstration accounts to test backend gates.'}
 const initial=bridge.snapshot();local.portfolio=initial.portfolioId||local.portfolio;
 const p=activePortfolio();if(!Number.isFinite(Number(local.target))||Number(local.target)<n(p.weights[secKey()]))local.target=Math.min(p.limit_pct,n(p.weights[secKey()])+.5);
 persist();bridge.setTab('intelligence');setView('cockpit');})();
})();
