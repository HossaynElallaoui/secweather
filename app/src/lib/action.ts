import type { ItemAnalysis, RemediationTemplate } from '../types';
import { getRemediation } from './data';
import { formatDate } from './text';

export interface ItemAction {
  /** One-line next action derived from real item/template data. */
  text: string;
  /** Verified-template check command for this platform, or null. */
  command: string | null;
  template: RemediationTemplate | null;
}

/** First verified remediation template among the item's matched technologies. */
export function templateFor(entry: ItemAnalysis): RemediationTemplate | null {
  for (const match of entry.matches) {
    const template = getRemediation(match.technology);
    if (template) return template;
  }
  return null;
}

/**
 * Pick the check command for a platform hint such as "Win32", "Linux x86_64"
 * or "MacIntel". Prefers the detected platform, then `any`, then the first
 * command the verified template declares. Never invents a command.
 */
export function pickCheckCommand(
  template: RemediationTemplate | null,
  platformHint = '',
): string | null {
  if (!template) return null;
  const hint = platformHint.toLowerCase();
  const preferred = hint.includes('win')
    ? 'windows'
    : hint.includes('linux')
      ? 'linux'
      : hint.includes('mac')
        ? 'macos'
        : null;
  const candidates = [...new Set([preferred, 'any', 'windows', 'linux', 'macos'].filter(Boolean) as string[])];
  for (const key of candidates) {
    const command = template.check[key];
    if (command) return command;
  }
  for (const command of Object.values(template.check)) {
    if (command) return command;
  }
  return null;
}

export function detectPlatformHint(): string {
  if (typeof navigator === 'undefined') return '';
  return `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
}

/**
 * The single action line shown on cards and the widget. Priority: the
 * vendor/CISA required action stored on the item, the vendor due date, the
 * first step of a verified remediation template, then a severity-based
 * prompt. All inputs are real feed/template data; nothing is fabricated
 * per-CVE.
 */
export function actionLine(entry: ItemAnalysis, platformHint?: string): ItemAction {
  const { item } = entry;
  const template = templateFor(entry);
  const command = pickCheckCommand(template, platformHint ?? detectPlatformHint());

  let text: string;
  if (item.action) {
    text = item.action;
  } else if (item.dueDate) {
    text = `Patch by ${formatDate(item.dueDate)}.`;
  } else if (template?.fixSteps[0]) {
    text = template.fixSteps[0];
  } else if (item.activelyExploited || item.severity === 'critical') {
    text = 'Patch now.';
  } else if (item.severity === 'high') {
    text = 'Patch soon.';
  } else if (item.severity === 'medium') {
    text = 'Patch soon — review this week.';
  } else if (item.severity === 'low') {
    text = 'Review when convenient.';
  } else {
    text = 'Review manually — severity unknown.';
  }

  return { text, command, template };
}

/** Copy text to the clipboard (WebView2/Clipboard API with a textarea fallback). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
