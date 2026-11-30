// Usta bot: açar, işler, per indirir, okey alır, soldan alır ve atacağı taşı düşünerek seçer.
// Bütün hamleler Game'in kendi yöntemleriyle yapılır (kurallar oradan denetlenir).
// Hatalı açma 101 ceza yazdırdığı için açmadan önce açılış burada aynı kurallarla doğrulanır.
import { arrangeCift, arrangeSeri } from './arrange';
import { leftOf, type Game } from './game';
import { analyzePair, analyzeSet, canTakeOkey, extendMeld, isIslek } from './melds';
import { face, handValue, isJoker } from './tiles';
import type { Tile } from './types';

interface Plan {
  kind: 'seri' | 'cift';
  groups: number[][];
  value: number;
}

const tileIds = (groups: number[][]) => new Set(groups.flat());

/** Elden geçerli bir açılış çıkarır; yoksa null. Açınca en az 1 taş elde kalır. */
export function planOpening(g: Game, seat: number, hand: Tile[], mustUse: number | null): Plan | null {
  const th = g.thresholds(seat);
  const p = g.players[seat];
  const plans: Plan[] = [];

  // Seri
  let seri = arrangeSeri(hand, g.okey).blocks.filter((b) => b.length >= 3);
  seri = keepOneTile(seri, hand.length, (b) => meldValue(b, hand, g));
  const seriValue = seri.reduce((s, b) => s + meldValue(b, hand, g), 0);
  if (seri.length && seriValue >= th.seri && validSeri(seri, hand, g)) plans.push({ kind: 'seri', groups: seri, value: seriValue });

  // Çift (bildirilen gösterge de 1 çift sayılır)
  let cift = arrangeCift(hand, g.okey, p.gostergeTileId).blocks;
  cift = keepOneTile(cift, hand.length, () => 1);
  if (cift.length >= th.cift && validCift(cift, hand, g, p.gostergeTileId)) plans.push({ kind: 'cift', groups: cift, value: cift.length });

  const usable = plans.filter((pl) => mustUse === null || tileIds(pl.groups).has(mustUse));
  if (!usable.length) return null;
  // Seri tercih edilir (kalan taşlar 2 kat yazılmaz); çift ancak seri yoksa ya da çiftle bitirmeye çok yakınsa.
  const seriPlan = usable.find((pl) => pl.kind === 'seri');
  const ciftPlan = usable.find((pl) => pl.kind === 'cift');
  if (seriPlan && ciftPlan) {
    const ciftLeft = hand.length - ciftPlan.groups.flat().length;
    return ciftLeft <= 1 ? ciftPlan : seriPlan;
  }
  return seriPlan ?? ciftPlan ?? null;
}

function meldValue(ids: number[], hand: Tile[], g: Game) {
  const tiles = ids.map((id) => hand.find((t) => t.id === id)!);
  return analyzeSet(tiles, g.okey)?.value ?? 0;
}

function validSeri(groups: number[][], hand: Tile[], g: Game) {
  return groups.every((b) => analyzeSet(b.map((id) => hand.find((t) => t.id === id)!), g.okey));
}

function validCift(groups: number[][], hand: Tile[], g: Game, gostergeId: number | null) {
  return groups.every((b) => {
    if (gostergeId !== null && b.includes(gostergeId) && b.length <= 2) return true;
    return analyzePair(b.map((id) => hand.find((t) => t.id === id)!), g.okey) !== null;
  });
}

/** Bütün el per olduysa atacak bir taş bırak: en düşük değerli bloğu ya da uzun bir dizinin ucunu çıkar. */
function keepOneTile(groups: number[][], handSize: number, value: (b: number[]) => number): number[][] {
  const used = groups.reduce((n, b) => n + b.length, 0);
  if (used < handSize) return groups;
  const long = groups.findIndex((b) => b.length >= 4);
  if (long >= 0) return groups.map((b, i) => (i === long ? b.slice(0, -1) : b));
  const weakest = groups.reduce((mi, b, i) => (value(b) < value(groups[mi]) ? i : mi), 0);
  return groups.filter((_, i) => i !== weakest);
}

/** Açmış oyuncu soldaki taşı bu tur masada kullanabilir mi? */
function usableAfterOpen(g: Game, seat: number, tile: Tile): boolean {
  if (g.table.some((m) => extendMeld(m, tile, g.okey) !== null || canTakeOkey(m, tile, g.okey))) return true;
  const hand = [...g.players[seat].hand, tile];
  return newMelds(g, seat, hand).some((b) => b.includes(tile.id));
}

/** Açmış oyuncunun bu el ile indirebileceği yeni perler/çiftler (kurallara uygun türde). */
function newMelds(g: Game, seat: number, hand: Tile[]): number[][] {
  const p = g.players[seat];
  if (p.opened === 'cift') return arrangeCift(hand, g.okey, p.gostergeTileId).blocks.filter((b) => b.length === 2);
  const seri = arrangeSeri(hand, g.okey).blocks.filter((b) => b.length >= 3);
  if (!g.openings.some((o) => o.kind === 'cift')) return seri;
  const used = tileIds(seri);
  const pairs = arrangeCift(hand.filter((t) => !used.has(t.id)), g.okey, null).blocks.filter(
    (b) => b.length === 2 && analyzePair(b.map((id) => hand.find((t) => t.id === id)!), g.okey),
  );
  return [...seri, ...pairs];
}

/** Rakiplerden biri bitirmeye yakın mı ya da deste azaldı mı? (Elde okey tutmak riskli hale gelir.) */
function endIsNear(g: Game, seat: number): boolean {
  return g.deck.length < 12 || g.players.some((pl, i) => i !== seat && pl.opened && pl.hand.length <= 3);
}

/** Usta botun bütün turu. */
export function ustaTurn(g: Game, seat: number): void {
  if (g.turn !== seat || g.phase === 'handEnd' || g.phase === 'gameOver') return;
  const p = g.players[seat];

  if (g.discardCount === 0 && p.gostergeTileId === null) g.declareGosterge(seat);

  if (g.phase === 'draw') {
    const pile = g.piles[leftOf(seat)];
    const top = pile[pile.length - 1];
    let took = false;
    if (top && g.deckEmptyBy === null) {
      const want = p.opened
        ? usableAfterOpen(g, seat, top)
        : planOpening(g, seat, [...p.hand, top], top.id) !== null;
      if (want) took = g.takeLeft(seat).ok;
    }
    if (!took) {
      if (g.deck.length === 0) return;
      g.draw(seat);
    }
  }
  if (g.phase !== 'play' || g.turn !== seat) return;

  if (!p.opened) tryOpen(g, seat);
  if (p.opened) playOpened(g, seat);

  // Soldan alınan taş kullanılamadıysa geri koy, desteden çek ve yeniden dene.
  if (g.pendingLeft) {
    g.cancelLeft(seat);
    if (g.deck.length === 0) return;
    g.draw(seat);
    if (!p.opened) tryOpen(g, seat);
    if (p.opened) playOpened(g, seat);
  }
  if (g.phase !== 'play' || g.turn !== seat) return;
  g.discard(seat, chooseDiscard(g, seat).id);
}

function tryOpen(g: Game, seat: number) {
  const p = g.players[seat];
  const mustUse = g.pendingLeft?.tile.id ?? null;
  const plan = planOpening(g, seat, p.hand, mustUse);
  if (!plan) return;
  g.open(seat, plan.kind, plan.groups);
}

function playOpened(g: Game, seat: number) {
  const p = g.players[seat];
  for (let guard = 0; guard < 40; guard++) {
    let changed = false;

    // 1) Masadaki okeyi al (gerçek taşı yerine koy)
    for (const m of g.table) {
      if (p.hand.length < 2) break;
      const t = p.hand.find((x) => canTakeOkey(m, x, g.okey));
      if (!t) continue;
      const f = face(t, g.okey);
      const pos = m.tiles.findIndex((x, i) => isJoker(x, g.okey) && m.reps[i].color === f.color && m.reps[i].num === f.num);
      if (pos >= 0 && g.swapOkey(seat, t.id, m.id, pos).ok) changed = true;
    }

    // 2) Yeni per / çift indir (elde en az 1 taş kalsın)
    for (const b of newMelds(g, seat, p.hand)) {
      if (p.hand.length - b.length < 1) continue;
      if (b.every((id) => p.hand.some((t) => t.id === id)) && g.lay(seat, [b]).ok) changed = true;
    }

    // 3) Tek tek işle. Okeyler ancak el sonu yaklaşınca işlenir (elde kalan okey 101 yazar).
    const late = endIsNear(g, seat);
    for (const t of [...p.hand]) {
      if (p.hand.length < 2) break;
      if (isJoker(t, g.okey) && !late) continue;
      for (const m of g.table) {
        if (!p.hand.includes(t)) break;
        const ext = extendMeld(m, t, g.okey);
        if (ext && g.extend(seat, t.id, m.id, ext.side).ok) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) break;
  }
}

/**
 * Atılacak taş: işlek ve okey atmamaya çalışır; perlere/çiftlere en az yararı olanı seçer.
 * Açmış oyuncu elde kalanı azaltmak için yüksek taşı, açmamış oyuncu açılışa katkısı az olanı atar.
 */
export function chooseDiscard(g: Game, seat: number): Tile {
  const p = g.players[seat];
  const hand = p.hand;
  if (hand.length === 1) return hand[0];
  const reals = hand.filter((t) => !isJoker(t, g.okey));
  if (!reals.length) return hand[0];

  const safe = reals.filter((t) => !isIslek(t, g.table, g.okey));
  const pool = safe.length ? safe : reals;

  const leaningCift = p.opened === 'cift' || (!p.opened && pairCount(hand, g, p.gostergeTileId) >= 4);
  const keep = new Set(
    leaningCift
      ? arrangeCift(hand, g.okey, p.gostergeTileId).blocks.filter((b) => b.length === 2).flat()
      : arrangeSeri(hand, g.okey).blocks.filter((b) => b.length >= 3).flat(),
  );
  const nextSeat = (seat + 1) % 4;

  const score = (t: Tile) => {
    const f = face(t, g.okey);
    let s = 0;
    if (keep.has(t.id)) s += 100;
    for (const o of hand) {
      if (o === t || isJoker(o, g.okey)) continue;
      const of = face(o, g.okey);
      if (of.color === f.color && of.num === f.num) s += leaningCift ? 30 : 6; // çift adayı
      else if (!leaningCift && of.color === f.color && Math.abs(of.num - f.num) <= 2) s += 3 - Math.abs(of.num - f.num) + 4; // dizi adayı
      else if (!leaningCift && of.num === f.num) s += 5; // grup adayı
    }
    // Açmışsa elde kalan azalsın: yüksek taşı atmak daha iyi. Açmamışsa seri için yüksek taş değerli.
    s += p.opened ? -handValue(t, g.okey) / 4 : handValue(t, g.okey) / 6;
    // Sıradaki oyuncu açmamışsa, onun da açabileceği taşı vermemek için masada/yerlerde sık görülen (ölü) taşlar tercih edilir.
    if (!g.players[nextSeat].opened) s -= deadCount(g, t) * 2;
    return s;
  };
  return pool.reduce((best, t) => (score(t) < score(best) ? t : best));
}

function pairCount(hand: Tile[], g: Game, gostergeId: number | null) {
  return arrangeCift(hand, g.okey, gostergeId).blocks.filter((b) => b.length === 2).length;
}

/** Aynı yüzden kaç taş artık görünür (atılmış ya da masada): eşi kalmamış taş başkasına yaramaz. */
function deadCount(g: Game, t: Tile): number {
  const f = face(t, g.okey);
  const same = (x: Tile) => !isJoker(x, g.okey) && face(x, g.okey).color === f.color && face(x, g.okey).num === f.num;
  return g.piles.flat().filter(same).length + g.table.flatMap((m) => m.tiles).filter(same).length;
}
