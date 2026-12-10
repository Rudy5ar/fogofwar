"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { demoMatches, demoTournaments } from "@/lib/demo";
import { LEAGUES } from "@/lib/leagues";
import {
  addDays,
  buildBracket,
  buildDay,
  buildStandings,
  buildSwiss,
  dayKey,
  isAfterMidnight,
  isTableBlock,
  isTbd,
  isValidDay,
  isValidTimeZone,
  STAGES,
  stageOf,
  todayKey,
  tournamentDays,
  type DayMatch,
  type DayView,
  type Stage,
} from "@/lib/spoiler";
import { store } from "@/lib/storage";
import type { BoardLeague, LeagueSlug, Match, Team, Tournament } from "@/lib/types";
import { Icon } from "./Icon";
import { StageBoard } from "./StageBoard";
import { DEFAULT_TIME_ZONE, deviceTimeZone, TimeZoneSelect } from "./TimeZoneSelect";
import { WatchedPicker, type MatchDay } from "./WatchedPicker";

type Load<T> = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: T };
type TournamentLoad =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; league: BoardLeague; data: Tournament[]; upcoming: Tournament | null };

// The demo league never touches the API: its tournaments are generated for the visitor's time zone.
const loadTournaments = (league: BoardLeague, tz: string) =>
  league === "demo"
    ? Promise.resolve({ tournaments: demoTournaments(tz), upcoming: null as Tournament | null })
    : getJson<{ tournaments: Tournament[]; upcoming?: Tournament | null }>(`/api/${league}/tournaments`).then((r) => ({
        tournaments: r.tournaments,
        upcoming: r.upcoming ?? null,
      }));

const loadMatches = (league: BoardLeague, id: string, tz: string) =>
  league === "demo"
    ? Promise.resolve(demoMatches(id, tz))
    : getJson<{ matches: Match[] }>(`/api/${league}/${id}`).then((r) => r.matches);

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Couldn’t load the schedule");
  return body as T;
}

const longDate = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDate = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const time = (iso: string, tz: string) =>
  new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
const daysUntil = (target: string, from: string) => {
  const diff = Math.round((Date.parse(`${target}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
  return diff === 1 ? "tomorrow" : `in ${diff} days`;
};

/** The stage played on the chosen day, else the one whose draw is out, else the latest one already under way. */
function stageForDay(all: Match[], view: DayView, day: string, tz: string): Stage | null {
  const today = view.matches.map((m) => stageOf(m.block)).find((s) => s);
  if (today) return today;
  const drawn = all.find((m) => view.draw.has(m.id) && stageOf(m.block));
  if (drawn) return stageOf(drawn.block);
  return all.filter((m) => dayKey(m.start, tz) <= day).map((m) => stageOf(m.block)).filter((s) => s).at(-1) ?? null;
}

function validSavedDay(tournamentId: string, today: string): string | null {
  const saved = store.day(tournamentId);
  return saved && isValidDay(saved) && saved <= today ? saved : null;
}

function pickDay(t: Tournament, matches: Match[], tz: string, preferredDay?: string | null) {
  const today = todayKey(tz);
  if (preferredDay && isValidDay(preferredDay) && preferredDay <= today) return preferredDay;
  const saved = validSavedDay(t.id, today);
  if (saved) return saved;
  // Ongoing: start from today. Finished: start at the beginning so nothing is given away.
  if (t.startDate <= today && today <= t.endDate) return today;
  return matches.length ? dayKey(matches[0].start, tz) : t.startDate;
}

export function SpoilerApp() {
  const [league, setLeague] = useState<BoardLeague | null>(null);
  const [demo, setDemo] = useState(false);
  const [tournaments, setTournaments] = useState<TournamentLoad>({ status: "loading" });
  const [tournamentId, setTournamentId] = useState<string | null>(null);
  const [matches, setMatches] = useState<Load<Match[]>>({ status: "loading" });
  const [day, setDay] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  // Matches peeked at before they finished. Not saved: a reload must not show the final score that came later.
  const [peeked, setPeeked] = useState<Set<string>>(new Set());
  // null follows the chosen day's stage.
  const [stage, setStage] = useState<Stage | null>(null);
  // "open": asked automatically when the site opens; "manual": the user pressed the calendar button.
  const [asking, setAsking] = useState<"open" | "manual" | null>(null);
  const [tz, setTz] = useState(DEFAULT_TIME_ZONE);
  const urlInitRef = useRef<{ tournament: string | null; day: string | null }>({ tournament: null, day: null });
  const matchLoadKeyRef = useRef("");
  const tzRef = useRef(tz);
  tzRef.current = tz;

  useEffect(() => {
    const savedTz = store.timeZone();
    setTz(savedTz && isValidTimeZone(savedTz) ? savedTz : deviceTimeZone());
    const params = new URLSearchParams(location.search);
    const isDemo = params.has("demo");
    const urlLeague = params.get("league");
    const saved = store.league();
    urlInitRef.current = {
      tournament: params.get("tournament"),
      day: params.get("day"),
    };
    setDemo(isDemo);
    const nextLeague: BoardLeague = isDemo
      ? "demo"
      : LEAGUES.some((l) => l.slug === urlLeague)
        ? (urlLeague as LeagueSlug)
        : LEAGUES.some((l) => l.slug === saved)
          ? (saved as LeagueSlug)
          : "worlds";
    setLeague(nextLeague);
    setRevealed(store.revealed());
  }, []);

  // Only re-run tournament load on tz change in demo mode (real leagues don't depend on tz for tournament lists).
  const demoTz = league === "demo" ? tz : "";

  useEffect(() => {
    if (!league) return;
    let cancelled = false;
    const activeTz = tzRef.current;
    setTournaments({ status: "loading" });
    setMatches({ status: "loading" });
    setDay(null);
    loadTournaments(league, activeTz)
      .then(({ tournaments: list, upcoming }) => {
        if (cancelled) return;
        if (!list.length) throw new Error("Nothing’s been played yet");
        const today = todayKey(activeTz);
        const fromUrl = urlInitRef.current.tournament
          ? list.find((t) => t.id === urlInitRef.current.tournament)
          : undefined;
        urlInitRef.current.tournament = null;
        const saved = list.find((t) => t.id === store.tournament(league));
        const current = list.find((t) => t.startDate <= today && today <= t.endDate);
        setTournaments({ status: "ready", league, data: list, upcoming });
        setTournamentId((fromUrl ?? saved ?? current ?? list[0]).id);
      })
      .catch((e: Error) => !cancelled && setTournaments({ status: "error", message: e.message }));
    return () => {
      cancelled = true;
    };
  }, [league, demoTz]);

  // On a phone the event tabs scroll sideways; keep the chosen one in view.
  useEffect(() => {
    document.querySelector(".tabs [aria-current='page']")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [league]);

  const tournament =
    tournaments.status === "ready" && tournaments.league === league
      ? tournaments.data.find((t) => t.id === tournamentId)
      : undefined;

  useEffect(() => {
    if (!league || !tournament) return;
    let cancelled = false;
    const activeTz = tzRef.current;
    const loadKey = `${league}:${tournament.id}:${activeTz}`;
    matchLoadKeyRef.current = loadKey;
    setMatches({ status: "loading" });
    setDay(null);
    loadMatches(league, tournament.id, activeTz)
      .then((list) => {
        if (cancelled) return;
        const urlDay = urlInitRef.current.day;
        urlInitRef.current.day = null;
        const validUrlDay = urlDay && isValidDay(urlDay) && urlDay <= todayKey(activeTz) ? urlDay : null;
        setMatches({ status: "ready", data: list });
        setDay(pickDay(tournament, list, activeTz, validUrlDay));
        setStage(null);
        setPeeked(new Set());
        setAsking(validUrlDay || store.askedRecently(tournament.id) ? null : "open");
      })
      .catch((e: Error) => !cancelled && setMatches({ status: "error", message: e.message }));
    return () => {
      cancelled = true;
    };
  }, [league, tournament, demoTz]);

  // Keep shareable URL query state in sync without adding noisy history entries.
  useEffect(() => {
    if (!league || !tournament || !day) return;
    const params = new URLSearchParams();
    if (demo) params.set("demo", "");
    if (league !== "demo") params.set("league", league);
    params.set("tournament", tournament.id);
    params.set("day", day);
    const query = params.toString().replace(/(^|&)demo=(&|$)/, "$1demo$2");
    const nextUrl = `${location.pathname}?${query}`;
    if (`${location.pathname}${location.search}` !== nextUrl) {
      history.replaceState(null, "", nextUrl);
    }
  }, [demo, league, tournament, day]);

  const chooseLeague = (slug: BoardLeague) => {
    if (slug === league) return;
    if (slug !== "demo") store.setLeague(slug);
    matchLoadKeyRef.current = "";
    setTournaments({ status: "loading" });
    setTournamentId(null);
    setMatches({ status: "loading" });
    setDay(null);
    setAsking(null);
    setLeague(slug);
  };

  const chooseTournament = (id: string) => {
    if (!league) return;
    store.setTournament(league, id);
    setTournamentId(id);
  };

  const all = matches.status === "ready" ? matches.data : null;

  const goTo = useCallback(
    (d: string) => {
      if (!tournament || !isValidDay(d) || d > todayKey(tz)) return;
      store.setDay(tournament.id, d);
      setDay(d);
      setStage(null);
    },
    [tournament, tz],
  );

  const pickWatched = (picked: string | null) => {
    if (!tournament || !all) return;
    const days = [...new Set(all.map((m) => dayKey(m.start, tz)))].sort();
    const today = todayKey(tz);
    let target: string;
    if (asking === "manual") {
      // Calendar button ("Jump to a day"): open the chosen day directly without advancing past it.
      target = picked ?? days[0] ?? tournament.startDate;
    } else if (picked) {
      const nextMatch = days.find((d) => d > picked && d <= today);
      const dayAfter = addDays(picked, 1);
      target = nextMatch ?? (dayAfter <= today ? dayAfter : picked);
    } else {
      target = days[0] ?? tournament.startDate;
    }
    store.setAsked(tournament.id);
    goTo(target);
    setAsking(null);
  };

  const resumeDay = (target: string) => {
    if (!tournament) return;
    store.setAsked(tournament.id);
    goTo(target);
    setAsking(null);
  };

  const chooseTimeZone = (next: string) => {
    if (!isValidTimeZone(next)) return;
    store.setTimeZone(next);
    setTz(next);
    const nextToday = todayKey(next);
    if (day && day > nextToday) {
      setDay(nextToday);
      if (tournament) store.setDay(tournament.id, nextToday);
    }
  };

  const toggleReveal = (m: DayMatch) => {
    const { id } = m;
    if (m.shown) {
      setPeeked((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setRevealed((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        store.setRevealed(next);
        return next;
      });
      return;
    }
    if (m.state !== "completed") {
      setPeeked((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      // Fetch again so the peek shows the score as it is now, guarded against stale league/tournament switches.
      if (league && tournament) {
        const reqKey = matchLoadKeyRef.current;
        loadMatches(league, tournament.id, tz)
          .then((list) => {
            if (matchLoadKeyRef.current === reqKey) setMatches({ status: "ready", data: list });
          })
          .catch(() => {});
      }
      return;
    }
    setRevealed((prev) => {
      const next = new Set(prev);
      next.add(id);
      store.setRevealed(next);
      return next;
    });
  };

  const view = useMemo(
    () => (all && day ? buildDay(all, day, new Set([...revealed, ...peeked]), tz) : null),
    [all, day, revealed, peeked, tz],
  );
  const hasTable = useMemo(() => all?.some((m) => isTableBlock(m.block)) ?? false, [all]);
  const standings = useMemo(
    () => (all && view && day && hasTable ? buildStandings(all, view, day, tz) : []),
    [all, view, day, tz, hasTable],
  );
  const stages = useMemo(() => STAGES.filter((s) => all?.some((m) => stageOf(m.block) === s.id)), [all]);
  const activeStage =
    stages.find((s) => s.id === stage)?.id ?? (all && view && day ? stageForDay(all, view, day, tz) : null) ?? stages[0]?.id;
  const board = useMemo(() => {
    if (!all || !view || !day || !activeStage) return null;
    if (activeStage === "swiss") return buildSwiss(all, view, day, tz);
    return buildBracket(all.filter((m) => stageOf(m.block) === activeStage), view, day, tz);
  }, [all, view, day, tz, activeStage]);

  const error = tournaments.status === "error" ? tournaments.message : matches.status === "error" ? matches.message : null;
  const today = todayKey(tz);
  const nextDay = view?.nextDay && view.nextDay <= today ? view.nextDay : null;
  const completedToday = view?.matches.filter((m) => m.state === "completed") ?? [];
  const revealedCount = view?.matches.filter((m) => m.revealed).length ?? 0;
  const allCompletedRevealed = completedToday.length > 0 && completedToday.every((m) => m.revealed);
  const asOf = day
    ? `As of ${shortDate(day)}${revealedCount > 0 ? ` · ${revealedCount} revealed` : ""}`
    : "";
  const blocks = view ? [...new Set(view.matches.map((m) => m.block))] : [];

  const toggleRevealAll = () => {
    if (!view || !completedToday.length) return;
    const ids = view.matches.map((m) => m.id);
    if (allCompletedRevealed) {
      setPeeked((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      setRevealed((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        store.setRevealed(next);
        return next;
      });
    } else {
      setPeeked((prev) => {
        const next = new Set(prev);
        for (const m of completedToday) next.delete(m.id);
        return next;
      });
      setRevealed((prev) => {
        const next = new Set(prev);
        for (const m of completedToday) next.add(m.id);
        store.setRevealed(next);
        return next;
      });
    }
  };

  const onStageTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!stages.length) return;
    let nextIndex = -1;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % stages.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + stages.length) % stages.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = stages.length - 1;
    if (nextIndex === -1) return;
    e.preventDefault();
    const next = stages[nextIndex];
    setStage(next.id);
    document.getElementById(`stage-tab-${next.id}`)?.focus();
  };

  const matchDays = useMemo<MatchDay[]>(() => {
    if (!all) return [];
    const byDay = new Map<string, Set<string>>();
    for (const m of all) {
      const d = dayKey(m.start, tz);
      byDay.set(d, (byDay.get(d) ?? new Set()).add(m.block));
    }
    return tournamentDays(all, tz)
      .filter((d) => d <= today)
      .reverse()
      .map((day) => ({ day, blocks: [...(byDay.get(day) ?? [])] }));
  }, [all, today, tz]);

  const tournamentSelect = tournament && (
    <label className="select">
      <span className="sr-only">Tournament</span>
      <select value={tournament.id} onChange={(e) => chooseTournament(e.target.value)}>
        {tournaments.status === "ready" &&
          tournaments.data.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
      </select>
      <Icon name="chevron-down" size={14} />
    </label>
  );

  const singleColumn = !error && !asking && Boolean(view) && !hasTable;
  const upcomingEvent =
    tournaments.status === "ready" && tournaments.league === league
      ? tournaments.upcoming ?? tournaments.data.find((t) => t.startDate > today) ?? null
      : null;
  const isOffseason =
    league !== "demo" &&
    tournaments.status === "ready" &&
    tournaments.league === league &&
    !tournaments.data.some((t) => t.startDate <= today && today <= t.endDate) &&
    Boolean(tournament && tournament.endDate < today);
  const firstMatchDay = all && all.length ? dayKey(all[0].start, tz) : null;
  const lastMatchDay = all && all.length ? dayKey(all.at(-1)!.start, tz) : null;
  const upNext =
    all && view?.nextMatchDay
      ? all.filter((m) => dayKey(m.start, tz) === view.nextMatchDay && view.draw.has(m.id))
      : [];

  return (
    <>
      <header className="top">
        <div className="top-inner">
          <span className="mark">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand-mark.png" alt="" width={28} height={28} className="mark-icon" />
            <span>Fog of War</span>
          </span>
          <nav className="tabs" aria-label="Events">
            {[...LEAGUES, ...(demo ? [{ slug: "demo" as const, name: "Demo" }] : [])].map((l) => (
              <button
                key={l.slug}
                type="button"
                className="tab"
                aria-current={l.slug === league ? "page" : undefined}
                onClick={() => chooseLeague(l.slug)}
              >
                {l.name}
              </button>
            ))}
          </nav>
          <TimeZoneSelect value={tz} onChange={chooseTimeZone} />
        </div>
      </header>

      <main className={`main${singleColumn ? " main-single" : ""}`}>
        {error ? (
          <div className="notice" role="alert">
            <p className="notice-title">{error}</p>
            <button type="button" className="btn" onClick={() => location.reload()}>
              Try again
            </button>
          </div>
        ) : !view || !day || !tournament ? (
          <Loading />
        ) : asking ? (
          <WatchedPicker
            mode={asking === "manual" ? "jump" : "watched"}
            tournament={tournament}
            tournamentSelect={tournamentSelect}
            days={matchDays}
            today={today}
            currentDay={day}
            lastViewed={validSavedDay(tournament.id, today)}
            onPick={pickWatched}
            onResume={resumeDay}
            onCancel={asking === "manual" ? () => setAsking(null) : null}
          />
        ) : (
          <>
            <section className="day-col" aria-labelledby="day-title">
              {isOffseason && tournament && (
                <div className="offseason" role="status">
                  <span className="offseason-tag">Offseason</span>
                  <span>
                    {tournament.name} ended {shortDate(tournament.endDate)} — browsing spoiler-free replay.
                    {upcomingEvent && upcomingEvent.startDate > today && (
                      <>
                        {" "}
                        Next up: <b>{upcomingEvent.name}</b> ({shortDate(upcomingEvent.startDate)},{" "}
                        {daysUntil(upcomingEvent.startDate, today)}).
                      </>
                    )}
                  </span>
                </div>
              )}
              <div className="day-head">
                <div>
                  <h1 id="day-title">{longDate(day)}</h1>
                  <div className="day-sub">
                    {tournamentSelect}
                    {blocks.length > 0 && <span>{blocks.join(" · ")}</span>}
                  </div>
                </div>
                <div className="step">
                  <button
                    type="button"
                    className="btn icon"
                    aria-label="Jump to a day"
                    title="Jump to a day"
                    onClick={() => setAsking("manual")}
                  >
                    <Icon name="calendar" size={16} />
                  </button>
                  <button
                    type="button"
                    className="btn icon"
                    aria-label={view.prevDay ? `Previous day: ${shortDate(view.prevDay)}` : "No earlier days"}
                    disabled={!view.prevDay}
                    onClick={() => view.prevDay && goTo(view.prevDay)}
                  >
                    <Icon name="chevron-left" size={16} />
                  </button>
                  <button type="button" className="btn" disabled={!nextDay} onClick={() => nextDay && goTo(nextDay)}>
                    {nextDay ? `Next day: ${shortDate(nextDay)}` : "Next day"}
                    <Icon name="chevron-right" size={16} />
                  </button>
                </div>
              </div>

              {view.matches.length === 0 ? (
                <div className="empty">
                  {all?.length === 0 && tournament.endDate < today ? (
                    <>
                      <p className="empty-title">Schedule unavailable</p>
                      <p>Schedule archive for {tournament.name} isn&rsquo;t available from LoL Esports.</p>
                    </>
                  ) : all?.length === 0 ? (
                    <>
                      <p className="empty-title">No matches yet</p>
                      <p>{tournament.name} hasn&rsquo;t played any matches yet.</p>
                    </>
                  ) : lastMatchDay && day > lastMatchDay ? (
                    <>
                      <p className="empty-title">Tournament complete</p>
                      <p>
                        All {all?.length} matches of {tournament.name} are counted in the standings and stages below.
                      </p>
                      <div className="empty-actions">
                        <button type="button" className="btn" onClick={() => goTo(lastMatchDay)}>
                          <Icon name="chevron-left" size={16} />
                          Back to last match day ({shortDate(lastMatchDay)})
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="empty-title">{firstMatchDay && day < firstMatchDay ? "Before day one" : "Rest day"}</p>
                      {view.nextMatchDay && (
                        <>
                          <p>
                            Next match day: {longDate(view.nextMatchDay)}
                            {view.nextMatchDay > today && ` (${daysUntil(view.nextMatchDay, today)})`}
                          </p>
                          {view.nextMatchDay <= today && (
                            <div className="empty-actions">
                              <button type="button" className="btn gold" onClick={() => goTo(view.nextMatchDay!)}>
                                Jump to {shortDate(view.nextMatchDay)}
                                <Icon name="chevron-right" size={16} />
                              </button>
                            </div>
                          )}
                          {upNext.length > 0 && (
                            <div className="upnext">
                              <p className="upnext-title">Up next on {shortDate(view.nextMatchDay)}</p>
                              <ul className="upnext-list">
                                {upNext.map((m) => (
                                  <li key={m.id} className="upnext-item">
                                    <span className="upnext-time">
                                      {time(m.start, tz)} · Bo{m.bestOf}
                                    </span>
                                    <span className="upnext-teams">
                                      <Logo team={m.teams[0]} size={20} />
                                      <span>{m.teams[0].name}</span>
                                      <span className="upnext-vs">vs</span>
                                      <span>{m.teams[1].name}</span>
                                      <Logo team={m.teams[1]} size={20} />
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <>
                  <div className="progress">
                    <span>
                      <b>
                        {revealedCount} of {view.matches.length}
                      </b>{" "}
                      revealed
                    </span>
                    <span className="bar" aria-hidden="true">
                      <i style={{ width: `${(revealedCount / view.matches.length) * 100}%` }} />
                    </span>
                    {completedToday.length > 0 && (
                      <button type="button" className="btn ghost progress-btn" onClick={toggleRevealAll}>
                        {allCompletedRevealed ? "Hide all" : "Reveal all"}
                      </button>
                    )}
                  </div>
                  <ol className="matches">
                    {view.matches.map((m) => (
                      <MatchRow key={m.id} m={m} tz={tz} onToggle={() => toggleReveal(m)} />
                    ))}
                  </ol>
                </>
              )}
            </section>

            {board && activeStage && (
              <section className="swiss" aria-labelledby="stages-heading">
                <h2 id="stages-heading" className="sr-only">
                  Stages
                </h2>
                <div className="swiss-head">
                  <div className="side-tabs stage-tabs" role="tablist" aria-label="Tournament stages">
                    {stages.map((st, index) => (
                      <button
                        key={st.id}
                        id={`stage-tab-${st.id}`}
                        type="button"
                        role="tab"
                        aria-selected={st.id === activeStage}
                        aria-controls={`stage-panel-${st.id}`}
                        tabIndex={st.id === activeStage ? 0 : -1}
                        onClick={() => setStage(st.id)}
                        onKeyDown={(e) => onStageTabKeyDown(e, index)}
                      >
                        {st.name}
                      </button>
                    ))}
                  </div>
                  <span className="swiss-asof">{asOf}</span>
                </div>
                <div id={`stage-panel-${activeStage}`} role="tabpanel" aria-labelledby={`stage-tab-${activeStage}`}>
                  <StageBoard key={`${tournament.id}-${activeStage}`} board={board} scrollKey={`${day}-${activeStage}`} />
                </div>
              </section>
            )}

            {hasTable && (
              <div className="side-wrap">
                <aside className="side" aria-label="Standings">
                  <div className="side-tabs">
                    <h2 className="side-title">Standings</h2>
                  </div>
                  <p className="note">{asOf}</p>
                  <Standings rows={standings} />
                </aside>
              </div>
            )}
          </>
        )}
      </main>

      <footer className="foot">
        <p>
          Fog of War isn&rsquo;t endorsed by Riot Games and doesn&rsquo;t reflect the views or opinions of Riot Games or
          anyone officially involved in producing or managing Riot Games properties. Riot Games and all associated
          properties are trademarks or registered trademarks of Riot Games, Inc.
        </p>
        <p>Visits are counted anonymously with Vercel Web Analytics. No cookies, no ads.</p>
      </footer>
    </>
  );
}

function Logo({ team, size }: { team: Team | null; size: number }) {
  if (!team || !team.image || isTbd(team)) {
    return <span className="logo logo-tbd" style={{ width: size, height: size }} aria-hidden="true" />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="logo" src={team.image} alt="" width={size} height={size} loading="lazy" decoding="async" />;
}

function MatchRow({ m, tz, onToggle }: { m: DayMatch; tz: string; onToggle: () => void }) {
  const concealed = m.teamsConcealed;
  const side = (i: 0 | 1) => {
    const t = concealed ? null : m.teams[i];
    const lost = m.revealed && m.result?.winner !== i;
    return (
      <div className={`team${i === 1 ? " team-r" : ""}${lost ? " team-lost" : ""}`}>
        <Logo team={t} size={40} />
        <div className="team-text">
          <span className="team-name">{t ? t.name : "TBD"}</span>
          <span className="team-code">{t?.code}</span>
        </div>
      </div>
    );
  };

  return (
    <li className={`match${m.revealed ? " match-revealed" : ""}`}>
      <div className="meta">
        <span className="meta-time">
          {time(m.start, tz)}
          {isAfterMidnight(m.start, tz) && (
            <span className="meta-next">
              {new Date(m.start).toLocaleDateString("en-GB", { weekday: "short", timeZone: tz })}
            </span>
          )}
        </span>
        <span className="meta-format">Bo{m.bestOf}</span>
      </div>
      {side(0)}
      <div className="score">
        {m.revealed && m.result ? (
          <span className="score-value" aria-label={`${m.result.wins[0]} to ${m.result.wins[1]}`}>
            <span className={m.result.winner === 0 ? "" : "score-lost"}>{m.result.wins[0]}</span>
            <span className="score-dash">–</span>
            <span className={m.result.winner === 1 ? "" : "score-lost"}>{m.result.wins[1]}</span>
          </span>
        ) : m.shown && m.liveWins ? (
          <span className="score-live">
            <span className="score-value" aria-label={`${m.liveWins[0]} to ${m.liveWins[1]}, in progress`}>
              <span>{m.liveWins[0]}</span>
              <span className="score-dash">–</span>
              <span>{m.liveWins[1]}</span>
            </span>
            <span className="score-note">Live</span>
          </span>
        ) : m.shown ? (
          <span className="score-locked score-pending">No result yet</span>
        ) : (
          <span className="score-locked">
            <Icon name="lock" size={14} />
            vs
          </span>
        )}
      </div>
      {side(1)}
      <div className="act">
        {concealed ? (
          <span className="hint">Reveal the earlier match</span>
        ) : m.shown ? (
          <button type="button" className="btn ghost" onClick={onToggle}>
            Hide result
          </button>
        ) : (
          <button type="button" className="btn gold" onClick={onToggle}>
            Show result
          </button>
        )}
      </div>
    </li>
  );
}

function Standings({ rows }: { rows: ReturnType<typeof buildStandings> }) {
  if (!rows.length) return <p className="side-empty">No games played yet.</p>;
  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col" className="c-rank">
            #
          </th>
          <th scope="col">Team</th>
          <th scope="col" className="c-num">
            W–L
          </th>
          <th scope="col" className="c-status">
            <span className="sr-only">Status</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.team.code} className={r.status === "eliminated" ? "row-out" : ""}>
            <td className="c-rank">{r.rank}</td>
            <td>
              <span className="table-team">
                <Logo team={r.team} size={22} />
                {r.team.name}
              </span>
            </td>
            <td className="c-num">
              {r.wins}–{r.losses}
            </td>
            <td className="c-status">
              {r.status === "qualified" && <span className="tag tag-in">Qualified</span>}
              {r.status === "eliminated" && <span className="tag tag-out">Out</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Loading() {
  return (
    <div className="loading" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading schedule</span>
      <div className="day-col">
        <div className="sk sk-title" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="sk sk-row" />
        ))}
      </div>
      <div className="side">
        <div className="sk sk-table" />
      </div>
    </div>
  );
}
