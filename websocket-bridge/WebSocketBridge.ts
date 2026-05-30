import { WebSocket } from 'https://deno.land/x/oak@v12.6.1/mod.ts';
import { MachineData } from '../config/protocol.ts';

type DataHandler = (data: MachineData) => void | Promise<void>;

export class WebSocketBridge {
  private clients: Set<WebSocket> = new Set();
  private dataHandlers: Set<DataHandler> = new Set();
  private connectionHandlers: Set<(count: number) => void> = new Set();

  addDataHandler(handler: DataHandler): void {
    this.dataHandlers.add(handler);
  }

  removeDataHandler(handler: DataHandler): void {
    this.dataHandlers.delete(handler);
  }

  addConnectionHandler(handler: (count: number) => void): void {
    this.connectionHandlers.add(handler);
  }

  removeConnectionHandler(handler: (count: number) => void): void {
    this.connectionHandlers.delete(handler);
  }

  handleConnection(ws: WebSocket): void {
    this.clients.add(ws);
    this.notifyConnectionChange();

    ws.onmessage = async (event) => {
      try {
        const data: MachineData = JSON.parse(event.data);
        data.timestamp = Date.now();
        await this.notifyDataHandlers(data);
        this.broadcast(data);
      } catch (error) {
        console.error('Failed to parse WebSocket message:', error);
      }
    };

    ws.onclose = () => {
      this.clients.delete(ws);
      this.notifyConnectionChange();
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      this.clients.delete(ws);
      this.notifyConnectionChange();
    };
  }

  private async notifyDataHandlers(data: MachineData): Promise<void> {
    for (const handler of this.dataHandlers) {
      try {
        await handler(data);
      } catch (error) {
        console.error('Data handler error:', error);
      }
    }
  }

  private notifyConnectionChange(): void {
    const count = this.clients.size;
    for (const handler of this.connectionHandlers) {
      try {
        handler(count);
      } catch (error) {
        console.error('Connection handler error:', error);
      }
    }
  }

  broadcast(data: MachineData): void {
    const message = JSON.stringify(data);
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(message);
        } catch (error) {
          console.error('Failed to broadcast to client:', error);
        }
      }
    }
  }

  broadcastEvent(event: string, payload: unknown): void {
    const message = JSON.stringify({ type: event, data: payload });
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(message);
        } catch (error) {
          console.error('Failed to broadcast event:', error);
        }
      }
    }
  }

  getClientCount(): number {
    return this.clients.size;
  }

  closeAll(): void {
    for (const client of this.clients) {
      try {
        client.close(1000, 'Server shutting down');
      } catch {
      }
    }
    this.clients.clear();
    this.notifyConnectionChange();
  }
}
