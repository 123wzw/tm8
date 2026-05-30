export const PROTOCOL = {
  FRAME_HEADER: [0xAA, 0x55],
  FRAME_HEADER_LENGTH: 2,
  LENGTH_FIELD_LENGTH: 2,
  CRC_FIELD_LENGTH: 2,
  MIN_FRAME_LENGTH: 6,
};

export interface MachineData {
  timestamp: number;
  gcodeProgress: number;
  spindleSpeed: number;
  toolTemperature: number;
  toolPosition: {
    x: number;
    y: number;
    z: number;
  };
  feedRate: number;
  coolantLevel: number;
  status: 'idle' | 'running' | 'paused' | 'error';
}

export const DATA_OFFSETS = {
  GCODE_PROGRESS: 0,
  SPINDLE_SPEED: 4,
  TOOL_TEMPERATURE: 8,
  TOOL_X: 12,
  TOOL_Y: 16,
  TOOL_Z: 20,
  FEED_RATE: 24,
  COOLANT_LEVEL: 28,
  STATUS: 32,
} as const;

export const ALERT_THRESHOLDS = {
  MAX_TOOL_TEMPERATURE: 85,
  MIN_SPINDLE_SPEED: 0,
  MAX_SPINDLE_SPEED: 12000,
  SPEED_FLUCTUATION_PERCENT: 15,
  MIN_COOLANT_LEVEL: 20,
} as const;

export const CRC16_TABLE = new Uint16Array(256);
for (let i = 0; i < 256; i++) {
  let crc = i;
  for (let j = 0; j < 8; j++) {
    crc = (crc & 1) ? (0xA001 ^ (crc >>> 1)) : (crc >>> 1);
  }
  CRC16_TABLE[i] = crc;
}
