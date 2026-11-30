// MongoDB bağlantısı ve biten oyunların kaydı.
import { MongoClient, type Db, type ObjectId } from 'mongodb';
import type { HandResult, Settings } from '../shared/types';

let db: Db | null = null;

export async function connectDb(): Promise<Db | null> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn('[db] MONGODB_URI tanımlı değil, veritabanısız çalışılıyor.');
    return null;
  }
  try {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    await client.connect();
    db = client.db(process.env.MONGODB_DB || 'yuzbir');
    await db.collection('games').createIndex({ finishedAt: -1 });
    await db.collection('games').createIndex({ 'players.playerId': 1 });
    await db.collection('games').createIndex({ discordPostedAt: 1, finishedAt: 1 });
    console.log('[db] MongoDB bağlantısı kuruldu.');
  } catch (err) {
    db = null;
    console.error('[db] MongoDB bağlantısı kurulamadı:', (err as Error).message);
  }
  return db;
}

export function dbReady() {
  return db !== null;
}

export interface SavedGame {
  tableId: string;
  tableName: string;
  settings: Settings;
  players: { seat: number; name: string; playerId: string | null; isBot: boolean }[];
  history: HandResult[];
  totals: number[];
  startedAt: Date | null;
  finishedAt: Date;
  /** Discord'a gönderildiği an; gönderilmediyse null (kuyrukta). */
  discordPostedAt: Date | null;
  discordAttempts: number;
  discordLastError?: string;
}

/** Oyunu kaydeder; kayıt id'sini döner (veritabanı yoksa null). */
export async function saveGame(game: SavedGame): Promise<ObjectId | null> {
  if (!db) return null;
  try {
    const res = await db.collection('games').insertOne(game);
    return res.insertedId;
  } catch (err) {
    console.error('[db] oyun kaydedilemedi:', (err as Error).message);
    return null;
  }
}

const MAX_DISCORD_ATTEMPTS = 20;

/** Discord'a henüz gönderilmemiş, son 24 saatte biten oyunlar (eskiden yeniye). */
export async function pendingDiscordGames(limit = 10) {
  if (!db) return [];
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return db
    .collection<SavedGame>('games')
    .find({
      discordPostedAt: { $in: [null] }, // alanı olmayan eski kayıtlar da dahil
      finishedAt: { $gte: since },
      $or: [{ discordAttempts: { $exists: false } }, { discordAttempts: { $lt: MAX_DISCORD_ATTEMPTS } }],
    })
    .sort({ finishedAt: 1 })
    .limit(limit)
    .toArray();
}

export async function markDiscordResult(id: ObjectId, ok: boolean, error?: string) {
  if (!db) return;
  try {
    await db
      .collection('games')
      .updateOne(
        { _id: id },
        ok
          ? { $set: { discordPostedAt: new Date() }, $unset: { discordLastError: '' } }
          : { $inc: { discordAttempts: 1 }, $set: { discordLastError: error ?? 'bilinmeyen hata' } },
      );
  } catch (err) {
    console.error('[db] Discord durumu kaydedilemedi:', (err as Error).message);
  }
}

// ---------- açık masaların anlık görüntüleri (sunucu yeniden başlayınca geri yüklenir) ----------

export async function saveTableSnapshot(id: string, data: unknown) {
  if (!db) return;
  try {
    await db
      .collection<{ _id: string }>('tables')
      .updateOne({ _id: id }, { $set: { data, updatedAt: new Date() } }, { upsert: true });
  } catch (err) {
    console.error('[db] masa kaydedilemedi:', (err as Error).message);
  }
}

export async function deleteTableSnapshot(id: string) {
  if (!db) return;
  try {
    await db.collection<{ _id: string }>('tables').deleteOne({ _id: id });
  } catch (err) {
    console.error('[db] masa kaydı silinemedi:', (err as Error).message);
  }
}

/** Son 24 saatte güncellenmiş masalar. */
export async function loadTableSnapshots<T>(): Promise<T[]> {
  if (!db) return [];
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const docs = await db.collection<{ _id: string; data: T; updatedAt: Date }>('tables').find({ updatedAt: { $gte: since } }).toArray();
  return docs.map((d) => d.data);
}

export async function recentGames(playerId: string, limit = 10) {
  if (!db) return [];
  return db
    .collection('games')
    .find({ 'players.playerId': playerId }, { projection: { _id: 0 } })
    .sort({ finishedAt: -1 })
    .limit(limit)
    .toArray();
}

// ---------- aylık sıralama ----------

/** Aralıkta biten oyunlar (sıralama için gereken alanlar). */
export async function gamesBetween(start: Date, end: Date) {
  if (!db) return [];
  return db
    .collection<SavedGame>('games')
    .find({ finishedAt: { $gte: start, $lt: end } }, { projection: { _id: 0, 'settings.mode': 1, players: 1, totals: 1 } })
    .toArray();
}

/**
 * Tek seferlik işler için kilit (ör. ay sonu Discord özeti): ilk alan true alır.
 * Veritabanı yoksa false (iş yapılmaz).
 */
export async function claimOnce(key: string): Promise<boolean> {
  if (!db) return false;
  try {
    await db.collection<{ _id: string; at: Date }>('meta').insertOne({ _id: key, at: new Date() });
    return true;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return false;
    throw err;
  }
}

export async function releaseOnce(key: string) {
  if (!db) return;
  await db.collection<{ _id: string }>('meta').deleteOne({ _id: key }).catch(() => undefined);
}
