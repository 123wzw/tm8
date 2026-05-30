import { MachineData } from '../config/protocol.ts';

export type WsConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

type DataHandler = (data: MachineData) => void;
type EventHandler = (event: string, payload: unknown) => void;
type ConnectionHandler = (connected: boolean) => void;
type StateHandler = (state: WsConnectionState) => void;

export interface WebSocketClientConfig {
  maxReconnectAttempts: number;
  baseReconnectDelay: number;
  maxReconnectDelay: number;
  reconnectJitter: number;
  messageBufferSize: number;
  heartbeatInterval: number;
  heartbeatTimeout: number;
}

const DEFAULT_CONFIG: WebSocketClientConfig = {
  maxReconnectAttempts: Infinity,
  baseReconnectDelay: 1000,
  maxReconnectDelay: 30000,
  reconnectJitter: 0.3,
  messageBufferSize: 100,
  heartbeatInterval: 30000,
  heartbeatTimeout: 10000,
};

export class WebSocketClient {
  private ws: WebSocket | null = null;
  private url: string;
  private config: WebSocketClientConfig;
  private reconnectAttempts: number = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private dataHandlers: Set<DataHandler> = new Set();
  private eventHandlers: Set<EventHandler> = new Set();
  private connectionHandlers: Set<ConnectionHandler> = new Set();
  private stateHandlers: Set<StateHandler> = new Set();
  private messageBuffer: string[] = [];
  private connectionState: WsConnectionState = 'disconnected';
  private intentionallyDisconnected: boolean = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private lastHeartbeatResponse: number = 0;

  constructor(url: string, config: Partial<WebSocketClientConfig> = {}) {
    this.url = url;
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  connect(): Promise<void> {
    if (this.connectionState === 'connected' || this.connectionState === 'connecting') {
      return Promise.resolve();
    }

    this.intentionallyDisconnected = false;
    this.setState('connecting');

    return new Promise((resolve, reject) => {
      try {
        this.ws = new WebSocket(this.url);

        this.ws.onopen = () => {
          this.reconnectAttempts = 0;
          this.setState('connected');
          this.notifyConnectionHandlers(true);
          this.flushMessageBuffer();
          this.startHeartbeat();
          resolve();
        };

        this.ws.onmessage = (event) => {
          this.handleMessage(event.data);
        };

        this.ws.onclose = (event) => {
          this.stopHeartbeat();
          this.setState('disconnected');
          this.notifyConnectionHandlers(false);

          if (!this.intentionallyDisconnected) {
            this.scheduleReconnect();
          }

          if (this.connectionState === 'connecting') {
            reject(new Error(`WebSocket closed during connection: code=${event.code}`));
          }
        };

        this.ws.onerror = (error) => {
          console.error('WebSocket error:', error);
          if (this.connectionState === 'connecting') {
            reject(error);
          }
        };
      } catch (error) {
        this.setState('disconnected');
        reject(error);
      }
    });
  }

  private handleMessage(rawData: string): void {
    this.resetHeartbeatTimeout();

    try {
      const parsed = JSON.parse(rawData);

      if (parsed.type === 'pong') {
        this.lastHeartbeatResponse = Date.now();
        return;
      }

      if (parsed.type && parsed.data !== undefined) {
        this.notifyEventHandlers(parsed.type, parsed.data);
      } else {
        this.notifyDataHandlers(parsed as MachineData);
      }
    } catch (error) {
      console.error('Failed to parse WebSocket message:', error);
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionallyDisconnected) return;
    if (this.reconnectAttempts >= this.config.maxReconnectAttempts) {
      console.error('Max reconnect attempts reached');
      this.setState('disconnected');
      return;
    }

    this.setState('reconnecting');
    this.reconnectAttempts++;

    const baseDelay = this.config.baseReconnectDelay * Math.pow(2, this.reconnectAttempts - 1);
    const cappedDelay = Math.min(baseDelay, this.config.maxReconnectDelay);
    const jitter = cappedDelay * this.config.reconnectJitter * (Math.random() * 2 - 1);
    const delay = Math.max(100, cappedDelay + jitter);

    console.log(`[WS] Reconnecting in ${Math.round(delay)}ms (attempt ${this.reconnectAttempts})`);

    this.reconnectTimer = setTimeout(() => {
      this.connect().catch((error) => {
        console.error('[WS] Reconnect failed:', error);
      });
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping' }));

        this.heartbeatTimeoutTimer = setTimeout(() => {
          console.warn('[WS] Heartbeat timeout, closing connection');
          this.ws?.close(4000, 'Heartbeat timeout');
        }, this.config.heartbeatTimeout);
      }
    }, this.config.heartbeatInterval);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.resetHeartbeatTimeout();
  }

  private resetHeartbeatTimeout(): void {
    if (this.heartbeatTimeoutTimer) {
      clearTimeout(this.heartbeatTimeoutTimer);
      this.heartbeatTimeoutTimer = null;
    }
  }

  send(data: MachineData): void {
    const message = JSON.stringify(data);

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(message);
    } else {
      this.bufferMessage(message);
    }
  }

  private bufferMessage(message: string): void {
    this.messageBuffer.push(message);
    if (this.messageBuffer.length > this.config.messageBufferSize) {
      this.messageBuffer.shift();
    }
  }

  private flushMessageBuffer(): void {
    if (this.messageBuffer.length === 0) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const messages = [...this.messageBuffer];
    this.messageBuffer = [];

    for (const msg of messages) {
      try {
        this.ws.send(msg);
      } catch (error) {
        console.error('[WS] Failed to flush buffered message:', error);
        this.messageBuffer.unshift(msg);
        break;
      }
    }

    if (this.messageBuffer.length > 0) {
      console.warn(`[WS] ${this.messageBuffer.length} messages still buffered`);
    }
  }

  private setState(state: WsConnectionState): void {
    const prevState = this.connectionState;
    this.connectionState = state;
    if (prevState !== state) {
      this.notifyStateHandlers(state);
    }
  }

  addDataHandler(handler: DataHandler): void {
    this.dataHandlers.add(handler);
  }

  removeDataHandler(handler: DataHandler): void {
    this.dataHandlers.delete(handler);
  }

  addEventHandler(handler: EventHandler): void {
    this.eventHandlers.add(handler);
  }

  removeEventHandler(handler: EventHandler): void {
    this.eventHandlers.delete(handler);
  }

  addConnectionHandler(handler: ConnectionHandler): void {
    this.connectionHandlers.add(handler);
  }

  removeConnectionHandler(handler: ConnectionHandler): void {
    this.connectionHandlers.delete(handler);
  }

  addStateHandler(handler: StateHandler): void {
    this.stateHandlers.add(handler);
  }

  removeStateHandler(handler: StateHandler): void {
    this.stateHandlers.delete(handler);
  }

  private notifyDataHandlers(data: MachineData): void {
    for (const handler of this.dataHandlers) {
      try { handler(data); } catch (error) { console.error('Data handler error:', error); }
    }
  }

  private notifyEventHandlers(event: string, payload: unknown): void {
    for (const handler of this.eventHandlers) {
      try { handler(event, payload); } catch (error) { console.error('Event handler error:', error); }
    }
  }

  private notifyConnectionHandlers(connected: boolean): void {
    for (const handler of this.connectionHandlers) {
      try { handler(connected); } catch (error) { console.error('Connection handler error:', error); }
    }
  }

  private notifyStateHandlers(state: WsConnectionState): void {
    for (const handler of this.stateHandlers) {
      try { handler(state); } catch (error) { console.error('State handler error:', error); }
    }
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  getState(): WsConnectionState {
    return this.connectionState;
  }

  getReconnectAttempts(): number {
    return this.reconnectAttempts;
  }

  getBufferedMessageCount(): number {
    return this.messageBuffer.length;
  }

  disconnect(): void {
    this.intentionallyDisconnected = true;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.stopHeartbeat();

    if (this.ws) {
      this.ws.close(1000, 'Client disconnect');
      this.ws = null;
    }

    this.setState('disconnected');
    this.messageBuffer = [];
  }
}
