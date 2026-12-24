import { squareNumber } from '../../../shared/logic.ts';
import { PERIOD_LABEL, PERIODS, type BoardDetail } from '../../../shared/types.ts';
import { money, when } from '../lib.ts';
import { payoutRows } from './Payouts.tsx';

const TEN = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Black-on-white sheet, shown only when printing. Boards drawn per quarter print all four sets. */
export function PrintSheet({ board }: { board: BoardDetail }) {
  const { home, away } = board.game;
  const names = new Map(board.participants.map((p) => [p.id, p.name]));
  const owner = new Map(board.squares.map((s) => [s.row * 10 + s.col, names.get(s.participantId)]));
  const won = new Set(board.winners.map((w) => w.row * 10 + w.col));
  const sets = board.numberMode === 'single' ? (['all'] as const) : PERIODS;
  const short = { all: '', q1: 'Q1', half: 'H', q3: 'Q3', final: 'F' };
  return (
    <div className="print-sheet">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
        <h1 style={{ fontSize: '18pt' }}>{board.name}</h1>
        <span>{board.game.name} · {when(board.game.kickoffAt)} · {money(board.priceCents)} per square</span>
      </div>
      <div style={{ display: 'flex', gap: 14 }}>
        <table className="print-grid" style={{ flex: 1 }}>
          <thead>
            <tr><th colSpan={sets.length} rowSpan={sets.length + 1} style={{ width: `${sets.length * 7 + 5}mm` }}>{away.abbr} ↓</th><th colSpan={10}>{home.name} →</th></tr>
            {sets.map((s) => <tr key={s}>{TEN.map((c) => <th key={c}>{short[s] && <small>{short[s]} </small>}{board.numbers?.[s]?.home[c] ?? '\u00a0'}</th>)}</tr>)}
          </thead>
          <tbody>
            {TEN.map((r) => (
              <tr key={r}>
                {sets.map((s) => <th key={s}>{short[s] && <small>{short[s]} </small>}{board.numbers?.[s]?.away[r] ?? ''}</th>)}
                {TEN.map((c) => <td key={c} className={won.has(r * 10 + c) ? 'won' : ''}><i>{squareNumber(r, c)}</i>{owner.get(r * 10 + c) ?? ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ width: '48mm' }}>
          <h2 style={{ fontSize: '13pt', marginBottom: 4 }}>Payouts</h2>
          {payoutRows(board).rows.map((r) => (
            <p key={r.label} style={{ marginBottom: 5 }}><b>{r.label}: {money(r.cents)}</b><br />{r.winner ? `${r.winner.name ?? 'Unclaimed'} (${away.abbr} ${r.winner.awayScore}, ${home.abbr} ${r.winner.homeScore})` : '____________________'}</p>
          ))}
          {board.numberMode === 'quarter' && <p>Numbers: {PERIODS.map((p) => `${short[p]} = ${PERIOD_LABEL[p]}`).join(', ')}</p>}
          {board.notes && <p style={{ marginTop: 8 }}>{board.notes}</p>}
        </div>
      </div>
    </div>
  );
}
