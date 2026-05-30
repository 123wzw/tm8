import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { OrbitControls } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js';
import { MachineData } from '../config/protocol.ts';

export interface MachineModelState {
  spindleRotation: number;
  toolPosition: THREE.Vector3;
  coolantLevel: number;
  isRunning: boolean;
  statusColor: number;
}

interface ExplosionPart {
  group: THREE.Object3D;
  originalPosition: THREE.Vector3;
  explosionOffset: THREE.Vector3;
  label: string;
}

export class CNCMachineModel {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private controls: OrbitControls;
  private animationId: number | null = null;

  private machineBase: THREE.Group = new THREE.Group();
  private base: THREE.Mesh | null = null;
  private column: THREE.Mesh | null = null;
  private head: THREE.Mesh | null = null;
  private spindle: THREE.Group | null = null;
  private toolHolder: THREE.Group | null = null;
  private tool: THREE.Mesh | null = null;
  private worktable: THREE.Mesh | null = null;
  private workpiece: THREE.Mesh | null = null;
  private coolantTank: THREE.Mesh | null = null;
  private coolant: THREE.Mesh | null = null;
  private statusLight: THREE.Mesh | null = null;
  private guideRailX: THREE.Group | null = null;
  private guideRailZ: THREE.Group | null = null;
  private toolMagazine: THREE.Group | null = null;
  private controlPanel: THREE.Group | null = null;

  private explosionParts: ExplosionPart[] = [];
  private isExploded: boolean = false;
  private explosionProgress: number = 0;
  private targetExplosionProgress: number = 0;
  private explosionSpeed: number = 2.0;

  private labels: Map<string, THREE.Sprite> = new Map();

  private state: MachineModelState = {
    spindleRotation: 0,
    toolPosition: new THREE.Vector3(0, 10, 0),
    coolantLevel: 100,
    isRunning: false,
    statusColor: 0x00ff00,
  };

  private targetSpindleSpeed: number = 0;
  private currentSpindleSpeed: number = 0;

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1a2e);
    this.scene.fog = new THREE.Fog(0x1a1a2e, 20, 50);

    this.camera = new THREE.PerspectiveCamera(
      60,
      container.clientWidth / container.clientHeight,
      0.1,
      1000
    );
    this.camera.position.set(15, 12, 15);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.target.set(0, 8, 0);

    this.setupLighting();
    this.createMachine();
    this.createGrid();

    window.addEventListener('resize', () => this.handleResize(container));
  }

  private setupLighting(): void {
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
    this.scene.add(ambientLight);

    const mainLight = new THREE.DirectionalLight(0xffffff, 0.8);
    mainLight.position.set(10, 20, 10);
    mainLight.castShadow = true;
    mainLight.shadow.mapSize.width = 2048;
    mainLight.shadow.mapSize.height = 2048;
    mainLight.shadow.camera.near = 0.5;
    mainLight.shadow.camera.far = 50;
    mainLight.shadow.camera.left = -15;
    mainLight.shadow.camera.right = 15;
    mainLight.shadow.camera.top = 15;
    mainLight.shadow.camera.bottom = -15;
    this.scene.add(mainLight);

    const fillLight = new THREE.DirectionalLight(0x8888ff, 0.3);
    fillLight.position.set(-10, 10, -10);
    this.scene.add(fillLight);
  }

  private createMachine(): void {
    this.base = this.createBox(12, 2, 10, 0x2c3e50, 0.7, 0.3);
    this.base.position.set(0, 1, 0);
    this.base.receiveShadow = true;
    this.machineBase.add(this.base);

    this.column = this.createBox(3, 14, 3, 0x34495e, 0.8, 0.2);
    this.column.position.set(-4.5, 9, 0);
    this.column.castShadow = true;
    this.machineBase.add(this.column);

    this.head = this.createBox(5, 4, 4, 0x2980b9, 0.6, 0.3);
    this.head.position.set(-3, 15, 0);
    this.head.castShadow = true;
    this.machineBase.add(this.head);

    this.guideRailX = this.createGuideRailSystem();
    this.guideRailX.position.set(1, 2.5, 0);
    this.machineBase.add(this.guideRailX);

    this.guideRailZ = this.createGuideRailSystem();
    this.guideRailZ.position.set(1, 2.5, 3);
    this.guideRailZ.rotation.y = Math.PI / 2;
    this.machineBase.add(this.guideRailZ);

    this.spindle = new THREE.Group();
    this.spindle.position.set(-3, 13, 0);

    const spindleHousing = this.createCylinder(1.2, 1.2, 3, 32, 0x7f8c8d, 0.9, 0.1);
    spindleHousing.castShadow = true;
    this.spindle.add(spindleHousing);

    const spindleCore = this.createCylinder(0.6, 0.6, 3.5, 32, 0x95a5a6, 0.95, 0.05);
    this.spindle.add(spindleCore);

    const bearing1 = this.createTorus(1.0, 0.15, 16, 32, 0xbdc3c7, 0.95, 0.05);
    bearing1.position.y = -1.2;
    this.spindle.add(bearing1);

    const bearing2 = this.createTorus(1.0, 0.15, 16, 32, 0xbdc3c7, 0.95, 0.05);
    bearing2.position.y = 1.2;
    this.spindle.add(bearing2);

    this.toolHolder = new THREE.Group();
    this.toolHolder.position.y = -2;

    const holder = this.createCylinder(0.4, 0.6, 1, 16, 0xbdc3c7, 0.95, 0.05);
    holder.castShadow = true;
    this.toolHolder.add(holder);

    this.tool = this.createCone(0.15, 2, 16, 0xecf0f1, 0.9, 0.1);
    this.tool.position.y = -1.5;
    this.tool.castShadow = true;
    this.toolHolder.add(this.tool);

    this.spindle.add(this.toolHolder);
    this.machineBase.add(this.spindle);

    this.worktable = this.createBox(8, 0.5, 7, 0x34495e, 0.8, 0.2);
    this.worktable.position.set(1.5, 3, 0);
    this.worktable.receiveShadow = true;
    this.worktable.castShadow = true;
    this.machineBase.add(this.worktable);

    const tSlot1 = this.createBox(7.5, 0.08, 0.15, 0x555555, 0.9, 0.1);
    tSlot1.position.set(0, 0.28, 1);
    this.worktable.add(tSlot1);

    const tSlot2 = this.createBox(7.5, 0.08, 0.15, 0x555555, 0.9, 0.1);
    tSlot2.position.set(0, 0.28, -1);
    this.worktable.add(tSlot2);

    this.workpiece = this.createBox(3, 1.5, 3, 0xe67e22, 0.3, 0.7);
    this.workpiece.position.set(1.5, 4, 0);
    this.workpiece.castShadow = true;
    this.machineBase.add(this.workpiece);

    this.toolMagazine = this.createToolMagazine();
    this.toolMagazine.position.set(5, 12, -3);
    this.machineBase.add(this.toolMagazine);

    this.coolantTank = this.createBox(2, 6, 2, 0x2c3e50, 0.5, 0.5, true, 0.8);
    this.coolantTank.position.set(5.5, 5, 3.5);
    this.machineBase.add(this.coolantTank);

    this.coolant = this.createBox(1.8, 5.8, 1.8, 0x3498db, 0.5, 0.5, true, 0.7);
    this.coolant.position.set(5.5, 2.9, 3.5);
    this.machineBase.add(this.coolant);

    this.controlPanel = this.createControlPanel();
    this.controlPanel.position.set(-6, 8, 2);
    this.machineBase.add(this.controlPanel);

    const lightGeometry = new THREE.SphereGeometry(0.3, 16, 16);
    const lightMaterial = new THREE.MeshStandardMaterial({
      color: 0x00ff00,
      emissive: 0x00ff00,
      emissiveIntensity: 0.5,
    });
    this.statusLight = new THREE.Mesh(lightGeometry, lightMaterial);
    this.statusLight.position.set(-4.5, 16.5, 0);
    this.machineBase.add(this.statusLight);

    this.registerExplosionParts();
    this.scene.add(this.machineBase);
  }

  private createBox(w: number, h: number, d: number, color: number, metalness: number, roughness: number, transparent: boolean = false, opacity: number = 1): THREE.Mesh {
    const geometry = new THREE.BoxGeometry(w, h, d);
    const material = new THREE.MeshStandardMaterial({ color, metalness, roughness, transparent, opacity });
    return new THREE.Mesh(geometry, material);
  }

  private createCylinder(rTop: number, rBot: number, h: number, seg: number, color: number, metalness: number, roughness: number): THREE.Mesh {
    const geometry = new THREE.CylinderGeometry(rTop, rBot, h, seg);
    const material = new THREE.MeshStandardMaterial({ color, metalness, roughness });
    return new THREE.Mesh(geometry, material);
  }

  private createCone(r: number, h: number, seg: number, color: number, metalness: number, roughness: number): THREE.Mesh {
    const geometry = new THREE.ConeGeometry(r, h, seg);
    const material = new THREE.MeshStandardMaterial({ color, metalness, roughness });
    return new THREE.Mesh(geometry, material);
  }

  private createTorus(r: number, tube: number, rSeg: number, tSeg: number, color: number, metalness: number, roughness: number): THREE.Mesh {
    const geometry = new THREE.TorusGeometry(r, tube, rSeg, tSeg);
    const material = new THREE.MeshStandardMaterial({ color, metalness, roughness });
    return new THREE.Mesh(geometry, material);
  }

  private createGuideRailSystem(): THREE.Group {
    const group = new THREE.Group();

    const rail = this.createBox(8, 0.3, 0.3, 0x7f8c8d, 0.95, 0.05);
    group.add(rail);

    const carriage = this.createBox(1.5, 0.4, 0.6, 0x95a5a6, 0.9, 0.1);
    carriage.position.y = 0.25;
    group.add(carriage);

    const groove = this.createBox(7.8, 0.05, 0.1, 0x555555, 0.95, 0.05);
    groove.position.y = -0.1;
    group.add(groove);

    return group;
  }

  private createToolMagazine(): THREE.Group {
    const group = new THREE.Group();

    const housing = this.createCylinder(2.5, 2.5, 2, 32, 0x34495e, 0.7, 0.3);
    group.add(housing);

    const disc = this.createCylinder(2.2, 2.2, 0.3, 32, 0x7f8c8d, 0.9, 0.1);
    disc.position.y = 0.5;
    group.add(disc);

    const toolSlots = 8;
    for (let i = 0; i < toolSlots; i++) {
      const angle = (i / toolSlots) * Math.PI * 2;
      const x = Math.cos(angle) * 1.6;
      const z = Math.sin(angle) * 1.6;

      const slotTool = this.createCylinder(0.12, 0.12, 1.2, 8, 0xecf0f1, 0.9, 0.1);
      slotTool.position.set(x, 1.2, z);
      group.add(slotTool);
    }

    return group;
  }

  private createControlPanel(): THREE.Group {
    const group = new THREE.Group();

    const panel = this.createBox(1.5, 3, 0.3, 0x2c3e50, 0.5, 0.5);
    group.add(panel);

    const screen = this.createBox(1.2, 1.2, 0.05, 0x1a5276, 0.3, 0.7);
    screen.position.set(0, 0.5, 0.18);
    group.add(screen);

    const screenGlow = this.createBox(1.0, 1.0, 0.02, 0x2ecc71, 0.0, 1.0, true, 0.6);
    screenGlow.position.set(0, 0.5, 0.21);
    group.add(screenGlow);

    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        const btn = this.createCylinder(0.08, 0.08, 0.1, 8, 0xe74c3c, 0.5, 0.5);
        btn.position.set(-0.3 + col * 0.3, -0.5 + row * 0.3, 0.18);
        btn.rotation.x = Math.PI / 2;
        group.add(btn);
      }
    }

    return group;
  }

  private registerExplosionParts(): void {
    this.explosionParts = [
      {
        group: this.head!,
        originalPosition: new THREE.Vector3(-3, 15, 0),
        explosionOffset: new THREE.Vector3(0, 5, 0),
        label: '主轴箱',
      },
      {
        group: this.spindle!,
        originalPosition: new THREE.Vector3(-3, 13, 0),
        explosionOffset: new THREE.Vector3(-3, 6, 0),
        label: '主轴组件',
      },
      {
        group: this.toolHolder!,
        originalPosition: new THREE.Vector3(-3, 11, 0),
        explosionOffset: new THREE.Vector3(-3, 3, -3),
        label: '刀柄/刀具',
      },
      {
        group: this.worktable!,
        originalPosition: new THREE.Vector3(1.5, 3, 0),
        explosionOffset: new THREE.Vector3(0, -2, 0),
        label: '工作台',
      },
      {
        group: this.workpiece!,
        originalPosition: new THREE.Vector3(1.5, 4, 0),
        explosionOffset: new THREE.Vector3(0, -1, 3),
        label: '工件',
      },
      {
        group: this.column!,
        originalPosition: new THREE.Vector3(-4.5, 9, 0),
        explosionOffset: new THREE.Vector3(-5, 0, 0),
        label: '立柱',
      },
      {
        group: this.guideRailX!,
        originalPosition: new THREE.Vector3(1, 2.5, 0),
        explosionOffset: new THREE.Vector3(3, -3, 0),
        label: 'X轴导轨',
      },
      {
        group: this.guideRailZ!,
        originalPosition: new THREE.Vector3(1, 2.5, 3),
        explosionOffset: new THREE.Vector3(3, -3, 4),
        label: 'Z轴导轨',
      },
      {
        group: this.toolMagazine!,
        originalPosition: new THREE.Vector3(5, 12, -3),
        explosionOffset: new THREE.Vector3(5, 4, -5),
        label: '刀库',
      },
      {
        group: this.coolantTank!,
        originalPosition: new THREE.Vector3(5.5, 5, 3.5),
        explosionOffset: new THREE.Vector3(4, -2, 5),
        label: '冷却液箱',
      },
      {
        group: this.controlPanel!,
        originalPosition: new THREE.Vector3(-6, 8, 2),
        explosionOffset: new THREE.Vector3(-6, 0, 6),
        label: '控制面板',
      },
    ];
  }

  toggleExplosion(): boolean {
    this.isExploded = !this.isExploded;
    this.targetExplosionProgress = this.isExploded ? 1 : 0;

    if (this.isExploded) {
      this.showLabels();
    } else {
      this.hideLabels();
    }

    return this.isExploded;
  }

  setExplosion(progress: number): void {
    this.targetExplosionProgress = Math.max(0, Math.min(1, progress));
    this.isExploded = this.targetExplosionProgress > 0.5;

    if (this.targetExplosionProgress > 0.1) {
      this.showLabels();
    } else {
      this.hideLabels();
    }
  }

  isExplodedView(): boolean {
    return this.isExploded;
  }

  private showLabels(): void {
    this.labels.forEach((sprite) => {
      sprite.visible = true;
    });
  }

  private hideLabels(): void {
    this.labels.forEach((sprite) => {
      sprite.visible = false;
    });
  }

  private createLabel(text: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;

    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.roundRect(0, 0, 256, 64, 8);
    ctx.fill();

    ctx.fillStyle = '#3498db';
    ctx.font = 'bold 24px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 32);

    const texture = new THREE.CanvasTexture(canvas);
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true });
    const sprite = new THREE.Sprite(material);

    sprite.scale.set(3, 0.75, 1);
    sprite.visible = false;

    return sprite;
  }

  private initLabels(): void {
    this.labels.clear();

    for (const part of this.explosionParts) {
      const label = this.createLabel(part.label);
      this.scene.add(label);
      this.labels.set(part.label, label);
    }
  }

  private updateExplosion(deltaTime: number): void {
    if (Math.abs(this.explosionProgress - this.targetExplosionProgress) < 0.001) {
      this.explosionProgress = this.targetExplosionProgress;
      return;
    }

    const direction = this.targetExplosionProgress > this.explosionProgress ? 1 : -1;
    this.explosionProgress += direction * this.explosionSpeed * deltaTime;
    this.explosionProgress = Math.max(0, Math.min(1, this.explosionProgress));

    const eased = this.easeInOutCubic(this.explosionProgress);

    for (const part of this.explosionParts) {
      const pos = part.originalPosition.clone().lerp(
        part.originalPosition.clone().add(part.explosionOffset),
        eased
      );
      part.group.position.copy(pos);
    }

    for (const part of this.explosionParts) {
      const label = this.labels.get(part.label);
      if (label && label.visible) {
        const worldPos = new THREE.Vector3();
        part.group.getWorldPosition(worldPos);
        label.position.copy(worldPos);
        label.position.y += 2;
      }
    }
  }

  private easeInOutCubic(t: number): number {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  private createGrid(): void {
    const gridHelper = new THREE.GridHelper(30, 30, 0x444444, 0x333333);
    gridHelper.position.y = 0.01;
    this.scene.add(gridHelper);
  }

  update(data: MachineData): void {
    this.targetSpindleSpeed = data.spindleSpeed;
    this.state.toolPosition.set(
      data.toolPosition.x / 100,
      data.toolPosition.y / 100 + 13,
      data.toolPosition.z / 100
    );
    this.state.coolantLevel = data.coolantLevel;
    this.state.isRunning = data.status === 'running';

    switch (data.status) {
      case 'running':
        this.state.statusColor = 0x00ff00;
        break;
      case 'paused':
        this.state.statusColor = 0xffff00;
        break;
      case 'error':
        this.state.statusColor = 0xff0000;
        break;
      default:
        this.state.statusColor = 0x888888;
    }
  }

  private animate(deltaTime: number): void {
    const targetSpeed = this.state.isRunning ? this.targetSpindleSpeed : 0;
    this.currentSpindleSpeed += (targetSpeed - this.currentSpindleSpeed) * 0.1;

    const rotationSpeed = (this.currentSpindleSpeed / 1000) * deltaTime * 10;
    this.state.spindleRotation += rotationSpeed;

    if (this.spindle && !this.isExploded) {
      this.spindle.rotation.y = this.state.spindleRotation;
    }

    if (this.toolHolder && this.spindle && !this.isExploded) {
      this.toolHolder.position.x = this.state.toolPosition.x - this.spindle.position.x;
      this.toolHolder.position.y = this.state.toolPosition.y - this.spindle.position.y - 2;
      this.toolHolder.position.z = this.state.toolPosition.z - this.spindle.position.z;
    }

    if (this.coolant) {
      const scaleY = Math.max(0.01, this.state.coolantLevel / 100);
      this.coolant.scale.y = scaleY;
      this.coolant.position.y = 0.1 + scaleY * 2.9;
    }

    if (this.statusLight) {
      const material = this.statusLight.material as THREE.MeshStandardMaterial;
      material.color.setHex(this.state.statusColor);
      material.emissive.setHex(this.state.statusColor);
      material.emissiveIntensity = this.state.isRunning ? 0.8 : 0.3;
    }

    if (this.toolMagazine && !this.isExploded) {
      const disc = this.toolMagazine.children[1];
      if (disc) {
        disc.rotation.y += deltaTime * 0.5;
      }
    }

    this.updateExplosion(deltaTime);
    this.controls.update();
  }

  start(): void {
    this.initLabels();
    let lastTime = performance.now();

    const render = () => {
      this.animationId = requestAnimationFrame(render);
      const currentTime = performance.now();
      const deltaTime = (currentTime - lastTime) / 1000;
      lastTime = currentTime;

      this.animate(deltaTime);
      this.renderer.render(this.scene, this.camera);
    };

    render();
  }

  stop(): void {
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  private handleResize(container: HTMLElement): void {
    this.camera.aspect = container.clientWidth / container.clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(container.clientWidth, container.clientHeight);
  }

  dispose(): void {
    this.stop();
    this.labels.forEach((sprite) => {
      sprite.material.map?.dispose();
      sprite.material.dispose();
    });
    this.labels.clear();
    window.removeEventListener('resize', () => {});
    this.renderer.dispose();
  }
}
