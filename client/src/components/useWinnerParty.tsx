import confetti from 'canvas-confetti';
import { useEffect, useRef, useState } from 'react';
import { PERIOD_LABEL, type BoardDetail, type Winner } from '../../../shared/types.ts';

const id = (w: Winner) => `${w.period}/${w.kind}/${w.homeScore}-${w.awayScore}/${w.row}-${w.col}`;

/** Fires confetti when a winner appears that was not there on the previous update. */
export function useWinnerParty(board: BoardDetail | null): string | null {
  const seen = useRef<{ board: number; ids: Set<string> } | null>(null);
  const [news, setNews] = useState<string | null>(null);
  useEffect(() => {
    if (!board) return;
    const before = seen.current?.board === board.id ? seen.current.ids : null;
    seen.current = { board: board.id, ids: new Set(board.winners.map(id)) };
    const fresh = before ? board.winners.filter((w) => !before.has(id(w))) : [];
    if (!fresh.length) return;
    setNews(fresh.map((w) => `${PERIOD_LABEL[w.period]}${w.kind === 'reverse' ? ' reverse' : ''} winner: ${w.name ?? 'unclaimed square'}`).join('. '));
    const colors = [board.game.home.color, board.game.away.color, '#ffd23f', '#eef3ec'];
    for (const x of [0.15, 0.5, 0.85]) void confetti({ particleCount: 90, spread: 80, startVelocity: 48, origin: { x, y: 0.7 }, colors, disableForReducedMotion: true });
  }, [board]);
  useEffect(() => {
    if (!news) return;
    const t = setTimeout(() => setNews(null), 12_000);
    return () => clearTimeout(t);
  }, [news]);
  return news;
}
