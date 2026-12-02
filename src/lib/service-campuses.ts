// A church that meets in several places lists each service with the address
// it is held at; the slot's label names the campus. The page then shows one
// row per campus with its own times, length and directions.
import type { ServiceTime } from "@/types/gospel";
import { sanitizeServiceTimes } from "@/lib/content-quality";

export type ServiceCampus = {
  name: string;
  address: string;
  mapsUrl: string;
  durationMinutes?: number;
  times: ServiceTime[];
};

export function directionsHrefForAddress(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

/** Campuses in listed order, or an empty list unless the times name at least two addresses. */
export function getServiceCampuses(times: ServiceTime[] | null | undefined): ServiceCampus[] {
  const campuses = new Map<string, ServiceCampus>();
  for (const slot of sanitizeServiceTimes(times)) {
    if (!slot.address) continue;
    const key = slot.address.toLowerCase();
    const campus = campuses.get(key) ?? {
      name: slot.label || slot.address,
      address: slot.address,
      mapsUrl: slot.mapsUrl || directionsHrefForAddress(slot.address),
      times: [],
    };
    campus.times.push(slot);
    campus.durationMinutes ??= slot.durationMinutes;
    campuses.set(key, campus);
  }
  return campuses.size >= 2 ? [...campuses.values()] : [];
}

/** "Downtown campus", but never "Downtown Campus campus". */
export function campusTitle(campus: ServiceCampus): string {
  return /\bcampus$/i.test(campus.name) ? campus.name : `${campus.name} campus`;
}

const timesByDay = (slots: ServiceTime[]) => {
  const days = new Map<string, string[]>();
  for (const slot of slots) days.set(slot.day, [...(days.get(slot.day) ?? []), slot.time]);
  return days;
};

/** "Sunday 8:15am, 9:30am, 11am" for one campus. */
export function formatCampusTimes(campus: ServiceCampus): string {
  return [...timesByDay(campus.times)].map(([day, times]) => `${day} ${times.join(", ")}`).join("; ");
}

/** "Sunday · Downtown 8:15am, 9:30am · Pinewood 9am, 11am", with the day named once when all campuses share it. */
export function getCampusTimesSummary(campuses: ServiceCampus[]): string | undefined {
  if (campuses.length === 0) return undefined;
  const days = new Set(campuses.flatMap((campus) => campus.times.map((slot) => slot.day)));
  if (days.size === 1) {
    const parts = campuses.map((campus) => `${campus.name} ${campus.times.map((slot) => slot.time).join(", ")}`);
    return [[...days][0], ...parts].join(" · ");
  }
  return campuses.map((campus) => `${campus.name} ${formatCampusTimes(campus)}`).join(" · ");
}

/** "70 minutes" or "60 to 70 minutes" across the campuses that list a length. */
export function getCampusDurationLabel(campuses: ServiceCampus[]): string | undefined {
  const lengths = campuses.map((campus) => campus.durationMinutes).filter((value): value is number => Boolean(value));
  if (lengths.length === 0) return undefined;
  const min = Math.min(...lengths);
  const max = Math.max(...lengths);
  return min === max ? `${min} minutes` : `${min} to ${max} minutes`;
}
