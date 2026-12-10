import type { Severity } from '../types';
import { SearchIcon } from './Icons';

export type SeverityFilter = Severity | 'all';

interface FilterBarProps {
  query: string;
  onQuery: (value: string) => void;
  severity: SeverityFilter;
  onSeverity: (value: SeverityFilter) => void;
  exploitedOnly: boolean;
  onExploitedOnly: (value: boolean) => void;
  source: string;
  onSource: (value: string) => void;
  sources: Array<{ id: string; name: string }>;
  resultCount: number;
}

const SEVERITIES: Array<{ value: SeverityFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
];

export function FilterBar(props: FilterBarProps) {
  return (
    <div className="filters">
      <label className="search">
        <SearchIcon />
        <input
          type="search"
          value={props.query}
          placeholder="Search title, CVE, product…"
          onChange={(event) => props.onQuery(event.target.value)}
          aria-label="Search items"
        />
      </label>

      <div className="filter-row">
        <div className="chips" role="group" aria-label="Severity filter">
          {SEVERITIES.map((option) => (
            <button
              type="button"
              key={option.value}
              className={`chip${props.severity === option.value ? ' chip-active' : ''}`}
              onClick={() => props.onSeverity(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>

        <label className="toggle">
          <input
            type="checkbox"
            checked={props.exploitedOnly}
            onChange={(event) => props.onExploitedOnly(event.target.checked)}
          />
          <span>Exploited only</span>
        </label>

        <select
          className="select"
          value={props.source}
          onChange={(event) => props.onSource(event.target.value)}
          aria-label="Filter by source"
        >
          <option value="all">All sources</option>
          {props.sources.map((source) => (
            <option key={source.id} value={source.id}>{source.name}</option>
          ))}
        </select>

        <span className="result-count">{props.resultCount} shown</span>
      </div>
    </div>
  );
}
