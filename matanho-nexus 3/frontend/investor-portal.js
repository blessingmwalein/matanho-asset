const $ = (s) => document.querySelector(s);
const money = (v) => 'US$ ' + Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const pct = (v) => (Number(v || 0) * 100).toFixed(1) + '%';
const csrf = () => document.cookie.split('; ').find((x) => x.startsWith('matanho_csrf='))?.split('=')[1] || '';

async function api(path, opt = {}) {
  const o = { credentials: 'same-origin', ...opt, headers: { ...(opt.headers || {}) } };
  if (opt.body && typeof opt.body !== 'string' && !(opt.body instanceof FormData)) {
    o.headers['Content-Type'] = 'application/json';
    o.body = JSON.stringify(opt.body);
  }
  if (o.method) o.headers['X-CSRF-Token'] = csrf();
  const r = await fetch(path, o);
  const j = await r.json();
  if (!r.ok) throw new Error(typeof j.detail === 'string' ? j.detail : 'Request failed');
  return j;
}

function tag(s) {
  const c = /paid|delivered|approved|current|clear/i.test(s) ? 'good' : /due/i.test(s) ? 'warn' : '';
  return `<span class="tag ${c}">${s}</span>`;
}

function renderExposure(d) {
  const m = d.metrics;
  const visible = Math.max(0, m.listed_portfolio_nav + m.private_nav);
  const listedPct = visible ? (m.listed_portfolio_nav / visible) * 100 : 0;
  const privatePct = visible ? (m.private_nav / visible) * 100 : 0;
  const totalExposure = visible + m.unfunded;
  const unfundedPct = totalExposure ? (m.unfunded / totalExposure) * 100 : 0;
  $('#exposureViz').innerHTML = `
    <div class="exposure-donut" style="background:conic-gradient(#3158e8 0 ${listedPct}%,#0c9b82 ${listedPct}% 100%)">
      <div><strong>${money(visible)}</strong><small>visible NAV</small></div>
    </div>
    <div class="exposure-legend">
      <div class="line"><i style="background:#3158e8"></i><span><strong>Listed portfolios</strong><small>${listedPct.toFixed(1)}% of visible NAV</small></span><b>${money(m.listed_portfolio_nav)}</b></div>
      <div class="line"><i style="background:#0c9b82"></i><span><strong>Private-market NAV</strong><small>${privatePct.toFixed(1)}% of visible NAV</small></span><b>${money(m.private_nav)}</b></div>
      <div class="line"><i style="background:#d99a2b"></i><span><strong>Unfunded commitments</strong><small>${unfundedPct.toFixed(1)}% of NAV + unfunded exposure</small></span><b>${money(m.unfunded)}</b></div>
    </div>`;
}

function renderAttention(d) {
  const due = d.capital_activity.filter((a) => /due/i.test(a.status));
  const next = due[0];
  const cash = d.portfolios.reduce((a, p) => a + Number(p.cash || 0), 0);
  const nav = d.portfolios.reduce((a, p) => a + Number(p.nav || 0), 0);
  const cashPct = nav ? (cash / nav) * 100 : 0;
  const call = next
    ? `<div class="row"><span><strong>${next.reference} · ${next.type}</strong><small>Due ${next.due_date}</small></span><span><strong>${money(next.amount)}</strong>${tag(next.status)}</span></div>`
    : `<div class="row"><span><strong>No outstanding capital calls</strong><small>No funding item is currently marked due.</small></span>${tag('Clear')}</div>`;
  $('#attention').innerHTML = `${call}
    <div class="row"><span><strong>Listed portfolio liquidity</strong><small>${cashPct.toFixed(1)}% of listed NAV is cash</small><div class="progressbar"><i style="width:${Math.min(100, cashPct)}%"></i></div></span><span><strong>${money(cash)}</strong><small>cash</small></span></div>
    <div class="row"><span><strong>Approved reports</strong><small>${d.reports.length} available in the portal</small></span>${tag(d.reports.length ? 'Current' : 'None')}</div>`;
}

async function load() {
  await api('/api/auth/me');
  const d = await api('/api/investor/overview');
  $('#login').classList.add('hidden');
  $('#portal').classList.remove('hidden');
  $('#clientCode').textContent = d.client.code;
  $('#clientName').textContent = d.client.name;
  $('#frequency').textContent = d.client.reporting_frequency;
  const m = d.metrics;
  $('#metrics').innerHTML = `
    <article class="metric"><span>Total visible NAV</span><strong>${money(m.listed_portfolio_nav + m.private_nav)}</strong><small>Listed + private markets</small></article>
    <article class="metric"><span>Commitment</span><strong>${money(m.commitment)}</strong><small>Private-market commitment</small></article>
    <article class="metric"><span>Unfunded</span><strong>${money(m.unfunded)}</strong><small>Future funding obligation</small></article>
    <article class="metric"><span>Distributions</span><strong>${money(m.distributed)}</strong><small>Returned capital/value</small></article>
    <article class="metric"><span>TVPI / DPI</span><strong>${m.tvpi.toFixed(2)}x / ${m.dpi.toFixed(2)}x</strong><small>Private-market ratios</small></article>
    <article class="metric"><span>IRR</span><strong>${pct(m.weighted_irr)}</strong><small>Weighted private-market IRR</small></article>`;
  renderExposure(d);
  renderAttention(d);
  $('#commitments').innerHTML = d.commitments.map((x) => `<tr><td><strong>${x.fund_name}</strong></td><td>${x.vintage}</td><td>${money(x.commitment)}</td><td>${money(x.contributed)}</td><td>${money(x.unfunded)}</td><td>${money(x.nav)}</td><td>${x.tvpi.toFixed(2)}x</td><td>${pct(x.irr)}</td></tr>`).join('') || '<tr><td colspan="8">No private-market commitments.</td></tr>';
  $('#capital').innerHTML = d.capital_activity.map((a) => `<div class="row"><span><strong>${a.reference} · ${a.type}</strong><small>Notice ${a.notice_date} · due ${a.due_date}</small></span><span><strong>${money(a.amount)}</strong>${tag(a.status)}</span></div>`).join('') || '<div class="row"><span><strong>No capital activity</strong></span></div>';
  $('#portfolios').innerHTML = d.portfolios.map((p) => `<div class="row"><span><strong>${p.name}</strong><small>${p.currency} portfolio</small></span><span><strong>${money(p.nav)}</strong><small>${money(p.cash)} cash</small></span></div>`).join('');
  $('#reports').innerHTML = d.reports.map((r) => `<div class="row"><span><strong>${r.type}</strong><small>Period end ${r.period_end}</small></span>${tag(r.status)}</div>`).join('') || '<div class="row"><span><strong>No approved reports yet</strong></span></div>';
  $('#documents').innerHTML = d.documents.map((x) => `<div class="row"><span><strong>${x.name}</strong><small>${x.type} · ${new Date(x.created_at).toLocaleDateString()}</small></span><button class="btn" data-doc="${x.id}">Download</button></div>`).join('') || '<div class="row"><span><strong>No controlled documents yet</strong></span></div>';
  document.querySelectorAll('[data-doc]').forEach((b) => b.onclick = () => window.open('/api/documents/' + b.dataset.doc + '/download', '_blank'));
}

$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  $('#error').textContent = '';
  try {
    await api('/api/auth/login', { method: 'POST', body: { email: $('#email').value, password: $('#password').value, mfa_code: $('#mfa').value || null } });
    await load();
  } catch (err) { $('#error').textContent = err.message; }
};
$('#logout').onclick = async () => { try { await api('/api/auth/logout', { method: 'POST' }); } catch {} location.reload(); };
load().catch(() => {});
