import { MachineData, ALERT_THRESHOLDS } from '../config/protocol.ts';
import { DynamicThreshold, MaterialType } from './DynamicThreshold.ts';

export interface Alert {
  id: string;
  type: 'temperature' | 'spindle_speed' | 'speed_fluctuation' | 'coolant' | 'status';
  severity: 'warning' | 'critical';
  message: string;
  value: number;
  threshold: number;
  timestamp: number;
  acknowledged: boolean;
  material: MaterialType;
}

export interface AnomalyDetectorConfig {
  speedHistorySize?: number;
  alertCooldownMs?: number;
  useDynamicThreshold?: boolean;
}

export class AnomalyDetector {
  private config: Required<AnomalyDetectorConfig>;
  private speedHistory: number[] = [];
  private lastAlertTime: Map<string, number> = new Map();
  private alertHandlers: Set<(alert: Alert) => void | Promise<void>> = new Set();
  private activeAlerts: Map<string, Alert> = new Map();
  private dynamicThreshold: DynamicThreshold;
  private currentMaterial: MaterialType = 'default';

  constructor(config: AnomalyDetectorConfig = {}) {
    this.config = {
      speedHistorySize: 20,
      alertCooldownMs: 60000,
      useDynamicThreshold: true,
      ...config,
    };
    this.dynamicThreshold = new DynamicThreshold({
      windowSize: 500,
      sigmaMultiplier: 3,
      minSamples: 30,
      hardUpperBound: ALERT_THRESHOLDS.MAX_TOOL_TEMPERATURE + 30,
      hardLowerBound: 0,
      decayFactor: 0.995,
    });
  }

  setMaterial(material: MaterialType): void {
    this.currentMaterial = material;
    this.dynamicThreshold.setMaterial(material);
  }

  getMaterial(): MaterialType {
    return this.currentMaterial;
  }

  getDynamicThreshold(): DynamicThreshold {
    return this.dynamicThreshold;
  }

  addAlertHandler(handler: (alert: Alert) => void | Promise<void>): void {
    this.alertHandlers.add(handler);
  }

  removeAlertHandler(handler: (alert: Alert) => void | Promise<void>): void {
    this.alertHandlers.delete(handler);
  }

  analyze(data: MachineData): Alert[] {
    this.dynamicThreshold.train('toolTemperature', data.toolTemperature, this.currentMaterial);
    this.dynamicThreshold.train('spindleSpeed', data.spindleSpeed, this.currentMaterial);
    this.dynamicThreshold.train('feedRate', data.feedRate, this.currentMaterial);
    this.dynamicThreshold.train('coolantLevel', data.coolantLevel, this.currentMaterial);

    const alerts: Alert[] = [];

    const tempAlert = this.checkToolTemperature(data);
    if (tempAlert) alerts.push(tempAlert);

    const speedAlert = this.checkSpindleSpeed(data);
    if (speedAlert) alerts.push(speedAlert);

    const fluctuationAlert = this.checkSpeedFluctuation(data);
    if (fluctuationAlert) alerts.push(fluctuationAlert);

    const coolantAlert = this.checkCoolantLevel(data);
    if (coolantAlert) alerts.push(coolantAlert);

    const statusAlert = this.checkStatus(data);
    if (statusAlert) alerts.push(statusAlert);

    for (const alert of alerts) {
      this.processAlert(alert);
    }

    return alerts;
  }

  private checkToolTemperature(data: MachineData): Alert | null {
    const temp = data.toolTemperature;

    if (this.config.useDynamicThreshold) {
      const result = this.dynamicThreshold.isAnomaly('toolTemperature', temp, this.currentMaterial);

      if (result.anomalous) {
        const profile = this.dynamicThreshold.getThreshold('toolTemperature', this.currentMaterial);
        return {
          id: `temperature_${data.timestamp}`,
          type: 'temperature',
          severity: result.severity === 'critical' ? 'critical' : 'warning',
          message: `刀具温度异常 [${this.currentMaterial}]: ${temp.toFixed(1)}°C，` +
            `动态阈值上限: ${profile.upperBound.toFixed(1)}°C ` +
            `(μ=${profile.mean.toFixed(1)}, σ=${profile.stdDev.toFixed(1)}, ${this.config.useDynamicThreshold ? '3σ' : '固定'})`,
          value: temp,
          threshold: profile.upperBound,
          timestamp: data.timestamp,
          acknowledged: false,
          material: this.currentMaterial,
        };
      }
      return null;
    }

    const threshold = ALERT_THRESHOLDS.MAX_TOOL_TEMPERATURE;
    if (temp > threshold) {
      const severity = temp > threshold + 10 ? 'critical' : 'warning';
      return {
        id: `temperature_${data.timestamp}`,
        type: 'temperature',
        severity,
        message: `刀具温度过高: ${temp.toFixed(1)}°C，阈值: ${threshold}°C`,
        value: temp,
        threshold,
        timestamp: data.timestamp,
        acknowledged: false,
        material: this.currentMaterial,
      };
    }
    return null;
  }

  private checkSpindleSpeed(data: MachineData): Alert | null {
    const speed = data.spindleSpeed;

    if (data.status === 'running' && this.config.useDynamicThreshold) {
      const result = this.dynamicThreshold.isAnomaly('spindleSpeed', speed, this.currentMaterial);

      if (result.anomalous && result.deviation > 0) {
        const profile = this.dynamicThreshold.getThreshold('spindleSpeed', this.currentMaterial);
        return {
          id: `spindle_speed_${data.timestamp}`,
          type: 'spindle_speed',
          severity: result.severity === 'critical' ? 'critical' : 'warning',
          message: `主轴转速异常 [${this.currentMaterial}]: ${speed.toFixed(0)} RPM，` +
            `动态阈值上限: ${profile.upperBound.toFixed(0)} RPM ` +
            `(μ=${profile.mean.toFixed(0)}, σ=${profile.stdDev.toFixed(0)})`,
          value: speed,
          threshold: profile.upperBound,
          timestamp: data.timestamp,
          acknowledged: false,
          material: this.currentMaterial,
        };
      }
    }

    if (data.status === 'running') {
      if (speed <= ALERT_THRESHOLDS.MIN_SPINDLE_SPEED) {
        return {
          id: `spindle_speed_${data.timestamp}`,
          type: 'spindle_speed',
          severity: 'critical',
          message: `主轴转速异常: ${speed.toFixed(0)} RPM，运行时应大于 ${ALERT_THRESHOLDS.MIN_SPINDLE_SPEED} RPM`,
          value: speed,
          threshold: ALERT_THRESHOLDS.MIN_SPINDLE_SPEED,
          timestamp: data.timestamp,
          acknowledged: false,
          material: this.currentMaterial,
        };
      }

      if (speed > ALERT_THRESHOLDS.MAX_SPINDLE_SPEED) {
        return {
          id: `spindle_speed_${data.timestamp}`,
          type: 'spindle_speed',
          severity: 'critical',
          message: `主轴转速超限: ${speed.toFixed(0)} RPM，最大允许: ${ALERT_THRESHOLDS.MAX_SPINDLE_SPEED} RPM`,
          value: speed,
          threshold: ALERT_THRESHOLDS.MAX_SPINDLE_SPEED,
          timestamp: data.timestamp,
          acknowledged: false,
          material: this.currentMaterial,
        };
      }
    }

    return null;
  }

  private checkSpeedFluctuation(data: MachineData): Alert | null {
    if (data.status !== 'running') {
      this.speedHistory = [];
      return null;
    }

    this.speedHistory.push(data.spindleSpeed);
    if (this.speedHistory.length > this.config.speedHistorySize) {
      this.speedHistory.shift();
    }

    if (this.speedHistory.length < this.config.speedHistorySize) {
      return null;
    }

    const avgSpeed = this.speedHistory.reduce((a, b) => a + b, 0) / this.speedHistory.length;
    const maxSpeed = Math.max(...this.speedHistory);
    const minSpeed = Math.min(...this.speedHistory);
    const fluctuationPercent = ((maxSpeed - minSpeed) / avgSpeed) * 100;

    const threshold = ALERT_THRESHOLDS.SPEED_FLUCTUATION_PERCENT;

    if (fluctuationPercent > threshold) {
      return {
        id: `speed_fluctuation_${data.timestamp}`,
        type: 'speed_fluctuation',
        severity: 'warning',
        message: `主轴转速波动过大 [${this.currentMaterial}]: ${fluctuationPercent.toFixed(1)}%，阈值: ${threshold}%，平均: ${avgSpeed.toFixed(0)} RPM`,
        value: fluctuationPercent,
        threshold,
        timestamp: data.timestamp,
        acknowledged: false,
        material: this.currentMaterial,
      };
    }

    return null;
  }

  private checkCoolantLevel(data: MachineData): Alert | null {
    const level = data.coolantLevel;
    const threshold = ALERT_THRESHOLDS.MIN_COOLANT_LEVEL;

    if (level < threshold) {
      const severity = level < threshold / 2 ? 'critical' : 'warning';
      return {
        id: `coolant_${data.timestamp}`,
        type: 'coolant',
        severity,
        message: `冷却液液位过低: ${level.toFixed(1)}%，最低: ${threshold}%`,
        value: level,
        threshold,
        timestamp: data.timestamp,
        acknowledged: false,
        material: this.currentMaterial,
      };
    }
    return null;
  }

  private checkStatus(data: MachineData): Alert | null {
    if (data.status === 'error') {
      return {
        id: `status_${data.timestamp}`,
        type: 'status',
        severity: 'critical',
        message: '机床进入错误状态',
        value: 1,
        threshold: 0,
        timestamp: data.timestamp,
        acknowledged: false,
        material: this.currentMaterial,
      };
    }
    return null;
  }

  private processAlert(alert: Alert): void {
    const cooldownKey = alert.type;
    const lastTime = this.lastAlertTime.get(cooldownKey) || 0;

    if (alert.timestamp - lastTime < this.config.alertCooldownMs) {
      return;
    }

    this.lastAlertTime.set(cooldownKey, alert.timestamp);
    this.activeAlerts.set(alert.id, alert);
    this.notifyHandlers(alert);
  }

  private async notifyHandlers(alert: Alert): Promise<void> {
    for (const handler of this.alertHandlers) {
      try {
        await handler(alert);
      } catch (error) {
        console.error('Alert handler error:', error);
      }
    }
  }

  acknowledgeAlert(alertId: string): boolean {
    const alert = this.activeAlerts.get(alertId);
    if (alert) {
      alert.acknowledged = true;
      return true;
    }
    return false;
  }

  getActiveAlerts(): Alert[] {
    return Array.from(this.activeAlerts.values()).filter((a) => !a.acknowledged);
  }

  getAlertHistory(): Alert[] {
    return Array.from(this.activeAlerts.values());
  }

  clearAlerts(): void {
    this.activeAlerts.clear();
    this.lastAlertTime.clear();
  }

  reset(): void {
    this.speedHistory = [];
    this.clearAlerts();
  }
}
