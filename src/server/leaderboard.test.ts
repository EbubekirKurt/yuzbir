import { describe, expect, it } from 'vitest';
import { buildLeaderboard, gamePoints, monthKeyOf, monthRange, shiftMonth, type RankedGame } from './leaderboard';

const players = (ids: (string | null)[]) =>
  ids.map((id, seat) => ({ seat, name: id ?? `Bot ${seat}`, playerId: id, isBot: id === null }));

const tekli = (ids: (string | null)[], totals: number[]): RankedGame => ({ settings: { mode: 'tekli' }, players: players(ids), totals });
const esli = (ids: (string | null)[], totals: number[]): RankedGame => ({ settings: { mode: 'esli' }, players: players(ids), totals });

describe('aylık sıralama puanları', () => {
  it('tekli: düşük toplam önde, 3-2-1-0', () => {
    expect(gamePoints(tekli(['a', 'b', 'c', 'd'], [50, -200, 300, 120])).map((p) => p.points)).toEqual([2, 3, 0, 1]);
  });

  it('tekli: eşit toplamlar aynı sırayı paylaşır', () => {
    const p = gamePoints(tekli(['a', 'b', 'c', 'd'], [10, 10, 40, 5]));
    expect(p.map((x) => x.points)).toEqual([2, 2, 0, 3]);
    expect(p.map((x) => x.win)).toEqual([false, false, false, true]);
  });

  it('eşli: kazanan takım 3, kaybeden 0, beraberlik 1', () => {
    expect(gamePoints(esli(['a', 'b', 'c', 'd'], [-100, 50, 20, 30])).map((p) => p.points)).toEqual([3, 0, 3, 0]);
    expect(gamePoints(esli(['a', 'b', 'c', 'd'], [10, 10, 10, 10])).map((p) => p.points)).toEqual([1, 1, 1, 1]);
  });

  it('botlar listede yok, oyuncular puana göre sıralanır', () => {
    const rows = buildLeaderboard([
      tekli(['a', null, 'b', null], [-300, 0, 100, 200]), // a 3, b 1
      tekli(['a', 'b', null, null], [100, -50, 0, 10]), // b 3, a 0
      esli(['a', 'b', 'c', 'd'], [-10, 5, -10, 5]), // a, c 3
    ]);
    expect(rows.map((r) => [r.userId, r.points, r.wins, r.games])).toEqual([
      ['a', 6, 2, 3],
      ['b', 4, 1, 3],
      ['c', 3, 1, 1],
      ['d', 0, 0, 1],
    ]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
  });
});

describe('aylar (Türkiye saati)', () => {
  it('ay sınırı Türkiye saatine göre', () => {
    expect(monthKeyOf(new Date('2026-11-30T20:59:00Z'))).toBe('2026-11'); // 23:59 TR
    expect(monthKeyOf(new Date('2026-11-30T21:00:00Z'))).toBe('2026-12'); // 00:00 TR
    const [start, end] = monthRange('2026-12');
    expect(start.toISOString()).toBe('2026-11-30T21:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-31T21:00:00.000Z');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
  });
});
