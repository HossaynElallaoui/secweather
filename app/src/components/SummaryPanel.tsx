import type { DailyAlertCount } from '../lib/status';
import type { WeatherReport } from '../types';
import { CloudIcon, StormIcon, SunIcon, UnknownIcon } from './Icons';

interface SummaryPanelProps {
  report: WeatherReport;
  daily: DailyAlertCount[];
  selectedDay: string | null;
  onSelectDay: (dayKey: string) => void;
  watchedNames: string[];
  onEditWatched: () => void;
}

/**
 * Left-hand summary: large weather icon, status, one-line reason, the real
 * per-day alert counts for the last week (observed, never predicted), and
 * the watched-technologies list.
 */
export function SummaryPanel({ report, daily, selectedDay, onSelectDay, watchedNames, onEditWatched }: SummaryPanelProps) {
  const Icon =
    report.status === 'storm'
      ? StormIcon
      : report.status === 'cloudy'
        ? CloudIcon
        : report.status === 'unknown'
          ? UnknownIcon
          : SunIcon;

  const total = daily.reduce((sum, day) => sum + day.count, 0);
  const max = Math.max(1, ...daily.map((day) => day.count));

  return (
    <section className={`summary-panel weather-${report.status}`} aria-live="polite">
      <div className="summary-icon">
        <Icon size={118} />
      </div>
      <div className="summary-status" title={report.detail}>
        {report.headline}
      </div>
      <p className="summary-reason" title={report.detail}>
        {report.detail}
      </p>

      <div className="summary-counts">
        <span>
          <strong>{report.relevant}</strong> relevant
        </span>
        {report.critical > 0 && (
          <span className="count-critical">
            <strong>{report.critical}</strong> critical
          </span>
        )}
        {report.exploited > 0 && (
          <span className="count-exploited">
            <strong>{report.exploited}</strong> exploited
          </span>
        )}
        {report.unknown > 0 && (
          <span>
            <strong>{report.unknown}</strong> unknown severity
          </span>
        )}
      </div>

      <div className="daily">
        <div className="daily-head">
          <h3>Last 7 days</h3>
          <span>{total === 0 ? 'No alerts' : `${total} ${total === 1 ? 'alert' : 'alerts'}`}</span>
        </div>
        <p className="daily-hint">Select a day to filter the list.</p>
        <div className="day-chart" role="group" aria-label="Filter alerts by day. Alerts per day for the last 7 days.">
          {daily.map((day) => (
            <button
              type="button"
              key={day.key}
              className={`day-col${day.isToday ? ' day-today' : ''}${selectedDay === day.key ? ' day-selected' : ''}`}
              onClick={() => onSelectDay(day.key)}
              aria-pressed={selectedDay === day.key}
              aria-label={`${day.label}: ${day.count} ${day.count === 1 ? 'alert' : 'alerts'}. ${selectedDay === day.key ? 'Clear the day filter.' : 'Filter to this day.'}`}
              title={`${day.label}: ${day.count}`}
            >
              <span className="day-count">{day.count > 0 ? day.count : ''}</span>
              <span className="day-bar-track">
                <span
                  className="day-bar"
                  style={{ height: `${Math.max(4, Math.round((day.count / max) * 100))}%` }}
                />
              </span>
              <span className="day-label">{day.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="summary-watch">
        <div className="summary-watch-head">
          <h3>Watching</h3>
          <button type="button" className="linklike" onClick={onEditWatched}>
            Edit
          </button>
        </div>
        {watchedNames.length === 0 ? (
          <button type="button" className="watch-empty" onClick={onEditWatched}>
            Nothing selected yet — choose your technologies
          </button>
        ) : (
          <ul className="watch-list" title={watchedNames.join(', ')}>
            {watchedNames.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
