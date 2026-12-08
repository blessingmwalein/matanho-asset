/* Nexus Research Pro v3 — responsive navigation and discoverability enhancements.
   UI-only. Reuses the v2 research state, research-lab and validation logic. */
(() => {
  'use strict';
  const $ = (q, host = document) => host.querySelector(q);
  const $$ = (q, host = document) => [...host.querySelectorAll(q)];
  const bridge = window.NexusResearchBridge;
  if (!bridge) return;
  const app = $('#app');
  const universe = $('#universePanel');
  const universeButton = $('#mobileUniverseToggle');
  const navScrim = $('#navScrim');
  const navTrigger = $('#mobileToggle');
  const topSearch = $('#globalSearch');
  const searchResults = $('#researchSearchResults');
  const mobileSelect = $('#mobileViewSelect');
  const focusButton = $('#focusWorkspaceToggle');
  const mobileRole = $('#mobileRoleSelect');
  let activeSearch = -1;
  let searchMatches = [];
  const initialList = $$('#universeList [data-security]');
  const instruments = initialList.map(b => {
    const code = b.dataset.security;
    const name = (b.querySelector('strong')?.textContent || b.textContent || code).trim();
    const ticker = b.querySelector('small')?.textContent?.trim() || code;
    return {code, name, ticker};
  });
  // Original state can restore with a previously filtered list. The canonical
  // security universe is local and limited to these fixture codes.
  const fallback = [
    ['DLTA','Delta Corporation','DLTA.ZW'],
    ['INN','Innscor Africa','INN.ZW'],
    ['ECO','Econet Wireless','ECO.ZW'],
    ['SIM','Simbisa Brands','SIM.VX'],
    ['PDL','Padenga Holdings','PDL.VX'],
    ['ZB','ZB Financial Holdings','ZBFH.ZW'],
    ['TB28','Sovereign note 2028','TB28.USD']
  ];
  const allInstruments = fallback.map(([code,name,ticker]) => instruments.find(i=>i.code===code) || {code,name,ticker});
  const mobile = () => window.matchMedia('(max-width: 680px)').matches;
  const compact = () => window.matchMedia('(max-width: 1100px)').matches;
  function snapshot(){return bridge.snapshot()}
  function closeMenu() {
    app.classList.remove('mobile-open');
    navScrim.hidden = true;
    navTrigger.setAttribute('aria-expanded','false');
    navTrigger.setAttribute('aria-label','Open navigation');
    document.body.classList.remove('drawer-open');
  }
  function syncMenu() {
    const expanded = app.classList.contains('mobile-open') && mobile();
    navScrim.hidden = !expanded;
    navTrigger.setAttribute('aria-expanded', String(expanded));
    navTrigger.setAttribute('aria-label', expanded ? 'Close navigation' : 'Open navigation');
    document.body.classList.toggle('drawer-open', expanded);
  }
  function toggleUniverse(open) {
    const expanded = compact() && !!open;
    universe.classList.toggle('is-open',expanded);
    universeButton.setAttribute('aria-expanded',String(expanded));
    if (expanded && compact()) {
      window.setTimeout(()=>$('#universeSearch')?.focus({preventScroll:true}),80);
    }
  }
  function syncContext() {
    const s = snapshot();
    if(!s?.security) return;
    $('#compactIssuer').textContent = s.security.name;
    $('#compactTicker').textContent = `${s.security.ticker} · ${s.security.market}`;
    if($('#quickSecuritySelect').value !== s.security.key) $('#quickSecuritySelect').value = s.security.key;
    const role = $('#roleSelect').value;
    if (mobileRole.value !== role) mobileRole.value = role;
    mobileSelect.value = s.selectedTab;
    $$('#mobileDock [data-polish-dock]').forEach(btn => {
      const active = btn.dataset.polishDock === s.selectedTab;
      btn.classList.toggle('active',active);
      btn.setAttribute('aria-current',active?'page':'false');
    });
    // Set semantic tab roles without modifying any of the financial workflow.
    $$('#contentTabs button').forEach(btn=>{
      btn.setAttribute('role','tab');
      btn.setAttribute('tabindex',btn.dataset.tab===s.selectedTab?'0':'-1');
      const pane = $('#tab-'+btn.dataset.tab);
      if(pane) {
        const id='researchTab-'+btn.dataset.tab;
        btn.id=id;
        btn.setAttribute('aria-controls',pane.id);
        pane.setAttribute('role','tabpanel');
        pane.setAttribute('aria-labelledby',id);
      }
    });
    $('#contentTabs').setAttribute('role','tablist');
  }
  function selectSecurity(key) {
    // Use the original selection route so all securities, research models,
    // holdings, evidence and committee state stay in sync.
    if(!fallback.some(i=>i[0]===key))return;
    const u = $('#universeSearch');
    const g = $('#globalSearch');
    u.value='';
    g.value='';
    g.dispatchEvent(new Event('input',{bubbles:true}));
    const row = $(`#universeList [data-security="${key}"]`);
    if(row)row.click();
    toggleUniverse(false);
    closeResults();
    syncContext();
  }
  function openTab(tab, scroll = false) {
    const allowed = ['overview','financials','valuation','lab','evidence','notes','decision'];
    if(!allowed.includes(tab))return;
    bridge.setTab(tab);
    syncContext();
    if(scroll) {
      window.setTimeout(()=>$('#securityWorkspace')?.scrollIntoView({behavior:'smooth',block:'start'}),20);
    }
  }
  function openUniverse() {
    toggleUniverse(true);
    universe.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function renderSearch(text) {
    const q=String(text||'').trim().toLocaleLowerCase();
    if(q.length===0){closeResults();return}
    searchMatches=allInstruments.filter(i=>`${i.name} ${i.ticker} ${i.code}`.toLocaleLowerCase().includes(q)).slice(0,6);
    activeSearch=-1;
    searchResults.innerHTML = searchMatches.length ? searchMatches.map((item,i)=>`
      <button type="button" class="search-result" role="option" aria-selected="false" data-search-pick="${item.code}">
        <span class="search-symbol">${item.code.slice(0,2)}</span>
        <span><strong>${item.name}</strong><small>${item.ticker} · select research coverage</small></span>
      </button>`).join('') : '<div class="search-empty">No matching securities in the demo coverage universe.</div>';
    searchResults.hidden=false;
    topSearch.setAttribute('aria-expanded','true');
  }
  function closeResults(){searchResults.hidden=true;topSearch.setAttribute('aria-expanded','false');activeSearch=-1}
  function markSearch(index) {
    activeSearch=Math.max(0,Math.min(searchMatches.length-1,index));
    $$('.search-result',searchResults).forEach((row,i)=>{
      row.classList.toggle('is-highlighted',i===activeSearch);
      row.setAttribute('aria-selected',String(i===activeSearch));
    });
  }
  function syncFocus() {
    const focused = app.classList.contains('focus-workspace');
    focusButton.setAttribute('aria-pressed',String(focused));
    focusButton.querySelector('span').textContent=focused?'Show panels':'Focus view';
    focusButton.setAttribute('title',focused?'Show issuer coverage and portfolio panels':'Expand the analyst workbench');
  }
  try { if(localStorage.getItem('nexus-research-focus-v3')==='1')app.classList.add('focus-workspace'); }catch{}
  syncFocus();
  syncContext();
  navScrim.addEventListener('click',closeMenu);
  universeButton.addEventListener('click',()=>toggleUniverse(!universe.classList.contains('is-open')));
  mobileSelect.addEventListener('change',e=>openTab(e.target.value,false));
  $('#quickSecuritySelect').addEventListener('change',e=>selectSecurity(e.target.value));
  focusButton.addEventListener('click',()=>{
    app.classList.toggle('focus-workspace');
    syncFocus();
    try{localStorage.setItem('nexus-research-focus-v3',app.classList.contains('focus-workspace')?'1':'0')}catch{}
  });
  mobileRole.addEventListener('change',e=>{
    $('#roleSelect').value=e.target.value;
    $('#roleSelect').dispatchEvent(new Event('change',{bubbles:true}));
  });
  $('#mobileDock').addEventListener('click',e=>{
    const btn=e.target.closest('[data-polish-dock]');
    if(!btn)return;
    const view=btn.dataset.polishDock;
    if(view==='universe')openUniverse();else openTab(view,true);
  });
  topSearch.addEventListener('input',e=>renderSearch(e.target.value));
  topSearch.addEventListener('focus',e=>{if(e.target.value.trim())renderSearch(e.target.value)});
  topSearch.addEventListener('keydown',e=>{
    if(e.key==='Escape'){closeResults();return}
    if(searchResults.hidden)return;
    if(e.key==='ArrowDown'){e.preventDefault();markSearch(activeSearch+1)}
    if(e.key==='ArrowUp'){e.preventDefault();markSearch(activeSearch>0?activeSearch-1:0)}
    if(e.key==='Enter'&&searchMatches.length){e.preventDefault();selectSecurity(searchMatches[Math.max(0,activeSearch)].code)}
  });
  searchResults.addEventListener('click',e=>{
    const btn=e.target.closest('[data-search-pick]');
    if(btn)selectSecurity(btn.dataset.searchPick);
  });
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('.global-search-wrap'))closeResults();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){closeMenu();toggleUniverse(false);closeResults();return}
    if(e.altKey && !e.ctrlKey&&!e.metaKey && !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)){
      const dest={'1':'overview','2':'lab','3':'decision'}[e.key];
      if(dest){e.preventDefault();openTab(dest,true)}
    }
  });
  // app.js uses one delegated document listener; this one runs after it and
  // observes the canonical state rather than reimplementing its handlers.
  document.addEventListener('click',e=>{
    if(e.target.closest('#mobileToggle')||e.target.closest('#researchNav'))syncMenu();
    if(e.target.closest('.sidebar .nav-item')&&mobile())closeMenu();
    if(e.target.closest('#contentTabs button')||e.target.closest('[data-security]')){
      syncContext();
      if(e.target.closest('[data-security]'))toggleUniverse(false);
    }
  });
  // Tab changes can originate from inside the modelling lab or IC actions.
  document.addEventListener('nexus:tab',syncContext);
  document.addEventListener('nexus:state',syncContext);
  // Keep context correct on responsive transitions, including a rotated phone.
  window.addEventListener('resize',()=>{
    if(!mobile())closeMenu();
    if(!compact())toggleUniverse(false);
  },{passive:true});
  // Ensure modals retain keyboard focus and scrolling does not leak behind them.
  const backdrop=$('#modalBackdrop');
  let priorFocus=null;
  document.addEventListener('click',e=>{
    // Remember the control that invoked a dialog before the original handler
    // transfers focus into the modal.
    if(backdrop.hidden && !e.target.closest('#modalBackdrop')) {
      priorFocus=e.target.closest('button')||document.activeElement;
    }
  },true);
  const modalObserver=new MutationObserver(()=>{
    if(!backdrop.hidden){document.body.classList.add('dialog-open');$('#closeModal')?.focus()}
    else{document.body.classList.remove('dialog-open');if(priorFocus?.isConnected){priorFocus.focus();priorFocus=null}}
  });
  modalObserver.observe(backdrop,{attributes:true,attributeFilter:['hidden']});
  backdrop.addEventListener('keydown',e=>{
    if(e.key!=='Tab'||backdrop.hidden)return;
    const nodes=$$('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]',backdrop).filter(x=>x.offsetParent!==null);
    if(!nodes.length)return;
    const first=nodes[0],last=nodes[nodes.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
  });
  // Descriptive and discoverable horizontal table scrolling.
  function decorateTables(){
    $$('.lab-table-scroll,.table-scroll').forEach(scroller=>{
      if(!scroller.hasAttribute('tabindex'))scroller.setAttribute('tabindex','0');
      if(!scroller.hasAttribute('aria-label'))scroller.setAttribute('aria-label','Data table; scroll horizontally to inspect additional columns');
    });
  }
  const labRoot=$('#labRoot');
  if(labRoot){new MutationObserver(decorateTables).observe(labRoot,{childList:true,subtree:true})}
  decorateTables();
  // The mobile interface should not inherit a horizontal workspace scroll.
  // Hide the bottom shortcuts while the software keyboard is in use.
  const typingField=(el)=>!!el?.matches?.('input:not([type="checkbox"]):not([type="range"]),textarea');
  document.addEventListener('focusin',e=>{
    if(mobile()&&typingField(e.target))document.body.classList.add('keyboard-active');
  });
  document.addEventListener('focusout',()=>{
    requestAnimationFrame(()=>{
      if(!typingField(document.activeElement))document.body.classList.remove('keyboard-active');
    });
  });
  document.documentElement.classList.add('polished-v3');
  window.NexusPolish={openTab,selectSecurity,openUniverse,syncContext};
})();