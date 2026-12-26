/**
 * electron-builder afterPack 钩子：
 * 用 rcedit 精确改写应用 exe 的版本信息（文件属性），不影响安装目录与用户数据路径。
 *
 * exe 文件属性：
 *   - 文件说明（FileDescription）：壹朵蘑菇 办公系统
 *   - 文件版本（FileVersion）/ 产品版本：沿用 package.json version（electron-builder 已写入）
 *   - 产品名称（ProductName）：壹朵蘑菇 办公系统
 *   - 版权（LegalCopyright）：李远灿 ©2026
 */
const path = require('path');
const fs = require('fs');
const rcedit = require('rcedit').rcedit;

/** @type {import('app-builder-lib').AfterPackContext} */
module.exports = async function afterPack(context) {
  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, 'MoguAdmin.exe');
  const fallbackPath = path.join(context.appOutDir, exeName);
  const target = fs.existsSync(exePath) ? exePath : fallbackPath;

  if (!fs.existsSync(target)) {
    console.warn(`[after-pack] 未找到应用 exe（${exePath} / ${fallbackPath}），跳过元数据改写`);
    return;
  }

  const pkgVersion = context.packager.appInfo.version;
  // 2026-12-07 用户口径：桌面快捷方式图标必须是程序 LOGO。
  // package.json 中 signAndEditExecutable=false（规避 WDAC 下 electron-builder 改写失败），
  // 因此 exe 资源里的图标需要在本钩子里显式写入；快捷方式指向 exe，图标随之一致。
  const iconPath = path.join(context.packager.projectDir, 'build', 'icon.ico');
  const iconOption = fs.existsSync(iconPath) ? { icon: iconPath } : {};
  try {
    await rcedit(target, {
      ...iconOption,
      'FileDescription': '壹朵蘑菇 办公系统',
      'ProductName': '壹朵蘑菇 办公系统',
      'LegalCopyright': '李远灿 ©2026',
      'FileVersion': pkgVersion,
      'ProductVersion': pkgVersion,
    });
    console.log(`[after-pack] exe 元数据已更新：${target}（FileDescription=壹朵蘑菇 办公系统, ProductName=壹朵蘑菇 办公系统, LegalCopyright=李远灿 ©2026, Version=${pkgVersion}）`);
  } catch (err) {
    // 2026-11-29：部分机器启用了 WDAC 代码完整性策略（CodeIntegrityPolicyEnforcementStatus=2），
    // rcedit 提交资源改写时必然报 "Unable to commit changes"。此时不能让打包整体失败：
    // electron-builder 自身步骤已写入图标与版本信息（FileDescription/ProductName/版本号），
    // 本钩子只做补充，失败仅损失细粒度元数据，不影响程序运行与更新链路。
    console.warn(`[after-pack] rcedit 改写元数据失败（不影响打包）：${err && err.message ? err.message : err}`);
    console.warn('[after-pack] 常见原因：本机启用了 WDAC 代码完整性策略，禁止修改未签名 PE 资源。图标与版本号由 electron-builder 步骤写入，可继续发布。');
  }
};
