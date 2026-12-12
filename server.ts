import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app';
import { createDatabase, ensureDemoUser } from './server/db';
import { getCloudSqlDb, isCloudSqlConfigured } from './src/db/index.ts';
import { createPgLedgerStore } from './src/db/pgLedger.ts';

async function startServer() {
  const useCloudSql = isCloudSqlConfigured();
  let app: ReturnType<typeof createApp>;

  if (useCloudSql) {
    // Cloud SQL connects lazily on incoming requests — no eager startup probe
    app = createApp(createPgLedgerStore(getCloudSqlDb()));
  } else {
    const sqliteDb = createDatabase();
    ensureDemoUser(sqliteDb);
    app = createApp(sqliteDb);
  }

  const isProduction = process.env.NODE_ENV === 'production';

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.all('/api/{*splat}', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    app.get('/{*splat}', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Production build not found.');
      }
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(
      `MapiLedger server listening on http://localhost:${port} (storage: ${useCloudSql ? 'Cloud SQL PostgreSQL' : 'SQLite'})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start MapiLedger server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
