// Shapes of the care-bff API (customer-care/care-bff/openapi.yaml). Only the fields the console reads.

/** A Customer 360 part that failed: care-bff puts {"error": "..."} in its slot. */
export interface SlotFailure {
  error: string;
  status?: number;
}

export type Slot<T> = T | SlotFailure;

export const isFailure = (slot: unknown): slot is SlotFailure =>
  !!slot && typeof slot === 'object' && !Array.isArray(slot) && typeof (slot as SlotFailure).error === 'string';

export interface Agent {
  userId: string;
  name: string;
  email: string;
  role: string;
}

export interface UiVersion {
  id: 'classic' | 'next';
  label: string;
  path: string;
  default?: boolean;
}

export interface Info {
  service: string;
  version: string;
  environment: string;
  uiVersions?: UiVersion[];
  nextPercent?: number;
  assignedUi?: string | null;
}

export interface CustomerSummary {
  userId: string;
  email: string;
  name?: string;
  role?: string;
  crmContactId?: string;
  createdAt?: string;
  matchedVin?: string;
}

export interface SearchResult {
  query: string;
  matchType: 'VIN' | 'EMAIL' | 'TEXT';
  customers: CustomerSummary[];
}

export interface Customer extends CustomerSummary {
  phone?: string;
}

export interface CrmContact {
  id: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  tier?: string;
  marketingOptIn?: boolean;
  lifetimeValueUsd?: number;
  createdAt?: string;
}

export interface CrmCase {
  caseNumber: string;
  subject: string;
  status: string;
  createdAt?: string;
  vin?: string;
}

export interface VehicleStatus {
  locked?: boolean;
  engineOn?: boolean;
  connectivity?: string;
  batteryPct?: number;
  fuelPct?: number;
  rangeMi?: number;
  odometerMi?: number;
  updatedAt?: string;
  doors?: Record<string, string>;
  charging?: { state?: string; active?: boolean; rateKw?: number } | null;
}

export interface ChargeSettings {
  acTargetPct: number;
  dcTargetPct: number;
  offPeakMode?: string;
  schedules?: unknown[];
}

export interface ServiceRequest {
  requestId: string;
  status: string;
  serviceCenterId: string;
  preferredDate: string;
  dmsAppointmentId?: string | null;
  channel?: string;
  createdAt?: string;
}

export interface Vehicle {
  vin: string;
  nickname?: string;
  model: string;
  trim?: string;
  year?: number;
  color?: string;
  powertrain: 'EV' | 'ICE' | string;
  status: Slot<VehicleStatus> | null;
  chargeSettings: Slot<ChargeSettings> | null;
  serviceRequests: Slot<ServiceRequest[]>;
  /** From battery-insights-service (in development). null for an ICE car. Absent from an older care-bff. */
  batteryInsights?: Slot<BatteryInsights> | null;
}

/** care-bff checked these values against the battery-insights contract (vehicle-data/contracts/battery-insights/). */
export interface BatteryInsights {
  status: 'READY' | 'COMPUTING';
  retryAfterS?: number | null;
  stateOfHealthPct?: number;
  fullChargeRangeMi?: number;
  rangeConfidence?: 'LOW' | 'MEDIUM' | 'HIGH';
  degradationPctPerYear?: number;
  computedAt?: string;
  modelVersion?: string | null;
  stale?: boolean;
}

export interface Alert {
  id: string;
  vin?: string;
  type: string;
  severity: string;
  title: string;
  body?: string;
  createdAt?: string;
  read?: boolean;
}

export interface ServiceCenter {
  id: string;
  name: string;
}

export interface Customer360 {
  userId: string;
  customer: Slot<Customer>;
  crmContact: Slot<CrmContact>;
  crmCases: Slot<CrmCase[]>;
  vehicles: Slot<Vehicle[]>;
  alerts: Slot<Alert[]>;
  serviceCenters: Slot<ServiceCenter[]>;
  partial: boolean;
}

export interface CaseNote {
  caseNumber?: string;
  error?: string;
}

export interface Command {
  commandId: string;
  type: string;
  status: string;
  reason?: string;
}
