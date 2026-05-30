import { Application, Router, send } from 'https://deno.land/x/oak@v12.6.1/mod.ts';
import { oakCors } from 'https://deno.land/x/cors@v1.2.2/mod.ts';

import { WebSocketBridge, AnomalyDetector, EmailNotifier } from './websocket-bridge/mod.ts';
import { DataWriter } from './timeseries-db/mod.ts';
import { serverConfig, influxDBConfig, emailConfig } from './config/server.ts';

const app = new Application();
const router = new Router();

const wsBridge = new WebSocketBridge();
const anomalyDetector = new AnomalyDetector({
  speedHistorySize: 20,
  alertCooldownMs: 60000,
});
const dataWriter = new DataWriter({
  url: influxDBConfig.url,
  token: influxDBConfig.token,
  org: influxDBConfig.org,
  bucket: influxDBConfig.bucket,
  measurement: influxDBConfig.measurement,
}, {
  flushInterval: 1000,
  maxBufferSize: 100,
});
const emailNotifier = new EmailNotifier({
  smtpHost: emailConfig.smtpHost,
  smtpPort: emailConfig.smtpPort,
  smtpUser: emailConfig.smtpUser,
  smtpPassword: emailConfig.smtpPassword,
  fromEmail: emailConfig.fromEmail,
  toEmails: emailConfig.toEmails.split(','),
  useTLS: emailConfig.useTLS === 'true',
});

anomalyDetector.addAlertHandler(async (alert) => {
  console.log(`[ALERT] ${alert.severity.toUpperCase()}: ${alert.message}`);
  wsBridge.broadcastEvent('alert', alert);
  await emailNotifier.sendAlert(alert);
});

wsBridge.addDataHandler((data) => {
  dataWriter.write(data);
  anomalyDetector.analyze(data);
});

wsBridge.addConnectionHandler((count) => {
  console.log(`WebSocket clients connected: ${count}`);
});

app.use(oakCors({
  origin: serverConfig.corsOrigins,
  credentials: true,
}));

router.get('/ws', (ctx) => {
  if (!ctx.isUpgradable) {
    ctx.throw(501, 'Cannot upgrade to WebSocket');
  }
  const ws = ctx.upgrade();
  wsBridge.handleConnection(ws);
});

router.get('/api/health', (ctx) => {
  const stats = dataWriter.getStats();
  ctx.response.body = {
    status: 'ok',
    timestamp: Date.now(),
    websocketClients: wsBridge.getClientCount(),
    influxDB: {
      bufferLength: stats.bufferLength,
      totalWritten: stats.totalWritten,
      totalBatches: stats.totalBatches,
      lastFlushTime: stats.lastFlushTime,
    },
    activeAlerts: anomalyDetector.getActiveAlerts().length,
  };
});

router.get('/api/alerts', (ctx) => {
  ctx.response.body = {
    active: anomalyDetector.getActiveAlerts(),
    history: anomalyDetector.getAlertHistory(),
  };
});

router.post('/api/alerts/:id/ack', async (ctx) => {
  const alertId = ctx.params.id;
  const success = anomalyDetector.acknowledgeAlert(alertId);
  ctx.response.body = { success, alertId };
});

router.post('/api/config/material', async (ctx) => {
  const body = await ctx.request.body({ type: 'json' }).value;
  const material = body.material || 'default';
  anomalyDetector.setMaterial(material);
  ctx.response.body = { success: true, material };
});

router.post('/api/config/threshold', async (ctx) => {
  const body = await ctx.request.body({ type: 'json' }).value;
  const useDynamic = body.useDynamic !== false;
  ctx.response.body = { success: true, useDynamic };
});

router.get('/api/config/thresholds', (ctx) => {
  const dt = anomalyDetector.getDynamicThreshold();
  const material = anomalyDetector.getMaterial();
  const profiles = dt.getAllProfiles();
  ctx.response.body = { material, profiles };
});

router.get('/api/data/latest', async (ctx) => {
  const field = ctx.request.url.searchParams.get('field') || 'tool_temperature';
  try {
    const value = await dataWriter.getClient().queryLatest(field);
    ctx.response.body = { field, value, timestamp: Date.now() };
  } catch (error) {
    ctx.response.status = 500;
    ctx.response.body = { error: (error as Error).message };
  }
});

router.get('/api/data/range', async (ctx) => {
  const field = ctx.request.url.searchParams.get('field') || 'tool_temperature';
  const start = ctx.request.url.searchParams.get('start') || '-1h';
  const stop = ctx.request.url.searchParams.get('stop') || undefined;
  const window = ctx.request.url.searchParams.get('window') || undefined;
  const limit = parseInt(ctx.request.url.searchParams.get('limit') || '1000');

  try {
    const data = await dataWriter.getClient().queryRange(field, { start, stop, window, limit });
    ctx.response.body = { field, data, count: data.length };
  } catch (error) {
    ctx.response.status = 500;
    ctx.response.body = { error: (error as Error).message };
  }
});

app.use(router.routes());
app.use(router.allowedMethods());

app.use(async (ctx, next) => {
  const path = ctx.request.url.pathname;
  if (path.startsWith('/api') || path.startsWith('/ws')) {
    await next();
    return;
  }

  const filePath = path === '/' ? '/index.html' : path;
  await send(ctx, filePath, {
    root: serverConfig.publicDir,
    extensions: ['html', 'js', 'ts', 'css'],
  });
});

async function startServer() {
  console.log('=== CNC Machine Monitoring System ===');
  console.log();

  console.log('[1/4] Initializing InfluxDB connection...');
  try {
    const influxOK = await dataWriter.getClient().ping();
    if (influxOK) {
      console.log('✅ InfluxDB connection successful');
    } else {
      console.log('⚠️  InfluxDB connection failed (will retry)');
    }
  } catch (error) {
    console.log(`⚠️  InfluxDB connection error: ${(error as Error).message}`);
  }

  dataWriter.start();
  console.log('✅ Data writer started');

  console.log();
  console.log('[2/4] Initializing Anomaly Detector...');
  console.log('✅ Anomaly Detector ready');

  console.log();
  console.log('[3/4] Initializing Email Notifier...');
  console.log(`✅ Email Notifier configured for: ${emailConfig.toEmails}`);

  console.log();
  console.log('[4/4] Starting server...');

  const controller = new AbortController();

  Deno.addSignalListener('SIGINT', () => {
    console.log('\n\nShutting down...');
    controller.abort();
    dataWriter.stop();
    wsBridge.closeAll();
    console.log('Server stopped.');
    Deno.exit(0);
  });

  Deno.addSignalListener('SIGTERM', () => {
    console.log('\n\nShutting down...');
    controller.abort();
    dataWriter.stop();
    wsBridge.closeAll();
    console.log('Server stopped.');
    Deno.exit(0);
  });

  console.log();
  console.log(`🚀 Server running on http://${serverConfig.host}:${serverConfig.port}`);
  console.log(`📡 WebSocket endpoint: ws://${serverConfig.host}:${serverConfig.port}/ws`);
  console.log(`🌐 Web interface: http://localhost:${serverConfig.port}`);
  console.log();
  console.log('Press Ctrl+C to stop');

  await app.listen({
    port: serverConfig.port,
    hostname: serverConfig.host,
    signal: controller.signal,
  });
}

startServer().catch((error) => {
  console.error('Failed to start server:', error);
  Deno.exit(1);
});
