import { describe, expect, it } from "vitest";
import { hasListingAddressConflict, listingStateFromSources, usStateFromAddress } from "@/lib/listing-address-guard";

const stamford = "stamford-baptist-church-stamford";
const stamfordSources = { psalmlog: { slug: "stamford-baptist-church-stamford-ny-7oixrg", source: "churchesusa" } };

describe("listing address guard", () => {
  it("reads the import state from the Psalmlog slug", () => {
    expect(listingStateFromSources(stamfordSources, stamford)).toBe("NY");
    expect(listingStateFromSources({ psalmlog: { slug: "no-state-here" } }, stamford)).toBeUndefined();
    expect(listingStateFromSources(null, stamford)).toBeUndefined();
    expect(listingStateFromSources([{ type: "web", fetchedAt: "x" }], stamford)).toBeUndefined();
    expect(listingStateFromSources(stamfordSources, undefined)).toBeUndefined();
  });

  it("ignores slugs without a state whose last words only look like one", () => {
    expect(listingStateFromSources({ psalmlog: { slug: "church-in-dallas" } }, "church-in-dallas-dallas")).toBeUndefined();
    expect(listingStateFromSources({ psalmlog: { slug: "fearless-la-church" } }, "fearless-la-church-los-angeles")).toBeUndefined();
    expect(listingStateFromSources({ psalmlog: { slug: "2nda-iglesia-la-mision" } }, "2nda-iglesia-la-mision-kingston")).toBeUndefined();
  });

  it("reads the state from common US address shapes", () => {
    expect(usStateFromAddress("417 Central Ave, Summerville, SC 29483")).toBe("SC");
    expect(usStateFromAddress("1100 Washington Ave, Waco, Texas 76701")).toBe("TX");
    expect(usStateFromAddress("24404 S Vermont Ave, Harbor City, CA 90710-1234")).toBe("CA");
    // ZIP-first addresses carry no state; the ZIP gives it.
    expect(usStateFromAddress("15 Lowell Blvd, 01844 Methuen")).toBe("MA");
    expect(usStateFromAddress("422 S. Hargrave st, Banning, 92220")).toBe("CA");
    // A street named after a state is not the state; its ZIP is.
    expect(usStateFromAddress("512 Arizona, 77587 South Houston")).toBe("TX");
    // A five-digit house number is not a ZIP.
    expect(usStateFromAddress("20915 NW 3rd Ave")).toBeUndefined();
    expect(usStateFromAddress("201 Oak Ave")).toBeUndefined();
  });

  it("flags the wrong-church case and nothing it cannot prove", () => {
    expect(hasListingAddressConflict(stamford, stamfordSources, "417 Central Ave, Summerville, SC 29483")).toBe(true);
    expect(hasListingAddressConflict(stamford, stamfordSources, "12 Main St, Stamford, NY 12167")).toBe(false);
    expect(hasListingAddressConflict(stamford, stamfordSources, "12 Main St")).toBe(false);
    expect(hasListingAddressConflict(stamford, undefined, "417 Central Ave, Summerville, SC 29483")).toBe(false);
    expect(hasListingAddressConflict(stamford, stamfordSources, "15 Lowell Blvd, 01844 Methuen")).toBe(true);
    // A bare street address names no state; a map position in South Carolina does.
    expect(hasListingAddressConflict(stamford, stamfordSources, "417 Central Ave", 33.018, -80.185)).toBe(true);
    expect(hasListingAddressConflict(stamford, stamfordSources, "12 Main St", 42.41, -74.61)).toBe(false);
    expect(hasListingAddressConflict(stamford, stamfordSources, "12 Main St", null, null)).toBe(false);
    // The Dallas church that was cleaned by mistake: no state in its slug, so no verdict.
    expect(hasListingAddressConflict("church-in-dallas-dallas", { psalmlog: { slug: "church-in-dallas" } }, "13093 Meandering Way, Dallas, Texas 75240")).toBe(false);
  });
});
