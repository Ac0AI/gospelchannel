import { describe, expect, it } from "vitest";
import { hasListingAddressConflict, listingStateFromSources, usStateFromAddress } from "@/lib/listing-address-guard";

const stamfordSources = { psalmlog: { slug: "stamford-baptist-church-stamford-ny-7oixrg", source: "churchesusa" } };

describe("listing address guard", () => {
  it("reads the import state from the Psalmlog slug", () => {
    expect(listingStateFromSources(stamfordSources)).toBe("NY");
    expect(listingStateFromSources({ psalmlog: { slug: "no-state-here" } })).toBeUndefined();
    expect(listingStateFromSources(null)).toBeUndefined();
    expect(listingStateFromSources([{ type: "web", fetchedAt: "x" }])).toBeUndefined();
  });

  it("reads the state from common US address shapes", () => {
    expect(usStateFromAddress("417 Central Ave, Summerville, SC 29483")).toBe("SC");
    expect(usStateFromAddress("1100 Washington Ave, Waco, Texas 76701")).toBe("TX");
    expect(usStateFromAddress("24404 S Vermont Ave, Harbor City, CA 90710-1234")).toBe("CA");
    // A street named after a state is not the state.
    expect(usStateFromAddress("512 Arizona, 77587 South Houston")).toBeUndefined();
    expect(usStateFromAddress("201 Oak Ave")).toBeUndefined();
  });

  it("flags the Summerville case and nothing it cannot prove", () => {
    expect(hasListingAddressConflict(stamfordSources, "417 Central Ave, Summerville, SC 29483")).toBe(true);
    expect(hasListingAddressConflict(stamfordSources, "12 Main St, Stamford, NY 12167")).toBe(false);
    expect(hasListingAddressConflict(stamfordSources, "12 Main St")).toBe(false);
    expect(hasListingAddressConflict(undefined, "417 Central Ave, Summerville, SC 29483")).toBe(false);
  });
});
