import { describe, expect, it } from 'vitest';
import { Game } from './game';
import { ustaTurn } from './usta';
import type { Settings } from './types';

const SET: Settings = { mode: 'tekli', katlamali: true, esKatlama: false, hands: 11, turnSeconds: 45 };

/** Basit tekrarlanabilir rastgele sayı üreteci */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/** Bütün oyunu oynatır; usta[i] true ise o koltuk Usta bot, değilse Çaylak (eski bot). */
function play(usta: boolean[], seed: number, settings = SET) {
  const g = new Game(settings, ['A', 'B', 'C', 'D'], [true, true, true, true], seed % 4, rng(seed));
  g.startHand();
  let moves = 0;
  while (g.phase !== 'gameOver') {
    if (g.phase === 'handEnd') {
      g.nextHand();
      continue;
    }
    const seat = g.turn;
    const before = `${g.handNo}:${g.discardCount}:${g.turn}`;
    if (usta[seat]) ustaTurn(g, seat);
    else g.autoPlay(seat);
    // Tur ilerlemediyse (olmamalı) yedek olarak otomatik oynat
    if (`${g.handNo}:${g.discardCount}:${g.turn}` === before && !['handEnd', 'gameOver'].includes(g.phase as string)) g.autoPlay(seat);
    if (++moves > 20000) throw new Error('oyun bitmedi');
  }
  return g;
}

describe('Usta bot', () => {
  it('oyunlar biter, Usta hiç hatalı açmaz ve işlek atmaz', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = play([true, true, true, true], seed);
      const pens = g.history.flatMap((h) => h.rows.flatMap((r) => r.penalties.map((p) => p.reason)));
      expect(pens.filter((r) => r.startsWith('Hatalı açma') || r.startsWith('İşlek attı'))).toEqual([]);
    }
  }, 60_000);

  it('Usta açar ve bitirir (deste kısa olduğu için ellerin bir kısmı deste bitince biter)', () => {
    let finished = 0;
    let hands = 0;
    let opened = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const g = play([true, true, true, true], seed);
      hands += g.history.length;
      finished += g.history.filter((h) => h.finisher !== null).length;
      opened += g.history.flatMap((h) => h.rows).filter((r) => r.status !== 'acmadi').length;
    }
    expect(finished / hands).toBeGreaterThan(0.2);
    expect(opened / (hands * 4)).toBeGreaterThan(0.4);
  }, 60_000);

  it('Usta, Çaylak botlardan açıkça daha iyi puan yapar', () => {
    let ustaTotal = 0;
    let caylakTotal = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const ustaSeat = seed % 4;
      const usta = [0, 1, 2, 3].map((s) => s === ustaSeat);
      const totals = play(usta, seed).totals();
      ustaTotal += totals[ustaSeat];
      caylakTotal += totals.filter((_, s) => s !== ustaSeat).reduce((a, b) => a + b, 0) / 3;
    }
    expect(ustaTotal).toBeLessThan(caylakTotal - 40 * 300);
  }, 60_000);

  it('katlamasız ve eşli kurallarla da sorunsuz oynar', () => {
    for (let seed = 1; seed <= 15; seed++) {
      play([true, true, true, true], seed, { ...SET, katlamali: false, hands: 5 });
      play([true, true, true, true], seed, { ...SET, mode: 'esli', esKatlama: true, hands: 5 });
    }
  }, 60_000);
});
