import type { ShowEvent } from "@/lib/types";

type CsvParseResult = {
  events: ShowEvent[];
  errors: string[];
};

const REQUIRED_HEADERS = ["artistname", "city", "department", "venue", "startsat", "priceeur"] as const;

type HeaderKey = (typeof REQUIRED_HEADERS)[number] | "ticketurl" | "id";

function normalizeHeader(value: string) {
  return value
    .toLowerCase()
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, "");
}

function detectDelimiter(input: string) {
  let inQuotes = false;
  let commaCount = 0;
  let semicolonCount = 0;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    const next = input[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && (char === "\n" || char === "\r")) {
      break;
    }

    if (!inQuotes && char === ",") commaCount += 1;
    if (!inQuotes && char === ";") semicolonCount += 1;
  }

  return semicolonCount > commaCount ? ";" : ",";
}

function parseCsvRows(input: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    const next = input[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && char === delimiter) {
      row.push(cell.trim());
      cell = "";
      continue;
    }

    if (!inQuotes && (char === "\n" || char === "\r")) {
      if (char === "\r" && next === "\n") {
        i += 1;
      }
      row.push(cell.trim());
      cell = "";

      const isBlankRow = row.every((value) => value === "");
      if (!isBlankRow) {
        rows.push(row);
      }
      row = [];
      continue;
    }

    cell += char;
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    const isBlankRow = row.every((value) => value === "");
    if (!isBlankRow) {
      rows.push(row);
    }
  }

  return rows;
}

function parsePrice(raw: string) {
  const normalized = raw.replace(/\s/g, "").replace(",", ".");
  const value = Number(normalized);
  return Number.isFinite(value) ? value : NaN;
}

function csvEscape(value: string | number) {
  const text = String(value ?? "");
  if (/[,;"\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function parseShowEventsCsv(input: string): CsvParseResult {
  const rows = parseCsvRows(input, detectDelimiter(input));
  if (rows.length < 2) {
    return { events: [], errors: ["CSV vide ou sans lignes de données."] };
  }

  const headerRow = rows[0];
  const headerMap = new Map<HeaderKey, number>();

  headerRow.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    if (normalized === "artist" || normalized === "artistnom" || normalized === "artiste") {
      headerMap.set("artistname", index);
      return;
    }
    if (normalized === "artistname" || normalized === "nomartiste") {
      headerMap.set("artistname", index);
      return;
    }
    if (normalized === "city" || normalized === "ville") {
      headerMap.set("city", index);
      return;
    }
    if (normalized === "department" || normalized === "departement" || normalized === "dept") {
      headerMap.set("department", index);
      return;
    }
    if (normalized === "venue" || normalized === "salle" || normalized === "lieu") {
      headerMap.set("venue", index);
      return;
    }
    if (normalized === "startsat" || normalized === "date" || normalized === "datetime" || normalized === "dateheure") {
      headerMap.set("startsat", index);
      return;
    }
    if (normalized === "priceeur" || normalized === "price" || normalized === "prix" || normalized === "prixeur") {
      headerMap.set("priceeur", index);
      return;
    }
    if (normalized === "ticketurl" || normalized === "url" || normalized === "lien") {
      headerMap.set("ticketurl", index);
      return;
    }
    if (normalized === "id") {
      headerMap.set("id", index);
    }
  });

  const missing = REQUIRED_HEADERS.filter((header) => !headerMap.has(header));
  if (missing.length > 0) {
    return {
      events: [],
      errors: [
        `Colonnes manquantes: ${missing.join(", ")}. Colonnes requises: artistName, city, department, venue, startsAt, priceEur (ticketUrl optionnel).`,
      ],
    };
  }

  const errors: string[] = [];
  const events: ShowEvent[] = [];

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const get = (key: HeaderKey) => {
      const idx = headerMap.get(key);
      return idx == null ? "" : (row[idx] ?? "").trim();
    };

    const artistName = get("artistname");
    const city = get("city");
    const department = get("department");
    const venue = get("venue");
    const startsAt = get("startsat");
    const priceRaw = get("priceeur");
    const ticketUrl = get("ticketurl") || "https://example.com";

    if (!artistName || !city || !department || !venue || !startsAt || !priceRaw) {
      errors.push(`Ligne ${rowIndex + 1}: champs requis manquants.`);
      continue;
    }

    const date = new Date(startsAt);
    if (Number.isNaN(date.getTime())) {
      errors.push(`Ligne ${rowIndex + 1}: startsAt invalide (${startsAt}). Utilise un format ISO (ex: 2026-03-21T20:30:00+01:00).`);
      continue;
    }

    const price = parsePrice(priceRaw);
    if (!Number.isFinite(price)) {
      errors.push(`Ligne ${rowIndex + 1}: priceEur invalide (${priceRaw}).`);
      continue;
    }

    const providedId = get("id");
    const id = providedId || `csv-${rowIndex}-${artistName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${date.getTime()}`;

    events.push({
      id,
      artistName,
      city,
      department,
      venue,
      startsAt: date.toISOString(),
      priceEur: Math.round(price),
      ticketUrl,
    });
  }

  return { events, errors };
}

export function showEventsToCsv(events: ShowEvent[]) {
  const headers = ["id", "artistName", "city", "department", "venue", "startsAt", "priceEur", "ticketUrl"];
  const lines = [headers.join(",")];

  for (const event of events) {
    lines.push(
      [
        event.id,
        event.artistName,
        event.city,
        event.department,
        event.venue,
        event.startsAt,
        event.priceEur,
        event.ticketUrl,
      ]
        .map(csvEscape)
        .join(","),
    );
  }

  return lines.join("\n");
}

export function sampleShowsCsv() {
  return [
    "artistName,city,department,venue,startsAt,priceEur,ticketUrl",
    "Fary,Paris,75,L'Européen,2026-03-08T20:00:00+01:00,39,https://example.com/fary",
    "Haroun,Nanterre,92,Maison de la Musique,2026-04-03T20:00:00+02:00,32,https://example.com/haroun",
    "Nora Hamzawi,Paris,75,Théâtre de l'Œuvre,2026-04-10T21:00:00+02:00,41,https://example.com/nora",
  ].join("\n");
}
