/*
 * Server statico minimo per aprire il laboratorio in locale.
 * Serve solo i file dentro la cartella del progetto; non espone altro.
 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4173;
const HOST = '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('Metodo non consentito');
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const requested = pathname === '/' ? '/index.html' : pathname;
    const file = path.resolve(ROOT, '.' + requested);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
      res.writeHead(403);
      res.end('Vietato');
      return;
    }
    const info = await stat(file);
    if (!info.isFile()) throw Object.assign(new Error('Non è un file'), { code: 'ENOENT' });
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (err) {
    // Solo ENOENT significa file assente; ogni altro errore resta un 500 esplicito.
    res.writeHead(err && err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(err && err.code === 'ENOENT' ? 'Non trovato' : 'Errore del server');
    if (!err || err.code !== 'ENOENT') console.error(err);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Melo è pronto su http://${HOST}:${PORT}`);
});
