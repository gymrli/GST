# 菇事通 Android release APK 一键本地构建
# 用法：powershell -ExecutionPolicy Bypass -File E:\git\mogu-mobile\scripts\build-apk.ps1
# 逻辑与全部踩坑说明见 mogu-mobile/docs/android-apk-build.md
#
# 为什么要绕一圈 E:\p：项目原路径（E:\git\mogu-mobile\apps\app）+ node_modules 拼出来的
# CMake 对象路径超过 Windows 260 字符上限，ninja mkdir 会失败（见文档坑 4）。
param(
  [string]$EnvRoot    = 'E:\git\apk-env',
  [string]$ProjectDir = 'E:\git\mogu-mobile\apps\app',
  [string]$BuildDir   = 'E:\p',
  [string]$OutputDir  = 'E:\git\mogu-mobile\output\apk',
  [string]$Abi        = 'arm64-v8a'   # 只编 arm64；要 32 位老机传 'armeabi-v7a,arm64-v8a'
)

$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = Join-Path $EnvRoot 'jdk17'
$env:ANDROID_HOME = Join-Path $EnvRoot 'android-sdk'
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"

# 1) 同步到超短路径副本（只排 .cxx/.gradle；绝对不要排 build —— 不少 npm 包的 JS 代码就在 build/ 里）
robocopy $ProjectDir $BuildDir /MIR /MT:16 /NFL /NDL /NJH /NJS /NP /XD '.cxx' '.gradle' | Out-Null

# 2) 这三个是 expo-router 的 optional peer，npm install 会自动装回来；
#    app 没用到它们，装回会拉长 codegen 路径且 worklets 0.15+ 与 expo-modules-core 58 C++ 不兼容（坑 3）
foreach ($m in 'react-native-reanimated', 'react-native-worklets', 'react-native-gesture-handler') {
  $pm = Join-Path $BuildDir "node_modules\$m"
  if (Test-Path $pm) { Remove-Item -Recurse -Force $pm }
}

# 3) 清掉副本里的构建缓存（CMake/ninja 会把旧绝对路径写进 build 与 .cxx，两边都要清——坑 5）
foreach ($d in @("$BuildDir\android\build", "$BuildDir\android\app\build", "$BuildDir\android\.gradle", "$BuildDir\android\app\.cxx")) {
  if (Test-Path $d) { Remove-Item -Recurse -Force $d }
}
Get-ChildItem "$BuildDir\node_modules" -Directory -ErrorAction SilentlyContinue | ForEach-Object {
  foreach ($sub in @('android\.cxx', 'android\build')) {
    $p2 = Join-Path $_.FullName $sub
    if (Test-Path $p2) { Remove-Item -Recurse -Force $p2 }
  }
}

# 4) 构建（gradle.properties 里的 android.cmakeVersion=3.30.5 与 expo.android.cmakeObjectPathMax=0 是硬前置）
Set-Location "$BuildDir\android"
& .\gradlew.bat :app:assembleRelease --console=plain --stacktrace "-PreactNativeArchitectures=$Abi"
if ($LASTEXITCODE -ne 0) { throw "gradle build failed: exit $LASTEXITCODE" }

# 5) 拷产物回 output/apk，按 versionName 命名
$out = "$BuildDir\android\app\build\outputs\apk\release\app-release.apk"
$meta = Get-Content "$BuildDir\android\app\build\outputs\apk\release\output-metadata.json" -Raw | ConvertFrom-Json
$ver = $meta.elements[0].versionName
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$target = Join-Path $OutputDir "gushitong-v$ver-release.apk"
Copy-Item $out $target -Force
Write-Host "APK -> $target  ($([math]::Round((Get-Item $target).Length / 1MB, 2)) MB)"
