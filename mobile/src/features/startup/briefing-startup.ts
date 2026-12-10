// Tracks the data section only. The verified-account shell is usable while briefing loads or retries.
export function initialBriefingState(hasBriefing: boolean, error: string) {
  return hasBriefing ? 'ready' : error ? 'error' : 'loading';
}
