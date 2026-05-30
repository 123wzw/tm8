import { CNCMachineModel } from './CNCMachineModel.ts';
import { MachineData } from '../config/protocol.ts';
import { WebSocketClient } from '../websocket-bridge/WebSocketClient.ts';

export class DigitalTwinController {
  private model: CNCMachineModel;
  private wsClient: WebSocketClient;
  private container: HTMLElement;
  private isRunning: boolean = false;
  private lastData: MachineData | null = null;

  constructor(container: HTMLElement, wsUrl: string) {
    this.container = container;
    this.model = new CNCMachineModel(container);
    this.wsClient = new WebSocketClient(wsUrl);

    this.wsClient.addDataHandler((data) => {
      this.lastData = data;
      this.model.update(data);
    });
  }

  async start(): Promise<void> {
    if (this.isRunning) return;

    try {
      await this.wsClient.connect();
      this.model.start();
      this.isRunning = true;
    } catch (error) {
      console.error('Failed to start digital twin:', error);
      throw error;
    }
  }

  stop(): void {
    if (!this.isRunning) return;

    this.wsClient.disconnect();
    this.model.stop();
    this.isRunning = false;
  }

  getLastData(): MachineData | null {
    return this.lastData;
  }

  setDataHandler(handler: (data: MachineData) => void): void {
    this.wsClient.addDataHandler(handler);
  }

  setConnectionHandler(handler: (connected: boolean) => void): void {
    this.wsClient.addConnectionHandler(handler);
  }

  isConnected(): boolean {
    return this.wsClient.isConnected();
  }

  toggleExplosion(): boolean {
    return this.model.toggleExplosion();
  }

  setExplosionProgress(progress: number): void {
    this.model.setExplosion(progress);
  }

  isExplodedView(): boolean {
    return this.model.isExplodedView();
  }

  dispose(): void {
    this.stop();
    this.model.dispose();
  }
}
