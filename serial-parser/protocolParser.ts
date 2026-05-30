import { MachineData } from '../config/protocol.ts';
import {
  ProtocolDefinition,
  BUILTIN_PROTOCOLS,
  calculateChecksum8,
  calculateCRC16ForProtocol,
} from './ProtocolConfig.ts';

enum ParseState {
  WAITING_FOR_HEADER,
  READING_HEADER,
  READING_LENGTH,
  READING_DATA,
  READING_CRC,
}

export class ProtocolParser {
  private state: ParseState = ParseState.WAITING_FOR_HEADER;
  private protocol: ProtocolDefinition;
  private headerMatchIndex: number = 0;
  private lengthBytes: number[] = [];
  private dataBytes: number[] = [];
  private crcBytes: number[] = [];
  private expectedDataLength: number = 0;

  constructor(protocolId: string = 'cnc-standard') {
    this.protocol = BUILTIN_PROTOCOLS[protocolId] || BUILTIN_PROTOCOLS['cnc-standard'];
  }

  setProtocol(protocolId: string): void {
    const newProtocol = BUILTIN_PROTOCOLS[protocolId];
    if (!newProtocol) {
      throw new Error(`Unknown protocol: ${protocolId}. Available: ${Object.keys(BUILTIN_PROTOCOLS).join(', ')}`);
    }
    this.protocol = newProtocol;
    this.reset();
  }

  getProtocol(): ProtocolDefinition {
    return this.protocol;
  }

  getAvailableProtocols(): ProtocolDefinition[] {
    return Object.values(BUILTIN_PROTOCOLS);
  }

  feed(byte: number): MachineData | null {
    switch (this.state) {
      case ParseState.WAITING_FOR_HEADER:
        return this.handleWaitingForHeader(byte);
      case ParseState.READING_HEADER:
        return this.handleReadingHeader(byte);
      case ParseState.READING_LENGTH:
        return this.handleReadingLength(byte);
      case ParseState.READING_DATA:
        return this.handleReadingData(byte);
      case ParseState.READING_CRC:
        return this.handleReadingCRC(byte);
    }
  }

  private handleWaitingForHeader(byte: number): MachineData | null {
    if (byte === this.protocol.frameHeader[0]) {
      this.headerMatchIndex = 1;
      if (this.protocol.frameHeader.length === 1) {
        this.transitionToLength();
        return null;
      }
      this.state = ParseState.READING_HEADER;
    }
    return null;
  }

  private handleReadingHeader(byte: number): MachineData | null {
    if (byte === this.protocol.frameHeader[this.headerMatchIndex]) {
      this.headerMatchIndex++;
      if (this.headerMatchIndex >= this.protocol.frameHeader.length) {
        this.transitionToLength();
      }
    } else if (byte === this.protocol.frameHeader[0]) {
      this.headerMatchIndex = 1;
      if (this.protocol.frameHeader.length === 1) {
        this.transitionToLength();
      }
    } else {
      this.state = ParseState.WAITING_FOR_HEADER;
      this.headerMatchIndex = 0;
    }
    return null;
  }

  private transitionToLength(): void {
    this.headerMatchIndex = 0;
    if (this.protocol.lengthFieldBytes > 0) {
      this.lengthBytes = [];
      this.state = ParseState.READING_LENGTH;
    } else {
      this.expectedDataLength = 0;
      this.dataBytes = [];
      this.state = ParseState.READING_DATA;
    }
  }

  private handleReadingLength(byte: number): MachineData | null {
    this.lengthBytes.push(byte);

    if (this.lengthBytes.length >= this.protocol.lengthFieldBytes) {
      this.expectedDataLength = this.decodeLength();

      if (this.protocol.lengthIncludesHeader) {
        const headerSize = this.protocol.frameHeader.length + this.protocol.lengthFieldBytes;
        this.expectedDataLength = Math.max(0, this.expectedDataLength - headerSize);
      }

      if (this.expectedDataLength === 0 || this.expectedDataLength > this.protocol.maxFrameSize) {
        this.reset();
        return null;
      }

      this.dataBytes = [];
      this.state = ParseState.READING_DATA;
    }
    return null;
  }

  private decodeLength(): number {
    if (this.protocol.lengthFieldEndian === 'big') {
      let value = 0;
      for (let i = 0; i < this.lengthBytes.length; i++) {
        value = (value << 8) | this.lengthBytes[i];
      }
      return value;
    }

    let value = 0;
    for (let i = this.lengthBytes.length - 1; i >= 0; i--) {
      value = (value << 8) | this.lengthBytes[i];
    }
    return value;
  }

  private handleReadingData(byte: number): MachineData | null {
    this.dataBytes.push(byte);

    if (this.dataBytes.length >= this.expectedDataLength) {
      if (this.protocol.crcFieldBytes > 0 && this.protocol.crcType !== 'none') {
        this.crcBytes = [];
        this.state = ParseState.READING_CRC;
      } else {
        const result = this.completeFrame();
        this.reset();
        return result;
      }
    }
    return null;
  }

  private handleReadingCRC(byte: number): MachineData | null {
    this.crcBytes.push(byte);

    if (this.crcBytes.length >= this.protocol.crcFieldBytes) {
      const result = this.completeFrame();
      this.reset();
      return result;
    }
    return null;
  }

  private completeFrame(): MachineData | null {
    if (this.protocol.crcType !== 'none' && this.protocol.crcFieldBytes > 0) {
      const data = new Uint8Array(this.dataBytes);

      if (this.protocol.crcType === 'crc16') {
        const expectedCrc = this.crcBytes.length >= 2
          ? (this.crcBytes[this.crcBytes.length - 1] << 8) | this.crcBytes[this.crcBytes.length - 2]
          : 0;
        const calculatedCrc = calculateCRC16ForProtocol(data);
        if (calculatedCrc !== expectedCrc) {
          return null;
        }
      } else if (this.protocol.crcType === 'checksum8') {
        const expectedChecksum = this.crcBytes[0];
        const calculatedChecksum = calculateChecksum8(data);
        if (calculatedChecksum !== expectedChecksum) {
          return null;
        }
      }
    }

    return this.parsePayload();
  }

  private parsePayload(): MachineData {
    const data = new Uint8Array(this.dataBytes);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const offsets = this.protocol.payloadOffsets;

    const readField = (field: string, scale: number = 1): number => {
      const def = offsets[field];
      if (!def) return 0;

      const le = def.endian === 'little';

      switch (def.type) {
        case 'float32':
          return view.getFloat32(def.offset, le) * scale;
        case 'uint8':
          return view.getUint8(def.offset) * scale;
        case 'uint16':
          return view.getUint16(def.offset, le) * scale;
        case 'int16':
          return view.getInt16(def.offset, le) * scale;
        default:
          return 0;
      }
    };

    return {
      timestamp: Date.now(),
      gcodeProgress: readField('gcodeProgress'),
      spindleSpeed: readField('spindleSpeed'),
      toolTemperature: readField('toolTemperature'),
      toolPosition: {
        x: readField('toolX'),
        y: readField('toolY'),
        z: readField('toolZ'),
      },
      feedRate: readField('feedRate'),
      coolantLevel: readField('coolantLevel'),
      status: this.parseStatus(readField('status')),
    };
  }

  private parseStatus(code: number): MachineData['status'] {
    switch (Math.round(code)) {
      case 0: return 'idle';
      case 1: return 'running';
      case 2: return 'paused';
      default: return 'error';
    }
  }

  feedChunk(chunk: Uint8Array): MachineData[] {
    const results: MachineData[] = [];
    for (let i = 0; i < chunk.length; i++) {
      const parsed = this.feed(chunk[i]);
      if (parsed) {
        results.push(parsed);
      }
    }
    return results;
  }

  reset(): void {
    this.state = ParseState.WAITING_FOR_HEADER;
    this.headerMatchIndex = 0;
    this.lengthBytes = [];
    this.dataBytes = [];
    this.crcBytes = [];
    this.expectedDataLength = 0;
  }

  getState(): string {
    return ParseState[this.state];
  }
}
