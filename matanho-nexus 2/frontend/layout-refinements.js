/* Narrow V3.4 patch: previous layouts retained. */
(()=>{
 const q=(s,r=document)=>r.querySelector(s),qa=(s,r=document)=>[...r.querySelectorAll(s)];
 function labelRail(){
 const nav=q('#nav')||q('#sideNav');if(!nav)return;
 qa('button[data-nav],button.nav-item[data-page]',nav).forEach(b=>{
 const label=q('span:not(.nx-rail-label)',b)?.textContent.trim()||b.title;if(!label)return;
 b.setAttribute('aria-label',label);b.title=label;
 if(!q('.nx-rail-label',b)){const text=document.createElement('small');text.className='nx-rail-label';text.textContent=label;b.append(text)}
 });
 const brand=q('.brand-wrap');if(brand&&!q('.nx-monogram',brand)){const mark=document.createElement('strong');mark.className='nx-monogram';mark.textContent='m.';mark.setAttribute('aria-label','Matanho');brand.append(mark)}
 }
 let frame=0;const widths=new WeakMap();
 function schedule(){if(frame)return;frame=requestAnimationFrame(()=>{frame=0;window.dispatchEvent(new Event('resize'));if(typeof normalizeSvgChartLabels==='function')normalizeSvgChartLabels()})}
 const ro=new ResizeObserver(entries=>{let changed=false;for(const e of entries){const width=Math.round(e.contentRect.width);if(width>0&&widths.get(e.target)!==width){widths.set(e.target,width);changed=true}}if(changed)schedule()});
 function charts(){
 qa('svg[viewBox],svg[viewbox],canvas').forEach(el=>{
  if(el.dataset.nxObserved||el.closest('.svg-sprite,button,.nav-item,.brand-wrap,.icon-btn')||el.classList.contains('svg-sprite'))return;
  const vb=el.viewBox?.baseVal;if(el.tagName.toLowerCase()==='svg'&&(!vb||vb.width<200))return;
  el.dataset.nxObserved='true';el.classList.add('nx-responsive-chart');if(el.parentElement)ro.observe(el.parentElement);
  if(el.tagName.toLowerCase()==='svg'){el.setAttribute('preserveAspectRatio','xMidYMid meet');if(!el.hasAttribute('role'))el.setAttribute('role','img')}
 });
 }
 function init(){labelRail();charts();const nav=q('#nav')||q('#sideNav');if(nav)new MutationObserver(labelRail).observe(nav,{childList:true,subtree:true});
 const content=q('#content')||q('.main-area');if(content)new MutationObserver(charts).observe(content,{childList:true,subtree:true});
 const collapse=q('#collapseBtn')||q('#collapseSidebar');collapse?.addEventListener('click',()=>setTimeout(()=>{const collapsed=(q('#app')||q('.app-shell'))?.classList.contains('collapsed');collapse.setAttribute('aria-expanded',String(!collapsed));collapse.setAttribute('aria-label',collapsed?'Expand navigation':'Collapse navigation');collapse.title=collapsed?'Expand navigation':'Collapse navigation';schedule()},0));
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();

/* Keyboard and pointer labels without persistent text crowding the rail. */
(()=>{let tip;function clear(){tip?.remove();tip=null}function show(e){const b=e.target.closest?.('#sideNav button,#nav button,#sideNav .nav-section,#v16WorkspaceToggle');if(!b||!document.querySelector('.app-shell.collapsed,.app.collapsed'))return;const text=b.getAttribute('aria-label')||b.title||b.textContent.trim();if(!text)return;clear();tip=document.createElement('div');tip.className='nx-nav-tooltip';tip.setAttribute('role','tooltip');tip.textContent=text;document.body.append(tip);const r=b.getBoundingClientRect();tip.style.left=(r.right+8)+'px';tip.style.top=Math.max(8,Math.min(r.top,innerHeight-tip.offsetHeight-8))+'px'}document.addEventListener('pointerover',show);document.addEventListener('focusin',show);document.addEventListener('pointerout',clear);document.addEventListener('focusout',clear);document.addEventListener('click',clear);document.addEventListener('keydown',e=>{if(e.key==='Escape')clear()});window.addEventListener('scroll',clear,true);window.addEventListener('resize',clear);function moveNotice(){const n=document.querySelector('.preview-notice'),m=document.querySelector('.main-area');if(n&&m){m.prepend(n);n.setAttribute('aria-label','Preview data notice')}}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',moveNotice,{once:true});else moveNotice()})();

(()=>{function labels(){const sidebar=document.getElementById('sidebar');if(!sidebar)return;sidebar.querySelectorAll('.nav-section,.nav-group-toggle').forEach(el=>{const name=el.textContent.trim();if(name){el.setAttribute('aria-label',name);el.title=name}});const mode=document.getElementById('v16WorkspaceToggle');if(mode){const text=mode.querySelector('span')?.textContent||'Workspace view';const action=mode.querySelector('small')?.textContent||'';mode.title=text+' · '+action;mode.setAttribute('aria-label',mode.title)}document.querySelectorAll('.preview-notice').forEach(el=>el.remove())}function init(){labels();const nav=document.getElementById('v16NavTools');if(nav)new MutationObserver(labels).observe(nav,{childList:true,subtree:true,characterData:true});const sidebar=document.getElementById('sidebar');sidebar?.addEventListener('pointerover',e=>{const el=e.target.closest('.nav-section,.nav-group-toggle,#v16WorkspaceToggle');if(!el)return;el.dispatchEvent(new CustomEvent('nx-show-nav-label',{bubbles:true}))})}if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init()})();
