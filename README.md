# Cyberboard Studio Web

在浏览器里预览和编排 CYBERBOARD 键盘灯效。工作台会同步展示 40 × 5 灯板和 83 颗轴灯，支持旋转键盘、拖动时间轴、调整配色和速度，以及管理三个灯效槽位。

![Cyberboard Studio 的 Miami 305 三维工作台，正在预览到港翻牌灯效](docs/workbench.png)

## 在本机启动

准备 Node.js 22.12 或更高版本和 npm 10 或更高版本。在 macOS、Linux 或 WSL 的终端中运行以下命令。

```sh
git clone https://github.com/maestrokaka/cyberboard-studio-web-public.git
cd cyberboard-studio-web-public
npm ci
npm run dev:local
```

打开 [本地工作台](http://127.0.0.1:8080/)。开发命令同时启动前端和本机服务，默认端口分别为 8080 和 3000。按 Ctrl+C 停止。

**无需 API Key 或实体键盘即可预览。** 点击「选灯效」，搜索「星之卡比」即可试播「星星上行」「追星三连跳」「晚安星河」。搜索「马里奥」可对比「红帽闯关」「金币连跳」「绿管穿梭」和「红帽登场」。选择一款后，在「调整」中试试不同的播放速度。作品和槽位草稿保存在当前浏览器中，清除站点数据前请先导出重要作品。

v0.2.7 加深了三款星之卡比灯效的粉色和轮廓，压暗拖尾并保留眼睛高光。三款沿用原来的名称、编号和播放节奏。已写入实体键盘的灯效需要重新同步才会更新。

连接实体键盘时，请使用支持 Web Serial 的桌面 Chrome 或 Edge。通过「管理键盘」连接设备，核对配置和写入计划后再确认同步。

## 启用 AI 创作（可选）

v0.2.9 调整了 DeepSeek 的灯效提示词。简短描述会按动作、五行灯板和实际帧间隔安排画面。可明确写“只取图中主色”“轴灯跟随”或“顶屏保持静态”。当指定区域全程没有可见动作，或要求无缝的扫光出现明显跳变时，服务会尝试修正一次。检测依据是渲染后的 RGB 帧，实机观感仍需在键盘上确认。

公开版不附带密钥。从 v0.2.8 起，「AI 创作」通过 [MiniMax M Plan](https://platform.minimax.cn/docs/m-plan/intro) 调用 DeepSeek V4.1 Flash（`DeepSeek-Flash`），支持文字、参考图和基于已有作品修改。使用 MiniMax 中国区订阅密钥，旧会话保留原模型记录。要启用此功能，请在启动服务的终端中准备 Python 3.10 或更高版本和 Pillow。

```sh
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install Pillow
cp -n .env.example .env.local
```

在项目根目录的 `.env.local` 中填写自己的 `MINIMAX_API_KEY`，保存后重启 `npm run dev:local`。本地服务优先使用进程环境变量，其次读取 `.env.local` 和 `.env`。发起 AI 创作会将创作描述及相关素材提交给模型服务，并使用所配置账号的额度。

部署时请通过服务端运行环境注入密钥。请勿将密钥写入前端、示例文件或 Git。构建脚本不会复制本地环境文件。公开部署前，请配置访问控制和用量限制。

## 开发与验证

- `client/public/studio/` 包含工作台、灯效数据、预览引擎和浏览器设备适配。
- `server/modules/studio/` 包含创作任务服务、Python 编译器和质量检查。
- `shared/studio-layout.ts` 定义页面布局。本地默认使用浮窗版，也可打开[空间版](http://127.0.0.1:8080/?layout=spatial-v1)和[经典版](http://127.0.0.1:8080/?layout=classic)。
- `npm run build` 生成全栈部署产物。Linux x64 构建还会下载并校验固定版本的 Python、Pillow 和证书包。

在安装依赖并激活上述 Python 环境后，可运行以下检查。测试使用模拟服务和设备，无需真实密钥或连接键盘。

```sh
npm run lint
npm run build
node server/modules/studio/worker-check.cjs
node tests/browser-workspace-check.cjs
node tests/browser-device-check.cjs
python3 -B tests/studio-existing-design-check.py
python3 -B tests/studio-ai-repair-check.py
```

[Cyberboard Studio 桌面版](https://github.com/maestrokaka/cyberboard-studio) · [CYBERBOARD R6 产品资料](https://store.angrymiao.com/pages/cyberboard-ai-kickstarter)
