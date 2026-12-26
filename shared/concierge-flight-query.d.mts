export type ConciergeFlightChoice = {
  flight: string; origin: string; destination: string; departureDate: string;
  scheduledDepartureUtc: string; publishedDate: string; eventId: string; gate: string; unique: boolean;
};
export function conciergeFlightChoices(roster: unknown, events: readonly unknown[], now?: number): ConciergeFlightChoice[];
export function publicFlightSearchUrl(value: unknown): string;
