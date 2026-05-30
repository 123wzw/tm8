import { ProtocolParser } from './protocolParser.ts';
import { MachineData } from '../config/protocol.ts';
import {
  SerialAdapter,
  SerialAdapterOptions,
  ConnectionType,
  detectSerialSupport,
  getBrowserRecommendation,
} from './SerialAdapter.ts';
import { UsbCdcConnection } from './UsbCdcConnection.ts';

export interface SerialConnectionOptions {
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: 'none' | 'even' | 'odd';
  protocolId?: string;
}

class WebSerialAdapter implements SerialAdapter {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private isReading: boolean = false;
  private dataCallback: ((data: Uint8Array) => void) | null = null;
  private errorCallback: ((error: Error) => void) | null = null;
  private connectionCallback: ((connected: boolean) => void) | null = null;

  async connect(options: SerialAdapterOptions): Promise<void> {
    this.port = await navigator.serial.requestPort();
    await this.port.open({
      baudRate: options.baudRate,
      dataBits: options.dataBits as 7 | 8,
      stopBits: options.stopBits as 1 | 2,
      parity: options.parity as ParityType,
      flowControl: 'none',
    });
    this.isReading = true;
    this.connectionCallback?.(true);
    this.startReading();
  }

  private async startReading(): Promise<void> {
    if (!this.port) return;
    try {
      while (this.isReading && this.port.readable) {
        this.reader = this.port.readable.getReader();
        try {
          while (true) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value) this.dataCallback?.(value);
          }
        } finally {
          this.reader.releaseLock();
        }
      }
    } catch (error) {
      if (this.isReading) {
        this.errorCallback?.(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  async disconnect(): Promise<void> {
    this.isReading = false;
    if (this.reader) {
      try { await this.reader.cancel(); } catch {}
      this.reader = null;
    }
    if (this.port) {
      try { await this.port.close(); } catch {}
      this.port = null;
    }
    this.connectionCallback?.(false);
  }

  isConnected(): boolean {
    return this.port !== null && this.port.readable !== null;
  }

  onData(callback: (data: Uint8Array) => void): void { this.dataCallback = callback; }
  onError(callback: (error: Error) => void): void { this.errorCallback = callback; }
  onConnectionChange(callback: (connected: boolean) => void): void { this.connectionCallback = callback; }

  async sendCommand(command: Uint8Array): Promise<void> {
    if (!this.port || !this.port.writable) throw new Error('Serial port is not connected');
    const writer = this.port.writable.getWriter();
    try { await writer.write(command); } finally { writer.releaseLock(); }
  }

  getType(): ConnectionType { return 'webserial'; }
}

export class SerialConnection {
  private adapter: SerialAdapter | null = null;
  private parser: ProtocolParser = new ProtocolParser();
  private dataCallback: ((data: MachineData) => void) | null = null;
  private errorCallback: ((error: Error) => void) | null = null;
  private connectionCallback: ((connected: boolean) => void) | null = null;
  private activeConnectionType: ConnectionType = 'none';

  static detectSupport(): ConnectionType {
    return detectSerialSupport();
  }

  static getBrowserRecommendation(): string {
    return getBrowserRecommendation();
  }

  setDataCallback(callback: (data: MachineData) => void): void {
    this.dataCallback = callback;
  }

  setErrorCallback(callback: (error: Error) => void): void {
    this.errorCallback = callback;
  }

  setConnectionCallback(callback: (connected: boolean) => void): void {
    this.connectionCallback = callback;
  }

  getConnectionType(): ConnectionType {
    return this.activeConnectionType;
  }

  setProtocol(protocolId: string): void {
    this.parser.setProtocol(protocolId);
  }

  getAvailableProtocols() {
    return this.parser.getAvailableProtocols();
  }

  async connect(options: SerialConnectionOptions): Promise<void> {
    const supportType = detectSerialSupport();

    if (supportType === 'none') {
      const recommendation = getBrowserRecommendation();
      throw new Error(
        `当前浏览器不支持串口通信。\n${recommendation}\n\n` +
        '请使用以下方式之一：\n' +
        '1. Chrome 89+ 浏览器（推荐）\n' +
        '2. Edge 浏览器并在 edge://flags 中开启实验性 Web 平台特性\n' +
        '3. 支持 WebUSB 的浏览器，连接 USB CDC 设备'
      );
    }

    try {
      if (supportType === 'webserial') {
        this.adapter = new WebSerialAdapter();
      } else {
        this.adapter = new UsbCdcConnection();
      }

      this.activeConnectionType = supportType;

      this.adapter.onData((chunk: Uint8Array) => {
        const results = this.parser.feedChunk(chunk);
        for (const data of results) {
          this.dataCallback?.(data);
        }
      });

      this.adapter.onError((error: Error) => {
        this.errorCallback?.(error);
      });

      this.adapter.onConnectionChange((connected: boolean) => {
        if (!connected) {
          this.activeConnectionType = 'none';
        }
        this.connectionCallback?.(connected);
      });

      this.parser.reset();

      if (options.protocolId) {
        this.parser.setProtocol(options.protocolId);
      }

      await this.adapter.connect({
        baudRate: options.baudRate,
        dataBits: options.dataBits,
        stopBits: options.stopBits,
        parity: options.parity,
      });
    } catch (error) {
      this.activeConnectionType = 'none';

      if (supportType === 'webserial' && error instanceof Error &&
          error.message.includes('Access to serial ports is not allowed')) {
        this.adapter = null;
        const fallbackError = new Error(
          'Web Serial API 访问被拒绝。可能原因：\n' +
          '1. 当前浏览器（如 Edge）需要手动开启 Web Serial 支持\n' +
          '   → 在地址栏输入 edge://flags/#enable-experimental-web-platform-features 并启用\n' +
          '2. 页面不在 HTTPS 或 localhost 环境下\n' +
          '3. 用户取消了设备选择\n\n' +
          '建议：切换到 Chrome 89+ 浏览器，或尝试 WebUSB 方式连接 USB CDC 设备。'
        );
        this.errorCallback?.(fallbackError);
        throw fallbackError;
      }

      this.errorCallback?.(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    if (this.adapter) {
      await this.adapter.disconnect();
      this.adapter = null;
    }
    this.activeConnectionType = 'none';
    this.parser.reset();
  }

  isConnected(): boolean {
    return this.adapter !== null && this.adapter.isConnected();
  }

  async sendCommand(command: Uint8Array): Promise<void> {
    if (!this.adapter) throw new Error('No active connection');
    await this.adapter.sendCommand(command);
  }
}
