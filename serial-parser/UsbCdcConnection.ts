import { SerialAdapter, SerialAdapterOptions, ConnectionType } from './SerialAdapter.ts';

const CDC_CLASS_CODE = 0x02;
const CDC_DATA_CLASS_CODE = 0x0A;

interface CDCInterface {
  interfaceNumber: number;
  alternate: USBAlternateInterface;
  endpointIn?: USBEndpoint;
  endpointOut?: USBEndpoint;
}

export class UsbCdcConnection implements SerialAdapter {
  private device: USBDevice | null = null;
  private interfaceNumber: number = -1;
  private endpointIn: USBEndpoint | null = null;
  private endpointOut: USBEndpoint | null = null;
  private isReading: boolean = false;
  private dataCallback: ((data: Uint8Array) => void) | null = null;
  private errorCallback: ((error: Error) => void) | null = null;
  private connectionCallback: ((connected: boolean) => void) | null = null;

  async connect(_options: SerialAdapterOptions): Promise<void> {
    if (!('usb' in navigator)) {
      throw new Error('WebUSB API is not supported in this browser');
    }

    try {
      this.device = await navigator.usb.requestDevice({
        filters: [
          { classCode: CDC_CLASS_CODE },
          { classCode: CDC_DATA_CLASS_CODE },
        ],
      });

      await this.device.open();

      const cdcInterface = this.findCDCInterface();
      if (!cdcInterface) {
        await this.device.close();
        this.device = null;
        throw new Error('No CDC interface found on the USB device');
      }

      this.interfaceNumber = cdcInterface.interfaceNumber;

      await this.device.claimInterface(this.interfaceNumber);

      this.endpointIn = cdcInterface.endpointIn || null;
      this.endpointOut = cdcInterface.endpointOut || null;

      if (this.endpointIn) {
        await this.device.selectAlternateInterface(this.interfaceNumber, cdcInterface.alternate.alternateSetting);
      }

      this.isReading = true;
      this.connectionCallback?.(true);
      this.startReading();
    } catch (error) {
      this.errorCallback?.(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  private findCDCInterface(): CDCInterface | null {
    if (!this.device) return null;

    for (const config of this.device.configurations) {
      for (const iface of config.interfaces) {
        for (const alt of iface.alternates) {
          if (alt.interfaceClass === CDC_CLASS_CODE || alt.interfaceClass === CDC_DATA_CLASS_CODE) {
            const result: CDCInterface = {
              interfaceNumber: iface.interfaceNumber,
              alternate: alt,
            };

            for (const ep of alt.endpoints) {
              if (ep.direction === 'in' && ep.type === 'bulk') {
                result.endpointIn = ep;
              } else if (ep.direction === 'out' && ep.type === 'bulk') {
                result.endpointOut = ep;
              }
            }

            if (result.endpointIn || result.endpointOut) {
              return result;
            }
          }
        }
      }
    }
    return null;
  }

  private async startReading(): Promise<void> {
    if (!this.device || !this.endpointIn) return;

    try {
      while (this.isReading && this.device.opened) {
        const result = await this.device.transferIn(this.endpointIn.endpointNumber, 64);

        if (result.status === 'ok' && result.data) {
          const data = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
          this.dataCallback?.(data);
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

    if (this.device) {
      try {
        if (this.interfaceNumber >= 0) {
          await this.device.releaseInterface(this.interfaceNumber);
        }
        await this.device.close();
      } catch {
      }
      this.device = null;
    }

    this.interfaceNumber = -1;
    this.endpointIn = null;
    this.endpointOut = null;
    this.connectionCallback?.(false);
  }

  isConnected(): boolean {
    return this.device !== null && this.device.opened;
  }

  onData(callback: (data: Uint8Array) => void): void {
    this.dataCallback = callback;
  }

  onError(callback: (error: Error) => void): void {
    this.errorCallback = callback;
  }

  onConnectionChange(callback: (connected: boolean) => void): void {
    this.connectionCallback = callback;
  }

  async sendCommand(command: Uint8Array): Promise<void> {
    if (!this.device || !this.endpointOut) {
      throw new Error('USB CDC device is not connected');
    }

    await this.device.transferOut(this.endpointOut.endpointNumber, command);
  }

  getType(): ConnectionType {
    return 'webusb';
  }
}
