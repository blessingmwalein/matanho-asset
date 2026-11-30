/** TypeScript integration client. The authoritative backend remains FastAPI. */
export type DecimalAmount = string;
export interface LedgerLine { account_code: string; side: 'DEBIT' | 'CREDIT'; amount: DecimalAmount }
export interface LedgerBatch {
  period_id: number; portfolio_id: number; reference: string; transaction_key: string;
  effective_date: string; currency: string; functional_currency: string; functional_rate: number;
  basis?: string; source_type: string; source_ref: string; evidence_hash?: string; lines: LedgerLine[];
}
export interface Journal {
  form_details?: Record<string,string>;
  period_id: number; portfolio_id: number; amount: DecimalAmount; currency: string;
  debit_account: string; credit_account: string; evidence_ref: string; rationale: string;
}
export interface ReportEvidence { [field: string]: unknown }
export class NexusApiError extends Error {
  status: number; detail: unknown;
  constructor(status: number, detail: unknown) {
    super(`Nexus API returned HTTP ${status}`); this.name='NexusApiError'; this.status=status; this.detail=detail;
  }
}
export interface ClientOptions {
  baseUrl: string;
  /** Server-side token provider. Do not embed tokens in browser bundles. */
  token?: () => string | Promise<string>;
  /** Browser cookie sessions require the matanho_csrf cookie value on mutations. */
  csrfToken?: () => string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}
export class NexusClient {
  private options: ClientOptions;
  constructor(options: ClientOptions) {
    const u=new URL(options.baseUrl);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw new Error('Use an HTTP(S) base URL without credentials');
    this.options={...options,baseUrl:options.baseUrl.replace(/\/$/,'')};
  }
  async request<T=unknown>(method: string, path: string, body?: unknown): Promise<T> {
    if(!path.startsWith('/api/') || path.includes('..') || path.includes('\\') || path.includes('#') || path.includes('?')) throw new Error('Use a literal /api/ endpoint path');
    const headers: Record<string,string>={Accept:'application/json'};
    if(body!==undefined) headers['Content-Type']='application/json';
    if(this.options.token) headers.Authorization=`Bearer ${await this.options.token()}`;
    if(!['GET','HEAD','OPTIONS'].includes(method.toUpperCase()) && this.options.csrfToken) headers['x-csrf-token']=this.options.csrfToken();
    // No automatic retries: a timed-out mutation may already have committed.
    const response=await (this.options.fetch ?? globalThis.fetch)(this.options.baseUrl+path,{
      method,headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'include',
      signal:AbortSignal.timeout(this.options.timeoutMs ?? 30000),redirect:'error'
    });
    const raw=await response.text(); let data:unknown;
    try { data=raw?JSON.parse(raw):undefined; } catch { data={message:'Non-JSON response; inspect server request logs'}; }
    if(!response.ok) throw new NexusApiError(response.status,data);
    return data as T;
  }
  calculate(kind: string, reference: string, inputs: Record<string,unknown>) {
    if(!/^[a-z_]+$/.test(kind)) throw new Error('Invalid calculation kind');
    return this.request('POST',`/api/calculations/${kind}/runs`,{reference,inputs});
  }
  calculationRuns(kind:string) {
    if(!/^[a-z_]+$/.test(kind)) throw new Error('Invalid calculation kind');
    return this.request('GET',`/api/calculations/${kind}/runs`);
  }
  reviewCalculation(kind:string,id:number,evidenceHash:string,note:string) {
    if(!/^[a-z_]+$/.test(kind)||!Number.isSafeInteger(id)||id<1) throw new Error('Invalid calculation identity');
    return this.request('POST',`/api/calculations/${kind}/runs/${id}/review`,{evidence_hash:evidenceHash,note});
  }
  readiness() { return this.request('GET','/api/ready'); }
  journals() { return this.request('GET','/api/accounting/journals'); }
  createJournal(data:Journal) { return this.request('POST','/api/accounting/journals',data); }
  createLedgerBatch(data:LedgerBatch) { return this.request('POST','/api/institutional/accounting/ledger-batches',data); }
  reconciliationRuns() { return this.request('GET','/api/reconciliations/runs'); }
  createTradeReconciliation(businessDate:string) { return this.request('POST','/api/reconciliations/runs',{business_date:businessDate,control_family:'Trades'}); }
  completeReport(id:number,data:ReportEvidence) {
    if(!Number.isSafeInteger(id)||id<1) throw new Error('Positive report ID required');
    return this.request('PUT',`/api/reports/${id}/data`,{data});
  }
}
