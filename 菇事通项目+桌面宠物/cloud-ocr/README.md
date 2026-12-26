# 云端 OCR 微服务（mogu-ocr · Ubuntu / systemd）

替代客户端本地 OCR（客户端侧已删除本地兜底，只走远程计算），
部署在阿里云 ECS `8.160.172.34`（Ubuntu 26.04），由 app-server 的运算链路统一调用。

```
客户端 Electron
  ocrService.recognizeImage(dataUrl)              // 超时 15000ms，不重试
    └→ ocrComputeBridge → computeDispatcher.dispatchCompute('ocr_image')
         └→ remoteComputeApi.computeSync()        POST /api/compute/sync  (X-API-Key)
              │  HTTPS → https://api.liyuancan.cn（ECS 443 → nginx 8443）
              ▼
         app-server :3000（systemd app-server）
              └→ workers/compute-worker.js  handlers.ocr_image（超时 13.5s）
                   └→ HTTP POST http://127.0.0.1:8100/ocr
                        ▼
                   mogu-ocr :8100（systemd mogu-ocr，本包）
                     RapidOCR / PP-OCRv4 ONNX，CPU，仅回环监听
```

| 设计点 | 取值 | 原因 |
|---|---|---|
| 监听地址 | `127.0.0.1:8100` | 不对外暴露，图片不出本机，攻击面最小 |
| 桥接层 | app-server `ocr_image` | 客户端契约零改动（仍走 `/api/compute/sync`） |
| 进程隔离 | 独立 systemd 单元 | 推理是 CPU 密集任务，崩溃/重启不影响登录与数据同步 |
| 引擎 | RapidOCR（PP-OCRv4 ONNX） | 模型随 wheel 内置、免联网下载；常驻内存约 190MB |
| 超时 | 桥接 13.5s < 客户端 15s | 客户端能拿到明确错误而不是悬挂 |
| 并发 | 1（2 共享 vCPU 实测容量） | 并发 2 会互相抢占导致双双超时 |
| 缩放 | 长边 1600 | 2400→1600 可省约 2s，10 行文本仍完整识别 |

> 参考实现：仓库 `app_17afy5etntq/ocr-service`（PaddleOCR 3.7）。本包沿用其 HTTP 契约，
> 换用更轻的 RapidOCR（与线上 Windows 实例 `D:\ocr-service` 一致）：PaddleOCR 的依赖体积与
> 1GB 级内存占用在这台 1.7G 内存、2 vCPU 的 ECS 上不划算。

---

## 一、目录结构

```
cloud-ocr/
├── app/{config,engine,main,schemas}.py   FastAPI + RapidOCR（/health /ocr /ocr/raw）
├── requirements.txt
├── deploy/mogu-ocr.service               systemd 单元（自愈、MemoryMax 900M）
├── scripts/
│   ├── install.sh                服务器端一键安装（解释器选择 + venv + 依赖 + 单元 + 就绪等待）
│   ├── apply-app-server-ocr.js   给 app-server 打 ocr_image / ocr/health 补丁（幂等 + 备份 + 语法检查）
│   ├── selftest.py               服务器自检（健康 / 真实识别 / 边界）
│   ├── verify-client-e2e.ps1     客户端链路 E2E（运维机执行）
│   └── deploy-ocr-cloud.ps1      运维机一键：上传→安装→打补丁→自检→E2E
└── README.md
```

---

## 二、部署方式

### 2.1 本次实际部署记录（2026-12-12）

| 步骤 | 结果 |
|---|---|
| 阿里云安全组放行运维机出口 IP 的 22 | 完成，SSH 恢复 |
| 上传 `cloud-ocr` 到 `/root/ocr-deploy` | 完成 |
| `install.sh`（自动选用托管 Python 3.12） | 完成，`mogu-ocr` 已 enable + 运行 |
| app-server 打补丁 | 云端已有 `ocr_image`，补丁脚本判定「跳过」（幂等生效） |
| `/etc/app-server.env` 修正 `OCR_SERVICE_URL` | `http://10.8.0.100:8100`（不可达）→ `http://127.0.0.1:8100` |
| 重启 `app-server` | 完成，`/api/compute/types` 含 `ocr_image` |

### 2.2 一键部署（从 Windows 运维机）

```powershell
cd "G:\工作台源码\菇事通项目+桌面宠物\cloud-ocr"
powershell -ExecutionPolicy Bypass -File scripts\deploy-ocr-cloud.ps1
```

### 2.3 分步部署

```bash
scp -i ~/.ssh/mogu_jianji1 -r cloud-ocr root@8.160.172.34:/root/ocr-deploy/
ssh root@8.160.172.34 'bash /root/ocr-deploy/cloud-ocr/scripts/install.sh'
ssh root@8.160.172.34 'node /root/ocr-deploy/cloud-ocr/scripts/apply-app-server-ocr.js --restart'
ssh root@8.160.172.34 '/opt/ocr-service/.venv/bin/python /opt/ocr-service/scripts/selftest.py'
```

### 2.4 install.sh 做了什么

| 步骤 | 动作 |
|---|---|
| 1 | 检查 `python3`，缺 `ensurepip` 时 `apt-get install -y python3-venv python3-pip` |
| 2 | **选择解释器**：`python3` ≥ 3.13 时（本机 26.04 是 3.14，而 rapidocr 只支持 <3.13），用 `uv` 下载独立 Python 3.12 到 `/opt/ocr-service/.pythons`，不动系统 Python |
| 3 | 代码复制到 `/opt/ocr-service`（保留 `.venv`/`.pythons`/`logs`） |
| 4-5 | 建 venv（解释器不符会自动重建）+ `pip install -r requirements.txt`（清华镜像，失败回退官方源） |
| 6 | 空白图推理自检，确认模型可加载 |
| 7 | 写 `/etc/systemd/system/mogu-ocr.service`，`enable + restart` |
| 8 | 轮询 `/health` 至 `model_loaded=true`（本次约 4s） |

### 2.5 systemd 关键配置

```ini
ExecStart=/opt/ocr-service/.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8100
Restart=always / RestartSec=3 / MemoryMax=900M
Environment=OCR_CONCURRENCY=1 / OMP_NUM_THREADS=1 / OCR_MAX_SIDE=1600
```

可覆盖项：`OCR_HOST / OCR_PORT / OCR_CONCURRENCY / OCR_MAX_SIDE / OCR_MAX_BODY_MB /
OCR_INFER_TIMEOUT_S / OCR_LOG_DIR`。改动后 `systemctl daemon-reload && systemctl restart mogu-ocr`。

### 2.6 运维 / 回滚

```bash
systemctl status mogu-ocr && journalctl -u mogu-ocr -f
curl -s http://127.0.0.1:8100/health
curl -s -H "X-API-Key: <key>" http://127.0.0.1:3000/api/compute/ocr/health
```

| 回滚层级 | 动作 | 影响 |
|---|---|---|
| 桥接 | 还原 `/opt/app-server/backup-ocr-<ts>/` + 重启 app-server | 回到 `unknown_task_type` |
| 服务 | `systemctl disable --now mogu-ocr` | 业务接口不受影响（实测） |
| 代码 | `rm -rf /opt/ocr-service` | 系统 Python 未被污染 |

---

## 三、对外接口

仅监听 `127.0.0.1:8100`，外部一律经 app-server 的 `/api/compute/*`。

### 3.1 `GET /health`（实测响应）

```json
{"status":"ok","engine":"rapidocr-onnxruntime","engine_version":"1.4.4",
 "model_loaded":true,"warmup_ms":1332,"uptime_s":4,"inflight":0,
 "config":{"max_side":1600,"max_body_mb":20,"concurrency":1}}
```

### 3.2 `POST /ocr`

请求：`{"image":"data:image/png;base64,...","options":{"return_lines":true,"join":"\n","max_side":1600}}`

响应：`{"success":true,"text":"…","lines":[{"text","score","box"}],"line_count":N,"elapsed_ms":N,"engine":"…"}`

图片只在内存在处理（解码→缩放→推理），**不落盘**；支持 dataURL 或裸 base64。

### 3.3 `POST /ocr/raw`（调试）

返回 `det_cls_rec` 与各阶段耗时，实测定位到瓶颈：`det 6.18s + cls 0.12s + rec 6.48s`（2400px 原图）。

### 3.4 错误码

| HTTP | error | 含义 |
|---|---|---|
| 400 | `missing_image` | 未提供 image |
| 400 | `image_decode_failed` | 非法 base64 / 图片损坏 |
| 413 | `image_too_large` | 超过 `OCR_MAX_BODY_MB` |
| 503 | `model_not_loaded` | 模型加载中/失败 |
| 504 | `inference_timeout` | 推理超时 |
| 500 | `internal_error` | 未预期异常（有日志，不裸崩） |

---

## 四、与后端运算接口的对接点

### 4.1 桥接 1：`/opt/app-server/workers/compute-worker.js`

```js
registerHandler('ocr_image', async (input) => {
  // POST ${OCR_SERVICE_URL}/ocr {image, options:{return_lines:true}}，超时 OCR_TIMEOUT_MS
  return { text, lines, elapsed_ms, engine };
});
```

- `OCR_SERVICE_URL`（**本机已设为 `http://127.0.0.1:8100`**，原值 `http://10.8.0.100:8100` 不可达）
- `OCR_TIMEOUT_MS` 已由 12000 调整为 **13500**（仍小于客户端 15000）
- 补丁脚本 `apply-app-server-ocr.js` 幂等：已存在则跳过，改动前备份，写入后 `node --check`

### 4.2 桥接 2：`/opt/app-server/routes/compute.js`

`GET /api/compute/ocr/health` 透传；上游不可达返回 `200 {available:false}`，不污染客户端错误链路。

### 4.3 客户端契约（零改动）

```
POST /api/compute/sync
Headers: X-API-Key: <客户端内置>
Body: {"task_type":"ocr_image","input_data":{"image":"<dataURL>"}}
Resp: {"success":true,"task_type":"ocr_image",
       "result":{"text":"…","lines":[…],"elapsed_ms":…,"engine":"…"},"computed_at":"…"}
```

### 4.4 客户端地址收敛（2026-12-12 定案）

`src/services/remoteComputeApi.ts` 的计算基址**固定**取 `PRIMARY_SERVER_BASE_URL`
（`https://api.liyuancan.cn`），不再跟随 `serverApi.getServerBaseUrl()` 的通道切换：

| 地址 | 是否参与计算 |
|---|---|
| `https://api.liyuancan.cn`（ECS 8.160.172.34） | 唯一入口 |
| `http://100.71.118.3`（Tailscale） | 否 |
| `https://cqjxsc.tailf71302.ts.net`（旧 Funnel） | 否 |
| `http://100.66.112.90`（办公室备份机） | 否（`MIRROR_UPLOAD_ENABLED=false`） |
| `127.0.0.1` / `localhost` / `10.x` / `192.168.x` | 客户端零残留 |

客户端已无本地 OCR 引擎与本地兜底分支（`computeDispatcher` / `ocrComputeBridge` 只有远程一条链路）。
服务端内部 `127.0.0.1:8100` 的 loopback 转发保持原样，客户端不感知。

### 4.5 降级矩阵（均已实测）

| 场景 | mogu-ocr | app-server | 客户端 |
|---|---|---|---|
| 正常 | 200 | 200 + `result.text` | 识别成功 |
| OCR 未启动 | — | 500 `compute_failed`（22ms 快速失败） | 统一提示「OCR 暂不可用」 |
| 推理 >13.5s | — | 500 `compute_failed` | 同上（客户端不会等满 15s） |
| 图片过大 | 413 | 500 `compute_failed`（detail 含 413） | 提示图片过大 |
| app-server 重启 | 正常 | 业务接口不受影响 | 仅 OCR 短暂不可用 |

---

## 五、验证结果（2026-12-12 实测）

### 5.1 服务自检（服务器本地）

| 项 | 结果 |
|---|---|
| L1 `/health` + `model_loaded=true` | PASS（warmup 1332ms） |
| L2 现场生成图 → 识别命中 `OCR-SENTINEL-7391` | PASS（elapsed 6013ms） |
| L3 缺 image → 400 `missing_image` | PASS |
| L3b 非法 base64 → 400 `image_decode_failed` | PASS |

### 5.2 客户端同链路 E2E（真实图片，公网 HTTPS）

请求与客户端完全一致：`POST https://api.liyuancan.cn/api/compute/sync` + `X-API-Key` + `task_type=ocr_image`。

| 用例 | 结果 |
|---|---|
| 身份证版式（1000×630，12 行） | **PASS** 200，`wall 6639ms`，全部关键字命中：王建国 / 500101199001011234 / 重庆市万州区 |
| 生育室日报截图（2400×1350，10 行） | **PASS** 200，`wall 10240ms`，10 行全中：搔菌 / 12000 / 102 / 合计 / OCR-SENTINEL-7391 |
| **客户端源码实调**（esbuild 打包 `remoteComputeApi.ts` → node 执行 `computeSync('ocr_image')`） | **PASS** 200，`wall 6635ms`，返回 12 行完整文本；`checkComputeServerHealth` `{available:true, latencyMs:348}` |

云端侧取证（同一次请求）：

```
# /var/log/nginx/access.log
14.110.118.252 - - [12/Dec/2026:17:45:01 +0800] "POST /api/compute/sync HTTP/1.1" 200 678 "-" "node"
# journalctl -u mogu-ocr
2026-12-12 17:45:01 INFO [ocr] 识别完成 line_count=12 elapsed_ms=6367 total_ms=6368
```

请求来源是运维机公网 IP，落点是 ECS 的 nginx → app-server → loopback 8100，链路确认走云端。

### 5.3 容错 / 自愈（全部 PASS）

| 用例 | 结果 |
|---|---|
| `/api/compute/types` 含 `ocr_image` | PASS（data_analysis, text_process, file_process, ocr_image） |
| `/api/compute/ocr/health` | PASS，`available=true` |
| `systemctl stop mogu-ocr` 后业务接口 | PASS，`/api/health` 仍 200 |
| OCR 不可用时 `compute_failed` | PASS，22ms 快速失败（不拖死客户端） |
| `systemctl start` 就绪耗时 | PASS，3.8s |
| `kill -9` 后自愈 | PASS，systemd 6.4s 内拉起并 `model_loaded=true` |
| 内存占用 | cgroup 118MB / RSS 195MB；系统剩余 897MB |

### 5.4 容量实测与调优结论

| 场景 | 2400×1350 / 10 行 |
|---|---|
| `max_side=2560` + 2 线程 | 15.0s（超时） |
| `max_side=2560` + 1 线程 | 13.0s（超时） |
| `max_side=1600` + 1 线程 | **10.2-10.8s（通过）** |
| `max_side=1200` + 1 线程 | 9.2s（通过，但小字有风险） |
| 并发 2（`OCR_CONCURRENCY=2`） | 两个请求互相抢占，双双 13.5s 超时 |
| 并发 2（`OCR_CONCURRENCY=1`） | 第 1 个 10.8s 成功，第 2 个排队超时 |

根因：该 ECS 是 **2 共享 vCPU**，`numpy` 矩阵吞吐实测约 **17 GFLOPS**，仅为普通桌面 CPU
（i5-8400，约 120 GFLOPS）的 1/7；`onnxruntime` 加线程反而更慢（CPU 争抢），故固定 1 线程。
单行识别成本约 0.4-0.6s，det/rec 各占一半。

建议（按优先级）：

1. **升配到 4 vCPU 独享型**：单张日报可降到 3-4s，并发可提到 2-4；
2. 若暂不升配，把 OCR 高峰期（早班日报集中提交）错峰，或接受「大图首请求 ~11s」；
3. 需要更高并发时，把 `OCR_SERVICE_URL` 指向独立算力机（桥接已支持环境变量切换，无需改代码）。

---

## 六、已知边界

| 边界 | 说明 |
|---|---|
| 单请求耗时 | 2400×1350 十行图约 10-11s（2 vCPU 上限），接近但未超过 13.5s 桥接超时 |
| 并发 | 同时 2 个大图请求时第 2 个会 500（硬件容量，非代码缺陷） |
| 云端 Tailscale | 云端 `tailscaled` 当前未运行，旧 Funnel 域名 `cqjxsc.tailf71302.ts.net` 不指向本机；客户端主地址 `https://api.liyuancan.cn` 正常 |
| 客户端发布包 | 地址收敛只改了源码，`app_17afy5etntq/dist` 仍是旧产物，重新构建（`npm run build`）后才会带上；`npm run typecheck` 已通过 |
| 运维机到 443 | 办公网直连 `8.160.172.34:443` 会被重置（ICP/链路层拦截），运维验证建议在服务器上执行或走客户端主域名 |
