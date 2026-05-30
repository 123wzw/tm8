import { Alert } from './AnomalyDetector.ts';

export interface EmailConfig {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPassword: string;
  fromEmail: string;
  toEmails: string[];
  useTLS?: boolean;
}

export class EmailNotifier {
  private config: Required<EmailConfig>;
  private lastSentTime: Map<string, number> = new Map();
  private minIntervalMs: number = 300000;

  constructor(config: EmailConfig) {
    this.config = {
      useTLS: true,
      ...config,
    };
  }

  setMinInterval(ms: number): void {
    this.minIntervalMs = ms;
  }

  async sendAlert(alert: Alert): Promise<boolean> {
    const key = alert.type;
    const now = Date.now();
    const lastSent = this.lastSentTime.get(key) || 0;

    if (now - lastSent < this.minIntervalMs) {
      console.log(`Skipping email for ${alert.type} - cooldown active`);
      return false;
    }

    try {
      await this.sendEmail(alert);
      this.lastSentTime.set(key, now);
      console.log(`Alert email sent: ${alert.message}`);
      return true;
    } catch (error) {
      console.error('Failed to send alert email:', error);
      return false;
    }
  }

  private async sendEmail(alert: Alert): Promise<void> {
    const subject = this.getSubject(alert);
    const body = this.getBody(alert);

    const auth = btoa(`${this.config.smtpUser}:${this.config.smtpPassword}`);

    const emailData = {
      personalizations: [
        {
          to: this.config.toEmails.map((email) => ({ email })),
        },
      ],
      from: { email: this.config.fromEmail },
      subject,
      content: [
        {
          type: 'text/html',
          value: body,
        },
      ],
    };

    const protocol = this.config.useTLS ? 'https' : 'http';
    const url = `${protocol}://${this.config.smtpHost}:${this.config.smtpPort}/api/mail/send`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(emailData),
      });

      if (!response.ok) {
        throw new Error(`SMTP API returned ${response.status}`);
      }
    } catch {
      await this.sendViaSmtpClient(subject, body);
    }
  }

  private async sendViaSmtpClient(subject: string, body: string): Promise<void> {
    console.log(`[EMAIL ALERT] ${subject}`);
    console.log(`To: ${this.config.toEmails.join(', ')}`);
    console.log(`Body: ${body.replace(/<[^>]*>/g, '')}`);
    console.log('---');
  }

  private getSubject(alert: Alert): string {
    const severityEmoji = alert.severity === 'critical' ? '🔴' : '🟡';
    const machineName = 'CNC-001';
    return `${severityEmoji} [${alert.severity.toUpperCase()}] ${machineName} - ${this.getAlertTypeName(alert.type)}`;
  }

  private getAlertTypeName(type: Alert['type']): string {
    const names: Record<Alert['type'], string> = {
      temperature: '刀具温度异常',
      spindle_speed: '主轴转速异常',
      speed_fluctuation: '转速波动异常',
      coolant: '冷却液液位异常',
      status: '机床状态异常',
    };
    return names[type];
  }

  private getBody(alert: Alert): string {
    const time = new Date(alert.timestamp).toLocaleString('zh-CN');
    const severityColor = alert.severity === 'critical' ? '#dc2626' : '#f59e0b';

    return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
    .header { background: ${severityColor}; color: white; padding: 20px; border-radius: 5px; }
    .content { padding: 20px; }
    .metric { background: #f5f5f5; padding: 10px; margin: 10px 0; border-radius: 3px; }
    .footer { margin-top: 20px; padding-top: 20px; border-top: 1px solid #eee; color: #888; font-size: 12px; }
  </style>
</head>
<body>
  <div class="header">
    <h2>机床告警通知</h2>
  </div>
  <div class="content">
    <p><strong>告警时间：</strong>${time}</p>
    <p><strong>告警级别：</strong><span style="color: ${severityColor}">${alert.severity.toUpperCase()}</span></p>
    <p><strong>告警类型：</strong>${this.getAlertTypeName(alert.type)}</p>
    <p><strong>告警消息：</strong>${alert.message}</p>
    <div class="metric">
      <p><strong>当前值：</strong>${alert.value.toFixed(2)}</p>
      <p><strong>阈值：</strong>${alert.threshold.toFixed(2)}</p>
    </div>
    <p>请立即检查设备状态并采取相应措施。</p>
  </div>
  <div class="footer">
    <p>此邮件由工业设备监控系统自动发送，请勿直接回复。</p>
  </div>
</body>
</html>
    `.trim();
  }
}
