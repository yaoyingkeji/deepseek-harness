import { readInstallerLocales, renderInstallerStrings } from './installer-locales.mjs'
import { officePackageDirectories } from '../../../scripts/libreoffice-packages.mjs'
import { sharedTextureAddonNames, verifySharedTextureAddons } from './verify-shared-texture.mjs'
import { X509Certificate } from 'node:crypto'
import { readFileSync, chmodSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  resolveDesktopAppId,
  resolveMacOSNotarizationEnvironment,
  resolveMacOSSigningEnvironment,
} from './desktop-release-environment.mjs'
import { notarizeMacOSDiskImageArtifact } from './notarize-macos-disk-images.mjs'
import { verifyMacOSDiskImageSignature, verifyMacOSSignatureAfterSign } from './verify-macos-signature.mjs'
import {
  createWindowsTokenSigner,
  installWindowsNsisBootstrapSigner,
  resolveWindowsUpdatePublisher,
  scrubWindowsSigningEnvironment,
} from './windows-sign.mjs'
import {
  resolveDesktopAutoUpdateConfig,
  resolveDesktopUpdateChannel,
} from '@deepseek-ai/dsh-desktop-publisher/desktop-auto-update-environment.mjs'
import { resolveDesktopBuildCommit } from './desktop-build-commit.mjs'
import { resolveDesktopBuildVersion } from './desktop-build-version.mjs'
import { resolveDesktopPolicyEnvironment } from './desktop-policy-environment.mjs'
import { desktopArtifactOutput, desktopTargetBuildPaths, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { installWindowsDirectoryInstaller } from './windows-directory-installer.mjs'
import { preserveWindowsRuntimeSignature, signWindowsCode } from './windows-runtime-signature.mjs'
import { prepareWindowsAsarUnpack, verifyWindowsAsarUnpack } from './windows-asar-unpack.mjs'
import { recordPackagingEvent } from './packaging-run.mjs'
import {
  resolveMacOSAppUpdateFeed,
  verifyMacOSAppUpdateConfig,
  writeMacOSAppUpdateConfig,
} from './macos-app-update-config.mjs'

/** Environment variable overriding the Linux auto-update feed base URL. */
export const DESKTOP_LINUX_UPDATE_ENV = 'DSH_DESKTOP_LINUX_UPDATE_URL'

/** Environment variable opting a build out of the upstream macOS/Windows mandatory policy. */
export const DESKTOP_MANDATORY_POLICY_OPT_OUT_ENV = 'DSH_DESKTOP_MANDATORY_UPDATE_POLICY'

/** Environment variable overriding the release notes embedded in Linux update metadata. */
export const DESKTOP_LINUX_RELEASE_NOTES_ENV = 'DSH_DESKTOP_LINUX_RELEASE_NOTES'

/** Default release notes embedded in the Linux update feed metadata. */
export const LINUX_UPDATE_RELEASE_NOTES = `linux-custom-titlebar 分支更新

上游基线（已合并 v0.3.0-rc.4，随上游演进）：Linux 无边框窗口与自定义标题栏（页面标题栏内嵌「应用/编辑」菜单及最小化、最大化/还原、关闭按钮；Linux 使用 Menu.setApplicationMenu(null) 移除 Electron 原生应用菜单）、基础系统托盘（linuxTrayEnabled）、AppImage 桌面入口与 dsh 命令安装、设置存储迁移、官方 Linux x64 打包与发布工作流及发布环境（test/production、stable/develop/nightly 发布、放量、回滚与官网安装包）、官方 @deepseek-ai/libreoffice-kit@0.2.5 原生 Office 引擎（缺失原生引擎直接报错，不回退 WASM）。
已适配 Deepin v25 桌面环境，其他 Linux 系统需自行测试。本分支打包默认关闭上游强制更新策略（DSH_DESKTOP_MANDATORY_UPDATE_POLICY=0），不修改上游运行时策略。

本分支增量：
- 托盘增强：图标随系统明暗主题切换，收到通知时按「托盘通知闪烁」设置闪烁
- 关闭行为：通用设置「关闭窗口时」可选「隐藏到托盘（默认）」或「退出应用」；Linux 标题栏 X 遵循此设置，Alt+F4 / 窗口管理器关闭与托盘退出仍直接退出应用；linuxTrayEnabled=false 时关闭改为最小化
- 桌面通知（10 类）：需要审核权限、模型向您提问、任务完成 / 失败、子代理结束、凭证需要、远程接入请求、新会话、插件操作、定时提醒到期、Goal 状态变更；每类独立开关，默认关闭子代理结束、凭证需要、远程接入请求、新会话；每类另有「手动关闭」子开关（默认仅凭证需要、远程接入请求开启），开启后通知不自动消失；全局开关「聚焦时也显示通知」（默认关闭）、「非当前会话通知」（默认开启）、「托盘通知闪烁」（默认开启）
- 更新渠道：正式版（stable）、开发版（develop）、每日构建（nightly）、耀影科技更新源（branch，Linux 默认）；「每日构建」默认隐藏，连续点击「当前版本」5 次并确认解锁后显示。branch 只检查本源、不回退上游；Linux 的 stable/nightly 在本源无新版时回退检查上游 GitHub Releases（先 stable 后 prerelease），上游有新版时提示前往 GitHub 下载；develop 只检查打包 feed；macOS/Windows 保持上游检查语义
- deb 与 Linux 打包：AppImage 之外同步构建 .deb（dpkg -i 安装），并解包 libreoffice-kit-linux-*-glibc 原生 Office 引擎、附带 Linux 图标资源与 set-net-wm-icon 助手`

/**
 * Resolve the Linux auto-update feed: the fork's stable GitHub release
 * directory. A fixed tag (not a versioned one) is used so every installed
 * build always sees the newest metadata; the workflow refreshes that release
 * on each build.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {string} version - Desktop semantic version (kept for diagnostics).
 * @returns {{ channel: 'nightly' | 'stable' | 'branch', publicUrl: string }} Linux updater feed.
 */
export function resolveDesktopLinuxUpdateConfig(env, version) {
  const url = env[DESKTOP_LINUX_UPDATE_ENV]?.trim()
  return {
    channel: 'branch',
    publicUrl: url === undefined || url === ''
      ? 'https://github.com/yaoyingkeji/deepseek-harness/releases/download/linux-latest/'
      : url,
  }
}

/**
 * Create electron-builder configuration from one release environment.
 * @param {NodeJS.ProcessEnv} env - Packaging environment.
 * @param {NodeJS.Platform} hostPlatform - Build-host platform used when no explicit target is present.
 * @param {string} hostArch - Build-host architecture used when no explicit target is present.
 * @param {string | undefined} preparedRuntime - Optional isolated dsh runtime directory; omitted uses the target tree.
 * @returns {object} electron-builder configuration.
 */
export function createElectronBuilderConfig(
  env = process.env,
  hostPlatform = process.platform,
  hostArch = process.arch,
  preparedRuntime = undefined,
) {
  const appId = resolveDesktopAppId(env)
  const targetPlatform = env.DSH_DESKTOP_TARGET_PLATFORM
  const resolvedPlatform = targetPlatform ?? hostPlatform
  const resolvedArch = env.DSH_DESKTOP_TARGET_ARCH ?? hostArch
  if (env.DSH_DESKTOP_UNSIGNED !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_UNSIGNED)) {
    throw new Error('desktop package: DSH_DESKTOP_UNSIGNED must be 0 or 1')
  }
  const unsigned = env.DSH_DESKTOP_UNSIGNED === '1'
  const skipNotarization = env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION === '1'
  if (env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION !== undefined && !['0', '1'].includes(env.DSH_DESKTOP_MACOS_SKIP_NOTARIZATION)) {
    throw new Error('desktop package: DSH_DESKTOP_MACOS_SKIP_NOTARIZATION must be 0 or 1')
  }
  if (env[DESKTOP_MANDATORY_POLICY_OPT_OUT_ENV] !== undefined
    && !['0', '1'].includes(env[DESKTOP_MANDATORY_POLICY_OPT_OUT_ENV])) {
    throw new Error(`desktop package: ${DESKTOP_MANDATORY_POLICY_OPT_OUT_ENV} must be 0 or 1`)
  }
  if (skipNotarization && (unsigned || resolvedPlatform !== 'darwin')) throw new Error('Skipping notarization requires a signed macOS build')
  const packagesMacOS = targetPlatform === 'darwin' || (targetPlatform === undefined && hostPlatform === 'darwin')
  const packagesWindows = resolvedPlatform === 'win32'
  // This branch's feed is outside upstream's mandatory-policy service, so Linux builds
  // carry no policy unless DSH_DESKTOP_MANDATORY_UPDATE_POLICY=1; 0 disables it everywhere.
  const policyDisabled = env[DESKTOP_MANDATORY_POLICY_OPT_OUT_ENV] === '0'
    || (resolvedPlatform === 'linux' && env[DESKTOP_MANDATORY_POLICY_OPT_OUT_ENV] !== '1')
  const policy = unsigned || policyDisabled ? undefined : resolveDesktopPolicyEnvironment(env)
  if (resolvedPlatform === 'win32') installWindowsDirectoryInstaller()
  const macOSSigning = packagesMacOS && !unsigned ? resolveMacOSSigningEnvironment(env) : undefined
  if (packagesMacOS && !unsigned && !skipNotarization) resolveMacOSNotarizationEnvironment(env)
  const buildPaths = desktopTargetBuildPaths(resolveDesktopBuildTarget(env, hostPlatform, hostArch), env)
  const output = desktopArtifactOutput(buildPaths, { unsigned, skipNotarization })
  let primaryRuntimeDestination
  let dshDestination
  let windowsCode = []
  const receiverBase = `lib/native/${resolvedPlatform}-${resolvedArch}/frame-forwarding`
  const unpack = [`${receiverBase}.json`, '**/*.{node,dylib,dll,so,exe}', '**/*.so.*', '**/spawn-helper', '**/@deepseek-ai/node-addon-system-linux-x64/bin/landlock-run', '**/@vscode/ripgrep-*/bin/rg',
    `**/node_modules/@deepseek-ai/libreoffice-kit-${resolvedPlatform}-${resolvedArch}/**/*`,
    // Upstream's generic template omits the glibc ABI suffix used by the official Linux kit.
    ...(resolvedPlatform === 'linux'
      ? ['**/node_modules/@deepseek-ai/libreoffice-kit-linux-*-glibc/**/*']
      : []),
    // LaunchServices opens the Computer Use helper as an application, so every file of its bundles stays on disk.
    // Both architectures ship: they form one notarized payload whose manifest staging verifies as a whole.
    '**/node_modules/@deepseek-ai/dsh-cua-macos/native/bin/**/*',
    // Windows starts the Computer Use helper from its publish directory, where the executable reads the
    // configuration files beside it from disk. ASAR entries are invisible to that process.
    '**/node_modules/@deepseek-ai/dsh-cua-windows/native/bin/**/*',
    // The animator reads the files its build leaves beside it from disk: the border shader on macOS, and its
    // configuration file on Windows.
    '**/node_modules/@deepseek-ai/dsh-cua-animations/native/bin/**/*']
  const windowsSigner = packagesWindows && !unsigned
    ? createWindowsTokenSigner({
        certificateFile: env.DSH_DESKTOP_WINDOWS_CER_FILE,
        signTool: env.DSH_DESKTOP_WINDOWS_SIGNTOOL,
        tokenPin: env.DSH_DESKTOP_WINDOWS_TOKEN_PIN,
        keyContainer: env.DSH_DESKTOP_WINDOWS_KEY_CONTAINER,
        preserveSignature: async path => {
          for (const [sourceRoot, destinationRoot] of [[join(buildPaths.runtime, 'primary-runtime'), primaryRuntimeDestination], [buildPaths.dsh, dshDestination]]) {
            if (destinationRoot !== undefined && await preserveWindowsRuntimeSignature(path, {
              sourceRoot, destinationRoot, runDirectory: env.DSH_DESKTOP_PACKAGING_RUN_DIR,
            })) return true
          }
          return false
        },
      })
    : undefined
  if (windowsSigner !== undefined) {
    installWindowsNsisBootstrapSigner({ sign: windowsSigner })
  }
  // electron-builder merges extraMetadata into the packaged manifest, so a build version here reaches
  // the artifact names, the update feed, and the installed app.getVersion() the updater compares against.
  const productVersion = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version
  const buildVersion = resolveDesktopBuildVersion(env, productVersion)
  // Debian allows only `.` (not `-` without a revision) in a native version.
  // GitHub Releases also rewrites `~` to `.` in asset names, so use `.` here to
  // keep the published filename, update feed URL and SHA256SUMS consistent.
  const debVersion = buildVersion.replace(/-/g, '.')
  // Explicit upstream official presets select the upstream update feed; plain
  // fork packaging (including package-linux.sh) keeps the branch's linux-latest
  // GitHub Release feed even when the caller sets a channel marker.
  const officialLinuxUpdate = env.DSH_PACKAGING_PRESET !== undefined
  const update = unsigned ? undefined : resolvedPlatform === 'linux'
    ? (officialLinuxUpdate
        ? resolveDesktopAutoUpdateConfig(env, resolvedPlatform, resolvedArch)
        : resolveDesktopLinuxUpdateConfig(env, productVersion))
    : resolveDesktopAutoUpdateConfig(env, resolvedPlatform, resolvedArch)
  if (preparedRuntime !== undefined) buildPaths.dsh = preparedRuntime
  if (update?.channel === 'latest' && buildVersion.includes('-')) throw new Error('desktop package: latest requires a stable version')
  const packaged = resolveDesktopBuildCommit(env)
  return {
    appId,
    protocols: [{ name: 'DeepSeek Harness', schemes: ['dsh'] }],
    extraMetadata: {
      dshDesktopAppId: appId,
      dshDesktopUpdateChannel: update?.channel ?? resolveDesktopUpdateChannel(env),
      ...(policy === undefined ? {} : { dshMandatoryUpdatePolicy: policy }),
      ...buildVersion === productVersion ? {} : { version: buildVersion },
      ...packaged === undefined ? {} : { dshBuildCommit: packaged.commit, dshBuildDirty: packaged.dirty },
    },
    productName: 'DeepSeek Harness',
    // The default copyright uses author.name; this line names the product instead.
    copyright: `Copyright © ${new Date().getFullYear()} \${productName}`,
    artifactName: `deepseek-harness-\${version}-\${os}-\${arch}${output.suffix}.\${ext}`,
    // Embed the branch release notes in the update feed metadata so the
    // update prompt can show what changed in each release.
    ...(update === undefined ? {} : {
      releaseInfo: {
        releaseName: `DeepSeek Harness ${productVersion}`,
        releaseNotes: env[DESKTOP_LINUX_RELEASE_NOTES_ENV]?.trim() || LINUX_UPDATE_RELEASE_NOTES,
      },
    }),
    // Unsigned builds carry their own suffix so a shared file can never pass for a release artifact.
    // The shared template keeps upstream's official naming for macOS/Windows; electron-builder
    // expands `${arch}` to `x86_64` for AppImage, matching the update feed payload name.
    // Debian keeps its native `_<version>_amd64.deb` convention.
    deb: {
      // `debVersion` is embedded at config load time; `${arch}` and `${ext}` remain
      // electron-builder macros and are expanded per target.
      artifactName: `deepseek-harness_${debVersion}_\${arch}${output.suffix}.\${ext}`,
    },
    directories: { output: output.directory },
    asar: true,
    electronDist: buildPaths.electron,
    electronFuses: { runAsNode: true },
    beforeBuild: async () => {
      if (resolvedPlatform !== 'win32') return true
      await promisify(execFile)('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('./prepare-windows-installer.ps1', import.meta.url)),
        '-OutputDirectory', join(buildPaths.root, 'installer-ui')], {
        env: scrubWindowsSigningEnvironment(env), windowsHide: true,
      })
      await writeFile(join(buildPaths.root, 'installer-ui', 'strings.nsh'), renderInstallerStrings(readInstallerLocales()), 'utf8')
      if (windowsSigner !== undefined) {
        await windowsSigner({ path: join(buildPaths.root, 'installer-ui', 'window-frame.dll'), hash: 'sha256', isNest: false })
      }
      // A falsy result tells electron-builder to omit its production node_modules collection.
      return true
    },
    files: [
      'lib/main.js',
      'lib/operation-report-worker.js',
      'lib/welcome/**/*',
      'lib/preload-app.cjs',
      'lib/preload-mandatory.cjs',
      'lib/preload-platform-account.cjs',
      'lib/preload-update-dialog.cjs',
      'lib/preload-welcome.cjs',
      ...sharedTextureAddonNames(resolvedPlatform).map(name => `lib/native/${resolvedPlatform}-${resolvedArch}/${name}.node`),
      ...(sharedTextureAddonNames(resolvedPlatform).includes('frame-forwarding') ? [`${receiverBase}.json`, `${receiverBase}.LICENSE`] : []),
      'native/shared-texture/win-delay-load.LICENSE',
      'renderer/**/*',
      'package.json',
      '!node_modules/**/*.{js,cjs,mjs,ts,cts,mts,css}.map',
      '!node_modules/**/*.tsbuildinfo',
      { from: buildPaths.dsh, to: 'dsh', filter: ['**/*'] },
      // electron-builder excludes a source directory's root node_modules.
      { from: join(buildPaths.dsh, 'node_modules'), to: 'dsh/node_modules', filter: ['**/*'] },
    ],
    asarUnpack: unpack,
    extraResources: [
      { from: buildPaths.runtime, to: 'runtime' },
      { from: fileURLToPath(new URL('../resources/icon-windows.png', import.meta.url)), to: 'icon.png' },
      // Linux: transparent-background PNGs generated from SVG.
      // icon-color.png: colorful logo for notifications and window icon
      // icon-dark.png: black logo for tray in light theme
      // icon-light.png: white logo for tray in dark theme
      ...(resolvedPlatform === 'linux' ? [
        { from: fileURLToPath(new URL('../resources/icon-color.png', import.meta.url)), to: 'icon-color.png' },
        { from: fileURLToPath(new URL('../resources/icon-dark.png', import.meta.url)), to: 'icon-dark.png' },
        { from: fileURLToPath(new URL('../resources/icon-light.png', import.meta.url)), to: 'icon-light.png' },
        // Statically-linked X11 tool: Electron 44 setIcon() does not set
        // _NET_WM_ICON on Linux, so we call this after window creation.
        { from: fileURLToPath(new URL('../resources/native/set-net-wm-icon', import.meta.url)), to: 'set-net-wm-icon' },
      ] : []),
      // Windows tray bitmaps; macOS keeps the Dock and ships no menu bar icon.
      ...(packagesWindows ? [{ from: fileURLToPath(new URL('../resources/tray-windows.ico', import.meta.url)), to: 'tray.ico' }] : []),
    ],
    mac: {
      icon: fileURLToPath(new URL('../resources/icon-macos.png', import.meta.url)),
      category: 'public.app-category.developer-tools',
      // macOS matches the application locale against this bundle, not Electron Framework resources.
      extendInfo: {
        CFBundleLocalizations: ['en', 'zh_CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'],
        NSMicrophoneUsageDescription: 'DeepSeek Harness uses your microphone to transcribe speech into message drafts.',
      },
      // Ad-hoc signing keeps the modified Electron executable runnable without a Developer ID.
      identity: unsigned ? '-' : macOSSigning?.signingIdentity,
      forceCodeSigning: !unsigned,
      hardenedRuntime: true,
      entitlements: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      entitlementsInherit: fileURLToPath(new URL('./macos-entitlements.plist', import.meta.url)),
      // Prepared runtime files retain their signatures; PAK resources are sealed by their enclosing bundle.
      signIgnore: ['/Contents/Resources/app\\.asar\\.unpacked/dsh(?:/|$)', '/Contents/Resources/runtime/primary-runtime(?:/|$)', '\\.pak$'],
      notarize: !unsigned && !skipNotarization,
      target: unsigned ? ['dmg'] : ['dmg', 'zip'],
    },
    dmg: {
      format: 'ULMO',
      sign: !unsigned,
      writeUpdateInfo: false,
    },
    beforePack: async context => {
      await verifySharedTextureAddons(fileURLToPath(new URL('..', import.meta.url)), { platform: resolvedPlatform, arch: resolvedArch })
      const office = await officePackageDirectories(buildPaths.dsh, { platform: resolvedPlatform, arch: resolvedArch })
      const patterns = office.map(directory => `**/${relative(buildPaths.dsh, directory).split(sep).join('/')}/**/*`)
      const existing = context.packager.config.asarUnpack ?? []
      context.packager.config.asarUnpack = [...(typeof existing === 'string' ? [existing] : existing), ...patterns]
      if (packagesWindows) windowsCode = await prepareWindowsAsarUnpack(context, buildPaths.dsh)
      if (windowsSigner !== undefined) {
        primaryRuntimeDestination = join(context.appOutDir, 'resources', 'runtime', 'primary-runtime')
        dshDestination = join(context.appOutDir, 'resources', 'app.asar.unpacked', 'dsh')
      }
      if (policy === undefined) return
      const { resolveDesktopPolicyConfig } = await import('../lib/types/mandatory-update-policy.js')
      resolveDesktopPolicyConfig(policy)
    },
    afterPack: async context => {
      const { verifyDesktopRuntime } = await import('../lib/types/runtime-tree.js')
      const resourcesDir = context.packager.getResourcesDir(context.appOutDir)
      if (resolvedPlatform === 'darwin' && update !== undefined) {
        await writeMacOSAppUpdateConfig(resourcesDir, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      await verifyDesktopRuntime(buildPaths.dsh, productVersion, { platform: resolvedPlatform, arch: resolvedArch })
      // Linux: the statically-linked set-net-wm-icon helper ships without the
      // executable bit on Windows CI runners that do not preserve Unix modes;
      // restore it so execFile in main.ts does not throw EACCES at runtime.
      if (resolvedPlatform === 'linux') {
        chmodSync(join(resourcesDir, 'set-net-wm-icon'), 0o755)
      }
      // Unsigned Windows builds skip electron-builder's afterSign hook.
      if (packagesWindows && unsigned) await verifyWindowsAsarUnpack(buildPaths.dsh, resourcesDir, windowsCode)
    },
    afterSign: async context => {
      if (windowsSigner !== undefined) {
        await signWindowsCode(context.appOutDir, {
          thumbprint: new X509Certificate(await readFile(env.DSH_DESKTOP_WINDOWS_CER_FILE)).fingerprint.replaceAll(':', ''),
          sign: windowsSigner,
          record: event => recordPackagingEvent(env.DSH_DESKTOP_PACKAGING_RUN_DIR, event),
        })
        await verifyWindowsAsarUnpack(buildPaths.dsh, context.packager.getResourcesDir(context.appOutDir), windowsCode)
      }
      if (context.electronPlatformName !== 'darwin' || unsigned) return
      const appPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
      if (update !== undefined) {
        await verifyMacOSAppUpdateConfig(appPath, resolveMacOSAppUpdateFeed(context.packager.config.publish),
          context.packager.appInfo.updaterCacheDirName)
      }
      verifyMacOSSignatureAfterSign(context, macOSSigning ?? resolveMacOSSigningEnvironment(env))
    },
    artifactBuildCompleted: artifact => {
      if (unsigned || !artifact.file.endsWith('.dmg')) return
      if (skipNotarization) {
        verifyMacOSDiskImageSignature(artifact.file, macOSSigning ?? resolveMacOSSigningEnvironment(env))
        return
      }
      return notarizeMacOSDiskImageArtifact(
        artifact,
        env,
        macOSSigning ?? resolveMacOSSigningEnvironment(env),
      )
    },
    win: {
      icon: fileURLToPath(new URL('../resources/icon-windows.png', import.meta.url)),
      forceCodeSigning: !unsigned,
      signtoolOptions: {
        sign: windowsSigner,
        publisherName: windowsSigner === undefined ? undefined : resolveWindowsUpdatePublisher(env.DSH_DESKTOP_WINDOWS_CER_FILE),
        signingHashAlgorithms: ['sha256'],
      },
      target: ['nsis'],
    },
    // The static AppImage runtime avoids libfuse2. Recheck first launch as a regular user after upgrades.
    ...(resolvedPlatform === 'linux' ? { toolsets: { appimage: '1.0.3' } } : {}),
    linux: {
      syncDesktopName: true,
      executableName: 'deepseek-harness',
      executableArgs: [],
      // Directory of per-size PNGs; deb and the taskbar pick the closest size.
      icon: fileURLToPath(new URL('../resources/icons', import.meta.url)),
      category: 'Development',
      maintainer: 'DeepSeek AI',
      synopsis: 'Desktop shell for a bundled dsh runtime and external plugins',
      desktop: {
        entry: {
          StartupWMClass: 'deepseek-ai-dsh-desktop',
        },
      },
      target: ['AppImage', 'deb'],
    },
    nsis: {
      uninstallDisplayName: '${productName}',
      installerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      uninstallerSidebar: join(buildPaths.root, 'installer-ui', 'uninstaller-sidebar.bmp'),
      include: fileURLToPath(new URL('./installer.nsh', import.meta.url)),
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: false,
      installerLanguages: readInstallerLocales().map(locale => locale.id),
      differentialPackage: true,
    },
    detectUpdateChannel: false,
    publish: update === undefined ? null : [{ provider: 'generic', url: update.publicUrl, channel: update.channel }],
  }
}
