"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MOCK_SHOW_EVENTS } from "@/lib/mock-data";
import { buildPlan, parseArtists, parseDepartments } from "@/lib/planner";
import { cn } from "@/lib/cn";
import type { PlanResult, ShowEvent } from "@/lib/types";

type ArtistGroup = {
  artistName: string;
  artistImageUrl?: string;
  artistUrl?: string;
  events: ShowEvent[];
  selectedIds: Set<string>;
};

type CalendarMonth = {
  year: number;
  monthIndex: number;
};

type MainSurfaceView = "agenda" | "list";

type PersistedFilters = Partial<{
  departmentsInput: string;
  artistsInput: string;
  years: number[];
  budgetMax: number;
  allowedWeekdays: number[];
}>;

const WEEKDAY_OPTIONS = [
  { id: 1, label: "Lun" },
  { id: 2, label: "Mar" },
  { id: 3, label: "Mer" },
  { id: 4, label: "Jeu" },
  { id: 5, label: "Ven" },
  { id: 6, label: "Sam" },
  { id: 0, label: "Dim" },
];

const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
  weekday: "short",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const shortDateFormatter = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "short",
});

const monthFormatter = new Intl.DateTimeFormat("fr-FR", {
  month: "short",
});

const euroFormatter = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

const STORAGE_KEYS = {
  events: "planning-artiste:mvp-events",
  filters: "planning-artiste:mvp-filters",
  ticketmasterApiKey: "planning-artiste:ticketmaster-api-key",
  selectedArtistMonthCells: "planning-artiste:selected-artist-month-cells",
} as const;

function normalizeText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim();
}

function toDayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function eventAnchorId(eventId: string) {
  return `event-row-${eventId}`;
}

function artistMonthCellKey(artistName: string, year: number, monthIndex: number) {
  return `${normalizeText(artistName)}::${year}-${monthIndex}`;
}

function hasManualSelectedMonthForArtist(selectedKeys: Set<string>, artistName: string) {
  const prefix = `${normalizeText(artistName)}::`;
  for (const key of selectedKeys) {
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

function isEventInManualSelectedMonth(event: ShowEvent, selectedKeys: Set<string>) {
  const date = new Date(event.startsAt);
  return selectedKeys.has(artistMonthCellKey(event.artistName, date.getFullYear(), date.getMonth()));
}

function getInitials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function isTicketmasterArtistPageUrl(url: string | undefined): url is string {
  return typeof url === "string" && /ticketmaster\.fr\/(?:fr(?:-[a-z]{2})?\/)?(?:artiste|artist)\//i.test(url);
}

function getWeekdayMonFirst(date: Date) {
  const day = date.getDay();
  return day === 0 ? 6 : day - 1;
}

function getMonthDays(year: number, monthIndex: number) {
  const first = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const leading = getWeekdayMonFirst(first);
  const cells: Array<number | null> = [];

  for (let i = 0; i < leading; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(day);
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  return cells;
}

function buildYearMonths(anchorYear: number): CalendarMonth[] {
  return Array.from({ length: 12 }, (_, monthIndex) => ({ year: anchorYear, monthIndex }));
}

function getAnchorYear(plan: PlanResult) {
  if (plan.allMatches.length > 0) {
    return new Date(plan.allMatches[0].startsAt).getFullYear();
  }
  return new Date().getFullYear();
}

function groupMatchesByArtist(allMatches: ShowEvent[], selectedEvents: PlanResult["selectedEvents"], artistInputs: string[]) {
  const selectedByArtist = new Map<string, Set<string>>();
  for (const event of selectedEvents) {
    const key = normalizeText(event.artistName);
    const set = selectedByArtist.get(key) ?? new Set<string>();
    set.add(event.id);
    selectedByArtist.set(key, set);
  }

  const grouped = new Map<string, ArtistGroup>();

  for (const name of artistInputs) {
    const key = normalizeText(name);
    if (!key || grouped.has(key)) continue;
    grouped.set(key, {
      artistName: name,
      artistImageUrl: undefined,
      artistUrl: undefined,
      events: [],
      selectedIds: selectedByArtist.get(key) ?? new Set<string>(),
    });
  }

  for (const event of allMatches) {
    const key = normalizeText(event.artistName);
    const existing = grouped.get(key);
    if (existing) {
      if (!existing.artistImageUrl && event.artistImageUrl) {
        existing.artistImageUrl = event.artistImageUrl;
      }
      if (!existing.artistUrl && event.artistUrl) {
        existing.artistUrl = event.artistUrl;
      }
      existing.events.push(event);
      continue;
    }
    grouped.set(key, {
      artistName: event.artistName,
      artistImageUrl: event.artistImageUrl,
      artistUrl: event.artistUrl,
      events: [event],
      selectedIds: selectedByArtist.get(key) ?? new Set<string>(),
    });
  }

  for (const group of grouped.values()) {
    group.events.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
  }

  return Array.from(grouped.values()).sort((a, b) => {
    const aHas = a.events.length > 0 ? 0 : 1;
    const bHas = b.events.length > 0 ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    return a.artistName.localeCompare(b.artistName, "fr");
  });
}

function buildDayMaps(plan: PlanResult) {
  const matchCountByDay = new Map<string, number>();
  const selectedCountByDay = new Map<string, number>();

  for (const event of plan.allMatches) {
    const key = toDayKey(new Date(event.startsAt));
    matchCountByDay.set(key, (matchCountByDay.get(key) ?? 0) + 1);
  }

  for (const event of plan.selectedEvents) {
    const key = toDayKey(new Date(event.startsAt));
    selectedCountByDay.set(key, (selectedCountByDay.get(key) ?? 0) + 1);
  }

  return { matchCountByDay, selectedCountByDay };
}

function ArtistAvatar({
  name,
  imageUrl,
  className,
  initialsClassName,
}: {
  name: string;
  imageUrl?: string;
  className?: string;
  initialsClassName?: string;
}) {
  const [hasImageError, setHasImageError] = useState(false);
  useEffect(() => {
    setHasImageError(false);
  }, [imageUrl]);
  const showImage = Boolean(imageUrl) && !hasImageError;

  return (
    <div className={cn("relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted/40", className)}>
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt={`Photo de ${name}`}
          loading="lazy"
          className="size-full object-cover"
          onError={() => setHasImageError(true)}
        />
      ) : (
        <span className={cn("text-[10px] font-semibold text-muted-foreground", initialsClassName)} aria-hidden="true">
          {getInitials(name) || "?"}
        </span>
      )}
    </div>
  );
}

function MiniCalendarMonth({
  year,
  monthIndex,
  matchCountByDay,
  selectedCountByDay,
  isActive,
  onClick,
}: {
  year: number;
  monthIndex: number;
  matchCountByDay: Map<string, number>;
  selectedCountByDay: Map<string, number>;
  isActive?: boolean;
  onClick?: () => void;
}) {
  const cells = getMonthDays(year, monthIndex);
  const monthDate = new Date(year, monthIndex, 1);
  const monthEvents = Array.from(matchCountByDay.entries()).filter(([key]) => {
    const [y, m] = key.split("-");
    return Number(y) === year && Number(m) === monthIndex + 1;
  }).length;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isActive}
      className={cn(
        "w-full rounded-lg border bg-card p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isActive && "border-primary bg-primary/10",
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className={cn("text-[11px] font-semibold capitalize text-foreground", isActive && "text-primary")}>
          {monthFormatter.format(monthDate)}
        </p>
        <span className={cn("text-[10px] tabular-nums text-muted-foreground", isActive && "text-primary")}>{monthEvents}</span>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-[9px] text-muted-foreground">
        {["L", "M", "M", "J", "V", "S", "D"].map((d, idx) => (
          <span key={`${d}-${idx}`} className="text-center">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, idx) => {
          if (day == null) {
            return <span key={`empty-${idx}`} className="block size-4 rounded" aria-hidden="true" />;
          }

          const date = new Date(year, monthIndex, day);
          const dayKey = toDayKey(date);
          const matches = matchCountByDay.get(dayKey) ?? 0;
          const selected = selectedCountByDay.get(dayKey) ?? 0;
          const hasEvent = matches > 0;

          return (
            <span
              key={dayKey}
              className={cn(
                "relative flex size-4 items-center justify-center rounded text-[9px] tabular-nums",
                !hasEvent && "text-muted-foreground/70",
                hasEvent && "bg-accent text-accent-foreground",
                selected > 0 && "bg-foreground text-background",
                isActive && !hasEvent && "text-primary/80",
              )}
              title={
                hasEvent
                  ? `${day}/${monthIndex + 1}/${year} · ${matches} date(s) dispo · ${selected} retenue(s)`
                  : `${day}/${monthIndex + 1}/${year}`
              }
            >
              {day}
            </span>
          );
        })}
      </div>
    </button>
  );
}

function AnnualArtistAgendaMatrix({
  artistGroups,
  anchorYear,
  onJumpToEvent,
  activeArtistKey,
  selectedArtistMonthCellKeys,
  onToggleArtistMonthCell,
}: {
  artistGroups: ArtistGroup[];
  anchorYear: number;
  onJumpToEvent: (eventId: string, artistName: string) => void;
  activeArtistKey: string | null;
  selectedArtistMonthCellKeys: Set<string>;
  onToggleArtistMonthCell: (cellKey: string) => void;
}) {
  const monthCells = Array.from({ length: 12 }, (_, monthIndex) => monthIndex);

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[1180px] rounded-xl border bg-card">
        <div className="grid grid-cols-[220px_repeat(12,minmax(70px,1fr))] border-b bg-muted/30">
          <div className="px-3 py-2 text-xs font-semibold text-foreground">Artiste</div>
          {monthCells.map((monthIndex) => (
            <div key={`header-${monthIndex}`} className="border-l px-2 py-2 text-center text-xs font-medium capitalize text-muted-foreground">
              {monthFormatter.format(new Date(anchorYear, monthIndex, 1))}
            </div>
          ))}
        </div>

        <div className="divide-y">
          {artistGroups.map((group) => {
            const buckets: ShowEvent[][] = Array.from({ length: 12 }, () => []);
            for (const event of group.events) {
              const eventDate = new Date(event.startsAt);
              if (eventDate.getFullYear() !== anchorYear) continue;
              buckets[eventDate.getMonth()].push(event);
            }

            const totalInYear = buckets.reduce((sum, events) => sum + events.length, 0);
            const selectedInYear = group.events.filter((event) => {
              const eventDate = new Date(event.startsAt);
              return eventDate.getFullYear() === anchorYear && group.selectedIds.has(event.id);
            }).length;
            const rowPrimaryEvent = group.events.find((event) => new Date(event.startsAt).getFullYear() === anchorYear) ?? group.events[0];

            return (
              <div
                key={`row-${group.artistName}`}
                className={cn(
                  "grid grid-cols-[220px_repeat(12,minmax(70px,1fr))]",
                  activeArtistKey && activeArtistKey === normalizeText(group.artistName) && "bg-accent/20",
                )}
              >
                <div className="px-3 py-2">
                  <div className="flex items-center gap-2">
                    {group.artistUrl ? (
                      <a
                        href={group.artistUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={`Ouvrir la page artiste: ${group.artistName}`}
                      >
                        <ArtistAvatar
                          name={group.artistName}
                          imageUrl={rowPrimaryEvent?.showImageUrl ?? group.artistImageUrl}
                          className="size-10"
                        />
                      </a>
                    ) : (
                      <ArtistAvatar
                        name={group.artistName}
                        imageUrl={rowPrimaryEvent?.showImageUrl ?? group.artistImageUrl}
                        className="size-10"
                      />
                    )}
                    <div className="min-w-0">
                      {rowPrimaryEvent?.ticketUrl ? (
                        <a
                          href={rowPrimaryEvent.ticketUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="block truncate text-xs font-semibold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          title={`Ouvrir le spectacle: ${group.artistName}`}
                        >
                          {group.artistName}
                        </a>
                      ) : (
                        <p className="truncate text-xs font-semibold">{group.artistName}</p>
                      )}
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {totalInYear} date(s) · {selectedInYear} retenue(s)
                      </p>
                    </div>
                  </div>
                </div>

                {buckets.map((events, monthIndex) => {
                  const cellKey = artistMonthCellKey(group.artistName, anchorYear, monthIndex);
                  const isActiveCell = selectedArtistMonthCellKeys.has(cellKey);

                  return (
                  <div
                    key={`${group.artistName}-${monthIndex}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isActiveCell}
                    onClick={() => onToggleArtistMonthCell(cellKey)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onToggleArtistMonthCell(cellKey);
                      }
                    }}
                    className={cn(
                      "min-h-14 border-l px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      isActiveCell && "bg-blue-700/20 ring-1 ring-inset ring-blue-700/40",
                    )}
                  >
                    {events.length === 0 ? (
                      <div className={cn("flex h-full items-center justify-center text-[10px] text-muted-foreground", isActiveCell && "text-blue-700")}>·</div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {events.map((event) => {
                          const eventDate = new Date(event.startsAt);
                          const selected = group.selectedIds.has(event.id);
                          const dayLabel = String(eventDate.getDate()).padStart(2, "0");
                          return (
                            <a
                              key={event.id}
                              href={event.ticketUrl}
                              target="_blank"
                              rel="noreferrer"
                              className={cn(
                                "inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[10px] font-medium tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                selected ? "bg-foreground text-background" : "bg-accent text-accent-foreground",
                              )}
                              title={`Ouvrir le spectacle · ${group.artistName} · ${dateFormatter.format(eventDate)} · ${event.city} (${event.department})`}
                              aria-label={`Ouvrir le spectacle de ${group.artistName}, ${dateFormatter.format(eventDate)}, ${event.city} (${event.department})`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToEvent(event.id, group.artistName);
                              }}
                            >
                              {dayLabel}
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )})}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function SectionHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        {subtitle ? <p className="mt-1 text-sm text-muted-foreground text-pretty">{subtitle}</p> : null}
      </div>
    </div>
  );
}

function AvailableDatesListView({
  filteredArtistGroups,
  focusedEventId,
}: {
  filteredArtistGroups: ArtistGroup[];
  focusedEventId: string | null;
}) {
  return (
    <>
      {filteredArtistGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          Aucun résultat dans la liste avec les filtres d'affichage actifs.
        </div>
      ) : (
        <div className="space-y-4">
          {filteredArtistGroups.map((group) => {
            const selectedCount = group.events.filter((event) => group.selectedIds.has(event.id)).length;
            return (
              <section key={group.artistName} className="rounded-xl border">
                <div className="flex flex-col gap-2 border-b bg-muted/25 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <ArtistAvatar name={group.artistName} imageUrl={group.artistImageUrl} className="size-10" />
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold">{group.artistName}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {group.events.length} date(s) disponible(s) · {selectedCount} retenue(s)
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge className="bg-secondary text-secondary-foreground tabular-nums">{group.events.length}</Badge>
                    <Badge className="tabular-nums">{selectedCount}</Badge>
                  </div>
                </div>
                <div className="p-3">
                  <div className="space-y-2">
                    {group.events.map((event) => {
                      const selected = group.selectedIds.has(event.id);
                      return (
                        <div
                          id={eventAnchorId(event.id)}
                          key={event.id}
                          tabIndex={-1}
                          className={cn(
                            "grid gap-2 rounded-lg border p-3 sm:grid-cols-[110px_minmax(0,1fr)_auto] sm:items-center",
                            selected ? "border-primary/40 bg-accent/25" : "bg-card",
                            focusedEventId === event.id && "ring-2 ring-ring ring-offset-2",
                          )}
                        >
                          <div className="rounded-md border bg-card px-2 py-2 text-center">
                            <p className="text-xs font-medium capitalize">{shortDateFormatter.format(new Date(event.startsAt))}</p>
                            <p className="mt-1 text-[11px] text-muted-foreground">{dateFormatter.format(new Date(event.startsAt)).split(",")[0]}</p>
                          </div>
                          <div className="min-w-0">
                            <div className="mb-2 flex items-center gap-2">
                              <ArtistAvatar
                                name={group.artistName}
                                imageUrl={event.showImageUrl ?? group.artistImageUrl}
                                className="size-7 rounded-full"
                              />
                              <a
                                href={event.ticketUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="truncate text-xs font-medium text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                title={`Ouvrir le spectacle: ${group.artistName}`}
                              >
                                {group.artistName}
                              </a>
                            </div>
                            <a
                              href={event.ticketUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="block truncate text-sm font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              title={`Ouvrir la page du spectacle: ${event.venue}`}
                            >
                              {event.venue}
                            </a>
                            <p className="mt-1 text-sm text-muted-foreground text-pretty">
                              {event.city} ({event.department}) · {dateFormatter.format(new Date(event.startsAt))}
                            </p>
                          </div>
                          <div className="flex flex-col gap-2 sm:min-w-36">
                            <Badge className="justify-center bg-secondary text-secondary-foreground tabular-nums">
                              {euroFormatter.format(event.priceEur)}
                            </Badge>
                            {selected ? (
                              <Badge className="justify-center">Retenu</Badge>
                            ) : (
                              <Badge className="justify-center bg-card text-muted-foreground">Disponible</Badge>
                            )}
                            <a
                              href={event.ticketUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-9 items-center justify-center rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              Ouvrir
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

export function ArtistPlannerApp() {
  const currentYear = new Date().getFullYear();
  const yearChoices = [currentYear, currentYear + 1];
  const [departmentsInput, setDepartmentsInput] = useState("75, 92");
  const [artistsInput, setArtistsInput] = useState("Fary\nHaroun\nNora Hamzawi");
  const [selectedYears, setSelectedYears] = useState<number[]>(yearChoices);
  const [budgetMax, setBudgetMax] = useState(150);
  const [maxEventsPerWeek] = useState(2);
  const [allowedWeekdays, setAllowedWeekdays] = useState<number[]>([4, 5, 6]);
  const [eventsCatalog, setEventsCatalog] = useState<ShowEvent[]>(MOCK_SHOW_EVENTS);
  const [ticketmasterApiKey, setTicketmasterApiKey] = useState("");
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [isFetchingWeb, setIsFetchingWeb] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isDriverDrawerOpen, setIsDriverDrawerOpen] = useState(false);
  const [showArtistsWithoutDatesInAgenda, setShowArtistsWithoutDatesInAgenda] = useState(false);
  const [activeAgendaMonthKey, setActiveAgendaMonthKey] = useState<string | null>(null);
  const [selectedArtistMonthCellKeys, setSelectedArtistMonthCellKeys] = useState<Set<string>>(() => new Set());
  const [mainSurfaceView, setMainSurfaceView] = useState<MainSurfaceView>("agenda");
  const [activeArtistFilter, setActiveArtistFilter] = useState<string | null>(null);
  const [showOnlySelectedDates, setShowOnlySelectedDates] = useState(false);
  const [focusedEventId, setFocusedEventId] = useState<string | null>(null);
  function stripAutoSelections(nextPlan: PlanResult): PlanResult {
    return {
      ...nextPlan,
      selectedEvents: [],
      totalCost: 0,
    };
  }
  const [plan, setPlan] = useState<PlanResult>(() =>
    stripAutoSelections(
      buildPlan(MOCK_SHOW_EVENTS, {
        departments: ["75", "92"],
        artistNames: ["Fary", "Haroun", "Nora Hamzawi"],
        years: yearChoices,
        budgetMax: 150,
        maxEventsPerWeek: 2,
        allowedWeekdays: [4, 5, 6],
      }),
    ),
  );

  const parsedDepartments = parseDepartments(departmentsInput);
  const parsedArtists = parseArtists(artistsInput);
  const artistGroups = groupMatchesByArtist(plan.allMatches, plan.selectedEvents, parsedArtists);
  const filteredArtistGroups = artistGroups
    .map((group) => ({
      ...group,
      events: showOnlySelectedDates
        ? group.events.filter(
            (event) => group.selectedIds.has(event.id) || isEventInManualSelectedMonth(event, selectedArtistMonthCellKeys),
          )
        : group.events,
    }))
    .filter((group) => {
      if (activeArtistFilter && normalizeText(group.artistName) !== activeArtistFilter) {
        return false;
      }
      if (showOnlySelectedDates) {
        return group.events.length > 0 || hasManualSelectedMonthForArtist(selectedArtistMonthCellKeys, group.artistName);
      }
      return true;
    });
  const anchorYear = getAnchorYear(plan);
  const yearMonths = buildYearMonths(anchorYear);
  const { matchCountByDay, selectedCountByDay } = buildDayMaps(plan);
  const artistsFoundCount = artistGroups.filter((group) => group.events.length > 0).length;
  const surfaceArtistGroups = showArtistsWithoutDatesInAgenda
    ? filteredArtistGroups
    : filteredArtistGroups.filter(
        (group) => group.events.length > 0 || hasManualSelectedMonthForArtist(selectedArtistMonthCellKeys, group.artistName),
      );
  const artistImageByInput = new Map<string, string>();
  const artistPageUrlByInput = new Map<string, string>();

  for (const artist of parsedArtists) {
    const normalizedInput = normalizeText(artist);
    if (!normalizedInput) continue;

    const exact = eventsCatalog.find(
      (event) => normalizeText(event.artistName) === normalizedInput && (event.artistImageUrl || event.artistUrl),
    );
    if (exact) {
      if (exact.artistImageUrl) artistImageByInput.set(artist, exact.artistImageUrl);
      if (isTicketmasterArtistPageUrl(exact.artistUrl)) artistPageUrlByInput.set(artist, exact.artistUrl);
      if (exact.artistImageUrl || exact.artistUrl) continue;
    }

    const fuzzy = eventsCatalog.find((event) => {
      const normalizedEventArtist = normalizeText(event.artistName);
      if (!event.artistImageUrl && !event.artistUrl) return false;
      return normalizedEventArtist.includes(normalizedInput) || normalizedInput.includes(normalizedEventArtist);
    });
    if (fuzzy) {
      if (fuzzy.artistImageUrl) artistImageByInput.set(artist, fuzzy.artistImageUrl);
      if (isTicketmasterArtistPageUrl(fuzzy.artistUrl)) artistPageUrlByInput.set(artist, fuzzy.artistUrl);
    }
  }

  function runPlanner(events: ShowEvent[]) {
    return stripAutoSelections(
      buildPlan(events, {
        departments: parseDepartments(departmentsInput),
        artistNames: parseArtists(artistsInput),
        years: selectedYears,
        budgetMax,
        maxEventsPerWeek,
        allowedWeekdays,
      }),
    );
  }

  useEffect(() => {
    try {
      const storedEvents = window.localStorage.getItem(STORAGE_KEYS.events);
      const storedFilters = window.localStorage.getItem(STORAGE_KEYS.filters);
      const storedApiKey = window.localStorage.getItem(STORAGE_KEYS.ticketmasterApiKey);
      const storedSelectedArtistMonthCells = window.localStorage.getItem(STORAGE_KEYS.selectedArtistMonthCells);

      const nextEvents = storedEvents ? (JSON.parse(storedEvents) as ShowEvent[]) : MOCK_SHOW_EVENTS;
      let nextDepartments = departmentsInput;
      let nextArtists = artistsInput;
      let nextYears = selectedYears;
      let nextBudgetMax = budgetMax;
      let nextAllowedWeekdays = allowedWeekdays;

      if (storedFilters) {
        const parsed = JSON.parse(storedFilters) as PersistedFilters;

        if (typeof parsed.departmentsInput === "string") nextDepartments = parsed.departmentsInput;
        if (typeof parsed.artistsInput === "string") nextArtists = parsed.artistsInput;
        if (Array.isArray(parsed.years)) {
          const parsedYears = parsed.years.filter((v) => typeof v === "number");
          if (parsedYears.length > 0) nextYears = parsedYears;
        }
        if (typeof parsed.budgetMax === "number") nextBudgetMax = parsed.budgetMax;
        if (Array.isArray(parsed.allowedWeekdays)) {
          nextAllowedWeekdays = parsed.allowedWeekdays.filter((v) => typeof v === "number");
        }
      }

      setEventsCatalog(Array.isArray(nextEvents) && nextEvents.length > 0 ? nextEvents : MOCK_SHOW_EVENTS);
      setTicketmasterApiKey(storedApiKey ?? "");
      setDepartmentsInput(nextDepartments);
      setArtistsInput(nextArtists);
      setSelectedYears(nextYears);
      setBudgetMax(Math.max(0, nextBudgetMax));
      setAllowedWeekdays(nextAllowedWeekdays.length > 0 ? nextAllowedWeekdays : []);
      if (storedSelectedArtistMonthCells) {
        try {
          const parsed = JSON.parse(storedSelectedArtistMonthCells) as unknown;
          if (Array.isArray(parsed)) {
            setSelectedArtistMonthCellKeys(
              new Set(parsed.filter((value): value is string => typeof value === "string" && value.length > 0)),
            );
          }
        } catch {
          setSelectedArtistMonthCellKeys(new Set());
        }
      }

      setPlan(
        stripAutoSelections(
          buildPlan(Array.isArray(nextEvents) && nextEvents.length > 0 ? nextEvents : MOCK_SHOW_EVENTS, {
            departments: parseDepartments(nextDepartments),
            artistNames: parseArtists(nextArtists),
            years: nextYears,
            budgetMax: Math.max(0, nextBudgetMax),
            maxEventsPerWeek,
            allowedWeekdays: nextAllowedWeekdays.length > 0 ? nextAllowedWeekdays : [],
          }),
        ),
      );
    } catch {
      setImportMessage("Impossible de charger les données locales, utilisation des données de démonstration.");
    } finally {
      setIsHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!isHydrated) return;

    window.localStorage.setItem(STORAGE_KEYS.events, JSON.stringify(eventsCatalog));
  }, [eventsCatalog, isHydrated]);

  useEffect(() => {
    if (!isHydrated) return;

    window.localStorage.setItem(STORAGE_KEYS.ticketmasterApiKey, ticketmasterApiKey);
  }, [isHydrated, ticketmasterApiKey]);

  useEffect(() => {
    if (!isHydrated) return;

    window.localStorage.setItem(
      STORAGE_KEYS.selectedArtistMonthCells,
      JSON.stringify(Array.from(selectedArtistMonthCellKeys)),
    );
  }, [isHydrated, selectedArtistMonthCellKeys]);

  useEffect(() => {
    if (!isHydrated) return;

    window.localStorage.setItem(
      STORAGE_KEYS.filters,
      JSON.stringify({
        departmentsInput,
        artistsInput,
        years: selectedYears,
        budgetMax,
        allowedWeekdays,
      }),
    );
  }, [allowedWeekdays, artistsInput, budgetMax, departmentsInput, isHydrated, selectedYears]);

  function toggleWeekday(id: number) {
    setAllowedWeekdays((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id].sort((a, b) => a - b),
    );
  }

  function toggleYear(year: number) {
    setSelectedYears((current) => {
      const exists = current.includes(year);
      if (exists) {
        if (current.length === 1) return current;
        return current.filter((value) => value !== year);
      }
      return [...current, year].sort((a, b) => a - b);
    });
  }

  async function handleGenerate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await fetchFromWeb();
  }

  function jumpToEvent(eventId: string, artistName: string) {
    void artistName;
    setActiveArtistFilter(null);
    setFocusedEventId(eventId);

    window.setTimeout(() => {
      const target = document.getElementById(eventAnchorId(eventId));
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true });
      }
    }, 0);
  }

  function replaceEventsAndReplan(nextEvents: ShowEvent[], message?: string) {
    setEventsCatalog(nextEvents);
    setPlan(runPlanner(nextEvents));
    setFocusedEventId(null);
    setActiveArtistFilter(null);
    setShowOnlySelectedDates(false);
    setImportMessage(message ?? null);
  }

  async function fetchFromWeb() {
    if (isFetchingWeb) return;
    setIsFetchingWeb(true);
    setImportMessage("Collecte en cours depuis le web (Ticketmaster)…");

    try {
      const response = await fetch("/api/fetch-shows", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          artistNames: parseArtists(artistsInput),
          departments: parseDepartments(departmentsInput),
          years: selectedYears,
          apiKey: ticketmasterApiKey,
        }),
      });

      const payload = (await response.json()) as { error?: string; count?: number; events?: ShowEvent[]; source?: string };
      if (!response.ok) {
        throw new Error(payload.error || `Erreur HTTP ${response.status}`);
      }

      const events = Array.isArray(payload.events) ? payload.events : [];
      replaceEventsAndReplan(
        events,
        `${events.length} date(s) récupérée(s) depuis ${payload.source ?? "le web"}${events.length === 0 ? ". Vérifie les artistes, départements ou la clé API." : "."}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erreur inconnue lors de la collecte web.";
      setImportMessage(`Collecte web échouée: ${message}`);
    } finally {
      setIsFetchingWeb(false);
    }
  }

  return (
    <main className="min-h-dvh bg-background">
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
        <div className="mb-4 rounded-2xl border bg-card p-4 shadow-soft sm:p-5">
          <h1 className="mb-4 text-2xl font-semibold leading-tight text-balance sm:text-3xl">
            Planificateur de sorties humour par départements
          </h1>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Artistes (tournée / total)</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {artistsFoundCount} / {parsedArtists.length}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Dates (dispo / retenues)</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">
                  {plan.allMatches.length} / {plan.selectedEvents.length}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Prix max / place</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{budgetMax > 0 ? euroFormatter.format(budgetMax) : "Illimité"}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Coût total retenu</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{euroFormatter.format(plan.totalCost)}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsDriverDrawerOpen(true)}
                className="rounded-lg border border-primary bg-primary p-3 text-left text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:col-span-2 lg:col-span-1"
              >
                <p className="text-xl font-semibold">Options</p>
              </button>
          </div>
        </div>

        <Card className="overflow-hidden">
          <CardHeader className="border-b bg-muted/20">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">
                  {mainSurfaceView === "agenda" ? `Agenda annuel ${anchorYear}` : "Dates disponibles (liste)"}
                </CardTitle>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Vue principale" className="inline-flex rounded-full border bg-card p-1">
                  <button
                    type="button"
                    aria-pressed={mainSurfaceView === "list"}
                    onClick={() => setMainSurfaceView("list")}
                    className={cn(
                      "rounded-full px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mainSurfaceView === "list" ? "bg-foreground text-background" : "text-muted-foreground",
                    )}
                  >
                    LISTE
                  </button>
                  <button
                    type="button"
                    aria-pressed={mainSurfaceView === "agenda"}
                    onClick={() => setMainSurfaceView("agenda")}
                    className={cn(
                      "rounded-full px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mainSurfaceView === "agenda" ? "bg-foreground text-background" : "text-muted-foreground",
                    )}
                  >
                    AGENDA
                  </button>
                </div>
                <div
                  role="group"
                  aria-label="Affichage des humoristes"
                  className="inline-flex rounded-full border bg-card p-1"
                >
                  <button
                    type="button"
                    aria-pressed={!showArtistsWithoutDatesInAgenda}
                    onClick={() => setShowArtistsWithoutDatesInAgenda(false)}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      !showArtistsWithoutDatesInAgenda ? "bg-foreground text-background" : "text-muted-foreground",
                    )}
                    title="Afficher uniquement les humoristes avec des dates"
                  >
                    <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="16" rx="2" />
                      <path d="M16 3v4M8 3v4M3 10h18" />
                    </svg>
                    <span>Avec date</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={showArtistsWithoutDatesInAgenda}
                    onClick={() => setShowArtistsWithoutDatesInAgenda(true)}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      showArtistsWithoutDatesInAgenda ? "bg-accent text-accent-foreground" : "text-muted-foreground",
                    )}
                    title="Inclure aussi les humoristes sans date"
                  >
                    <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                      <circle cx="8.5" cy="7" r="4" />
                      <path d="M20 8v6M17 11h6" />
                    </svg>
                    <span>Avec + sans</span>
                  </button>
                </div>
                <div
                  role="group"
                  aria-label="Filtrage des dates"
                  className="inline-flex rounded-full border bg-card p-1"
                >
                  <button
                    type="button"
                    aria-pressed={!showOnlySelectedDates}
                    onClick={() => {
                      setActiveArtistFilter(null);
                      setShowOnlySelectedDates(false);
                    }}
                    className={cn(
                      "rounded-full px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      !showOnlySelectedDates ? "bg-foreground text-background" : "text-muted-foreground",
                    )}
                  >
                    Tous les artistes
                  </button>
                  <button
                    type="button"
                    aria-pressed={showOnlySelectedDates}
                    onClick={() => {
                      setActiveArtistFilter(null);
                      setShowOnlySelectedDates(true);
                    }}
                    className={cn(
                      "rounded-full px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      showOnlySelectedDates ? "bg-accent text-accent-foreground" : "text-muted-foreground",
                    )}
                  >
                    Retenues seulement
                  </button>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {mainSurfaceView === "agenda" ? (
              <>
                <div className="grid gap-3 lg:grid-cols-12">
                  {yearMonths.map((month) => (
                    <div key={`mini-${month.year}-${month.monthIndex}`} className="lg:col-span-1">
                      <MiniCalendarMonth
                        year={month.year}
                        monthIndex={month.monthIndex}
                        matchCountByDay={matchCountByDay}
                        selectedCountByDay={selectedCountByDay}
                        isActive={activeAgendaMonthKey === `${month.year}-${month.monthIndex}`}
                        onClick={() =>
                          setActiveAgendaMonthKey((current) =>
                            current === `${month.year}-${month.monthIndex}` ? null : `${month.year}-${month.monthIndex}`,
                          )
                        }
                      />
                    </div>
                  ))}
                </div>

                <div className="mt-4 h-[calc(100dvh-23rem)] min-h-[320px] overflow-auto rounded-xl border bg-muted/10 p-2">
                  {surfaceArtistGroups.length === 0 ? (
                    <div className="flex h-full items-center justify-center rounded-lg border border-dashed bg-card text-sm text-muted-foreground">
                      Aucun humoriste à afficher dans l’agenda avec ce réglage.
                    </div>
                  ) : (
                    <AnnualArtistAgendaMatrix
                      artistGroups={surfaceArtistGroups}
                      anchorYear={anchorYear}
                      onJumpToEvent={jumpToEvent}
                      activeArtistKey={activeArtistFilter}
                      selectedArtistMonthCellKeys={selectedArtistMonthCellKeys}
                      onToggleArtistMonthCell={(cellKey) =>
                        setSelectedArtistMonthCellKeys((current) => {
                          const next = new Set(current);
                          if (next.has(cellKey)) {
                            next.delete(cellKey);
                          } else {
                            next.add(cellKey);
                          }
                          return next;
                        })
                      }
                    />
                  )}
                </div>
              </>
            ) : (
              <div className="h-[calc(100dvh-15rem)] min-h-[420px] overflow-auto rounded-xl border bg-muted/10 p-3">
                <AvailableDatesListView
                  filteredArtistGroups={surfaceArtistGroups}
                  focusedEventId={focusedEventId}
                />
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {isDriverDrawerOpen ? (
        <div className="fixed inset-0 z-40">
          <button
            type="button"
            aria-label="Fermer les options"
            onClick={() => setIsDriverDrawerOpen(false)}
            className="absolute inset-0 bg-background/45 backdrop-blur-sm"
          />

          <div className="absolute inset-y-0 right-0 flex items-center p-3 sm:p-5">
            <div className="relative flex h-[90dvh] w-[92vw] min-w-0 flex-col overflow-hidden rounded-2xl border bg-background shadow-soft sm:w-[70vw]">
              <div className="flex h-full min-h-0 flex-col p-4 sm:p-5">
                <div className="mb-4 flex items-center justify-between rounded-2xl border bg-card p-4 shadow-soft">
                  <div>
                    <p className="text-sm font-semibold">Options</p>
                    <p className="text-xs text-muted-foreground">Écran secondaire de réglages et de contrôle du planning.</p>
                  </div>
                  <Button variant="outline" className="h-10" onClick={() => setIsDriverDrawerOpen(false)}>
                    Fermer
                  </Button>
                </div>

                <div className="min-h-0 flex-1 overflow-auto">
                  <div className="grid gap-5">
              <section>
                <Card>
                  <CardHeader className="border-b bg-muted/30">
                    <CardTitle className="text-base">Paramètres</CardTitle>
                  </CardHeader>
                  <CardContent className="p-4">
                    <form className="space-y-5" onSubmit={handleGenerate}>
                      <div className="space-y-2">
                        <label className="text-sm font-medium" htmlFor="departments">Départements</label>
                        <Input
                          id="departments"
                          value={departmentsInput}
                          onChange={(e) => setDepartmentsInput(e.target.value)}
                          placeholder="75, 92"
                        />
                        <div className="flex flex-wrap gap-2">
                          {parsedDepartments.length > 0 ? (
                            parsedDepartments.map((dept) => (
                              <Badge key={dept} className="bg-secondary text-secondary-foreground font-mono">
                                {dept}
                              </Badge>
                            ))
                          ) : (
                            <p className="text-xs text-muted-foreground">Aucun code saisi.</p>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label className="text-sm font-medium" htmlFor="artists">Artistes / comiques</label>
                        <textarea
                          id="artists"
                          value={artistsInput}
                          onChange={(e) => setArtistsInput(e.target.value)}
                          className="min-h-28 w-full rounded-lg border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          placeholder="Un nom par ligne"
                        />
                        {parsedArtists.length > 0 ? (
                          <p className="text-xs text-muted-foreground">
                            {parsedArtists.length} artiste(s) saisi(s). La liste complète est affichée plus bas.
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">Ajoute des artistes.</p>
                        )}
                      </div>

                      <fieldset className="space-y-2">
                        <legend className="text-sm font-medium">Années</legend>
                        <div className="grid grid-cols-2 gap-2">
                          {yearChoices.map((year) => {
                            const active = selectedYears.includes(year);
                            return (
                              <button
                                key={year}
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggleYear(year)}
                                className={cn(
                                  "rounded-lg border px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  active ? "border-primary bg-accent text-accent-foreground" : "bg-card text-muted-foreground",
                                )}
                              >
                                {year}
                              </button>
                            );
                          })}
                        </div>
                      </fieldset>

                      <div className="space-y-2">
                        <label className="text-sm font-medium" htmlFor="budget-max">Prix max / place (€)</label>
                        <Input
                          id="budget-max"
                          min={0}
                          step={1}
                          type="number"
                          value={budgetMax}
                          onChange={(e) => setBudgetMax(Math.max(0, Number(e.target.value) || 0))}
                        />
                      </div>

                      <fieldset className="space-y-2">
                        <legend className="text-sm font-medium">Jours autorisés</legend>
                        <div className="grid grid-cols-4 gap-2">
                          {WEEKDAY_OPTIONS.map((day) => {
                            const active = allowedWeekdays.includes(day.id);
                            return (
                              <button
                                key={day.id}
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggleWeekday(day.id)}
                                className={cn(
                                  "rounded-lg border px-2 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  active ? "border-primary bg-accent text-accent-foreground" : "bg-card text-muted-foreground",
                                )}
                              >
                                {day.label}
                              </button>
                            );
                          })}
                        </div>
                      </fieldset>

                      <Button className="h-11 w-full" type="submit" disabled={isFetchingWeb}>
                        {isFetchingWeb ? "Collecte web..." : "Générer / recalculer"}
                      </Button>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-sm font-medium" htmlFor="ticketmaster-api-key">API Key Ticketmaster</label>
                          <a
                            className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                            href="https://developer.ticketmaster.com/products-and-docs/apis/getting-started/"
                            target="_blank"
                            rel="noreferrer"
                          >
                            Obtenir une clé
                          </a>
                        </div>
                        <Input
                          id="ticketmaster-api-key"
                          type="password"
                          value={ticketmasterApiKey}
                          onChange={(e) => setTicketmasterApiKey(e.target.value)}
                          placeholder="Consumer Key Ticketmaster"
                        />
                        <p className="text-xs text-muted-foreground text-pretty">
                          Lien portail développeur:{" "}
                          <a
                            className="underline underline-offset-2 hover:text-foreground"
                            href="https://developer-acct.ticketmaster.com/"
                            target="_blank"
                            rel="noreferrer"
                          >
                            developer-acct.ticketmaster.com
                          </a>
                        </p>
                      </div>

                      <div className="rounded-lg border bg-muted/20 p-3">
                        <p className="text-xs text-muted-foreground">
                          Source web MVP: Ticketmaster (France). L'app utilise la clé saisie ci-dessus (ou la variable serveur <code>TICKETMASTER_API_KEY</code> si vide).
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">Le prix max est appliqué par billet (par place), pas en budget total.</p>
                        {importMessage ? (
                          <p className="mt-2 text-sm text-muted-foreground text-pretty">{importMessage}</p>
                        ) : null}
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </section>

              <section>
                <Card>
                  <CardHeader className="border-b bg-muted/30">
                    <CardTitle className="text-base">Artistes saisis</CardTitle>
                  </CardHeader>
                  <CardContent className="p-4">
                    {parsedArtists.length === 0 ? (
                      <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                        Ajoute des artistes dans le champ de gauche pour voir les tuiles ici.
                      </div>
                    ) : (
                      <>
                        <p className="mb-3 text-xs text-muted-foreground">
                          {parsedArtists.length} artiste(s)
                        </p>
                        <div className="grid grid-cols-2 gap-3 rounded-xl border bg-muted/10 p-3 sm:grid-cols-3">
                          {parsedArtists.map((artist, index) => (
                            <a
                              key={`${artist}-${index}`}
                              href={artistPageUrlByInput.get(artist) ?? "#"}
                              target={artistPageUrlByInput.get(artist) ? "_blank" : undefined}
                              rel={artistPageUrlByInput.get(artist) ? "noreferrer" : undefined}
                              aria-disabled={!artistPageUrlByInput.get(artist)}
                              className={cn(
                                "rounded-lg border bg-card p-2 shadow-sm transition-colors",
                                artistPageUrlByInput.get(artist)
                                  ? "cursor-pointer hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  : "cursor-default opacity-80",
                              )}
                              title={
                                artistPageUrlByInput.get(artist)
                                  ? `Ouvrir la page de ${artist}`
                                  : `${artist} (aucune page trouvée)`
                              }
                              onClick={(e) => {
                                if (!artistPageUrlByInput.get(artist)) e.preventDefault();
                              }}
                            >
                              <div className="rounded-sm border bg-background p-1">
                                <ArtistAvatar
                                  name={artist}
                                  imageUrl={artistImageByInput.get(artist)}
                                  className="aspect-[4/5] w-full rounded-[2px] border-0 bg-muted/30"
                                  initialsClassName="text-base"
                                />
                                <p className="mt-2 min-h-10 px-1 text-center text-xs font-medium leading-tight text-pretty">
                                  {artist}
                                </p>
                              </div>
                            </a>
                          ))}
                        </div>
                      </>
                    )}
                  </CardContent>
                </Card>
              </section>

                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
