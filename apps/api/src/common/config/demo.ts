/**
 * Demo accounts offered on the sign-in page, only while demo mode is on (`isDemoMode` in env.ts: not production, or DEMO_LOGINS=true).
 * The web app carries NONE of this: it asks `GET /public-config` and renders what comes back (consolidation defect D7).
 *
 * Synthetic data only (`.example` domains). The list is filtered against the database before it is served, so a user that was not
 * seeded never shows up as a dead button.
 */
export interface DemoAccount {
  role: string;
  name: string;
  email: string;
}
export interface DemoGroup {
  title: string;
  kind: 'staff' | 'investor' | 'custodian' | 'company';
  users: DemoAccount[];
}

export const DEMO_GROUPS: DemoGroup[] = [
  {
    title: 'Matanho staff · internal workspace',
    kind: 'staff',
    users: [
      { role: 'Administrator', name: 'Tendai Moyo', email: 'admin@matanho.example' },
      { role: 'Asset Manager', name: 'Rudo Chirwa', email: 'am@matanho.example' },
      { role: 'Operations Officer', name: 'Farai Ndlovu', email: 'ops@matanho.example' },
      { role: 'Compliance Reviewer', name: 'Nyasha Dube', email: 'compliance@matanho.example' },
      { role: 'Read-only Staff', name: 'Tariro Banda', email: 'readonly@matanho.example' },
      { role: 'Portfolio Manager', name: 'Tatenda Marufu', email: 'pm@matanho.example' },
      { role: 'Dealer', name: 'Takudzwa Sibanda', email: 'dealer@matanho.example' },
      { role: 'Order Checker', name: 'Ruvimbo Hove', email: 'orderchecker@matanho.example' },
      { role: 'Operations Maker', name: 'Tinashe Makoni', email: 'opsmaker@matanho.example' },
      { role: 'Operations Checker', name: 'Chiedza Mhlanga', email: 'opschecker@matanho.example' },
      { role: 'Compliance Checker', name: 'Panashe Gwena', email: 'compliancechecker@matanho.example' },
      { role: 'Investment Director', name: 'Munyaradzi Chitsa', email: 'director@matanho.example' },
    ],
  },
  {
    title: 'Investor portal',
    kind: 'investor',
    users: [
      { role: 'Horizon Pension Fund', name: 'Chipo Sibanda', email: 'finance@horizon.example' },
      { role: 'Cedar Assurance', name: 'Anesu Phiri', email: 'treasury@cedar.example' },
    ],
  },
  {
    title: 'Custodian portal',
    kind: 'custodian',
    users: [
      { role: 'Zambezi Custody Services', name: 'Simba Gumbo', email: 'ops@zambezicustody.example' },
      { role: 'Limpopo Trust & Custody', name: 'Lindiwe Ncube', email: 'ops@limpopocustody.example' },
    ],
  },
  {
    title: 'Portfolio company portal',
    kind: 'company',
    users: [
      { role: 'Africa Payments Holdings', name: 'Tapiwa Chinembiri', email: 'finance@africapayments.example' },
      { role: 'Lakeside Agri Holdings', name: 'Rufaro Mlambo', email: 'finance@lakesideagri.example' },
    ],
  },
];

export const DEMO_EMAILS = DEMO_GROUPS.flatMap((g) => g.users.map((u) => u.email));

/** The documented demo password (DEMO_CREDENTIALS.md). Must stay equal to the fallback the seeds use when DEMO_PASSWORD is unset. */
const DOCUMENTED_DEMO_PASSWORD = 'Matanho#Demo2026';

/** What the seeds gave the demo users: DEMO_PASSWORD when set, else the documented default. */
export function demoPassword(configured: string | undefined): string {
  return configured || DOCUMENTED_DEMO_PASSWORD;
}
