// Lecture d'une archive ZIP dans la page, sans bibliothèque : les fichiers Word, Excel et
// PowerPoint (.docx, .xlsx, .pptx) sont des archives ZIP de XML. La décompression est celle du
// navigateur (DecompressionStream, « deflate-raw »). Code pur, testé sous Node (test/preview.test.js).
//
// Garde-fous (une archive peut mentir sur ses tailles, ou être une « bombe » de compression) :
//   - on ne lit que les fichiers demandés, jamais toute l'archive ;
//   - chaque fichier est décompressé en flux et arrêté dès qu'il dépasse sa limite ;
//   - archives chiffrées, ZIP64 et méthodes inconnues sont refusées.

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRIES = 20000;
export const MAX_FILE = 48 * 1024 * 1024; // un fichier de l'archive, une fois décompressé

export class ZipError extends Error {}

/** Ouvre une archive (Uint8Array). Rend { names, has, bytes, text, head }. */
export function openZip(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u32 = (o) => dv.getUint32(o, true);
  const u16 = (o) => dv.getUint16(o, true);

  // Fin du répertoire central : dans les 22 + 65 535 derniers octets (commentaire de l'archive).
  let end = -1;
  for (let o = buf.length - 22; o >= Math.max(0, buf.length - 22 - 65535); o--) {
    if (u32(o) === EOCD) {
      end = o;
      break;
    }
  }
  if (end < 0) throw new ZipError('archive illisible');
  const count = u16(end + 10);
  const size = u32(end + 12);
  const start = u32(end + 16);
  if (count === 0xffff || start === 0xffffffff) throw new ZipError('archive trop grande pour l’aperçu');
  if (count > MAX_ENTRIES || start + size > buf.length) throw new ZipError('archive illisible');

  const entries = new Map();
  const decoder = new TextDecoder();
  let o = start;
  for (let i = 0; i < count; i++) {
    if (o + 46 > buf.length || u32(o) !== CENTRAL) throw new ZipError('archive illisible');
    const flags = u16(o + 8);
    const method = u16(o + 10);
    const csize = u32(o + 20);
    const usize = u32(o + 24);
    const n = u16(o + 28);
    const extra = u16(o + 30);
    const comment = u16(o + 32);
    const local = u32(o + 42);
    const name = decoder.decode(buf.subarray(o + 46, o + 46 + n));
    entries.set(name, { flags, method, csize, usize, local });
    o += 46 + n + extra + comment;
  }

  async function bytes(name, { limit = MAX_FILE } = {}) {
    const e = entries.get(name);
    if (!e) throw new ZipError(`${name} absent de l’archive`);
    if (e.flags & 1) throw new ZipError('fichier protégé par un mot de passe');
    if (e.local + 30 > buf.length || u32(e.local) !== LOCAL) throw new ZipError('archive illisible');
    const from = e.local + 30 + u16(e.local + 26) + u16(e.local + 28);
    if (from + e.csize > buf.length) throw new ZipError('archive incomplète');
    const raw = buf.subarray(from, from + e.csize);
    const cap = Math.min(limit, MAX_FILE);
    if (e.method === 0) return { data: raw.subarray(0, cap), truncated: raw.length > cap };
    if (e.method !== 8) throw new ZipError('compression non prise en charge');
    if (cap === MAX_FILE && e.usize > MAX_FILE) throw new ZipError('fichier trop gros pour l’aperçu');
    // Décompression en flux, arrêtée à `cap` octets : la taille annoncée n'est pas crue.
    let inflate;
    try {
      inflate = new DecompressionStream('deflate-raw'); // Safari 16.4, Chrome 103, Firefox 113
    } catch {
      throw new ZipError('navigateur trop ancien pour cet aperçu');
    }
    const reader = new Blob([raw]).stream().pipeThrough(inflate).getReader();
    const parts = [];
    let got = 0;
    let truncated = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const room = cap - got;
        if (value.length > room) {
          if (room > 0) parts.push(value.subarray(0, room));
          got = cap;
          truncated = true;
          break;
        }
        parts.push(value);
        got += value.length;
      }
    } catch {
      throw new ZipError('archive abîmée');
    } finally {
      reader.cancel().catch(() => {});
    }
    if (truncated && cap === MAX_FILE) throw new ZipError('fichier trop gros pour l’aperçu');
    const out = new Uint8Array(got);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return { data: out, truncated };
  }

  return {
    names: [...entries.keys()],
    has: (name) => entries.has(name),
    /** Octets d'un fichier (entier, MAX_FILE au plus). */
    bytes: async (name) => (await bytes(name)).data,
    /** Texte d'un fichier (entier, MAX_FILE au plus). */
    text: async (name) => new TextDecoder().decode((await bytes(name)).data),
    /** Début d'un fichier : { text, truncated } (une très grande feuille Excel n'est lue qu'en partie). */
    async head(name, limit) {
      const { data, truncated } = await bytes(name, { limit });
      return { text: new TextDecoder().decode(data), truncated };
    },
  };
}

/** L'archive commence-t-elle comme un ZIP ? */
export const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
