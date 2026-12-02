import { describe, expect, it } from "vitest";
import { sanitizeServiceTimes } from "../content-quality";
import { campusTitle, formatCampusTimes, getCampusDurationLabel, getCampusTimesSummary, getServiceCampuses } from "../service-campuses";

const summerville = [
  { day: "Sunday", time: "8:15am, 9:30am, 11am", label: "Downtown", address: "417 Central Avenue, Summerville, SC 29483", mapsUrl: "https://www.google.com/maps/dir/?api=1&#038;destination=Downtown", durationMinutes: 70 },
  { day: "Sunday", time: "9am, 11am", label: "Pinewood", address: "1114 Orangeburg Road, Summerville, SC 29483", durationMinutes: 70 },
  { day: "Sunday", time: "11am", label: "Lincolnville", address: "520 E Owens Drive, Summerville, SC 29485", durationMinutes: 60 },
];

describe("service campuses", () => {
  it("keeps campus fields and drops bad ones", () => {
    const [slot] = sanitizeServiceTimes([{ day: "Sundays", time: "10am", address: "1 Main St", mapsUrl: "javascript:alert(1)", durationMinutes: 9999 }]);
    expect(slot).toEqual({ day: "Sunday", time: "10am", address: "1 Main St" });
    expect(sanitizeServiceTimes([{ day: "Sunday", time: "10am", label: "Main" }])).toEqual([{ day: "Sunday", time: "10am", label: "Main" }]);
  });

  it("groups the slots by campus with their own directions and length", () => {
    const campuses = getServiceCampuses(summerville);
    expect(campuses.map((c) => c.name)).toEqual(["Downtown", "Pinewood", "Lincolnville"]);
    expect(campuses[0].mapsUrl).toBe("https://www.google.com/maps/dir/?api=1&destination=Downtown");
    expect(campuses[1].mapsUrl).toBe("https://www.google.com/maps/dir/?api=1&destination=1114%20Orangeburg%20Road%2C%20Summerville%2C%20SC%2029483");
    expect(campuses[2].durationMinutes).toBe(60);
    expect(campusTitle(campuses[0])).toBe("Downtown campus");
    expect(formatCampusTimes(campuses[1])).toBe("Sunday 9am, 11am");
  });

  it("summarises every campus for the headline", () => {
    const campuses = getServiceCampuses(summerville);
    expect(getCampusTimesSummary(campuses)).toBe("Sunday · Downtown 8:15am, 9:30am, 11am · Pinewood 9am, 11am · Lincolnville 11am");
    expect(getCampusDurationLabel(campuses)).toBe("60 to 70 minutes");
  });

  it("leaves a one-place church alone", () => {
    expect(getServiceCampuses([{ day: "Sunday", time: "10am" }, { day: "Sunday", time: "11am", label: "Contemporary" }])).toEqual([]);
    expect(getServiceCampuses([{ day: "Sunday", time: "10am", address: "1 Main St" }, { day: "Sunday", time: "6pm", address: "1 main st" }])).toEqual([]);
    expect(getCampusTimesSummary([])).toBeUndefined();
  });
});
