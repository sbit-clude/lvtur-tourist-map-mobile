# 旅图 · Android 移动端 V1.0.0（MVP）

基于 Capacitor 6 复用桌面端地图与行程渲染层的 Android 客户端；与桌面端共享 `.lvtur` 行程文件格式，可在手机和桌面设备之间互相导入导出。

## 界面预览

| 首页（地图 + 底部搜索框） | 首页上拉半屏（地图 + 列表） |
| --- | --- |
| ![首页](docs/screenshots/mobile-home.png) | ![首页半屏](docs/screenshots/mobile-explore.png) |

| 地点详情（上地图 + 下抽屉，可返回地图） | 规划（上地图 + 下抽屉：行程规划 / 预选清单 / 地点详情） |
| --- | --- |
| ![地点详情](docs/screenshots/mobile-detail.png) | ![规划](docs/screenshots/mobile-plan.png) |

| 预选清单 | 地图路线与换乘 |
| --- | --- |
| ![预选清单](docs/screenshots/mobile-wishlist.png) | ![路线](docs/screenshots/mobile-route.png) |

| 我的（绑定 / 授权 / 帮助 / 作者 / 版本与检查更新） |
| --- |
| ![我的](docs/screenshots/mobile-me.png) |

## 已实现功能（V1.0.0 MVP）

- **首页合并地图与搜索**：没有顶部栏，上方是地图，下方是搜索框和三档可拖动抽屉（收起 / 半屏 / 近全屏）。搜索框下方可明确切换「搜索城市 / 市内搜索」：搜索城市用于切换并加载新城市，成功后自动进入市内搜索；市内搜索只在当前城市查找景点 / 美食 / 酒店，不会误切换其他城市。
- **地图标点与详情**：点击地图标记出现小介绍框，点击介绍框直接进入地点详情；详情页左上角有「返回地图」，可快速回到刚才的地图位置。
- **底部导航**：`首页 / 规划 / 我的`。「规划」页改为上地图 + 下抽屉布局，抽屉内可切换行程规划、预选清单、地点详情；分界条支持上下拖动调整比例，轻点也可切换档位。
- **规划与触控拖拽**：行程地点左侧拖动柄直接按住即可拖动排序或跨天移动（无需长按等待）；按住地点文字区域约 0.2 秒也可进入拖动，也可用箭头微调。
- **路线点击优先**：点击路线附近会优先选中该路段，避免误选到底图上的其他地标。
- **地点详情排版**：顶部图片缩小到 185px，正文放大到 14px，地址、开放时间、介绍更易阅读。
- **加载此区域**：按钮悬浮在地图底部，拖动地图后点击「加载此区域 / 刷新区域」才搜索当前范围。
- **我的页面**：集中展示绑定信息（高德 Key）、授权信息、帮助文档、作者信息（作者 MapleLeaf，微信 `DeepLove_MapleLeaf`，可复制）和版本信息；版本信息里带「检查更新」，从 GitHub Release 拉取 Android 安装包。
- **高德 Key 配置**：首次使用填写自己的高德 Web 服务 Key，校验通过后保存在本机，不内置任何 Key。
- **离线授权**：Ed25519 验签，设备码取 Android ID 并格式化为 `XXXX-XXXX-XXXX-XXXX`，可直接复用桌面端「旅图注册工具」生成激活码；支持修改授权和续期。
- **地图交互**：Leaflet + 高德瓦片；点击地图地标会按手指落点像素范围筛选最近地标，避免选到远处不知名地点。
- **单日导出**：路线图 PNG、行程单 HTML，通过系统分享保存或发送。
- **`.lvtur` 文件**：包含城市、行程规划、预选清单、根据地、备注、地图标点和路线；手机导入后可查看和修改，导出后也可发送给其他设备。
- **内置使用帮助**：在「我的 → 帮助文档」查看使用说明、功能介绍、合规说明与联系方式。

## 安装与首次使用

1. 下载 APK（工作区 `release/LvTu-Mobile-1.0.0-MVP-debug.apk`，或手机版仓库 [lvtur-tourist-map-mobile](https://github.com/sbit-clude/lvtur-tourist-map-mobile) 的 Release `android-v1.0.0` 中的 `LvTu-Android-1.0.0-MVP.apk`），发送到 Android 手机（Android 6.0 及以上）并允许安装未知来源应用。
2. 首次打开会显示本机设备码，复制后使用桌面端「旅图注册工具.exe」生成对应激活码，粘贴到手机激活。
3. 在「我的 → 绑定信息」中填写自己的高德 Web 服务 Key（高德开放平台 → 应用管理 → 创建应用 → 添加 Key → 服务平台选择「Web 服务」）。
4. 在首页搜索框输入城市开始探索；已有行程可在「规划 → 行程规划 → 导入」中选择 `.lvtur` 文件导入。

## 检查更新与发布约定

- 手机版工程与发布版本独立维护在 [sbit-clude/lvtur-tourist-map-mobile](https://github.com/sbit-clude/lvtur-tourist-map-mobile)，与桌面端仓库分离；Release 标签使用 `android-vX.Y.Z`（例如 `android-v1.0.0`），并上传 `.apk` 资产。
- 应用内「我的 → 版本信息 → 检查更新」会读取 `lvtur-tourist-map-mobile` 仓库 Releases 中带 `.apk` 的最新 Android 版本并与当前版本比较；有新版本时显示更新说明并打开 APK 下载链接，下载后按系统提示覆盖安装即可，原有数据保留。

## 当前限制与后续计划

- 当前为 **Android MVP 调试签名 APK**，用于尝鲜和验证流程；暂未加入 iOS、正式签名发布和应用商店上架。
- 手机端配置和行程主要保存在应用内存储中，建议定期通过「规划 → 行程规划 → 导出」生成 `.lvtur` 文件备份或分享到其他设备。
- 地图底图、POI 与路线数据需要联网并消耗用户自己的高德 Key 配额；请遵守高德开放平台服务条款，商业用途需自行取得授权。

## 本地开发与构建

```powershell
# 1. 安装依赖
npm install

# 2. 同步网页资源到 Android 工程
npx cap sync android

# 3. 构建调试 APK（需要 JDK 17 与 Android SDK 34）
cd android
.\gradlew.bat assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

- 当前构建环境使用 Android SDK 路径 `D:\Android\Sdk`（写入 `android/local.properties`，该文件已在 `.gitignore` 中排除）。
- 私钥不包含在本工作区，移动端只内置用于验签的 `www/assets/license-public-key.pem`。
