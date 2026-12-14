// The type of a file from its name, for the viewers and for attachments.
import path from 'node:path';

const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
  csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', md: 'text/markdown', txt: 'text/plain' };
export const mimeOf = (name) => MIME[path.extname(String(name)).slice(1).toLowerCase()] || 'application/octet-stream';
