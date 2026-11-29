import 'dotenv/config';
import express from 'express';
import { spawn } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { loadServerConfig } from './src/config/env';
import { applySecurityMiddleware } from './src/middleware/security';
import { createApiRouter } from './src/routes/api';

function getNetworkIp(): string | null {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}

function tryOpenBrowser(url: string) {
  try {
    const platform = process.platform;
    if (platform === 'darwin') {
      spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    } else if (platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    } else {
      spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
    }
  } catch {
    // Non-fatal in headless / container shells
  }
}

async function createDevHttpsCert(networkIp: string | null) {
  const { default: selfsigned } = await import('selfsigned');
  const altNames: Array<{ type: 1 | 2 | 6 | 7; value?: string; ip?: string }> = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
  ];
  if (networkIp) {
    altNames.push({ type: 7, ip: networkIp });
  }
  const pems = await selfsigned.generate(
    [{ name: 'commonName', value: 'localhost' }],
    {
      keySize: 2048,
      extensions: [{ name: 'subjectAltName', altNames }],
    }
  );
  return { key: pems.private, cert: pems.cert };
}

async function startServer() {
  const config = loadServerConfig();
  const app = express();
  const networkIp = getNetworkIp();
  const useHttps = config.nodeEnv !== 'production';
  const httpServer = useHttps
    ? https.createServer(await createDevHttpsCert(networkIp), app)
    : http.createServer(app);

  applySecurityMiddleware(app, config);

  // Keep global 64kb limit everywhere EXCEPT the image upload endpoints which define their own route-specific parser
  const defaultJsonParser = express.json({ limit: '64kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/analyze-image' || req.path === '/api/emulator/evidence') {
      return next();
    }
    return defaultJsonParser(req, res, next);
  });

  // Mount REST API routes
  app.use('/api', createApiRouter(config));

  if (config.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const frontendRoot = path.resolve(process.cwd(), 'frontend');
    const vite = await createViteServer({
      root: frontendRoot,
      configFile: path.join(frontendRoot, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: hmrDisabled ? false : true,
        allowedHosts: ['.loca.lt'],
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'frontend/dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `Error: Port ${config.port} is already in use (EADDRINUSE). Stop the other process or run with PORT=${config.port + 1}.`
      );
      process.exit(1);
    }
    console.error('Server error:', err);
    process.exit(1);
  });

  httpServer.listen(config.port, '0.0.0.0', () => {
    const protocol = useHttps ? 'https' : 'http';
    const localUrl = `${protocol}://localhost:${config.port}`;
    console.log('');
    console.log('  Parakh server ready');
    console.log(`  ➜  Local:   ${localUrl}`);
    if (networkIp) {
      console.log(`  ➜  Network: ${protocol}://${networkIp}:${config.port}`);
    }
    if (config.localEmulatorMode) {
      console.log('  ➜  Mode:    Local Auth/Firestore/Storage Emulator');
    }
    console.log('');

    if (config.nodeEnv !== 'production' && !config.noOpen && process.stdout.isTTY) {
      tryOpenBrowser(localUrl);
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
