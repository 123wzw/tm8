# CNC 数控机床监控系统

工业设备监控系统，通过 Web Serial API 直接连接 PLC/Arduino，Deno + Oak 后端处理数据，Three.js 数字孪生可视化。

## 系统架构

```
┌─────────────────┐     Web Serial      ┌─────────────────┐
│  CNC 机床/PLC   │ ──────────────────> │  浏览器前端      │
│  (RS-232串口)   │  二进制协议帧       │  (serial-parser)│
└─────────────────┘                     └────────┬────────┘
                                                  │
                                                  │ WebSocket
                                                  ▼
┌───────────────────────────────────────────────────────────────┐
│                        Deno 后端                               │
│  ┌──────────────┐  ┌──────────────┐  ┌────────────────────┐  │
│  │ websocket-   │->│ timeseries-  │->│ AnomalyDetector    │  │
│  │ bridge       │  │ db           │  │ + EmailNotifier    │  │
│  └──────────────┘  └──────┬───────┘  └────────┬───────────┘  │
│                            │                   │              │
│                            ▼                   ▼              │
│                       ┌──────────┐       ┌──────────┐        │
│                       │ InfluxDB │       │ SMTP/邮件│        │
│                       └──────────┘       └──────────┘        │
└───────────────────────────────────────────────────────────────┘
                                                  │
                                                  │ WebSocket
                                                  ▼
┌─────────────────┐     实时数据驱动     ┌─────────────────┐
│  浏览器前端      │ ──────────────────> │  Three.js 3D    │
│  (digital-twin) │    动画同步         │  机床模型        │
└─────────────────┘                     └─────────────────┘
```

## 模块说明

### 1. serial-parser - 前端串口解析模块

**文件**:
- [SerialConnection.ts](file:///d:/标注项目/tkaitou/t8/serial-parser/SerialConnection.ts) - Web Serial API 连接管理
- [protocolParser.ts](file:///d:/标注项目/tkaitou/t8/serial-parser/protocolParser.ts) - 二进制协议解析
- [crc16.ts](file:///d:/标注项目/tkaitou/t8/serial-parser/crc16.ts) - CRC16 校验算法

**二进制协议格式**:
```
┌──────────┬──────────┬──────────┬──────────┐
│  帧头    │  长度    │  数据    │  CRC16   │
│ 0xAA 0x55│ 2字节 LE │  N字节   │ 2字节 LE │
└──────────┴──────────┴──────────┴──────────┘
```

**数据字段 (33字节)**:
| 偏移 | 字段 | 类型 | 说明 |
|------|------|------|------|
| 0 | G-code进度 | float32 | 0-100% |
| 4 | 主轴转速 | float32 | RPM |
| 8 | 刀具温度 | float32 | °C |
| 12 | 刀具X坐标 | float32 | mm |
| 16 | 刀具Y坐标 | float32 | mm |
| 20 | 刀具Z坐标 | float32 | mm |
| 24 | 进给速率 | float32 | mm/min |
| 28 | 冷却液液位 | float32 | 0-100% |
| 32 | 状态 | uint8 | 0=空闲,1=运行,2=暂停,3=错误 |

### 2. websocket-bridge - WebSocket 数据中转

**文件**:
- [WebSocketBridge.ts](file:///d:/标注项目/tkaitou/t8/websocket-bridge/WebSocketBridge.ts) - 服务端 WebSocket 桥接
- [WebSocketClient.ts](file:///d:/标注项目/tkaitou/t8/websocket-bridge/WebSocketClient.ts) - 客户端 WebSocket 封装
- [AnomalyDetector.ts](file:///d:/标注项目/tkaitou/t8/websocket-bridge/AnomalyDetector.ts) - 异常检测引擎
- [EmailNotifier.ts](file:///d:/标注项目/tkaitou/t8/websocket-bridge/EmailNotifier.ts) - 邮件通知

**异常检测规则**:
- 🔴 刀具温度 > 85°C (warning) / > 95°C (critical)
- 🔴 主轴转速运行时 = 0 或 > 12000 RPM
- 🟡 转速波动 > 15% (最近20个样本)
- 🔴 冷却液液位 < 20% (warning) / < 10% (critical)
- 🔴 机床状态 = error

### 3. timeseries-db - InfluxDB 时序数据库

**文件**:
- [InfluxDBClient.ts](file:///d:/标注项目/tkaitou/t8/timeseries-db/InfluxDBClient.ts) - InfluxDB 客户端
- [DataWriter.ts](file:///d:/标注项目/tkaitou/t8/timeseries-db/DataWriter.ts) - 批量写入缓冲器

**功能**:
- Line Protocol 格式写入
- Flux 查询支持
- 批量写入和自动重试
- 数据缓冲防止丢失

### 4. digital-twin - Three.js 3D 数字孪生

**文件**:
- [CNCMachineModel.ts](file:///d:/标注项目/tkaitou/t8/digital-twin/CNCMachineModel.ts) - 3D 机床模型
- [DigitalTwinController.ts](file:///d:/标注项目/tkaitou/t8/digital-twin/DigitalTwinController.ts) - 数字孪生控制器

**实时动画**:
- 主轴旋转速度与实际转速同步
- 刀具 X/Y/Z 位置实时跟随
- 冷却液液位可视化
- 状态指示灯颜色变化 (绿=运行, 黄=暂停, 红=错误)

## 快速开始

### 环境要求

- [Deno](https://deno.land/) >= 1.30
- [InfluxDB](https://www.influxdata.com/) >= 2.0 (可选，用于数据持久化)
- Chrome/Edge 浏览器 (支持 Web Serial API)

### 1. 配置环境变量

```bash
cp .env.example .env
```

编辑 `.env` 文件，配置 InfluxDB 和 SMTP 邮件参数。

### 2. 启动后端服务器

```bash
deno task start
```

### 3. 访问前端界面

打开浏览器访问: http://localhost:8080

### 4. 连接设备

1. 将 CNC 机床或 Arduino 通过 USB-RS232 转换器连接到电脑
2. 在前端页面配置串口参数（波特率、数据位等）
3. 点击"连接串口"按钮，选择对应的串口设备
4. 系统将自动开始解析数据并同步到数字孪生模型

### 使用测试模拟器（无真实设备时）

如果没有真实的 CNC 设备，可以使用数据模拟器进行测试：

```bash
# 终端1: 启动服务器
deno task start

# 终端2: 启动模拟器（自动注入异常用于测试）
deno task test-simulator
```

模拟器会自动：
- 生成模拟的机床数据
- 每500帧自动注入异常数据（高温、超转速、冷却液不足）
- 触发告警和邮件通知

## API 接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/ws` | WebSocket 连接端点 |
| GET | `/api/health` | 系统健康检查 |
| GET | `/api/alerts` | 获取告警列表 |
| POST | `/api/alerts/:id/ack` | 确认告警 |
| GET | `/api/data/latest?field=xxx` | 获取最新数据 |
| GET | `/api/data/range?field=xxx&start=-1h` | 查询历史数据 |

## 项目结构

```
t8/
├── config/
│   ├── protocol.ts          # 协议定义和阈值配置
│   └── server.ts            # 服务器配置
├── serial-parser/           # 前端串口解析模块
│   ├── SerialConnection.ts
│   ├── protocolParser.ts
│   ├── crc16.ts
│   └── mod.ts
├── websocket-bridge/        # WebSocket 数据中转
│   ├── WebSocketBridge.ts
│   ├── WebSocketClient.ts
│   ├── AnomalyDetector.ts
│   ├── EmailNotifier.ts
│   └── mod.ts
├── timeseries-db/           # InfluxDB 时序数据库
│   ├── InfluxDBClient.ts
│   ├── DataWriter.ts
│   └── mod.ts
├── digital-twin/            # Three.js 3D 数字孪生
│   ├── CNCMachineModel.ts
│   ├── DigitalTwinController.ts
│   └── mod.ts
├── public/
│   └── index.html           # 前端入口页面
├── tools/
│   └── simulator.ts         # 测试数据模拟器
├── server.ts                # Deno 后端入口
├── deno.json                # Deno 配置
├── .env.example             # 环境变量模板
└── README.md
```

## 告警阈值配置

在 [config/protocol.ts](file:///d:/标注项目/tkaitou/t8/config/protocol.ts) 中可以调整告警阈值：

```typescript
export const ALERT_THRESHOLDS = {
  MAX_TOOL_TEMPERATURE: 85,        // 刀具温度最高阈值
  MIN_SPINDLE_SPEED: 0,            // 主轴最低转速
  MAX_SPINDLE_SPEED: 12000,        // 主轴最高转速
  SPEED_FLUCTUATION_PERCENT: 15,   // 转速波动阈值
  MIN_COOLANT_LEVEL: 20,           // 冷却液最低液位
};
```

## 安全说明

1. Web Serial API 需要 HTTPS 环境（localhost 除外）
2. 串口连接需要用户手动授权选择设备
3. 生产环境中请妥善保管 InfluxDB token 和 SMTP 密码
4. 建议使用环境变量管理敏感配置，不要提交到代码仓库

## 浏览器兼容性

Web Serial API 目前仅支持：
- Chrome 89+
- Edge 89+
- Opera 75+

其他浏览器将显示"不支持 Web Serial API"错误。
