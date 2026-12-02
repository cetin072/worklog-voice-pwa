import { sortCaptureLines, type CaptureLine } from '../../../../netlify/shared/capture-evidence.mjs';

/** Provider contract isolates ML Kit types/imports from UI and input policy. */
export async function recognizeCaptureLines(localUri: string): Promise<CaptureLine[]> {
  if (!localUri.startsWith('file://')) throw new Error('CAPTURE_LOCAL_FILE_REQUIRED');
  const provider = await import('rn-mlkit-ocr');
  const result = await provider.recognizeText(localUri, 'korean');
  const lines = result.blocks.flatMap(block => block.lines.map(({ text, frame }) => ({
    text, ...(frame?.height > 0 ? { x: frame.x, y: frame.y } : {}),
  })));
  return sortCaptureLines(lines);
}

export type CaptureOcr = (localUri: string) => Promise<string>;
export const recognizeCapture: CaptureOcr = async localUri =>
  (await recognizeCaptureLines(localUri)).map(line => line.text).join('\n').trim();
