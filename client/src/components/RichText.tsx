import type { ReactNode } from 'react';

/* -------------------------------------------------------------------------- */
/* Rendu markdown des réponses IA — partagé par le widget du site            */
/* (AssistantWidget) et l'assistant de l'application (AIAssistant).          */
/*                                                                            */
/* Le contenu vient d'un LLM : il est parsé en NŒUDS REACT, jamais injecté    */
/* en HTML (aucun dangerouslySetInnerHTML). Tout ce qui n'est pas reconnu     */
/* comme markdown ressort en texte brut, donc rien ne peut être interprété.  */
/* -------------------------------------------------------------------------- */

const LINK_CLASS =
  'text-teal-700 dark:text-teal-400 underline underline-offset-2 decoration-teal-700/40 dark:decoration-teal-400/40 hover:decoration-teal-700 dark:hover:decoration-teal-400 break-all transition-colors';

const CODE_CLASS =
  'px-1 py-0.5 rounded bg-white dark:bg-[#262626] border border-[#E5E7EB] dark:border-[#333333] text-[0.85em] font-mono break-words';

// Une seule passe : la première alternative qui matche gagne.
// L'ordre compte — code, puis **gras** avant *italique*, liens avant emails.
// Les italiques exigent un délimiteur collé au texte (`*mot*`, pas `2 * 3`).
const INLINE_SOURCE =
  '(`[^`\\n]+`)' + // 1 code
  '|(\\*\\*[^\\n]+?\\*\\*)' + // 2 gras
  '|(\\[[^\\]\\n]+\\]\\([^\\s()]+\\))' + // 3 [texte](url)
  '|(https?:\\/\\/[^\\s<>]+)' + // 4 URL nue
  '|([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\\.[A-Za-z]{2,})' + // 5 email
  '|(\\*[^\\s*](?:[^*\\n]*[^\\s*])?\\*)' + // 6 italique *
  '|(_[^\\s_](?:[^_\\n]*[^\\s_])?_)'; // 7 italique _

// `_` collé à un mot = snake_case, pas de l'italique.
function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9_]/.test(char);
}

// Seuls http(s) et mailto sont acceptés : aucun javascript: ne peut passer.
function safeHref(url: string): string | null {
  const value = url.trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (/^mailto:/i.test(value)) return value;
  return null;
}

function externalLink(href: string, label: ReactNode, key: string): ReactNode {
  return (
    <a key={key} href={href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
      {label}
    </a>
  );
}

// Transforme une ligne de texte en nœuds React (gras, italique, code, liens).
export function renderInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (depth > 2 || !text) return [text];

  const nodes: ReactNode[] = [];
  const re = new RegExp(INLINE_SOURCE, 'g');
  let cursor = 0;
  let index = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    const [full, code, bold, mdLink, bareUrl, mailAddr, emStar, emUnderscore] = match;
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    const key = `${keyPrefix}-i${index++}`;

    if (code) {
      nodes.push(
        <code key={key} className={CODE_CLASS}>
          {code.slice(1, -1)}
        </code>,
      );
    } else if (bold) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {renderInline(bold.slice(2, -2), key, depth + 1)}
        </strong>,
      );
    } else if (mdLink) {
      const close = mdLink.indexOf('](');
      const label = mdLink.slice(1, close);
      const href = safeHref(mdLink.slice(close + 2, -1));
      nodes.push(href ? externalLink(href, label, key) : label);
    } else if (bareUrl) {
      // La ponctuation finale ne fait pas partie de l'URL.
      const clean = bareUrl.replace(/[.,;:!?)\]]+$/, '');
      const href = safeHref(clean);
      nodes.push(href ? externalLink(href, clean, key) : clean);
      if (clean.length < bareUrl.length) nodes.push(bareUrl.slice(clean.length));
    } else if (mailAddr) {
      nodes.push(
        <a key={key} href={`mailto:${mailAddr}`} className={LINK_CLASS}>
          {mailAddr}
        </a>,
      );
    } else if (emStar || emUnderscore) {
      const raw = (emStar || emUnderscore) as string;
      if (emUnderscore && isWordChar(text[match.index - 1])) {
        nodes.push(raw); // snake_case_ici : on laisse le texte intact
      } else {
        nodes.push(
          <em key={key} className="italic">
            {renderInline(raw.slice(1, -1), key, depth + 1)}
          </em>,
        );
      }
    }

    cursor = match.index + full.length;
  }

  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'rule' }
  | { kind: 'callout'; lines: string[] }
  | { kind: 'para'; lines: string[] };

// Une ligne de tableau markdown : | a | b | (les barres extérieures sont facultatives).
function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

// Découpe le markdown en blocs : titres, listes, tableaux, paragraphes.
export function parseBlocks(content: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  function flushPara(): void {
    if (para.length > 0) {
      blocks.push({ kind: 'para', lines: para });
      para = [];
    }
  }

  function flushList(): void {
    if (list && list.items.length > 0) {
      blocks.push({ kind: 'list', ordered: list.ordered, items: list.items });
    }
    list = null;
  }

  function pushItem(ordered: boolean, item: string): void {
    flushPara();
    if (!list || list.ordered !== ordered) {
      flushList();
      list = { ordered, items: [] };
    }
    list.items.push(item);
  }

  const lines = content.replace(/\r\n/g, '\n').split('\n');

  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].trimEnd();

    if (line.trim().length === 0) {
      flushPara();
      flushList();
      continue;
    }

    // Tableau : une ligne avec des barres suivie d'une ligne de séparation |---|---|
    if (line.includes('|') && n + 1 < lines.length && TABLE_SEPARATOR.test(lines[n + 1])) {
      flushPara();
      flushList();
      const header = splitRow(line);
      const rows: string[][] = [];
      n += 2;
      while (n < lines.length && lines[n].includes('|') && lines[n].trim().length > 0) {
        const cells = splitRow(lines[n]);
        // Ligne courte : on complète, ligne longue : on tronque au nombre de colonnes.
        rows.push(header.map((_, c) => cells[c] ?? ''));
        n++;
      }
      n--; // la boucle for réincrémente
      blocks.push({ kind: 'table', header, rows });
      continue;
    }

    // Encadré d'alerte : lignes consécutives qui commencent par « > ».
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flushPara();
      flushList();
      const last = blocks[blocks.length - 1];
      if (last && last.kind === 'callout') last.lines.push(quote[1]);
      else blocks.push({ kind: 'callout', lines: [quote[1]] });
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara();
      flushList();
      blocks.push({ kind: 'rule' });
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] });
      continue;
    }

    // Puce : le tiret / astérisque doit être suivi d'un espace, ce qui évite
    // de confondre une liste avec un "**gras**" en début de ligne.
    const bullet = /^\s{0,4}[-*•]\s+(.+)$/.exec(line);
    if (bullet) {
      pushItem(false, bullet[1]);
      continue;
    }

    const numbered = /^\s{0,4}\d{1,2}[.)]\s+(.+)$/.exec(line);
    if (numbered) {
      pushItem(true, numbered[1]);
      continue;
    }

    flushList();
    para.push(line);
  }

  flushPara();
  flushList();
  return blocks;
}

// Paragraphe : les sauts de ligne simples sont conservés.
function renderParagraph(lines: string[], key: string): ReactNode {
  return (
    <p key={key} className="break-words">
      {lines.map((line, i) => (
        <span key={`${key}-l${i}`}>
          {i > 0 && <br />}
          {renderInline(line, `${key}-l${i}`)}
        </span>
      ))}
    </p>
  );
}

// Une cellule qui ne contient qu'un nombre (prix, %, quantité) s'aligne à droite.
const NUMERIC_CELL = /^[-+]?[\d\s.,]+\s?(€|%|kg|g|L|cl|h)?(\s?HT)?$/i;

// Tableau lisible SANS défilement horizontal (19/12/2026) : sur téléphone, chaque
// ligne devient une petite carte (1re colonne en titre, les autres « libellé : valeur »).
// Un tableau de 2 colonnes tient toujours : il reste un tableau partout.
function renderTable(header: string[], rows: string[][], key: string): ReactNode {
  const enCartes = header.length > 2;
  const tableau = (
    <div
      className={`${enCartes ? 'hidden sm:block' : ''} overflow-x-auto rounded-xl border border-[#E5E7EB] dark:border-[#262626] bg-white dark:bg-[#0A0A0A]`}
    >
      <table className="w-full text-[13px] border-collapse">
        <thead>
          <tr className="bg-[#FAFAFA] dark:bg-[#111111]">
            {header.map((h, i) => (
              <th
                key={`${key}-h${i}`}
                scope="col"
                className={`px-3 py-2 font-semibold text-[#111111] dark:text-white border-b border-[#E5E7EB] dark:border-[#262626] ${i === 0 ? 'text-left' : 'text-right'}`}
              >
                {renderInline(h, `${key}-h${i}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={`${key}-r${r}`} className="border-b last:border-b-0 border-[#F0F0F0] dark:border-[#1A1A1A]">
              {row.map((cell, c) => (
                <td
                  key={`${key}-r${r}c${c}`}
                  className={`px-3 py-2 align-top text-[#111111] dark:text-[#E5E5E5] ${
                    c === 0 ? 'font-medium' : NUMERIC_CELL.test(cell) ? 'text-right tabular-nums whitespace-nowrap' : 'text-right'
                  }`}
                >
                  {renderInline(cell, `${key}-r${r}c${c}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (!enCartes) return <div key={key}>{tableau}</div>;

  return (
    <div key={key}>
      {tableau}
      <div className="sm:hidden space-y-2" role="list">
        {rows.map((row, r) => (
          <div
            key={`${key}-m${r}`}
            role="listitem"
            className="rounded-xl border border-[#E5E7EB] dark:border-[#262626] bg-white dark:bg-[#0A0A0A] px-3 py-2.5"
          >
            <p className="text-[14px] font-semibold leading-snug text-[#111111] dark:text-white break-words">
              {renderInline(row[0], `${key}-m${r}t`)}
            </p>
            <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1.5 leading-snug">
              {row.slice(1).map((cell, c) => (
                <div key={`${key}-m${r}c${c}`} className="min-w-0">
                  <dt className="text-[11px] uppercase tracking-wide text-[#737373] dark:text-[#A3A3A3] truncate">
                    {header[c + 1]}
                  </dt>
                  <dd className="text-[14px] tabular-nums text-[#111111] dark:text-[#E5E5E5] break-words">
                    {renderInline(cell, `${key}-m${r}c${c}v`)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </div>
  );
}

function renderBlock(block: Block, key: string): ReactNode {
  if (block.kind === 'heading') {
    // Pas de vrai h1 dans une bulle de chat : du gras un peu plus grand suffit.
    const size = block.level <= 2 ? 'text-[15px]' : 'text-sm';
    return (
      <p key={key} className={`${size} font-semibold break-words pt-1`}>
        {renderInline(block.text, key)}
      </p>
    );
  }

  if (block.kind === 'callout') {
    return (
      <div
        key={key}
        role="note"
        className="flex gap-2.5 rounded-xl border border-amber-300/70 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 text-[#78350F] dark:text-amber-200"
      >
        <span aria-hidden className="mt-[3px] h-4 w-1 shrink-0 rounded-full bg-amber-500" />
        <div className="min-w-0 break-words">
          {block.lines.map((l, i) => (
            <span key={`${key}-q${i}`}>
              {i > 0 && <br />}
              {renderInline(l, `${key}-q${i}`)}
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (block.kind === 'rule') {
    return <hr key={key} className="border-[#E5E7EB] dark:border-[#262626]" />;
  }

  if (block.kind === 'table') {
    return renderTable(block.header, block.rows, key);
  }

  if (block.kind === 'list') {
    const items = block.items.map((item, i) => (
      <li key={`${key}-it${i}`} className="break-words pl-0.5">
        {renderInline(item, `${key}-it${i}`)}
      </li>
    ));
    return block.ordered ? (
      <ol
        key={key}
        className="list-decimal pl-5 space-y-1 marker:text-[#737373] dark:marker:text-[#A3A3A3] marker:font-medium"
      >
        {items}
      </ol>
    ) : (
      <ul key={key} className="list-disc pl-4 space-y-1 marker:text-[#737373] dark:marker:text-[#A3A3A3]">
        {items}
      </ul>
    );
  }

  return renderParagraph(block.lines, key);
}

// Rendu markdown léger. Contenu mal formé : on retombe sur du texte brut.
export default function RichText({ content }: { content: string }): ReactNode {
  try {
    // Typographie française : « : ; ! ? » ne doivent jamais partir seuls à la ligne.
    const blocks = parseBlocks(content.replace(/ ([:;!?])(?=\s|$)/g, '\u00A0$1'));
    if (blocks.length === 0) {
      return <span className="whitespace-pre-wrap break-words">{content}</span>;
    }
    return <div className="space-y-2.5">{blocks.map((b, i) => renderBlock(b, `b${i}`))}</div>;
  } catch {
    return <span className="whitespace-pre-wrap break-words">{content}</span>;
  }
}
