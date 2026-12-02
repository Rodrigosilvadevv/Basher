// Cache dos stories: abre na hora quando você toca na bolinha.
// - Começa a buscar já no toque (antes de soltar o dedo).
// - Guarda o resultado por 1 minuto e pré-carrega as fotos.
import { api } from '../api';

const cache = new Map(); // authorId -> { at, promise }
const imgs = new Map(); // url -> Promise

export function preloadImage(url) {
  if (!url) return Promise.resolve();
  if (!imgs.has(url)) {
    imgs.set(url, new Promise((res) => {
      const i = new Image();
      i.decoding = 'async';
      i.onload = () => (i.decode ? i.decode().catch(() => {}).then(res) : res());
      i.onerror = () => { imgs.delete(url); res(); };
      i.src = url;
    }));
  }
  return imgs.get(url);
}

export function prefetchStories(authorId) {
  const hit = cache.get(authorId);
  if (hit && Date.now() - hit.at < 60000) return hit.promise;
  const promise = api.storiesOf(authorId).then((d) => {
    d.stories.slice(0, 2).forEach((s) => preloadImage(s.media_url));
    return d;
  });
  promise.catch(() => cache.delete(authorId));
  cache.set(authorId, { at: Date.now(), promise });
  return promise;
}

export function invalidateStories(authorId) {
  cache.delete(authorId);
}
