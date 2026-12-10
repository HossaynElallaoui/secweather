import { useMemo, useState } from 'react';
import type { Technology } from '../types';
import { SearchIcon } from './Icons';

interface TechnologyPickerProps {
  technologies: Technology[];
  selected: string[];
  onToggle: (id: string) => void;
  versions?: Record<string, string>;
  onVersion?: (id: string, value: string) => void;
  compact?: boolean;
}

export function TechnologyPicker({ technologies, selected, onToggle, versions, onVersion, compact }: TechnologyPickerProps) {
  const [query, setQuery] = useState('');

  const grouped = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? technologies.filter((tech) =>
          [tech.name, tech.category, tech.vendor ?? '', ...(tech.products ?? []), ...tech.aliases]
            .join(' ')
            .toLowerCase()
            .includes(needle),
        )
      : technologies;
    const map = new Map<string, Technology[]>();
    for (const tech of filtered) {
      const list = map.get(tech.category) ?? [];
      list.push(tech);
      map.set(tech.category, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [technologies, query]);

  return (
    <div className={`picker${compact ? ' picker-compact' : ''}`}>
      <label className="search picker-search">
        <SearchIcon />
        <input
          type="search"
          value={query}
          placeholder="Search technologies (Windows, nginx, WordPress…)"
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search technologies"
        />
      </label>

      <div className="picker-scroll">
        {grouped.length === 0 && <p className="muted pad">No technology matches “{query}”.</p>}
        {grouped.map(([category, items]) => (
          <section key={category} className="picker-group">
            <h4>{category}</h4>
            <div className="picker-items">
              {items.map((tech) => {
                const checked = selected.includes(tech.id);
                return (
                  <div key={tech.id} className={`pick${checked ? ' pick-on' : ''}`}>
                    <label className="pick-label">
                      <input type="checkbox" checked={checked} onChange={() => onToggle(tech.id)} />
                      <span className="pick-check" aria-hidden="true">{checked ? '✓' : ''}</span>
                      <span className="pick-name">{tech.name}</span>
                    </label>
                    {checked && onVersion && (
                      <input
                        className="version-input"
                        type="text"
                        value={versions?.[tech.id] ?? ''}
                        placeholder="your version (optional)"
                        aria-label={`Installed version of ${tech.name}`}
                        onChange={(event) => onVersion(tech.id, event.target.value)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
