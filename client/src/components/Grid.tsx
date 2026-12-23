import { memo, useRef, type KeyboardEvent } from 'react';
import { axesFor } from '../../../shared/logic.ts';
import type { BoardDetail, Period, Winner } from '../../../shared/types.ts';
import { gameColors, inkOn } from '../lib.ts';

const SHORT: Record<Period, string> = { q1: 'Q1', half: 'HALF', q3: 'Q3', final: 'FINAL' };
const TEN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
export const keyOf = (row: number, col: number) => row * 10 + col;
const tag = (w: Winner) => SHORT[w.period] + (w.kind === 'reverse' ? ' R' : '');

interface Props {
  board: BoardDetail;
  period: Period;
  selected?: ReadonlySet<number>;
  person?: number | null;
  onCell?: (row: number, col: number) => void;
}

/** Home team across the top, away team down the side. */
export const Grid = memo(function Grid({ board, period, selected, person, onCell }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { home, away } = board.game;
  const colors = gameColors(home, away);
  const axes = axesFor(board.numbers, board.numberMode, period);
  const owners = new Map(board.squares.map((s) => [keyOf(s.row, s.col), s.participantId]));
  const people = new Map(board.participants.map((p) => [p.id, p]));
  const won = new Map<number, Winner[]>();
  for (const w of board.winners) won.set(keyOf(w.row, w.col), [...(won.get(keyOf(w.row, w.col)) ?? []), w]);
  const lead = board.leading && board.leading.period === period ? board.leading : null;

  const onKeyDown = (e: KeyboardEvent) => {
    const move = { ArrowUp: -10, ArrowDown: 10, ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const from = Number((e.target as HTMLElement).dataset.key);
    if (!move || Number.isNaN(from)) return;
    const to = from + move;
    if (to < 0 || to > 99 || (Math.abs(move) === 1 && Math.floor(to / 10) !== Math.floor(from / 10))) return;
    e.preventDefault();
    ref.current?.querySelector<HTMLElement>(`[data-key="${to}"]`)?.focus();
  };

  return (
    <div className="board-wrap">
      <div ref={ref} className="board" role="group" aria-label={`${board.name}: ${home.name} across the top, ${away.name} down the side`} onKeyDown={onKeyDown}>
        <div className="corner" />
        <div className="zone zone-top" style={{ background: colors.home, color: inkOn(colors.home) }}><span>{home.name}</span></div>
        {TEN.map((c) => (
          <div key={c} className="digit digit-top" style={{ gridColumn: c + 3, gridRow: 2 }} data-hidden={axes ? undefined : ''} data-hot={lead?.col === c ? '' : undefined}>{axes ? axes.home[c] : '?'}</div>
        ))}
        <div className="zone zone-side" style={{ background: colors.away, color: inkOn(colors.away) }}><span>{away.name}</span></div>
        {TEN.map((r) => (
          <div key={r} className="digit digit-side" style={{ gridRow: r + 3 }} data-hidden={axes ? undefined : ''} data-hot={lead?.row === r ? '' : undefined}>{axes ? axes.away[r] : '?'}</div>
        ))}
        {TEN.flatMap((r) => TEN.map((c) => {
          const k = keyOf(r, c);
          const owner = people.get(owners.get(k) ?? -1);
          const wins = won.get(k);
          const isSelected = selected?.has(k);
          const place = axes ? `${home.abbr} ${axes.home[c]}, ${away.abbr} ${axes.away[r]}` : `Row ${r + 1}, column ${c + 1}`;
          const label = `${place}: ${owner ? owner.name : isSelected ? 'selected' : 'available'}${wins ? `, winner ${wins.map(tag).join(' and ')}` : ''}`;
          const props = {
            className: 'cell', style: { gridRow: r + 3, gridColumn: c + 3 }, 'data-key': k,
            'data-stripe': c % 2 ? '' : undefined, 'data-mid-x': c === 4 ? '' : undefined, 'data-mid-y': r === 4 ? '' : undefined,
            'data-taken': owner ? '' : undefined, 'data-selected': isSelected ? '' : undefined,
            'data-person': owner && owner.id === person ? '' : undefined, 'data-won': wins ? '' : undefined,
            'data-leading': lead?.row === r && lead.col === c ? '' : undefined,
          };
          const inner = (
            <>
              {wins && <span className="tag">{wins.map(tag).join(' ')}</span>}
              {owner && <span className="who"><span className="short">{owner.initials}</span><span className="full">{owner.name}</span></span>}
              {!owner && isSelected && <span aria-hidden>✓</span>}
            </>
          );
          return onCell
            ? <button key={k} type="button" {...props} title={owner?.name} aria-label={label} aria-pressed={owner ? undefined : !!isSelected} tabIndex={k === 0 ? 0 : -1} onClick={() => onCell(r, c)}>{inner}</button>
            : <div key={k} {...props}>{inner}</div>;
        }))}
      </div>
    </div>
  );
});
