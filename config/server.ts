export interface ServerConfig {
  port: number;
  host: string;
  publicDir: string;
  corsOrigins: string[];
}

export interface InfluxDBEnvConfig {
  url: string;
  token: string;
  org: string;
  bucket: string;
  measurement: string;
}

export interface EmailEnvConfig {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPassword: string;
  fromEmail: string;
  toEmails: string;
  useTLS: string;
}

export const serverConfig: ServerConfig = {
  port: parseInt(Deno.env.get('SERVER_PORT') || '8080'),
  host: Deno.env.get('SERVER_HOST') || '0.0.0.0',
  publicDir: Deno.env.get('PUBLIC_DIR') || './public',
  corsOrigins: (Deno.env.get('CORS_ORIGINS') || '*').split(','),
};

export const influxDBConfig: InfluxDBEnvConfig = {
  url: Deno.env.get('INFLUXDB_URL') || 'http://localhost:8086',
  token: Deno.env.get('INFLUXDB_TOKEN') || 'my-token',
  org: Deno.env.get('INFLUXDB_ORG') || 'my-org',
  bucket: Deno.env.get('INFLUXDB_BUCKET') || 'cnc_data',
  measurement: Deno.env.get('INFLUXDB_MEASUREMENT') || 'cnc_machine',
};

export const emailConfig: EmailEnvConfig = {
  smtpHost: Deno.env.get('SMTP_HOST') || 'smtp.example.com',
  smtpPort: parseInt(Deno.env.get('SMTP_PORT') || '587'),
  smtpUser: Deno.env.get('SMTP_USER') || 'user@example.com',
  smtpPassword: Deno.env.get('SMTP_PASSWORD') || 'password',
  fromEmail: Deno.env.get('FROM_EMAIL') || 'alerts@factory.com',
  toEmails: Deno.env.get('TO_EMAILS') || 'admin@factory.com,engineer@factory.com',
  useTLS: Deno.env.get('SMTP_USE_TLS') || 'true',
};
