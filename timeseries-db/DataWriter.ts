import { InfluxDBClient, InfluxDBConfig } from './InfluxDBClient.ts';
import { MachineData } from '../config/protocol.ts';

export class DataWriter {
  private client: InfluxDBClient;
  private buffer: MachineData[] = [];
  private flushInterval: number;
  private maxBufferSize: number;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private isRunning: boolean = false;
  private isFlushing: boolean = false;
  private totalWritten: number = 0;
  private totalBatches: number = 0;
  private lastFlushTime: number = 0;

  constructor(
    config: InfluxDBConfig,
    options: { flushInterval?: number; maxBufferSize?: number } = {}
  ) {
    this.client = new InfluxDBClient(config);
    this.flushInterval = options.flushInterval ?? 1000;
    this.maxBufferSize = options.maxBufferSize ?? 100;
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.startFlushTimer();
  }

  stop(): void {
    this.isRunning = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.flush().catch((error) => {
      console.error('Error flushing remaining data:', error);
    });
  }

  write(data: MachineData): void {
    this.buffer.push(data);

    if (this.buffer.length >= this.maxBufferSize) {
      this.flush().catch((error) => {
        console.error('Error flushing buffer:', error);
      });
    }
  }

  private startFlushTimer(): void {
    this.timerId = setInterval(() => {
      this.flush().catch((error) => {
        console.error('Error in periodic flush:', error);
      });
    }, this.flushInterval);
  }

  private async flush(): Promise<void> {
    if (this.buffer.length === 0 || this.isFlushing) return;

    this.isFlushing = true;
    const dataToWrite = [...this.buffer];
    this.buffer = [];

    try {
      await this.client.writeBatch(dataToWrite);
      this.totalWritten += dataToWrite.length;
      this.totalBatches++;
      this.lastFlushTime = Date.now();
    } catch (error) {
      console.error('Failed to write to InfluxDB, requeuing data:', error);
      this.buffer.unshift(...dataToWrite);

      if (this.buffer.length > this.maxBufferSize * 10) {
        console.warn(`Buffer overflow (${this.buffer.length} items), dropping oldest data`);
        this.buffer = this.buffer.slice(-this.maxBufferSize);
      }
    } finally {
      this.isFlushing = false;
    }
  }

  getBufferSize(): number {
    return this.buffer.length;
  }

  getStats(): { totalWritten: number; totalBatches: number; lastFlushTime: number; bufferLength: number } {
    return {
      totalWritten: this.totalWritten,
      totalBatches: this.totalBatches,
      lastFlushTime: this.lastFlushTime,
      bufferLength: this.buffer.length,
    };
  }

  getClient(): InfluxDBClient {
    return this.client;
  }
}
