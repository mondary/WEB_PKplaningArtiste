export type ShowEvent = {
  id: string;
  artistName: string;
  showName?: string;
  showDescription?: string;
  artistImageUrl?: string;
  showImageUrl?: string;
  artistUrl?: string;
  isUnavailable?: boolean;
  city: string;
  department: string;
  venue: string;
  startsAt: string;
  priceEur: number;
  ticketUrl: string;
};

export type PlannerFilters = {
  departments: string[];
  artistNames: string[];
  years: number[];
  budgetMax: number;
  maxEventsPerWeek: number;
  allowedWeekdays: number[];
};

export type PlannedShowEvent = ShowEvent & {
  score: number;
  scoreBreakdown: string[];
  weekKey: string;
  monthKey: string;
};

export type RejectedEvent = {
  event: ShowEvent;
  reason: string;
};

export type PlanResult = {
  allMatches: ShowEvent[];
  selectedEvents: PlannedShowEvent[];
  rejectedEvents: RejectedEvent[];
  totalCost: number;
};
