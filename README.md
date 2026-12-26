# DeepSeek Harness

English | [中文](README.zh.md)

DeepSeek Harness (`dsh`) is an open-source agent harness developed by [DeepSeek AI](https://deepseek.com).

It is built on an **everything-is-a-plugin** architecture and powered by [Cordis](https://github.com/cordiverse/cordis), whose design is described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512).

Documentation: [https://deepseek-harness.github.io/deepseek-harness/](https://deepseek-harness.github.io/deepseek-harness/)

## 仓库说明 / Repository Overview

> 本仓库是 DeepSeek Harness 的 Deepin v25 桌面端优化修改版，已合并上游 `v0.4.0-alpha.2` 的功能与历史；已适配 Deepin v25 桌面环境，其他 Linux 系统需自行测试。

| 分支 | 用途 | 构建产物 |
|------|------|----------|
| **[`linux-custom-titlebar`](https://github.com/yaoyingkeji/deepseek-harness/tree/linux-custom-titlebar)**（默认） | Linux桌面版：自定义标题栏、系统托盘、桌面通知、自动更新 | `dsh-v*-Linux` |
| **[`master`](https://github.com/yaoyingkeji/deepseek-harness/tree/master)** | 纯上游镜像，不含任何 Linux 分支改动 | — |

### 检查更新 / Status

| 项目 | 状态 |
|------|------|
| **上游最新版本** | `v0.4.0-alpha.2`（`dsh-v0.4.0-alpha.2`） |
| **上游同步** | ✅ 已同步，0 commits behind |
| **Linux桌面版发行包**（`linux-custom-titlebar`） | ✅ `dsh-v0.4.0-alpha.2.20261226.538-Linux` |
| **自动更新源** | ✅ `linux-latest` → `dsh-v0.4.0-alpha.2.20261226.538-Linux` |

> 本表在每次云端构建发布后由 GitHub Actions 自动刷新，无需手工维护。查看 [Actions 面板](https://github.com/yaoyingkeji/deepseek-harness/actions/workflows/384236203)。

### `linux-custom-titlebar` — Linux桌面版

基于上游 `v0.4.0-alpha.2` 跟随上游 Linux 桌面能力，并在打包与运行时增加本分支的增强项。

**上游基线（`v0.4.0-alpha.2` 已包含，随上游演进）：**

- **Linux 无边框窗口与自定义标题栏**：页面标题栏内嵌「应用 / 编辑」菜单及最小化、最大化/还原、关闭按钮；Linux 下通过 `Menu.setApplicationMenu(null)` 移除 Electron 原生应用菜单，避免与页面标题栏重复
- **基础系统托盘**：`linuxTrayEnabled` 控制托盘是否存在，托盘菜单提供打开与退出
- **AppImage 桌面入口与 `dsh` 命令安装**，以及设置存储迁移
- **官方 Linux x64 打包与发布工作流及发布环境**：支持 test / production 环境与 stable / develop / nightly 渠道的发布、放量、回滚和官网安装包
- **原生 Office 引擎**：官方 [`@deepseek-ai/libreoffice-kit@0.2.5`](https://www.npmjs.com/package/@deepseek-ai/libreoffice-kit/v/0.2.5?activeTab=readme) 支持 DOCX / XLSX / PPTX 等文档的高保真转换，无需额外安装 LibreOffice；缺失原生引擎时直接报错，不回退 WASM

**本分支增量：**

1. **托盘增强**：托盘图标随系统明暗主题切换；收到通知时按「托盘通知闪烁」设置闪烁
2. **关闭行为可配置**：通用设置「关闭窗口时」可选「隐藏到托盘（默认）」或「退出应用」；Linux 标题栏 X 遵循此设置，Alt+F4 / 窗口管理器关闭与托盘退出仍直接退出应用；`linuxTrayEnabled=false` 时关闭改为最小化
3. **桌面通知**：10 类场景（需要审核权限 · 模型向您提问 · 任务完成 / 失败 · 子代理结束 · 凭证需要 · 远程接入请求 · 新会话 · 插件操作 · 定时提醒到期 · Goal 状态变更）每类独立开关，默认关闭子代理结束、凭证需要、远程接入请求、新会话；每类另有「手动关闭」子开关（默认仅凭证需要、远程接入请求开启），开启后通知不自动消失。全局开关：「聚焦时也显示通知」（默认关闭）、「非当前会话通知」（默认开启）、「托盘通知闪烁」（默认开启）
4. **自动更新与更新渠道**：默认指向 `linux-latest` Release（耀影科技更新源，`branch`），AppImage 支持自动下载安装。四个渠道：正式版（`stable`）、开发版（`develop`）、每日构建（`nightly`）、耀影科技更新源（`branch`，Linux 打包默认）；「每日构建」默认隐藏，在「设置 → 通用」连续点击「当前版本」5 次并确认解锁后显示。`branch` 只检查本源更新，不回退上游；Linux 的 `stable`/`nightly` 在本源无新版时回退检查上游 GitHub Releases（先 stable 后 prerelease），上游有新版时提示前往 GitHub 下载；`develop` 只检查打包 feed；macOS/Windows 保持上游检查语义
5. **deb 安装包与 Linux 打包**：在 AppImage 之外同步构建 `.deb`（支持 `dpkg -i` 安装到 Debian / Ubuntu / Deepin 等 dpkg 系统），并解包 `libreoffice-kit-linux-*-glibc` 原生 Office 引擎、附带 Linux 图标资源和 `set-net-wm-icon` 窗口/任务栏图标助手

#### 下载安装

前往 [Releases 页面](https://github.com/yaoyingkeji/deepseek-harness/releases)，查找 `dsh-v*-Linux` 标签：

```bash
# AppImage
chmod +x deepseek-harness-*-linux-x86_64.AppImage
./deepseek-harness-*-linux-x86_64.AppImage

# deb
sudo dpkg -i deepseek-harness_*_amd64.deb
```

#### 界面截图

| 欢迎界面 | 主界面（自定义标题栏） |
| :---: | :---: |
| ![欢迎界面](docs/screenshots/linux-custom-titlebar/screenshot-01-welcome.png) | ![主界面](docs/screenshots/linux-custom-titlebar/screenshot-02-main-window.png) |

| "应用" 菜单 | 菜单展开效果 |
| :---: | :---: |
| ![应用菜单](docs/screenshots/linux-custom-titlebar/screenshot-03-app-menu.png) | ![菜单展开效果](docs/screenshots/linux-custom-titlebar/screenshot-04-menu-open.png) |

| 桌面通知设置 | 托盘闪烁与桌面通知 |
| :---: | :---: |
| ![桌面通知设置](docs/screenshots/linux-custom-titlebar/screenshot-05-settings.png) | ![托盘闪烁与桌面通知](docs/screenshots/linux-custom-titlebar/screenshot-06-tray-flash.gif) |

| 历史验证截图：原生引擎 libreoffice-kit-linux-x64（1） | 历史验证截图：原生引擎 libreoffice-kit-linux-x64（2） |
| :---: | :---: |
| ![测试原生引擎1](docs/screenshots/linux-custom-titlebar/screenshot-07-native-engine-test-1.png) | ![测试原生引擎2](docs/screenshots/linux-custom-titlebar/screenshot-08-native-engine-test-2.png) |

| 系统资源占用 |
| :---: |
| ![系统资源占用](docs/screenshots/linux-custom-titlebar/screenshot-09-system-resource.png) |

### `master` — 纯上游镜像

持续同步 [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) 的 `master` 分支，不做任何额外改动。用于版本对比和上游追踪。

## Developer preview

DeepSeek Harness is in _developer preview_ and iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

Review the [safety notice](SAFETY.md) before running the project.

## Run

### Run from `npm`

Install `Node.js`, then run:

```sh
npx @deepseek-ai/dsh web
```

The command starts the Web UI at `http://127.0.0.1:3080` by default and opens it in the default browser for a local launch. An SSH launch only prints the host URL because the SSH client or editor owns the local forwarded address. Pass `--no-open` to run the server without opening a browser. See [Web UI guide](docs/user/guide/index.md).

### Run from source

To run from a repository checkout:

```sh
git clone https://github.com/deepseek-ai/deepseek-harness.git
cd deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

`pnpm run build` prepares the repository artifacts. `pnpm dsh web` uses those built artifacts without rebuilding.

## Community and support

- Submit feedback or bug reports through [GitHub Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions).
- Add the [`dsh-plugin`](https://github.com/topics/dsh-plugin) topic to your plugin repository for discoverability.
- Join <a href="https://discord.gg/4MrtZUhpxg">DeepSeek Harness Discord community</a>.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

Start with the [development guide](docs/development.md) and [architecture documentation](docs/architecture.md).

`pnpm run dev:web` builds, serves, and rebuilds client bundles on source edits in one terminal, and `make help` lists the matching Make targets for Web and Desktop; the guide's application commands section owns the full table.

For agents, follow [AGENTS.md](AGENTS.md).

## Citation

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
