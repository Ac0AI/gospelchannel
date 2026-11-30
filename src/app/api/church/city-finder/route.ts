import { NextRequest, NextResponse } from "next/server";
import { getCityFinderData } from "@/lib/city-finder-data";

const SUPPORTED_CITY_FINDER_SLUGS = new Set(["austin"]);

export async function GET(request: NextRequest) {
  const city = request.nextUrl.searchParams.get("city")?.trim().toLowerCase() ?? "";
  if (!SUPPORTED_CITY_FINDER_SLUGS.has(city)) {
    return NextResponse.json({ error: "City finder not available" }, { status: 404 });
  }

  try {
    const data = await getCityFinderData(city);
    return NextResponse.json(
      { churches: data.churches },
      {
        headers: {
          "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
        },
      },
    );
  } catch (error) {
    console.error("[api/church/city-finder] failed to load city finder data", error);
    return NextResponse.json({ error: "Failed to load city finder data" }, { status: 500 });
  }
}
