# Nopin

<img src="notion-pin/electron-app/build/icon.png" alt="Nopin" width="96" height="96" />

[下载最新版本](https://github.com/crazzzzhao/notionpin/releases/latest) · [中文](#中文) · [English](#english) · [Development](notion-pin/electron-app/README.md)

## 中文

把 Notion 任务固定在 Mac 桌面上。按状态筛选，直接修改标题、状态和日期，暂时不用时收成一个悬浮球。修改会写回 Notion。

### 安装

1. 在苹果菜单  → **关于本机** 查看芯片或处理器。从 [Releases](https://github.com/crazzzzhao/notionpin/releases/latest) 的 **Assets** 下载对应的 DMG。
2. 打开 DMG，把 **Nopin** 拖到「应用程序」，再从那里打开。升级时先退出旧版。无需下载源码或安装 Node.js。

| 关于本机 | 下载文件名后缀 |
| --- | --- |
| Apple M 系列芯片 | `-mac-arm64.dmg` |
| Intel 处理器 | `-mac-x64.dmg` |

两个版本功能相同，均需 **macOS 13 或更高版本**。macOS 26 起，支持的控件使用系统液态玻璃。macOS 13–15 使用系统毛玻璃，菜单、按钮和开关的外观随系统变化。

**首次打开**　本项目没有 Apple Developer ID 签名，也未经过 Apple 公证。如果系统提示无法验证开发者，请先核实下载来源。只有在确认信任文件后，才按 [Apple 官方指南](https://support.apple.com/zh-cn/guide/mac-help/mh40617/mac)前往「系统设置 → 隐私与安全性」找到 Nopin，选择「仍要打开」。如果提示应用已损坏或将损害电脑，请停止打开。

### 连接 Notion

1. **创建连接**　在 [Notion 开发者门户](https://app.notion.com/developers/connections) 切换到数据库所在的工作区，选择 **Developer connections → New connection**。命名为 Nopin，认证方式选 **API token**。如果没有创建权限，请联系工作区所有者。
2. **获取 Token**　在 **Configuration** 中允许 **Read content**，需要编辑任务时再允许 **Update content**。复制此连接的 API token。
3. **授权数据库**　在 **Content access → Edit access** 中勾选任务数据库并保存。也可以在原始数据库右上角的 **••• → Add connections** 中添加 Nopin。打开这个数据库，复制链接。
4. **验证连接**　在 Nopin 点右下角设置，进入 **Connection**。把 Token 和数据库链接分别粘贴到 **Notion Token** 和 **Database URL**，点击 **Save & Verify**。
5. **选择字段**　在 **Field Mapping** 中将 **Task title** 对应到标题或文本列，**Status** 对应到状态列，**Date** 对应到日期列。点击 **Save Mapping**。

**找不到数据库？** 检查连接的工作区和数据库授权，确认复制的是原始数据库链接。**状态列表为空？** 确认列类型为「状态」，「单选」列不会出现。[Notion 连接指南](https://developers.notion.com/guides/connections-and-tokens/internal-connections)

Token 通过 macOS 安全存储在本机加密保存。Nopin 直接请求 Notion API。请勿把 Token 放进截图、Issue 或共享文件。每次刷新最多读取 500 条任务，日期编辑不含时分。请从 GitHub 手动更新。

## English

Keep a small Notion task window on top of your Mac desktop. Filter by status, edit titles, statuses and dates, or collapse the window into a floating icon. Edits sync back to Notion.

### Install

1. Check **Apple menu → About This Mac**. In [Releases → Assets](https://github.com/crazzzzhao/notionpin/releases/latest), choose `-mac-arm64.dmg` for an Apple M-series chip or `-mac-x64.dmg` for Intel.
2. Quit any older copy. Open the DMG, drag **Nopin** into **Applications**, then launch it there. You can skip the source archives and Node.js.

Both builds have the same features and require **macOS 13 or later**. Supported controls use Liquid Glass on macOS 26 and later. macOS 13–15 use frosted materials. Menus, switches and buttons follow the installed system.

#### First launch on macOS

These builds lack an Apple Developer ID signature and Apple notarization. If macOS cannot verify the developer, check the source first. Only if you trust the file, follow [Apple’s instructions](https://support.apple.com/guide/mac-help/mh40617/mac) to find Nopin in **System Settings → Privacy & Security** and choose **Open Anyway**. Stop if macOS reports damage or malware.

### Connect Notion

1. Switch to the database’s workspace in the [Notion developer portal](https://app.notion.com/developers/connections). Under **Developer connections → New connection**, name it Nopin and select **API token**. Ask a workspace owner if you lack permission.
2. In **Configuration**, enable **Read content** and, for edits, **Update content**. Copy the connection’s API token.
3. Under **Content access → Edit access**, select your task database and save. Alternatively, open the original database and choose **••• → Add connections → Nopin**. Copy the database link.
4. In Nopin, open Settings at the bottom right. In **Connection**, paste the token into **Notion Token** and the link into **Database URL**. Click **Save & Verify**.
5. In **Field Mapping**, match **Task title** to a Title or Text property, **Status** to a Status property and **Date** to a Date property. Click **Save Mapping**.

If the database is missing, check the workspace, access and original database link. If Status has no options, check the property type. Select properties are excluded. [Notion connection guide](https://developers.notion.com/guides/connections-and-tokens/internal-connections)

Nopin encrypts your token locally using macOS secure storage and contacts the Notion API directly. Keep tokens out of screenshots, issues and shared files. Each refresh loads up to 500 tasks. Date edits omit the time. Get updates manually from GitHub.

Nopin is an independent open-source project with no affiliation with Notion Labs, Inc. · [MIT license](LICENSE)
