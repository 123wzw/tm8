export interface SerialAdapterOptions {
  baudRate: number;
  dataBits: number;
  stopBits: number;
  parity: 'none' | 'even' | 'odd';
}

export type ConnectionType = 'webserial' | 'webusb' | 'none';

export interface SerialAdapter {
  connect(options: SerialAdapterOptions): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  onData(callback: (data: Uint8Array) => void): void;
  onError(callback: (error: Error) => void): void;
  onConnectionChange(callback: (connected: boolean) => void): void;
  sendCommand(command: Uint8Array): Promise<void>;
  getType(): ConnectionType;
}

export function detectSerialSupport(): ConnectionType {
  if ('serial' in navigator) {
    return 'webserial';
  }
  if ('usb' in navigator) {
    return 'webusb';
  }
  return 'none';
}

export function getConnectionTypeLabel(type: ConnectionType): string {
  switch (type) {
    case 'webserial': return 'Web Serial API';
    case 'webusb': return 'WebUSB (CDC)';
    case 'none': return '不支持';
  }
}

export function getBrowserRecommendation(): string {
  const ua = navigator.userAgent;
  const isEdge = ua.includes('Edg/');
  const isChrome = ua.includes('Chrome/') && !ua.includes('Edg/');
  const isFirefox = ua.includes('Firefox/');
  const isSafari = ua.includes('Safari/') && !ua.includes('Chrome/');

  if (isEdge) {
    return '当前使用 Edge 浏览器，Web Serial API 支持是实验性的。' +
      '请在地址栏输入 edge://flags/#enable-experimental-web-platform-features 开启实验特性，' +
      '或切换到 Chrome 浏览器。';
  }
  if (isFirefox || isSafari) {
    return '当前浏览器不支持 Web Serial API，请使用 Chrome 89+ 或 Edge（开启实验特性后）。';
  }
  if (isChrome) {
    return '请确保 Chrome 版本 >= 89，并在 HTTPS 或 localhost 环境下使用。';
  }
  return '请使用 Chrome 89+ 浏览器访问本系统。';
}
