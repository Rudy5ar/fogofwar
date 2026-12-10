import { NextResponse } from "next/server";
import { findLeague, getTournaments } from "@/lib/lolesports";

// Vercel's CDN answers repeat visits; the list only changes when a tournament starts.
const CACHE = "public, s-maxage=300, stale-while-revalidate=3600";

export async function GET(_req: Request, ctx: { params: Promise<{ league: string }> }) {
  const league = findLeague((await ctx.params).league);
  if (!league) return NextResponse.json({ error: "Unknown event" }, { status: 404 });
  try {
    // Allow +1 day UTC so viewers in UTC+ time zones aren't locked out of Day 1 tournaments.
    const tomorrowUtc = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    // ponytail: Riot's getSchedule only retains ~2-3 seasons; filtering older splits avoids empty archive dead-ends.
    // Upgrade path: probe oldest schedule page once per league if Riot changes retention.
    const minArchiveDate = `${new Date().getUTCFullYear() - 2}-01-01`;
    const all = await getTournaments(league.id);
    const started = all.filter((t) => t.startDate <= tomorrowUtc);
    const recent = started.filter((t) => t.endDate >= minArchiveDate);
    const tournaments = recent.length ? recent : started;
    const upcoming =
      all.filter((t) => t.startDate > tomorrowUtc).sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ?? null;
    return NextResponse.json({ tournaments, upcoming }, { headers: { "Cache-Control": CACHE } });
  } catch {
    return NextResponse.json({ error: "Couldn’t load the schedule" }, { status: 502 });
  }
}
