import { CRC16_TABLE } from '../config/protocol.ts';

export function calculateCRC16(data: Uint8Array): number {
  let crc = 0xFFFF;
  for (let i = 0; i < data.length; i++) {
    const index = (crc ^ data[i]) & 0xFF;
    crc = (crc >>> 8) ^ CRC16_TABLE[index];
  }
  return crc & 0xFFFF;
}

export function verifyCRC16(data: Uint8Array, expectedCrc: number): boolean {
  const calculatedCrc = calculateCRC16(data);
  return calculatedCrc === expectedCrc;
}
