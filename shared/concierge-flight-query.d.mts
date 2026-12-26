export type ConciergeFlightChoice = {
  flight: string; origin: string; destination: string; departureDate: string;
  scheduledDepartureUtc: string; publishedDate: string; eventId: string; gate: string; unique: boolean;
};
export function conciergeFlightChoices(roster: unknown, events: readonly unknown[], now?: number): ConciergeFlightChoice[];
export function publicFlightSearchUrl(value: unknown): string;
export function matchDisplayedConciergeFlight(displayed: ConciergeFlightChoice, current: readonly ConciergeFlightChoice[]): ConciergeFlightChoice | null;
export type ManualFlightQuery = {flight:string;origin:string;dateText:string;departureDate:string;label:string;url:string};
export function parseManualFlightQuery(value: unknown): ManualFlightQuery | null;
export function matchManualFlightQuery(query: ManualFlightQuery | null, current: readonly ConciergeFlightChoice[]): ConciergeFlightChoice | null;
