# DeepSeek Harness

English | [中文](README.zh.md)

DeepSeek Harness (`dsh`) is an open-source agent harness developed by [DeepSeek AI](https://deepseek.com).

It is built on an **everything-is-a-plugin** architecture and powered by [Cordis](https://github.com/cordiverse/cordis), whose design is described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512).

Documentation: [https://deepseek-harness.github.io/deepseek-harness/](https://deepseek-harness.github.io/deepseek-harness/)

## 仓库说明 / Repository Overview

> 本仓库是 DeepSeek Harness 的 Deepin v25 桌面端优化修改版，已合并上游 `841f76d3` 的功能与历史；Deepin v25 回归验证待重新构建后进行，其他 Linux 系统需自行测试。

| 分支 | 用途 | 构建产物 |
|------|------|----------|
| **[`linux-custom-titlebar`](https://github.com/yaoyingkeji/deepseek-harness/tree/linux-custom-titlebar)**（默认） | 定制优化版：自定义标题栏、系统托盘、桌面通知、自动更新 | `v*-linux-x64-custom` |
| **[`linux-package-official`](https://github.com/yaoyingkeji/deepseek-harness/tree/linux-package-official)** | 官方上游版：目标为仅引入 Linux 打包基建（当前待同步上游） | `v*-linux-x64-official` |
| **[`master`](https://github.com/yaoyingkeji/deepseek-harness/tree/master)** | 纯上游镜像，不含任何 Linux 分支改动 | — |

### 检查更新 / Status

| 项目 | 状态 |
|------|------|
| **上游最新版本** | `v0.2.3-alpha.3`（`dsh-v0.2.3-alpha.3`） |
| **上游同步** | ✅ 已同步，0 commits behind |
| **定制版 Linux 发行包**（`linux-custom-titlebar`） | ✅ 待下次构建刷新（当前更新源版本见下） |
| **官方版 Linux 发行包**（`linux-package-official`） | ✅ 待同步上游后重新构建刷新 |
| **自动更新源** | ✅ `linux-latest` → `v0.2.3-alpha.3.20261129.515-linux-x64-custom`<br>✅ `linux-latest-official` → `0.2.3-alpha.3.20261129.515` |

> 本表在每次云端构建发布后由 GitHub Actions 自动刷新，无需手工维护。查看 [Actions 面板](https://github.com/yaoyingkeji/deepseek-harness/actions/workflows/384236203)。

### `linux-custom-titlebar` — 定制优化版

基于上游 `v0.2.3-alpha.3`（提交 `841f76d3`）针对 Linux 桌面端优化：

1. **自定义标题栏**：将 "应用 / 编辑" 菜单内嵌进标题栏，与 Windows 版体验一致，节约屏幕高度
2. **去除原生菜单栏**：抑制 GTK 菜单栏泄漏的调试项，界面更干净
3. **系统托盘 + 关闭行为可配置**：关闭后驻留托盘；收到通知时图标闪烁（可开关）；通用设置可选「隐藏到托盘」或「退出应用」
4. **桌面通知**：10 类场景弹出原生通知（审核请求 · 模型提问 · 后台任务 · 子代理结束 · 凭证需要 · 远程接入 · 新会话 · 插件操作 · 定时提醒 · Goal 状态），每类独立开关，另有「聚焦时不弹出」「非当前会话不弹出」「托盘闪烁」全局开关
5. **自动更新与更新渠道**：默认指向 `linux-latest` Release（耀影科技更新源），AppImage 支持自动下载安装；内置三个更新渠道可选——正式版（stable）、开发版（nightly）、耀影科技更新源（branch，默认，只检查本源更新，不回退上游）。渠道设置默认隐藏，在「设置 → 通用」中连点「当前版本」5 次确认后解锁；解锁后可选正式版／开发版／耀影源。仅 Linux 构建的 nightly/stable 渠道在无新版本时回退检查上游（stable + prerelease 双通道），上游有新版时提示用户前往 GitHub 下载；macOS/Windows 保持上游检查语义
6. **deb 安装包**：除 AppImage 外，同步构建 `.deb` 安装包，支持 `dpkg -i` 安装到 Debian / Ubuntu / Deepin 等 dpkg 系统
7. **原生 Office 引擎**：内置官方 [`@deepseek-ai/libreoffice-kit@0.2.4`](https://www.npmjs.com/package/@deepseek-ai/libreoffice-kit/v/0.2.4?activeTab=readme) 原生引擎（Linux 使用 `linux-x64-glibc` 包），支持 DOCX / XLSX / PPTX 等 Office 文档的高保真转换（DOCX → PDF 等），无需额外安装 LibreOffice；引擎随官方 npm 依赖安装，缺失原生引擎时直接报错，不再回退 WASM

#### 下载安装

前往 [Releases 页面](https://github.com/yaoyingkeji/deepseek-harness/releases)，查找 `v*-linux-x64-custom` 标签：

```bash
# AppImage
chmod +x deepseek-harness-*-linux-x64.AppImage
./deepseek-harness-*-linux-x64.AppImage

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

### `linux-package-official` — 官方上游版

目标为与上游 `master` 功能一致、仅额外注入 Linux 打包基础设施（`linux-x64` 构建目标、`electron-builder` 配置、`package-linux.sh` 脚本），不做 UI 或功能性修改。当前该分支尚未同步到最新上游（相对 `841f76d3` 落后约 1150 个提交），请以 `master` 为准；同步后将重新构建。应用内「检查更新」指向 `linux-latest-official` 自动更新源。

#### 下载安装

前往 [Releases 页面](https://github.com/yaoyingkeji/deepseek-harness/releases)，查找 `v*-linux-x64-official` 标签下载。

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
