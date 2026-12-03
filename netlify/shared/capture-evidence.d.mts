export type CaptureLine = { text: string; x?: number; y?: number };
export function sortCaptureLines<T extends CaptureLine>(lines: T[]): T[];
export function selectCaptureEvidence(lines: CaptureLine[]): CaptureLine[];
export function readCaptureEvidence(input: unknown): string;
export function matchCaptureMailSentDate(line: string): RegExpExecArray | null;
