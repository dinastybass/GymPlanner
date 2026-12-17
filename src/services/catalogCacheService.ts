import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';

export interface CachedDocItem {
  id: string;
  data: Record<string, any>;
}

interface CatalogBucket {
  items: CachedDocItem[];
  fetchedAt: number;
  inFlight: Promise<CachedDocItem[]> | null;
}

export type CachedCatalogName = 'clientes' | 'ejercicios' | 'plantillas_sesiones';

const DEFAULT_TTL_MS: Record<CachedCatalogName, number> = {
  clientes: 10 * 60 * 1000, // 10 minutos
  ejercicios: 15 * 60 * 1000, // 15 minutos
  plantillas_sesiones: 10 * 60 * 1000 // 10 minutos
};

const buckets: Record<CachedCatalogName, CatalogBucket> = {
  clientes: { items: [], fetchedAt: 0, inFlight: null },
  ejercicios: { items: [], fetchedAt: 0, inFlight: null },
  plantillas_sesiones: { items: [], fetchedAt: 0, inFlight: null }
};

async function fetchCatalog(
  name: CachedCatalogName,
  forceRefresh = false,
  customTtlMs?: number
): Promise<CachedDocItem[]> {
  const bucket = buckets[name];
  const ttl = customTtlMs ?? DEFAULT_TTL_MS[name];
  const now = Date.now();

  if (!forceRefresh && bucket.fetchedAt > 0 && now - bucket.fetchedAt < ttl) {
    return bucket.items;
  }

  if (bucket.inFlight) {
    return bucket.inFlight;
  }

  const req = getDocs(collection(db, name))
    .then(snap => {
      const items: CachedDocItem[] = [];
      snap.forEach(d => {
        items.push({ id: d.id, data: d.data() || {} });
      });
      bucket.items = items;
      bucket.fetchedAt = Date.now();
      return items;
    })
    .finally(() => {
      bucket.inFlight = null;
    });

  bucket.inFlight = req;
  return req;
}

export function getClientesCatalogo(
  forceRefresh = false,
  customTtlMs?: number
): Promise<CachedDocItem[]> {
  return fetchCatalog('clientes', forceRefresh, customTtlMs);
}

export function getEjerciciosCatalogo(
  forceRefresh = false,
  customTtlMs?: number
): Promise<CachedDocItem[]> {
  return fetchCatalog('ejercicios', forceRefresh, customTtlMs);
}

export function getPlantillasCatalogo(
  forceRefresh = false,
  customTtlMs?: number
): Promise<CachedDocItem[]> {
  return fetchCatalog('plantillas_sesiones', forceRefresh, customTtlMs);
}

export function invalidarCatalogoCache(name?: string): void {
  if (!name) {
    (Object.keys(buckets) as CachedCatalogName[]).forEach(k => {
      buckets[k].fetchedAt = 0;
    });
    return;
  }
  if (name === 'clientes' || name === 'ejercicios' || name === 'plantillas_sesiones') {
    buckets[name].fetchedAt = 0;
  }
}
