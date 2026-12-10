import { useMemo, useRef, useState } from 'react';
import type { ItemAnalysis } from '../types';
import { actionLine, copyText } from '../lib/action';
import { formatDate } from '../lib/text';
import { CheckIcon, CopyIcon } from './Icons';

interface ItemCardProps {
  analysis: ItemAnalysis;
  onOpen: (id: string) => void;
  onDismiss: (entry: ItemAnalysis) => void;
}

/**
 * Compact alert card sorted by urgency by the parent list. Shows severity,
 * the exploited tag, a truncated title/summary, one derived action line,
 * and View fix / Copy command (verified templates only) / I've updated this.
 */
export function ItemCard({ analysis, onOpen, onDismiss }: ItemCardProps) {
  const { item, matches, strongest } = analysis;
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const action = useMemo(() => actionLine(analysis), [analysis]);
  const techs = matches.map((match) => match.technology.name);
  const shownTechs = strongest === 'strong' ? techs.slice(0, 3) : techs.slice(0, 2);
  const extraTechs = techs.length - shownTechs.length;

  const copyCommand = async () => {
    if (!action.command) return;
    const ok = await copyText(action.command);
    setCopyState(ok ? 'copied' : 'failed');
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState('idle'), 1800);
  };

  return (
    <li>
      <article className={`alert-card sev-frame-${item.severity}`}>
        <span className={`severity-bar sev-${item.severity}`} aria-hidden="true" />
        <div className="alert-main">
          <div className="alert-top">
            <span className={`badge sev-${item.severity}`}>{item.severity}</span>
            {item.activelyExploited && <span className="badge badge-danger">Actively exploited</span>}
            {item.cve && <span className="badge badge-mono">{item.cve}</span>}
            {shownTechs.map((name) => (
              <span className={`badge badge-tech${strongest === 'text' ? ' badge-soft' : ''}`} key={name}>
                {name}
              </span>
            ))}
            {extraTechs > 0 && <span className="badge badge-muted">+{extraTechs}</span>}
            {item.stale && <span className="badge badge-muted">cached</span>}
            <span className="alert-date">{formatDate(item.published)}</span>
          </div>

          <button type="button" className="alert-title-btn" onClick={() => onOpen(item.id)}>
            <span className="alert-title" title={item.title}>
              {item.title}
            </span>
          </button>

          <p className="alert-summary" title={item.summary}>
            {item.summary}
          </p>

          <p className="alert-action" title={action.text}>
            <strong>Action:</strong> {action.text}
          </p>

          <div className="alert-foot">
            <span className="alert-meta">
              {item.sourceName}
              {item.cvss !== null && <> · CVSS {item.cvss.toFixed(1)}</>}
              {item.dueDate && <> · due {formatDate(item.dueDate)}</>}
            </span>
            <div className="alert-buttons">
              <button type="button" className="btn btn-small primary" onClick={() => onOpen(item.id)}>
                View fix
              </button>
              {action.command && (
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => void copyCommand()}
                  title={action.command}
                >
                  {copyState === 'copied' ? (
                    <>
                      <CheckIcon size={13} /> Copied
                    </>
                  ) : copyState === 'failed' ? (
                    'Copy failed'
                  ) : (
                    <>
                      <CopyIcon size={13} /> Copy command
                    </>
                  )}
                </button>
              )}
              <button type="button" className="btn btn-small ghost" onClick={() => onDismiss(analysis)}>
                I&rsquo;ve updated this
              </button>
            </div>
          </div>
        </div>
      </article>
    </li>
  );
}
