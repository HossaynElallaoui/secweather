import { describe, expect, it } from 'vitest';
import { actionLine, pickCheckCommand, templateFor } from '../src/lib/action';
import { BUILT_IN_TECHNOLOGIES } from '../src/lib/data';
import { analyzeItems } from '../src/lib/match';
import type { RemediationTemplate } from '../src/types';
import { affected, makeItem, makeTech } from './helpers';

const windowsTech = BUILT_IN_TECHNOLOGIES.find((tech) => tech.id === 'windows');
const fakeTemplate: RemediationTemplate = {
  schemaVersion: 1,
  id: 'fake',
  technology: 'fake',
  verified: true,
  lastReviewed: '2026-12-10',
  officialUrl: 'https://example.com/security',
  check: { windows: 'winver', linux: null, macos: null, any: 'About page' },
  fixSteps: ['Do the verified fix step.'],
  workaround: [],
};

function firstEntry(items: Parameters<typeof analyzeItems>[0], techs = [makeTech()]) {
  const [entry] = analyzeItems(items, techs);
  if (!entry) throw new Error('expected an analysis entry');
  return entry;
}

describe('actionLine', () => {
  it('prefers the vendor/CISA action stored on the item', () => {
    const entry = firstEntry([
      makeItem({ action: 'Apply vendor patch now.', severity: 'critical', affected: [affected()] }),
    ]);
    expect(actionLine(entry).text).toBe('Apply vendor patch now.');
    expect(actionLine(entry).command).toBeNull();
  });

  it('falls back to the vendor due date, then a verified template step', () => {
    if (!windowsTech) throw new Error('windows tech missing');
    const withDueDate = firstEntry(
      [
        makeItem({
          dueDate: '2026-12-20T00:00:00.000Z',
          affected: [affected({ product: 'Windows' })],
        }),
      ],
      [windowsTech],
    );
    expect(actionLine(withDueDate).text).toMatch(/^Patch by /);

    const templated = firstEntry([makeItem({ affected: [affected({ product: 'Windows' })] })], [windowsTech]);
    const action = actionLine(templated, 'Win32');
    expect(templateFor(templated)).not.toBeNull();
    expect(action.text).toBe('Open Settings > Windows Update and select Check for updates.');
    expect(action.command).toBe('winver');
  });

  it('uses severity-based prompts when no real action data exists', () => {
    const low = firstEntry([makeItem({ severity: 'low', affected: [affected()] })]);
    expect(actionLine(low).text).toBe('Review when convenient.');

    const unknown = firstEntry([makeItem({ severity: 'unknown', affected: [affected()] })]);
    expect(actionLine(unknown).text).toBe('Review manually — severity unknown.');

    const exploited = firstEntry([
      makeItem({ severity: 'high', activelyExploited: true, affected: [affected()] }),
    ]);
    expect(actionLine(exploited).text).toBe('Patch now.');
  });
});

describe('pickCheckCommand', () => {
  it('prefers the detected platform, then any, then other platforms', () => {
    expect(pickCheckCommand(fakeTemplate, 'Win32')).toBe('winver');
    expect(pickCheckCommand(fakeTemplate, 'Linux x86_64')).toBe('About page');
    expect(pickCheckCommand(fakeTemplate, 'MacIntel')).toBe('About page');
    expect(pickCheckCommand(fakeTemplate, '')).toBe('About page');
  });

  it('returns null without a template or any command', () => {
    expect(pickCheckCommand(null, 'Win32')).toBeNull();
    expect(pickCheckCommand({ ...fakeTemplate, check: { windows: null } }, 'Win32')).toBeNull();
  });
});
