import { MachineData } from '../config/protocol.ts';

export interface InfluxDBConfig {
  url: string;
  token: string;
  org: string;
  bucket: string;
  measurement?: string;
}

export interface QueryOptions {
  start: string;
  stop?: string;
  window?: string;
  limit?: number;
}

export class InfluxDBClient {
  private config: Required<InfluxDBConfig>;
  private writeUrl: string;
  private queryUrl: string;

  constructor(config: InfluxDBConfig) {
    this.config = {
      measurement: 'cnc_machine',
      ...config,
    };
    this.writeUrl = `${this.config.url}/api/v2/write?org=${encodeURIComponent(this.config.org)}&bucket=${encodeURIComponent(this.config.bucket)}&precision=ms`;
    this.queryUrl = `${this.config.url}/api/v2/query?org=${encodeURIComponent(this.config.org)}`;
  }

  async writeBatch(dataList: MachineData[]): Promise<void> {
    if (dataList.length === 0) return;

    const lineProtocol = dataList
      .map((data) => this.formatLineProtocol(data))
      .join('\n');

    const response = await fetch(this.writeUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Token ${this.config.token}`,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: lineProtocol,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`InfluxDB batch write failed: ${response.status} - ${errorText}`);
    }
  }

  private formatLineProtocol(data: MachineData): string {
    const measurement = this.config.measurement;
    const tags = `machine=cnc_001,status=${data.status}`;
    const fields = [
      `gcode_progress=${data.gcodeProgress}`,
      `spindle_speed=${data.spindleSpeed}`,
      `tool_temperature=${data.toolTemperature}`,
      `tool_x=${data.toolPosition.x}`,
      `tool_y=${data.toolPosition.y}`,
      `tool_z=${data.toolPosition.z}`,
      `feed_rate=${data.feedRate}`,
      `coolant_level=${data.coolantLevel}`,
    ].join(',');

    return `${measurement},${tags} ${fields} ${data.timestamp}`;
  }

  async queryLatest(field: string): Promise<number | null> {
    const fluxQuery = `
      from(bucket: "${this.config.bucket}")
        |> range(start: -1h)
        |> filter(fn: (r) => r._measurement == "${this.config.measurement}" and r._field == "${field}")
        |> last()
    `;

    const result = await this.executeQuery(fluxQuery);
    if (result.length > 0 && result[0].values.length > 0) {
      return result[0].values[result[0].values.length - 1].value as number;
    }
    return null;
  }

  async queryRange(field: string, options: QueryOptions): Promise<Array<{ time: number; value: number }>> {
    const windowClause = options.window ? `|> aggregateWindow(every: ${options.window}, fn: mean)` : '';
    const limitClause = options.limit ? `|> limit(n: ${options.limit})` : '';

    const fluxQuery = `
      from(bucket: "${this.config.bucket}")
        |> range(start: ${options.start}${options.stop ? `, stop: ${options.stop}` : ''})
        |> filter(fn: (r) => r._measurement == "${this.config.measurement}" and r._field == "${field}")
        ${windowClause}
        ${limitClause}
        |> sort(columns: ["_time"])
    `;

    const result = await this.executeQuery(fluxQuery);
    if (result.length > 0) {
      return result[0].values.map((v) => ({
        time: new Date(v.time as string).getTime(),
        value: v.value as number,
      }));
    }
    return [];
  }

  private async executeQuery(fluxQuery: string): Promise<Array<{
    name: string;
    tags: Record<string, string>;
    values: Array<{ time: string; value: number | string }>;
  }>> {
    const response = await fetch(this.queryUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Token ${this.config.token}`,
        'Content-Type': 'application/vnd.flux',
        'Accept': 'application/csv',
      },
      body: fluxQuery.trim(),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`InfluxDB query failed: ${response.status} - ${errorText}`);
    }

    const csvText = await response.text();
    return this.parseCSV(csvText);
  }

  private parseCSV(csvText: string): Array<{
    name: string;
    tags: Record<string, string>;
    values: Array<{ time: string; value: number | string }>;
  }> {
    const lines = csvText.trim().split('\n');
    const tables: Map<string, {
      name: string;
      tags: Record<string, string>;
      values: Array<{ time: string; value: number | string }>;
    }> = new Map();

    let headerLine: string[] | null = null;

    for (const line of lines) {
      if (line.startsWith('#') || line.trim() === '') {
        continue;
      }

      const columns = line.split(',');

      if (!headerLine) {
        headerLine = columns;
        continue;
      }

      const row: Record<string, string> = {};
      for (let i = 0; i < columns.length; i++) {
        row[headerLine[i]] = columns[i];
      }

      const tableKey = row['_field'] || 'default';

      if (!tables.has(tableKey)) {
        tables.set(tableKey, {
          name: tableKey,
          tags: {},
          values: [],
        });
      }

      const table = tables.get(tableKey)!;
      const value = row['_value'];
      const parsedValue = !isNaN(Number(value)) ? Number(value) : value;

      table.values.push({
        time: row['_time'] || '',
        value: parsedValue,
      });
    }

    return Array.from(tables.values());
  }

  async ping(): Promise<boolean> {
    try {
      const response = await fetch(`${this.config.url}/health`, {
        method: 'GET',
        headers: {
          'Authorization': `Token ${this.config.token}`,
        },
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
