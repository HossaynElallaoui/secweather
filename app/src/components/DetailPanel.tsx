import { useState } from 'react';
import type { ItemAnalysis, VersionVerdict } from '../types';
import { getRemediation } from '../lib/data';
import { evaluateAffectedVersion } from '../lib/version';
import { formatDate } from '../lib/text';
import { openExternal } from '../lib/platform';
import { AlertIcon, CheckIcon, CloseIcon, ExternalIcon } from './Icons';

interface DetailPanelProps {
  analysis: ItemAnalysis;
  versions: Record<string, string>;
  onVersion: (id: string, value: string) => void;
  onClose: () => void;
}

const PLATFORM_LABEL: Record<string, string> = {
  windows: 'Windows',
  linux: 'Linux',
  macos: 'macOS',
  any: 'Any OS',
};

export function DetailPanel({ analysis, versions, onVersion, onClose }: DetailPanelProps) {
  const { item, matches } = analysis;
  const [templateTechId, setTemplateTechId] = useState<string | null>(null);

  const withTemplates = matches
    .map((match) => ({ match, template: getRemediation(match.technology) }))
    .filter((entry): entry is { match: (typeof matches)[number]; template: NonNullable<ReturnType<typeof getRemediation>> } =>
      entry.template !== null,
    );
  const active = withTemplates.find((entry) => entry.match.technology.id === templateTechId) ?? withTemplates[0] ?? null;

  return (
    <div className="overlay drawer-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={item.title}>
        <header className="drawer-head">
          <div className="drawer-badges">
            <span className={`badge sev-${item.severity}`}>{item.severity}</span>
            {item.activelyExploited && <span className="badge badge-danger">actively exploited</span>}
            {item.kind === 'news' && <span className="badge badge-muted">news</span>}
            {item.stale && <span className="badge badge-muted">cached</span>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details">
            <CloseIcon />
          </button>
        </header>

        <div className="drawer-body">
          <h2 className="drawer-title">{item.title}</h2>
          <p className="drawer-meta">
            {item.sourceName} <span className="dot-sep" /> {formatDate(item.published)}
            {item.cve && <><span className="dot-sep" /><span className="mono">{item.cve}</span></>}
            {item.cvss !== null && <><span className="dot-sep" /><span>CVSS {item.cvss.toFixed(1)}</span></>}
          </p>

          <p className="drawer-summary">{item.summary}</p>

          {item.action && (
            <section className="callout callout-danger">
              <AlertIcon />
              <div>
                <strong>Required action</strong>
                <p>{item.action}</p>
                {item.dueDate && <p className="muted">Vendor/CISA due date: {formatDate(item.dueDate)}</p>}
              </div>
            </section>
          )}

          <section className="section">
            <h3>Why you see this</h3>
            {matches.length === 0 && (
              <p className="muted">This item is not linked to your selected technologies. Showing source details only.</p>
            )}
            {matches.length > 0 && (
              <ul className="match-list">
                {matches.map((match) => {
                  const version = versions[match.technology.id]?.trim() ?? '';
                  const verdict: VersionVerdict = version
                    ? evaluateAffectedVersion(version, item.affected)
                    : 'unknown';
                  return (
                    <li key={match.technology.id} className="match">
                      <div className="match-head">
                        <strong>{match.technology.name}</strong>
                        <span className={`badge ${match.strength === 'strong' ? 'badge-tech' : 'badge-soft'}`}>
                          {match.strength === 'strong' ? 'matches affected product' : 'mentioned in text'}
                        </span>
                      </div>
                      <p className="muted small">{match.evidence.join(' · ')}</p>
                      <div className="version-row">
                        <label>
                          <span>Your version</span>
                          <input
                            type="text"
                            value={version}
                            placeholder="e.g. 1.2.3"
                            onChange={(event) => onVersion(match.technology.id, event.target.value)}
                          />
                        </label>
                        {verdict !== 'unknown' && (
                          <span className={`verdict verdict-${verdict}`}>
                            {verdict === 'affected' ? (
                              <><AlertIcon size={15} /> may be affected</>
                            ) : (
                              <><CheckIcon size={15} /> outside affected range</>
                            )}
                          </span>
                        )}
                      </div>
                      {verdict === 'unknown' && (
                        <p className="muted tiny">
                          {version ? 'The published version data is not specific enough to decide. Check manually.' : 'Enter your version to compare it with the published affected range.'}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="section">
            <h3>Remediation</h3>
            {withTemplates.length > 1 && (
              <div className="chips">
                {withTemplates.map(({ match }) => (
                  <button
                    type="button"
                    key={match.technology.id}
                    className={`chip${active?.match.technology.id === match.technology.id ? ' chip-active' : ''}`}
                    onClick={() => setTemplateTechId(match.technology.id)}
                  >
                    {match.technology.name}
                  </button>
                ))}
              </div>
            )}

            {active ? (
              <>
                <div className="template-head">
                  <span className="verified">
                    <CheckIcon size={15} /> Verified template · reviewed {active.template.lastReviewed}
                  </span>
                </div>

                <h4>Check your version</h4>
                <ul className="code-list">
                  {Object.entries(active.template.check)
                    .filter(([, command]) => Boolean(command))
                    .map(([platform, command]) => (
                      <li key={platform}>
                        <span className="code-label">{PLATFORM_LABEL[platform] ?? platform}</span>
                        <code>{command}</code>
                      </li>
                    ))}
                </ul>

                <h4>Fix steps</h4>
                <ol className="steps">
                  {active.template.fixSteps.map((step) => <li key={step}>{step}</li>)}
                </ol>

                {active.template.workaround.length > 0 && (
                  <>
                    <h4>If you cannot patch yet</h4>
                    <ul className="bullets">
                      {active.template.workaround.map((step) => <li key={step}>{step}</li>)}
                    </ul>
                  </>
                )}

                {active.template.notes && <p className="note">{active.template.notes}</p>}
              </>
            ) : (
              <div className="callout callout-warn">
                <AlertIcon />
                <div>
                  <strong>No verified remediation template</strong>
                  <p>
                    {matches.length > 0
                      ? `There is no verified fix template for ${matches.map((match) => match.technology.name).join(', ')}. We won't guess. Use the official advisory and follow the vendor instructions.`
                      : 'This item is not matched to a technology you selected. Use the official advisory for details.'}
                  </p>
                </div>
              </div>
            )}
          </section>

          {item.affected.length > 0 && (
            <section className="section">
              <h3>Affected products</h3>
              <ul className="products">
                {item.affected.slice(0, 12).map((entry, index) => (
                  <li key={`${entry.product}-${index}`}>
                    <strong>{entry.vendor ? `${entry.vendor} ${entry.product}` : entry.product}</strong>
                    {entry.versions.length > 0 && <span className="mono"> {entry.versions.join(', ')}</span>}
                    {entry.fixedIn.length > 0 && <span className="fixed"> fixed in {entry.fixedIn.join(', ')}</span>}
                    {entry.ecosystem && <span className="badge badge-muted">{entry.ecosystem}</span>}
                  </li>
                ))}
              </ul>
              {item.cwes.length > 0 && <p className="muted small">Weaknesses: {item.cwes.join(', ')}</p>}
            </section>
          )}
        </div>

        <footer className="drawer-foot">
          <button type="button" className="btn primary" onClick={() => void openExternal(item.url)}>
            Read advisory <ExternalIcon />
          </button>
          {active && active.template.officialUrl !== item.url && (
            <button type="button" className="btn" onClick={() => void openExternal(active.template.officialUrl)}>
              Vendor security page <ExternalIcon />
            </button>
          )}
        </footer>
      </aside>
    </div>
  );
}
