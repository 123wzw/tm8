import { CRC16_TABLE } from '../config/protocol.ts';

export type CrcType = 'crc16' | 'checksum8' | 'none';

export interface ProtocolDefinition {
  id: string;
  name: string;
  description: string;
  frameHeader: number[];
  lengthFieldBytes: number;
  lengthFieldEndian: 'little' | 'big';
  lengthIncludesHeader: boolean;
  crcType: CrcType;
  crcFieldBytes: number;
  maxFrameSize: number;
  payloadOffsets: Record<string, { offset: number; type: 'float32' | 'uint8' | 'uint16' | 'int16'; endian: 'little' | 'big' }>;
}

export const BUILTIN_PROTOCOLS: Record<string, ProtocolDefinition> = {
  'cnc-standard': {
    id: 'cnc-standard',
    name: 'CNC 标准协议 (0xAA55)',
    description: '标准 CNC 机床串口协议，帧头 0xAA 0x55，CRC16 校验',
    frameHeader: [0xAA, 0x55],
    lengthFieldBytes: 2,
    lengthFieldEndian: 'little',
    lengthIncludesHeader: false,
    crcType: 'crc16',
    crcFieldBytes: 2,
    maxFrameSize: 1024,
    payloadOffsets: {
      gcodeProgress: { offset: 0, type: 'float32', endian: 'little' },
      spindleSpeed: { offset: 4, type: 'float32', endian: 'little' },
      toolTemperature: { offset: 8, type: 'float32', endian: 'little' },
      toolX: { offset: 12, type: 'float32', endian: 'little' },
      toolY: { offset: 16, type: 'float32', endian: 'little' },
      toolZ: { offset: 20, type: 'float32', endian: 'little' },
      feedRate: { offset: 24, type: 'float32', endian: 'little' },
      coolantLevel: { offset: 28, type: 'float32', endian: 'little' },
      status: { offset: 32, type: 'uint8', endian: 'little' },
    },
  },
  'cnc-extended': {
    id: 'cnc-extended',
    name: 'CNC 扩展协议 (0x7E7E)',
    description: '扩展 CNC 机床串口协议，帧头 0x7E 0x7E，8位校验和',
    frameHeader: [0x7E, 0x7E],
    lengthFieldBytes: 2,
    lengthFieldEndian: 'big',
    lengthIncludesHeader: false,
    crcType: 'checksum8',
    crcFieldBytes: 1,
    maxFrameSize: 2048,
    payloadOffsets: {
      gcodeProgress: { offset: 0, type: 'uint16', endian: 'big' },
      spindleSpeed: { offset: 2, type: 'uint16', endian: 'big' },
      toolTemperature: { offset: 4, type: 'int16', endian: 'big' },
      toolX: { offset: 6, type: 'int16', endian: 'big' },
      toolY: { offset: 8, type: 'int16', endian: 'big' },
      toolZ: { offset: 10, type: 'int16', endian: 'big' },
      feedRate: { offset: 12, type: 'uint16', endian: 'big' },
      coolantLevel: { offset: 14, type: 'uint8', endian: 'big' },
      status: { offset: 15, type: 'uint8', endian: 'big' },
    },
  },
  'cnc-simple': {
    id: 'cnc-simple',
    name: 'CNC 简易协议 (0xA5A5)',
    description: '简易协议，帧头 0xA5 0xA5，无校验',
    frameHeader: [0xA5, 0xA5],
    lengthFieldBytes: 1,
    lengthFieldEndian: 'little',
    lengthIncludesHeader: false,
    crcType: 'none',
    crcFieldBytes: 0,
    maxFrameSize: 512,
    payloadOffsets: {
      gcodeProgress: { offset: 0, type: 'uint8', endian: 'little' },
      spindleSpeed: { offset: 1, type: 'uint16', endian: 'little' },
      toolTemperature: { offset: 3, type: 'uint8', endian: 'little' },
      toolX: { offset: 4, type: 'int16', endian: 'little' },
      toolY: { offset: 6, type: 'int16', endian: 'little' },
      toolZ: { offset: 8, type: 'int16', endian: 'little' },
      feedRate: { offset: 10, type: 'uint16', endian: 'little' },
      coolantLevel: { offset: 12, type: 'uint8', endian: 'little' },
      status: { offset: 13, type: 'uint8', endian: 'little' },
    },
  },
};

export function calculateChecksum8(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum = (sum + data[i]) & 0xFF;
  }
  return (~sum + 1) & 0xFF;
}

export function calculateCRC16ForProtocol(data: Uint8Array): number {
  let crc = 0xFFFF;
  for (let i = 0; i < data.length; i++) {
    const index = (crc ^ data[i]) & 0xFF;
    crc = (crc >>> 8) ^ CRC16_TABLE[index];
  }
  return crc & 0xFFFF;
}
