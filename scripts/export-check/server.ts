/**
 * Static server for the export harness WITH the download-link routes (src/server/exportFiles.ts),
 * no sign-in: lets scripts/export-check/run.mjs check "Download link" end to end.
 *   npx tsx scripts/export-check/server.ts [port=5411] [dir=dist-harness]
 */
import express from 'express';
import path from 'node:path';
import { createExportFileRoutes } from '../../src/server/exportFiles.ts';

const port = Number(process.argv[2] || 5411);
const dir = path.resolve(process.argv[3] || 'dist-harness');
const app = express();
app.use(createExportFileRoutes().router);
app.use(express.static(dir));
app.listen(port, () => console.log(`export-check server on http://127.0.0.1:${port} (${dir})`));
