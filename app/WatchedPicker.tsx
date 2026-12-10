import type { Tournament } from "@/lib/types";

export type MatchDay = { day: string; blocks: string[] };

const label = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

export function WatchedPicker({
  mode,
  tournament,
  tournamentSelect,
  days,
  today,
  currentDay,
  lastViewed,
  onPick,
  onResume,
  onCancel,
}: {
  mode: "watched" | "jump";
  tournament: Tournament;
  tournamentSelect: React.ReactNode;
  /** Every day up to today, newest first, with its stages. Dates and stage names only: nothing here can spoil. */
  days: MatchDay[];
  today: string;
  currentDay: string | null;
  lastViewed: string | null;
  onPick: (day: string | null) => void;
  onResume: (day: string) => void;
  onCancel: (() => void) | null;
}) {
  const isJump = mode === "jump";
  const isArchived = tournament.endDate < today;
  const resumeDay = !isJump && lastViewed && days.some((d) => d.day === lastViewed) ? lastViewed : null;

  return (
    <section className="picker" aria-labelledby="picker-title">
      <div className="picker-head">
        <h1 id="picker-title">{isJump ? "Jump to a day" : "What’s the last day you watched?"}</h1>
        <p className="picker-sub">
          {isJump
            ? "Matches on the day you choose stay hidden; earlier days count toward standings."
            : "We’ll open the next match day with its scores hidden."}
        </p>
        <div className="picker-tournament">{tournamentSelect}</div>
      </div>

      {days.length === 0 ? (
        <p className="side-empty">
          {isArchived
            ? `Schedule archive for ${tournament.name} isn’t available from LoL Esports.`
            : `${tournament.name} hasn’t played any matches yet.`}
        </p>
      ) : (
        <ol className="picker-days">
          {days.map(({ day, blocks }) => (
            <li key={day}>
              <button type="button" className="picker-day" onClick={() => onPick(day)}>
                <span className="picker-date">{label(day)}</span>
                <span className="picker-stage">{blocks.length ? blocks.join(" · ") : "No matches"}</span>
                {isJump && day === currentDay && <span className="picker-last">Current day</span>}
              </button>
            </li>
          ))}
        </ol>
      )}

      <div className="picker-foot">
        {resumeDay && (
          <button type="button" className="btn gold" onClick={() => onResume(resumeDay)}>
            Resume {label(resumeDay)}
          </button>
        )}
        {days.length > 0 && (
          <button type="button" className="btn" onClick={() => onPick(null)}>
            Start from day one
          </button>
        )}
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}
