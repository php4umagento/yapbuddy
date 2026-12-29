export type OutageIncident = { id: string; start: Date; end: Date; affected?: string[]; scope?: string };
export class IncidentConflictError extends Error {}
export { unavailable as creditOutage, unavailable as previewOutage } from "./stripe.js";
