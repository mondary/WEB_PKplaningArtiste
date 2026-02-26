# Planning Artiste MVP

Prototype web pour rechercher des dates de spectacles de comiques par départements et proposer un planning optimisé.

## Stack

- Next.js (App Router)
- TypeScript
- Tailwind CSS
- UI maison inspirée de shadcn/ui

## Lancer en local

```bash
npm install
npm run dev
```

Puis ouvrir http://localhost:3000

## Collecte web (source automatique)

Le MVP peut récupérer des dates depuis `Ticketmaster Discovery API` (source officielle) au lieu d'un CSV manuel.

1. Créer un fichier `.env.local`
2. Ajouter:

```bash
TICKETMASTER_API_KEY=ta_cle_api
```

3. Relancer `npm run dev`
4. Utiliser le bouton `Récupérer depuis le web` dans le bloc `Données (CSV)`

## Ce que fait ce MVP

- Saisie de départements + artistes + contraintes (budget, jours, cadence hebdo)
- Données mock de spectacles + import CSV + collecte web (Ticketmaster)
- Sélection d'un planning via un algo glouton (score + conflits + budget)
- Vue dates / semaine / mois

## Étapes suivantes

- Brancher une vraie source de données (CSV, API, scraping autorisé)
- Persistance SQLite + Drizzle
- API d'ingestion
- Explications/variantes de planning via LLM
