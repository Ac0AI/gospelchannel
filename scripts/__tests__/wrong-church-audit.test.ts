import { describe, expect, it } from "vitest";
import { addressCity, auditListings, hasCityMismatch, type AuditRow } from "../lib/wrong-church-audit";

const row = (over: Partial<AuditRow>): AuditRow => ({
  slug: "x", name: "X Church", location: "Stamford", addr: null, lat: null, lng: null, pslug: null, ...over,
});

describe("wrong-church audit", () => {
  it("reads the city from the address shapes in our data", () => {
    expect(addressCity("417 Central Ave, Summerville, SC 29483")).toBe("Summerville");
    expect(addressCity("1100 Washington Ave, Waco, Texas 76701")).toBe("Waco");
    expect(addressCity("15 Lowell Blvd, 01844 Methuen")).toBe("Methuen");
    expect(addressCity("422 S. Hargrave st, Banning, 92220")).toBe("Banning");
    expect(addressCity("Emeryville, California, null")).toBe("Emeryville");
    expect(addressCity("Grand Prairie, Texas, 75052")).toBe("Grand Prairie");
    expect(addressCity("Torrance, California, 90503")).toBe("Torrance");
    expect(addressCity("201 Oak Ave")).toBeUndefined();
  });

  it("flags another city but not the listing's own city or a part of it", () => {
    expect(hasCityMismatch("Burnet", "15 Lowell Blvd, 01844 Methuen")).toBe("Methuen");
    expect(hasCityMismatch("Summerville", "417 Central Ave, Summerville, SC 29483")).toBeUndefined();
    expect(hasCityMismatch("Williamson", "5042 Ridge Rd, East Williamson, NY 14449")).toBeUndefined();
    expect(hasCityMismatch("St. Petersburg", "1 Main St, Saint Petersburg, FL 33701")).toBeUndefined();
    expect(hasCityMismatch("Stamford", "12 Main St")).toBeUndefined();
  });

  it("finds the Summerville case three ways and leaves a correct listing alone", () => {
    const stamford = row({
      slug: "stamford-baptist-church-stamford", name: "Stamford Baptist Church", location: "Stamford",
      addr: "417 Central Ave, Summerville, SC 29483", pslug: "stamford-baptist-church-stamford-ny-7oixrg",
    });
    const springtown = row({ slug: "springtown-baptist-temple-springtown", location: "Springtown", addr: "417 Central Ave, Summerville, SC 29483" });
    const fine = row({ slug: "summerville-baptist-church-summerville", location: "Summerville", addr: "417 Central Ave, Summerville, SC 29483" });
    const findings = auditListings([stamford, springtown, fine]);
    const reasons = Object.fromEntries(findings.map((f) => [f.slug, f.reasons]));
    expect(reasons["stamford-baptist-church-stamford"]).toEqual(expect.arrayContaining([
      "annan delstat (dold på sajten)", "adressen ligger i Summerville", expect.stringContaining("samma adress"),
    ]));
    expect(reasons["springtown-baptist-temple-springtown"]).toBeDefined();
    expect(reasons["summerville-baptist-church-summerville"]).toBeUndefined();
  });

  it("flags a map point far from a tight cluster of the same city", () => {
    const city = (i: number) => row({ slug: `c${i}`, location: "Hamilton", addr: `${i} Main St, Hamilton, TX 76531`, lat: 31.70 + i * 0.001, lng: -98.12 });
    const far = row({ slug: "far", location: "Hamilton", addr: "9 Elm St", lat: 42.5, lng: -71.2 });
    const findings = auditListings([city(1), city(2), city(3), far]);
    expect(findings.map((f) => f.slug)).toEqual(["far"]);
    expect(findings[0].reasons[0]).toMatch(/km från Hamilton/);
  });
});
