import { NextResponse } from "next/server";
import { fetchShowsFromTicketmaster } from "@/lib/sources/ticketmaster";

function parseList(value: unknown) {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim()).filter(Boolean);
  }
  return [];
}

function parseYears(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => Number(v))
    .filter((v) => Number.isInteger(v) && v >= 2000 && v <= 2100);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      artistNames?: unknown;
      departments?: unknown;
      years?: unknown;
      apiKey?: unknown;
    };

    const artistNames = parseList(body.artistNames);
    const departments = parseList(body.departments);
    const years = parseYears(body.years);
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";

    if (artistNames.length === 0) {
      return NextResponse.json({ error: "Aucun artiste fourni." }, { status: 400 });
    }

    const result = await fetchShowsFromTicketmaster({
      artistNames,
      departments,
      years,
      apiKeyOverride: apiKey || undefined,
    });

    return NextResponse.json({
      source: "ticketmaster",
      count: result.events.length,
      events: result.events,
      meta: {
        apiRequests: result.meta.apiRequests,
        rateLimit: result.meta.lastRateLimit,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erreur inconnue";
    const isRateLimited =
      /Ticketmaster HTTP 429/i.test(message) || /SpikeArrestViolation/i.test(message) || /rate.?limit/i.test(message);

    return NextResponse.json(
      {
        error: isRateLimited
          ? "Ticketmaster limite temporairement les requêtes. L'app a déjà ralenti et réessayé automatiquement. Attends 5 à 10 secondes puis relance."
          : message,
      },
      { status: isRateLimited ? 429 : 500 },
    );
  }
}
