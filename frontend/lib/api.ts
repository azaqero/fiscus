// Client for the platform backend. Auth uses an httpOnly cookie, so every call
// sends credentials.

const BASE = process.env.NEXT_PUBLIC_PLATFORM_URL ?? "http://localhost:8787";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json" },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? res.statusText);
  }
  return res.json() as Promise<T>;
}

export interface TenantMembership {
  id: string;
  name: string;
  roles: string[];
}

export interface Me {
  keyHash: string;
  kind: "operator" | "user";
  roles: string[];
  activeTenant: string | null;
  billingOnly?: boolean;
  tenants: TenantMembership[];
}

export interface DataSignature {
  key: string;
  signature: string;
}

export type ReportType = "audit" | "payroll" | "budget" | "grants" | "cashflow";

export interface ReportRow {
  txHash: string;
  outputIndex: number;
  kind: string;
  address: string | null;
  category: string | null;
  amount: string;
  assetUnit: string;
  slot: number | null;
  blockTime: string | null;
}

export interface Report {
  type: ReportType;
  rows: ReportRow[];
  totals: Record<string, string>;
  asOf: { slot: number | null; syncedAt: string | null };
}

export interface DirectoryAddress {
  id: string;
  address: string;
  label: string | null;
  network: string | null;
}

export interface DirectoryPerson {
  id: string;
  displayName: string;
  roleHint: string | null;
  addresses: DirectoryAddress[];
}

export interface RoleAssignment {
  keyHash: string;
  role: string;
  grantedBy: string;
  grantedAt: string;
}

export interface Tenant {
  id: string;
  name: string;
  network: string;
  ownerKeyHash: string;
  status: string;
  deploymentPath: string | null;
  createdAt: string;
  /** Present on the tenant list (derived from the deployment record). */
  provisioned?: boolean;
}

export type OnboardingStep = "settings" | "wallet" | "spenders" | "receipt" | "done";

export interface PreparedOnboarding {
  step: OnboardingStep | null;
  unsignedTx: string | null;
  txHash: string | null;
  completed: OnboardingStep[];
  next: OnboardingStep | null;
}

export interface ProvisionParameters {
  capLovelace?: number;
  intervalMs?: number;
  members?: string[];
  threshold?: number;
  auditor?: string;
  auditorAddress?: string;
  categories?: string[];
  allowlist?: string[];
  applyDelayMs?: number;
}

export type ProposalKind = "payment" | "stream" | "policy";
export type ProposalStatus = "pending" | "ready" | "submitted" | "cancelled" | "expired";

export interface Proposal {
  id: string;
  kind: ProposalKind;
  description: string;
  txHash: string;
  required: number;
  signatures: number;
  status: ProposalStatus;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  signedBy: string[];
  signedByMe: boolean;
  signers: string[];
  unsignedTx?: string;
}

/** Fetch a CSV/PDF export with the session cookie and save it. */
export async function downloadReport(
  tenantId: string,
  type: ReportType,
  format: "csv" | "pdf",
): Promise<void> {
  const res = await fetch(
    `${BASE}/tenants/${tenantId}/reports/${type}/export?format=${format}`,
    { credentials: "include" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? res.statusText);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${type}.${format}`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  monthlyUsdCents: number;
  bps: number;
  volumeThresholdUsdCents: number;
  custom: boolean;
  active: boolean;
  createdAt: string;
}

export interface Subscription {
  id: string;
  tenantId: string;
  planId: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  cancelAtPeriodEnd: boolean;
  pendingPlanId: string | null;
  createdAt: string;
}

export interface UsagePeriod {
  id: string;
  tenantId: string;
  periodStart: string;
  periodEnd: string;
  volumeLovelace: string;
  volumeUsdCents: number;
  commissionUsdCents: number;
  monthlyUsdCents: number;
  totalUsdCents: number;
  twapUsdPerAda: string | null;
  rateSource: string | null;
  eventCount: number;
  otherAssetUnits: string | null;
  undatedEvents: number;
  snapshotAt: string;
}

export interface Invoice {
  id: string;
  tenantId: string;
  periodStart: string;
  periodEnd: string;
  subtotalUsdCents: number;
  commissionUsdCents: number;
  totalUsdCents: number;
  asset: string;
  status: string;
  dueAt: string;
  issuedAt: string;
  paidAt: string | null;
  txHash: string | null;
  paymentAddress: string | null;
  paymentIndex: number | null;
  expectedLovelace: string | null;
}

export interface BillingSummary {
  subscription: Subscription | null;
  plan: Plan | null;
  usage: UsagePeriod[];
  invoices: Invoice[];
}

export const api = {
  nonce: () => request<{ nonce: string; expiresAt: number }>("/auth/nonce", { method: "POST" }),
  login: (body: { nonce: string; signature: DataSignature; address: string }) =>
    request<{ kind: string; roles: string[]; activeTenant: string | null; billingOnly?: boolean }>(
      "/auth/login",
      { method: "POST", body: JSON.stringify(body) },
    ),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  me: () => request<Me>("/me"),
  tenants: () => request<Tenant[]>("/tenants"),
  createTenant: (body: { name: string; network: string; ownerKeyHash: string }) =>
    request<Tenant>("/tenants", { method: "POST", body: JSON.stringify(body) }),
  renameTenant: (id: string, name: string) =>
    request<Tenant>(`/tenants/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  suspendTenant: (id: string) =>
    request<Tenant>(`/tenants/${id}/suspend`, { method: "POST" }),
  unsuspendTenant: (id: string) =>
    request<Tenant>(`/tenants/${id}/unsuspend`, { method: "POST" }),
  archiveTenant: (id: string) =>
    request<Tenant>(`/tenants/${id}/archive`, { method: "POST" }),
  provision: (
    id: string,
    body: { ownerAddress: string; parameters?: ProvisionParameters },
  ) =>
    request<PreparedOnboarding>(`/tenants/${id}/provision`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  submitProvision: (id: string, body: { step: string; tx: string }) =>
    request<PreparedOnboarding>(`/tenants/${id}/submit`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  switchTenant: (id: string) =>
    request<{ activeTenant: string | null; roles: string[]; billingOnly?: boolean }>(
      "/session/tenant",
      { method: "POST", body: JSON.stringify({ id }) },
    ),
  reports: (tenantId: string) =>
    request<{ allowed: ReportType[] | "all" | "own" }>(`/tenants/${tenantId}/reports`),
  report: (tenantId: string, type: ReportType) =>
    request<Report>(`/tenants/${tenantId}/reports/${type}`),
  refreshReport: (tenantId: string, type: ReportType) =>
    request<{ updated: number }>(`/tenants/${tenantId}/reports/${type}/refresh`, {
      method: "POST",
    }),
  plans: () => request<Plan[]>("/plans"),
  createPlan: (body: {
    code: string;
    name: string;
    monthlyUsdCents?: number;
    bps?: number;
    volumeThresholdUsdCents?: number;
    custom?: boolean;
  }) => request<Plan>("/plans", { method: "POST", body: JSON.stringify(body) }),
  assignSubscription: (
    tenantId: string,
    body: { planCode?: string; planId?: string; periodStart?: string; periodEnd?: string },
  ) =>
    request<Subscription>(`/tenants/${tenantId}/subscription`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  billing: (tenantId: string) => request<BillingSummary>(`/tenants/${tenantId}/billing`),
  runDunning: () =>
    request<{ invoices: number; tenants: number }>("/billing/run-dunning", { method: "POST" }),
  verifyInvoice: (tenantId: string, invoiceId: string) =>
    request<{ received: string; expected: string | null; paid: boolean }>(
      `/tenants/${tenantId}/invoices/${invoiceId}/verify`,
      { method: "POST" },
    ),
  closePeriod: (
    tenantId: string,
    body: { twapUsdPerAda?: number; rateSource?: string; periodStart?: string; periodEnd?: string },
  ) =>
    request<{ usage: UsagePeriod | null; invoice: Invoice; created: boolean }>(
      `/tenants/${tenantId}/billing/close`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  directory: (tenantId: string) =>
    request<DirectoryPerson[]>(`/tenants/${tenantId}/directory`),
  createPerson: (
    tenantId: string,
    body: { displayName: string; roleHint?: string; addresses?: { address: string }[] },
  ) =>
    request<DirectoryPerson>(`/tenants/${tenantId}/directory`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  addAddress: (
    tenantId: string,
    personId: string,
    body: { address: string; label?: string; network?: string },
  ) =>
    request<DirectoryPerson>(`/tenants/${tenantId}/directory/${personId}/addresses`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updatePerson: (tenantId: string, personId: string, displayName: string) =>
    request<DirectoryPerson>(`/tenants/${tenantId}/directory/${personId}`, {
      method: "PATCH",
      body: JSON.stringify({ displayName }),
    }),
  roles: (tenantId: string) =>
    request<RoleAssignment[]>(`/tenants/${tenantId}/roles`),
  assignRole: (tenantId: string, keyHash: string, role: string) =>
    request<RoleAssignment & { created: boolean }>(`/tenants/${tenantId}/roles`, {
      method: "POST",
      body: JSON.stringify({ keyHash, role }),
    }),
  revokeRole: (tenantId: string, keyHash: string, role: string) =>
    request<{ keyHash: string; role: string; removed: boolean }>(
      `/tenants/${tenantId}/roles/${keyHash}/${role}`,
      { method: "DELETE" },
    ),
  proposals: (tenantId: string) =>
    request<Proposal[]>(`/tenants/${tenantId}/proposals`),
  createProposal: (
    tenantId: string,
    body: {
      kind: ProposalKind;
      description: string;
      unsignedTx: string;
      txHash: string;
      required: number;
      expiresAt: string;
      signers?: string[];
    },
  ) =>
    request<Proposal>(`/tenants/${tenantId}/proposals`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  proposal: (tenantId: string, id: string) =>
    request<Proposal>(`/tenants/${tenantId}/proposals/${id}`),
  signProposal: (tenantId: string, id: string, signedTx: string) =>
    request<Proposal & { submitted?: { txHash: string } | null; submitError?: string | null }>(
      `/tenants/${tenantId}/proposals/${id}/signatures`,
      {
        method: "POST",
        body: JSON.stringify({ signedTx }),
      },
    ),
  submitProposal: (tenantId: string, id: string) =>
    request<{ txHash: string }>(`/tenants/${tenantId}/proposals/${id}/submit`, {
      method: "POST",
    }),
  cancelProposal: (tenantId: string, id: string) =>
    request<{ ok: boolean }>(`/tenants/${tenantId}/proposals/${id}`, { method: "DELETE" }),
};
