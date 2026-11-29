type LinkPart = { text: string; url?: string };

function webUrl(value: string) {
  if (!/^https?:\/\//i.test(value) || value.includes('\\')) return;
  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return url.href;
  } catch {
    // Invalid addresses remain part of the report text.
  }
}

function trimLinkEnd(value: string) {
  let extraClosingParens = (value.match(/\)/g)?.length ?? 0) - (value.match(/\(/g)?.length ?? 0);
  while (value) {
    const last = value.at(-1);
    if (last && /[.,!?;:\]}、。！，？；：…]/.test(last)) value = value.slice(0, -1);
    else if (last === ')' && extraClosingParens > 0) {
      value = value.slice(0, -1);
      extraClosingParens--;
    } else break;
  }
  return value;
}

export function strategyReportLinkParts(content: string): LinkPart[] {
  // Match Markdown links first so a rejected destination stays literal.
  const pattern = /\[([^\]\r\n]+)\]\((<[^<>\s]+>|(?:[^\s()<>]|\([^()\s]*\))+)\)|(^|[\s([{<"'“‘：:·])(https?:\/\/[^\s<>"'“”‘’`]+)/gi;
  const parts: LinkPart[] = [];
  let start = 0;
  for (const match of content.matchAll(pattern)) {
    const [full, label, destination, prefix, address] = match;
    const text = label ?? trimLinkEnd(address);
    const target = destination ? destination.replace(/^<|>$/g, '') : text;
    const url = webUrl(target);
    if (!url) continue;
    const index = match.index + (prefix?.length ?? 0);
    if (index > start) parts.push({ text: content.slice(start, index) });
    parts.push({ text, url });
    start = destination ? match.index + full.length : index + text.length;
  }
  if (start < content.length) parts.push({ text: content.slice(start) });
  return parts;
}
