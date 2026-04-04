# MERN Visualizer ⚡
### Full-Stack Architecture Observability for Modern Web Apps

[![NPM Version](https://img.shields.io/npm/v/fullstack-code-visualiser.svg)](https://www.npmjs.com/package/fullstack-code-visualiser)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

**MERN Visualizer** is a professional-grade observability tool that automatically maps your entire application's architecture. It traces everything from React UI components to Express routes and MongoDB schemas, providing a real-time, interactive graph of your data flow.

![MERN Visualizer Dashboard](./images/image.png)

---

## 🚀 Why MERN Visualizer?

Static code and documentation often lie. MERN Visualizer tells the truth by scanning your AST and monitoring live traffic to show you exactly how your components connect to your database.

### Core Features:
- **🔍 Universal Scanning**: Support for Express (ESM/CJS), Fastify, and Next.js (Pages & App Router).
- **🖱️ UI-to-API Linkage**: Automatically identifies which React component or specific JSX element triggers an API call.
- **🛡️ Hacking Boot Sequence**: A professional, specialized terminal boot-up sequence for that premium developer feel.
- **🚥 Live Pulse Engine**: Animation flashes on the graph in real-time as requests hit your server via our Socket.io bridge.
- **📊 Production Data Profiler**: Optional `--db` flag to infer true schemas directly from your actual collections.
- **🔗 Deep Trace Highlights**: Click any node to instantly see its forward dependency path (UI → Server → Database).
- **📦 Zero-Config Export**: Save a standalone, interactive `visualizer-report.html` for documentation.

---

## 📸 Screenshots

| Feature | Preview |
|---|---|
| **Boot-up Sequence** | ![Boot Screen](./images/image%20copy%202.png) |
| **Architecture Map** | ![Architecture](./images/image.png) |
| **Code Preview** | ![Side Panel](./images/image%20copy.png) |

---

## 🛠️ Quick Start

### 1. Installation
Install globally via NPM:
```bash
npm install -g fullstack-code-visualiser
```

### 2. Visualize your project
Navigate to your project root and run:
```bash
mern-visualizer scan
```
*Wait for the scan to finish, then open http://localhost:3000*

### 3. (Optional) Live DB Schema Inference
To see accurate field names and types from your actual database:
```bash
mern-visualizer scan --db "mongodb://user:pass@host:27017/my-database"
```

---

## 🛰️ Integration (Live Traffic)

To enable real-time request flashing on the dashboard, add our tiny middleware to your backend:

```javascript
// On your Express/Node server
import { monitor } from 'fullstack-code-visualiser/monitor';
app.use(monitor());
```

---

## 🛣️ Roadmap
- [ ] Support for Prisma & Sequelize (SQL)
- [ ] Visual Git Diff (Compare architecture across branches)
- [ ] Automated Performance Bottleneck detection
- [ ] Support for Koa & Nest.js

## 📄 License
MIT © 2024 Ranveer Singh

---
*Built for developers who care about code clarity and architectural integrity.*
