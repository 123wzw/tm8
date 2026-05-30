import { WebSocketClient } from '../websocket-bridge/mod.ts';
import { calculateCRC16 } from '../serial-parser/crc16.ts';
import { PROTOCOL, DATA_OFFSETS, MachineData } from '../config/protocol.ts';

const wsUrl = Deno.args[0] || 'ws://localhost:8080/ws';

function buildFrame(data: MachineData): Uint8Array {
  const payloadLength = 33;
  const totalLength = PROTOCOL.FRAME_HEADER_LENGTH + PROTOCOL.LENGTH_FIELD_LENGTH +
    payloadLength + PROTOCOL.CRC_FIELD_LENGTH;

  const frame = new Uint8Array(totalLength);
  const view = new DataView(frame.buffer);

  frame[0] = PROTOCOL.FRAME_HEADER[0];
  frame[1] = PROTOCOL.FRAME_HEADER[1];

  view.setUint16(PROTOCOL.FRAME_HEADER_LENGTH, payloadLength, true);

  const payloadOffset = PROTOCOL.FRAME_HEADER_LENGTH + PROTOCOL.LENGTH_FIELD_LENGTH;

  view.setFloat32(payloadOffset + DATA_OFFSETS.GCODE_PROGRESS, data.gcodeProgress, true);
  view.setFloat32(payloadOffset + DATA_OFFSETS.SPINDLE_SPEED, data.spindleSpeed, true);
  view.setFloat32(payloadOffset + DATA_OFFSETS.TOOL_TEMPERATURE, data.toolTemperature, true);
  view.setFloat32(payloadOffset + DATA_OFFSETS.TOOL_X, data.toolPosition.x, true);
  view.setFloat32(payloadOffset + DATA_OFFSETS.TOOL_Y, data.toolPosition.y, true);
  view.setFloat32(payloadOffset + DATA_OFFSETS.TOOL_Z, data.toolPosition.z, true);
  view.setFloat32(payloadOffset + DATA_OFFSETS.FEED_RATE, data.feedRate, true);
  view.setFloat32(payloadOffset + DATA_OFFSETS.COOLANT_LEVEL, data.coolantLevel, true);

  let statusCode = 0;
  switch (data.status) {
    case 'idle': statusCode = 0; break;
    case 'running': statusCode = 1; break;
    case 'paused': statusCode = 2; break;
    case 'error': statusCode = 3; break;
  }
  view.setUint8(payloadOffset + DATA_OFFSETS.STATUS, statusCode);

  const payload = frame.slice(payloadOffset, payloadOffset + payloadLength);
  const crc = calculateCRC16(payload);
  view.setUint16(payloadOffset + payloadLength, crc, true);

  return frame;
}

function simulateMachineData(step: number, injectAnomaly: boolean): MachineData {
  const baseProgress = (step % 1000) / 10;
  const baseSpindle = 8000 + Math.sin(step * 0.05) * 500;
  const baseTemp = 65 + Math.sin(step * 0.02) * 8;
  const baseX = 100 + Math.sin(step * 0.1) * 50;
  const baseY = 50 + Math.cos(step * 0.1) * 30;
  const baseZ = 20 + Math.sin(step * 0.05) * 10;
  const baseFeed = 500 + Math.random() * 100;
  const baseCoolant = 85 - step * 0.01;

  let temp = baseTemp;
  let spindle = baseSpindle;
  let coolant = Math.max(0, baseCoolant);
  let status: MachineData['status'] = 'running';

  if (injectAnomaly) {
    const anomalyType = step % 3;
    if (anomalyType === 0) {
      temp = 95 + Math.random() * 10;
    } else if (anomalyType === 1) {
      spindle = 15000;
    } else {
      coolant = 5;
      status = 'error';
    }
  }

  return {
    timestamp: Date.now(),
    gcodeProgress: baseProgress,
    spindleSpeed: spindle,
    toolTemperature: temp,
    toolPosition: { x: baseX, y: baseY, z: baseZ },
    feedRate: baseFeed,
    coolantLevel: coolant,
    status,
  };
}

async function runSimulator() {
  console.log('=== CNC Machine Data Simulator ===');
  console.log(`Connecting to ${wsUrl}...`);

  const wsClient = new WebSocketClient(wsUrl);
  await wsClient.connect();

  console.log('✅ Connected to WebSocket server');
  console.log('📤 Sending simulated machine data...');
  console.log('📝 Press Ctrl+C to stop');
  console.log();

  let step = 0;
  let frameCounter = 0;
  let anomalyCounter = 0;

  const sendInterval = setInterval(() => {
    const injectAnomaly = anomalyCounter > 0 && anomalyCounter < 10;

    const data = simulateMachineData(step, injectAnomaly);
    wsClient.send(data);

    const frame = buildFrame(data);

    frameCounter++;
    step++;

    if (frameCounter % 100 === 0) {
      console.log(`[${new Date().toLocaleTimeString()}] Sent ${frameCounter} frames | ` +
        `Progress: ${data.gcodeProgress.toFixed(1)}% | ` +
        `Spindle: ${data.spindleSpeed.toFixed(0)} RPM | ` +
        `Temp: ${data.toolTemperature.toFixed(1)}°C | ` +
        `Status: ${data.status}`);
    }

    if (frameCounter % 500 === 0 && anomalyCounter === 0) {
      console.log('⚠️  Injecting anomaly sequence for testing...');
      anomalyCounter = 1;
    }

    if (anomalyCounter > 0) {
      anomalyCounter++;
      if (anomalyCounter >= 20) {
        anomalyCounter = 0;
        console.log('✅ Anomaly sequence complete');
      }
    }
  }, 100);

  const controller = new AbortController();

  Deno.addSignalListener('SIGINT', () => {
    console.log('\n\nStopping simulator...');
    clearInterval(sendInterval);
    wsClient.disconnect();
    console.log(`📊 Total frames sent: ${frameCounter}`);
    console.log('Simulator stopped.');
    Deno.exit(0);
  });

  Deno.addSignalListener('SIGTERM', () => {
    console.log('\n\nStopping simulator...');
    clearInterval(sendInterval);
    wsClient.disconnect();
    console.log(`📊 Total frames sent: ${frameCounter}`);
    console.log('Simulator stopped.');
    Deno.exit(0);
  });

  await new Promise(() => {});
}

runSimulator().catch((error) => {
  console.error('Simulator error:', error);
  Deno.exit(1);
});
