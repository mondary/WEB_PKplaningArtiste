import type { PlanResult, PlannedShowEvent, PlannerFilters, ShowEvent } from "@/lib/types";

function normalizeText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function startOfDay(date: Date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function getWeekKey(date: Date) {
  const tmp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((tmp.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${tmp.getUTCFullYear()}-S${String(weekNo).padStart(2, "0")}`;
}

function getMonthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function scoreEvent(event: ShowEvent, filters: PlannerFilters) {
  const breakdown: string[] = [];
  let score = 0;

  const artistIndex = filters.artistNames.findIndex((name) =>
    normalizeText(event.artistName).includes(normalizeText(name)),
  );
  if (artistIndex >= 0) {
    const artistBonus = Math.max(0, 60 - artistIndex * 10);
    score += artistBonus;
    breakdown.push(`priorité artiste +${artistBonus}`);
  }

  const deptBonus = filters.departments.includes(event.department) ? 18 : 0;
  score += deptBonus;
  if (deptBonus > 0) {
    breakdown.push(`département ciblé +${deptBonus}`);
  }

  const priceBonus = Math.max(0, 30 - event.priceEur / 2);
  score += priceBonus;
  breakdown.push(`prix +${priceBonus.toFixed(1)}`);

  const eventDate = new Date(event.startsAt);
  const daysAway = Math.max(0, (startOfDay(eventDate).getTime() - startOfDay(new Date()).getTime()) / 86400000);
  const proximityBonus = Math.max(0, 20 - daysAway / 7);
  score += proximityBonus;
  breakdown.push(`proximité calendrier +${proximityBonus.toFixed(1)}`);

  return { score, breakdown };
}

export function buildPlan(allEvents: ShowEvent[], filters: PlannerFilters): PlanResult {
  const now = new Date();
  const years = Array.isArray(filters.years) ? filters.years : [];
  const selectedYears = years.length > 0 ? new Set(years) : new Set([now.getFullYear(), now.getFullYear() + 1]);
  const normalizedArtists = filters.artistNames.map(normalizeText).filter(Boolean);
  const normalizedDepartments = filters.departments.map((dept) => dept.trim()).filter(Boolean);

  const matches = allEvents
    .filter((event) => {
      const date = new Date(event.startsAt);
      if (date < now) {
        return false;
      }

      if (!selectedYears.has(date.getFullYear())) {
        return false;
      }

      if (normalizedDepartments.length > 0 && !normalizedDepartments.includes(event.department)) {
        return false;
      }

      if (normalizedArtists.length > 0) {
        const eventArtist = normalizeText(event.artistName);
        const artistMatches = normalizedArtists.some((artist) => eventArtist.includes(artist));
        if (!artistMatches) {
          return false;
        }
      }

      if (filters.allowedWeekdays.length > 0) {
        const weekday = new Date(event.startsAt).getDay();
        if (!filters.allowedWeekdays.includes(weekday)) {
          return false;
        }
      }

      return true;
    })
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());

  const maxTicketPrice = Math.max(0, filters.budgetMax);
  const weekCounts = new Map<string, number>();
  const selectedDates = new Set<string>();
  const selectedEvents: PlannedShowEvent[] = [];
  const rejectedEvents: PlanResult["rejectedEvents"] = [];
  let totalCost = 0;

  const ranked = matches
    .map((event) => {
      const { score, breakdown } = scoreEvent(event, { ...filters, departments: normalizedDepartments, artistNames: filters.artistNames });
      return { event, score, breakdown };
    })
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return new Date(a.event.startsAt).getTime() - new Date(b.event.startsAt).getTime();
    });

  for (const item of ranked) {
    const date = new Date(item.event.startsAt);
    const dayKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    const weekKey = getWeekKey(date);
    const monthKey = getMonthKey(date);
    const currentWeekCount = weekCounts.get(weekKey) ?? 0;

    if (selectedDates.has(dayKey)) {
      rejectedEvents.push({ event: item.event, reason: "Conflit: un autre spectacle est déjà retenu ce jour-là." });
      continue;
    }

    if (filters.maxEventsPerWeek > 0 && currentWeekCount >= filters.maxEventsPerWeek) {
      rejectedEvents.push({ event: item.event, reason: "Limite hebdomadaire atteinte." });
      continue;
    }

    if (maxTicketPrice > 0 && item.event.priceEur > maxTicketPrice) {
      rejectedEvents.push({ event: item.event, reason: "Prix par place max dépassé." });
      continue;
    }

    selectedDates.add(dayKey);
    weekCounts.set(weekKey, currentWeekCount + 1);
    totalCost += item.event.priceEur;

    selectedEvents.push({
      ...item.event,
      score: Number(item.score.toFixed(1)),
      scoreBreakdown: item.breakdown,
      weekKey,
      monthKey,
    });
  }

  selectedEvents.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());

  return {
    allMatches: matches,
    selectedEvents,
    rejectedEvents,
    totalCost,
  };
}

export function parseDepartments(value: string) {
  return value
    .split(/[\s,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export function parseArtists(value: string) {
  return value
    .split(/[\n,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}
