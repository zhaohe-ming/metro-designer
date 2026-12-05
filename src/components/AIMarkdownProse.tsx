import React from 'react';

interface AIMarkdownProseProps {
  content: string;
  streaming?: boolean;
}

type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'hr' }
  | { type: 'code'; lang: string; code: string }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; start: number; items: string[] }
  | { type: 'paragraph'; lines: string[] };

const SAFE_URL_RE = /^https?:\/\/[^\s<>"]+$/i;
const HEX_COLOR_EXACT_RE = /^#([0-9a-fA-F]{6})$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableHeaderPair(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const headerLine = lines[idx];
  const sepLine = lines[idx + 1];
  if (!headerLine.includes('|') || !TABLE_SEP_RE.test(sepLine)) return false;
  return splitTableRow(headerLine).length >= 2;
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^(?:---+|\*\*\*+|___+)\s*$/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^\s*[-*+•]\s+/.test(line)) return true;
  if (/^\s*\d+[.)]\s+/.test(line)) return true;
  if (isTableHeaderPair(lines, idx)) return true;
  return false;
}

function parseMarkdownBlocks(raw: string): MdBlock[] {
  const normalized = String(raw || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block (supports unclosed fence while streaming)
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && /^```\s*$/.test(lines[i].trim())) {
        i += 1;
      }
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)\s*$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading (# .. ###### clamped visually to h1..h4)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, text: headingMatch[2] });
      i += 1;
      continue;
    }

    // GFM Table
    if (isTableHeaderPair(lines, i)) {
      const headers = splitTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (!rowLine || !rowLine.includes('|')) break;
        rows.push(splitTableRow(rowLine));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Unordered list
    if (/^\s*[-*+•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+•]\s+/, '').trim());
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    const olFirst = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (olFirst) {
      const start = Math.max(1, Number(olFirst[1]) || 1);
      const items: string[] = [olFirst[2].trim()];
      i += 1;
      while (i < lines.length) {
        const nextOl = lines[i].match(/^\s*\d+[.)]\s+(.*)$/);
        if (!nextOl) break;
        items.push(nextOl[1].trim());
        i += 1;
      }
      blocks.push({ type: 'ol', start, items });
      continue;
    }

    // Paragraph: collect contiguous non-block lines
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}

function renderColorChip(hex: string, key: string): React.ReactNode {
  return (
    <span key={key} className="metro-ai-color-chip">
      <span className="metro-ai-color-chip__dot" style={{ backgroundColor: hex }} aria-hidden="true" />
      <code>{hex}</code>
    </span>
  );
}

/**
 * 单遍安全行内 Markdown 解析器（零 dangerouslySetInnerHTML）：
 * 支持 `行内代码`、**加粗**、*斜体*、~~删除线~~、[安全链接](https://...) 与 #rrggbb 线路色点；
 * 流式输出遇到未闭合符号时按原样安全显示，不闪烁不报错。
 */
function renderInline(text: string, keyPrefix: string, depth = 0): React.ReactNode[] {
  if (!text) return [];
  if (depth > 4) return [text];

  const nodes: React.ReactNode[] = [];
  // Combined single-pass token regex ordered by precedence
  const tokenRe =
    /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|~~([^~\n]+?)~~|(?<!\*)\*([^*\s\n](?:[^*\n]*?[^*\s\n])?)\*(?!\*)|(?<![a-zA-Z0-9_/])(#[0-9a-fA-F]{6})(?![0-9a-fA-F])/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-${seq++}`;
    if (match[1] !== undefined) {
      // Inline code — render swatch chip if exact 6-digit hex color
      const codeText = match[1];
      if (HEX_COLOR_EXACT_RE.test(codeText.trim())) {
        nodes.push(renderColorChip(codeText.trim(), key));
      } else {
        nodes.push(
          <code key={key} className="metro-ai-md__code">
            {codeText}
          </code>
        );
      }
    } else if (match[2] !== undefined && match[3] !== undefined) {
      // Link (http/https only; block javascript:/data: etc.)
      const label = match[2];
      const href = match[3];
      if (SAFE_URL_RE.test(href)) {
        nodes.push(
          <a key={key} className="metro-ai-md__link" href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(label, `${key}-a`, depth + 1)}
          </a>
        );
      } else {
        nodes.push(label);
      }
    } else if (match[4] !== undefined || match[5] !== undefined) {
      // Bold (**text** or __text__)
      const inner = match[4] ?? match[5];
      nodes.push(<strong key={key}>{renderInline(inner, `${key}-b`, depth + 1)}</strong>);
    } else if (match[6] !== undefined) {
      // Strikethrough (~~text~~)
      nodes.push(<del key={key}>{renderInline(match[6], `${key}-s`, depth + 1)}</del>);
    } else if (match[7] !== undefined) {
      // Italic (*text*)
      nodes.push(<em key={key}>{renderInline(match[7], `${key}-i`, depth + 1)}</em>);
    } else if (match[8] !== undefined) {
      // Bare #rrggbb line color swatch
      nodes.push(renderColorChip(match[8], key));
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderLinesWithBreaks(lines: string[], keyPrefix: string, cursor?: React.ReactNode): React.ReactNode {
  return lines.map((line, idx) => (
    <React.Fragment key={`${keyPrefix}-l${idx}`}>
      {idx > 0 ? <br /> : null}
      {renderInline(line, `${keyPrefix}-l${idx}`)}
      {idx === lines.length - 1 ? cursor : null}
    </React.Fragment>
  ));
}

const AIMarkdownProse: React.FC<AIMarkdownProseProps> = ({ content, streaming = false }) => {
  const blocks = React.useMemo(() => parseMarkdownBlocks(content), [content]);
  const cursor = streaming ? (
    <span className="metro-ai-typing-cursor" aria-hidden="true">
      ▋
    </span>
  ) : null;

  if (blocks.length === 0) {
    return (
      <div className="metro-ai-prose">
        {content}
        {cursor}
      </div>
    );
  }

  const lastBlockIdx = blocks.length - 1;

  return (
    <div className="metro-ai-prose">
      {blocks.map((block, bIdx) => {
        const isLastBlock = bIdx === lastBlockIdx;
        const tailCursor = isLastBlock ? cursor : null;
        const k = `b${bIdx}`;

        switch (block.type) {
          case 'heading': {
            const Tag = (`h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4');
            return (
              <Tag key={k} className={`metro-ai-md__h metro-ai-md__h${block.level}`}>
                {renderInline(block.text, k)}
                {tailCursor}
              </Tag>
            );
          }
          case 'hr':
            return (
              <React.Fragment key={k}>
                <hr className="metro-ai-md__hr" />
                {tailCursor}
              </React.Fragment>
            );
          case 'code':
            return (
              <pre key={k} className="metro-ai-md__pre">
                <code className={block.lang ? `language-${block.lang}` : undefined}>
                  {block.code}
                  {tailCursor}
                </code>
              </pre>
            );
          case 'blockquote':
            return (
              <blockquote key={k} className="metro-ai-md__quote">
                {renderLinesWithBreaks(block.lines, k, tailCursor)}
              </blockquote>
            );
          case 'table':
            return (
              <React.Fragment key={k}>
                <div className="metro-ai-md__table-wrap">
                  <table className="metro-ai-md__table">
                    <thead>
                      <tr>
                        {block.headers.map((h, ci) => (
                          <th key={`${k}-th${ci}`}>{renderInline(h, `${k}-th${ci}`)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, ri) => (
                        <tr key={`${k}-tr${ri}`}>
                          {block.headers.map((_, ci) => (
                            <td key={`${k}-td${ri}-${ci}`}>{renderInline(row[ci] ?? '', `${k}-td${ri}-${ci}`)}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {tailCursor}
              </React.Fragment>
            );
          case 'ul':
            return (
              <ul key={k} className="metro-ai-md__list metro-ai-md__list--ul">
                {block.items.map((item, li) => (
                  <li key={`${k}-li${li}`}>
                    {renderInline(item, `${k}-li${li}`)}
                    {li === block.items.length - 1 ? tailCursor : null}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={k} start={block.start} className="metro-ai-md__list metro-ai-md__list--ol">
                {block.items.map((item, li) => (
                  <li key={`${k}-li${li}`}>
                    {renderInline(item, `${k}-li${li}`)}
                    {li === block.items.length - 1 ? tailCursor : null}
                  </li>
                ))}
              </ol>
            );
          case 'paragraph':
          default:
            return (
              <p key={k} className="metro-ai-md__p">
                {renderLinesWithBreaks(block.lines, k, tailCursor)}
              </p>
            );
        }
      })}
    </div>
  );
};

export default AIMarkdownProse;
