declare global {
  interface Window {
    OWA?: {
      score?: (value: number, opts?: { unit?: string; board?: string }) => void;
      open?: (url: string) => boolean;
    };
  }
}

let lastReportedPts = -1;

export function reportContractorScore(score: number): void {
  if (score <= 0 || score === lastReportedPts) return;
  lastReportedPts = score;
  try {
    window.OWA?.score?.(score, { unit: 'pts', board: 'contractor-score' });
  } catch {
    // Offline or standalone browser mode
  }
}

export function reportEscapeSpeedrun(elapsedSec: number): void {
  const ms = Math.max(1000, Math.round(elapsedSec * 1000));
  try {
    window.OWA?.score?.(ms, { unit: 'ms', board: 'escape-speedrun' });
  } catch {
    // Offline or standalone browser mode
  }
}

/** The arcade's frame blocks new tabs, so its own script opens the address there. False means: use the plain link. */
export function openOnArcade(url: string): boolean {
  if (typeof window.OWA?.open !== 'function') return false;
  return window.OWA.open(url);
}

export function resetScoreReporter(): void {
  lastReportedPts = -1;
}
