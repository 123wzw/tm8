export type MaterialType = 'aluminum' | 'steel' | 'titanium' | 'copper' | 'plastic' | 'default';

export interface ThresholdProfile {
  mean: number;
  stdDev: number;
  upperBound: number;
  lowerBound: number;
  sampleCount: number;
  lastUpdated: number;
}

export interface DynamicThresholdConfig {
  windowSize: number;
  sigmaMultiplier: number;
  minSamples: number;
  hardUpperBound?: number;
  hardLowerBound?: number;
  decayFactor: number;
}

const MATERIAL_DEFAULTS: Record<MaterialType, Record<string, { baseMean: number; baseStdDev: number }>> = {
  aluminum: {
    toolTemperature: { baseMean: 55, baseStdDev: 8 },
    spindleSpeed: { baseMean: 10000, baseStdDev: 800 },
  },
  steel: {
    toolTemperature: { baseMean: 72, baseStdDev: 10 },
    spindleSpeed: { baseMean: 6000, baseStdDev: 600 },
  },
  titanium: {
    toolTemperature: { baseMean: 85, baseStdDev: 12 },
    spindleSpeed: { baseMean: 4000, baseStdDev: 400 },
  },
  copper: {
    toolTemperature: { baseMean: 50, baseStdDev: 7 },
    spindleSpeed: { baseMean: 9000, baseStdDev: 700 },
  },
  plastic: {
    toolTemperature: { baseMean: 35, baseStdDev: 5 },
    spindleSpeed: { baseMean: 12000, baseStdDev: 1000 },
  },
  default: {
    toolTemperature: { baseMean: 65, baseStdDev: 10 },
    spindleSpeed: { baseMean: 8000, baseStdDev: 800 },
  },
};

export class DynamicThreshold {
  private profiles: Map<string, Map<MaterialType, ThresholdProfile>> = new Map();
  private historyBuffers: Map<string, Map<MaterialType, number[]>> = new Map();
  private config: DynamicThresholdConfig;
  private currentMaterial: MaterialType = 'default';

  constructor(config: Partial<DynamicThresholdConfig> = {}) {
    this.config = {
      windowSize: 500,
      sigmaMultiplier: 3,
      minSamples: 30,
      hardUpperBound: undefined,
      hardLowerBound: undefined,
      decayFactor: 0.995,
      ...config,
    };

    this.initializeProfiles();
  }

  private initializeProfiles(): void {
    const metrics = ['toolTemperature', 'spindleSpeed', 'feedRate', 'coolantLevel'];

    for (const metric of metrics) {
      this.profiles.set(metric, new Map());
      this.historyBuffers.set(metric, new Map());

      for (const material of Object.keys(MATERIAL_DEFAULTS) as MaterialType[]) {
        const defaults = MATERIAL_DEFAULTS[material][metric];
        if (defaults) {
          this.profiles.get(metric)!.set(material, {
            mean: defaults.baseMean,
            stdDev: defaults.baseStdDev,
            upperBound: defaults.baseMean + this.config.sigmaMultiplier * defaults.baseStdDev,
            lowerBound: defaults.baseMean - this.config.sigmaMultiplier * defaults.baseStdDev,
            sampleCount: 0,
            lastUpdated: Date.now(),
          });
        } else {
          this.profiles.get(metric)!.set(material, {
            mean: 0,
            stdDev: 0,
            upperBound: Infinity,
            lowerBound: -Infinity,
            sampleCount: 0,
            lastUpdated: Date.now(),
          });
        }
        this.historyBuffers.get(metric)!.set(material, []);
      }
    }
  }

  setMaterial(material: MaterialType): void {
    this.currentMaterial = material;
  }

  getMaterial(): MaterialType {
    return this.currentMaterial;
  }

  train(metric: string, value: number, material?: MaterialType): void {
    const mat = material || this.currentMaterial;
    const buffer = this.historyBuffers.get(metric)?.get(mat);
    if (!buffer) return;

    buffer.push(value);
    if (buffer.length > this.config.windowSize) {
      buffer.shift();
    }

    if (buffer.length >= this.config.minSamples) {
      this.recomputeProfile(metric, mat, buffer);
    }
  }

  private recomputeProfile(metric: string, material: MaterialType, buffer: number[]): void {
    const n = buffer.length;

    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += buffer[i];
    }
    const mean = sum / n;

    let varianceSum = 0;
    for (let i = 0; i < n; i++) {
      const diff = buffer[i] - mean;
      varianceSum += diff * diff;
    }
    const stdDev = Math.sqrt(varianceSum / n);

    let upperBound = mean + this.config.sigmaMultiplier * stdDev;
    let lowerBound = mean - this.config.sigmaMultiplier * stdDev;

    if (this.config.hardUpperBound !== undefined) {
      upperBound = Math.min(upperBound, this.config.hardUpperBound);
    }
    if (this.config.hardLowerBound !== undefined) {
      lowerBound = Math.max(lowerBound, this.config.hardLowerBound);
    }

    const profile = this.profiles.get(metric)?.get(material);
    if (profile) {
      profile.mean = this.config.decayFactor * profile.mean + (1 - this.config.decayFactor) * mean;
      profile.stdDev = this.config.decayFactor * profile.stdDev + (1 - this.config.decayFactor) * stdDev;
      profile.upperBound = this.config.decayFactor * profile.upperBound + (1 - this.config.decayFactor) * upperBound;
      profile.lowerBound = this.config.decayFactor * profile.lowerBound + (1 - this.config.decayFactor) * lowerBound;
      profile.sampleCount = n;
      profile.lastUpdated = Date.now();
    }
  }

  getThreshold(metric: string, material?: MaterialType): ThresholdProfile {
    const mat = material || this.currentMaterial;
    const profile = this.profiles.get(metric)?.get(mat);
    if (!profile) {
      return {
        mean: 0,
        stdDev: 0,
        upperBound: Infinity,
        lowerBound: -Infinity,
        sampleCount: 0,
        lastUpdated: 0,
      };
    }
    return { ...profile };
  }

  isAnomaly(metric: string, value: number, material?: MaterialType): { anomalous: boolean; deviation: number; severity: 'normal' | 'warning' | 'critical' } {
    const mat = material || this.currentMaterial;
    const profile = this.getThreshold(metric, mat);

    if (profile.sampleCount < this.config.minSamples) {
      return { anomalous: false, deviation: 0, severity: 'normal' };
    }

    if (value > profile.upperBound) {
      const deviation = (value - profile.mean) / (profile.stdDev || 1);
      const severity = deviation > this.config.sigmaMultiplier + 2 ? 'critical' : 'warning';
      return { anomalous: true, deviation, severity };
    }

    if (value < profile.lowerBound) {
      const deviation = (profile.mean - value) / (profile.stdDev || 1);
      const severity = deviation > this.config.sigmaMultiplier + 2 ? 'critical' : 'warning';
      return { anomalous: true, deviation: -deviation, severity };
    }

    return { anomalous: false, deviation: 0, severity: 'normal' };
  }

  getAllProfiles(): Record<string, Record<MaterialType, ThresholdProfile>> {
    const result: Record<string, Record<MaterialType, ThresholdProfile>> = {};

    for (const [metric, materialMap] of this.profiles) {
      result[metric] = {} as Record<MaterialType, ThresholdProfile>;
      for (const [material, profile] of materialMap) {
        result[metric][material] = { ...profile };
      }
    }

    return result;
  }

  reset(material?: MaterialType): void {
    for (const [metric, materialMap] of this.historyBuffers) {
      for (const mat of materialMap.keys()) {
        if (!material || mat === material) {
          materialMap.set(mat, []);
          const profile = this.profiles.get(metric)?.get(mat);
          if (profile) {
            profile.sampleCount = 0;
          }
        }
      }
    }
  }
}
