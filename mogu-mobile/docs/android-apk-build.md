# 安卓 APK 本地构建：踩坑记录与复现指南

> 2026-12-31 在本机上首次打通纯本地 Gradle 构建（此前只有 EAS 云构建，见 `../README.md` §6.3）。
> 产出：`mogu-mobile/output/apk/gushitong-v1.1.0-release.apk`（25.97 MB，arm64-v8a，V2 签名）。
> **下次打包前先看 §2 的红线和 §5 的复现清单。**

## 1. 成果与校验

| 项 | 值 |
|---|---|
| 包名 | `cn.liyuancan.gst` |
| 版本 | versionName `1.1.0` / versionCode `3` |
| SDK | minSdk 24 · targetSdk 36 · compileSdk 37 |
| ABI | 仅 `arm64-v8a` |
| 签名 | V2，证书 CN=Gushitong，SHA-256 `9D:B6:83:63:…:99:56` |
| 大小 | 25,970,138 字节 |

```powershell
# 校验命令（aapt2 / apksigner 在 SDK build-tools\37.0.0 下）
aapt2 dump badging app-release.apk | Select-String "package:|native-code|SdkVersion"
apksigner.bat verify --print-certs app-release.apk
```

## 2. 红线（5 条，下一个人先记住这些）

1. **路径不许有中文**：JDK/SDK 实体在 `E:\git\apk-env`；`E:\git\APK打包环境` 只是指向它的 junction（保留入口）。
   AGP 生成的 `.bat` 在 cmd 下按 GBK 读 UTF-8 中文路径会乱码 → 直接构建失败（坑 1）。
2. **构建要在超短路径副本里做**：`E:\p`（由 `mogu-mobile/apps/app` robocopy 过去），**别在 `E:\git\...\apps\app` 直接跑 gradlew**
   —— Windows 260 字符上限会让 ninja `mkdir` 失败（坑 4）。
3. **`android/gradle.properties` 两行不能丢**：`android.cmakeVersion=3.30.5`、`expo.android.cmakeObjectPathMax=0`（坑 4）。
4. **别让 npm 自动装回 3 个 optional peer**：`react-native-reanimated` / `react-native-worklets` / `react-native-gesture-handler`。
   app 没用到它们，装上只会拉长 codegen 路径，且 worklets 0.15+ 与 expo-modules-core 58 的 C++ 不兼容（坑 3）。
5. **release keystore 不进仓库**：`android/app/gst-release.keystore` + `keystore.properties` 均被 .gitignore。
   丢了 = 以后无法覆盖安装升级，务必另行备份（坑 7）。

## 3. 环境（本机 2026-12-31）

| 组件 | 版本 / 位置 |
|---|---|
| JDK | Temurin 17.0.21.1+2 → `E:\git\apk-env\jdk17` |
| Android SDK | `E:\git\apk-env\android-sdk`（2.8G） |
| ├ cmdline-tools | 19.0（`cmdline-tools\latest`） |
| ├ platform-tools | 37.0.3 |
| ├ platforms | `android-37.0`（API 37 起包名带小版本号） |
| ├ build-tools | 37.0.0 |
| ├ ndk | 27.1.12297006 |
| └ cmake | 3.22.1 + 3.30.5（实际用 3.30.5） |
| Gradle | 9.4.1（wrapper 已配腾讯镜像） |
| 项目锁定值 | 来自 `node_modules/react-native/gradle/libs.versions.toml`：compileSdk 37 / buildTools 37.0.0 / ndk 27.1.12297006 / minSdk 24 / targetSdk 36；AGP 9.2.1，Kotlin 2.2.0 |

用户环境变量：`JAVA_HOME=E:\git\apk-env\jdk17`、`ANDROID_HOME=ANDROID_SDK_ROOT=E:\git\apk-env\android-sdk`，
`PATH` 追加 `jdk17\bin` 与 `platform-tools`。

## 4. 踩坑记录（按遇到顺序）

### 坑 1 · 中文路径：AGP 的 .bat 在 cmd 下乱码

- **现象**（第一次构建，prefab 阶段失败）：
  ```
  C++ build system [prefab] failed while executing:
      @echo off
      "E:\\git\\APK??????\\jdk17\\bin\\java" ^
        --enable-native-access ^
  '--enable-native-access' 不是内部或外部命令
  ```
- **根因**：AGP 写临时 `.bat` 用 UTF-8，cmd 默认 GBK 读 → 中文路径乱码，引号和 `^` 续行被破坏，下一行被当成命令。
- **试过失败**：把 `E:\git\apk-env` 做成指向中文目录的英文 junction —— AGP 会对 SDK 路径 `canonicalize`（把 junction 解析回中文真实路径），CMake/ninja 路径仍带中文。
- **解法**：真实目录用英文 `E:\git\apk-env`，原中文路径 `E:\git\APK打包环境` 反过来做 junction（入口保留，工具链看到英文）。
- **附**：`local.properties` 的 `sdk.dir` 若真要写中文，必须按 properties 规范用 `\uXXXX` 转义（ISO-8859-1 读取）；用英文路径则无此问题。
- **教训**：Android 工具链路径 = ASCII only。

### 坑 2 · sdkmanager 的交互式 license 在管道里不生效

- **现象**：`"y" | sdkmanager --licenses` 输出 `8 licenses not accepted`。
- **解法**：不走 .bat，java 直接起 `SdkManagerCli` 并用 printf 喂 `y`：
  ```bash
  printf 'y\n%.0s' {1..30} | java -cp "<sdk>/cmdline-tools/latest/lib/sdkmanager-classpath.jar" \
    com.android.sdklib.tool.sdkmanager.SdkManagerCli --sdk_root=<sdk> --licenses
  ```
  装包同理：
  `SdkManagerCli --sdk_root=<sdk> "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "ndk;27.1.12297006" "cmake;3.22.1" "cmake;3.30.5"`
- **注意**：CMake 3.22.1 是 AGP 默认，3.30.5 是 Expo 可指定的新版；包名 `platforms;android-37.0` 带小版本号。

### 坑 3 ·npm 自动装的 optional peer：reanimated / worklets / gesture-handler

- **现象**（编译 expo-modules-core 的 C++）：
  ```
  react-native-worklets/Common/cpp/worklets/Compat/StableApi.h:14:2: error:
  "Define WORKLETS_STABLE_API_TARGET as a SemVer string in your native build settings ..."
  ```
- **根因**：`package.json` 从没显式声明这三个库，是 `expo-router` 的 `peerDependenciesMeta` 把三者标成 optional peer 后被 npm 自动装的，且飘到最新
  （worklets 0.15.0 / reanimated 4.9.0 / gesture-handler 3.5.2）。而 Expo SDK 58 的 `bundledNativeModules.json` 写的是
  worklets 0.13.0 / reanimated 4.7.1 / gesture-handler ~3.3.0。worklets 0.15 的 C++ 加了 StableApi 宏要求，
  expo-modules-core 58.1.0 的 `android/cmake/worklets.cmake` 没定义该宏（查过 58.2.4 也没有）。
- **解法**：查证 app 源码没 import 这三个库、expo-router 也标 optional → 从 `package.json` 移除并删 node_modules 三目录，
  autolinking 不链接就不编译（Metro bundle 也能过）。
- **教训**：
  - 版本以 expo 的 `bundledNativeModules.json` 为准，`npx expo install --check` 可查偏差；
  - **`npm install` 会按 `package-lock.json` 把它们再装回来**（lock 里三者标 `"peer": true`）。装回后版本虽已对齐（0.13.3/4.7.1/3.3.0、不再 #error），
    但 gesture-handler 的 codegen 路径又长一截。**构建前先删这三个 node_modules 目录**（`build-apk.ps1` 已内置此步）。

### 坑 4 · Windows 260 字符上限（最硬的一堵墙）

- **现象**（反复出现）：
  ```
  ninja: error: mkdir(safeareacontext_autolinked_build/CMakeFiles/react_codegen_safeareacontext.dir/E_/p/node_modules/.../safeareacontext):
  No such file or directory
  ```
  拼完整 274 字符；`E:\p` 已是 4 字符根。
- **试过没用/不够**：
  - 系统 `LongPathsEnabled=1`（HKLM 注册表）→ 没用。ninja 可执行文件没有 longPathAware manifest（3.22.1 / 3.30.5 都查过），
    且该开关本身要重启；即便重启 ninja 也不认。
  - 英文 junction → 被 canonicalize（坑 1）。
  - 项目放 `E:\a\app` → 仍差十几字符。
  - 只编一个 ABI → 只省时间，不省路径（但确实要设，见下）。
- **真正解法**（三件套）：
  1. `gradle.properties` 加 `expo.android.cmakeObjectPathMax=0`
     —— Expo 的 root plugin 默认给所有模块传 `-DCMAKE_OBJECT_PATH_MAX=1024`，等于告诉 CMake「1024 以内都别用短名回退」；
     设 0 后 CMake 用默认 250 → 超长对象路径自动改用 hash 短名，ninja 不再撞 260。
  2. `android.cmakeVersion=3.30.5`（AGP 默认 3.22.1；Expo 插件读到该属性会给所有模块切版本）。
  3. 副本放超短路径 `E:\p` + 清掉旧缓存 + `-PreactNativeArchitectures=arm64-v8a`（只编 arm64）。

### 坑 5 · CMake/ninja 会把旧绝对路径固化进缓存

- **现象**：换了 SDK 路径后 ninja 还去旧路径找 `ninja.exe`：`A problem occurred starting process 'command 'E:\git\APK打包环境\android-sdk\cmake\3.22.1\bin\ninja.exe''`。
- **根因**：`node_modules/<mod>/android/build/intermediates/cxx/**`（`configure_command.bat`、`build_model.json`）与
  `.cxx/**`（`CMakeCache.txt`）记住了上次配置的绝对路径。**只删 `.cxx` 不够**，只删 `build` 也不够，两边都要删。
- **解法**：换路径 / 换 SDK / 换 CMake 版本后清干净：
  - `android/app/.cxx`、`android/app/build`、`android/build`、`android/.gradle`
  - `node_modules/*/android/.cxx`、`node_modules/*/android/build`
  （`build-apk.ps1` 每次同步后都清）
- **注意**：Gradle daemon 也要 `gradlew.bat --stop`（目录占用/旧环境）。

### 坑 6 · robocopy /XD build 会把 npm 包的运行代码删掉

- **现象**：同步后 `settings.gradle` 报 `Process 'command 'cmd'' finished with non-zero exit value 1`，
  手动跑 node 得到 `Cannot find module '../build'`（expo-modules-autolinking）。
- **根因**：不少 npm 包（expo-modules-autolinking、@react-native/gradle-plugin 等）发布的 JS 代码**就在 `build/` 目录**，不是构建产物。
- **规则**：同步副本只排 `.cxx`、`.gradle`，**不要排 `build`**；清缓存按路径精确删（`android/build`、`node_modules/*/android/build`）。

### 坑 7 · release 签名：项目里原本没有任何 keystore

- `android/app/build.gradle` 的 release signingConfig 读 `app/keystore.properties`（storeFile/storePassword/keyAlias/keyPassword），
  仓库里既没 keystore 也没 properties（连 debug.keystore 都没有）。
- 一次性生成（PKCS12，RSA2048，30 年）：
  ```powershell
  keytool -genkeypair -v -storetype PKCS12 -keystore gst-release.keystore -alias gst \
    -keyalg RSA -keysize 2048 -validity 10950 \
    -dname "CN=Gushitong, OU=Mobile, O=liyuancan, L=Chongqing, ST=Chongqing, C=CN"
  ```
- **keystore 和 keystore.properties 都在 .gitignore 里，不进仓库**；密码只在本机。丢了 = 以后无法覆盖安装升级。
- 升级发版：同 keystore + 递增 `app.json` 的 versionCode 与 `android/app/build.gradle` 的 versionCode（两处同步），versionName 同理。

## 5. 复现（新机器 / 重装）

1. JDK 17（Temurin zip）解到**短英文路径**，设 `JAVA_HOME` / `ANDROID_HOME` / `ANDROID_SDK_ROOT`。
2. SDK：下载 commandlinetools win zip 解到 `<sdk>/cmdline-tools/latest`；用坑 2 的 java 直跑方式接受 license 并装包
   （platform-tools / platforms;android-37.0 / build-tools;37.0.0 / ndk;27.1.12297006 / cmake;3.22.1 / cmake;3.30.5）。
3. `cd apps/app && npm install`；**装完删掉三个 optional peer 目录**（坑 3）。
4. 确认 `android/gradle.properties` 含：
   ```
   org.gradle.java.installations.paths=<JDK17 路径>
   android.cmakeVersion=3.30.5
   expo.android.cmakeObjectPathMax=0
   ```
5. 跑脚本（自动：robocopy 到 `E:\p` → 清缓存 → `assembleRelease -PreactNativeArchitectures=arm64-v8a` → 拷 APK 到 `output/apk/`）：
   ```powershell
   powershell -ExecutionPolicy Bypass -File E:\git\mogu-mobile\scripts\build-apk.ps1
   ```
   （本机 `E:\git\apk-env\build-apk.ps1` 有同内容副本；脚本支持 `-EnvRoot/-ProjectDir/-BuildDir/-OutputDir/-Abi` 参数）
6. 用 §1 的命令校验。

## 6. 产物与遗留

- 产物：`mogu-mobile/output/apk/gushitong-v1.1.0-release.apk`（APK 未入库，是否提交由人决定）。
- 仅 `arm64-v8a`；要 32 位老机去掉 `-PreactNativeArchitectures`（耗时约 4 倍，长路径风险由 `cmakeObjectPathMax=0` 兜底）。
- 未做真机安装测试（versionName 1.1.0 / versionCode 3）。
- 构建耗时参考：首次（含依赖下载）约 35min + 22min（缓存/路径来回踩坑）；干净 cache 后单 ABI 全量约 12min，增量更短。
